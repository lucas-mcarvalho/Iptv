package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;

import java.util.Arrays;
import java.util.List;

import org.junit.jupiter.api.Test;

import com.streamhub.channels.ChannelIdentity.Named;

/** Os mesmos casos dos apps: a web e os apps precisam juntar os canais do mesmo jeito. */
class ChannelIdentityTest {
    private static void same(String... names) {
        assertEquals(1, Arrays.stream(names).map(ChannelIdentity::of).distinct().count(), () -> Arrays.stream(names).map(n -> n + "=" + ChannelIdentity.of(n)).toList().toString());
    }

    private static void different(String... names) {
        assertEquals(names.length, Arrays.stream(names).map(ChannelIdentity::of).distinct().count(), () -> Arrays.stream(names).map(n -> n + "=" + ChannelIdentity.of(n)).toList().toString());
    }

    private static int groups(Named... l) { return ChannelIdentity.group(List.of(l)).size(); }

    private static Named e(String name, long source, String tvg) { return new Named(name, tvg, source); }

    @Test
    void qualidadeAcentoEPrefixoNaoMudamOCanal() {
        same("ESPN", "BR: ESPN", "BR | ESPN FHD", "[BR] ESPN HD", "|BR| ESPN ᴴᴰ", "ESPN FHD [H265]", "espn 4k ²", "ESPN (Geo-blocked)", "ESPN ⁶⁰ᶠᵖˢ", "PT-BR - ESPN UHD", "ESPN 1080p 60fps", "ESPN Ultra HD");
        same("Canção Nova", "CANCAO NOVA HD");
        same("SporTV", "SPORTV 1 FHD");
        same("Discovery H&H", "Discovery Home & Health HD");
        same("Nat Geo", "NATIONAL GEOGRAPHIC FHD");
        same("Warner", "Warner Channel HD", "WARNER TV");
    }

    @Test
    void canaisDiferentesContinuamSeparados() {
        different("ESPN", "ESPN 2", "ESPN 3", "ESPN Extra");
        different("SporTV", "SporTV 2", "SporTV 3");
        different("Telecine Action", "Telecine Cult", "Telecine Fun", "Telecine Pipoca", "Telecine");
        different("Canal Brasil", "TV Brasil", "CNN Brasil");
        different("HBO", "HBO 2", "HBO+", "HBO Family");
        different("Band", "BandNews", "Band Sports");
        different("PT: Canal 11", "Canal 11");
        different("HBO [LEG]", "HBO");
        assertNotEquals(ChannelIdentity.of("ESPN (2)"), ChannelIdentity.of("ESPN 2"));
    }

    @Test
    void afiliadasRegionais() {
        different("Globo", "Globo SP", "Globo RJ", "Globo Minas", "Globo (RS)", "EPTV Campinas");
        same("Globo SP", "GLOBO SAO PAULO HD", "TV Globo SP", "Globo (SP)", "BR: Globo SP - São Paulo");
        same("Globo RJ", "Rede Globo Rio de Janeiro", "Globo Rio FHD");
        same("Record MG", "RecordTV Minas");
        different("Record News", "Record", "Record SP");
    }

    @Test
    void codigoDoGuiaJuntaNomesParecidos() {
        assertEquals(1, groups(e("Fashion", 1, "FashionTV.br"), e("Fashion TV Brasil", 2, "fashiontv.br@HD")));
        assertEquals(1, groups(e("Amazon Sat", 1, "AmazonSat.br"), e("Amazom Sat", 2, "AmazonSat.br")));
    }

    @Test
    void codigoDoGuiaErradoNaoMisturaCanais() {
        assertEquals(2, groups(e("ESPN", 1, "ESPN.br"), e("ESPN 2", 2, "ESPN.br")));
        assertEquals(2, groups(e("Globo SP", 1, "Globo.br"), e("Globo RJ", 2, "Globo.br")));
        assertEquals(2, groups(e("Globo", 1, "Globo.br"), e("Globo RJ", 2, "Globo.br")));
        assertEquals(2, groups(e("Band", 1, "Band.br"), e("BandNews", 2, "Band.br")));
        assertEquals(3, groups(e("Cine Um", 1, "cine.br"), e("Cine Dois", 1, "cine.br"), e("Cine U", 2, "cine.br")));
        assertEquals(2, groups(e("Canal Fashion", 1, "123"), e("Fashion", 2, "123")));
    }

    @Test
    void brSemSeparadorSoEPrefixoQuandoExisteOCanalSemEle() {
        assertEquals(1, groups(e("TLC", 1, null), e("BR TLC HD", 2, null)));
        assertEquals(2, groups(e("BR Paranormal", 1, null), e("TLC", 2, null)));
    }

    @Test
    void ordemEADaPrimeiraLista() {
        var g = ChannelIdentity.group(List.of(e("ESPN HD", 1, null), e("TNT", 1, null), e("BR: ESPN FHD", 2, null), e("BR: AXN", 2, null)));
        assertEquals(List.of(List.of(0, 2), List.of(1), List.of(3)), g.stream().map(ChannelIdentity.Group::items).toList());
    }
}
