# The Hobbit · Coleção interativa de cartas 3D

Visualizador em tempo real (interface em português) das 11 cartas da coleção
The Hobbit em português (Bilbo, Gandalf, Thorin, Balin, Dwalin, Fili, Kili,
Bard, Smaug, Erebor e Hobbiton), com o verso "The Hobbit" comum a todas.
Modelado no Blender (via MCP), exportado em GLB e renderizado com Three.js.

## Rodar

```bash
cd web
npm install          # nesta máquina: npm install --cache /tmp/npm-cache (cache global quebrado)
npm run dev          # http://127.0.0.1:4410
```

| Comando | O que faz |
|---|---|
| `npm run dev` | Servidor de desenvolvimento em `127.0.0.1:4410` |
| `npm test` | Testes unitários (molas, layouts, ordem): 33 testes |
| `npm run typecheck` | TypeScript estrito |
| `npm run build` | Typecheck + build de produção em `web/dist` (com CSP) |
| `npm run preview` | Serve o build em `127.0.0.1:4411` |

`?debug` na URL mostra FPS, draw calls e expõe `__hobbitDebug.fidelity()` e
`__hobbitDebug.fps()` no console.

## Abertura

Antes da coleção, "The Hobbit" aparece sobre a mesma ilustração do fundo, que se aproxima e entra em foco, com a linha de progresso real do carregamento. A abertura fica no mínimo 2,3 s na tela, mesmo com cache, e se dissolve no fundo da coleção sem corte. Em seguida as cartas caem de fora da tela, uma a uma, da última para a primeira, e a interface aparece depois delas. Com "reduzir movimento" ligado no sistema, a abertura é um esmaecimento simples e as cartas já aparecem no lugar.
Para ajustar: tempos em `INTRO_*` (`web/src/ui/hud.ts`), queda em `ENTRANCE` (`web/src/app.ts`), visual em `.loader*` (`web/src/styles.css`).

## Controles

| Ação | Mouse / teclado | Toque |
|---|---|---|
| Selecionar | Clique | Toque |
| Inspecionar (Focus) | Clique de novo na carta selecionada · `Enter` · `4` | Toque de novo |
| Virar | Duplo clique · `F` | Duplo toque |
| Mover / reordenar | Arrastar | Arrastar |
| Girar 360° | `Shift`+arrastar ou botão direito · `Shift`+setas | No Focus: arrastar e torcer com dois dedos |
| Topo para o fundo da pilha | Arrastar a carta do topo para fora · `B` | Deslizar para fora |
| Trazer para a frente | Clique numa carta de trás (Stack) · `T` | Toque |
| Zoom | Roda (ancorado no cursor) · `+` `−` | Pinça |
| Modos | `1` Stack · `2` Fan · `3` Gallery · `4` Focus | Controle no topo |
| Trocar carta | `←` `→` | Setas no Focus |
| Sair do Focus | `Esc` · clique no fundo | Toque no fundo |
| Restaurar | `R` | Botão |

## Arquivo no Figma (fontes e fundo editáveis)

https://www.figma.com/design/pKEtjUhExrcR0szNUNG0Jm

- Página **Interface**: as 4 telas em 1440×900 e 390×844, montadas com instâncias.
  As cartas são renders bloqueados (`figma/renders/`, gerados do próprio app em 2x).
- Página **System**: componentes Background, Vignette, Brand, Mode switcher,
  Toolbar, Focus nav e Card info.
- Guia "Como editar" ao lado das telas.

Cada variável do Figma tem o token do CSS no campo Code syntax (WEB):

| Figma | CSS (`web/src/styles.css`) |
|---|---|
| Typography › `font/display` | `--font-display` |
| Typography › `font/ui` | `--font-ui` |
| Marca e nome da carta: Ringbearer (no Figma, ajuste direto nas camadas) | `--font-title`, `--title-fill` (degradê #c8a25a → #e6cd94) |
| Marca: 26 / 20 px | `--type-brand` |
| Nome da carta: 42 px | `--type-name` (`clamp(32px, 10.8vw, 42px)` no celular) |
| Typography › `size/stat` | `--type-stat` (34 / 28) |
| Typography › `size/label` | `--text-label` (14) |
| Typography › `size/loader` | `--type-loader` |
| Background › `bg/glow`, `bg/base`, `bg/deep` | `--bg-glow`, `--bg`, `--bg-deep` |
| Background › `bg/grain-opacity`, `bg/vignette-opacity` (%) | `--grain-opacity`, `--vignette-opacity` (0–1) |
| Ilustração no componente Background + 20% de preto | `.backdrop` + `--bg-image-dim`; fonte em `figma/assets/background-source.png`, servida como WebP (295 KB) |
| Interface › `text/*`, `accent/*`, `gem/*`, `line/*`, `surface/*` | tokens semânticos de mesmo nome |
| Estilos de texto (peso, tracking, caixa-alta) | regras da classe na descrição do estilo |

Volta para o código: ler variáveis e estilos pelo MCP do Figma, atualizar os
tokens; fonte nova entra como pacote `@fontsource/<família>` (auto-hospedada,
mantém a CSP). Renders novos: `POST /__capture?name=<slug>` no dev server
(só PNG, só em desenvolvimento) grava em `figma/renders/`.

### Fonte Ringbearer (licença)

© Pete Klassen 2002, "All Rights Reserved"; distribuição só gratuita e com o
pacote original completo. Por isso o TTF vai sem modificação em
`web/public/fonts/ringbearer/`, junto com todos os arquivos do pacote. Para
publicar o site comercialmente, peça autorização ao autor (contato no
`readme.html`). A fonte imita o logotipo dos filmes de O Senhor dos Anéis.

### Coleção atual

Artes em `refs/colecao-pt/` (originais intocados); a coleção v1 em inglês
segue em `refs/*.png` e `texturas/v1/`. Para trocar ou adicionar uma carta:
arte em `refs/colecao-pt/`, entrada em `SOURCES` (`tools/prepare_textures.py`),
em `CARDS` (`tools/build_cards.py`) e em `web/src/data/cards.ts`; rodar os
três scripts. Os layouts se adaptam ao número de cartas.

Erros que estão **na arte** (não corrigidos, pois a arte não é alterada):
"RARE" em inglês em Balin, Dwalin, Fili e Kili; os quatro com o número
019/120; mesma citação em Fili, Kili e Balin; "Guias" (Gandalf), "Shire"
(Hobbiton) e "avventura" (Bilbo). A ficha da interface transcreve o impresso.

Os renders das cartas no Figma ainda mostram a coleção v1.

## Álbum (seção "Álbum")

Livro "The Hobbit — Quest of Erebor" modelado no Blender (cena `HobbitAlbum`,
`tools/build_album.py`), exportado em `album.glb` (2,6 MB, baixado só ao abrir a
seção; o código também vem sob demanda, 6,7 kB gzip).

- 242 × 330 × 64 mm: capas acolchoadas de 12 mm, miolo de 40 mm, lombada em arco.
  A capa, metade do miolo e metade da lombada giram juntas na dobradiça (x = 0,
  y = 32 mm) para abrir; as duas páginas ficam à mesma altura.
- Duas folhas viram com dobra de papel (`web/src/album/curl.ts`, testado): a
  borda externa atrasa e o comprimento da folha é preservado.
- Páginas compostas por `tools/build_album_pages.py` a partir de
  `web/src/data/album.json` (fonte única): cartas = as mesmas texturas do modelo;
  cabeçalhos, ícones e medalhão = recortes da capa e da lombada. O script grava
  `album-pages.generated.json` com o retângulo de cada carta, que o app usa no clique.
- Clique numa carta: a carta 3D real sai do bolso e vem até a câmera (girar,
  duplo clique vira); o bolso fica vazio até ela voltar. "Ver na coleção" abre a
  mesma carta no Foco da Coleção.

Controles: clique no livro ou "Abrir álbum"; arrastar a página (ou ← →) vira;
Esc fecha a carta e depois o livro; Enter/Espaço abre e fecha.

Para mudar o álbum: editar `album.json` → `python3 tools/build_album_pages.py` →
`tools/build_album.py` e `tools/export_glb.py` (com `SCENE_NAME="HobbitAlbum"`,
`COLLECTION="Album"`, `GLB_NAME="album.glb"`) no Blender.

## Estrutura

```
hobbit-cards/
  refs/          artes originais recebidas (intocadas)
  texturas/      texturas recortadas, 1030×1440, mesmo aspecto 63:88 (+ manifest.json)
  blend/         hobbit_cards_v001_F3.blend (trabalho) · hobbit_cards_v002_F7.blend (checkpoint de entrega)
  exports/       hobbit-cards.glb (fonte de verdade do modelo)
  provas/        capturas do Blender e das texturas usadas na verificação
  tools/         pipeline reproduzível
    prepare_textures.py   refs → texturas (só remove o branco externo)
    build_cards.py        cria as cartas no Blender (idempotente, via MCP ou background)
    export_glb.py         exporta o GLB e copia para web/public/models
  web/           aplicação (Vite + TypeScript + Three.js)
    src/core/        lógica pura e testada: molas, layouts dos modos, ordem
    src/scene/       palco (luz, reflexo, sombra), carregador do GLB, entidade carta
    src/interaction/ reconhecedor de gestos (Pointer Events)
    src/ui/          HUD em DOM
    src/app.ts       orquestração: estado, gestos → intenções, alvos por quadro
```

## Pipeline do modelo

1. `python3 tools/prepare_textures.py`: detecta a moldura escura de cada arte,
   preenche o branco dos cantos arredondados com a cor sólida da moldura e
   normaliza para 1030×1440. Nenhum pixel da ilustração é redesenhado; o
   ajuste de aspecto é ≤ 1,9% (verso: 1,8% na horizontal).
2. No Blender (MCP), rodar `tools/build_cards.py` e depois `tools/export_glb.py`
   com `init_globals={"PROJECT": "<caminho>/hobbit-cards"}`.

Geometria: 65,5 × 88 × 0,6 mm (aspecto das artes da coleção; nenhuma deformada mais que 1,9%), raio de canto 3,5 mm, chanfro de 0,15 mm,
**uma malha** (176 vértices, 348 triângulos) compartilhada pelas 11 cartas.
Materiais ligados ao objeto: frente própria, verso e borda compartilhados.
O GLB (4,3 MB) usa accessors compartilhados e texturas WebP 1072×1440 qualidade 85 (`EXT_texture_webp`).
Na web, frente, verso e borda viram grupos de uma única `BufferGeometry`.

## Decisões técnicas

- **Three.js puro, sem React/R3F.** A HUD tem ~10 controles; um reconciliador
  não teria trabalho a fazer, e o laço de render sob demanda fica explícito.
- **Molas analíticas, sem GSAP.** Toda pose é uma mola com solução exata do
  oscilador amortecido: interrompível, preserva a velocidade (inércia) e é
  idêntica a 60, 120 ou 144 Hz (testado).
- **Render sob demanda.** O laço para quando tudo assenta: parado, a GPU fica
  em 0 fps. Em movimento, roda na taxa do monitor.
- **Fidelidade de cor medida.** Tone mapping Khronos PBR Neutral e luz
  calibrada comparando pixels renderizados com a textura original numa grade
  de 300 pontos (mediana render/textura por canal): Bilbo 0,98/0,97/0,99,
  Smaug 1,01/0,99/0,98, Hobbiton 0,98/0,97/0,97, Gandalf 0,91/0,95/0,97
  (arte quase toda cinza-azulada, o vermelho baixo amplia o erro relativo).
- **Enquadramento ciente da HUD.** A câmera calcula a distância para o
  conteúdo caber fora da HUD; quando ele cabe na coluna livre entre os blocos
  dos cantos, desce até a margem, de forma contínua.
- **Segurança.** Nada externo é carregado (fontes auto-hospedadas); o build
  injeta CSP restrita (`default-src 'self'`, sem inline script); `npm audit`
  sem vulnerabilidades.

## Verificado

- Blender: raio-X da skill sem erros; dimensões e origem conferidas.
- Destino (Three.js): 63 × 88 × 0,6 mm após importar, origem no centro, uma
  geometria compartilhada, 4 geometrias e 11 texturas na GPU.
- Chrome desktop (1440 e 1920 px) e viewport de 390 px: os quatro modos,
  arrastar para o fundo, trazer para a frente, flip, giro com inércia,
  reordenação na galeria, zoom, pinça, torção e duplo toque (eventos de toque
  sintéticos).
- Build de produção sem erros de console nem violações de CSP; 75 fps
  (teto do monitor de teste) sob render contínuo.

Não verificado: aparelho celular físico e Safari/Firefox (a API usada é
WebGL 2 + Pointer Events, suportados por todos).
