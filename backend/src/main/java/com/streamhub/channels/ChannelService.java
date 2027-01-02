package com.streamhub.channels;

import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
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
    private static final int TIMEOUT_MS = 25_000;
    /** Navegador comum: alguns servidores respondem 403 a User-Agents que não conhecem. */
    private static final String USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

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
    /** HTTP/1.1: painéis IPTV não falam HTTP/2, e o pedido de upgrade em http:// só confunde alguns deles. */
    private final HttpClient http = HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).connectTimeout(Duration.ofSeconds(6))
        .followRedirects(HttpClient.Redirect.NEVER).build();
    private final ConcurrentHashMap<Long, Cached> cache = new ConcurrentHashMap<>();
    private record Link(String url, Map<String, String> headers) {}

    /** Endereços reescritos das playlists HLS, por id curto (LRU): evita links gigantes com tokens longos. */
    private final java.util.Map<String, Link> shortLinks = java.util.Collections.synchronizedMap(
        new java.util.LinkedHashMap<>(1024, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(java.util.Map.Entry<String, Link> eldest) { return size() > MAX_SHORT_LINKS; }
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

    /** `kind`: M3U (link), TEXT (lista colada em `content`), STALKER (portal em `url` + `mac`) ou EPG (guia XMLTV em `url`). */
    public ChannelSource addSource(String name, String url, String origin, String section, String kind, String mac, String content) {
        if (name == null || name.isBlank()) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Informe um nome");
        String k = kind == null || kind.isBlank() ? "M3U" : kind.trim().toUpperCase();
        if (!List.of("M3U", "TEXT", "STALKER", "EPG").contains(k)) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Tipo de lista inválido");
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

    /** Nome, endereço e se a lista está ligada; o que vier vazio (`null`) continua como está. */
    public ChannelSource updateSource(long id, String name, String url, Boolean enabled) {
        ChannelSource s = source(id);
        if (name != null && !name.isBlank()) s.setName(name.trim());
        if (enabled != null) s.setEnabled(enabled);
        boolean moved = url != null && !url.isBlank() && !url.trim().equals(s.getUrl());
        if (moved) {
            if ("TEXT".equals(s.getKind())) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Esta lista foi colada e não tem endereço");
            if (!url.trim().matches("https?://.+")) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "A URL precisa começar com http:// ou https://");
            s.setUrl(url.trim());
        }
        s = repo.save(s);
        if (moved) forget(id);
        return s;
    }

    private void forget(long id) {
        cache.remove(id);
        guideUrls.remove(id);
        resolved.keySet().removeIf(k -> k.startsWith(id + ":"));
    }

    public void deleteSource(long id) {
        ChannelSource s = source(id);
        if (s.isBuiltin()) throw new ApiException(HttpStatus.BAD_REQUEST, "BUILTIN", "Listas padrão não podem ser removidas");
        repo.delete(s);
        forget(id);
    }

    // ---------- canais ----------

    public List<Channel> channels(long sourceId) {
        List<M3uParser.Entry> entries = entries(sourceId);
        List<Channel> out = new ArrayList<>();
        for (int i = 0; i < entries.size(); i++) {
            M3uParser.Entry e = entries.get(i);
            out.add(new Channel(i, e.name(), e.logo(), e.group().split(";")[0], GenreClassifier.classify(e.group(), e.name()),
                isHls(e.url()), isDirectVideo(e.url()), playUrl(sourceId, i, e.url())));
        }
        return out;
    }

    /** A lista já foi baixada? (Sem isso, abri-la pode levar o tempo do download.) */
    boolean loaded(long sourceId) { return cache.containsKey(sourceId); }

    private final ConcurrentHashMap<Long, Object> loadLocks = new ConcurrentHashMap<>();
    private final java.util.Set<Long> refreshing = ConcurrentHashMap.newKeySet();

    /**
     * Itens da lista (em cache por 1 h; portais Stalker por 6 h). A mesma instância é devolvida enquanto o cache vale.
     * Vencido o prazo, a lista antiga continua valendo enquanto a nova baixa em segundo plano: listas de dezenas de MB
     * faziam quem abrisse um canal nessa hora esperar o download inteiro.
     */
    List<M3uParser.Entry> entries(long sourceId) {
        ChannelSource src = source(sourceId);
        Cached c = cache.get(sourceId);
        if (c == null) {
            synchronized (loadLocks.computeIfAbsent(sourceId, k -> new Object())) { // pedidos juntos: um só download
                c = cache.get(sourceId);
                if (c == null) {
                    c = load(src);
                    cache.put(sourceId, c);
                }
            }
        } else if (c.expires() < System.currentTimeMillis() && refreshing.add(sourceId)) {
            Cached old = c;
            Thread.ofVirtual().name("lista-" + sourceId).start(() -> {
                try {
                    Cached fresh;
                    try {
                        fresh = load(src);
                    } catch (RuntimeException e) { // servidor da lista fora do ar: segue com a antiga e tenta de novo em 5 min
                        fresh = new Cached(old.entries(), System.currentTimeMillis() + 5 * 60_000L);
                    }
                    cache.replace(sourceId, old, fresh); // se a lista foi removida ou recarregada nesse meio-tempo, não mexe
                } finally {
                    refreshing.remove(sourceId);
                }
            });
        }
        return c.entries();
    }

    private Cached load(ChannelSource src) {
        String kind = src.getKind() == null ? "M3U" : src.getKind();
        List<M3uParser.Entry> list = switch (kind) {
            case "EPG" -> List.of();
            case "TEXT" -> {
                String text = src.getContent() == null ? "" : src.getContent();
                guideUrls.put(src.getId(), M3uParser.guideUrls(text));
                yield M3uParser.parse(text);
            }
            case "STALKER" -> stalkerEntries(src);
            default -> linkEntries(src);
        };
        return new Cached(List.copyOf(list), System.currentTimeMillis() + ("STALKER".equals(kind) ? 6 : 1) * 3600_000L);
    }

    /** Guias que cada lista informa no cabeçalho (conhecidos depois que ela é carregada). */
    private final ConcurrentHashMap<Long, List<String>> guideUrls = new ConcurrentHashMap<>();

    List<String> guideUrls(long sourceId) { return guideUrls.getOrDefault(sourceId, List.of()); }

    /** Abre um arquivo grande (guia de programação) em fluxo, com a mesma checagem de rede local. */
    InputStream openStream(String url) throws IOException, InterruptedException {
        HttpResponse<InputStream> r = open(URI.create(url));
        if (r.statusCode() >= 400) {
            r.body().close();
            throw new IOException("o servidor respondeu " + r.statusCode());
        }
        return r.body();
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
        guideUrls.put(src.getId(), M3uParser.guideUrls(text));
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
    String getText(String url, Map<String, String> headers) throws IOException, InterruptedException { return getText(url, headers, TIMEOUT_MS); }

    String getText(String url, Map<String, String> headers, int timeoutMs) throws IOException, InterruptedException {
        HttpResponse<InputStream> r = open(URI.create(url), null, headers, timeoutMs);
        try (InputStream in = r.body()) {
            if (r.statusCode() >= 400) throw new IOException("portal respondeu " + r.statusCode());
            return new String(in.readNBytes(MAX_PLAYLIST_BYTES), StandardCharsets.UTF_8);
        }
    }

    /** Endereço assinado do proxy para o item `index` da lista; `k` confere se a posição ainda é do mesmo item. */
    String playUrl(long sourceId, int index, String url) {
        return "/api/channels/play/" + sourceId + "/" + index + "?t=" + sign("entry:" + sourceId + ":" + index) + "&k=" + entryKey(url);
    }

    private static String entryKey(String url) { return Integer.toHexString(url.hashCode()); }

    /** Posição do item na lista atual: se ela foi atualizada depois que a tela abriu, a posição pode ser outra. */
    static int locate(List<M3uParser.Entry> entries, int index, String key) {
        boolean inside = index >= 0 && index < entries.size();
        if (key == null || (inside && entryKey(entries.get(index).url()).equals(key))) return inside ? index : -1;
        for (int i = 0; i < entries.size(); i++) if (entryKey(entries.get(i).url()).equals(key)) return i;
        return -1;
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

    /** Vídeo que a tag &lt;video&gt; toca sem hls.js (filmes e séries das listas). */
    static boolean isDirectVideo(String url) {
        String path = url.split("[?#]", 2)[0].toLowerCase(); // sem URI.create: uma URL malformada não derruba a lista toda
        // MKV: Chrome/Edge tocam quando o vídeo é H.264/VP9 e o áudio AAC/Opus (comum nas listas IPTV)
        if (url.startsWith(Stalker.VOD)) return true;
        return path.endsWith(".mp4") || path.endsWith(".m4v") || path.endsWith(".webm") || path.endsWith(".mkv");
    }

    private HttpResponse<InputStream> open(URI start, String range, Map<String, String> extra) throws IOException, InterruptedException {
        return open(start, range, extra, TIMEOUT_MS);
    }

    /** `timeoutMs`: espera pela resposta, somando os redirecionamentos. */
    private HttpResponse<InputStream> open(URI start, String range, Map<String, String> extra, int timeoutMs) throws IOException, InterruptedException {
        long until = System.nanoTime() + timeoutMs * 1_000_000L;
        URI uri = start;
        for (int hop = 0; hop < 5; hop++) {
            checkAddress(uri);
            HttpRequest.Builder b = HttpRequest.newBuilder(uri).timeout(Duration.ofNanos(Math.max(1_000_000, until - System.nanoTime())))
                .header("User-Agent", extra.getOrDefault("User-Agent", USER_AGENT)).header("Accept-Encoding", "identity");
            extra.forEach((k, v) -> { if (!k.equals("User-Agent")) b.header(k, v); });
            if (range != null) b.header("Range", range);
            HttpRequest req = b.GET().build();
            HttpResponse<InputStream> r = http.send(req, HttpResponse.BodyHandlers.ofInputStream());
            int code = r.statusCode();
            if (code >= 300 && code < 400 && r.headers().firstValue("Location").isPresent()) {
                discard(r);
                uri = uri.resolve(r.headers().firstValue("Location").get());
                continue;
            }
            return r;
        }
        throw new IOException("redirecionamentos demais");
    }

    /** Lê o corpo (curto) de um redirecionamento até o fim: fechar antes derrubaria a conexão, que o próximo pedido reaproveita. */
    private static void discard(HttpResponse<InputStream> r) throws IOException {
        try (InputStream in = r.body()) {
            if (r.headers().firstValueAsLong("Content-Length").orElse(Long.MAX_VALUE) <= 16 * 1024) in.readAllBytes();
        }
    }

    /** Nos testes, os servidores são locais. */
    void checkAddress(URI uri) throws IOException { assertPublic(uri); }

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
    public Proxied proxyEntry(long sourceId, int index, String token, String key, String range) {
        if (!MessageDigest.isEqual(sign("entry:" + sourceId + ":" + index).getBytes(StandardCharsets.UTF_8), token.getBytes(StandardCharsets.UTF_8))) {
            throw new ApiException(HttpStatus.FORBIDDEN, "BAD_TOKEN", "Assinatura inválida");
        }
        // Abrir um item só precisa das entradas em cache; montar o catálogo inteiro aqui
        // recalculava gêneros e assinaturas de todos os itens a cada reprodução.
        List<M3uParser.Entry> entries = entries(sourceId);
        int at = locate(entries, index, key);
        if (at < 0) throw new ApiException(HttpStatus.NOT_FOUND, "NO_CHANNEL", "Canal não encontrado");
        M3uParser.Entry entry = entries.get(at);
        String url = entry.url();
        if (url.startsWith("stalker://")) url = resolveStalker(sourceId, at, url);
        return proxyUrl(url, range, entry.headers());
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

    // ---------- teste de um canal ----------

    /**
     * O canal abre agora? Faz o mesmo caminho do player: playlist, qualidade e o começo do último pedaço de vídeo. Nada
     * fica aberto no fim. `url` confere se a posição ainda é do mesmo canal.
     */
    Race.Check probe(long sourceId, int index, String url, int limitMs) throws InterruptedException {
        long start = System.nanoTime(), until = start + limitMs * 1_000_000L;
        List<M3uParser.Entry> entries = entries(sourceId);
        int at = locate(entries, index, entryKey(url));
        if (at < 0) return Race.Check.bad(false);
        M3uParser.Entry e = entries.get(at);
        try {
            String from = url.startsWith("stalker://") ? resolveStalker(sourceId, at, url) : url;
            HttpResponse<InputStream> r = open(URI.create(from), null, e.headers(), left(until));
            String text;
            try (InputStream in = r.body(); Cut cut = closeAt(in, until)) {
                if (r.statusCode() >= 400) return Race.Check.bad(false);
                byte[] head = in.readNBytes(7);
                if (!new String(head, StandardCharsets.UTF_8).equals("#EXTM3U")) {
                    // vídeo direto: o navegador só toca os formatos conhecidos
                    return isDirectVideo(url) && !isHls(url) && video(head) ? Race.Check.ok(new Race.Signal(ms(start), 0, true)) : Race.Check.bad(false);
                }
                text = new String(in.readNBytes(MAX_PLAYLIST_BYTES), StandardCharsets.UTF_8);
            }
            if (!r.uri().toString().equals(from)) rememberFinal(from, r.uri().toString()); // o player aproveita o mesmo endereço
            URI base = r.uri();
            String sub = streamOf(text);
            if (sub != null) {
                HttpResponse<InputStream> r2 = open(base.resolve(sub), null, e.headers(), left(until));
                try (InputStream in = r2.body(); Cut cut = closeAt(in, until)) {
                    if (r2.statusCode() >= 400) return Race.Check.bad(false);
                    text = new String(in.readNBytes(MAX_PLAYLIST_BYTES), StandardCharsets.UTF_8);
                    base = r2.uri();
                }
            }
            String piece = lastPiece(text);
            if (piece == null) return Race.Check.bad(false);
            HttpResponse<InputStream> r3 = open(base.resolve(piece), null, e.headers(), left(until));
            try (InputStream in = r3.body(); Cut cut = closeAt(in, until)) {
                if (r3.statusCode() >= 400) return Race.Check.bad(false);
                long t = System.nanoTime();
                byte[] data = in.readNBytes(PROBE_BYTES);
                if (!video(data)) return Race.Check.bad(false);
                long took = Math.max(1, (System.nanoTime() - t) / 1_000_000);
                int kbps = data.length < PROBE_BYTES ? 0 : (int) Math.min(Integer.MAX_VALUE, data.length * 8L / took);
                return Race.Check.ok(new Race.Signal(ms(start), kbps, text.contains("#EXT-X-ENDLIST")));
            }
        } catch (ApiException | IllegalArgumentException x) {
            return Race.Check.bad(false);
        } catch (IOException x) { // não respondeu, ou demorou demais
            if (Thread.interrupted()) throw new InterruptedException();
            return Race.Check.bad(x instanceof HttpTimeoutException || x instanceof ConnectException || x instanceof UnknownHostException);
        }
    }

    private static final int PROBE_BYTES = 192 * 1024;

    private static int ms(long since) { return (int) ((System.nanoTime() - since) / 1_000_000); }

    private static int left(long until) throws IOException {
        long ms = (until - System.nanoTime()) / 1_000_000;
        if (ms <= 0) throw new HttpTimeoutException("demorou demais");
        return (int) ms;
    }

    private interface Cut extends AutoCloseable { @Override void close(); }

    /** O prazo da resposta não vale para o corpo: um servidor que para no meio é cortado aqui. */
    private static Cut closeAt(InputStream in, long until) {
        Thread t = Thread.startVirtualThread(() -> {
            try {
                Thread.sleep(Duration.ofNanos(Math.max(1, until - System.nanoTime())));
                in.close();
            } catch (InterruptedException | IOException e) { /* terminou a tempo */ }
        });
        return t::interrupt;
    }

    /** Algum vídeo chegou? (Painéis respondem "200 OK" com uma página de erro ou com nada.) */
    private static boolean video(byte[] data) {
        int i = 0;
        while (i < data.length && data[i] <= ' ' && data[i] > 0) i++;
        return i < data.length && data[i] != '<' && data[i] != '{';
    }

    /** Primeira qualidade de uma playlist principal; `null` se ela já é a do vídeo. */
    static String streamOf(String playlist) {
        boolean next = false;
        for (String line : playlist.split("\\r?\\n")) {
            if (line.startsWith("#EXT-X-STREAM-INF")) next = true;
            else if (next && !line.isBlank() && !line.startsWith("#")) return line.trim();
        }
        return null;
    }

    private static String lastPiece(String playlist) {
        String last = null;
        for (String line : playlist.split("\\r?\\n")) if (!line.isBlank() && !line.startsWith("#")) last = line.trim();
        return last;
    }

    /** Itens reescritos das playlists (sub-playlists, segmentos, chaves). */
    public Proxied proxyShort(String id, String range) {
        Link link = shortLinks.get(id);
        if (link == null) throw new ApiException(HttpStatus.NOT_FOUND, "LINK_EXPIRED", "Link expirado: reabra o canal");
        return proxyUrl(link.url(), range, link.headers());
    }

    /**
     * Endereço final das playlists cujo servidor redireciona. Os painéis mandam cada canal para outro servidor, e uma
     * playlist ao vivo é baixada de novo a cada segmento: sem guardar, cada recarga pagava o redirecionamento outra vez.
     */
    private final ConcurrentHashMap<String, Resolved> finalUrls = new ConcurrentHashMap<>();

    private void rememberFinal(String url, String target) {
        if (finalUrls.size() > 2000) finalUrls.clear();
        finalUrls.put(url, new Resolved(target, System.currentTimeMillis() + 5 * 60_000));
    }

    private Proxied proxyUrl(String url, String range, Map<String, String> extra) {
        Resolved known = range == null ? finalUrls.get(url) : null;
        if (known != null && known.expires() > System.currentTimeMillis()) {
            try {
                Proxied p = request(url, known.url(), null, extra);
                if (p.status() == 200 && p.body() != null) return p;
                if (p.stream() != null) p.stream().close();
            } catch (ApiException | IOException e) { /* o endereço venceu: volta ao original, abaixo */ }
        }
        if (known != null) finalUrls.remove(url, known);
        return request(url, url, range, extra);
    }

    /** `url`: endereço da lista ou da playlist; `target`: de onde baixar (o mesmo, ou o destino já conhecido do redirecionamento). */
    private Proxied request(String url, String target, String range, Map<String, String> extra) {
        try {
            URI uri = URI.create(target);
            HttpResponse<InputStream> r = open(uri, range, extra);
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
            if (r.statusCode() == 200 && target.equals(url) && !r.uri().equals(uri)) {
                rememberFinal(url, r.uri().toString());
            }
            return new Proxied(r.statusCode(), "application/vnd.apple.mpegurl", rewrite(text, r.uri(), extra).getBytes(StandardCharsets.UTF_8), null);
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
    private String rewrite(String playlist, URI base, Map<String, String> headers) {
        StringBuilder out = new StringBuilder();
        for (String line : playlist.split("\\r?\\n")) {
            if (line.isBlank()) {
                out.append('\n');
            } else if (line.startsWith("#")) {
                Matcher m = URI_ATTR.matcher(line);
                out.append(m.replaceAll(mr -> Matcher.quoteReplacement("URI=\"" + signedUrl(base.resolve(mr.group(1)).toString(), headers) + "\""))).append('\n');
            } else {
                out.append(signedUrl(base.resolve(line.trim()).toString(), headers)).append('\n');
            }
        }
        return out.toString();
    }

    /**
     * `headers`: os mesmos do canal, porque as sub-playlists e os segmentos costumam exigi-los também. O código vai depois
     * do `?` porque muitos servidores mudam o endereço do mesmo trecho a cada atualização da playlist, e o hls.js para o
     * canal quando a parte antes do `?` muda.
     */
    private String signedUrl(String url, Map<String, String> headers) {
        String id = sign("r:" + url + (headers.isEmpty() ? "" : "\n" + new java.util.TreeMap<>(headers))).substring(0, 22);
        shortLinks.put(id, new Link(url, headers));
        return "/api/channels/r/live?k=" + id;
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
