/**
 * Carrega o GLB exportado do Blender e devolve UMA geometria (frente, verso e
 * borda como grupos) mais os materiais de cada carta. A geometria é a mesma
 * para todas as cartas: só as texturas mudam.
 */

import {
  BufferGeometry,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  type Material,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MODEL_SCALE } from "../core/layouts";

export interface CardMaterials {
  front: MeshPhysicalMaterial;
  back: MeshPhysicalMaterial;
  edge: MeshStandardMaterial;
}

export interface CardAssets {
  geometry: BufferGeometry;
  materials: Map<string, CardMaterials>;
}

type Part = "front" | "back" | "edge";

function partOf(material: Material): Part {
  if (material.name.startsWith("Front")) return "front";
  if (material.name === "Back") return "back";
  return "edge";
}

function meshesOf(node: Object3D): Mesh[] {
  const out: Mesh[] = [];
  node.traverse((o) => {
    if (o instanceof Mesh) out.push(o);
  });
  return out;
}

/**
 * Junta os três primitivos numa geometria com grupos [frente, verso, borda].
 * Como o exportador compartilha os accessors, os atributos já são os mesmos:
 * só os índices são concatenados, sem duplicar vértices.
 */
function combine(parts: Record<Part, BufferGeometry>): BufferGeometry {
  const list = [parts.front, parts.back, parts.edge];
  const first = list[0]!;
  const shared = list.every(
    (g) => g.attributes.position === first.attributes.position && g.index !== null,
  );
  if (!shared) return mergeGeometries(list, true);

  const geometry = new BufferGeometry();
  for (const [name, attr] of Object.entries(first.attributes)) geometry.setAttribute(name, attr);
  const indices: number[] = [];
  list.forEach((g, i) => {
    const idx = g.index!;
    geometry.addGroup(indices.length, idx.count, i);
    for (let k = 0; k < idx.count; k++) indices.push(idx.getX(k));
  });
  geometry.setIndex(indices);
  return geometry;
}

export async function loadCardAssets(
  url: string,
  nodes: readonly string[],
  maxAnisotropy: number,
  onProgress: (ratio: number) => void,
): Promise<CardAssets> {
  const gltf = await new GLTFLoader().loadAsync(url, (e) => {
    if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
  });

  const materials = new Map<string, CardMaterials>();
  let geometry: BufferGeometry | null = null;

  for (const name of nodes) {
    const node = gltf.scene.getObjectByName(name);
    if (!node) throw new Error(`Carta "${name}" ausente no GLB`);
    const found: Partial<Record<Part, Mesh>> = {};
    for (const m of meshesOf(node)) found[partOf(m.material as Material)] = m;
    const { front, back, edge } = found;
    if (!front || !back || !edge) throw new Error(`Carta "${name}" sem frente, verso ou borda`);

    geometry ??= combine({ front: front.geometry, back: back.geometry, edge: edge.geometry });

    // Verso e borda são compartilhados no GLB; clonamos o material (não a
    // textura) para que cada carta possa escurecer sozinha na pilha.
    materials.set(name, {
      front: tuneFace(front.material as MeshPhysicalMaterial, maxAnisotropy),
      back: tuneFace((back.material as MeshPhysicalMaterial).clone(), maxAnisotropy),
      edge: tuneEdge((edge.material as MeshStandardMaterial).clone()),
    });
  }

  if (!geometry) throw new Error("GLB sem cartas");
  geometry.scale(MODEL_SCALE, MODEL_SCALE, MODEL_SCALE);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  onProgress(1);
  return { geometry, materials };
}

/** Verniz de carta impressa: base acetinada + clearcoat que pega o ambiente. */
function tuneFace(mat: MeshPhysicalMaterial, maxAnisotropy: number): MeshPhysicalMaterial {
  if (mat.map) {
    mat.map.anisotropy = maxAnisotropy;
    mat.map.needsUpdate = true;
  }
  mat.roughness = 0.5;
  mat.metalness = 0;
  mat.clearcoat = 0.55;
  mat.clearcoatRoughness = 0.16;
  mat.specularIntensity = 0.35;
  mat.envMapIntensity = 0.9;
  return mat;
}

function tuneEdge(mat: MeshStandardMaterial): MeshStandardMaterial {
  mat.roughness = 0.62;
  mat.metalness = 0;
  return mat;
}
