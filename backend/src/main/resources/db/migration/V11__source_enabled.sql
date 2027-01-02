-- Listas podem ser desligadas sem perder o cadastro nem os salvos.
ALTER TABLE channel_source ADD COLUMN enabled BOOLEAN NOT NULL DEFAULT TRUE;
