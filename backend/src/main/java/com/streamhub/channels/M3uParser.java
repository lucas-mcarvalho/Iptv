package com.streamhub.channels;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class M3uParser {
    private M3uParser() {}

    /** `headers`: cabeçalhos que a própria lista pede para abrir o canal (`#EXTVLCOPT` ou atributos do `#EXTINF`). `tvgId`: canal no guia. */
    record Entry(String name, String logo, String group, String url, Map<String, String> headers, String tvgId) {
        Entry(String name, String logo, String group, String url, Map<String, String> headers) { this(name, logo, group, url, headers, null); }
        Entry(String name, String logo, String group, String url) { this(name, logo, group, url, Map.of()); }
    }

    private static final Pattern GUIDE = Pattern.compile("(?:x-tvg-url|url-tvg|tvg-url)=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE);

    /** Endereços do guia de programação que a lista informa no cabeçalho `#EXTM3U`. */
    static List<String> guideUrls(String text) {
        int end = text.indexOf("#EXTINF");
        Matcher m = GUIDE.matcher(text.substring(0, end < 0 ? Math.min(text.length(), 8192) : Math.min(end, 64 * 1024)));
        List<String> out = new ArrayList<>();
        while (m.find()) for (String u : m.group(1).split("[,\\s]+")) if (u.startsWith("http://") || u.startsWith("https://")) out.add(u);
        return out;
    }

    private static final Pattern ATTR = Pattern.compile("([A-Za-z0-9_-]+)=\"([^\"]*)\"");

    /** Canal ao vivo de painel Xtream: /usuario/senha/123[.ts] ou /live/usuario/senha/123[.ts]. */
    private static final Pattern XTREAM_TS = Pattern.compile("^(https?://[^/?#]+/(?:live/)?[^/?#]+/[^/?#]+/\\d+)(?:\\.ts)?$");

    private static final String VLC_OPTION = "#EXTVLCOPT:";
    private static final Pattern EXTINF = Pattern.compile("EXTINF:");
    private static final Pattern HTTP = Pattern.compile("https?://", Pattern.CASE_INSENSITIVE);
    private static final Pattern BARE_URL = Pattern.compile("https?://[^\\s\"'<>#]+", Pattern.CASE_INSENSITIVE);

    /**
     * Lê a lista em qualquer um dos formatos aceitos: M3U normal (uma informação por linha), M3U "achatado" (copiado de
     * página/PDF, com `#EXTINF … ,NomeHttp://…#EXTINF…` tudo junto) ou só endereços soltos, um por linha.
     */
    static List<Entry> parse(String text) {
        List<Entry> lines = parseLines(text);
        int markers = count(text);
        if (markers > 0 && lines.size() < markers * 0.9) {
            List<Entry> loose = parseLoose(text);
            if (loose.size() > lines.size()) return loose;
        }
        if (lines.isEmpty() && markers == 0) return parseUrls(text);
        return lines;
    }

    private static int count(String text) {
        Matcher m = EXTINF.matcher(text);
        int n = 0;
        while (m.find()) n++;
        return n;
    }

    private static List<Entry> parseLines(String text) {
        List<Entry> out = new ArrayList<>();
        String header = null;
        Map<String, String> options = new TreeMap<>();
        for (String raw : text.split("\\r?\\n")) {
            String line = raw.trim();
            if (line.startsWith("#EXTINF")) {
                header = line.substring(Math.min("#EXTINF:".length(), line.length()));
                options.clear();
            } else if (line.startsWith(VLC_OPTION)) {
                String[] kv = line.substring(VLC_OPTION.length()).split("=", 2);
                if (kv.length == 2) putHeader(options, kv[0], kv[1]);
            } else if (!line.isEmpty() && !line.startsWith("#") && header != null) {
                int comma = nameComma(header);
                Entry e = entry(comma >= 0 ? header.substring(0, comma) : header, comma >= 0 ? header.substring(comma + 1) : "", line, options);
                if (e != null) out.add(e);
                header = null;
            }
        }
        return out;
    }

    /** Formato achatado: cada pedaço depois de "EXTINF:" tem atributos, vírgula, nome e o endereço colado no nome. */
    private static List<Entry> parseLoose(String text) {
        List<Entry> out = new ArrayList<>();
        String[] chunks = EXTINF.split(text);
        for (int c = 1; c < chunks.length; c++) {
            String chunk = chunks[c];
            int comma = nameComma(chunk);
            if (comma < 0) continue;
            String rest = chunk.substring(comma + 1);
            Matcher h = HTTP.matcher(rest);
            if (!h.find()) continue;
            String url = rest.substring(h.start()).split("[\\s#\"<>]", 2)[0];
            Entry e = entry(chunk.substring(0, comma), rest.substring(0, h.start()), url);
            if (e != null) out.add(e);
        }
        return out;
    }

    /** Só endereços, um por linha (o nome vem do arquivo no endereço). */
    private static List<Entry> parseUrls(String text) {
        List<Entry> out = new ArrayList<>();
        Matcher m = BARE_URL.matcher(text);
        while (m.find()) {
            String url = m.group();
            String path = url.split("[?#]", 2)[0];
            String file = path.substring(path.lastIndexOf('/') + 1).replaceAll("\\.[A-Za-z0-9]{2,5}$", "").replaceAll("[._-]+", " ").trim();
            if (file.isEmpty() || file.equalsIgnoreCase("index") || file.equalsIgnoreCase("playlist") || file.equalsIgnoreCase("master")) {
                try { file = URI.create(url).getHost(); } catch (Exception e) { file = "Canal"; }
            }
            Entry e = entry("", file, url);
            if (e != null) out.add(e);
        }
        return out;
    }

    /** Vírgula que separa atributos e nome: a primeira fora de aspas. */
    private static int nameComma(String header) {
        boolean quoted = false;
        for (int i = 0; i < header.length(); i++) {
            char ch = header.charAt(i);
            if (ch == '"') quoted = !quoted;
            else if (ch == ',' && !quoted) return i;
        }
        return -1;
    }

    /** Só os cabeçalhos que as listas usam; valores com caracteres inválidos em HTTP são ignorados. */
    private static void putHeader(Map<String, String> headers, String option, String value) {
        String name = switch (option.trim().toLowerCase()) {
            case "http-user-agent", "user-agent" -> "User-Agent";
            case "http-referrer", "http-referer", "referrer", "referer" -> "Referer";
            case "http-origin" -> "Origin";
            default -> null;
        };
        String v = value.trim();
        if (name != null && !v.isEmpty() && v.chars().allMatch(c -> c >= 0x20 && c < 0x7F)) headers.put(name, v);
    }

    private static Entry entry(String attrs, String rawName, String rawUrl) { return entry(attrs, rawName, rawUrl, Map.of()); }

    /** `options`: cabeçalhos das linhas `#EXTVLCOPT`; valem mais que os atributos do `#EXTINF`. */
    private static Entry entry(String attrs, String rawName, String rawUrl, Map<String, String> options) {
        String url = rawUrl.trim();
        if (!(url.startsWith("http://") || url.startsWith("https://"))) return null;
        String logo = null, group = null, sub = null, tvgId = null;
        Map<String, String> headers = new TreeMap<>();
        Matcher m = ATTR.matcher(attrs);
        while (m.find()) {
            String k = m.group(1).toLowerCase();
            if (k.equals("tvg-logo")) logo = m.group(2).trim();
            else if (k.equals("group-title")) group = m.group(2).trim();
            else if (k.equals("tvg-id")) tvgId = m.group(2).isBlank() ? null : m.group(2).trim();
            else if (k.equals("pltv-subgroup")) sub = m.group(2).trim();
            else putHeader(headers, k, m.group(2));
        }
        if (logo != null && !(logo.startsWith("http://") || logo.startsWith("https://"))) logo = null;
        if (group != null && group.toLowerCase().contains("xxx")) return null;
        headers.putAll(options);
        String name = rawName.replaceAll("\\s+", " ").trim();
        // "pltv-subgroup" guarda o nome da série/anime; o item traz só "T01 - EP 09 …" ou "EPISÓDIO 1"
        if (sub != null && !sub.isEmpty() && !IptvCatalog.fold(name).contains(IptvCatalog.fold(sub))
            && IptvCatalog.parseEpisode(name) == null && IptvCatalog.parseEpisode(sub + " " + name) != null) {
            name = sub + " " + name;
        }
        return new Entry(name.isEmpty() ? "Canal sem nome" : name, logo, group == null || group.isEmpty() ? "Outros" : group, toHls(url),
            headers.isEmpty() ? Map.of() : Map.copyOf(headers), tvgId);
    }

    /** O player só toca HLS; esses painéis servem o mesmo canal como .m3u8. */
    static String toHls(String url) {
        Matcher m = XTREAM_TS.matcher(url);
        return m.matches() ? m.group(1) + ".m3u8" : url;
    }

    /** Conteúdo é uma playlist HLS (um canal/stream só) e não uma lista de canais. */
    static boolean isHlsPlaylist(String text) {
        String head = text.length() > 4096 ? text.substring(0, 4096) : text;
        return head.contains("#EXT-X-STREAM-INF") || head.contains("#EXT-X-TARGETDURATION") || head.contains("#EXT-X-MEDIA-SEQUENCE")
            || head.contains("#EXT-X-MEDIA:") || head.contains("#EXT-X-VERSION");
    }
}
