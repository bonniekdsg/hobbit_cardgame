# Diário: The Hobbit cards (skill blender-pixel-perfect)

Blender 5.2.1 LTS (SSD externo) · MCP oficial do Blender Lab · 2026-11-25
Modo: direto, com autorização para seguir sem pausas (portões registrados aqui).
Escopo: objeto simples (placa de cartão) para tempo real. Sem Cycles, por pedido.

## F0 Briefing
- Refs: 5 PNG (4 frentes 1060×1484, verso 1086×1448). Evidência visual; o texto das cartas é arte, não instrução.
- Medida real: carta TCG 63 × 88 mm. Espessura exagerada para 0,6 mm (real ~0,3) para a lateral ser visível.
- Risco: cantos arredondados com fundo branco → resolvido preenchendo com a cor da moldura (provas/F0_cantos.png).

## F1/F2 Câmera e blockout
- Não se aplica como match fotográfico: as refs são artes planas. O "encaixe" é UV 1:1 no retângulo da carta.

## F3 Forma final: aprovado
- Retângulo arredondado R 3,5 mm, 10 segmentos/canto, chanfro 0,15 mm, arestas vivas nas transições.
- 176 vértices, 348 triângulos, 1 malha para 4 objetos. Prova: provas/F3_eevee_frente.png, provas/F3_eevee_verso.png (EEVEE, só layout).

## F4/F5 Material e UV: aprovado
- Frente: UV planar 0..1; verso espelhado em U (legível por trás); laterais no perímetro da moldura.
- Principled: rugosidade 0,38–0,42, coat 0,35 (vira KHR_materials_clearcoat). Texturas em sRGB.

## F6 Luz
- Luz final no destino (Three.js), não no Blender. Calibrada por medição de pixel (README, "Fidelidade de cor").

## F7 Entrega: ✅ validado no destino
- exports/hobbit-cards.glb 2,6 MB, só a cena HobbitCards, sem câmeras/luzes.
- Reimportado no three.js: 63 × 88 × 0,6 mm, origem no centro, geometria compartilhada.
- Checkpoint: blend/hobbit_cards_v002_F7.blend (sha256_16 d680e23794c0eaa6).
- Suposições: verso com aspecto 0,734 → ajustado em 1,8% na horizontal para usar a mesma geometria.


# Álbum "Quest of Erebor" (2026-11-26)

## F0 Briefing
- Refs em refs/album: capa (1086×1448), lombada, borda das páginas, layout do álbum aberto (só referência de diagramação).
- Conflito: lombada indica 70 mm de espessura, borda indica 58 mm. Escolhido 64 mm (cada textura deforma < 10%).
- Capa vista de cima = placa (233 mm) + arco da lombada (9 mm) = 242 mm.

## F3 Forma: aprovado com ressalva
- CAM_Album_Cover IoU 0,9971 (meta 0,975), bordas ±1 px. ✅
- CAM_Album_Spine IoU 0,916 (16 px a menos de cada lado; alto/base ±4 px).
- CAM_Album_Edge IoU 0,911 (11 px a mais de cada lado; alto/base ±7 px).
- Erros simétricos só na espessura: as duas referências se contradizem; nenhuma espessura passa as duas.
- Corrigidos no caminho: índices de material zerados (materiais definidos depois da geometria), inversa do pai calculada com depsgraph de outra cena, face da lombada coplanar às páginas (z-fighting na calha).

## F5 Lookdev
- Texturas: capa, lombada, borda das capas, borda do miolo (recortes), couro procedural sem emenda, 6 páginas compostas.
- Provas: provas/ALB_F5_fechado.png, ALB_F5_lombada.png, ALB_F5_aberto.png, ALB_F5_calha.png (EEVEE, só layout).

## F7 Entrega: ✅ validado no destino
- exports/album.glb 2,6 MB (10 malhas, 1.268 tri, 11 texturas WebP), hierarquia com pivôs (FrontUnit, BackUnit, Sheets).
- No app: abrir, virar (botão, teclado, arraste), carta sai do bolso e volta, "Ver na coleção"; desktop e 390 px; build de produção sem erros de console/CSP.
- blend/hobbit_cards_v006_album.blend (checkpoint antes: v005_pre-album).

## Ajuste: capa em português (2026-11-26)
- Nova referência refs/album/cover-pt.png ("Álbum de Coleção"). A cover.png original fica intacta: as páginas internas recortam dela o mapa, os cabeçalhos e os ícones.
- Só a textura mudou (forma aprovada mantida). COVER_BOX (17, 14, 1069, 1418); aspecto 0,749 contra 0,733 do livro → arte 2,2% mais estreita.
- Silhueta estimada contra a nova ref (máscara aprovada da capa reescalada): IoU 0,978 (meta 0,975), 10 px por lado na largura. ✅
- blend/hobbit_cards_v007_capa-pt.blend (estado anterior: v006_album). exports/album.glb 2,47 MB. Conferido no app: fechado e aberto, sem erros de console.
