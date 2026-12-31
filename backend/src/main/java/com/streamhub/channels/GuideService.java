package com.streamhub.channels;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.stereotype.Service;

import com.streamhub.config.ApiException;

/**
 * Programação dos canais. O guia (XMLTV) vem das fontes do tipo EPG cadastradas, do endereço que a própria lista informa
 * (`x-tvg-url`) ou do painel Xtream da lista (`xmltv.php`). Fica em memória e é renovado a cada 6 h, em segundo plano.
 */
@Service
public class GuideService {
    private static final Pattern XML_LINK = Pattern.compile("(\\.xml(\\.gz)?|/xmltv(\\.php)?)$", Pattern.CASE_INSENSITIVE);
    private static final long HOUR = 3600_000L;
    private static final int MAX_GUIDES = 4;

    private record Loaded(Xmltv.Guide guide, long expires, String error) {}

    /** `loading`: ainda baixando; `error`: motivo se nenhum guia pôde ser lido. */
    public record State(boolean loading, int guides, String error) {}

    private final ChannelService channels;
    private final ChannelSourceRepository repo;
    private final ConcurrentHashMap<String, Loaded> cache = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CompletableFuture<Loaded>> loading = new ConcurrentHashMap<>();

    public GuideService(ChannelService channels, ChannelSourceRepository repo) {
        this.channels = channels;
        this.repo = repo;
    }

    /** Fonte que é um guia, não uma lista de canais (inclui links .xml/.xml.gz cadastrados como lista). */
    static boolean isGuide(ChannelSource s) {
        if ("EPG".equals(s.getKind())) return true;
        return s.getUrl() != null && !"STALKER".equals(s.getKind()) && XML_LINK.matcher(s.getUrl().split("[?#]", 2)[0]).find();
    }

    private List<String> urls(ChannelSource list) {
        Set<String> out = new LinkedHashSet<>();
        for (ChannelSource s : repo.findAllBySectionOrderByPositionAscIdAsc(list.getSection())) if (isGuide(s) && s.getUrl() != null) out.add(s.getUrl());
        out.addAll(channels.guideUrls(list.getId()));
        String url = list.getUrl();
        if (out.isEmpty() && url != null && url.contains("/get.php?")) {
            out.add(url.replace("/get.php?", "/xmltv.php?").replaceAll("&(type|output)=[^&]*", ""));
        }
        return out.stream().limit(MAX_GUIDES).toList();
    }

    /** Guias da lista que já estão prontos. Na primeira vez espera um pouco; se não der tempo, seguem baixando. */
    List<Xmltv.Guide> guides(ChannelSource list) {
        List<Xmltv.Guide> out = new ArrayList<>();
        long until = System.currentTimeMillis() + 6000;
        for (String url : urls(list)) {
            Loaded l = cache.get(url);
            if (l == null || l.expires() < System.currentTimeMillis()) {
                CompletableFuture<Loaded> f = load(url);
                if (l == null) {
                    try { l = f.get(Math.max(1, until - System.currentTimeMillis()), TimeUnit.MILLISECONDS); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                    catch (Exception e) { /* demora: fica para o próximo pedido */ }
                }
            }
            if (l != null && !l.guide().byId().isEmpty()) out.add(l.guide());
        }
        return out;
    }

    State state(ChannelSource list) {
        List<String> urls = urls(list);
        boolean waiting = urls.stream().anyMatch(u -> cache.get(u) == null);
        int ok = (int) urls.stream().map(cache::get).filter(l -> l != null && !l.guide().byId().isEmpty()).count();
        String error = ok > 0 || waiting ? null : urls.stream().map(cache::get).filter(l -> l != null && l.error() != null).map(Loaded::error).findFirst().orElse(null);
        return new State(waiting, ok, error);
    }

    private CompletableFuture<Loaded> load(String url) {
        return loading.computeIfAbsent(url, u -> {
            CompletableFuture<Loaded> f = new CompletableFuture<>();
            Thread.ofVirtual().name("guia").start(() -> {
                Loaded old = cache.get(u);
                Loaded fresh;
                long now = System.currentTimeMillis();
                try (InputStream in = channels.openStream(u)) {
                    fresh = new Loaded(Xmltv.parse(in, now - 6 * HOUR, now + 7 * 24 * HOUR), now + 6 * HOUR, null);
                } catch (Exception e) { // fora do ar: segue com o anterior e tenta de novo em 10 min
                    String why = e instanceof ApiException ? e.getMessage() : "Não foi possível baixar o guia: " + e.getMessage();
                    fresh = new Loaded(old != null ? old.guide() : Xmltv.Guide.EMPTY, now + HOUR / 6, why);
                }
                cache.put(u, fresh);
                loading.remove(u);
                f.complete(fresh);
            });
            return f;
        });
    }
}
