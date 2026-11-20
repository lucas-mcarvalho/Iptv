package com.streamhub.metadata;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Chave do TMDB (a chave nunca volta para o navegador; só se está configurada). */
@RestController
@RequestMapping("/api/metadata/tmdb")
public class MetadataController {
    public record Status(boolean configured, boolean fromEnv) {}

    public record SetKey(String key) {}

    private final TmdbClient tmdb;

    public MetadataController(TmdbClient tmdb) { this.tmdb = tmdb; }

    @GetMapping
    public Status status() { return new Status(tmdb.configured(), tmdb.fromEnv()); }

    @PutMapping
    public Status setKey(@RequestBody SetKey req) {
        tmdb.setKey(req.key());
        return status();
    }
}
