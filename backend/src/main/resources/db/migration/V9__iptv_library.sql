-- Modo IPTV: "Salvos" (list = SAVED) e "Continuar assistindo" (list = RESUME), por lista.
-- item_id é o índice do item na lista (filmes e canais) ou a chave da série; nome e pôster ficam
-- guardados para mostrar o item e reencontrá-lo se a lista mudar.
CREATE TABLE iptv_library (
    id            BIGSERIAL PRIMARY KEY,
    source_id     BIGINT NOT NULL REFERENCES channel_source(id) ON DELETE CASCADE,
    list          VARCHAR(10) NOT NULL,
    type          VARCHAR(10) NOT NULL,
    item_id       VARCHAR(300) NOT NULL,
    name          VARCHAR(500) NOT NULL,
    poster        TEXT,
    grp           VARCHAR(300),
    year          INTEGER,
    episode_id    VARCHAR(50),
    season        INTEGER,
    episode       INTEGER,
    episode_title VARCHAR(500),
    position_sec  DOUBLE PRECISION NOT NULL DEFAULT 0,
    duration_sec  DOUBLE PRECISION NOT NULL DEFAULT 0,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source_id, list, type, item_id)
);
