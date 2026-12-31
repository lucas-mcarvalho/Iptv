package com.streamhub.channels;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.util.List;

import org.junit.jupiter.api.Test;

class ChannelServiceTest {
    private static M3uParser.Entry entry(String url) { return new M3uParser.Entry("Canal", null, "Canais", url); }

    private static String key(String url) { return Integer.toHexString(url.hashCode()); }

    @Test
    void segueOItemQuandoAListaMudaDePosicao() {
        var list = List.of(entry("http://a/novo.m3u8"), entry("http://a/1.m3u8"), entry("http://a/2.m3u8"));
        assertEquals(1, ChannelService.locate(list, 1, key("http://a/1.m3u8")));
        assertEquals(2, ChannelService.locate(list, 1, key("http://a/2.m3u8")), "a posição 1 agora é de outro canal");
        assertEquals(-1, ChannelService.locate(list, 1, key("http://a/saiu.m3u8")));
        assertEquals(1, ChannelService.locate(list, 1, null), "endereços antigos, sem a conferência, valem pela posição");
        assertEquals(-1, ChannelService.locate(list, 9, null));
    }
}
