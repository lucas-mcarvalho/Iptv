package com.streamhub.channels;

import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.streamhub.config.ApiException;

/**
 * Canais ao vivo com número, gênero e programação, somando todas as listas ligadas. O mesmo canal repetido em várias
 * qualidades ("Globo SP FHD", "Globo SP HD") ou em várias listas vira um só; cada lugar de onde ele pode ser aberto fica em
 * `variants`. A lista escolhida na tela vem primeiro: os números e os canais dela não mudam quando se liga outra.
 */
@Service
public class LiveService {
    /** `id`: índice do item na lista escolhida, ou "lista-índice" nas outras. `main`: o id que representa o canal. `fullName`: nome como está na lista. `programmes`: a janela pedida, ou agora e a seguir. */
    public record LiveChannel(String id, String main, int number, String name, String fullName, String logo, String group, String genre, String playUrl, boolean hls,
                              boolean direct, boolean guide, int variants, List<Xmltv.Programme> programmes) {}

    /** `list`: nome da lista de onde esta opção vem. */
    public record Variant(String id, String label, String list, String playUrl, boolean hls, boolean direct) {}

    public record LivePage(int total, List<LiveChannel> items, List<IptvService.GroupCount> genres, List<IptvService.GroupCount> groups, GuideService.State guide) {}

    public record LiveDetail(LiveChannel channel, List<Variant> variants) {}

    /** `id`: a opção que abre agora; `null` se nenhuma abriu. */
    public record Best(String id) {}

    /** `skip`: opções que esta tela já tentou; `bad`: a que acabou de falhar nela; `screen`: identifica a tela, para uma procura nova cancelar a anterior. */
    public record BestRequest(List<String> skip, String bad, String screen) {}

    /** Item de uma lista. */
    record Ref(long source, int item) {}

    private static final Pattern ADULT = Pattern.compile("adult|\\+ ?18|18 ?\\+|\\bxxx\\b|⛔|porn|erotic|\\bsexy?\\b");
    private static final int FIRST_NUMBER = 101;
    private static final int MAX_PAGE = 500;
    private static final long HOUR = 3600_000L;
    /** Espera pelas outras listas na primeira vez; depois disso elas seguem baixando e entram quando ficarem prontas. */
    private static final long OTHERS_MS = 8000, GUIDE_MS = 6000, RETRY_MS = 60_000;

    private record Part(ChannelSource source, IptvCatalog.Index cat, List<Xmltv.Guide> guides) {
        M3uParser.Entry entry(int item) { return cat.entries().get(item); }
    }

    /** Canal único: `main` é o item que o representa; `all`, todas as opções, da melhor para a pior. */
    private record Entry(int number, Ref main, List<Ref> all, String name, String genre, boolean adult, List<Xmltv.Programme> programmes) {}

    private record Index(long current, Map<Long, Part> parts, List<Entry> channels, Map<Ref, Entry> byItem, Map<String, Entry> byIdentity) {
        M3uParser.Entry entry(Ref r) { return parts.get(r.source()).entry(r.item()); }

        boolean same(Collection<Part> now) {
            if (now.size() != parts.size()) return false;
            var mine = parts.values().iterator();
            for (Part p : now) {
                Part q = mine.next();
                if (p.source().getId().longValue() != q.source().getId() || p.cat().entries() != q.cat().entries() || !p.guides().equals(q.guides())) return false;
            }
            return true;
        }
    }

    private final IptvService iptv;
    private final ChannelService channels;
    private final GuideService guide;
    private final StreamChooser chooser;
    private final ConcurrentHashMap<Long, Index> indexes = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<Long, CompletableFuture<Void>> loading = new ConcurrentHashMap<>();
    /** Listas que falharam há pouco: não atrasam de novo cada tela que abre. */
    private final ConcurrentHashMap<Long, Long> failedAt = new ConcurrentHashMap<>();

    public LiveService(IptvService iptv, ChannelService channels, GuideService guide, StreamChooser chooser) {
        this.iptv = iptv;
        this.channels = channels;
        this.guide = guide;
        this.chooser = chooser;
    }

    // ---------- junção das listas ----------

    /** A lista escolhida e as outras ligadas, nessa ordem. */
    private List<ChannelSource> lists(long current) {
        List<ChannelSource> out = new ArrayList<>();
        out.add(iptv.source(current));
        for (ChannelSource s : channels.sources("IPTV")) if (s.isEnabled() && s.getId() != current && !GuideService.isGuide(s)) out.add(s);
        return out;
    }

    private Index index(long current) {
        List<ChannelSource> lists = lists(current);
        Map<Long, CompletableFuture<Void>> downloads = new HashMap<>();
        for (ChannelSource s : lists) {
            long id = s.getId();
            if (channels.loaded(id) || id != current && System.currentTimeMillis() - failedAt.getOrDefault(id, 0L) < RETRY_MS) continue;
            downloads.put(id, loading.computeIfAbsent(id, k -> CompletableFuture.runAsync(() -> {
                try { channels.entries(id); } catch (RuntimeException e) { failedAt.put(id, System.currentTimeMillis()); throw e; } finally { loading.remove(id); }
            }, r -> Thread.ofVirtual().name("lista-" + id).start(r))));
        }
        long start = System.currentTimeMillis();
        ApiException error = null;
        List<Part> parts = new ArrayList<>();
        for (ChannelSource s : lists) {
            long id = s.getId();
            CompletableFuture<Void> f = downloads.get(id);
            try {
                // a lista escolhida pode demorar o quanto precisar; as outras não seguram a tela
                if (f != null) { if (id == current) f.get(); else f.get(Math.max(1, start + OTHERS_MS - System.currentTimeMillis()), TimeUnit.MILLISECONDS); }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "INTERRUPTED", "Interrompido");
            } catch (ExecutionException e) {
                if (id == current && e.getCause() instanceof ApiException a) error = a;
            } catch (TimeoutException e) { /* entra quando terminar */ }
            if (channels.loaded(id)) parts.add(new Part(s, iptv.index(id), List.of()));
        }
        if (parts.isEmpty()) throw error != null ? error : new ApiException(HttpStatus.BAD_GATEWAY, "FETCH_FAILED", "Não foi possível baixar a lista");
        long guideUntil = System.currentTimeMillis() + GUIDE_MS;
        parts.replaceAll(p -> new Part(p.source(), p.cat(), guide.guides(p.source(), guideUntil)));
        Index idx = indexes.get(current);
        if (idx == null || !idx.same(parts)) {
            idx = build(current, parts);
            indexes.put(current, idx);
        }
        return idx;
    }

    static List<Integer> bestFirst(List<Integer> items, List<M3uParser.Entry> entries) {
        return items.stream().sorted((a, b) -> Integer.compare(ChannelName.quality(entries.get(b).name()).rank(), ChannelName.quality(entries.get(a).name()).rank())).toList();
    }

    private static Index build(long current, List<Part> list) {
        Map<Long, Part> parts = new LinkedHashMap<>();
        List<ChannelIdentity.Named> named = new ArrayList<>();
        List<Ref> refs = new ArrayList<>();
        List<M3uParser.Entry> flat = new ArrayList<>();
        for (Part p : list) {
            long id = p.source().getId();
            parts.put(id, p);
            for (int i : p.cat().live()) {
                M3uParser.Entry e = p.entry(i);
                named.add(new ChannelIdentity.Named(e.name(), e.tvgId(), id));
                refs.add(new Ref(id, i));
                flat.add(e);
            }
        }
        List<Entry> out = new ArrayList<>();
        Map<Ref, Entry> byItem = new HashMap<>();
        Map<String, Entry> byIdentity = new HashMap<>();
        for (ChannelIdentity.Group g : ChannelIdentity.group(named)) {
            List<Integer> all = bestFirst(g.items(), flat);
            // quem representa o canal é a lista que vem primeiro: ligar outra lista não muda o que já estava na tela nem os salvos
            long first = refs.get(g.items().get(0)).source();
            int main = all.stream().filter(i -> refs.get(i).source() == first).findFirst().orElse(all.get(0));
            M3uParser.Entry e = flat.get(main);
            boolean adult = all.stream().anyMatch(i -> ADULT.matcher(IptvCatalog.fold(flat.get(i).group() + " " + flat.get(i).name())).find());
            Entry c = new Entry(FIRST_NUMBER + out.size(), refs.get(main), all.stream().map(refs::get).toList(), ChannelName.display(e.name()), genre(e), adult, programmes(list, all, flat));
            out.add(c);
            for (Ref r : c.all()) byItem.put(r, c);
            for (String id : g.ids()) byIdentity.putIfAbsent(id, c);
        }
        return new Index(current, parts, out, byItem, byIdentity);
    }

    private static List<Xmltv.Programme> programmes(List<Part> parts, List<Integer> all, List<M3uParser.Entry> flat) {
        Set<Xmltv.Guide> seen = java.util.Collections.newSetFromMap(new java.util.IdentityHashMap<>());
        for (Part p : parts) for (Xmltv.Guide g : p.guides()) {
            if (!seen.add(g)) continue;
            for (int i : all) {
                List<Xmltv.Programme> l = g.find(flat.get(i).tvgId(), flat.get(i).name());
                if (!l.isEmpty()) return l;
            }
        }
        return List.of();
    }

    /** O nome do canal diz mais do que o grupo quando os dois falam de gêneros ("Canais | Filmes e Séries"). */
    static String genre(M3uParser.Entry e) {
        String g = GenreClassifier.classify(e.group(), e.name()).get(0);
        if (g.equals("Outros") || g.equals("Entretenimento")) {
            String byGroup = GenreClassifier.classify("", e.group()).get(0);
            if (!byGroup.equals("Outros")) return byGroup;
        }
        return g;
    }

    // ---------- ids ----------

    private static String id(long current, Ref r) { return r.source() == current ? String.valueOf(r.item()) : r.source() + "-" + r.item(); }

    /** "12" → item 12 da lista escolhida; "7-12" → item 12 da lista 7. `null` se não for um id. */
    static Ref ref(long current, String id) {
        try {
            int dash = id.indexOf('-');
            return dash < 0 ? new Ref(current, Integer.parseInt(id)) : new Ref(Long.parseLong(id.substring(0, dash)), Integer.parseInt(id.substring(dash + 1)));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static Entry find(Index idx, String id) {
        Ref r = ref(idx.current(), id);
        Entry c = r == null ? null : idx.byItem().get(r);
        if (c == null) throw new ApiException(HttpStatus.NOT_FOUND, "NO_CHANNEL", "Canal não encontrado (a lista pode ter mudado)");
        return c;
    }

    // ---------- telas ----------

    private LiveChannel view(Index idx, Entry c, Ref item, long from, long to, int max) {
        M3uParser.Entry e = idx.entry(item);
        List<Xmltv.Programme> window = c.programmes().stream().filter(p -> p.stop() > from && p.start() < to).limit(max).toList();
        String logo = e.logo();
        for (Ref r : c.all()) { if (logo != null) break; logo = idx.entry(r).logo(); }
        return new LiveChannel(id(idx.current(), item), id(idx.current(), c.main()), c.number(), c.name(), e.name(), logo, e.group(), c.genre(),
            channels.playUrl(item.source(), item.item(), e.url()), ChannelService.isHls(e.url()), ChannelService.isDirectVideo(e.url()), !c.programmes().isEmpty(), c.all().size(), window);
    }

    /**
     * `onlyGuide`: só canais com programação. `from`/`to` (ms): janela da grade; sem eles vêm o programa atual e o seguinte.
     * Canais adultos só aparecem quando se pede o grupo deles ou se busca pelo nome.
     */
    public LivePage page(long sourceId, String group, String genre, String q, boolean onlyGuide, Long from, Long to, int offset, int limit) {
        Index idx = index(sourceId);
        String needle = IptvCatalog.fold(q == null ? "" : q.trim());
        boolean anyGroup = group == null || group.isEmpty(), anyGenre = genre == null || genre.isEmpty();
        long now = System.currentTimeMillis();
        limit = Math.max(1, Math.min(limit, MAX_PAGE));
        Map<String, Integer> genres = new LinkedHashMap<>(), groups = new LinkedHashMap<>();
        List<LiveChannel> items = new ArrayList<>();
        int total = 0;
        for (Entry c : idx.channels()) {
            String grp = idx.entry(c.main()).group();
            boolean hidden = c.adult() && needle.isEmpty() && (anyGroup || !group.equals(grp));
            if (!onlyGuide || !c.programmes().isEmpty()) {
                groups.merge(grp, 1, Integer::sum);
                if (!c.adult()) genres.merge(c.genre(), 1, Integer::sum);
            }
            if (hidden || (onlyGuide && c.programmes().isEmpty()) || (!anyGroup && !group.equals(grp)) || (!anyGenre && !genre.equals(c.genre()))) continue;
            if (!needle.isEmpty() && !matches(c, needle, now)) continue;
            if (total++ < offset || items.size() >= limit) continue;
            items.add(from != null && to != null ? view(idx, c, c.main(), from, Math.min(to, from + 24 * HOUR), 200)
                : view(idx, c, c.main(), now, Long.MAX_VALUE, 2));
        }
        List<IptvService.GroupCount> byGenre = genres.entrySet().stream()
            .sorted((a, b) -> Integer.compare(GenreClassifier.ORDER.indexOf(a.getKey()), GenreClassifier.ORDER.indexOf(b.getKey())))
            .map(en -> new IptvService.GroupCount(en.getKey(), en.getValue())).toList();
        return new LivePage(total, items, byGenre, groups.entrySet().stream().map(en -> new IptvService.GroupCount(en.getKey(), en.getValue())).toList(),
            guide.state(iptv.source(sourceId)));
    }

    /** Pelo nome ou número do canal, ou pelo programa que está no ar. */
    private static boolean matches(Entry c, String needle, long now) {
        if (String.valueOf(c.number()).equals(needle) || IptvCatalog.fold(c.name()).contains(needle)) return true;
        return c.programmes().stream().anyMatch(p -> p.start() <= now && p.stop() > now && IptvCatalog.fold(p.title()).contains(needle));
    }

    /** Um canal (por qualquer uma das suas opções) com a programação das próximas 24 h. */
    public LiveDetail detail(long sourceId, String id) {
        Index idx = index(sourceId);
        Entry c = find(idx, id);
        long now = System.currentTimeMillis();
        List<Variant> variants = new ArrayList<>();
        Map<String, Integer> seen = new HashMap<>();
        for (Ref r : c.all()) {
            M3uParser.Entry e = idx.entry(r);
            String label = ChannelName.quality(e.name()).label();
            if (label.isEmpty()) label = "Padrão";
            int n = seen.merge(r.source() + label, 1, Integer::sum);
            variants.add(new Variant(id(sourceId, r), n > 1 ? label + " " + n : label, idx.parts().get(r.source()).source().getName(), channels.playUrl(r.source(), r.item(), e.url()),
                ChannelService.isHls(e.url()), ChannelService.isDirectVideo(e.url())));
        }
        return new LiveDetail(view(idx, c, ref(sourceId, id), now, now + 24 * HOUR, 60), variants);
    }

    /** Testa as opções do canal e diz qual abre melhor agora. */
    public Best best(long sourceId, String id, BestRequest req) {
        Index idx = index(sourceId);
        Entry c = find(idx, id);
        Set<Ref> skip = new HashSet<>();
        if (req.skip() != null) for (String s : req.skip()) skip.add(ref(sourceId, s));
        List<StreamChooser.Option> options = new ArrayList<>();
        for (Ref r : c.all()) {
            M3uParser.Entry e = idx.entry(r);
            StreamChooser.Option o = new StreamChooser.Option(id(sourceId, r), r.source(), r.item(), ChannelName.quality(e.name()).rank(), e.url(), StreamChooser.account(r.source(), e.url()));
            if (o.id().equals(req.bad())) chooser.failed(o);
            else if (!skip.contains(r)) options.add(o);
        }
        if (options.isEmpty()) return new Best(null);
        try {
            StreamChooser.Option best = chooser.best(options, req.screen());
            return new Best(best == null ? null : best.id());
        } catch (InterruptedException e) { // a tela já pediu outro canal
            throw new ApiException(HttpStatus.CONFLICT, "CANCELLED", "Procura cancelada");
        }
    }

    // ---------- salvos ----------

    /** O canal de algo salvo: pelo item, se a lista dele está na tela; senão, pelo nome, em qualquer outra lista. `null` se ninguém o tem. */
    private static Entry saved(Index idx, Ref r, String name) {
        Entry c = r == null ? null : idx.byItem().get(r);
        return c != null ? c : name == null ? null : idx.byIdentity().get(ChannelIdentity.of(name));
    }

    /** O canal salvo como está agora nas listas, com o id que as telas usam; `null` se saiu de todas. */
    IptvService.Item savedItem(long current, Ref r, String name) {
        Index idx = index(current);
        Entry c = saved(idx, r, name);
        if (c == null) return null;
        LiveChannel v = view(idx, c, c.main(), 0, 0, 0);
        return new IptvService.Item(v.id(), "LIVE", v.fullName(), v.logo(), v.group(), null, v.playUrl(), v.hls(), v.direct(), null);
    }

    /** O item de uma lista que tem este canal, fora a lista `not`. `null` se nenhuma outra tem. */
    Ref elsewhere(long current, long not, String name) {
        Entry c = index(current).byIdentity().get(ChannelIdentity.of(name));
        return c == null ? null : c.all().stream().filter(r -> r.source() != not).findFirst().orElse(null);
    }

    String nameOf(long current, Ref r) {
        Part p = index(current).parts().get(r.source());
        return p == null || r.item() < 0 || r.item() >= p.cat().entries().size() ? null : p.entry(r.item()).name();
    }
}
