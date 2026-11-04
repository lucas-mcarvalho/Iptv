# StreamHub IPTV

Player web para listas **IPTV** (M3U / Xtream `get.php`). Separado do StreamHub principal (filmes, séries e animes).

- Adicione uma ou mais listas M3U; os itens são separados em **Filmes**, **Séries** (com temporadas e episódios) e **Canais ao vivo**.
- Tela inicial com destaques e fileiras por grupo.
- **Salvos**: guarde filmes, séries e canais (coração nos cards e no player) e veja tudo na página *Salvos*, separado por tipo.
- **Continuar assistindo**: filmes e episódios retomam de onde você parou; ao terminar um episódio, a série passa para o próximo.
- Salvos e progresso ficam no servidor, por lista, e valem em qualquer aparelho.
- Busca e filtro por grupo em cada seção.
- Player próprio (HLS e vídeo direto) com troca de canal e tela cheia.
- Configurações (ícone de engrenagem): tamanho mínimo (KB) e máximo (MB) aceitos ao baixar uma lista.

> Use apenas listas que você tem direito de assistir.

## Telas

> As capturas usam um catálogo de demonstração (títulos e pôsteres fictícios).

| Início | Continuar assistindo e salvos |
| --- | --- |
| ![Início](docs/screenshots/inicio.png) | ![Continuar assistindo e salvos](docs/screenshots/inicio-continuar.png) |
| **Salvos** | **Série: episódios e "continuar"** |
| ![Salvos](docs/screenshots/salvos.png) | ![Episódios da série](docs/screenshots/serie-episodios.png) |
| **Filmes** | **Canais ao vivo** |
| ![Filmes](docs/screenshots/filmes.png) | ![Canais ao vivo](docs/screenshots/ao-vivo.png) |
| **Player** | **Configurações** |
| ![Player](docs/screenshots/player.png) | ![Configurações](docs/screenshots/configuracoes.png) |
| **Adicionar lista** | **Login** |
| ![Adicionar lista](docs/screenshots/adicionar-lista.png) | ![Login](docs/screenshots/login.png) |

<p align="center">
  <img src="docs/screenshots/celular-inicio.png" alt="Início no celular" width="260">
  &nbsp;
  <img src="docs/screenshots/celular-filmes.png" alt="Filmes no celular" width="260">
</p>

## Início rápido

```bash
cp .env.example .env        # troque APP_ADMIN_PASSWORD e APP_SECRET
docker compose up -d --build
```

Acesse **http://localhost:5174** e entre com `APP_ADMIN_USER` / `APP_ADMIN_PASSWORD` (padrão `admin` / `admin`).

As portas (`FRONTEND_PORT=5174`, `BACKEND_PORT=8082`) não conflitam com o StreamHub principal (5173/8080), então os dois podem rodar ao mesmo tempo. O banco é próprio (`streamhub_iptv`).

## Estrutura

- `backend/` — Spring Boot (Java 21): listas (`/api/channels/sources?section=IPTV`), catálogo IPTV (`/api/iptv/{lista}/home|items|series`), salvos e continuar assistindo (`/api/iptv/{lista}/saved|resume`), limites de tamanho (`/api/channels/settings`) e proxy de reprodução (`/api/channels/play/...`).
- `frontend/` — React, TypeScript, Vite e Tailwind.

## Desenvolvimento

```bash
cd backend && ./mvnw spring-boot:run          # precisa de um PostgreSQL em localhost:5432
cd frontend && npm install && API_URL=http://localhost:8080 npm run dev
```
