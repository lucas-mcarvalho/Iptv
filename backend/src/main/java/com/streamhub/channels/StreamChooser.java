package com.streamhub.channels;

import java.net.URI;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import org.springframework.stereotype.Service;

/**
 * Escolhe de qual lista abrir um canal: testa as opções e lembra (enquanto o servidor está no ar) de quais falharam ou
 * demoraram. As notas são as mesmas dos apps: abrir vem antes de tudo; depois estabilidade e velocidade; a qualidade desempata.
 */
@Service
public class StreamChooser {
    /** Uma opção do canal: item `index` da lista `source`. `id`: como a tela a chama. `account`: o que divide o mesmo limite de telas. */
    record Option(String id, long source, int index, int quality, String url, String account) {}

    /** O que já se sabe de um endereço. `risk`: 0 = sempre abriu bem; cada falha soma 1 e pesa a metade a cada dia. */
    record Track(double risk, int readyMs, long at) {
        static final Track NEW = new Track(0, 0, 0);
        double now(long now) { return risk * Math.pow(0.5, Math.max(0, now - at) / 86_400_000.0); }
    }

    private record Panel(String base, String user, String pass) {}

    private record Screens(int max, int active, long at) {}

    static final int PROBE_MS = 5000;
    private static final long GRACE_MS = 900;
    private static final long FRESH_MS = 20_000, JUST_USED_MS = 30_000;
    private static final Pattern STREAM = Pattern.compile("^/(?:live/)?([^/]+)/([^/]+)/\\d+(?:\\.\\w+)?$");

    private final ChannelService channels;
    private final ConcurrentHashMap<String, Track> health = new ConcurrentHashMap<>();
    /** Um teste por vez em cada conta, mesmo que a tela troque de canal no meio. */
    private final ConcurrentHashMap<String, Semaphore> accounts = new ConcurrentHashMap<>();
    /** A procura em andamento de cada tela: uma nova cancela a anterior. */
    private final ConcurrentHashMap<String, Thread> searches = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Screens> screens = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> used = new ConcurrentHashMap<>();

    public StreamChooser(ChannelService channels) { this.channels = channels; }

    // ---------- notas ----------

    private Track track(Option o) { return health.getOrDefault(o.url(), Track.NEW); }

    private int base(Option o) { return o.quality() * 8 - (int) (track(o).now(System.currentTimeMillis()) * 30); }

    private static int delay(int ms) { return ms < 1200 ? 0 : ms < 2500 ? 6 : 30; }

    private int measured(Option o, Race.Signal s) {
        return base(o) - delay(s.readyMs()) - (s.kbps() > 0 && s.kbps() <= 1200 ? 25 : 0) - (s.finite() ? 50 : 0);
    }

    private void remember(Option o, double risk, int readyMs) {
        if (health.size() > 20_000) health.clear();
        health.put(o.url(), new Track(risk, readyMs, System.currentTimeMillis()));
    }

    /** Abriu no teste, mas a tela não conseguiu tocar (ou caiu no meio). */
    void failed(Option o) { remember(o, Math.min(3, track(o).now(System.currentTimeMillis()) + 1), track(o).readyMs()); }

    private void opened(Option o, int readyMs) { remember(o, track(o).now(System.currentTimeMillis()) * 0.5, readyMs); }

    // ---------- escolha ----------

    /** A melhor opção que abre agora, ou `null`. `screen` identifica a tela: uma procura nova cancela a anterior dela. */
    Option best(List<Option> options, String screen) throws InterruptedException {
        List<Option> order = new ArrayList<>(options);
        order.sort(Comparator.comparingInt((Option o) -> base(o) - delay(track(o).readyMs())).reversed()); // estável: no empate, a ordem das listas
        Thread me = Thread.currentThread();
        if (screen != null) synchronized (searches) {
            Thread old = searches.put(screen, me);
            if (old != null) old.interrupt();
        }
        Set<String> down = ConcurrentHashMap.newKeySet();
        try {
            Race.Winner<Option> w = new Race<Option>(Option::account, this::base, this::measured, this::busy, o -> test(o, down), this::failed, GRACE_MS).run(order);
            if (w == null) return null;
            opened(w.option(), w.signal().readyMs());
            used.put(w.option().account(), System.currentTimeMillis());
            return w.option();
        } finally {
            if (screen != null) synchronized (searches) { searches.remove(screen, me); }
            Thread.interrupted(); // a linha de execução volta limpa para o servidor
        }
    }

    /** `down`: servidores que nem responderam nesta procura; a conta pode ter outro endereço que funcione. */
    private Race.Check test(Option o, Set<String> down) throws InterruptedException {
        String server = o.url().split("/", 4).length > 2 ? o.url().split("/", 4)[2] : o.url();
        if (down.contains(server)) return Race.Check.bad(false);
        Semaphore one = accounts.computeIfAbsent(o.account(), k -> new Semaphore(1));
        one.acquire();
        try {
            Race.Check r = channels.probe(o.source(), o.index(), o.url(), PROBE_MS);
            if (!r.hostDown()) return r;
            down.add(server);
            return Race.Check.bad(false);
        } finally {
            one.release();
        }
    }

    // ---------- limite de telas ----------

    /** A conta já está com todas as telas em uso por outro aparelho? Um teste nela derrubaria quem está assistindo. */
    private boolean busy(Option o) {
        Panel p = panel(o.url());
        long now = System.currentTimeMillis();
        if (p == null || now - used.getOrDefault(o.account(), 0L) < JUST_USED_MS) return false;
        Screens s = screens.get(o.account());
        if (s == null || now - s.at() > FRESH_MS) {
            s = ask(p, now);
            screens.put(o.account(), s);
        }
        return s.max() > 0 && s.active() >= s.max();
    }

    private static final Pattern MAX = Pattern.compile("\"max_connections\"\\s*:\\s*\"?(\\d+)"), ACTIVE = Pattern.compile("\"active_cons\"\\s*:\\s*\"?(\\d+)");

    private Screens ask(Panel p, long now) {
        try {
            String info = channels.getText(p.base() + "/player_api.php?username=" + p.user() + "&password=" + p.pass(), Map.of(), 1500);
            return new Screens(number(MAX, info), number(ACTIVE, info), now);
        } catch (Exception e) { // não respondeu: segue sem saber
            if (e instanceof InterruptedException) Thread.currentThread().interrupt();
            return new Screens(0, 0, now);
        }
    }

    private static int number(Pattern p, String text) {
        Matcher m = p.matcher(text);
        try { return m.find() ? Integer.parseInt(m.group(1)) : 0; } catch (NumberFormatException e) { return 0; }
    }

    private static Panel panel(String url) {
        try {
            URI u = URI.create(url);
            Matcher m = u.getRawPath() == null ? null : STREAM.matcher(u.getRawPath());
            return m == null || !m.matches() ? null : new Panel(u.getScheme() + "://" + u.getRawAuthority(), m.group(1), m.group(2));
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    /** O que divide o mesmo limite de telas: servidor e usuário, o portal ou, sem saber, o servidor. */
    static String account(long source, String url) {
        if (url.startsWith("stalker:")) return "portal:" + source;
        Panel p = panel(url);
        try {
            String host = URI.create(url).getHost();
            return p != null ? host + "|" + p.user() : host != null ? host : url;
        } catch (IllegalArgumentException e) {
            return url;
        }
    }
}
