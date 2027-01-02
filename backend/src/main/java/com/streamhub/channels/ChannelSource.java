package com.streamhub.channels;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

@Entity
@Table(name = "channel_source")
@Getter
@Setter
public class ChannelSource {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    private String name;
    @Column(columnDefinition = "text")
    private String url;
    private boolean builtin;
    /** De onde vem a lista (ex.: "iptv-org · Brasil"). */
    private String origin;
    private int position = 100;
    /** Desligada: continua cadastrada, mas os canais dela não aparecem nem são usados. */
    private boolean enabled = true;
    /** "TV" (página TV ao vivo) ou "IPTV" (modo IPTV: filmes, séries e canais). */
    private String section = "TV";
    /** "M3U" (link: lista, .m3u8 de um canal ou vídeo direto), "TEXT" (lista colada) ou "STALKER" (portal + MAC). */
    private String kind = "M3U";
    /** MAC do decodificador (só portais Stalker/MAG), ex.: 00:1A:79:XX:XX:XX. */
    private String mac;
    /** Conteúdo da lista colada (kind = TEXT). */
    @Column(columnDefinition = "text")
    private String content;
}
