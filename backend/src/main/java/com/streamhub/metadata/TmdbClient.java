package com.streamhub.metadata;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.ParameterizedTypeReference;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;

import com.streamhub.config.ApiException;
import com.streamhub.config.AppSettingsService;
import com.streamhub.config.Http;
import com.streamhub.config.J;

/**
 * Sinopse, gêneros, direção e elenco (TMDB, em português) para filmes e séries da lista. A chave vem das configurações
 * ou da variável TMDB_API_KEY; sem chave, os detalhes mostram só o que a lista tem.
 */
@Component
public class TmdbClient {
    private static final Logger log = LoggerFactory.getLogger(TmdbClient.class);
    private static final String BASE = "https://api.themoviedb.org/3";
    private static final ParameterizedTypeReference<Map<String, Object>> MAP = new ParameterizedTypeReference<>() {};
    public static final String KEY_SETTING = "tmdb.apiKey";
    private static final int MAX_CACHE = 5000;

    public record Person(String name, String role, String photo) {}

    /** `type`: "movie" ou "tv". `directors` traz a criação (séries) e a direção. */
    public record Info(String type, long tmdbId, String title, String originalTitle, String overview, Integer year, List<String> genres,
                       Integer runtime, Double rating, String poster, String backdrop, List<Person> directors, List<Person> cast,
                       Integer seasons, Integer episodes) {}

    private final AppSettingsService settings;
    private final String envKey;
    /** Resultado por título pesquisado (inclusive "não encontrado"), para não repetir buscas. */
    private final Map<String, Optional<Info>> cache = Collections.synchronizedMap(new LinkedHashMap<>(256, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Optional<Info>> eldest) { return size() > MAX_CACHE; }
    });

    public TmdbClient(AppSettingsService settings, @Value("${streamhub.tmdb.key:}") String envKey) {
        this.settings = settings;
        this.envKey = envKey == null ? "" : envKey.trim();
    }

    private String key() {
        String k = settings.getString(KEY_SETTING, "").trim();
        return k.isEmpty() ? envKey : k;
    }

    public boolean configured() { return !key().isEmpty(); }

    public boolean fromEnv() { return settings.getString(KEY_SETTING, "").isBlank() && !envKey.isEmpty(); }

    /** Valida e guarda a chave (vazio remove a chave salva; a da variável de ambiente continua valendo). */
    public void setKey(String k) {
        String v = k == null ? "" : k.trim();
        if (!v.isEmpty()) {
            try {
                get(v, "/configuration");
            } catch (HttpClientErrorException e) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "TMDB_KEY", "O TMDB recusou esta chave. Confira se copiou a chave (v3) ou o token de leitura (v4).");
            } catch (RestClientException e) {
                throw new ApiException(HttpStatus.BAD_GATEWAY, "TMDB_DOWN", "Não foi possível falar com o TMDB agora. Tente de novo.");
            }
        }
        settings.setString(KEY_SETTING, v);
        cache.clear();
    }

    private Map<String, Object> get(String key, String path, Object... kv) {
        boolean bearer = key.length() > 40; // token de leitura (v4) em vez da chave curta (v3)
        List<Object> params = new ArrayList<>(List.of("language", "pt-BR"));
        Collections.addAll(params, kv);
        if (!bearer) { params.add("api_key"); params.add(key); }
        RestClient.Builder b = Http.builder(BASE);
        if (bearer) b.defaultHeader("Authorization", "Bearer " + key);
        return b.build().get().uri(Http.uri(BASE, path, params.toArray())).retrieve().body(MAP);
    }

    /**
     * Procura o título no TMDB (com o ano, se houver; depois sem). Nomes como "Título PT - Título Original" também são
     * tentados por partes. Vazio se não achar nada parecido ou se não houver chave.
     */
    public Optional<Info> find(String type, String title, Integer year) {
        String key = key();
        if (key.isEmpty() || title == null || title.isBlank()) return Optional.empty();
        String cacheKey = type + "|" + norm(title) + "|" + year;
        Optional<Info> hit = cache.get(cacheKey);
        if (hit != null) return hit;
        Optional<Info> found = Optional.empty();
        try {
            found = search(key, type, title, year);
        } catch (HttpClientErrorException.Unauthorized e) {
            throw new ApiException(HttpStatus.BAD_GATEWAY, "TMDB_KEY", "A chave do TMDB foi recusada. Atualize-a nas configurações.");
        } catch (RestClientException e) {
            log.warn("TMDB indisponível: {}", e.getMessage());
            throw new ApiException(HttpStatus.BAD_GATEWAY, "TMDB_DOWN", "Não foi possível buscar as informações no TMDB agora.");
        }
        cache.put(cacheKey, found);
        return found;
    }

    private Optional<Info> search(String key, String type, String title, Integer year) {
        boolean movie = type.equals("movie");
        Set<String> queries = new LinkedHashSet<>();
        queries.add(title.trim());
        if (title.contains(" - ")) for (String part : title.split(" - ")) if (part.trim().length() >= 3) queries.add(part.trim());
        for (String q : queries) {
            for (boolean withYear : new boolean[] {true, false}) {
                if (withYear && year == null) continue;
                Map<String, Object> res = withYear
                    ? get(key, "/search/" + type, "query", q, movie ? "year" : "first_air_date_year", year)
                    : get(key, "/search/" + type, "query", q);
                for (Map<String, Object> m : J.maps(res.get("results"))) {
                    if (similar(q, J.str(m.get(movie ? "title" : "name")), J.str(m.get(movie ? "original_title" : "original_name")))) {
                        return Optional.of(details(key, type, J.lng(m.get("id"))));
                    }
                }
            }
        }
        return Optional.empty();
    }

    private Info details(String key, String type, long id) {
        boolean movie = type.equals("movie");
        Map<String, Object> m = get(key, "/" + type + "/" + id, "append_to_response", "credits");
        List<String> genres = J.maps(m.get("genres")).stream().map(g -> J.str(g.get("name"))).toList();
        Integer runtime = J.integer(m.get("runtime"));
        if (runtime == null) {
            List<Object> rt = J.list(m.get("episode_run_time"));
            if (!rt.isEmpty()) runtime = J.integer(rt.get(0));
        }
        List<Person> directors = new ArrayList<>();
        for (Map<String, Object> c : J.maps(m.get("created_by"))) directors.add(person(c, "Criação"));
        Map<String, Object> credits = J.map(m.get("credits"));
        for (Map<String, Object> c : J.maps(credits.get("crew"))) {
            if ("Director".equals(c.get("job")) && directors.stream().noneMatch(d -> d.name().equals(J.str(c.get("name"))))) {
                directors.add(person(c, "Direção"));
            }
        }
        List<Person> cast = new ArrayList<>();
        for (Map<String, Object> c : J.maps(credits.get("cast"))) {
            if (cast.size() >= 15) break;
            cast.add(person(c, J.str(c.get("character"))));
        }
        String date = J.str(m.get(movie ? "release_date" : "first_air_date"));
        Double rating = J.dbl(m.get("vote_average"));
        return new Info(type, id, J.str(m.get(movie ? "title" : "name")), J.str(m.get(movie ? "original_title" : "original_name")),
            blankToNull(J.str(m.get("overview"))), date != null && date.length() >= 4 ? Integer.valueOf(date.substring(0, 4)) : null, genres,
            runtime, rating != null && rating > 0 ? rating : null, img(m.get("poster_path"), "w342"), img(m.get("backdrop_path"), "w1280"),
            directors.size() > 4 ? List.copyOf(directors.subList(0, 4)) : directors, cast,
            J.integer(m.get("number_of_seasons")), J.integer(m.get("number_of_episodes")));
    }

    private static Person person(Map<String, Object> m, String role) {
        return new Person(J.str(m.get("name")), role, img(m.get("profile_path"), "w185"));
    }

    private static String img(Object path, String size) { return path == null ? null : "https://image.tmdb.org/t/p/" + size + path; }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s.trim(); }

    private static String norm(String s) {
        String n = java.text.Normalizer.normalize(s == null ? "" : s, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.toLowerCase().replaceAll("[^\\p{L}\\p{N}]", "");
    }

    /** Mesmo título (ignorando acentos e pontuação) ou um contido no outro, para nomes com subtítulo. */
    static boolean similar(String query, String... names) {
        String q = norm(query);
        if (q.length() < 2) return false;
        for (String n : names) {
            String x = norm(n);
            if (x.length() < 2) continue;
            if (x.equals(q) || (x.length() >= 5 && q.contains(x)) || (q.length() >= 5 && x.contains(q))) return true;
        }
        return false;
    }
}
