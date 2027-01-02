package com.streamhub.channels;

import java.util.List;

import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Catálogo do modo IPTV. As listas são cadastradas em /api/channels/sources com section=IPTV e tocadas pelo mesmo proxy da TV. */
@RestController
@RequestMapping("/api/iptv")
public class IptvController {
    private final IptvService service;
    private final IptvLibraryService library;
    private final LiveService live;

    public IptvController(IptvService service, IptvLibraryService library, LiveService live) {
        this.service = service;
        this.live = live;
        this.library = library;
    }

    @GetMapping("/{source}/home")
    public IptvService.Home home(@PathVariable long source) { return service.home(source); }

    @GetMapping("/{source}/items")
    public IptvService.Page items(@PathVariable long source, @RequestParam(defaultValue = "MOVIE") String type,
                                  @RequestParam(required = false) String group, @RequestParam(required = false) String q,
                                  @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "60") int limit) {
        return service.items(source, type, group, q, offset, limit);
    }

    @GetMapping("/{source}/details")
    public IptvService.Details details(@PathVariable long source, @RequestParam String type, @RequestParam String id) {
        return service.details(source, type, id);
    }

    @GetMapping("/{source}/series")
    public IptvService.ShowView series(@PathVariable long source, @RequestParam String key) { return service.show(source, key); }

    // ---------- canais ao vivo e guia ----------

    /** Canais com o programa no ar; com `from` e `to` (ms), a grade desse intervalo. `guide=true`: só os que têm programação. */
    @GetMapping("/{source}/live")
    public LiveService.LivePage live(@PathVariable long source, @RequestParam(required = false) String group, @RequestParam(required = false) String genre,
                                     @RequestParam(required = false) String q, @RequestParam(defaultValue = "false") boolean guide,
                                     @RequestParam(required = false) Long from, @RequestParam(required = false) Long to,
                                     @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "60") int limit) {
        return live.page(source, group, genre, q, guide, from, to, offset, limit);
    }

    @GetMapping("/{source}/live/{id}")
    public LiveService.LiveDetail channel(@PathVariable long source, @PathVariable String id) { return live.detail(source, id); }

    /** Testa as opções do canal (todas as listas e qualidades) e diz qual abrir. */
    @PostMapping("/{source}/live/{id}/best")
    public LiveService.Best best(@PathVariable long source, @PathVariable String id, @RequestBody LiveService.BestRequest req) { return live.best(source, id, req); }

    // ---------- salvos ----------

    @GetMapping("/{source}/saved")
    public List<IptvService.Item> saved(@PathVariable long source) { return library.saved(source); }

    @PutMapping("/{source}/saved")
    public void save(@PathVariable long source, @RequestBody IptvLibraryService.SaveRequest req) { library.save(source, req); }

    @DeleteMapping("/{source}/saved")
    public void unsave(@PathVariable long source, @RequestParam String type, @RequestParam String id) { library.unsave(source, type, id); }

    // ---------- continuar assistindo ----------

    @GetMapping("/{source}/resume")
    public List<IptvLibraryService.Resume> resume(@PathVariable long source) { return library.resume(source); }

    @PutMapping("/{source}/resume")
    public void progress(@PathVariable long source, @RequestBody IptvLibraryService.ProgressRequest req) { library.progress(source, req); }

    @DeleteMapping("/{source}/resume")
    public void forget(@PathVariable long source, @RequestParam String type, @RequestParam String id) { library.forget(source, type, id); }
}
