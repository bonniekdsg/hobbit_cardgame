"""Exporta uma coleção (padrão: "Cards" da cena HobbitCards) para GLB (glTF 2.0, +Y up).

- Texturas embutidas em WebP (EXT_texture_webp), qualidade 85.
- Accessors compartilhados: as 4 cartas reaproveitam a mesma geometria.
- Sem câmeras/luzes: a cena da web tem sua própria iluminação.

Saídas:
  exports/hobbit-cards.glb          (fonte de verdade, versionada no projeto)
  web/public/models/hobbit-cards.glb (cópia consumida pela aplicação)
"""

from __future__ import annotations

import os
import shutil

import bpy

PROJECT = globals().get("PROJECT") or os.environ.get("HOBBIT_PROJECT")
# Parametrizável: cartas (padrão) ou álbum (SCENE_NAME="HobbitAlbum", ...).
SCENE_NAME = globals().get("SCENE_NAME", "HobbitCards")
COLLECTION = globals().get("COLLECTION", "Cards")
GLB_NAME = globals().get("GLB_NAME", "hobbit-cards.glb")
OUT = os.path.join(PROJECT, "exports", GLB_NAME)
WEB = os.path.join(PROJECT, "web", "public", "models", GLB_NAME)


def main() -> dict:
    scene = bpy.data.scenes[SCENE_NAME]
    window = bpy.context.window
    window.scene = scene
    layer = window.view_layer
    layer.active_layer_collection = layer.layer_collection.children[COLLECTION]

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        use_active_scene=True,
        use_active_collection=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=85,  # sem perda visível no texto pequeno (comparado a 100%)
        export_yup=True,
        export_apply=True,
        export_cameras=False,
        export_lights=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_shared_accessors=True,
        export_extras=False,
    )
    os.makedirs(os.path.dirname(WEB), exist_ok=True)
    shutil.copyfile(OUT, WEB)
    return {"glb": OUT, "bytes": os.path.getsize(OUT), "web_copy": WEB}


if __name__ == "__main__":
    RESULT = main()
    print("EXPORT_GLB", RESULT)
