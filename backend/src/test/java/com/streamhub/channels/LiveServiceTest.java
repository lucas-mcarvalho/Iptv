package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.streamhub.config.ApiException;
import com.streamhub.config.AppSettingsService;
import com.streamhub.metadata.TmdbClient;
import com.sun.net.httpserver.HttpServer;

/** Várias listas de verdade, em servidores locais: junção dos canais, escolha da melhor, queda e salvos. */
class LiveServiceTest {
    /** Painel de mentira: a lista em /get.php e os canais em /u/p/N.m3u8. */
    private static final class Panel {
        final HttpServer http;
        final String names, user;
        final Set<String> broken = ConcurrentHashMap.newKeySet();
        final AtomicInteger open = new AtomicInteger(), peak = new AtomicInteger(), serial = new AtomicInteger(), lists = new AtomicInteger();
        volatile boolean down, full;
        volatile int delayMs;

        Panel(String user, String names) throws Exception {
            this.user = user;
            this.names = names;
            http = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            http.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
            http.createContext("/", x -> {
                String path = x.getRequestURI().getPath();
                try {
                    if (!path.equals("/player_api.php")) Thread.sleep(delayMs);
                    String body;
                    int code = 200;
                    if (path.equals("/get.php")) { lists.incrementAndGet(); body = list(); }
                    else if (path.equals("/player_api.php")) body = "{\"user_info\":{\"max_connections\":\"1\",\"active_cons\":" + (full ? 1 : 0) + "}}";
                    else {
                        peak.accumulateAndGet(open.incrementAndGet(), Math::max);
                        try {
                            Thread.sleep(20);
                            String id = path.replaceAll(".*/(\\d+)[^/]*$", "$1");
                            if (down || broken.contains(id)) { code = 404; body = "<html>fora do ar</html>"; }
                            else if (path.endsWith(".m3u8")) body = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\n" + serial.incrementAndGet() + "/" + id + "-seg.ts\n";
                            else body = "G".repeat(188 * 20);
                        } finally { open.decrementAndGet(); }
                    }
                    if (down && path.equals("/get.php")) { code = 500; body = "x"; }
                    byte[] b = body.getBytes(StandardCharsets.UTF_8);
                    x.sendResponseHeaders(code, b.length);
                    x.getResponseBody().write(b);
                } catch (InterruptedException e) { /* fim do teste */ } finally { x.close(); }
            });
            http.start();
        }

        String url(String path) { return "http://127.0.0.1:" + http.getAddress().getPort() + path; }

        String list() {
            StringBuilder s = new StringBuilder("#EXTM3U\n");
            int i = 1;
            for (String n : names.split(",")) s.append("#EXTINF:-1 group-title=\"Canais\",").append(n).append('\n').append(url("/" + user + "/p/" + i++)).append(".m3u8\n");
            return s.toString();
        }
    }

    private final List<Panel> panels = new ArrayList<>();
    private final List<ChannelSource> sources = new ArrayList<>();
    private final List<IptvLibraryEntry> library = new ArrayList<>();
    private ChannelService channels;
    private LiveService live;
    private IptvLibraryService lib;
    private Panel a, b;

    private Panel panel(String name, String names) throws Exception {
        Panel p = new Panel("u" + panels.size(), names);
        panels.add(p);
        ChannelSource s = new ChannelSource();
        s.setId((long) panels.size());
        s.setName(name);
        s.setUrl(p.url("/get.php?username=u&password=p"));
        s.setSection("IPTV");
        sources.add(s);
        return p;
    }

    @BeforeEach
    void start() throws Exception {
        ChannelSourceRepository repo = mock(ChannelSourceRepository.class);
        when(repo.findById(anyLong())).thenAnswer(x -> sources.stream().filter(s -> s.getId().equals(x.getArgument(0))).findFirst());
        when(repo.findAllBySectionOrderByPositionAscIdAsc("IPTV")).thenAnswer(x -> List.copyOf(sources));
        when(repo.save(any())).thenAnswer(x -> x.getArgument(0));
        AppSettingsService settings = mock(AppSettingsService.class);
        when(settings.getInt(anyString(), anyInt())).thenAnswer(x -> x.getArgument(1));
        channels = new ChannelService(repo, settings, "teste") { @Override void checkAddress(URI uri) { /* os servidores do teste são locais */ } };
        IptvService iptv = new IptvService(channels, repo, mock(TmdbClient.class));
        live = new LiveService(iptv, channels, new GuideService(channels, repo), new StreamChooser(channels));
        lib = new IptvLibraryService(library(), iptv, live);
        a = panel("Lista A", "ESPN HD,Globo SP FHD,Canal Só da A");
        b = panel("Lista B", "BR: ESPN FHD,|BR| GLOBO SAO PAULO HD,TNT FHD,ESPN 2 HD");
    }

    @AfterEach
    void stop() { panels.forEach(p -> p.http.stop(0)); }

    private IptvLibraryRepository library() {
        IptvLibraryRepository r = mock(IptvLibraryRepository.class);
        when(r.findAllBySourceIdAndListOrderByUpdatedAtDesc(anyLong(), anyString())).thenAnswer(x -> library.stream().filter(e -> e.getSourceId() == (long) x.getArgument(0) && e.getList().equals(x.getArgument(1))).toList());
        when(r.findAllByListAndTypeAndSourceIdNotOrderByUpdatedAtDesc(anyString(), anyString(), anyLong()))
            .thenAnswer(x -> library.stream().filter(e -> e.getSourceId() != (long) x.getArgument(2) && e.getType().equals(x.getArgument(1)) && e.getList().equals(x.getArgument(0))).toList());
        when(r.findAllByListAndType(anyString(), anyString())).thenAnswer(x -> library.stream().filter(e -> e.getType().equals(x.getArgument(1)) && e.getList().equals(x.getArgument(0))).toList());
        when(r.findBySourceIdAndListAndTypeAndItemId(anyLong(), anyString(), anyString(), anyString())).thenAnswer(x -> (Optional<?>) library.stream()
            .filter(e -> e.getSourceId() == (long) x.getArgument(0) && e.getList().equals(x.getArgument(1)) && e.getType().equals(x.getArgument(2)) && e.getItemId().equals(x.getArgument(3))).findFirst());
        when(r.save(any())).thenAnswer(x -> { if (!library.contains(x.getArgument(0))) library.add(x.getArgument(0)); return x.getArgument(0); });
        org.mockito.Mockito.doAnswer(x -> library.remove(x.getArgument(0))).when(r).delete(any());
        return r;
    }

    private LiveService.LivePage page(long source) { return live.page(source, null, null, null, false, null, null, 0, 100); }

    private String best(String id, String bad, String... skip) { return live.best(1, id, new LiveService.BestRequest(List.of(skip), bad, "tela")).id(); }

    @Test
    void juntaOsCanaisDasListas() {
        var p = page(1);
        assertEquals(List.of("ESPN", "Globo SP", "Canal Só da A", "TNT", "ESPN 2"), p.items().stream().map(LiveService.LiveChannel::name).toList());
        assertEquals(List.of("0", "1", "2", "2-2", "2-3"), p.items().stream().map(LiveService.LiveChannel::id).toList(), "a lista escolhida mantém os ids de sempre");
        assertEquals(List.of(101, 102, 103, 104, 105), p.items().stream().map(LiveService.LiveChannel::number).toList());
        var d = live.detail(1, "0");
        assertEquals(List.of("Full HD Lista B", "HD Lista A"), d.variants().stream().map(v -> v.label() + " " + v.list()).toList());
        assertEquals("0", live.detail(1, "2-0").channel().main(), "qualquer opção leva ao mesmo canal");
        sources.get(1).setEnabled(false);
        assertEquals(3, page(1).total(), "lista desligada não entra");
    }

    @Test
    void abrePelaMelhorETrocaQuandoCai() {
        assertEquals("2-0", best("0", null), "Full HD da lista B");
        assertEquals("0", best("0", "2-0", "2-0"), "a B caiu: abre pela A");
        b.down = true;
        assertEquals("0", best("0", null));
        a.down = true;
        assertNull(best("0", null), "nenhuma abre");
        assertTrue(a.peak.get() <= 1 && b.peak.get() <= 1, "nunca duas telas na mesma conta");
    }

    @Test
    void listaLentaNaoAtrasaEContaOcupadaAindaServe() {
        page(1);
        b.delayMs = 4000;
        long t = System.nanoTime();
        assertEquals("0", best("0", null));
        assertTrue((System.nanoTime() - t) / 1_000_000 < 2500);
        b.delayMs = 0;
        b.broken.add("1");
        a.full = true; // outro aparelho já usa a conta da A: só serve porque a B não abre
        assertEquals("0", best("0", null));
    }

    @Test
    void mesmaContaEmDoisEnderecos() throws Exception {
        sources.remove(1);
        Panel c = new Panel("u0", "ESPN FHD"); // a mesma conta da lista A, em outro endereço
        panels.add(c);
        ChannelSource s = new ChannelSource();
        s.setId(3L); s.setName("Lista C"); s.setUrl(c.url("/get.php?username=u&password=p")); s.setSection("IPTV");
        sources.add(s);
        assertEquals(3, page(1).total());
        c.delayMs = 20_000;
        assertEquals("0", best("0", null), "o endereço travado não impede o outro");
    }

    @Test
    void enderecoDoTrechoNaoMudaAntesDaInterrogacao() {
        String play = live.detail(1, "0").variants().get(0).playUrl();
        var q = org.springframework.web.util.UriComponentsBuilder.fromUriString(play).build();
        int source = Integer.parseInt(q.getPathSegments().get(3)), index = Integer.parseInt(q.getPathSegments().get(4));
        java.util.function.Supplier<String> piece = () -> new String(channels.proxyEntry(source, index, q.getQueryParams().getFirst("t"), q.getQueryParams().getFirst("k"), null).body(), StandardCharsets.UTF_8)
            .lines().filter(l -> l.startsWith("/")).findFirst().orElseThrow();
        String one = piece.get(), two = piece.get();
        assertTrue(!one.equals(two), "o servidor de origem mudou o endereço");
        assertEquals(one.split("\\?")[0], two.split("\\?")[0], "senão o hls.js para o canal");
        assertEquals(200, channels.proxyShort(two.split("k=")[1], null).status());
    }

    @Test
    void listaForaDoArNaoDerrubaAsOutras() {
        b.down = true;
        assertEquals(3, page(1).total());
        int asked = b.lists.get();
        page(1);
        assertEquals(asked, b.lists.get(), "não insiste a cada tela");
        assertEquals(3, page(2).total(), "mesmo com a escolhida fora do ar, aparecem os canais das outras");
        sources.get(0).setEnabled(false);
        assertThrows(ApiException.class, () -> page(2));
    }

    @Test
    void salvosValemEmTodasAsListas() {
        lib.save(2, new IptvLibraryService.SaveRequest("LIVE", "0", "BR: ESPN FHD", null, "Canais", null));
        lib.save(1, new IptvLibraryService.SaveRequest("LIVE", "2-2", "TNT FHD", null, "Canais", null));
        assertEquals(Set.of("0", "2-2"), Set.copyOf(lib.saved(1).stream().map(IptvService.Item::id).toList()));
        assertEquals(Set.of("0", "2"), Set.copyOf(lib.saved(2).stream().map(IptvService.Item::id).toList()), "a mesma ESPN e a mesma TNT, vistas pela lista B");
        // remover a lista B: a ESPN continua salva pela A; a TNT só existia nela
        lib.moveChannels(2);
        sources.remove(1);
        channels.updateSource(1, "Lista A", null, null);
        var left = lib.saved(1);
        assertNotNull(left.stream().filter(i -> i.id().equals("0")).findFirst().orElseThrow().playUrl());
        lib.unsave(1, "LIVE", "0");
        assertTrue(lib.saved(1).stream().noneMatch(i -> i.id().equals("0")));
    }

    @Test
    void salvosAntigosContinuam() {
        IptvLibraryEntry e = new IptvLibraryEntry(); // salvo antes desta versão
        e.setSourceId(1L); e.setList("SAVED"); e.setType("LIVE"); e.setItemId("1"); e.setName("Globo SP FHD"); e.setUpdatedAt(Instant.now());
        library.add(e);
        assertEquals(List.of("1"), lib.saved(1).stream().map(IptvService.Item::id).toList());
        e.setItemId("0"); // a lista mudou de ordem: vale o nome
        assertEquals(List.of("1"), lib.saved(1).stream().map(IptvService.Item::id).toList());
    }
}
