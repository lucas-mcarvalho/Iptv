package com.streamhub.channels;

import java.util.List;

import org.springframework.http.InvalidMediaTypeException;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

@RestController
@RequestMapping("/api/channels")
public class ChannelController {
    public record SourceView(Long id, String name, String origin, String url, boolean builtin, int position, String kind, boolean enabled) {
        static SourceView of(ChannelSource s) {
            return new SourceView(s.getId(), s.getName(), s.getOrigin(), s.getUrl(), s.isBuiltin(), s.getPosition(), GuideService.isGuide(s) ? "EPG" : s.getKind() == null ? "M3U" : s.getKind(), s.isEnabled());
        }
    }

    /** `kind`: M3U (link), TEXT (`content` colado), STALKER (`url` do portal + `mac`) ou EPG (`url` de um guia XMLTV). */
    public record AddSource(String name, String url, String origin, String section, String kind, String mac, String content) {}

    /** O que vier vazio continua como está. */
    public record EditSource(String name, String url, Boolean enabled) {}

    private final ChannelService service;
    private final IptvLibraryService library;

    public ChannelController(ChannelService service, IptvLibraryService library) {
        this.service = service;
        this.library = library;
    }

    /** `minListKb`: tamanho mínimo da lista (0 = sem mínimo); `maxListMb`: tamanho máximo; os demais são a faixa permitida para o máximo. */
    public record Limits(int minListKb, int maxListMb, int minMb, int maxMb, int defaultMb) {}

    public record SetLimit(Integer minListKb, Integer maxListMb) {}

    @GetMapping("/settings")
    public Limits limits() {
        return new Limits(service.minListKb(), service.maxListMb(), ChannelService.MIN_MAX_LIST_MB, ChannelService.MAX_MAX_LIST_MB, ChannelService.DEFAULT_MAX_LIST_MB);
    }

    @PutMapping("/settings")
    public Limits setLimits(@RequestBody SetLimit req) {
        service.setListLimits(req.minListKb(), req.maxListMb());
        return limits();
    }

    @GetMapping("/sources")
    public List<SourceView> sources(@RequestParam(defaultValue = "TV") String section) {
        return service.sources(section).stream().map(SourceView::of).toList();
    }

    @PostMapping("/sources")
    public SourceView add(@RequestBody AddSource req) {
        return SourceView.of(service.addSource(req.name(), req.url(), req.origin(), req.section(), req.kind(), req.mac(), req.content()));
    }

    @PutMapping("/sources/{id}")
    public SourceView edit(@PathVariable long id, @RequestBody EditSource req) {
        return SourceView.of(service.updateSource(id, req.name(), req.url(), req.enabled()));
    }

    /** Os canais salvos por esta lista passam para outra que também os tenha. */
    @DeleteMapping("/sources/{id}")
    public void delete(@PathVariable long id) {
        library.moveChannels(id);
        service.deleteSource(id);
    }

    @GetMapping
    public List<Channel> channels(@RequestParam long source) { return service.channels(source); }

    /** Públicos e assinados/imprevisíveis: o hls.js e a tag de vídeo não enviam o cabeçalho de autenticação. */
    @GetMapping("/play/{source}/{index}")
    public ResponseEntity<StreamingResponseBody> play(@PathVariable long source, @PathVariable int index, @RequestParam("t") String t,
                                                      @RequestParam(value = "k", required = false) String k,
                                                      @RequestHeader(value = "Range", required = false) String range) {
        return respond(service.proxyEntry(source, index, t, k, range));
    }

    @GetMapping("/r/{id}")
    public ResponseEntity<StreamingResponseBody> relay(@PathVariable String id, @RequestParam(value = "k", required = false) String k,
                                                       @RequestHeader(value = "Range", required = false) String range) {
        return respond(service.proxyShort(k != null ? k : id, range));
    }

    /** Alguns servidores mandam um Content-Type inválido (ex.: "None"); isso não pode derrubar o canal. */
    static MediaType mediaType(String value) {
        try {
            MediaType type = MediaType.parseMediaType(value);
            return type.isConcrete() ? type : MediaType.APPLICATION_OCTET_STREAM;
        } catch (InvalidMediaTypeException e) {
            return MediaType.APPLICATION_OCTET_STREAM;
        }
    }

    private static ResponseEntity<StreamingResponseBody> respond(ChannelService.Proxied p) {
        MediaType type = mediaType(p.contentType());
        StreamingResponseBody body = out -> {
            if (p.body() != null) {
                out.write(p.body());
            } else {
                try (var in = p.stream()) {
                    in.transferTo(out);
                }
            }
        };
        var res = ResponseEntity.status(p.status()).contentType(type).header("Cache-Control", "no-store");
        p.headers().forEach((k, v) -> res.header(k, v));
        return res.body(body);
    }
}
