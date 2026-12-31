package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;

import org.junit.jupiter.api.Test;

class M3uParserTest {
    @Test
    void parsesChannels() {
        String m3u = """
            #EXTM3U
            #EXTINF:-1 tvg-id="a.br" tvg-logo="http://x/logo.png" group-title="Kids;General",Canal A (720p)
            #EXTVLCOPT:http-user-agent=Foo
            https://exemplo.com/a/index.m3u8
            #EXTINF:-1 group-title="",Sem Grupo
            http://exemplo.com/b.ts
            #EXTINF:-1,Sem URL
            """;
        List<M3uParser.Entry> e = M3uParser.parse(m3u);
        assertEquals(2, e.size());
        assertEquals("Canal A (720p)", e.get(0).name());
        assertEquals("http://x/logo.png", e.get(0).logo());
        assertEquals("Kids;General", e.get(0).group());
        assertEquals("https://exemplo.com/a/index.m3u8", e.get(0).url());
        assertEquals("Outros", e.get(1).group());
        assertEquals("http://exemplo.com/b.ts", e.get(1).url());
    }

    @Test
    void convertsXtreamLiveTsToHls() {
        assertEquals("http://painel.tv:80/user/pass/8660.m3u8", M3uParser.toHls("http://painel.tv:80/user/pass/8660.ts"));
        assertEquals("http://painel.tv/live/user/pass/12.m3u8", M3uParser.toHls("http://painel.tv/live/user/pass/12.ts"));
        assertEquals("http://painel.tv/user/pass/12.m3u8", M3uParser.toHls("http://painel.tv/user/pass/12"));
        assertEquals("http://painel.tv/movie/user/pass/12.mp4", M3uParser.toHls("http://painel.tv/movie/user/pass/12.mp4"));
        assertEquals("http://cdn.tv/a/b/segment.ts", M3uParser.toHls("http://cdn.tv/a/b/segment.ts"));
    }

    @Test
    void parsesFlattenedListCopiedFromPage() {
        String text = "#EXTINF:-1 tvg-logo=\"#EXTM3U#PLAYLISTV: pltv-logo=\"https://x/a.jpg\" pltv-name=\"LISTA (criada em 11/01/2018)\" pltv-email=\"a@b\""
            + "################## ANIMES ########################EXTINF:-1 tvg-logo=\"https://i.imgur.com/n.jpg\" group-title=\"ANIMES\" "
            + "pltv-subgroup=\"DRAGON BALL SUPER\", EPISÓDIO 1https://r5.googlevideo.com/videoplayback?id=db54&itag=18"
            + "#EXTINF:-1 tvg-logo=\"https://i.imgur.com/n.jpg\" group-title=\"ANIMES\" pltv-subgroup=\"DRAGON BALL SUPER\", EPISÓDIO 2https://r5.googlevideo.com/videoplayback?id=b344\n"
            + " ################## FILMES #########################EXTINF:-1 tvg-logo=\"https://h/c.jpg\" group-title=\"ANIMES\" pltv-subgroup=\"FILMES DIVERSOS\", "
            + "A FANTÁSTICA FÁBRICADE CHOCOLATEhttp://cdn.ec.cx/ondemand/AFNTSCFBRCDCHCLT2005.mp4#EXTINF:-1tvg-logo=\"https://h/d.jpg\"group-title=\"ANIMES\" "
            + "pltv-subgroup=\"FILMES DIVERSOS\", A NOIVA CADÁVERhttp://cdn.ec.cx/ondemand/ANOIVCDVER.mp4################### SÈRIES ########################"
            + "EXTINF:-1tvg-logo=\"https://p/s.jpg\" group-title=\"SÉRIES\" pltv-subgroup=\"SMALLVILLE\", T01 - EP 09 O MAU CARÁTERhttp://cdn.ec.cx/videos/SMLLVLT01EP09.mp4"
            + "#EXTINF:-1tvg-logo=\"https://p/s.jpg\" group-title=\"SÉRIES\" pltv-subgroup=\"SMALLVILLE\", T02 - EP 12 INSURREIÇÃO\n http://cdn.ec.cx/videos/SMLLVLT02EP12.mp4"
            + "#EXTINF:-1tvg-logo=\"https://p/s.jpg\" group-title=\"SÉRIES\" pltv-\nShare this document";
        List<M3uParser.Entry> e = M3uParser.parse(text);
        assertEquals(6, e.size());
        assertEquals("DRAGON BALL SUPER EPISÓDIO 1", e.get(0).name());
        assertEquals("ANIMES", e.get(0).group());
        assertEquals("https://i.imgur.com/n.jpg", e.get(0).logo());
        assertEquals("https://r5.googlevideo.com/videoplayback?id=db54&itag=18", e.get(0).url());
        assertEquals("A FANTÁSTICA FÁBRICADE CHOCOLATE", e.get(2).name());
        assertEquals("http://cdn.ec.cx/ondemand/ANOIVCDVER.mp4", e.get(3).url());
        assertEquals("SMALLVILLE T01 - EP 09 O MAU CARÁTER", e.get(4).name());
        assertEquals("SMALLVILLE T02 - EP 12 INSURREIÇÃO", e.get(5).name());

        IptvCatalog.Index idx = IptvCatalog.build(e);
        assertEquals(2, idx.movies().size());
        assertEquals(2, idx.series().size());
        IptvCatalog.Show smallville = idx.byKey().get("smallville");
        assertEquals(2, smallville.episodes().size());
        assertEquals(2, smallville.episodes().get(1).season());
        assertEquals(12, smallville.episodes().get(1).episode());
        assertEquals(2, idx.byKey().get("dragon-ball-super").episodes().size());
    }

    @Test
    void parsesBareUrls() {
        List<M3uParser.Entry> e = M3uParser.parse("https://cdn.tv/v1/canal-anime/master.m3u8\nhttp://x.tv/filmes/Meu_Filme.mp4\n");
        assertEquals(2, e.size());
        assertEquals("cdn.tv", e.get(0).name());
        assertEquals("Meu Filme", e.get(1).name());
    }

    @Test
    void detectsSingleStreamHls() {
        assertTrue(M3uParser.isHlsPlaylist("#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n720p.m3u8\n"));
        assertFalse(M3uParser.isHlsPlaylist("#EXTM3U\n#EXTINF:-1,Canal\nhttp://a/b.m3u8\n"));
    }

    @Test
    void classifiesStalkerItems() {
        assertEquals(IptvCatalog.Type.MOVIE, IptvCatalog.classify(new M3uParser.Entry("Filme", null, "Ação", Stalker.url("vod", "/media/1.mpg"))));
        assertEquals(IptvCatalog.Type.LIVE, IptvCatalog.classify(new M3uParser.Entry("Canal", null, "Notícias", Stalker.url("itv", "ffmpeg http://x/ch/1"))));
        assertEquals("ffmpeg http://x/ch/1", Stalker.parse(Stalker.url("itv", "ffmpeg http://x/ch/1")).cmd());
    }

    @Test
    void readsHeadersRequestedByTheList() {
        List<M3uParser.Entry> e = M3uParser.parse("#EXTM3U\n"
            + "#EXTINF:-1 http-referrer=\"https://velho.tv/\" http-user-agent=\"UA 1\",A\n"
            + "#EXTVLCOPT:http-referrer=https://novo.tv/?a=1\n#EXTVLCOPT:network-caching=1000\nhttps://a.tv/a.m3u8\n"
            + "#EXTINF:-1,B\nhttps://a.tv/b.m3u8\n");
        assertEquals(java.util.Map.of("Referer", "https://novo.tv/?a=1", "User-Agent", "UA 1"), e.get(0).headers());
        assertTrue(e.get(1).headers().isEmpty()); // as opções de um canal não passam para o seguinte
    }

    @Test
    void invalidContentTypeDoesNotBreakTheChannel() {
        assertEquals("application/octet-stream", ChannelController.mediaType("None").toString());
        assertEquals("video/mp2t", ChannelController.mediaType("video/mp2t").toString());
    }
}
