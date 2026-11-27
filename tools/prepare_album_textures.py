"""Texturas do álbum (livro) a partir das referências em refs/album/.

Só recorta, limpa o fundo branco dos cantos e redimensiona: nenhuma arte é
redesenhada. O couro é procedural (sem emendas), na cor medida da lombada.

Saída em texturas/album/:
  cover.png       capa (de refs/album/cover-pt.png), 242 x 330 mm
  spine.png       lombada (arco de 64 mm de corda)
  board-edge.png  borda das capas acolchoadas (faixa verde com nós dourados)
  page-edge.png   borda do miolo (folhas empilhadas)
  leather.png     couro verde em mosaico (512 x 512, sem emenda)

Uso:  python3 tools/prepare_album_textures.py
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
REFS = ROOT / "refs" / "album"
OUT = ROOT / "texturas" / "album"

# Medidos em refs/album (ver DIARIO.md, F0 do álbum).
# A capa do livro vem de cover-pt.png (capa em português, 2026-11-26). A
# cover.png original continua sendo a fonte dos recortes das páginas internas
# (mapa, cabeçalhos, ícones) em build_album_pages.py.
COVER_REF = "cover-pt.png"
COVER_BOX = (17, 14, 1069, 1418)  # aspecto 0,749 → 2,2% mais estreita no livro (0,733)
SPINE_BOX = (354, 13, 669, 1508)
EDGE_BOX = (383, 37, 640, 1494)
EDGE_BOARD_W = 52  # px da faixa verde (borda da capa) dentro do EDGE_BOX
EDGE_PAGES = (52, 79, 205, 1402)  # miolo dentro do EDGE_BOX, sem as barras douradas


def clean_background(a: np.ndarray, light: int = 225) -> np.ndarray:
    """Pinta o fundo claro conectado às bordas (e 2 px de antialias) com a
    cor mediana da borda do objeto, para que nada branco vaze nos cantos."""
    bright = a.min(axis=2) > light
    labels, _ = ndimage.label(bright)
    edge = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    bg = np.isin(labels, edge[edge > 0])
    if not bg.any():
        return a
    halo = ndimage.binary_dilation(bg, iterations=2)
    ring = ndimage.binary_dilation(halo, iterations=6) & ~halo
    out = a.copy()
    out[halo] = np.median(a[ring], axis=0).astype(np.uint8)
    return out


def crop(path: Path, box, size) -> Image.Image:
    a = np.asarray(Image.open(path).convert("RGB"))
    x0, y0, x1, y1 = box
    region = clean_background(a[y0 : y1 + 1, x0 : x1 + 1].copy())
    return Image.fromarray(region).resize(size, Image.Resampling.LANCZOS)


def periodic_noise(n: int, sigma: float, rng: np.random.Generator) -> np.ndarray:
    f = ndimage.gaussian_filter(rng.standard_normal((n, n)), sigma, mode="wrap")
    return (f - f.mean()) / (f.std() + 1e-9)


def leather(color: np.ndarray, n: int = 512) -> Image.Image:
    """Couro granulado sem emenda: grão (células suaves) + manchas largas."""
    rng = np.random.default_rng(11)
    grain = periodic_noise(n, 1.6, rng)
    pebble = np.abs(periodic_noise(n, 3.2, rng))  # cristas entre "seixos"
    mottle = periodic_noise(n, 28, rng)
    shade = 1 + 0.06 * grain - 0.10 * (pebble - pebble.mean()) + 0.07 * mottle
    img = np.clip(color[None, None, :] * shade[..., None], 0, 255).astype(np.uint8)
    return Image.fromarray(img)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    report = {}

    cover = crop(REFS / COVER_REF, COVER_BOX, (1536, 2094))
    cover.save(OUT / "cover.png", optimize=True)
    report["cover"] = cover.size

    spine = crop(REFS / "spine.png", SPINE_BOX, (320, 1516))
    spine.save(OUT / "spine.png", optimize=True)
    report["spine"] = spine.size

    edge = np.asarray(Image.open(REFS / "fore-edge.png").convert("RGB"))
    x0, y0, x1, y1 = EDGE_BOX
    edge = clean_background(edge[y0 : y1 + 1, x0 : x1 + 1].copy())
    board = Image.fromarray(edge[:, :EDGE_BOARD_W]).resize((64, 1600), Image.Resampling.LANCZOS)
    board.save(OUT / "board-edge.png", optimize=True)
    px0, py0, px1, py1 = EDGE_PAGES
    pages = Image.fromarray(edge[py0:py1, px0:px1]).resize((192, 1664), Image.Resampling.LANCZOS)
    pages.save(OUT / "page-edge.png", optimize=True)
    report["board_edge"], report["page_edge"] = board.size, pages.size

    # Cor do couro: mediana de um trecho liso da lombada (sem ornamentos).
    sp = np.asarray(Image.open(REFS / "spine.png").convert("RGB"))
    sample = sp[1070:1140, 400:620].reshape(-1, 3)
    color = np.median(sample, axis=0)
    leather(color).save(OUT / "leather.png", optimize=True)
    report["leather_rgb"] = [int(c) for c in color]

    (OUT / "manifest.json").write_text(json.dumps(report, indent=2))
    print(report)


if __name__ == "__main__":
    main()
