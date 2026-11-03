# StreamHub IPTV

Player web para listas **IPTV** (M3U / Xtream `get.php`). Separado do StreamHub principal (filmes, séries e animes).

- Adicione uma ou mais listas M3U; os itens são separados em **Filmes**, **Séries** (com temporadas e episódios) e **Canais ao vivo**.
- Tela inicial com destaques, fileiras por grupo e "Minha lista" (favoritos salvos no navegador).
- Busca e filtro por grupo em cada seção.
- Player próprio (HLS e vídeo direto) com troca de canal e tela cheia.

> Use apenas listas que você tem direito de assistir.

## Início rápido

```bash
cp .env.example .env        # troque APP_ADMIN_PASSWORD e APP_SECRET
docker compose up -d --build
```

Acesse **http://localhost:5174** e entre com `APP_ADMIN_USER` / `APP_ADMIN_PASSWORD` (padrão `admin` / `admin`).

As portas (`FRONTEND_PORT=5174`, `BACKEND_PORT=8082`) não conflitam com o StreamHub principal (5173/8080), então os dois podem rodar ao mesmo tempo. O banco é próprio (`streamhub_iptv`).

## Estrutura

- `backend/` — Spring Boot (Java 21): listas (`/api/channels/sources?section=IPTV`), catálogo IPTV (`/api/iptv/{lista}/home|items|series`) e proxy de reprodução (`/api/channels/play/...`).
- `frontend/` — React, TypeScript, Vite e Tailwind.

## Desenvolvimento

```bash
cd backend && ./mvnw spring-boot:run          # precisa de um PostgreSQL em localhost:5432
cd frontend && npm install && API_URL=http://localhost:8080 npm run dev
```
