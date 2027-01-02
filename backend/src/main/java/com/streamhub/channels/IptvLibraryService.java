package com.streamhub.channels;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.streamhub.config.ApiException;

/** "Salvos" (filmes e séries de cada lista IPTV; canais de todas elas) e "Continuar assistindo" (filmes e séries). */
@Service
public class IptvLibraryService {
    static final String SAVED = "SAVED";
    static final String RESUME = "RESUME";
    private static final String LIVE = "LIVE";
    /** A partir dessa fração assistida o filme/episódio conta como visto (créditos). */
    static final double FINISHED = 0.93;
    /** Abaixo disso não vale guardar um "continuar" novo (abriu e fechou). */
    static final double MIN_SECONDS = 30;
    private static final int MAX_RESUME = 40;

    public record SaveRequest(String type, String id, String name, String poster, String group, Integer year) {}

    public record ProgressRequest(String type, String id, String name, String poster, String group, Integer year,
                                  String episodeId, Integer season, Integer episode, String episodeTitle, double position, double duration) {}

    /** `episode` só para séries (o episódio onde parou); `null` se o item ou o episódio saiu da lista. */
    public record Resume(IptvService.Item item, IptvService.EpisodeView episode, String episodeTitle, double position, double duration) {}

    private final IptvLibraryRepository repo;
    private final IptvService iptv;
    private final LiveService live;

    public IptvLibraryService(IptvLibraryRepository repo, IptvService iptv, LiveService live) {
        this.repo = repo;
        this.iptv = iptv;
        this.live = live;
    }

    // ---------- salvos ----------

    /**
     * Itens salvos, do mais recente ao mais antigo: filmes e séries desta lista e os canais salvos por qualquer lista, porque
     * os canais são os mesmos em todas. Os que saíram vêm sem `playUrl`.
     */
    @Transactional
    public List<IptvService.Item> saved(long sourceId) {
        Set<String> seen = new HashSet<>();
        List<IptvLibraryEntry> all = new ArrayList<>(repo.findAllBySourceIdAndListOrderByUpdatedAtDesc(sourceId, SAVED));
        all.addAll(repo.findAllByListAndTypeAndSourceIdNotOrderByUpdatedAtDesc(SAVED, LIVE, sourceId));
        all.sort(Comparator.comparing(IptvLibraryEntry::getUpdatedAt).reversed());
        return all.stream().map(e -> LIVE.equals(e.getType()) ? channel(sourceId, e) : current(sourceId, e))
            .filter(it -> seen.add(it.type() + "|" + it.id())).toList();
    }

    @Transactional
    public void save(long sourceId, SaveRequest r) {
        check(r.type(), Set.of("MOVIE", "SERIES", LIVE), r.id(), r.name());
        if (LIVE.equals(r.type())) { // guarda na lista de onde o canal vem, com o nome que ele tem nela
            LiveService.Ref ref = LiveService.ref(sourceId, r.id());
            if (ref == null) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Canal inválido");
            String name = live.nameOf(sourceId, ref);
            IptvLibraryEntry e = entry(ref.source(), SAVED, LIVE, String.valueOf(ref.item()));
            fill(e, name != null ? name : r.name(), r.poster(), r.group(), null);
            repo.save(e);
            return;
        }
        IptvLibraryEntry e = entry(sourceId, SAVED, r.type(), r.id());
        fill(e, r.name(), r.poster(), r.group(), r.year());
        repo.save(e);
    }

    /** Um canal pode ter sido salvo por mais de uma lista: sai de todas. */
    @Transactional
    public void unsave(long sourceId, String type, String id) {
        if (!LIVE.equals(type)) { remove(sourceId, SAVED, type, id); return; }
        for (IptvLibraryEntry e : repo.findAllByListAndType(SAVED, LIVE)) {
            if (channel(sourceId, e).id().equals(id)) repo.delete(e);
        }
    }

    /** Antes de remover uma lista: os canais salvos por ela passam para outra que também os tenha. */
    @Transactional
    public void moveChannels(long removed) {
        for (IptvLibraryEntry e : repo.findAllBySourceIdAndListOrderByUpdatedAtDesc(removed, SAVED)) {
            if (!LIVE.equals(e.getType())) continue;
            LiveService.Ref to;
            String name;
            try {
                to = live.elsewhere(removed, removed, e.getName());
                name = to == null ? null : live.nameOf(removed, to);
            } catch (ApiException x) { // nenhuma lista abre agora
                return;
            }
            if (to == null || repo.findBySourceIdAndListAndTypeAndItemId(to.source(), SAVED, LIVE, String.valueOf(to.item())).isPresent()) continue;
            e.setSourceId(to.source());
            e.setItemId(String.valueOf(to.item()));
            e.setName(cut(name, 500));
            repo.save(e);
        }
    }

    /** O canal salvo com o id que as telas usam; se a lista dele não abre ou ele saiu de todas, os dados guardados. */
    private IptvService.Item channel(long sourceId, IptvLibraryEntry e) {
        LiveService.Ref ref = LiveService.ref(e.getSourceId(), e.getItemId());
        try {
            // a lista mudou e outro canal está nessa posição: vale o nome
            if (ref != null && !e.getName().equals(live.nameOf(sourceId, ref))) ref = null;
            IptvService.Item it = live.savedItem(sourceId, ref, e.getName());
            if (it != null) return it;
        } catch (ApiException x) { /* nenhuma lista abre agora */ }
        String id = e.getSourceId() == sourceId ? e.getItemId() : e.getSourceId() + "-" + e.getItemId();
        return new IptvService.Item(id, LIVE, e.getName(), e.getPoster(), e.getGroup(), null, null, false, false, null);
    }

    // ---------- continuar assistindo ----------

    @Transactional
    public List<Resume> resume(long sourceId) {
        Set<String> seen = new HashSet<>();
        return repo.findAllBySourceIdAndListOrderByUpdatedAtDesc(sourceId, RESUME).stream().limit(MAX_RESUME).map(e -> {
            IptvService.Item item = current(sourceId, e);
            // série ainda na lista (`episodes` vem preenchido): procura o episódio onde parou
            IptvService.EpisodeView ep = "SERIES".equals(e.getType()) && item.episodes() != null
                ? episode(sourceId, e.getItemId(), e.getSeason(), e.getEpisode()) : null;
            return new Resume(item, ep, e.getEpisodeTitle(), e.getPosition(), e.getDuration());
        }).filter(r -> seen.add(r.item().type() + "|" + r.item().id())).toList();
    }

    /**
     * Guarda onde parou. Filme visto até o fim sai da lista; episódio visto até o fim passa para o próximo episódio
     * (ou sai, se era o último).
     */
    @Transactional
    public void progress(long sourceId, ProgressRequest r) {
        check(r.type(), Set.of("MOVIE", "SERIES"), r.id(), r.name());
        boolean series = "SERIES".equals(r.type());
        if (series && (r.season() == null || r.episode() == null)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Informe temporada e episódio");
        }
        var existing = repo.findBySourceIdAndListAndTypeAndItemId(sourceId, RESUME, r.type(), r.id());
        boolean finished = r.duration() > 0 && r.position() >= r.duration() * FINISHED;
        String episodeId = r.episodeId(), episodeTitle = r.episodeTitle();
        Integer season = r.season(), number = r.episode();
        double position = r.position(), duration = r.duration();
        if (finished) {
            IptvService.EpisodeView next = series ? next(sourceId, r.id(), r.season(), r.episode()) : null;
            if (next == null) {
                existing.ifPresent(repo::delete);
                return;
            }
            episodeId = next.id();
            episodeTitle = next.title();
            season = next.season();
            number = next.episode();
            position = 0;
            duration = 0;
        } else if (existing.isEmpty() && r.position() < MIN_SECONDS) {
            return;
        }
        IptvLibraryEntry e = existing.orElseGet(() -> entry(sourceId, RESUME, r.type(), r.id()));
        fill(e, r.name(), r.poster(), r.group(), r.year());
        e.setEpisodeId(episodeId);
        e.setEpisodeTitle(episodeTitle);
        e.setSeason(season);
        e.setEpisode(number);
        e.setPosition(Math.max(0, position));
        e.setDuration(Math.max(0, duration));
        repo.save(e);
    }

    @Transactional
    public void forget(long sourceId, String type, String id) { remove(sourceId, RESUME, type, id); }

    // ---------- apoio ----------

    private static void check(String type, Set<String> allowed, String id, String name) {
        if (type == null || !allowed.contains(type)) throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Tipo inválido");
        if (id == null || id.isBlank() || name == null || name.isBlank()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "VALIDATION", "Informe o item");
        }
    }

    private IptvLibraryEntry entry(long sourceId, String list, String type, String id) {
        return repo.findBySourceIdAndListAndTypeAndItemId(sourceId, list, type, id).orElseGet(() -> {
            IptvLibraryEntry n = new IptvLibraryEntry();
            n.setSourceId(sourceId);
            n.setList(list);
            n.setType(type);
            n.setItemId(id);
            return n;
        });
    }

    private static void fill(IptvLibraryEntry e, String name, String poster, String group, Integer year) {
        e.setName(cut(name, 500));
        e.setPoster(poster);
        e.setGroup(cut(group, 300));
        e.setYear(year);
        e.setUpdatedAt(Instant.now());
    }

    private static String cut(String s, int max) { return s == null || s.length() <= max ? s : s.substring(0, max); }

    private void remove(long sourceId, String list, String type, String id) {
        repo.findBySourceIdAndListAndTypeAndItemId(sourceId, list, type, id).ifPresent(repo::delete);
    }

    /**
     * Item como está na lista agora; se saiu dela, os dados guardados (sem `playUrl`). Se a lista mudou e o item foi
     * reencontrado com outro índice, o registro passa a usar o índice novo (remover/continuar seguem funcionando).
     */
    private IptvService.Item current(long sourceId, IptvLibraryEntry e) {
        IptvService.Item it = iptv.resolve(sourceId, e.getType(), e.getItemId(), e.getName());
        if (it != null && !it.id().equals(e.getItemId())) {
            var dup = repo.findBySourceIdAndListAndTypeAndItemId(sourceId, e.getList(), e.getType(), it.id());
            if (dup.isPresent()) repo.delete(e); // já existe outro registro para o mesmo item
            else {
                e.setItemId(it.id());
                repo.save(e);
            }
        }
        return it != null ? it : new IptvService.Item(e.getItemId(), e.getType(), e.getName(), e.getPoster(), e.getGroup(), e.getYear(),
            null, false, false, null);
    }

    private List<IptvService.EpisodeView> episodes(long sourceId, String key) {
        try {
            return iptv.show(sourceId, key).episodes();
        } catch (ApiException e) {
            return List.of(); // a série saiu da lista
        }
    }

    private IptvService.EpisodeView episode(long sourceId, String key, Integer season, Integer number) {
        if (season == null || number == null) return null;
        return episodes(sourceId, key).stream().filter(ep -> ep.season() == season && ep.episode() == number).findFirst().orElse(null);
    }

    private IptvService.EpisodeView next(long sourceId, String key, int season, int number) {
        List<IptvService.EpisodeView> eps = episodes(sourceId, key);
        for (int i = 0; i < eps.size() - 1; i++) {
            if (eps.get(i).season() == season && eps.get(i).episode() == number) return eps.get(i + 1);
        }
        return null;
    }
}
