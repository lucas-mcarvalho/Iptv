-- Tipos de fonte: link (M3U, .m3u8 direto ou vídeo), conteúdo colado (TEXT) e portal Stalker/MAG (portal + MAC).
ALTER TABLE channel_source ADD COLUMN kind VARCHAR(10) NOT NULL DEFAULT 'M3U';
ALTER TABLE channel_source ADD COLUMN mac VARCHAR(17);
ALTER TABLE channel_source ADD COLUMN content TEXT;
ALTER TABLE channel_source ALTER COLUMN url DROP NOT NULL;
