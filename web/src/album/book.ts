/**
 * O álbum na cena: carrega o GLB do Blender (tools/build_album.py), abre a
 * capa na dobradiça e vira as folhas com a dobra de curl.ts.
 *
 * Coordenadas: o GLB é Y-up. Livro deitado no plano XZ, lombada no eixo Z
 * (x = 0), capa para cima. A dobradiça é a reta x = 0, y = 32 mm; abrir é
 * girar a "unidade da frente" de 0 a π em torno de +Z.
 */

import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  FrontSide,
  Group,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Vector3,
  type Intersection,
  type Material,
  type Raycaster,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MODEL_SCALE } from "../core/layouts";
import { Spring, type SpringConfig } from "../core/spring";
import pagesData from "../data/album-pages.generated.json";
import { curlColumns } from "./curl";

/** Medidas em metros, iguais às de tools/build_album.py. */
export const BOOK = {
  W: 0.233, H: 0.33, T: 0.064, S: 0.009,
  BX0: 0.0005, BX1: 0.229, BH: 0.322,
} as const;
const WB = BOOK.BX1 - BOOK.BX0;
const SEGMENTS = 48;
const SHEET_GAP = 0.0004;
const BEND = 0.95;

const COVER_SPRING: SpringConfig = { stiffness: 34, damping: 0.86 };
const TURN_SPRING: SpringConfig = { stiffness: 46, damping: 0.84 };
const DRAG_SPRING: SpringConfig = { stiffness: 320, damping: 1 };

/** Folhas na ordem do livro: frente (página da direita) e verso (esquerda). */
const SHEETS = [
  { node: "Sheet_1", back: "Sheet_1_Back" },
  { node: "Sheet_2", back: "Sheet_2_Back" },
] as const;

export interface PageSlot {
  cardId: string | null;
  uv: [number, number, number, number];
}
export interface PageInfo {
  id: string;
  side: string;
  title: string | null;
  slots: PageSlot[];
}
const PAGES = new Map<string, PageInfo>(
  (pagesData.pages as PageInfo[]).map((p) => [p.id, p]),
);
const materialPage = (m: Material) => (m.name.startsWith("Page_") ? m.name.slice(5) : null);

interface Sheet {
  index: number;
  front: Mesh;
  back: Mesh;
  frontPage: string;
  backPage: string;
  position: BufferAttribute;
  angle: Spring;
  bend: Spring;
  cols: Float32Array;
  dirty: boolean;
}

export interface BookHit {
  kind: "cover" | "page";
  page?: string;
  slot?: number;
  cardId?: string | null;
  /** Folha e face atingidas, quando for uma folha. */
  sheet?: number;
  face?: "front" | "back";
}

export class AlbumBook {
  readonly group = new Group();
  readonly sheets: Sheet[] = [];
  private readonly frontUnit: Object3D;
  private readonly sheetsNode: Object3D;
  private readonly pickables: Object3D[] = [];
  readonly cover = new Spring(0, COVER_SPRING);
  readonly hoverLift = new Spring(0, { stiffness: 120, damping: 0.9 });
  /** Quantas folhas estão viradas para a esquerda (alvo). */
  turned = 0;

  static async load(url: string, maxAnisotropy: number, onProgress: (r: number) => void): Promise<AlbumBook> {
    const gltf = await new GLTFLoader().loadAsync(url, (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    });
    return new AlbumBook(gltf.scene, maxAnisotropy);
  }

  private constructor(root: Object3D, maxAnisotropy: number) {
    const get = (name: string) => {
      const o = root.getObjectByName(name);
      if (!o) throw new Error(`Álbum: "${name}" ausente no GLB`);
      return o;
    };
    this.frontUnit = get("Album_FrontUnit");
    this.sheetsNode = get("Album_Sheets");

    root.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      o.castShadow = true;
      o.receiveShadow = true;
      const mats = (Array.isArray(o.material) ? o.material : [o.material]) as MeshStandardMaterial[];
      for (const m of mats) {
        if (m.map) {
          m.map.anisotropy = maxAnisotropy;
          m.map.needsUpdate = true;
        }
        m.envMapIntensity = 0.75;
        if (materialPage(m)) m.roughness = 0.86;
      }
    });

    // Folhas: o GLB traz a textura de frente e verso; a geometria deformável
    // é montada aqui (48 colunas) e as malhas originais saem de cena.
    SHEETS.forEach((def, index) => {
      const frontSrc = get(def.node) as Mesh;
      const backSrc = get(def.back) as Mesh;
      const frontMat = frontSrc.material as MeshStandardMaterial;
      const backMat = (backSrc.material as MeshStandardMaterial).clone();
      frontMat.side = FrontSide;
      backMat.side = BackSide;
      const { front, back, position } = buildSheetMeshes(frontMat, backMat);
      front.name = `${def.node}:front`;
      back.name = `${def.node}:back`;
      frontSrc.removeFromParent();
      backSrc.removeFromParent();
      this.sheetsNode.add(front, back);
      this.sheets.push({
        index,
        front,
        back,
        frontPage: materialPage(frontMat) ?? "",
        backPage: materialPage(backMat) ?? "",
        position,
        angle: new Spring(0, TURN_SPRING),
        bend: new Spring(BEND, { stiffness: 30, damping: 1 }),
        cols: new Float32Array((SEGMENTS + 1) * 2),
        dirty: true,
      });
    });

    root.traverse((o) => {
      if (o instanceof Mesh) this.pickables.push(o);
    });

    this.group.add(root);
    this.group.scale.setScalar(MODEL_SCALE);
    this.updateSheets(true);
  }

  get isOpen(): boolean {
    return this.cover.target > Math.PI / 2;
  }

  /** Livro aberto, parado e com todas as folhas deitadas. */
  get isSettled(): boolean {
    return this.cover.isSettled() && this.sheets.every((s) => s.angle.isSettled());
  }

  get spreads(): number {
    return this.sheets.length + 1;
  }

  /** Páginas visíveis (esquerda, direita) para o número de folhas viradas. */
  spreadPages(turned = this.turned): { left: string; right: string } {
    const left = turned === 0 ? "rosto" : this.sheets[turned - 1]!.backPage;
    const right = turned >= this.sheets.length ? "fim" : this.sheets[turned]!.frontPage;
    return { left, right };
  }

  page(id: string): PageInfo | undefined {
    return PAGES.get(id);
  }

  open(): void {
    this.cover.target = Math.PI;
  }

  close(): void {
    this.turned = 0;
    this.sheets.forEach((s) => this.setSheetTarget(s, 0));
    this.cover.target = 0;
  }

  turnTo(turned: number): void {
    const t = Math.max(0, Math.min(this.sheets.length, turned));
    this.turned = t;
    this.sheets.forEach((s) => this.setSheetTarget(s, s.index < t ? Math.PI : 0));
  }

  private setSheetTarget(s: Sheet, target: number): void {
    s.angle.setConfig(TURN_SPRING);
    if (Math.abs(s.angle.target - target) > 1e-6) s.bend.target = target > s.angle.value ? BEND : -BEND;
    s.angle.target = target;
  }

  /** Arraste de uma folha: progresso 0..1 (0 = à direita, 1 = à esquerda). */
  dragSheet(index: number, progress: number): void {
    const s = this.sheets[index];
    if (!s) return;
    s.angle.setConfig(DRAG_SPRING);
    const target = Math.max(0, Math.min(1, progress)) * Math.PI;
    s.bend.target = target >= s.angle.value ? BEND : -BEND;
    s.angle.target = target;
  }

  /** Solta a folha: completa ou volta conforme a posição e o arremesso. */
  releaseSheet(index: number, velocity: number): void {
    const s = this.sheets[index];
    if (!s) return;
    const p = s.angle.value / Math.PI + velocity * 0.25;
    const toLeft = p > 0.5;
    this.turned = toLeft ? index + 1 : index;
    this.setSheetTarget(s, toLeft ? Math.PI : 0);
  }

  /** Avança a física. Retorna `true` se ainda houver movimento. */
  update(dt: number): boolean {
    let moving = this.cover.step(dt);
    moving = this.hoverLift.step(dt) || moving;
    this.frontUnit.rotation.z = this.cover.value;
    this.group.position.y = this.hoverLift.value;
    for (const s of this.sheets) {
      const a = s.angle.step(dt);
      const b = s.bend.step(dt);
      if (a || b) s.dirty = true;
      moving = a || b || moving;
    }
    this.updateSheets(false);
    return moving;
  }

  private sheetLift(s: Sheet, theta: number): number {
    const n = this.sheets.length;
    const right = (n - s.index) * SHEET_GAP;
    const left = (s.index + 1) * SHEET_GAP;
    const t = theta / Math.PI;
    return right + (left - right) * t + Math.sin(theta) * 0.002;
  }

  private updateSheets(force: boolean): void {
    for (const s of this.sheets) {
      if (!s.dirty && !force) continue;
      s.dirty = false;
      const theta = Math.max(0, Math.min(Math.PI, s.angle.value));
      curlColumns({ theta, bend: s.bend.value, x0: BOOK.BX0, width: WB, segments: SEGMENTS, lift: this.sheetLift(s, theta) }, s.cols);
      const p = s.position;
      for (let k = 0; k <= SEGMENTS; k++) {
        const x = s.cols[k * 2]!, y = s.cols[k * 2 + 1]!;
        p.setXYZ(k * 2, x, y, -BOOK.BH / 2);
        p.setXYZ(k * 2 + 1, x, y, BOOK.BH / 2);
      }
      p.needsUpdate = true;
      s.front.geometry.computeVertexNormals();
      s.front.geometry.computeBoundingSphere();
      s.back.geometry.boundingSphere = s.front.geometry.boundingSphere;
      // Folha deitada sob outra não precisa projetar sombra (evita acne).
      const flat = s.angle.isSettled();
      s.front.castShadow = s.back.castShadow = !flat;
    }
  }

  /** O que está sob o raio: capa, página e, se houver, a carta. */
  pick(raycaster: Raycaster): BookHit | null {
    const hits = raycaster.intersectObjects(this.pickables, false);
    const hit = hits[0];
    if (!hit) return null;
    return this.describe(hit);
  }

  private describe(hit: Intersection): BookHit {
    const obj = hit.object as Mesh;
    const sheet = this.sheets.find((s) => s.front === obj || s.back === obj);
    let page: string | null = null;
    let face: "front" | "back" | undefined;
    if (sheet) {
      face = sheet.front === obj ? "front" : "back";
      page = face === "front" ? sheet.frontPage : sheet.backPage;
    } else {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const m = hit.face ? mats[hit.face.materialIndex] : mats[0];
      page = m ? materialPage(m) : null;
    }
    if (!page) return { kind: "cover" };
    const out: BookHit = { kind: "page", page };
    if (sheet) { out.sheet = sheet.index; if (face) out.face = face; }
    const info = PAGES.get(page);
    if (info && hit.uv) {
      const { x: u, y: v } = hit.uv;
      const idx = info.slots.findIndex((sl) => u >= sl.uv[0] && u <= sl.uv[2] && v >= sl.uv[1] && v <= sl.uv[3]);
      if (idx >= 0) {
        out.slot = idx;
        out.cardId = info.slots[idx]!.cardId;
      }
    }
    return out;
  }

  /**
   * Centro, tamanho e orientação (em mundo) de um espaço de carta numa página
   * aberta e deitada. Só vale para páginas de folha (as que têm cartas).
   */
  slotPose(pageId: string, slot: number): { center: Vector3; width: number; height: number; quaternion: Quaternion } | null {
    const info = PAGES.get(pageId);
    const sl = info?.slots[slot];
    const sheet = this.sheets.find((s) => s.frontPage === pageId || s.backPage === pageId);
    if (!info || !sl || !sheet) return null;
    const front = sheet.frontPage === pageId;
    const [u0, v0, u1, v1] = sl.uv;
    const u = (u0 + u1) / 2, v = (v0 + v1) / 2;
    const theta = front ? 0 : Math.PI;
    const s = BOOK.BX0 + (front ? u : 1 - u) * WB;
    const local = new Vector3(front ? s : -s, this.sheetLift(sheet, theta) + 0.00025, -BOOK.BH / 2 + v * BOOK.BH);
    this.group.updateMatrixWorld(true);
    const center = this.sheetsNode.localToWorld(local);
    const q = new Quaternion();
    this.sheetsNode.getWorldQuaternion(q);
    return { center, width: (u1 - u0) * WB * MODEL_SCALE, height: (v1 - v0) * BOOK.BH * MODEL_SCALE, quaternion: q };
  }

  /** Centro do livro (mundo), fechado ou aberto, para a câmera. */
  focusPoint(open: boolean): Vector3 {
    const s = MODEL_SCALE;
    return open
      ? new Vector3(0, (BOOK.T / 2) * s, 0)
      : new Vector3(((BOOK.W - BOOK.S) / 2) * s, BOOK.T * s * 0.5, 0);
  }

  dispose(): void {
    this.group.traverse((o) => {
      if (o instanceof Mesh) {
        o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats as MeshStandardMaterial[]) {
          m.map?.dispose();
          m.dispose();
        }
      }
    });
  }
}

/** Frente e verso de uma folha com posições e normais compartilhadas. */
function buildSheetMeshes(frontMat: Material, backMat: Material): { front: Mesh; back: Mesh; position: BufferAttribute } {
  const count = (SEGMENTS + 1) * 2;
  const position = new BufferAttribute(new Float32Array(count * 3), 3);
  const normal = new BufferAttribute(new Float32Array(count * 3), 3);
  const uvFront = new Float32Array(count * 2);
  const uvBack = new Float32Array(count * 2);
  for (let k = 0; k <= SEGMENTS; k++) {
    const u = k / SEGMENTS;
    // linha 0: topo da página (z = -BH/2, v = 0); linha 1: pé (v = 1)
    uvFront.set([u, 0, u, 1], k * 4);
    uvBack.set([1 - u, 0, 1 - u, 1], k * 4);
  }
  const index: number[] = [];
  for (let k = 0; k < SEGMENTS; k++) {
    const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
    index.push(a, b, c, b, d, c); // normal +Y com a folha deitada à direita
  }
  const make = (uv: Float32Array, mat: Material) => {
    const g = new BufferGeometry();
    g.setAttribute("position", position);
    g.setAttribute("normal", normal);
    g.setAttribute("uv", new BufferAttribute(uv, 2));
    g.setIndex(index);
    const m = new Mesh(g, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    m.frustumCulled = false;
    return m;
  };
  return { front: make(uvFront, frontMat), back: make(uvBack, backMat), position };
}
