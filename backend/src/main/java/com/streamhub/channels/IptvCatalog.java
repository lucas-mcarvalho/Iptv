package com.streamhub.channels;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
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

    /** `entries` é a lista de origem (o índice de cada item é o mesmo usado no proxy de reprodução). */
    record Index(List<M3uParser.Entry> entries, List<Integer> live, List<Integer> movies, List<Show> series, Map<String, Show> byKey) {}

    record Parsed(String show, int season, int episode) {}

    private static final Pattern EPISODE = Pattern.compile(
        "^(.*?)[\\s._|\\-]*\\b[ST](\\d{1,2})[\\s._-]*E[Pp]?(\\d{1,4})\\b.*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern EPISODE_X = Pattern.compile("^(.*?)[\\s._|\\-]*\\b(\\d{1,2})x(\\d{2,3})\\b.*$", Pattern.CASE_INSENSITIVE);
    private static final Pattern YEAR = Pattern.compile("[(\\[]((?:19|20)\\d{2})[)\\]]");
    private static final Pattern SERIES_GROUP = Pattern.compile("s[ée]ries?|novelas?|temporadas?|doramas?|seriados?", Pattern.CASE_INSENSITIVE);
    private static final Pattern VIDEO_EXT = Pattern.compile("\\.(mp4|mkv|avi|m4v|webm|mov)$");

    static Type classify(M3uParser.Entry e) {
        String path = e.url().split("[?#]", 2)[0].toLowerCase();
        if (path.contains("/series/")) return Type.SERIES;
        if (path.contains("/movie/") || path.contains("/movies/")) return Type.MOVIE;
        boolean episode = parseEpisode(e.name()) != null;
        if (VIDEO_EXT.matcher(path).find()) {
            return episode || SERIES_GROUP.matcher(e.group()).find() ? Type.SERIES : Type.MOVIE;
        }
        // alguns painéis entregam VOD em HLS: só conta como série se o nome tiver temporada/episódio
        return episode && SERIES_GROUP.matcher(e.group()).find() ? Type.SERIES : Type.LIVE;
    }

    /** "Nome da Série S01 E02" / "Nome T1E2" / "Nome 1x02" → (Nome da Série, 1, 2). */
    static Parsed parseEpisode(String name) {
        Matcher m = EPISODE.matcher(name);
        if (!m.matches()) m = EPISODE_X.matcher(name);
        if (!m.matches()) return null;
        String show = m.group(1).replaceAll("[\\s._|\\-]+$", "").trim();
        if (show.isEmpty()) return null;
        return new Parsed(show, Integer.parseInt(m.group(2)), Integer.parseInt(m.group(3)));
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
        List<Show> series = new ArrayList<>();
        Map<String, Show> byKey = new LinkedHashMap<>();
        for (var en : eps.entrySet()) {
            List<Episode> list = new ArrayList<>(en.getValue());
            list.sort(Comparator.comparingInt(Episode::season).thenComparingInt(Episode::episode).thenComparingInt(Episode::index));
            Show s = new Show(en.getKey(), names.get(en.getKey()), posters.get(en.getKey()), groups.get(en.getKey()), List.copyOf(list));
            series.add(s);
            byKey.put(s.key(), s);
        }
        return new Index(entries, List.copyOf(live), List.copyOf(movies), List.copyOf(series), byKey);
    }
}
