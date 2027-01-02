package com.streamhub.channels;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.function.ToIntBiFunction;
import java.util.function.ToIntFunction;

/**
 * Testa as opções de um canal e fica com a melhor (a mesma corrida dos apps). Cada conta faz um teste por vez, porque
 * muitas aceitam uma tela só; contas diferentes vão em paralelo. Assim que uma opção responde, as que ainda podem ser
 * melhores têm `graceMs` para responder também: lista lenta ou fora do ar não atrasa o canal.
 *
 * `busy`: a conta já está no limite de telas? Essas só são testadas se nenhuma outra servir.
 */
final class Race<C> {
    /** Resultado de um teste. `hostDown`: o servidor nem respondeu, não adianta tentar outra versão dele. */
    record Check(Signal signal, boolean hostDown) {
        static Check ok(Signal s) { return new Check(s, false); }
        static Check bad(boolean hostDown) { return new Check(null, hostDown); }
    }

    /** `readyMs`: quanto levou para chegar vídeo. `kbps`: velocidade medida (0 = não deu para medir). `finite`: vídeo gravado, não ao vivo. */
    record Signal(int readyMs, int kbps, boolean finite) {}

    record Winner<C>(C option, Signal signal) {}

    interface Test<C> { Check run(C option) throws InterruptedException; }

    private final Function<C, String> account;
    private final ToIntFunction<C> prior;
    private final ToIntBiFunction<C, Signal> score;
    private final Predicate<C> busy;
    private final Test<C> test;
    private final Consumer<C> onBad;
    private final long graceMs;

    Race(Function<C, String> account, ToIntFunction<C> prior, ToIntBiFunction<C, Signal> score, Predicate<C> busy, Test<C> test, Consumer<C> onBad, long graceMs) {
        this.account = account;
        this.prior = prior;
        this.score = score;
        this.busy = busy;
        this.test = test;
        this.onBad = onBad;
        this.graceMs = graceMs;
    }

    private final class Lane {
        final List<C> items = new ArrayList<>();
        /** O melhor que ainda pode vir daqui; `null` quando acabou. */
        volatile C left;
    }

    /** `options` na ordem de preferência. `null` se nenhuma abriu. */
    Winner<C> run(List<C> options) throws InterruptedException {
        Map<String, Lane> lanes = new LinkedHashMap<>();
        for (C c : options) lanes.computeIfAbsent(account.apply(c), k -> new Lane()).items.add(c);
        List<Lane> all = List.copyOf(lanes.values());
        ConcurrentLinkedQueue<Lane> skipped = new ConcurrentLinkedQueue<>();
        Winner<C> w = round(all, l -> l != all.get(0) && busy.test(l.items.get(0)) && skipped.add(l));
        return w != null || skipped.isEmpty() ? w : round(List.copyOf(skipped), l -> false);
    }

    private Winner<C> round(List<Lane> lanes, Predicate<Lane> skip) throws InterruptedException {
        LinkedBlockingQueue<List<Winner<C>>> events = new LinkedBlockingQueue<>(); // vazia = uma conta terminou
        Semaphore slots = new Semaphore(4);
        boolean[] over = new boolean[1];
        List<Thread> work = new ArrayList<>();
        for (Lane l : lanes) l.left = l.items.get(0);
        for (Lane l : lanes) work.add(Thread.ofVirtual().name("teste-canal").start(() -> {
            try {
                slots.acquire();
                try {
                    if (!skip.test(l)) for (C c : l.items) {
                        l.left = c;
                        Check r = test.run(c);
                        if (r.signal() != null) { l.left = null; events.add(List.of(new Winner<>(c, r.signal()))); break; }
                        synchronized (over) { if (over[0]) break; onBad.accept(c); }
                        if (r.hostDown()) break;
                    }
                } finally {
                    slots.release();
                }
            } catch (InterruptedException e) { // outra opção venceu, ou o canal foi trocado
            } finally {
                l.left = null;
                events.add(List.of());
            }
        }));
        try {
            Winner<C> best = null;
            int points = Integer.MIN_VALUE;
            long until = 0;
            for (int running = lanes.size(); running > 0; ) {
                if (best != null && !anyBetter(lanes, points)) break;
                List<Winner<C>> e = best == null ? events.take() : events.poll(Math.max(1, until - now()), TimeUnit.MILLISECONDS);
                if (e == null) break;
                if (e.isEmpty()) { running--; continue; }
                Winner<C> w = e.get(0);
                int p = score.applyAsInt(w.option(), w.signal());
                if (best == null) until = now() + graceMs;
                if (p > points) { best = w; points = p; }
            }
            return best;
        } finally {
            synchronized (over) { over[0] = true; }
            work.forEach(Thread::interrupt); // corta os testes que sobraram
        }
    }

    private boolean anyBetter(List<Lane> lanes, int points) {
        for (Lane l : lanes) { C c = l.left; if (c != null && prior.applyAsInt(c) > points) return true; }
        return false;
    }

    private static long now() { return System.nanoTime() / 1_000_000; }
}
