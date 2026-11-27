"""Compõe as páginas do álbum a partir de web/src/data/album.json.

Materiais usados (nada é redesenhado):
  - cartas: texturas/<id>.png (as mesmas do modelo 3D)
  - ilustrações de cabeçalho, ícones de categoria e medalhão: recortes da
    capa e da lombada em refs/album/
  - fontes do projeto: Ringbearer (títulos), Cormorant Garamond, IBM Plex Mono
O papel (pergaminho), molduras e faixas são desenhados aqui.

Saídas:
  texturas/album/pages/<id>.png              uma imagem por página
  web/src/data/album-pages.generated.json    retângulos de cada carta (uv, origem
                                             no topo à esquerda) para o clique no app

Uso:  python3 tools/build_album_pages.py
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
CFG = json.loads((WEB / "src/data/album.json").read_text())
OUT = ROOT / "texturas/album/pages"
FS = WEB / "node_modules/@fontsource"

W, H = CFG["page"]["px"]
CARD_ASPECT = 65.5 / 88

# Paleta (mesma família do site e das cartas)
PARCH = np.array([236, 222, 182], float)
PARCH_EDGE = np.array([214, 192, 140], float)
INK = (58, 44, 22)
INK_SOFT = (110, 86, 48)
GOLD = (200, 162, 90)
GOLD_HI = (230, 205, 148)
GOLD_DARK = (138, 104, 46)
GREEN = (24, 52, 28)
GREEN_DEEP = (14, 32, 17)
GEM_GREEN = (46, 120, 60)


def font(kind: str, size: int) -> ImageFont.FreeTypeFont:
    path = {
        "title": WEB / "public/fonts/ringbearer/RINGM___.TTF",
        "serif": FS / "cormorant-garamond/files/cormorant-garamond-latin-600-normal.woff",
        "serif-italic": FS / "cormorant-garamond/files/cormorant-garamond-latin-500-italic.woff",
        "mono": FS / "ibm-plex-mono/files/ibm-plex-mono-latin-500-normal.woff",
    }[kind]
    return ImageFont.truetype(str(path), size)


# ───────────────────────── papel ─────────────────────────

def parchment(side: str, seed: int) -> Image.Image:
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:H, 0:W]
    # Centro claro, bordas mais quentes.
    dx, dy = (xx - W / 2) / (W / 2), (yy - H / 2) / (H / 2)
    r = np.clip(np.sqrt(dx**2 * 0.9 + dy**2 * 0.7), 0, 1.3)
    base = PARCH[None, None] * (1 - 0.55 * r[..., None] ** 2.2) + PARCH_EDGE[None, None] * 0.55 * r[..., None] ** 2.2
    mott = ndimage.gaussian_filter(rng.standard_normal((H, W)), 40) * 9
    mott += ndimage.gaussian_filter(rng.standard_normal((H, W)), 6) * 4
    fine = rng.standard_normal((H, W)) * 2.2
    img = base + (mott + fine)[..., None]
    # Fibras: riscos finos quase imperceptíveis.
    fib = np.zeros((H, W))
    for _ in range(260):
        x, y = rng.integers(0, W), rng.integers(0, H)
        ln, ang = rng.integers(20, 90), rng.uniform(0, np.pi)
        t = np.linspace(0, 1, ln)
        xs = np.clip((x + np.cos(ang) * t * ln).astype(int), 0, W - 1)
        ys = np.clip((y + np.sin(ang) * t * ln).astype(int), 0, H - 1)
        fib[ys, xs] -= 7
    img += ndimage.gaussian_filter(fib, 0.7)[..., None]
    # Sombra da calha (lado da lombada) e leve escurecimento da borda externa.
    gutter_x = xx if side == "right" else (W - 1 - xx)
    outer_x = (W - 1 - xx) if side == "right" else xx
    gut = np.exp(-gutter_x / 70.0) * 0.38 + np.exp(-gutter_x / 260.0) * 0.10
    out_ = np.exp(-outer_x / 40.0) * 0.10
    img *= (1 - gut - out_)[..., None]
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))


def ornament_border(d: ImageDraw.ImageDraw) -> None:
    for inset, w_, col in ((30, 3, GOLD_DARK), (40, 1, GOLD)):
        d.rounded_rectangle((inset, inset, W - 1 - inset, H - 1 - inset), radius=18, outline=col, width=w_)
    for cx, cy in ((30, 30), (W - 31, 30), (30, H - 31), (W - 31, H - 31)):
        d.polygon([(cx, cy - 11), (cx + 11, cy), (cx, cy + 11), (cx - 11, cy)], fill=GOLD, outline=GOLD_DARK)


# ───────────────────────── utilitários de desenho ─────────────────────────

def rounded_mask(size, radius) -> Image.Image:
    m = Image.new("L", size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius=radius, fill=255)
    return m


def shadow(base: Image.Image, box, radius, blur=12, offset=(0, 6), alpha=110) -> None:
    x0, y0, x1, y1 = box
    sh = Image.new("L", base.size, 0)
    ImageDraw.Draw(sh).rounded_rectangle((x0 + offset[0], y0 + offset[1], x1 + offset[0], y1 + offset[1]), radius=radius, fill=alpha)
    sh = sh.filter(ImageFilter.GaussianBlur(blur))
    dark = Image.new("RGB", base.size, (40, 28, 10))
    base.paste(dark, (0, 0), sh)


def gold_text(base: Image.Image, xy, text, fnt, anchor="mm", stroke=3, dark=GREEN_DEEP) -> None:
    """Texto dourado com degradê vertical (mesmo do site: #c8a25a → #e6cd94)."""
    mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(mask).text(xy, text, font=fnt, fill=255, anchor=anchor)
    stroke_mask = Image.new("L", base.size, 0)
    ImageDraw.Draw(stroke_mask).text(xy, text, font=fnt, fill=255, anchor=anchor, stroke_width=stroke, stroke_fill=255)
    base.paste(Image.new("RGB", base.size, dark), (0, 0), stroke_mask)
    bbox = mask.getbbox() or (0, 0, 1, 1)
    grad = Image.new("RGB", base.size, GOLD)
    top, bot = bbox[1], bbox[3]
    g = np.zeros((base.size[1], base.size[0], 3), np.uint8)
    t = np.clip((np.arange(base.size[1]) - (top + 0.3 * (bot - top))) / max(1, 0.6 * (bot - top)), 0, 1)[:, None]
    for i, (a, b) in enumerate(zip(GOLD, GOLD_HI)):
        g[..., i] = (a + (b - a) * t).astype(np.uint8)
    grad = Image.fromarray(g)
    base.paste(grad, (0, 0), mask)


def spaced(text: str, n: int = 1) -> str:
    return (" " * n).join(text)


# ───────────────────────── recortes das referências ─────────────────────────

COVER = Image.open(ROOT / "refs/album/cover.png").convert("RGB")
SPINE = Image.open(ROOT / "refs/album/spine.png").convert("RGB")
HEADERS = {  # caixas na capa original (1086 x 1448), sem etiquetas cortadas
    "companhia": (112, 802, 1004, 1006),
    "aliados": (112, 452, 1004, 656),
    "reinos": (300, 495, 1004, 656),  # etiqueta "Erebor" acima da faixa
    "diario": (112, 600, 760, 748),
}
MAP_BOX = (112, 458, 1004, 990)
HEADER_BOX = (70, 62, 1210, 322)
BANNER_Y = 330
ICON_CENTERS_X = (194, 310, 428, 550, 672, 798, 916)
ICON_Y = (1028, 1196)
ICON_W = 118
MEDALLION = (368, 480, 658, 800)


def header_art(base: Image.Image, key: str, box) -> None:
    x0, y0, x1, y1 = box
    art = COVER.crop(HEADERS[key])
    aw, ah = x1 - x0, y1 - y0
    # Preenche a caixa sem distorcer (recorte central).
    scale = max(aw / art.width, ah / art.height)
    art = art.resize((round(art.width * scale), round(art.height * scale)), Image.Resampling.LANCZOS)
    cx, cy = (art.width - aw) // 2, (art.height - ah) // 2
    art = art.crop((cx, cy, cx + aw, cy + ah))
    # Funde a base da ilustração no papel.
    fade = Image.new("L", (aw, ah), 255)
    fd = np.asarray(fade).astype(float)
    ramp = np.clip((ah - np.arange(ah)) / (ah * 0.32), 0, 1)[:, None]
    fd = fd * ramp
    mask = ImageChops.multiply(Image.fromarray(fd.astype(np.uint8)), rounded_mask((aw, ah), 26))
    base.paste(art, (x0, y0), mask)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((x0, y0, x1, y1 - ah * 0.35), radius=26, outline=GOLD_DARK, width=3)


def banner(base: Image.Image, cy: int, text: str, width: int = 1010) -> None:
    d = ImageDraw.Draw(base)
    h = 104
    x0, x1 = (W - width) // 2, (W + width) // 2
    y0, y1 = cy - h // 2, cy + h // 2
    # Caudas da fita atrás
    for sgn in (-1, 1):
        ex = x0 if sgn < 0 else x1
        tail = [(ex - sgn * 10, y0 + 18), (ex + sgn * 56, y0 + 18), (ex + sgn * 34, cy + 6), (ex + sgn * 56, y1 + 6), (ex - sgn * 10, y1 + 6)]
        d.polygon(tail, fill=GREEN_DEEP, outline=GOLD_DARK)
    shadow(base, (x0, y0, x1, y1), 14, blur=10, offset=(0, 7), alpha=120)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle((x0, y0, x1, y1), radius=14, fill=GREEN, outline=GOLD_DARK, width=4)
    d.rounded_rectangle((x0 + 9, y0 + 9, x1 - 9, y1 - 9), radius=9, outline=GOLD, width=2)
    for sx in (x0 + 34, x1 - 34):
        d.polygon([(sx, cy - 14), (sx + 10, cy), (sx, cy + 14), (sx - 10, cy)], fill=GOLD)
    size = 60
    f = font("title", size)
    while d.textlength(text, font=f) > width - 150 and size > 36:
        size -= 2
        f = font("title", size)
    gold_text(base, (W // 2, cy + 4), text, f, stroke=2)


# ───────────────────────── espaços de carta ─────────────────────────

FRAME_W, FRAME_H, PAD = 350, 455, 22
GRID_X0, GRID_Y0, GAP_X, GAP_Y = 70, 430, 45, 44


def slot_boxes():
    boxes = []
    for r in range(2):
        for c in range(3):
            x0 = GRID_X0 + c * (FRAME_W + GAP_X)
            y0 = GRID_Y0 + r * (FRAME_H + GAP_Y)
            boxes.append((x0, y0, x0 + FRAME_W, y0 + FRAME_H))
    return boxes


def frame(base: Image.Image, box) -> None:
    x0, y0, x1, y1 = box
    shadow(base, box, 20, blur=9, offset=(0, 4), alpha=70)
    d = ImageDraw.Draw(base)
    d.rounded_rectangle(box, radius=20, fill=(222, 204, 158), outline=GOLD_DARK, width=3)
    d.rounded_rectangle((x0 + 8, y0 + 8, x1 - 8, y1 - 8), radius=14, outline=GOLD, width=2)
    for cx, cy in ((x0 + 8, y0 + 8), (x1 - 8, y0 + 8), (x0 + 8, y1 - 8), (x1 - 8, y1 - 8)):
        d.polygon([(cx, cy - 7), (cx + 7, cy), (cx, cy + 7), (cx - 7, cy)], fill=GOLD_DARK)


def card_box(box):
    x0, y0, x1, y1 = box
    cw = FRAME_W - 2 * PAD
    ch = round(cw / CARD_ASPECT)
    cx0 = x0 + PAD
    cy0 = y0 + (FRAME_H - ch) // 2
    return (cx0, cy0, cx0 + cw, cy0 + ch)


def place_card(base: Image.Image, box, card_id: str) -> tuple:
    cb = card_box(box)
    cw, ch = cb[2] - cb[0], cb[3] - cb[1]
    tex = Image.open(ROOT / f"texturas/{card_id}.png").convert("RGB").resize((cw, ch), Image.Resampling.LANCZOS)
    radius = round(cw * 0.05)
    shadow(base, cb, radius, blur=7, offset=(2, 5), alpha=130)
    base.paste(tex, cb[:2], rounded_mask((cw, ch), radius))
    # Brilho da capa plástica (sleeve): faixa diagonal muito sutil.
    gl = np.zeros((ch, cw), float)
    yy, xx = np.mgrid[0:ch, 0:cw]
    band = (xx / cw * 0.8 + yy / ch * 0.6)
    gl = np.exp(-((band - 0.55) ** 2) / 0.008) * 26
    glm = ImageChops.multiply(Image.fromarray(gl.astype(np.uint8)), rounded_mask((cw, ch), radius))
    base.paste(Image.new("RGB", (cw, ch), (255, 250, 235)), cb[:2], glm)
    return cb


def empty_slot(base: Image.Image, box) -> None:
    cb = card_box(box)
    d = ImageDraw.Draw(base)
    x0, y0, x1, y1 = cb
    # Contorno tracejado no lugar da carta
    dash, gap = 14, 10
    col = (150, 120, 66)
    for xa in range(x0 + 16, x1 - 16, dash + gap):
        d.line((xa, y0, min(xa + dash, x1 - 16), y0), fill=col, width=2)
        d.line((xa, y1, min(xa + dash, x1 - 16), y1), fill=col, width=2)
    for ya in range(y0 + 16, y1 - 16, dash + gap):
        d.line((x0, ya, x0, min(ya + dash, y1 - 16)), fill=col, width=2)
        d.line((x1, ya, x1, min(ya + dash, y1 - 16)), fill=col, width=2)
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2 - 20
    # Montanha esmaecida (mesmo motivo do canto das cartas)
    over = Image.new("L", base.size, 0)
    od = ImageDraw.Draw(over)
    od.polygon([(cx - 92, cy + 50), (cx - 30, cy - 40), (cx - 6, cy - 8), (cx + 22, cy - 62), (cx + 96, cy + 50)], fill=60)
    od.polygon([(cx + 22, cy - 62), (cx + 6, cy - 34), (cx + 22, cy - 40), (cx + 36, cy - 30)], fill=25)
    base.paste(Image.new("RGB", base.size, (120, 92, 46)), (0, 0), over)
    d = ImageDraw.Draw(base)
    f = font("mono", 20)
    label = "NÃO COLETADA"
    pw = d.textlength(label, font=f) + 36
    d.rounded_rectangle((cx - pw / 2, y1 - 96, cx + pw / 2, y1 - 58), radius=8, fill=(214, 194, 146), outline=GOLD_DARK, width=2)
    d.text((cx, y1 - 77), label, font=f, fill=INK_SOFT, anchor="mm")


def footer_progress(base: Image.Image, have: int, total: int, side: str, number: int | None) -> None:
    d = ImageDraw.Draw(base)
    cy = 1470
    f = font("mono", 20)
    label = spaced("PROGRESSO DA PÁGINA")
    lw = d.textlength(label, font=f)
    dots_w = total * 34
    fnum = font("serif", 44)
    num = f"{have}/{total}"
    nw = d.textlength(num, font=fnum)
    width = lw + dots_w + nw + 120
    x0 = (W - width) / 2
    d.rounded_rectangle((x0, cy - 40, x0 + width, cy + 40), radius=40, fill=(225, 208, 162), outline=GOLD_DARK, width=3)
    d.text((x0 + 36, cy), label, font=f, fill=INK_SOFT, anchor="lm")
    dx = x0 + 36 + lw + 26
    for i in range(total):
        px = dx + i * 34 + 12
        poly = [(px, cy - 12), (px + 12, cy), (px, cy + 12), (px - 12, cy)]
        if i < have:
            d.polygon(poly, fill=GEM_GREEN, outline=GREEN_DEEP)
        else:
            d.polygon(poly, outline=GOLD_DARK, width=2)
    d.text((x0 + width - 36, cy + 2), num, font=fnum, fill=INK, anchor="rm")
    if number is not None:
        cx = 112 if side == "left" else W - 112
        cyn = H - 112
        d.ellipse((cx - 46, cyn - 46, cx + 46, cyn + 46), fill=GREEN, outline=GOLD_DARK, width=4)
        d.ellipse((cx - 38, cyn - 38, cx + 38, cyn + 38), outline=GOLD, width=2)
        d.text((cx, cyn + 2), f"{number:02d}", font=font("serif", 42), fill=GOLD_HI, anchor="mm")


# ───────────────────────── páginas ─────────────────────────

def cards_page(page: dict, seed: int):
    img = parchment(page["side"], seed)
    d = ImageDraw.Draw(img)
    ornament_border(d)
    header_art(img, page["header"], HEADER_BOX)
    banner(img, BANNER_Y, page["title"])
    rects = []
    for box, cid in zip(slot_boxes(), page["slots"]):
        frame(img, box)
        if cid:
            cb = place_card(img, box, cid)
            rects.append({"cardId": cid, "uv": [cb[0] / W, cb[1] / H, cb[2] / W, cb[3] / H]})
        else:
            empty_slot(img, box)
            rects.append({"cardId": None, "uv": [c / s for c, s in zip(card_box(box), (W, H, W, H))]})
    have = sum(1 for s in page["slots"] if s)
    footer_progress(img, have, len(page["slots"]), page["side"], page.get("number"))
    return img, rects


def frontispiece(page: dict, seed: int, have: int, total: int):
    img = parchment(page["side"], seed)
    d = ImageDraw.Draw(img)
    ornament_border(d)
    gold_text(img, (W // 2, 150), "The Hobbit", font("title", 64), stroke=2)
    gold_text(img, (W // 2, 262), "Quest of Erebor", font("title", 118), stroke=3)
    d = ImageDraw.Draw(img)
    d.text((W // 2, 372), "Uma jornada inesperada. Uma coleção lendária.", font=font("serif-italic", 44), fill=INK, anchor="mm")
    # Mapa da capa emoldurado
    x0, y0, x1 = 90, 440, W - 90
    art = COVER.crop(MAP_BOX)
    aw = x1 - x0
    ah = round(art.height * aw / art.width)
    art = art.resize((aw, ah), Image.Resampling.LANCZOS)
    shadow(img, (x0, y0, x1, y0 + ah), 22, blur=12, offset=(0, 8), alpha=120)
    img.paste(art, (x0, y0), rounded_mask((aw, ah), 22))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((x0, y0, x1, y0 + ah), radius=22, outline=GOLD_DARK, width=5)
    d.rounded_rectangle((x0 + 10, y0 + 10, x1 - 10, y0 + ah - 10), radius=14, outline=GOLD, width=2)
    yb = y0 + ah + 110
    d.text((W // 2, yb), spaced("ÁLBUM DA COLEÇÃO"), font=font("mono", 24), fill=INK_SOFT, anchor="mm")
    d.text((W // 2, yb + 78), f"{have} de {total} cartas", font=font("serif", 64), fill=INK, anchor="mm")
    # Diamantes de progresso
    n = total
    dx0 = W / 2 - (n * 30) / 2 + 15
    for i in range(n):
        px, py = dx0 + i * 30, yb + 160
        poly = [(px, py - 10), (px + 10, py), (px, py + 10), (px - 10, py)]
        d.polygon(poly, fill=GEM_GREEN if i < have else None, outline=GREEN_DEEP if i < have else GOLD_DARK)
    return img


def journal(page: dict, seed: int):
    img = parchment(page["side"], seed)
    d = ImageDraw.Draw(img)
    ornament_border(d)
    header_art(img, page["header"], HEADER_BOX)
    banner(img, BANNER_Y, page["title"])
    d = ImageDraw.Draw(img)
    cats = CFG["categories"]
    y = 500
    row_h = 132
    for i, (name, ids) in enumerate(cats.items()):
        cx = ICON_CENTERS_X[i]
        icon = COVER.crop((cx - ICON_W // 2, ICON_Y[0], cx + ICON_W // 2, ICON_Y[1]))
        ih = 112
        icon = icon.resize((round(icon.width * ih / icon.height), ih), Image.Resampling.LANCZOS)
        ry = y + i * row_h
        if i % 2 == 0:
            d.rounded_rectangle((100, ry - 8, W - 100, ry + row_h - 16), radius=16, fill=(228, 212, 168))
        img.paste(icon, (130, ry))
        d.text((300, ry + ih / 2 - 14), name, font=font("serif", 50), fill=INK, anchor="lm")
        names = ", ".join(c.capitalize() for c in ids) if ids else "Nenhuma carta ainda"
        d.text((302, ry + ih / 2 + 30), names, font=font("mono", 20), fill=INK_SOFT, anchor="lm")
        d.text((W - 140, ry + ih / 2), str(len(ids)), font=font("serif", 64), fill=INK if ids else GOLD_DARK, anchor="rm")
    if page.get("number") is not None:
        footer_progress_number(img, page["side"], page["number"])
    return img


def footer_progress_number(img, side, number):
    d = ImageDraw.Draw(img)
    cx = 112 if side == "left" else W - 112
    cyn = H - 112
    d.ellipse((cx - 46, cyn - 46, cx + 46, cyn + 46), fill=GREEN, outline=GOLD_DARK, width=4)
    d.ellipse((cx - 38, cyn - 38, cx + 38, cyn + 38), outline=GOLD, width=2)
    d.text((cx, cyn + 2), f"{number:02d}", font=font("serif", 42), fill=GOLD_HI, anchor="mm")


def end_page(page: dict, seed: int, have: int, total: int):
    img = parchment(page["side"], seed)
    d = ImageDraw.Draw(img)
    ornament_border(d)
    med = SPINE.crop(MEDALLION)
    size = 560
    med = med.resize((size, round(med.height * size / med.width)), Image.Resampling.LANCZOS)
    mx, my = (W - med.width) // 2, 420
    # Remove o couro verde em volta do medalhão: região "couro" (verde escuro,
    # sem dourado) conectada às bordas do recorte vira transparente.
    a = np.asarray(med).astype(int)
    r_, g_, b_ = a[..., 0], a[..., 1], a[..., 2]
    leather = (g_ > r_ + 12) & (g_ > b_ + 5) & (r_ < 110) & (g_ < 150)
    lab, _ = ndimage.label(leather)
    edge = np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]]))
    bg = np.isin(lab, edge[edge > 0])
    bg = ndimage.binary_opening(bg, iterations=2)
    m = Image.fromarray(((~bg) * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.4))
    shadow(img, (mx + 60, my + 60, mx + med.width - 60, my + med.height - 60), 200, blur=26, offset=(0, 14), alpha=90)
    img.paste(med, (mx, my), m)
    gold_text(img, (W // 2, my + med.height + 120), "Quest of Erebor", font("title", 92), stroke=3)
    d = ImageDraw.Draw(img)
    d.text((W // 2, my + med.height + 230), spaced("COLEÇÃO EM ANDAMENTO"), font=font("mono", 24), fill=INK_SOFT, anchor="mm")
    d.text((W // 2, my + med.height + 300), f"{have} de {total} cartas coletadas", font=font("serif-italic", 46), fill=INK, anchor="mm")
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    card_pages = [p for p in CFG["pages"] if p["kind"] == "cards"]
    total = sum(len(p["slots"]) for p in card_pages)
    have = sum(1 for p in card_pages for s in p["slots"] if s)
    generated = {"page": CFG["page"], "pages": []}
    for i, page in enumerate(CFG["pages"]):
        rects = []
        if page["kind"] == "cards":
            img, rects = cards_page(page, 100 + i)
        elif page["kind"] == "frontispiece":
            img = frontispiece(page, 100 + i, have, total)
        elif page["kind"] == "journal":
            img = journal(page, 100 + i)
        else:
            img = end_page(page, 100 + i, have, total)
        img.save(OUT / f"{page['id']}.png", optimize=True)
        generated["pages"].append({"id": page["id"], "side": page["side"], "title": page.get("title"), "slots": rects})
        print(page["id"], img.size, len(rects), "slots")
    (WEB / "src/data/album-pages.generated.json").write_text(json.dumps(generated, indent=2, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
