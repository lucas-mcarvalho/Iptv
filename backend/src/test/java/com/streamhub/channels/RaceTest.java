package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.Test;

import com.streamhub.channels.Race.Check;
import com.streamhub.channels.Race.Signal;

class RaceTest {
    /** `ms`: quanto leva para responder; negativo = falha depois desse tempo. */
    private record Opt(String account, String name, int quality, int ms) {}

    private final ConcurrentLinkedQueue<String> tested = new ConcurrentLinkedQueue<>();
    private final ConcurrentLinkedQueue<String> bad = new ConcurrentLinkedQueue<>();
    private final Map<String, AtomicInteger> open = new ConcurrentHashMap<>();
    private volatile int peak;

    private String run(Set<String> busy, Opt... options) throws InterruptedException {
        Race<Opt> race = new Race<>(Opt::account, o -> o.quality() * 8, (o, s) -> o.quality() * 8, o -> busy.contains(o.account()), o -> {
            tested.add(o.name());
            AtomicInteger n = open.computeIfAbsent(o.account(), k -> new AtomicInteger());
            peak = Math.max(peak, n.incrementAndGet());
            try { Thread.sleep(Math.abs(o.ms())); } finally { n.decrementAndGet(); }
            return o.ms() < 0 ? Check.bad(false) : Check.ok(new Signal(o.ms(), 0, false));
        }, o -> bad.add(o.name()), 200);
        var w = race.run(List.of(options));
        return w == null ? null : w.option().name();
    }

    private static long ms(long since) { return (System.nanoTime() - since) / 1_000_000; }

    @Test
    void listaLentaNaoAtrasa() throws Exception {
        long t = System.nanoTime();
        assertEquals("boa", run(Set.of(), new Opt("a", "lenta", 5, 5000), new Opt("b", "boa", 4, 30)));
        assertTrue(ms(t) < 1500, "levou " + ms(t));
        assertTrue(bad.isEmpty(), "quem não teve tempo de responder não conta como falha");
    }

    @Test
    void esperaUmPoucoPelaMelhor() throws Exception {
        assertEquals("melhor", run(Set.of(), new Opt("a", "melhor", 5, 100), new Opt("b", "rapida", 1, 10)));
    }

    @Test
    void naoEsperaQuandoAsOutrasNaoPodemSerMelhores() throws Exception {
        long t = System.nanoTime();
        assertEquals("boa", run(Set.of(), new Opt("a", "boa", 5, 10), new Opt("b", "pior", 1, 5000)));
        assertTrue(ms(t) < 190, "levou " + ms(t));
    }

    @Test
    void umTestePorVezNaMesmaConta() throws Exception {
        assertEquals("a3", run(Set.of(), new Opt("a", "a1", 5, -20), new Opt("a", "a2", 4, -20), new Opt("a", "a3", 3, 20)));
        assertEquals(1, peak);
        assertEquals(List.of("a1", "a2"), List.copyOf(bad));
    }

    @Test
    void contaOcupadaSoSeNenhumaOutraServir() throws Exception {
        assertEquals("livre", run(Set.of("b"), new Opt("a", "livre", 1, 10), new Opt("b", "ocupada", 5, 1)));
        assertEquals(List.of("livre"), List.copyOf(tested));
        assertEquals("ocupada", run(Set.of("b"), new Opt("a", "morta", 1, -10), new Opt("b", "ocupada", 5, 1)));
    }

    @Test
    void nenhumaAbre() throws Exception {
        assertNull(run(Set.of(), new Opt("a", "x", 1, -5), new Opt("b", "y", 1, -5)));
    }

    @Test
    void trocarDeCanalFechaOsTestes() throws Exception {
        Thread t = Thread.startVirtualThread(() -> { try { run(Set.of(), new Opt("a", "x", 1, 5000), new Opt("b", "y", 1, 5000)); } catch (InterruptedException e) { /* esperado */ } });
        Thread.sleep(100);
        t.interrupt();
        t.join(1000);
        Thread.sleep(50);
        assertEquals(0, open.values().stream().mapToInt(AtomicInteger::get).sum());
    }
}
