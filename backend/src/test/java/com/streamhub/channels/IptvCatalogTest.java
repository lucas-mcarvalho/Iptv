package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import java.util.List;

import org.junit.jupiter.api.Test;

class IptvCatalogTest {
    private static M3uParser.Entry e(String name, String group, String url) { return new M3uParser.Entry(name, null, group, url); }

    @Test
    void classifiesXtreamPaths() {
        assertEquals(IptvCatalog.Type.MOVIE, IptvCatalog.classify(e("Duna (2021)", "FILMES | FICÇÃO", "http://p.tv/movie/u/p/10.mp4")));
        assertEquals(IptvCatalog.Type.SERIES, IptvCatalog.classify(e("Dark S01 E01", "SÉRIES | NETFLIX", "http://p.tv/series/u/p/11.mkv")));
        assertEquals(IptvCatalog.Type.LIVE, IptvCatalog.classify(e("Globo SP", "CANAIS | ABERTOS", "http://p.tv/u/p/12.m3u8")));
    }

    @Test
    void classifiesGenericLists() {
        assertEquals(IptvCatalog.Type.MOVIE, IptvCatalog.classify(e("Filme X", "Lançamentos", "https://cdn.x/filme.mkv")));
        assertEquals(IptvCatalog.Type.SERIES, IptvCatalog.classify(e("Show S02E05", "Variados", "https://cdn.x/ep.mp4")));
        assertEquals(IptvCatalog.Type.SERIES, IptvCatalog.classify(e("Episódio 3", "Novelas", "https://cdn.x/ep3.mp4")));
        assertEquals(IptvCatalog.Type.LIVE, IptvCatalog.classify(e("Canal Filmes 24h", "Filmes", "https://cdn.x/live/index.m3u8")));
    }

    @Test
    void parsesEpisodeNames() {
        assertEquals(new IptvCatalog.Parsed("Breaking Bad", 1, 2), IptvCatalog.parseEpisode("Breaking Bad S01E02"));
        assertEquals(new IptvCatalog.Parsed("A Casa do Dragão", 2, 10), IptvCatalog.parseEpisode("A Casa do Dragão - S02 E10"));
        assertEquals(new IptvCatalog.Parsed("Chaves", 1, 7), IptvCatalog.parseEpisode("Chaves T01E07"));
        assertEquals(new IptvCatalog.Parsed("Friends", 3, 14), IptvCatalog.parseEpisode("Friends 3x14"));
        assertNull(IptvCatalog.parseEpisode("Supernatural"));
        assertNull(IptvCatalog.parseEpisode("S01E01"));
    }

    @Test
    void groupsEpisodesIntoShows() {
        IptvCatalog.Index idx = IptvCatalog.build(List.of(
            e("Dark S01 E02", "Séries", "http://p.tv/series/u/p/2.mp4"),
            e("Canal", "TV", "http://p.tv/u/p/1.m3u8"),
            e("Dark S01 E01", "Séries", "http://p.tv/series/u/p/1.mp4"),
            e("Dark S02 E01", "Séries", "http://p.tv/series/u/p/3.mp4"),
            e("Filme (2020)", "Filmes", "http://p.tv/movie/u/p/9.mp4")));
        assertEquals(List.of(1), idx.live());
        assertEquals(List.of(4), idx.movies());
        assertEquals(1, idx.series().size());
        IptvCatalog.Show dark = idx.byKey().get("dark");
        assertEquals("Dark", dark.name());
        assertEquals(List.of(2, 0, 3), dark.episodes().stream().map(IptvCatalog.Episode::index).toList());
        assertEquals(2020, IptvCatalog.year("Filme (2020)"));
        assertEquals("Filme", IptvService.cleanTitle("Filme (2020)"));
    }

    @Test
    void readsVersionMarks() {
        assertEquals(new IptvCatalog.Tags("Busca no Deserto", "Legendado", List.of()), IptvCatalog.tags("Busca no Deserto [L]"));
        assertEquals(new IptvCatalog.Tags("Davi Nasce Um Rei", null, List.of("4K", "Dolby Vision", "HDR")), IptvCatalog.tags("Davi Nasce Um Rei 4K [DV][HDR]"));
        assertEquals(new IptvCatalog.Tags("Renfield", null, List.of("4K")), IptvCatalog.tags("Renfield 4K [Hybrid]"));
        assertEquals(new IptvCatalog.Tags("Captain Marvel", "Legendado", List.of()), IptvCatalog.tags("Captain Marvel Legendado"));
        assertEquals(new IptvCatalog.Tags("Kara Para Ask", "Dublado · Espanhol", List.of()), IptvCatalog.tags("Kara Para Ask [DUB] [ESPANHOL]"));
        assertEquals(new IptvCatalog.Tags("Duna", null, List.of()), IptvCatalog.tags("Duna (2021)"));
        assertEquals(new IptvCatalog.Tags("Cam Girls - Garotas da Web", null, List.of()), IptvCatalog.tags("Cam Girls - Garotas da Web"));
        assertEquals(new IptvCatalog.Tags("Filme (Versão Estendida)", null, List.of()), IptvCatalog.tags("Filme (Versão Estendida)"));
    }

    @Test
    void groupsVersionsOfTheSameTitle() {
        IptvCatalog.Index idx = IptvCatalog.build(List.of(
            e("O Tesouro de Sarah", "Filmes", "http://p.tv/movie/u/p/1.mp4"),
            e("O Tesouro de Sarah 4K", "4K", "http://p.tv/movie/u/p/2.mp4"),
            e("O Tesouro de Sarah [L]", "Legendados", "http://p.tv/movie/u/p/3.mp4"),
            e("Outro Filme", "Filmes", "http://p.tv/movie/u/p/4.mp4"),
            e("Yemin S01E01", "Séries", "http://p.tv/series/u/p/5.mp4"),
            e("Yemin [L] S01E01", "Séries", "http://p.tv/series/u/p/6.mp4")));
        assertEquals(List.of(0, 1, 2), idx.movieVersions().get("o-tesouro-de-sarah"));
        assertEquals(List.of("yemin", "yemin-l"), idx.showVersions().get("yemin").stream().map(IptvCatalog.Show::key).toList());
    }
}
