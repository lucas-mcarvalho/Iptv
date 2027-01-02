# StreamHub IPTV

Player web para listas **IPTV** (M3U / Xtream `get.php`, link `.m3u8`, arquivo local e portal Stalker/MAG). Separado do StreamHub principal (filmes, séries e animes).

- Adicione uma ou mais listas M3U; os itens são separados em **Filmes**, **Séries** (com temporadas e episódios) e **Canais ao vivo**.
- **Várias listas ao mesmo tempo**: os canais de todas as listas ligadas aparecem juntos, e o mesmo canal (mesmo escrito de outro jeito) vira um só. Ao abrir, o servidor testa as opções e toca a melhor; o player fica nela até o fim e só passa para outra se ela cair de verdade (20 s sem imagem). A lista em uso aparece sobre o vídeo, e dá para escolher à mão em *Lista, qualidade e áudio*. Cada conta é testada uma vez por vez, para respeitar o limite de telas.
- Em *Perfil*, cada lista pode ser editada, desligada (sem perder nada) ou removida. A lista marcada é a dos filmes e séries.
- Tipos de fonte ao adicionar uma lista:
  - **Link**: lista M3U, link de um canal (`.m3u8`) ou de um vídeo (`.mp4`, `.mkv`…).
  - **Arquivo ou texto**: arquivo `.m3u`/`.m3u8` do computador ou conteúdo colado — M3U normal, M3U "achatado" copiado de página/PDF (tudo numa linha, com `pltv-subgroup` como nome da série) ou só links, um por linha.
  - **Portal Stalker/MAG**: o seu portal e o seu MAC; carrega filmes e canais ao vivo.
- **Início** com o que está no ar e fileiras por gênero, **Guia** em grade de horários e **Canais** numerados, com as qualidades do mesmo canal reunidas em um só.
- **Guia de programação**: adicione um endereço XMLTV (`.xml` ou `.xml.gz`) em *Perfil*. Dá para pedir lembrete de um programa.
- **Personalização** em *Perfil*: tema de fundo (Escuro, Preto, Preto AMOLED, Claro ou Automático) e cor de destaque, guardados no navegador.
- **Detalhes** ao abrir um filme ou série: sinopse, gêneros, duração, nota, direção/criação e elenco (via [TMDB](https://www.themoviedb.org), em português).
- **Versões e qualidade**: versões do mesmo título na lista (ex.: `4K [HDR]`, `[L]` legendado, `[DUB]`) aparecem juntas para escolher; a resolução real do arquivo (ex.: Full HD 1080p) é lida do próprio vídeo.
- **Legendas** no player: faixas que vierem no vídeo/HLS e arquivos `.srt`/`.vtt` carregados do aparelho.
- **Salvos**: guarde filmes, séries e canais (coração nos cards e no player) e veja tudo na página *Favoritos*, separado por tipo.
- **Continuar assistindo**: filmes e episódios retomam de onde você parou; ao terminar um episódio, a série passa para o próximo.
- Salvos e progresso ficam no servidor e valem em qualquer aparelho. Canais salvos valem em todas as listas; filmes e séries, por lista.
- Busca e filtro por grupo em cada seção.
- Player próprio (HLS e vídeo direto) com troca de canal e tela cheia.
- **Qualidade e áudio** no player: resolução, idioma, canais e formato do som, com troca quando a transmissão oferece mais de uma opção (em MP4/MKV o navegador só permite ver).
- Perfil: tamanho mínimo (KB) e máximo (MB) aceitos ao baixar uma lista e a chave do TMDB.

> Use apenas listas que você tem direito de assistir.

## Telas

> As capturas são do visual anterior e usam um catálogo de demonstração (títulos, pôsteres, sinopses e elenco fictícios).

| Detalhes do filme | Detalhes da série |
| --- | --- |
| ![Detalhes do filme](docs/screenshots/detalhes-filme.png) | ![Detalhes da série](docs/screenshots/detalhes-serie.png) |
| **Elenco e episódios** | **Player com legenda** |
| ![Elenco e episódios](docs/screenshots/serie-episodios.png) | ![Player com legenda](docs/screenshots/player-legendas.png) |

| Início | Continuar assistindo e salvos |
| --- | --- |
| ![Início](docs/screenshots/inicio.png) | ![Continuar assistindo e salvos](docs/screenshots/inicio-continuar.png) |
| **Salvos** | **Filmes** |
| ![Salvos](docs/screenshots/salvos.png) | ![Filmes](docs/screenshots/filmes.png) |
| **Canais ao vivo** | **Player** |
| ![Canais ao vivo](docs/screenshots/ao-vivo.png) | ![Player](docs/screenshots/player.png) |
| **Configurações** | |
| ![Configurações](docs/screenshots/configuracoes.png) | |
| **Adicionar lista** | **Login** |
| ![Adicionar lista](docs/screenshots/adicionar-lista.png) | ![Login](docs/screenshots/login.png) |

<p align="center">
  <img src="docs/screenshots/celular-inicio.png" alt="Início no celular" width="260">
  &nbsp;
  <img src="docs/screenshots/celular-filmes.png" alt="Filmes no celular" width="260">
  &nbsp;
  <img src="docs/screenshots/celular-detalhes.png" alt="Detalhes no celular" width="260">
</p>

## Início rápido

```bash
cp .env.example .env        # troque APP_ADMIN_PASSWORD e APP_SECRET
docker compose up -d --build
```

Opcional: para sinopse, direção e elenco, crie uma chave gratuita em [themoviedb.org](https://www.themoviedb.org/settings/api) e coloque em `TMDB_API_KEY` no `.env` ou em **Perfil** dentro do app.

Acesse **http://localhost:5174** e entre com `APP_ADMIN_USER` / `APP_ADMIN_PASSWORD` (padrão `admin` / `admin`).

As portas (`FRONTEND_PORT=5174`, `BACKEND_PORT=8082`) não conflitam com o StreamHub principal (5173/8080), então os dois podem rodar ao mesmo tempo. O banco é próprio (`streamhub_iptv`).

## Estrutura

- `backend/` — Spring Boot (Java 21): listas (`/api/channels/sources?section=IPTV`), catálogo IPTV (`/api/iptv/{lista}/home|items|series`), detalhes e versões (`/api/iptv/{lista}/details`), salvos e continuar assistindo (`/api/iptv/{lista}/saved|resume`), chave do TMDB (`/api/metadata/tmdb`), limites de tamanho (`/api/channels/settings`) e proxy de reprodução (`/api/channels/play/...`).
- `frontend/` — React, TypeScript, Vite e Tailwind.

## Desenvolvimento

```bash
cd backend && ./mvnw spring-boot:run          # precisa de um PostgreSQL em localhost:5432
cd frontend && npm install && API_URL=http://localhost:8080 npm run dev
```
