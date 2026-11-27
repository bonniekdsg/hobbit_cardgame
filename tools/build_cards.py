"""Constrói as cartas de The Hobbit no Blender (via MCP ou background).

Idempotente: pode rodar várias vezes; reaproveita/atualiza o que já existe
na cena "HobbitCards" e nunca toca em outras cenas.

Geometria (uma malha compartilhada por todas as cartas):
  - 65,5 x 88 mm, espessura 0,6 mm, raio de canto 3,5 mm, chanfro de 0,15 mm.
  - Retângulo arredondado com 10 segmentos por canto (~300 triângulos).
  - Em pé no plano XZ, frente voltada para -Y (no glTF vira +Z, de frente
    para a câmera do three.js), origem no centro.

Materiais (slots ligados ao OBJETO para que a malha seja uma só):
  0  Front_<carta>  textura única da carta
  1  Back           verso compartilhado
  2  Edge           núcleo da carta (cor sólida da moldura externa)

Uso ao vivo:
  runpy.run_path(".../tools/build_cards.py", run_name="__main__",
                 init_globals={"PROJECT": "/abs/hobbit-cards"})
"""

from __future__ import annotations

import math
import os

import bmesh
import bpy

PROJECT = globals().get("PROJECT") or os.environ.get("HOBBIT_PROJECT") or os.path.dirname(
    os.path.dirname(os.path.abspath(__file__))
)
TEX = os.path.join(PROJECT, "texturas")

W, H = 0.0655, 0.088  # metros (65,5 x 88 mm: aspecto das artes da coleção pt)
T = 0.0006  # espessura
R = 0.0035  # raio do canto
C = 0.00015  # chanfro
SEG = 10  # segmentos por canto

CARDS = [
    # nome do objeto, arquivo de textura (texturas/, gerado por prepare_textures.py)
    ("Card_Bilbo", "bilbo.png"),
    ("Card_Gandalf", "gandalf.png"),
    ("Card_Thorin", "thorin.png"),
    ("Card_Balin", "balin.png"),
    ("Card_Dwalin", "dwalin.png"),
    ("Card_Fili", "fili.png"),
    ("Card_Kili", "kili.png"),
    ("Card_Bard", "bard.png"),
    ("Card_Smaug", "smaug.png"),
    ("Card_Erebor", "erebor.png"),
    ("Card_Hobbiton", "hobbiton.png"),
]
EDGE_COLOR_SRGB = (0.047, 0.078, 0.047)  # mediana da moldura externa (~#0c140c)


def srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def outline(inset: float) -> list[tuple[float, float]]:
    """Contorno anti-horário do retângulo arredondado, recuado por `inset`."""
    hw, hh, r = W / 2 - inset, H / 2 - inset, R - inset
    centers = [(hw - r, hh - r), (-hw + r, hh - r), (-hw + r, -hh + r), (hw - r, -hh + r)]
    pts = []
    for k, (cx, cy) in enumerate(centers):
        a0 = k * math.pi / 2
        for i in range(SEG + 1):
            a = a0 + (math.pi / 2) * i / SEG
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def build_mesh(name: str = "CardMesh") -> bpy.types.Mesh:
    mesh = bpy.data.meshes.get(name) or bpy.data.meshes.new(name)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    # Anéis: (profundidade para a frente, recuo). Frente = -Y no Blender.
    rings_def = [(T / 2, C), (T / 2 - C, 0.0), (-T / 2 + C, 0.0), (-T / 2, C)]
    rings = []
    for depth, inset in rings_def:
        rings.append([bm.verts.new((x, -depth, y)) for x, y in outline(inset)])
    n = len(rings[0])

    def uv_front(x, y):
        return ((x + W / 2) / W, (y + H / 2) / H)

    def uv_back(x, y):  # espelhado: visto por trás
        return ((W / 2 - x) / W, (y + H / 2) / H)

    # Tampas
    front = bm.faces.new(rings[0])
    back = bm.faces.new(list(reversed(rings[3])))
    front.material_index, back.material_index = 0, 1
    for f, fn in ((front, uv_front), (back, uv_back)):
        for loop in f.loops:
            co = loop.vert.co
            loop[uv].uv = fn(co.x, co.z)

    # Laterais (chanfro frontal, banda, chanfro traseiro): UV no perímetro
    # da textura da frente, levemente para dentro (cai na moldura escura).
    edge_uv = outline(0.0004)
    for a, b in ((0, 1), (1, 2), (2, 3)):
        for i in range(n):
            j = (i + 1) % n
            f = bm.faces.new((rings[a][i], rings[a][j], rings[b][j], rings[b][i]))
            f.material_index = 2
            f.smooth = True
            for loop in f.loops:
                idx = next(k for r_ in (rings[a], rings[b]) for k, v in enumerate(r_) if v is loop.vert)
                loop[uv].uv = uv_front(*edge_uv[idx])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])

    # Arestas vivas onde a tampa encontra o chanfro e o chanfro encontra a banda;
    # o arredondamento dos cantos continua suave.
    bm.edges.ensure_lookup_table()
    sharp_rings = [set(rings[0]), set(rings[1]), set(rings[2]), set(rings[3])]
    for e in bm.edges:
        v0, v1 = e.verts
        if any(v0 in s and v1 in s for s in sharp_rings):
            e.smooth = False

    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    return mesh


def get_image(filename: str) -> bpy.types.Image:
    path = os.path.join(TEX, filename)
    img = next((i for i in bpy.data.images if i.filepath and os.path.abspath(bpy.path.abspath(i.filepath)) == path), None)
    if img is None:
        img = bpy.data.images.load(path)
    else:
        img.reload()
    img.name = filename
    img.colorspace_settings.name = "sRGB"
    return img


def principled(mat: bpy.types.Material):
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    if out is None:
        out = nt.nodes.new("ShaderNodeOutputMaterial")
    if not bsdf.outputs["BSDF"].links:
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return nt, bsdf


def card_material(name: str, image: bpy.types.Image | None, color=None, roughness=0.42, coat=0.0):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt, bsdf = principled(mat)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.12
    if image is not None:
        tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None) or nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.interpolation = "Linear"
        tex.extension = "EXTEND"
        tex.location = (-420, 260)
        if not bsdf.inputs["Base Color"].links:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    elif color is not None:
        bsdf.inputs["Base Color"].default_value = (*[srgb_to_linear(c) for c in color], 1.0)
    return mat


def main() -> dict:
    scene = bpy.data.scenes.get("HobbitCards") or bpy.data.scenes.new("HobbitCards")
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    coll = bpy.data.collections.get("Cards")
    if coll is None:
        coll = bpy.data.collections.new("Cards")
        scene.collection.children.link(coll)

    mesh = build_mesh()
    while len(mesh.materials) < 3:
        mesh.materials.append(None)

    back_mat = card_material("Back", get_image("back.png"), roughness=0.42, coat=0.35)
    edge_mat = card_material("Edge", None, color=EDGE_COLOR_SRGB, roughness=0.7)
    mesh.materials[1] = back_mat
    mesh.materials[2] = edge_mat

    spacing = 0.075
    created = []
    for i, (obj_name, tex_name) in enumerate(CARDS):
        obj = bpy.data.objects.get(obj_name)
        if obj is None:
            obj = bpy.data.objects.new(obj_name, mesh)
            coll.objects.link(obj)
        obj.data = mesh
        obj.location = ((i - (len(CARDS) - 1) / 2) * spacing, 0.0, 0.0)
        obj.rotation_euler = (0.0, 0.0, 0.0)
        obj.scale = (1.0, 1.0, 1.0)
        front = card_material(f"Front_{obj_name[5:]}", get_image(tex_name), roughness=0.38, coat=0.35)
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = front
        created.append(obj.name)

    tris = sum(len(p.vertices) - 2 for p in mesh.polygons)
    return {
        "scene": scene.name,
        "objects": created,
        "mesh": mesh.name,
        "mesh_users": mesh.users,
        "verts": len(mesh.vertices),
        "faces": len(mesh.polygons),
        "tris": tris,
        "dims_mm": [round(d * 1000, 3) for d in (W, T, H)],
    }


if __name__ == "__main__":
    RESULT = main()
    print("BUILD_CARDS", RESULT)
