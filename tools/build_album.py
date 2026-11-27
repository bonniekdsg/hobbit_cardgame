"""Constrói o álbum "The Hobbit — Quest of Erebor" no Blender (MCP ou background).

Idempotente: recria apenas as malhas próprias na cena "HobbitAlbum"; não toca
em outras cenas.

Livro deitado, capa para cima, lombada à esquerda (eixo Y), em metros:
  - 242 x 330 x 64 mm no total: placas de 233 mm + arco da lombada de 9 mm.
  - capas acolchoadas de 12 mm (borda arredondada de 3 mm), miolo de 40 mm.
  - dobradiça no eixo x = 0, z = 32 mm. A "unidade da frente" (capa, metade
    de cima do miolo e metade de cima da lombada) gira 180° nesse eixo para
    abrir; as duas metades do miolo ficam lado a lado, à mesma altura.
  - duas folhas (Sheet_1/2) entre as metades, com verso como objeto próprio
    (Sheet_N_Back) para levar a textura do verso no GLB. No app as folhas são
    redeformadas para virar.

Páginas (texturas/album/pages): rosto (verso da metade de cima), companhia /
aliados (folha 1), reinos / diario (folha 2), fim (metade de baixo).
"""

from __future__ import annotations

import math
import os

import bmesh
import bpy
from mathutils import Matrix, Vector

PROJECT = globals().get("PROJECT") or os.environ.get("HOBBIT_PROJECT")
TEX = os.path.join(PROJECT, "texturas", "album")

W = 0.233          # largura da placa da capa
H = 0.330          # altura
T = 0.064          # espessura total
TB = 0.012         # espessura de cada capa
HINGE_Z = T / 2    # eixo da dobradiça
S = 0.009          # flecha do arco da lombada
RC = 0.004         # raio dos cantos do lado da frente
RB = 0.003         # raio da borda acolchoada
SEG_C, SEG_B, SEG_S = 8, 4, 12
BX0, BX1 = 0.0005, W - 0.004   # miolo (recuo de 4 mm na frente)
BH = H - 0.008                 # miolo 4 mm menor em cima e embaixo
WB = BX1 - BX0
LEATHER_TILE = 0.11            # metros por repetição do couro


# ───────────────────────── materiais ─────────────────────────

def image(rel):
    path = os.path.join(TEX, rel)
    img = next((i for i in bpy.data.images if i.filepath and os.path.abspath(bpy.path.abspath(i.filepath)) == path), None)
    if img is None:
        img = bpy.data.images.load(path)
    else:
        img.reload()
    img.colorspace_settings.name = "sRGB"
    return img


def material(name, rel, roughness=0.6, coat=0.0, repeat=False):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None) or nt.nodes.new("ShaderNodeBsdfPrincipled")
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None) or nt.nodes.new("ShaderNodeOutputMaterial")
    if not bsdf.outputs["BSDF"].links:
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.2
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
    tex.image = image(rel)
    tex.extension = "REPEAT" if repeat else "EXTEND"
    tex.location = (-420, 260)
    if not bsdf.inputs["Base Color"].links:
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


# ───────────────────────── utilitários bmesh ─────────────────────────

def finish(name, bm, mats, parent=None):
    mesh = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    # Materiais ANTES da geometria: limpar a lista depois zera os índices.
    mesh.materials.clear()
    for m in mats:
        mesh.materials.append(m)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.get(name)
    if obj is None:
        obj = bpy.data.objects.new(name, mesh)
        COLL.objects.link(obj)
    obj.data = mesh
    if parent is not None:
        obj.parent = parent
        obj.matrix_parent_inverse = parent.matrix_basis.inverted()  # não depende do depsgraph da cena ativa
    return obj


def board_outline(inset):
    """Contorno da capa: lado da lombada reto (x = 0), cantos da frente arredondados."""
    hh, r = H / 2 - inset, RC - inset
    pts = [(0.0, -hh)]
    cx, cy = W - RC, -H / 2 + RC
    for i in range(SEG_C + 1):
        a = -math.pi / 2 + (math.pi / 2) * i / SEG_C
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    cy = H / 2 - RC
    for i in range(SEG_C + 1):
        a = (math.pi / 2) * i / SEG_C
        pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    pts.append((0.0, hh))
    return pts


def build_board(name, z0, printed, mats, parent):
    """Placa acolchoada. mats: [face impressa (capa), couro, borda decorada].
    `printed`: a face de cima recebe a arte da capa; senão, as duas são couro."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    z1 = z0 + TB
    # Perfil da borda (recuo, z), de baixo para cima: quarto de círculo embaixo e em cima.
    prof = [(RB * (1 - math.sin(a)), z0 + RB * (1 - math.cos(a)))
            for a in ((math.pi / 2) * i / SEG_B for i in range(SEG_B + 1))]
    prof += [(RB * (1 - math.sin(a)), z1 - RB * (1 - math.cos(a)))
             for a in ((math.pi / 2) * (1 - i / SEG_B) for i in range(SEG_B + 1))]
    acc = [0.0]
    for (i0, za), (i1, zb) in zip(prof, prof[1:]):
        acc.append(acc[-1] + math.hypot(i1 - i0, zb - za))
    rings = [[bm.verts.new((x, y, z)) for x, y in board_outline(inset)] for inset, z in prof]
    n = len(rings[0])

    def tile(co):
        return (co.x / LEATHER_TILE, co.y / LEATHER_TILE)

    bottom = bm.faces.new(list(reversed(rings[0])))
    top = bm.faces.new(rings[-1])
    bottom.material_index = 1
    top.material_index = 0 if printed else 1
    for loop in bottom.loops:
        loop[uv].uv = tile(loop.vert.co)
    for loop in top.loops:
        co = loop.vert.co
        loop[uv].uv = (co.x / W, (co.y + H / 2) / H) if printed else tile(co)

    # Laterais: lado da frente com a faixa decorada; o resto, couro.
    outline = board_outline(0.0)
    along = [0.0]
    for (xa, ya), (xb, yb) in zip(outline, outline[1:]):
        along.append(along[-1] + math.hypot(xb - xa, yb - ya))
    for k in range(len(prof) - 1):
        for i in range(n - 1):
            corners = ((k, i), (k, i + 1), (k + 1, i + 1), (k + 1, i))
            f = bm.faces.new([rings[r][c] for r, c in corners])
            f.smooth = True
            fore = sum(v.co.x for v in f.verts) / 4 > W - RC - 0.0005
            f.material_index = 2 if fore else 1
            for loop, (r, c) in zip(f.loops, corners):
                if fore:
                    loop[uv].uv = (acc[r] / acc[-1], (loop.vert.co.y + H / 2) / H)
                else:
                    loop[uv].uv = (along[c] / LEATHER_TILE, acc[r] / LEATHER_TILE)
    # Arestas vivas só onde a borda arredondada encontra as faces planas.
    for ring in (rings[0], rings[-1]):
        members = set(ring)
        for e in bm.edges:
            if e.verts[0] in members and e.verts[1] in members:
                e.smooth = False
    return finish(name, bm, mats, parent)


def build_spine(name, t0, t1, mats, parent):
    """Meia lombada: polígono (arco x = -S sin t, z = T/2 (1 - cos t) fechado
    pelo plano x = 0) extrudado ao longo do comprimento. mats: [lombada, couro]."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    ts = [t0 + (t1 - t0) * i / SEG_S for i in range(SEG_S + 1)]
    poly = [(-S * math.sin(t), (T / 2) * (1 - math.cos(t)), t) for t in ts]
    n_arc = len(poly)
    # Fecha pelo plano x = 0, sem repetir pontas do arco que já estão nele.
    # A ponta na altura da dobradiça recua 4 mm para dentro da metade: aberto,
    # nenhuma face da lombada fica no plano das páginas (sem z-fighting na calha).
    inward = 1.0 if t0 < math.pi / 2 - 1e-6 else -1.0  # metade de baixo desce, de cima sobe
    for x, z in ((0.0, poly[-1][1]), (0.0, poly[0][1])):
        if abs(z - T / 2) < 1e-7:
            z -= inward * 0.004
        if all(abs(px - x) > 1e-7 or abs(pz - z) > 1e-7 for px, pz, _ in poly):
            poly.append((x, z, None))
    left = [bm.verts.new((x, -H / 2, z)) for x, z, _ in poly]
    right = [bm.verts.new((x, H / 2, z)) for x, z, _ in poly]
    m = len(poly)
    for i in range(m):
        j = (i + 1) % m
        f = bm.faces.new((left[i], left[j], right[j], right[i]))
        on_arc = i < n_arc - 1
        f.material_index = 0 if on_arc else 1
        f.smooth = on_arc
        for loop in f.loops:
            k = left.index(loop.vert) if loop.vert in left else right.index(loop.vert)
            x, z, t = poly[k]
            y_side = 0.0 if loop.vert in left else 1.0
            loop[uv].uv = (t / math.pi, y_side) if on_arc else (z / LEATHER_TILE, y_side * H / LEATHER_TILE)
    for ring in (left, list(reversed(right))):
        f = bm.faces.new(ring)
        f.material_index = 1
        for loop in f.loops:
            co = loop.vert.co
            loop[uv].uv = (co.x / LEATHER_TILE, co.z / LEATHER_TILE)
    return finish(name, bm, mats, parent)


def build_block(name, z0, z1, spread_top, mats, parent):
    """Metade do miolo. mats: [página do vão, borda das folhas]."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    y0, y1 = -BH / 2, BH / 2
    v = {}
    for xi, x in ((0, BX0), (1, BX1)):
        for yi, y in ((0, y0), (1, y1)):
            for zi, z in ((0, z0), (1, z1)):
                v[xi, yi, zi] = bm.verts.new((x, y, z))
    def quad(keys, mat, uvf):
        f = bm.faces.new([v[k] for k in keys])
        f.material_index = mat
        for loop in f.loops:
            loop[uv].uv = uvf(loop.vert.co)
        return f
    ue = lambda z: (z - TB) / (T - 2 * TB)  # 0..1 através do miolo inteiro
    zs = 1 if spread_top else 0   # face do vão: topo da metade de baixo ou base da de cima
    zo = 1 - zs
    if spread_top:
        quad([(0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)], 0, lambda c: ((c.x - BX0) / WB, (c.y - y0) / BH))
    else:  # visto por baixo; aberto, gira 180° em Y: u espelhado
        quad([(0, 0, 0), (0, 1, 0), (1, 1, 0), (1, 0, 0)], 0, lambda c: ((BX1 - c.x) / WB, (c.y - y0) / BH))
    quad([(0, 0, zo), (0, 1, zo), (1, 1, zo), (1, 0, zo)], 1, lambda c: (0, 0))  # face oculta (contra a capa)
    quad([(1, 0, 0), (1, 1, 0), (1, 1, 1), (1, 0, 1)], 1, lambda c: (ue(c.z), (c.y - y0) / BH))  # frente
    quad([(0, 0, 0), (0, 0, 1), (0, 1, 1), (0, 1, 0)], 1, lambda c: (ue(c.z), (c.y - y0) / BH))  # lado da lombada (oculto)
    quad([(0, 1, 0), (0, 1, 1), (1, 1, 1), (1, 1, 0)], 1, lambda c: (ue(c.z), (c.x - BX0) / WB))  # topo
    quad([(0, 0, 0), (1, 0, 0), (1, 0, 1), (0, 0, 1)], 1, lambda c: (ue(c.z), (c.x - BX0) / WB))  # pé
    return finish(name, bm, mats, parent)


def build_sheet(name, z, mat, back, parent, segs=48):
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    y0, y1 = -BH / 2, BH / 2
    cols = []
    for i in range(segs + 1):
        x = BX0 + WB * i / segs
        cols.append((bm.verts.new((x, y0, z)), bm.verts.new((x, y1, z))))
    for i in range(segs):
        a, b = cols[i], cols[i + 1]
        f = bm.faces.new((a[0], b[0], b[1], a[1]) if not back else (a[0], a[1], b[1], b[0]))
        for loop in f.loops:
            c = loop.vert.co
            u = (c.x - BX0) / WB
            loop[uv].uv = ((1 - u) if back else u, (c.y - y0) / BH)
    mesh = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    mesh.materials.clear()
    mesh.materials.append(mat)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.get(name) or bpy.data.objects.new(name, mesh)
    if obj.name not in COLL.objects:
        COLL.objects.link(obj)
    obj.data = mesh
    obj.parent = parent
    obj.matrix_parent_inverse = parent.matrix_basis.inverted()  # não depende do depsgraph da cena ativa
    return obj


def empty(name, loc):
    e = bpy.data.objects.get(name)
    if e is None:
        e = bpy.data.objects.new(name, None)
        COLL.objects.link(e)
    e.empty_display_type = "ARROWS"
    e.empty_display_size = 0.03
    e.location = loc
    e.rotation_euler = (0, 0, 0)
    return e


def main():
    global COLL
    scene = bpy.data.scenes.get("HobbitAlbum") or bpy.data.scenes.new("HobbitAlbum")
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    COLL = bpy.data.collections.get("Album")
    if COLL is None:
        COLL = bpy.data.collections.new("Album")
        scene.collection.children.link(COLL)

    m_cover = material("Album_Cover", "cover.png", roughness=0.5, coat=0.25)
    m_leather = material("Album_Leather", "leather.png", roughness=0.62, repeat=True)
    m_edge = material("Album_BoardEdge", "board-edge.png", roughness=0.55, coat=0.15)
    m_spine = material("Album_Spine", "spine.png", roughness=0.52, coat=0.2)
    m_pageedge = material("Album_PageEdge", "page-edge.png", roughness=0.85)
    pages = {pid: material(f"Page_{pid}", f"pages/{pid}.png", roughness=0.82) for pid in ("rosto", "companhia", "aliados", "reinos", "diario", "fim")}

    front = empty("Album_FrontUnit", (0, 0, HINGE_Z))
    back = empty("Album_BackUnit", (0, 0, 0))
    sheets = empty("Album_Sheets", (0, 0, HINGE_Z))

    build_board("Cover_Back", 0.0, False, [m_leather, m_leather, m_edge], back)
    build_spine("Spine_Bottom", 0.0, math.pi / 2, [m_spine, m_leather], back)
    build_block("Block_Bottom", TB, HINGE_Z, True, [pages["fim"], m_pageedge], back)

    build_board("Cover_Front", T - TB, True, [m_cover, m_leather, m_edge], front)
    build_spine("Spine_Top", math.pi / 2, math.pi, [m_spine, m_leather], front)
    build_block("Block_Top", HINGE_Z, T - TB, False, [pages["rosto"], m_pageedge], front)

    build_sheet("Sheet_2", HINGE_Z + 0.0004, pages["reinos"], False, sheets)
    build_sheet("Sheet_2_Back", HINGE_Z + 0.0003, pages["diario"], True, sheets)
    build_sheet("Sheet_1", HINGE_Z + 0.0008, pages["companhia"], False, sheets)
    build_sheet("Sheet_1_Back", HINGE_Z + 0.0007, pages["aliados"], True, sheets)

    objs = [o for o in COLL.objects if o.type == "MESH"]
    return {
        "scene": scene.name,
        "objects": sorted(o.name for o in objs),
        "tris": sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objs),
        "dims_mm": [round(v * 1000, 1) for v in (W + S, H, T)],
    }


if __name__ == "__main__":
    RESULT = main()
    print("BUILD_ALBUM", RESULT)
