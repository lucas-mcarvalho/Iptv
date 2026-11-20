package com.streamhub.channels;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Separa uma lista IPTV (M3U) em canais ao vivo, filmes e séries. Painéis Xtream usam caminhos
 * /movie/ e /series/; nas demais listas vale a extensão do arquivo e o padrão S01E02 no nome.
 */
final class IptvCatalog {
    private IptvCatalog() {}

    enum Type { LIVE, MOVIE, SERIES }

    record Episode(int index, int season, int episode, String title) {}

    record Show(String key, String name, String poster, String group, List<Episode> episodes) {}

    /**
     * `entries` é a lista de origem (o índice de cada item é o mesmo usado no proxy de reprodução). `movieVersions` e
     * `showVersions` agrupam pelo título sem marcas de versão ("Filme", "Filme 4K", "Filme [L]").
     */
    record Index(List<M3uParser.Entry> entries, List<Integer> live, List<Integer> movies, List<Show> series, Map<String, Show> byKey,
                 Map<String, List<Integer>> movieVersions, Map<String, List<Show>> showVersions) {}

    /** Título sem as marcas de versão, o áudio ("Legendado", "Dublado"…) e a qualidade ("4K", "HDR"…) indicados no nome. */
    record Tags(String base, String audio, List<String> quality) {}

    record Parsed(String show, int season, int episode) {}

    private static final Pattern EPISODE = Pattern.compile(
        "^(.*?)[\\s._|\\-]*\\b[ST](\\d{1,2})[\\s._-]*E[Pp]?[\\s.]*(\\d{1,4})\\b.*$", Pattern.CASE_INSENSITIVE);
    /** "Nome EPISÓDIO 3" / "Nome Ep. 3" / "Nome Capítulo 3": temporada 1. */
    private static final Pattern EPISODE_WORD = Pattern.compile(
        "^(.*?)[\\s._|\\-]*(?<![A-Za-z])(?:EPIS[OÓ]DIO|EPISODE|EP|CAP[IÍ]TULO)\\.?\\s*(\\d{1,4})\\b.*$",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern ANIME_GROUP = Pattern.compile("animes?|desenhos?|cartoons?", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPISODE_X = Pattern.compile("^(.*?)[\\s._|\\-]*\\b(\\d{1,2})x(\\d{2,3})\\b.*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern YEAR = Pattern.compile("[(\\[]((?:19|20)\\d{2})[)\\]]");
    private static final Pattern SERIES_GROUP = Pattern.compile("s[ée]ries?|novelas?|temporadas?|doramas?|seriados?", Pattern.CASE_INSENSITIVE);
    private static final Pattern VIDEO_EXT = Pattern.compile("\\.(mp4|mkv|avi|m4v|webm|mov)$");

    /** Marcas entre colchetes/parênteses ("[L]", "(Dublado)", "[HDR]") ou soltas ("4K", "Legendado"). */
    private static final Pattern MARK = Pattern.compile(
        "[\\[(]\\s*([^\\])\\[(]{1,20}?)\\s*[\\])]|\\b(4K|UHD|HDR|LEGENDADO|DUBLADO|DUB)\\b", Pattern.CASE_INSENSITIVE);
    private static final Set<String> LANGUAGES = Set.of("ESPANHOL", "INGLES", "INGLÊS", "JAPONES", "JAPONÊS", "COREANO", "ORIGINAL");

    static Tags tags(String name) {
        String[] audio = {null};
        Set<String> quality = new LinkedHashSet<>();
        String base = MARK.matcher(name).replaceAll(r -> {
            String t = (r.group(1) != null ? r.group(1) : r.group(2)).trim().toUpperCase(Locale.ROOT);
            String a = switch (t) {
                case "L", "LEG", "LEGENDADO" -> "Legendado";
                case "D", "DUB", "DUBLADO" -> "Dublado";
                case "NACIONAL" -> "Nacional";
                default -> LANGUAGES.contains(t) ? t.charAt(0) + t.substring(1).toLowerCase(Locale.ROOT) : null;
            };
            String q = switch (t) {
                case "4K", "UHD", "2160P" -> "4K";
                case "HDR", "HDR10" -> "HDR";
                case "DV" -> "Dolby Vision";
                case "FHD", "1080P" -> "1080p";
                case "HD", "720P" -> "720p";
                case "CAM" -> "CAM";
                default -> null;
            };
            if (a != null) audio[0] = audio[0] == null || audio[0].equals(a) ? a : audio[0] + " · " + a;
            else if (q != null) quality.add(q);
            else if (!t.equals("HYBRID") && !t.matches("(19|20)\\d{2}")) return Matcher.quoteReplacement(r.group()); // não é marca: fica no título
            return " ";
        });
        base = base.replaceAll("\\s+", " ").replaceAll("[\\s\\-|:]+$", "").trim();
        return new Tags(base.isEmpty() ? name.trim() : base, audio[0], List.copyOf(quality));
    }

    static Type classify(M3uParser.Entry e) {
        if (e.url().startsWith(Stalker.VOD)) return Type.MOVIE;
        if (e.url().startsWith(Stalker.ITV)) return Type.LIVE;
        String path = e.url().split("[?#]", 2)[0].toLowerCase();
        if (path.contains("/series/")) return Type.SERIES;
        if (path.contains("/movie/") || path.contains("/movies/")) return Type.MOVIE;
        boolean episode = parseEpisode(e.name()) != null;
        if (VIDEO_EXT.matcher(path).find()) {
            return episode || SERIES_GROUP.matcher(e.group()).find() ? Type.SERIES : Type.MOVIE;
        }
        // alguns painéis entregam VOD em HLS: só conta como série se o nome tiver temporada/episódio
        return episode && (SERIES_GROUP.matcher(e.group()).find() || ANIME_GROUP.matcher(e.group()).find()) ? Type.SERIES : Type.LIVE;
    }

    /** "Nome da Série S01 E02" / "Nome T1E2" / "Nome 1x02" → (Nome da Série, 1, 2). */
    static Parsed parseEpisode(String name) {
        Matcher m = EPISODE.matcher(name);
        if (!m.matches()) m = EPISODE_X.matcher(name);
        boolean word = false;
        if (!m.matches()) {
            m = EPISODE_WORD.matcher(name);
            if (!m.matches()) return null;
            word = true;
        }
        String show = m.group(1).replaceAll("[\\s._|\\-]+$", "").trim();
        if (show.isEmpty()) return null;
        return word ? new Parsed(show, 1, Integer.parseInt(m.group(2)))
            : new Parsed(show, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
    }

    static Integer year(String name) {
        Matcher m = YEAR.matcher(name);
        Integer y = null;
        while (m.find()) y = Integer.parseInt(m.group(1)); // o último ano entre parênteses
        return y;
    }

    /** Chave estável da série: sem acentos, minúsculas, só letras e números. */
    static String key(String show) {
        String n = Normalizer.normalize(show, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase().replaceAll("[^a-z0-9]+", "-").replaceAll("^-|-$", "");
    }

    /** Texto para busca: sem acentos e minúsculo. */
    static String fold(String s) {
        return s == null ? "" : Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase();
    }

    static Index build(List<M3uParser.Entry> entries) {
        List<Integer> live = new ArrayList<>(), movies = new ArrayList<>();
        Map<String, String> names = new LinkedHashMap<>(), posters = new LinkedHashMap<>(), groups = new LinkedHashMap<>();
        Map<String, List<Episode>> eps = new LinkedHashMap<>();
        for (int i = 0; i < entries.size(); i++) {
            M3uParser.Entry e = entries.get(i);
            switch (classify(e)) {
                case LIVE -> live.add(i);
                case MOVIE -> movies.add(i);
                case SERIES -> {
                    Parsed p = parseEpisode(e.name());
                    String show = p != null ? p.show() : e.name();
                    String k = key(show);
                    if (k.isEmpty()) k = "serie-" + i;
                    List<Episode> list = eps.computeIfAbsent(k, x -> new ArrayList<>());
                    names.putIfAbsent(k, show);
                    groups.putIfAbsent(k, e.group());
                    if (e.logo() != null && !e.logo().isBlank()) posters.putIfAbsent(k, e.logo());
                    list.add(new Episode(i, p != null ? p.season() : 1, p != null ? p.episode() : list.size() + 1, e.name()));
                }
            }
        }
        Map<String, List<Integer>> movieVersions = new LinkedHashMap<>();
        for (int i : movies) {
            String k = key(tags(entries.get(i).name()).base());
            if (!k.isEmpty()) movieVersions.computeIfAbsent(k, x -> new ArrayList<>(2)).add(i);
        }
        List<Show> series = new ArrayList<>();
        Map<String, Show> byKey = new LinkedHashMap<>();
        Map<String, List<Show>> showVersions = new LinkedHashMap<>();
        for (var en : eps.entrySet()) {
            List<Episode> list = new ArrayList<>(en.getValue());
            list.sort(Comparator.comparingInt(Episode::season).thenComparingInt(Episode::episode).thenComparingInt(Episode::index));
            Show s = new Show(en.getKey(), names.get(en.getKey()), posters.get(en.getKey()), groups.get(en.getKey()), List.copyOf(list));
            series.add(s);
            byKey.put(s.key(), s);
            showVersions.computeIfAbsent(key(tags(s.name()).base()), x -> new ArrayList<>(2)).add(s);
        }
        return new Index(entries, List.copyOf(live), List.copyOf(movies), List.copyOf(series), byKey, movieVersions, showVersions);
    }
}
