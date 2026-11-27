/**
 * Uma carta na cena. Hierarquia:
 *   root  — posição, escala, inclinação do cursor e giro no plano (layout)
 *   ├─ glow — halo dourado de seleção (sempre atrás, não gira com a carta)
 *   └─ spin — rotação livre do usuário (yaw/pitch/roll) + flip
 *        └─ mesh — geometria compartilhada, materiais desta carta
 *
 * Todo canal é uma mola: a carta nunca "teleporta", e qualquer gesto pode
 * interromper qualquer animação mantendo a velocidade.
 */

import {
  AdditiveBlending,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Texture,
} from "three";
import { CARD_H, CARD_W } from "../core/layouts";
import { SPRINGS, SpringSet } from "../core/spring";
import type { CardData } from "../data/cards";
import type { CardMaterials } from "./loader";

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const qa = new Quaternion(), qb = new Quaternion(), qc = new Quaternion(), qd = new Quaternion();
const tmpV = new Vector3(), tmpN = new Vector3(), tmpQ = new Quaternion();

/** Atrito da rotação livre (1/s): quanto maior, mais cedo a carta para. */
const SPIN_FRICTION = 2.4;
const FLIP_POP = 0.34;

let glowTexture: Texture | null = null;
function getGlowTexture(): Texture {
  if (glowTexture) return glowTexture;
  const w = 256, h = 340, pad = 46;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  g.filter = "blur(18px)";
  g.fillStyle = "#ffffff";
  g.beginPath();
  g.roundRect(pad, pad, w - pad * 2, h - pad * 2, 18);
  g.fill();
  glowTexture = new CanvasTexture(c);
  glowTexture.colorSpace = SRGBColorSpace;
  return glowTexture;
}

export class Card {
  readonly root = new Group();
  readonly spin = new Group();
  readonly mesh: Mesh;
  readonly glow: Mesh<PlaneGeometry, MeshBasicMaterial>;

  readonly m = new SpringSet({
    px: [0, SPRINGS.position],
    py: [0, SPRINGS.position],
    pz: [0, SPRINGS.position],
    scale: [1, SPRINGS.position],
    rz: [0, SPRINGS.rotation],
    yaw: [0, SPRINGS.rotation],
    pitch: [0, SPRINGS.rotation],
    roll: [0, SPRINGS.rotation],
    flip: [0, SPRINGS.flip],
    tiltX: [0, SPRINGS.tilt],
    tiltY: [0, SPRINGS.tilt],
    lift: [0, SPRINGS.position],
    glow: [0, SPRINGS.soft],
    dim: [1, SPRINGS.soft],
  });

  /** Altura do "pulo" no meio do flip (0 com reduced-motion). */
  flipPop = FLIP_POP;
  private readonly faces: { color: { setScalar(v: number): unknown } }[];

  /** Número de meias-voltas do flip (par = frente). */
  flips = 0;
  /** Velocidade angular livre (rad/s) aplicada aos alvos de yaw/pitch. */
  readonly spinVelocity = { yaw: 0, pitch: 0 };
  /** Rotação livre segurada pelo usuário (sem inércia enquanto arrasta). */
  held = false;
  /** Chamado quando a rotação livre perde a inércia. */
  onSpinRest: (() => void) | null = null;

  constructor(
    readonly id: number,
    readonly data: CardData,
    geometry: BufferGeometry,
    materials: CardMaterials,
  ) {
    this.mesh = new Mesh(geometry, [materials.front, materials.back, materials.edge]);
    this.faces = [materials.front, materials.back];
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.userData.cardId = id;
    this.mesh.name = data.node;

    this.glow = new Mesh(
      new PlaneGeometry(CARD_W * 1.3, CARD_H * 1.22),
      new MeshBasicMaterial({
        map: getGlowTexture(),
        color: 0xd9ad5b,
        transparent: true,
        opacity: 0,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    this.glow.position.z = -0.05;
    this.glow.renderOrder = -1;
    this.glow.visible = false;

    this.spin.add(this.mesh);
    this.root.add(this.glow, this.spin);
    this.root.name = `card:${data.id}`;
  }

  get s() {
    return this.m.s;
  }

  /** Multiplicador de luminância (profundidade na pilha). */
  setDim(value: number): void {
    this.s.dim.target = value;
  }

  flip(): void {
    this.flips += 1;
    this.s.flip.target = this.flips * Math.PI;
  }

  /** Para a inércia e alinha à face mais próxima (frente ou verso), em pé. */
  settleToFace(): void {
    this.spinVelocity.yaw = this.spinVelocity.pitch = 0;
    const s = this.s;
    const total = s.yaw.target + s.flip.target;
    const nearest = Math.round(total / Math.PI) * Math.PI;
    s.yaw.target = nearest - s.flip.target;
    s.pitch.target = Math.round(s.pitch.target / (2 * Math.PI)) * 2 * Math.PI;
    s.roll.target = Math.round(s.roll.target / (2 * Math.PI)) * 2 * Math.PI;
  }

  /** Volta ao estado de fábrica: frente, sem rotação livre, pelo caminho mais curto. */
  resetOrientation(): void {
    this.spinVelocity.yaw = this.spinVelocity.pitch = 0;
    const s = this.s;
    const wrap = (v: number) => Math.round(v / (2 * Math.PI)) * 2 * Math.PI;
    const total = s.yaw.target + s.flip.target;
    // Mantém o giro contínuo: termina a volta em vez de "desenrolar" várias.
    s.yaw.target = wrap(total) - s.flip.target;
    this.flips = Math.round(s.flip.target / Math.PI);
    s.pitch.target = wrap(s.pitch.target);
    s.roll.target = wrap(s.roll.target);
  }

  /** Remove voltas inteiras acumuladas sem efeito visual (evita números enormes). */
  normalizeTurns(): void {
    const s = this.s;
    const TAU = 2 * Math.PI;
    for (const ch of [s.yaw, s.pitch, s.roll]) {
      if (!ch.isSettled()) continue;
      const k = Math.round(ch.target / TAU);
      if (k !== 0) { ch.value -= k * TAU; ch.target -= k * TAU; }
    }
    if (s.flip.isSettled() && Math.abs(this.flips) >= 2) {
      const k = Math.trunc(this.flips / 2);
      this.flips -= 2 * k;
      s.flip.value -= k * TAU; s.flip.target -= k * TAU;
    }
  }

  /** Avança a física. Retorna `true` se ainda houver movimento. */
  update(dt: number): boolean {
    const s = this.s;
    let moving = false;

    if (!this.held && (this.spinVelocity.yaw !== 0 || this.spinVelocity.pitch !== 0)) {
      s.yaw.target += this.spinVelocity.yaw * dt;
      s.pitch.target += this.spinVelocity.pitch * dt;
      const decay = Math.exp(-SPIN_FRICTION * dt);
      this.spinVelocity.yaw *= decay;
      this.spinVelocity.pitch *= decay;
      const speed = Math.hypot(this.spinVelocity.yaw, this.spinVelocity.pitch);
      if (this.onSpinRest && speed < 3) {
        // Projeta onde a inércia pararia (∫v·e^(-kt) = v/k) e pousa na face
        // mais próxima desse ponto: a mola termina o giro sem correção brusca.
        s.yaw.target += this.spinVelocity.yaw / SPIN_FRICTION;
        s.pitch.target += this.spinVelocity.pitch / SPIN_FRICTION;
        this.spinVelocity.yaw = this.spinVelocity.pitch = 0;
        this.onSpinRest();
      } else if (speed < 0.12) {
        this.spinVelocity.yaw = this.spinVelocity.pitch = 0;
      }
      moving = true;
    }

    moving = this.m.step(dt) || moving;

    // Pulo do flip: a carta sai da mesa no meio da virada e volta.
    const remaining = Math.abs(s.flip.target - s.flip.value);
    const p = 1 - Math.min(1, remaining / Math.PI);
    const pop = remaining > 1e-3 ? Math.sin(p * Math.PI) * this.flipPop : 0;

    this.root.position.set(s.px.value, s.py.value, s.pz.value + s.lift.value + pop);
    this.root.scale.setScalar(s.scale.value);
    qa.setFromAxisAngle(X, s.tiltX.value);
    qb.setFromAxisAngle(Y, s.tiltY.value);
    qc.setFromAxisAngle(Z, s.rz.value);
    this.root.quaternion.copy(qa).multiply(qb).multiply(qc);

    qa.setFromAxisAngle(Y, s.yaw.value);
    qb.setFromAxisAngle(X, s.pitch.value);
    qc.setFromAxisAngle(Z, s.roll.value);
    qd.setFromAxisAngle(Y, s.flip.value);
    this.spin.quaternion.copy(qa).multiply(qb).multiply(qc).multiply(qd);

    const d = s.dim.value;
    for (const f of this.faces) f.color.setScalar(d);

    const g = s.glow.value;
    this.glow.material.opacity = g;
    this.glow.visible = g > 0.004;
    return moving;
  }

  /** A frente está voltada para a câmera? */
  isFrontFacing(cameraPosition: Vector3): boolean {
    this.mesh.getWorldQuaternion(tmpQ);
    tmpN.copy(Z).applyQuaternion(tmpQ);
    this.mesh.getWorldPosition(tmpV);
    return tmpN.dot(tmpV.subVectors(cameraPosition, tmpV)) > 0;
  }
}
