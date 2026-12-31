package com.streamhub.channels;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import com.streamhub.config.ApiException;
import com.streamhub.metadata.TmdbClient;

/** Modo IPTV: catálogo de filmes, séries e canais montado a partir das listas M3U da seção "IPTV". */
@Service
public class IptvService {
    /** `id`: índice do item na lista (filme/canal) ou chave da série. */
    public record Item(String id, String type, String name, String poster, String group, Integer year,
                       String playUrl, boolean hls, boolean direct, Integer episodes) {}

    public record Row(String type, String group, int total, List<Item> items) {}

    public record Home(int live, int movies, int series, List<Row> rows) {}

    public record GroupCount(String name, int count) {}

    public record Page(int total, List<Item> items, List<GroupCount> groups) {}

    public record EpisodeView(String id, int season, int episode, String title, String playUrl, boolean hls, boolean direct) {}

    public record ShowView(String id, String name, String poster, String group, List<EpisodeView> episodes) {}

    /** Uma versão do mesmo título na lista (ex.: "4K · HDR", "Legendado"). Séries: `id` é a chave e `episodes` a contagem. */
    public record Version(String id, String name, String audio, List<String> quality, String playUrl, boolean hls, boolean direct, Integer episodes) {}

    /**
     * Detalhes ao abrir um filme ou série: versões disponíveis na lista e, se houver chave do TMDB, sinopse, direção e
     * elenco (`info`). `metadata` diz se o TMDB está configurado; `metadataError` explica uma falha na busca.
     */
    public record Details(String type, String id, String title, Integer year, List<Version> versions, TmdbClient.Info info,
                          boolean metadata, String metadataError) {}

    private static final int ROW_ITEMS = 20;
    private static final int MAX_ROWS_PER_TYPE = 10;
    private static final int MAX_PAGE = 200;

    private final ChannelService channels;
    private final ChannelSourceRepository repo;
    private final TmdbClient tmdb;
    private final ConcurrentHashMap<Long, IptvCatalog.Index> indexes = new ConcurrentHashMap<>();

    public IptvService(ChannelService channels, ChannelSourceRepository repo, TmdbClient tmdb) {
        this.channels = channels;
        this.repo = repo;
        this.tmdb = tmdb;
    }

    ChannelSource source(long sourceId) {
        ChannelSource src = repo.findById(sourceId).orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NO_SOURCE", "Lista não encontrada"));
        if (!"IPTV".equals(src.getSection())) throw new ApiException(HttpStatus.BAD_REQUEST, "NOT_IPTV", "Esta lista não é uma lista IPTV");
        return src;
    }

    IptvCatalog.Index index(long sourceId) {
        source(sourceId);
        List<M3uParser.Entry> entries = channels.entries(sourceId);
        IptvCatalog.Index idx = indexes.get(sourceId);
        if (idx == null || idx.entries() != entries) { // a lista foi baixada de novo: refaz o índice
            idx = IptvCatalog.build(entries);
            indexes.put(sourceId, idx);
        }
        return idx;
    }

    private Item entryItem(long sourceId, IptvCatalog.Index idx, int i, String type) {
        M3uParser.Entry e = idx.entries().get(i);
        String name = "MOVIE".equals(type) ? cleanTitle(e.name()) : e.name();
        return new Item(String.valueOf(i), type, name, e.logo(), e.group(), "MOVIE".equals(type) ? IptvCatalog.year(e.name()) : null,
            channels.playUrl(sourceId, i, e.url()), ChannelService.isHls(e.url()), ChannelService.isDirectVideo(e.url()), null);
    }

    private static Item showItem(IptvCatalog.Show s) {
        return new Item(s.key(), "SERIES", s.name(), s.poster(), s.group(), IptvCatalog.year(s.name()), null, false, false, s.episodes().size());
    }

    /**
     * Item atual da lista para algo guardado antes (salvos, continuar assistindo). Séries são achadas pela chave; filmes e
     * canais pelo índice e, se a lista mudou e o índice aponta para outro item, pelo nome. `null` se saiu da lista.
     */
    Item resolve(long sourceId, String type, String id, String name) {
        IptvCatalog.Index idx = index(sourceId);
        if ("SERIES".equals(type)) {
            IptvCatalog.Show s = idx.byKey().get(id);
            return s == null ? null : showItem(s);
        }
        boolean live = "LIVE".equals(type);
        List<Integer> list = live ? idx.live() : idx.movies();
        try {
            int at = Integer.parseInt(id);
            if (at >= 0 && at < idx.entries().size() && title(idx, at, live).equals(name) && list.contains(at)) return entryItem(sourceId, idx, at, type);
        } catch (NumberFormatException e) {
            // id antigo/inválido: procura pelo nome
        }
        for (int i : list) {
            if (title(idx, i, live).equals(name)) return entryItem(sourceId, idx, i, type);
        }
        return null;
    }

    private static String title(IptvCatalog.Index idx, int i, boolean live) {
        String n = idx.entries().get(i).name();
        return live ? n : cleanTitle(n);
    }

    /** "Filme (2023)" → "Filme"; o ano vai num campo próprio. */
    static String cleanTitle(String name) {
        String t = name.replaceAll("\\s*[(\\[](?:19|20)\\d{2}[)\\]]\\s*$", "").trim();
        return t.isEmpty() ? name : t;
    }

    public Home home(long sourceId) {
        IptvCatalog.Index idx = index(sourceId);
        List<Row> movieRows = new ArrayList<>(), seriesRows = new ArrayList<>();

        Map<String, List<Integer>> movieGroups = new LinkedHashMap<>();
        for (int i : idx.movies()) movieGroups.computeIfAbsent(idx.entries().get(i).group(), g -> new ArrayList<>()).add(i);
        for (var g : movieGroups.entrySet()) {
            if (movieRows.size() >= MAX_ROWS_PER_TYPE) break;
            movieRows.add(new Row("MOVIE", g.getKey(), g.getValue().size(),
                g.getValue().stream().limit(ROW_ITEMS).map(i -> entryItem(sourceId, idx, i, "MOVIE")).toList()));
        }

        Map<String, List<IptvCatalog.Show>> seriesGroups = new LinkedHashMap<>();
        for (IptvCatalog.Show s : idx.series()) seriesGroups.computeIfAbsent(s.group(), g -> new ArrayList<>()).add(s);
        for (var g : seriesGroups.entrySet()) {
            if (seriesRows.size() >= MAX_ROWS_PER_TYPE) break;
            seriesRows.add(new Row("SERIES", g.getKey(), g.getValue().size(),
                g.getValue().stream().limit(ROW_ITEMS).map(IptvService::showItem).toList()));
        }

        // intercala filmes e séries; canais ao vivo entram como uma fileira no fim
        List<Row> rows = new ArrayList<>();
        for (int n = 0; n < Math.max(movieRows.size(), seriesRows.size()); n++) {
            if (n < movieRows.size()) rows.add(movieRows.get(n));
            if (n < seriesRows.size()) rows.add(seriesRows.get(n));
        }
        if (!idx.live().isEmpty()) {
            rows.add(new Row("LIVE", "Canais ao vivo", idx.live().size(),
                idx.live().stream().limit(ROW_ITEMS).map(i -> entryItem(sourceId, idx, i, "LIVE")).toList()));
        }
        return new Home(idx.live().size(), idx.movies().size(), idx.series().size(), rows);
    }

    public Page items(long sourceId, String type, String group, String q, int offset, int limit) {
        IptvCatalog.Index idx = index(sourceId);
        String t = type == null ? "MOVIE" : type.toUpperCase();
        String needle = IptvCatalog.fold(q == null ? "" : q.trim());
        limit = Math.max(1, Math.min(limit, MAX_PAGE));
        offset = Math.max(0, offset);

        Map<String, Integer> counts = new LinkedHashMap<>();
        List<Item> matched = new ArrayList<>();
        int total = 0;
        if ("SERIES".equals(t)) {
            for (IptvCatalog.Show s : idx.series()) {
                counts.merge(s.group(), 1, Integer::sum);
                if ((group == null || group.isEmpty() || group.equals(s.group())) && (needle.isEmpty() || IptvCatalog.fold(s.name()).contains(needle))) {
                    if (total >= offset && matched.size() < limit) matched.add(showItem(s));
                    total++;
                }
            }
        } else {
            List<Integer> list = "LIVE".equals(t) ? idx.live() : idx.movies();
            String kind = "LIVE".equals(t) ? "LIVE" : "MOVIE";
            for (int i : list) {
                M3uParser.Entry e = idx.entries().get(i);
                counts.merge(e.group(), 1, Integer::sum);
                if ((group == null || group.isEmpty() || group.equals(e.group())) && (needle.isEmpty() || IptvCatalog.fold(e.name()).contains(needle))) {
                    if (total >= offset && matched.size() < limit) matched.add(entryItem(sourceId, idx, i, kind));
                    total++;
                }
            }
        }
        List<GroupCount> groups = counts.entrySet().stream().map(en -> new GroupCount(en.getKey(), en.getValue())).toList();
        return new Page(total, matched, groups);
    }

    public ShowView show(long sourceId, String key) {
        IptvCatalog.Index idx = index(sourceId);
        IptvCatalog.Show s = idx.byKey().get(key);
        if (s == null) throw new ApiException(HttpStatus.NOT_FOUND, "NO_SERIES", "Série não encontrada (a lista pode ter mudado)");
        List<EpisodeView> eps = s.episodes().stream().map(ep -> {
            String url = idx.entries().get(ep.index()).url();
            return new EpisodeView(String.valueOf(ep.index()), ep.season(), ep.episode(), ep.title(), channels.playUrl(sourceId, ep.index(), url),
                ChannelService.isHls(url), ChannelService.isDirectVideo(url));
        }).toList();
        return new ShowView(s.key(), s.name(), s.poster(), s.group(), eps);
    }

    public Details details(long sourceId, String type, String id) {
        IptvCatalog.Index idx = index(sourceId);
        String title;
        Integer year;
        List<Version> versions;
        if ("SERIES".equals(type)) {
            IptvCatalog.Show s = idx.byKey().get(id);
            if (s == null) throw new ApiException(HttpStatus.NOT_FOUND, "NO_SERIES", "Série não encontrada (a lista pode ter mudado)");
            IptvCatalog.Tags t = IptvCatalog.tags(s.name());
            title = t.base();
            year = IptvCatalog.year(s.name());
            versions = idx.showVersions().getOrDefault(IptvCatalog.key(title), List.of(s)).stream().map(v -> {
                IptvCatalog.Tags vt = IptvCatalog.tags(v.name());
                return new Version(v.key(), v.name(), vt.audio(), vt.quality(), null, false, false, v.episodes().size());
            }).toList();
        } else if ("MOVIE".equals(type)) {
            int i = movieIndex(idx, id);
            String name = idx.entries().get(i).name();
            IptvCatalog.Tags t = IptvCatalog.tags(name);
            title = t.base();
            year = IptvCatalog.year(name);
            versions = idx.movieVersions().getOrDefault(IptvCatalog.key(title), List.of(i)).stream().map(v -> {
                Item it = entryItem(sourceId, idx, v, "MOVIE");
                IptvCatalog.Tags vt = IptvCatalog.tags(idx.entries().get(v).name());
                return new Version(it.id(), it.name(), vt.audio(), vt.quality(), it.playUrl(), it.hls(), it.direct(), null);
            }).toList();
        } else {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Tipo inválido");
        }
        TmdbClient.Info info = null;
        String error = null;
        try {
            info = tmdb.find("SERIES".equals(type) ? "tv" : "movie", title, year).orElse(null);
        } catch (ApiException e) {
            error = e.getMessage();
        }
        return new Details(type, id, title, year, versions, info, tmdb.configured(), error);
    }

    private static int movieIndex(IptvCatalog.Index idx, String id) {
        try {
            int i = Integer.parseInt(id);
            if (i >= 0 && i < idx.entries().size() && IptvCatalog.classify(idx.entries().get(i)) == IptvCatalog.Type.MOVIE) return i;
        } catch (NumberFormatException e) {
            // cai no erro abaixo
        }
        throw new ApiException(HttpStatus.NOT_FOUND, "NO_MOVIE", "Filme não encontrado (a lista pode ter mudado)");
    }
}
