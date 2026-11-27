"""Prepara as texturas das cartas a partir das artes originais em refs/.

O que faz (e só isso):
  1. Detecta o retângulo da carta (bordas retas) separando-a do fundo branco.
  2. Preenche o branco externo dos cantos arredondados com a cor da borda mais
     próxima, para que nenhum pixel branco apareça se o raio do canto do modelo
     for menor que o da arte.
  3. Recorta e normaliza todas para o mesmo tamanho canônico (aspecto 63x88 mm),
     para que uma única geometria sirva a todas as cartas.

Nenhum pixel da ilustração, tipografia ou moldura é redesenhado.

Uso:  python3 tools/prepare_textures.py
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
REFS = ROOT / "refs"
OUT = ROOT / "texturas"

# Coleção atual: artes em português (refs/colecao-pt). O verso continua o
# original (refs/back.png). A coleção v1 em inglês está em texturas/v1.
SOURCES = {
    "bilbo": "colecao-pt/bilbo.png",
    "gandalf": "colecao-pt/gandalf.png",
    "thorin": "colecao-pt/thorin.png",
    "balin": "colecao-pt/balin.png",
    "dwalin": "colecao-pt/dwalin.png",
    "fili": "colecao-pt/fili.png",
    "kili": "colecao-pt/kili.png",
    "bard": "colecao-pt/bard.png",
    "smaug": "colecao-pt/smaug.png",
    "erebor": "colecao-pt/erebor.png",
    "hobbiton": "colecao-pt/hobbiton.png",
    "back": "back.png",
}
# Aspecto 65,5 x 88 mm (0,744): a mediana das artes da coleção pt, para que
# nenhuma arte seja deformada mais que ~2%. 1440 px de altura: nítido no
# foco sem estourar memória de GPU com 12 texturas.
CANON_W, CANON_H = 1072, 1440
CARD_THRESHOLD = 110  # canal máximo < 110 => pixel da moldura escura externa


def process(name: str, source: str) -> dict:
    img = Image.open(REFS / source).convert("RGB")
    a = np.asarray(img).copy()
    # A moldura externa é quase preta; tudo o que for claro E conectado às bordas
    # da imagem é fundo (inclui o halo cinza de antialias/sombra).
    card = a.max(axis=2) < CARD_THRESHOLD

    # Fundo = região clara conectada às bordas da imagem.
    labels, _ = ndimage.label(~card)
    edge_labels = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    background = np.isin(labels, edge_labels[edge_labels > 0])

    # Bordas retas: linhas/colunas com mais da metade dos pixels na carta.
    rows = np.where((~background).mean(axis=1) > 0.5)[0]
    cols = np.where((~background).mean(axis=0) > 0.5)[0]
    y0, y1, x0, x1 = int(rows[0]), int(rows[-1]), int(cols[0]), int(cols[-1])

    # Preenche o fundo (e 2 px de antialias) com a cor mediana da moldura
    # externa: cor sólida, sem estrias, caso o raio do modelo seja menor.
    halo = ndimage.binary_dilation(background, iterations=2)
    ring = ndimage.binary_dilation(halo, iterations=6) & ~halo
    border_color = np.median(a[ring], axis=0).astype(np.uint8)
    filled = a.copy()
    filled[halo] = border_color

    crop = Image.fromarray(filled[y0 : y1 + 1, x0 : x1 + 1])
    src_w, src_h = crop.size
    out = crop.resize((CANON_W, CANON_H), Image.Resampling.LANCZOS)
    out.save(OUT / f"{name}.png", optimize=True)
    # Raio aproximado do canto arredondado, em fração da largura do recorte.
    d = 0
    while d < 200 and background[y0 + d, x0 + d]:
        d += 1
    radius = d / (1 - 2 ** -0.5)
    return {
        "name": name,
        "corner_radius_frac": round(radius / src_w, 4) if (src_w := x1 - x0 + 1) else 0,
        "source": [img.width, img.height],
        "bbox": [x0, y0, x1, y1],
        "crop": [src_w, src_h],
        "scale_x": round(CANON_W / src_w, 4),
        "scale_y": round(CANON_H / src_h, 4),
    }


def main() -> None:
    OUT.mkdir(exist_ok=True)
    report = [process(n, src) for n, src in SOURCES.items()]
    (OUT / "manifest.json").write_text(json.dumps(report, indent=2))
    for r in report:
        print(r)


if __name__ == "__main__":
    main()
