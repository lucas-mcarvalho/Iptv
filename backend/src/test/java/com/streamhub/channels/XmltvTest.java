package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.zip.GZIPOutputStream;

import org.junit.jupiter.api.Test;

class XmltvTest {
    private static final String XML = """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE tv SYSTEM "xmltv.dtd">
        <tv>
          <channel id="GloboSP.br"><display-name>BR - Globo SP</display-name></channel>
          <channel id="SBTBrasil.br"><display-name>BR - SBT Brasil</display-name></channel>
          <channel id="SporTV.br"><display-name>BR - SporTV</display-name></channel>
          <channel id="Vazio.br"><display-name>BR - Vazio</display-name></channel>
          <programme start="20261231120000 -0300" stop="20261231130000 -0300" channel="GloboSP.br">
            <title lang="pt">Jornal &amp; Cia</title><desc>Notícias.</desc><icon src="https://x/i.jpg"/></programme>
          <programme start="20261231110000 -0300" stop="20261231120000 -0300" channel="GloboSP.br"><title>Antes</title></programme>
          <programme start="20250101110000 +0000" stop="20250101120000 +0000" channel="GloboSP.br"><title>Fora da janela</title></programme>
          <programme start="20261231150000 +0000" stop="20261231160000 +0000" channel="SBTBrasil.br"><title>Show</title></programme>
          <programme start="20261231150000 +0000" stop="20261231160000 +0000" channel="SporTV.br"><title>Jogo</title></programme>
        </tv>""";
    private static final long FROM = Xmltv.time("20261231000000 +0000"), TO = Xmltv.time("20270101000000 +0000");

    private static Xmltv.Guide parse(byte[] data) throws IOException { return Xmltv.parse(new ByteArrayInputStream(data), FROM, TO); }

    @Test
    void leOsProgramasDaJanelaEmOrdem() throws IOException {
        List<Xmltv.Programme> l = parse(XML.getBytes(StandardCharsets.UTF_8)).find("GloboSP.br@SD", "qualquer");
        assertEquals(List.of("Antes", "Jornal & Cia"), l.stream().map(Xmltv.Programme::title).toList());
        assertEquals("Notícias.", l.get(1).desc());
        assertEquals("https://x/i.jpg", l.get(1).image());
        assertEquals(Xmltv.time("20261231150000 +0000"), l.get(1).start());
    }

    @Test
    void aceitaGzip() throws IOException {
        var out = new ByteArrayOutputStream();
        try (var gz = new GZIPOutputStream(out)) { gz.write(XML.getBytes(StandardCharsets.UTF_8)); }
        assertEquals(3, parse(out.toByteArray()).byId().size());
    }

    @Test
    void achaOCanalPeloNome() throws IOException {
        Xmltv.Guide g = parse(XML.getBytes(StandardCharsets.UTF_8));
        assertEquals(2, g.find(null, "GLOBO SP FHD ¹").size());
        assertEquals(2, g.find("", "Globo SP [H265]").size());
        assertEquals("Show", g.find(null, "SBT HD").get(0).title());
        assertEquals("Jogo", g.find("id-desconhecido", "SPORTV 1 FHD H.265").get(0).title());
        assertTrue(g.find(null, "SPORTV 2").isEmpty());
        assertTrue(g.find(null, "Vazio").isEmpty());
    }

    @Test
    void juntaAsVersoesDoCanalEPrefereAMelhor() {
        assertEquals(ChannelName.key("GLOBO SP FHD"), ChannelName.key("Globo SP HD ¹"));
        assertEquals("GLOBO SP", ChannelName.display("GLOBO SP FHD H.265"));
        assertEquals("Canal 38", ChannelName.display("Canal 38 (720p)"));
        var list = List.of(new M3uParser.Entry("A SD", null, "g", "http://a/1"), new M3uParser.Entry("A FHD H.265", null, "g", "http://a/2"),
            new M3uParser.Entry("A FHD", null, "g", "http://a/3"), new M3uParser.Entry("A HD", null, "g", "http://a/4"));
        assertEquals(List.of(2, 3, 0, 1), LiveService.bestFirst(List.of(0, 1, 2, 3), list));
    }

    @Test
    void leOEnderecoDoGuiaNaLista() {
        assertEquals(List.of("https://a/g.xml", "https://b/g.xml.gz"), M3uParser.guideUrls("#EXTM3U x-tvg-url=\"https://a/g.xml,https://b/g.xml.gz\"\n#EXTINF:-1,A\nhttp://x/a.m3u8"));
        assertEquals("GloboSP.br", M3uParser.parse("#EXTM3U\n#EXTINF:-1 tvg-id=\"GloboSP.br\",Globo\nhttp://x/a.m3u8").get(0).tvgId());
    }
}
