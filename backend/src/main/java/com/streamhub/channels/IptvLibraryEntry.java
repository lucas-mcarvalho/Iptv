package com.streamhub.channels;

import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/** Item salvo ou em andamento ("continuar assistindo") de uma lista IPTV. */
@Entity
@Table(name = "iptv_library")
@Getter
@Setter
public class IptvLibraryEntry {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;
    @Column(name = "source_id")
    private long sourceId;
    /** "SAVED" ou "RESUME". */
    private String list;
    /** "MOVIE", "SERIES" ou "LIVE". */
    private String type;
    @Column(name = "item_id")
    private String itemId;
    private String name;
    @Column(columnDefinition = "text")
    private String poster;
    @Column(name = "grp")
    private String group;
    private Integer year;
    /** Episódio em andamento (só séries em "continuar"). */
    @Column(name = "episode_id")
    private String episodeId;
    private Integer season;
    private Integer episode;
    @Column(name = "episode_title")
    private String episodeTitle;
    @Column(name = "position_sec")
    private double position;
    @Column(name = "duration_sec")
    private double duration;
    @Column(name = "updated_at")
    private Instant updatedAt;
}
