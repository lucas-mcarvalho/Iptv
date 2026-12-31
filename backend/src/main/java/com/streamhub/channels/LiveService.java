package com.streamhub.channels;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.streamhub.config.ApiException;

/**
 * Canais ao vivo com número, gênero e programação. O mesmo canal repetido em várias qualidades ("Globo SP FHD", "Globo SP
 * HD") vira um só; as outras versões ficam em `variants`.
 */
@Service
public class LiveService {
    /** `id`: índice do item na lista (o mesmo do catálogo). `fullName`: nome como está na lista, com as marcas de qualidade. `programmes`: a janela pedida, ou agora e a seguir. */
    public record LiveChannel(String id, int number, String name, String fullName, String logo, String group, String genre, String playUrl, boolean hls, boolean direct,
                              boolean guide, int variants, List<Xmltv.Programme> programmes) {}

    public record Variant(String id, String label, String playUrl, boolean hls, boolean direct) {}

    public record LivePage(int total, List<LiveChannel> items, List<IptvService.GroupCount> genres, List<IptvService.GroupCount> groups, GuideService.State guide) {}

    public record LiveDetail(LiveChannel channel, List<Variant> variants) {}

    private static final Pattern ADULT = Pattern.compile("adult|\\+ ?18|18 ?\\+|\\bxxx\\b|⛔|porn|erotic|\\bsexy?\\b");
    private static final int FIRST_NUMBER = 101;
    private static final int MAX_PAGE = 500;
    private static final long HOUR = 3600_000L;

    /** Canal único: `main` é a versão que abre; `all`, todas, da melhor para a pior. */
    private record Entry(int number, int main, List<Integer> all, String name, String genre, boolean adult, List<Xmltv.Programme> programmes) {}

    private record Index(List<M3uParser.Entry> entries, List<Xmltv.Guide> guides, List<Entry> channels, Map<Integer, Entry> byItem) {}

    private final IptvService iptv;
    private final ChannelService channels;
    private final GuideService guide;
    private final ConcurrentHashMap<Long, Index> indexes = new ConcurrentHashMap<>();

    public LiveService(IptvService iptv, ChannelService channels, GuideService guide) {
        this.iptv = iptv;
        this.channels = channels;
        this.guide = guide;
    }

    private Index index(long sourceId) {
        ChannelSource src = iptv.source(sourceId);
        IptvCatalog.Index cat = iptv.index(sourceId); // antes do guia: é ao carregar a lista que se conhece o endereço dele
        List<Xmltv.Guide> guides = guide.guides(src);
        Index idx = indexes.get(sourceId);
        if (idx == null || idx.entries() != cat.entries() || !idx.guides().equals(guides)) {
            idx = build(cat, guides);
            indexes.put(sourceId, idx);
        }
        return idx;
    }

    static List<Integer> bestFirst(List<Integer> items, List<M3uParser.Entry> entries) {
        return items.stream().sorted((a, b) -> Integer.compare(ChannelName.quality(entries.get(b).name()).rank(), ChannelName.quality(entries.get(a).name()).rank())).toList();
    }

    private static Index build(IptvCatalog.Index cat, List<Xmltv.Guide> guides) {
        Map<String, List<Integer>> same = new LinkedHashMap<>();
        for (int i : cat.live()) same.computeIfAbsent(ChannelName.key(cat.entries().get(i).name()), k -> new ArrayList<>(3)).add(i);
        List<Entry> out = new ArrayList<>(same.size());
        Map<Integer, Entry> byItem = new HashMap<>();
        for (List<Integer> items : same.values()) {
            List<Integer> all = bestFirst(items, cat.entries());
            M3uParser.Entry e = cat.entries().get(all.get(0));
            List<Xmltv.Programme> programmes = List.of();
            search:
            for (Xmltv.Guide g : guides) {
                for (int i : all) {
                    programmes = g.find(cat.entries().get(i).tvgId(), cat.entries().get(i).name());
                    if (!programmes.isEmpty()) break search;
                }
            }
            boolean adult = all.stream().anyMatch(i -> ADULT.matcher(IptvCatalog.fold(cat.entries().get(i).group() + " " + cat.entries().get(i).name())).find());
            Entry c = new Entry(FIRST_NUMBER + out.size(), all.get(0), all, ChannelName.display(e.name()), genre(e), adult, programmes);
            out.add(c);
            for (int i : all) byItem.put(i, c);
        }
        return new Index(cat.entries(), guides, out, byItem);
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

    private LiveChannel view(long sourceId, Index idx, Entry c, int item, long from, long to, int max) {
        M3uParser.Entry e = idx.entries().get(item);
        List<Xmltv.Programme> window = c.programmes().stream().filter(p -> p.stop() > from && p.start() < to).limit(max).toList();
        return new LiveChannel(String.valueOf(item), c.number(), c.name(), e.name(), e.logo(), e.group(), c.genre(), channels.playUrl(sourceId, item, e.url()),
            ChannelService.isHls(e.url()), ChannelService.isDirectVideo(e.url()), !c.programmes().isEmpty(), c.all().size(), window);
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
            String grp = idx.entries().get(c.main()).group();
            boolean hidden = c.adult() && needle.isEmpty() && (anyGroup || !group.equals(grp));
            if (!onlyGuide || !c.programmes().isEmpty()) {
                groups.merge(grp, 1, Integer::sum);
                if (!c.adult()) genres.merge(c.genre(), 1, Integer::sum);
            }
            if (hidden || (onlyGuide && c.programmes().isEmpty()) || (!anyGroup && !group.equals(grp)) || (!anyGenre && !genre.equals(c.genre()))) continue;
            if (!needle.isEmpty() && !matches(c, needle, now)) continue;
            if (total++ < offset || items.size() >= limit) continue;
            items.add(from != null && to != null ? view(sourceId, idx, c, c.main(), from, Math.min(to, from + 24 * HOUR), 200)
                : view(sourceId, idx, c, c.main(), now, Long.MAX_VALUE, 2));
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

    /** Um canal (por qualquer uma das suas versões) com a programação das próximas 24 h. */
    public LiveDetail detail(long sourceId, String id) {
        Index idx = index(sourceId);
        Entry c = null;
        int item = -1;
        try {
            item = Integer.parseInt(id);
            c = idx.byItem().get(item);
        } catch (NumberFormatException e) { /* cai no erro abaixo */ }
        if (c == null) throw new ApiException(HttpStatus.NOT_FOUND, "NO_CHANNEL", "Canal não encontrado (a lista pode ter mudado)");
        long now = System.currentTimeMillis();
        List<Variant> variants = new ArrayList<>();
        Map<String, Integer> seen = new HashMap<>();
        for (int i : c.all()) {
            M3uParser.Entry e = idx.entries().get(i);
            String label = ChannelName.quality(e.name()).label();
            if (label.isEmpty()) label = "Padrão";
            int n = seen.merge(label, 1, Integer::sum);
            variants.add(new Variant(String.valueOf(i), n > 1 ? label + " " + n : label, channels.playUrl(sourceId, i, e.url()),
                ChannelService.isHls(e.url()), ChannelService.isDirectVideo(e.url())));
        }
        return new LiveDetail(view(sourceId, idx, c, item, now, now + 24 * HOUR, 60), variants);
    }
}
