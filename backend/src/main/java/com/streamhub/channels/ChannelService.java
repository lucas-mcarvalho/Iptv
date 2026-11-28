package com.streamhub.channels;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.streamhub.config.ApiException;
import com.streamhub.config.AppSettingsService;

/**
 * TV ao vivo a partir de listas M3U. O navegador nunca fala direto com os servidores dos canais: o
 * StreamHub faz o proxy (resolve CORS e conteúdo misto http/https). Cada URL repassada é assinada e
 * endereços internos da rede são bloqueados.
 */
@Service
public class ChannelService {
    private static final Pattern URI_ATTR = Pattern.compile("URI=\"([^\"]+)\"");
    private static final int MAX_PLAYLIST_BYTES = 8 * 1024 * 1024;       // playlists HLS
    private static final int MAX_SHORT_LINKS = 30_000;

    /** `headers`: cabeçalhos repassados ao navegador (tamanho e faixa, para avançar em vídeos MP4). */
    public record Proxied(int status, String contentType, byte[] body, InputStream stream, Map<String, String> headers) {
        public Proxied(int status, String contentType, byte[] body, InputStream stream) { this(status, contentType, body, stream, Map.of()); }
    }

    /** Cabeçalhos da resposta de origem que o navegador precisa para pedir faixas de bytes. */
    private static final List<String> PASS_HEADERS = List.of("Content-Length", "Content-Range", "Accept-Ranges");

    private record Cached(List<M3uParser.Entry> entries, long expires) {}

    public static final String MAX_LIST_KEY = "channels.maxListMb";
    public static final int DEFAULT_MAX_LIST_MB = 48;
    public static final int MIN_MAX_LIST_MB = 1;
    public static final int MAX_MAX_LIST_MB = 200;
    public static final String MIN_LIST_KEY = "channels.minListKb";
    public static final int DEFAULT_MIN_LIST_KB = 0;

    private final ChannelSourceRepository repo;
    private final AppSettingsService settings;
    private final String secret;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10))
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ConcurrentHashMap<Long, Cached> cache = new ConcurrentHashMap<>();
    /** Endereços reescritos das playlists HLS, por id curto (LRU): evita links gigantes com tokens longos. */
    private final java.util.Map<String, String> shortLinks = java.util.Collections.synchronizedMap(
        new java.util.LinkedHashMap<>(1024, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(java.util.Map.Entry<String, String> eldest) { return size() > MAX_SHORT_LINKS; }
        });

    public ChannelService(ChannelSourceRepository repo, AppSettingsService settings, @Value("${streamhub.secret}") String secret) {
        this.repo = repo;
        this.settings = settings;
        this.secret = secret;
    }

    // ---------- limite de tamanho das listas ----------

    public int maxListMb() {
        return Math.max(MIN_MAX_LIST_MB, Math.min(MAX_MAX_LIST_MB, settings.getInt(MAX_LIST_KEY, DEFAULT_MAX_LIST_MB)));
    }

    /** Tamanho mínimo da lista em KB (0 = sem mínimo). Respostas menores costumam ser páginas de erro do painel. */
    public int minListKb() {
        return Math.max(0, Math.min(maxListMb() * 1024 - 1, settings.getInt(MIN_LIST_KEY, DEFAULT_MIN_LIST_KB)));
    }

    /** Ajusta os dois limites juntos (o par é validado: o mínimo fica abaixo do máximo). `null` mantém o valor atual. */
    public void setListLimits(Integer minKb, Integer maxMb) {
        int max = maxMb != null ? maxMb : maxListMb();
        int min = minKb != null ? minKb : minListKb();
        if (max < MIN_MAX_LIST_MB || max > MAX_MAX_LIST_MB) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "O máximo deve ficar entre " + MIN_MAX_LIST_MB + " e " + MAX_MAX_LIST_MB + " MB");
        }
        if (min < 0 || min >= max * 1024) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "O mínimo deve ficar entre 0 KB e o máximo (" + max + " MB)");
        }
        settings.setInt(MAX_LIST_KEY, max);
        settings.setInt(MIN_LIST_KEY, min);
        cache.clear(); // listas antes recusadas por tamanho podem agora ser carregadas
    }

    // ---------- fontes ----------

    public List<ChannelSource> sources(String section) { return repo.findAllBySectionOrderByPositionAscIdAsc(normalizeSection(section)); }

    static String normalizeSection(String section) { return "IPTV".equalsIgnoreCase(section) ? "IPTV" : "TV"; }

    public ChannelSource addSource(String name, String url, String origin, String section) { return addSource(name, url, origin, section, "M3U", null, null); }

    /** `kind`: M3U (link), TEXT (lista colada em `content`) ou STALKER (portal em `url` + `mac`). */
    public ChannelSource addSource(String name, String url, String origin, String section, String kind, String mac, String content) {
        if (name == null || name.isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Informe um nome");
        String k = kind == null || kind.isBlank() ? "M3U" : kind.trim().toUpperCase();
        if (!List.of("M3U", "TEXT", "STALKER").contains(k)) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Tipo de lista inválido");
        url = url == null ? null : url.trim();
        ChannelSource s = new ChannelSource();
        if (k.equals("TEXT")) {
            if (content == null || content.isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Cole o conteúdo da lista");
            if (content.length() > maxListMb() * 1024 * 1024) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "TOO_BIG", "Lista grande demais (limite atual: " + maxListMb() + " MB).");
            }
            if (M3uParser.parse(content).isEmpty()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "EMPTY_LIST", "Nenhum canal, filme ou episódio com endereço http(s) foi encontrado no texto");
            }
            s.setContent(content);
            url = null;
        } else {
            if (url == null || !(url.startsWith("http://") || url.startsWith("https://"))) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION",
                    k.equals("STALKER") ? "O portal precisa começar com http:// ou https://" : "A URL precisa começar com http:// ou https://");
            }
            if (k.equals("STALKER")) {
                String m = Stalker.normalizeMac(mac);
                if (!Stalker.MAC.matcher(m).matches()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "MAC inválido (formato 00:1A:79:XX:XX:XX)");
                s.setMac(m);
            }
        }
        s.setKind(k);
        s.setName(name.trim());
        s.setUrl(url);
        if (origin != null && !origin.isBlank()) s.setOrigin(origin.trim());
        s.setSection(normalizeSection(section));
        s.setPosition(100 + (int) repo.count());
        return repo.save(s);
    }

    public void deleteSource(long id) {
        ChannelSource s = repo.findById(id).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NO_SOURCE", "Lista não encontrada"));
        if (s.isBuiltin()) throw new ApiException(HttpStatus.BAD_REQUEST, "BUILTIN", "Listas padrão não podem ser removidas");
        repo.delete(s);
        cache.remove(id);
        resolved.keySet().removeIf(k -> k.startsWith(id + ":"));
    }

    // ---------- canais ----------

    public List<Channel> channels(long sourceId) {
        List<M3uParser.Entry> entries = entries(sourceId);
        List<Channel> out = new ArrayList<>();
        for (int i = 0; i < entries.size(); i++) {
            M3uParser.Entry e = entries.get(i);
            out.add(new Channel(i, e.name(), e.logo(), e.group().split(";")[0], GenreClassifier.classify(e.group(), e.name()),
                isHls(e.url()), isDirectVideo(e.url()), playUrl(sourceId, i)));
        }
        return out;
    }

    /** Itens da lista (em cache por 1 h; portais Stalker por 6 h). A mesma instância é devolvida enquanto o cache vale. */
    List<M3uParser.Entry> entries(long sourceId) {
        ChannelSource src = source(sourceId);
        Cached c = cache.get(sourceId);
        if (c == null || c.expires() < System.currentTimeMillis()) {
            String kind = src.getKind() == null ? "M3U" : src.getKind();
            List<M3uParser.Entry> list = switch (kind) {
                case "TEXT" -> M3uParser.parse(src.getContent() == null ? "" : src.getContent());
                case "STALKER" -> stalkerEntries(src);
                default -> linkEntries(src);
            };
            c = new Cached(List.copyOf(list), System.currentTimeMillis() + ("STALKER".equals(kind) ? 6 : 1) * 3600_000L);
            cache.put(sourceId, c);
        }
        return c.entries();
    }

    private ChannelSource source(long sourceId) {
        return repo.findById(sourceId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NO_SOURCE", "Lista não encontrada"));
    }

    private static final Pattern VIDEO_PATH = Pattern.compile("\\.(mp4|m4v|mkv|webm|avi|mov)$", Pattern.CASE_INSENSITIVE);

    private static final Pattern STREAM_LINK = Pattern.compile("(/live/.*|/(master|index|playlist|chunklist)[^/]*)\\.m3u8$", Pattern.CASE_INSENSITIVE);

    /** Link: lista M3U, playlist HLS de um canal só (.m3u8 direto) ou arquivo de vídeo. */
    private List<M3uParser.Entry> linkEntries(ChannelSource src) {
        String url = src.getUrl();
        if (VIDEO_PATH.matcher(url.split("[?#]", 2)[0]).find()) return List.of(new M3uParser.Entry(src.getName(), null, "Filmes", url));
        byte[] data;
        try {
            data = fetch(URI.create(url), maxListMb() * 1024 * 1024);
        } catch (ApiException e) {
            // link de um canal (…/live/…/master.m3u8) com o servidor instável: vira o canal; o player tenta de novo ao abrir
            if (STREAM_LINK.matcher(url.split("[?#]", 2)[0]).find()) return List.of(new M3uParser.Entry(src.getName(), null, "Canais", url));
            throw e;
        }
        String text = new String(data, StandardCharsets.UTF_8);
        if (M3uParser.isHlsPlaylist(text)) return List.of(new M3uParser.Entry(src.getName(), null, "Canais", url));
        int min = minListKb() * 1024;
        if (data.length < min) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "TOO_SMALL", "Lista pequena demais (" + data.length / 1024 + " KB; mínimo atual: " + min / 1024
                + " KB). O painel pode ter devolvido uma página de erro.");
        }
        return M3uParser.parse(text);
    }

    private List<M3uParser.Entry> stalkerEntries(ChannelSource src) {
        List<M3uParser.Entry> out = new ArrayList<>();
        try {
            Stalker.walk(this::getText, src.getUrl(), src.getMac(), out::add);
        } catch (IOException e) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "PORTAL_FAILED", e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERRUPTED", "Interrompido");
        }
        return out;
    }

    /** GET com cabeçalhos próprios (portal Stalker), passando pela mesma checagem de rede local. */
    String getText(String url, Map<String, String> headers) throws IOException, InterruptedException {
        HttpResponse<InputStream> r = open(URI.create(url), null, headers);
        try (InputStream in = r.body()) {
            if (r.statusCode() >= 400) throw new IOException("portal respondeu " + r.statusCode());
            return new String(in.readNBytes(MAX_PLAYLIST_BYTES), StandardCharsets.UTF_8);
        }
    }

    /** Endereço assinado do proxy para o item `index` da lista. */
    String playUrl(long sourceId, int index) {
        return "/api/channels/play/" + sourceId + "/" + index + "?t=" + sign("entry:" + sourceId + ":" + index);
    }

    static boolean isHls(String url) { return url.startsWith(Stalker.ITV) || url.toLowerCase().contains(".m3u8"); }

    private byte[] fetch(URI uri, int limit) {
        try {
            HttpResponse<InputStream> r = open(uri);
            try (InputStream in = r.body()) {
                byte[] data = in.readNBytes(limit + 1);
                if (r.statusCode() >= 400) throw new ApiException(HttpStatus.BAD_GATEWAY, "FETCH_FAILED", "O servidor da lista respondeu " + r.statusCode());
                if (data.length > limit) throw new ApiException(HttpStatus.BAD_GATEWAY, "TOO_BIG", "Lista grande demais (limite atual: " + limit / (1024 * 1024) + " MB).");
                return data;
            }
        } catch (IOException e) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "FETCH_FAILED", "Não foi possível baixar a lista: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERRUPTED", "Interrompido");
        }
    }

    // ---------- proxy de reprodução ----------

    /** Abre a URL seguindo redirecionamentos manualmente, validando cada destino contra SSRF. */
    private HttpResponse<InputStream> open(URI start) throws IOException, InterruptedException { return open(start, null, Map.of()); }

    private HttpResponse<InputStream> open(URI start, String range) throws IOException, InterruptedException { return open(start, range, Map.of()); }

    /** Vídeo que a tag &lt;video&gt; toca sem hls.js (filmes e séries das listas). */
    static boolean isDirectVideo(String url) {
        String path = url.split("[?#]", 2)[0].toLowerCase(); // sem URI.create: uma URL malformada não derruba a lista toda
        // MKV: Chrome/Edge tocam quando o vídeo é H.264/VP9 e o áudio AAC/Opus (comum nas listas IPTV)
        if (url.startsWith(Stalker.VOD)) return true;
        return path.endsWith(".mp4") || path.endsWith(".m4v") || path.endsWith(".webm") || path.endsWith(".mkv");
    }

    private HttpResponse<InputStream> open(URI start, String range, Map<String, String> extra) throws IOException, InterruptedException {
        URI uri = start;
        for (int hop = 0; hop < 5; hop++) {
            assertPublic(uri);
            HttpRequest.Builder b = HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(25))
                .header("User-Agent", extra.getOrDefault("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) StreamHub")).header("Accept-Encoding", "identity");
            extra.forEach((k, v) -> { if (!k.equals("User-Agent")) b.header(k, v); });
            if (range != null) b.header("Range", range);
            HttpRequest req = b.GET().build();
            HttpResponse<InputStream> r = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
            int code = r.statusCode();
            if (code >= 300 && code < 400 && r.headers().firstValue("Location").isPresent()) {
                r.body().close();
                uri = uri.resolve(r.headers().firstValue("Location").get());
                continue;
            }
            return r;
        }
        throw new IOException("redirecionamentos demais");
    }

    private static void assertPublic(URI uri) throws IOException {
        String scheme = uri.getScheme();
        if (scheme == null || !(scheme.equals("http") || scheme.equals("https")) || uri.getHost() == null) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "BAD_URL", "URL inválida");
        }
        for (InetAddress a : InetAddress.getAllByName(uri.getHost())) {
            byte[] b = a.getAddress();
            boolean uniqueLocal6 = b.length == 16 && (b[0] & 0xFE) == 0xFC;
            if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || a.isSiteLocalAddress()
                || a.isMulticastAddress() || uniqueLocal6) {
                throw new ApiException(HttpStatus.FORBIDDEN, "PRIVATE_ADDRESS", "Endereços da rede local não são permitidos");
            }
        }
    }

    /** Entrada de um canal da lista: o endereço original fica só no servidor. */
    public Proxied proxyEntry(long sourceId, int index, String token, String range) {
        if (!MessageDigest.isEqual(sign("entry:" + sourceId + ":" + index).getBytes(StandardCharsets.UTF_8), token.getBytes(StandardCharsets.UTF_8))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "BAD_TOKEN", "Assinatura inválida");
        }
        // Abrir um item só precisa das entradas em cache; montar o catálogo inteiro aqui
        // recalculava gêneros e assinaturas de todos os itens a cada reprodução.
        List<M3uParser.Entry> entries = entries(sourceId);
        if (index < 0 || index >= entries.size()) throw new ApiException(HttpStatus.NOT_FOUND, "NO_CHANNEL", "Canal não encontrado");
        String url = entries.get(index).url();
        if (url.startsWith("stalker://")) url = resolveStalker(sourceId, index, url);
        return proxyUrl(url, range);
    }

    /** Links resolvidos de portais Stalker (o vídeo pede várias faixas de bytes; não vale um create_link por pedido). */
    private record Resolved(String url, long expires) {}

    private final ConcurrentHashMap<String, Resolved> resolved = new ConcurrentHashMap<>();

    private String resolveStalker(long sourceId, int index, String url) {
        String key = sourceId + ":" + index;
        Resolved r = resolved.get(key);
        if (r != null && r.expires() > System.currentTimeMillis()) return r.url();
        ChannelSource src = source(sourceId);
        Stalker.Ref ref = Stalker.parse(url);
        try {
            String link = Stalker.createLink(this::getText, src.getUrl(), src.getMac(), ref.type(), ref.cmd());
            // canais: o player do navegador toca HLS; os portais costumam servir o mesmo canal em m3u8
            if (ref.type().equals("itv")) link = M3uParser.toHls(link.replace("extension=ts", "extension=m3u8"));
            if (resolved.size() > 5000) resolved.clear();
            resolved.put(key, new Resolved(link, System.currentTimeMillis() + 5 * 60_000));
            return link;
        } catch (IOException e) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "CHANNEL_DOWN", "Portal: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERRUPTED", "Interrompido");
        }
    }

    /** Itens reescritos das playlists (sub-playlists, segmentos, chaves). */
    public Proxied proxyShort(String id, String range) {
        String url = shortLinks.get(id);
        if (url == null) throw new ApiException(HttpStatus.NOT_FOUND, "LINK_EXPIRED", "Link expirado: reabra o canal");
        return proxyUrl(url, range);
    }

    private Proxied proxyUrl(String url, String range) {
        try {
            URI uri = URI.create(url);
            HttpResponse<InputStream> r = open(uri, range);
            InputStream upstream = r.body();
            if (r.headers().firstValue("Content-Encoding").orElse("").toLowerCase().contains("gzip")) {
                upstream = new java.util.zip.GZIPInputStream(upstream); // alguns servidores comprimem mesmo sem pedir
            }
            String type = r.headers().firstValue("Content-Type").orElse("application/octet-stream");
            boolean playlist = uri.getPath().toLowerCase().endsWith(".m3u8") || type.toLowerCase().contains("mpegurl");
            if (!playlist) {
                Map<String, String> headers = new LinkedHashMap<>();
                for (String h : PASS_HEADERS) r.headers().firstValue(h).ifPresent(v -> headers.put(h, v));
                return new Proxied(r.statusCode(), type, null, upstream, headers);
            }
            byte[] data;
            try (InputStream in = upstream) {
                data = in.readNBytes(MAX_PLAYLIST_BYTES);
            }
            String text = new String(data, StandardCharsets.UTF_8);
            if (!text.startsWith("#EXTM3U")) return new Proxied(r.statusCode(), type, data, null);
            return new Proxied(r.statusCode(), "application/vnd.apple.mpegurl", rewrite(text, r.uri()).getBytes(StandardCharsets.UTF_8), null);
        } catch (ApiException e) {
            throw e;
        } catch (IOException e) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "CHANNEL_DOWN", "Canal indisponível: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERRUPTED", "Interrompido");
        }
    }

    /** Reescreve os endereços da playlist HLS para passarem pelo proxy. */
    private String rewrite(String playlist, URI base) {
        StringBuilder out = new StringBuilder();
        for (String line : playlist.split("\\r?\\n")) {
            if (line.isBlank()) {
                out.append('\n');
            } else if (line.startsWith("#")) {
                Matcher m = URI_ATTR.matcher(line);
                out.append(m.replaceAll(mr -> Matcher.quoteReplacement("URI=\"" + signedUrl(base.resolve(mr.group(1)).toString()) + "\""))).append('\n');
            } else {
                out.append(signedUrl(base.resolve(line.trim()).toString())).append('\n');
            }
        }
        return out.toString();
    }

    private String signedUrl(String url) {
        String id = sign("r:" + url).substring(0, 22);
        shortLinks.put(id, url);
        return "/api/channels/r/" + id;
    }

    private String sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(MessageDigest.getInstance("SHA-256").digest(("channels|" + secret).getBytes(StandardCharsets.UTF_8)), "HmacSHA256"));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
