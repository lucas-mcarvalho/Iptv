package com.streamhub.channels;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Catálogo do modo IPTV. As listas são cadastradas em /api/channels/sources com section=IPTV e tocadas pelo mesmo proxy da TV. */
@RestController
@RequestMapping("/api/iptv")
public class IptvController {
    private final IptvService service;

    public IptvController(IptvService service) { this.service = service; }

    @GetMapping("/{source}/home")
    public IptvService.Home home(@PathVariable long source) { return service.home(source); }

    @GetMapping("/{source}/items")
    public IptvService.Page items(@PathVariable long source, @RequestParam(defaultValue = "MOVIE") String type,
                                  @RequestParam(required = false) String group, @RequestParam(required = false) String q,
                                  @RequestParam(defaultValue = "0") int offset, @RequestParam(defaultValue = "60") int limit) {
        return service.items(source, type, group, q, offset, limit);
    }

    @GetMapping("/{source}/series")
    public IptvService.ShowView series(@PathVariable long source, @RequestParam String key) { return service.show(source, key); }
}
