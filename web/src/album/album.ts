/**
 * Seção Álbum: cena própria no mesmo renderizador da Coleção.
 *
 * Estados: fechado → aberto (com N folhas viradas) → inspecionando uma carta.
 * Clicar numa carta tira a carta 3D de verdade (mesma geometria e materiais
 * da Coleção) do bolso da página e a traz até a câmera; o bolso fica vazio
 * até ela voltar.
 */

import {
  AdditiveBlending,
  AmbientLight,
  CanvasTexture,
  DirectionalLight,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Texture,
} from "three";
import type { HudInsets } from "../app";
import { CARD_H, frameAroundHud } from "../core/layouts";
import { Spring, SPRINGS } from "../core/spring";
import { CARDS } from "../data/cards";
import { InputController, type DragMove, type DragStart, type Hit } from "../interaction/input";
import { Card } from "../scene/card";
import type { CardAssets } from "../scene/loader";
import { FOV, type Stage } from "../scene/stage";
import { AlbumBook, type BookHit } from "./book";

export interface AlbumState {
  open: boolean;
  turned: number;
  spreads: number;
  pages: { left: string; right: string };
  inspecting: string | null;
  canPrev: boolean;
  canNext: boolean;
}

export interface AlbumView {
  insets(): HudInsets;
  onAlbumState(state: AlbumState): void;
}

const MODEL_URL = `${import.meta.env.BASE_URL}models/album.glb`;
const UP = new Vector3(0, 1, 0);
const FLAT = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
const SPIN_RATE = 0.0088;
/** Altura do "bolso vazio" acima do papel (mundo). */
const POCKET_LIFT = 0.004;
/** Folga entre o verso da carta pousada e o bolso: nunca se cruzam. */
const LAND_GAP = 0.002;
const INSPECT_OPEN = { stiffness: 70, damping: 0.8 };
/** Volta sem overshoot: a mola não pode afundar a carta no papel. */
const INSPECT_RETURN = { stiffness: 70, damping: 1 };
const IDENTITY = new Quaternion();

interface Inspect {
  cardId: string;
  card: Card;
  holder: Group;
  progress: Spring;
  from: Vector3;
  fromScale: number;
  returning: boolean;
}

export class Album {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(FOV, 1, 0.05, 120);
  private readonly input: InputController;
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly cam = {
    tx: new Spring(0, SPRINGS.camera), ty: new Spring(0, SPRINGS.camera), tz: new Spring(0, SPRINGS.camera),
    dist: new Spring(14, SPRINGS.camera), elev: new Spring(0.95, SPRINGS.camera),
    px: new Spring(0, SPRINGS.soft), py: new Spring(0, SPRINGS.soft),
  };
  private zoom = 1;
  private active = false;
  private raf = 0;
  private lastT = 0;
  private lastState = "";
  private hover: BookHit | null = null;
  private readonly highlight: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly highlightOpacity = new Spring(0, SPRINGS.soft);
  private readonly pocket: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly veil: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private inspect: Inspect | null = null;
  private drag: { kind: "turn"; sheet: number; startX: number; dir: 1 | -1; lastX: number; v: number; t: number } | { kind: "spin" } | null = null;

  private constructor(
    private readonly stage: Stage,
    private readonly assets: CardAssets,
    private readonly view: AlbumView,
    readonly book: AlbumBook,
  ) {
    const s = this.scene;
    s.environment = stage.envTexture;
    s.environmentIntensity = 1;
    s.add(new AmbientLight(0xe9edff, 1.7));
    const key = new DirectionalLight(0xffffff, 1.45);
    key.position.set(-6, 14, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.radius = 10;
    key.shadow.blurSamples = 8;
    key.shadow.bias = -0.0003;
    key.shadow.normalBias = 0.02;
    const sc = key.shadow.camera;
    sc.left = -8; sc.right = 8; sc.top = 8; sc.bottom = -8; sc.near = 2; sc.far = 40;
    s.add(key, key.target);

    // Mesa invisível que só recebe a sombra do livro.
    const table = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ color: 0x010402, opacity: 0.42 }));
    table.rotation.x = -Math.PI / 2;
    table.position.y = -0.001;
    table.receiveShadow = true;
    s.add(table, book.group);

    // Destaque dourado da carta sob o cursor e bolso vazio da carta retirada.
    this.highlight = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({
      map: glowTexture(), color: 0xe0b764, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    this.highlight.visible = false;
    this.pocket = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial({ map: pocketTexture(), transparent: true }));
    this.pocket.visible = false;
    s.add(this.highlight, this.pocket);

    // Véu que escurece o livro durante a inspeção (fica atrás da carta).
    this.camera.add(
      (this.veil = new Mesh(new PlaneGeometry(400, 400), new MeshBasicMaterial({ color: 0x020503, transparent: true, opacity: 0, depthWrite: false }))),
    );
    this.veil.visible = false;
    s.add(this.camera);

    this.input = new InputController(stage.canvas, {
      pick: (x, y) => this.pickAt(x, y),
      hover: (hit, x, y) => this.onHover(hit, x, y),
      tap: (hit) => this.onTap(hit),
      doubleTap: (hit) => this.onDoubleTap(hit),
      dragStart: (hit, info) => this.onDragStart(hit, info),
      dragMove: (m) => this.onDragMove(m),
      dragEnd: (vx) => this.onDragEnd(vx),
      pinch: (scale) => this.setZoom(this.zoom / scale),
      wheel: (d) => this.setZoom(this.zoom * Math.exp(d * 0.0015)),
      activity: () => this.invalidate(),
    });
    this.input.enabled = false;
    this.snapCamera();
  }

  static async create(stage: Stage, assets: CardAssets, view: AlbumView, onProgress: (r: number) => void): Promise<Album> {
    const book = await AlbumBook.load(MODEL_URL, stage.maxAnisotropy, onProgress);
    const album = new Album(stage, assets, view, book);
    await stage.renderer.compileAsync(album.scene, album.camera);
    return album;
  }

  // ───────────────────────── ações ─────────────────────────

  setActive(active: boolean): void {
    this.active = active;
    this.input.enabled = active;
    if (active) {
      this.resize();
      this.invalidate();
    } else {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    }
  }

  toggleOpen(): void {
    if (this.inspect) return this.closeInspect();
    if (this.book.isOpen) this.book.close();
    else this.book.open();
    this.zoom = 1;
    this.invalidate();
  }

  next(): void {
    if (this.inspect) return;
    if (!this.book.isOpen) return this.toggleOpen();
    this.book.turnTo(this.book.turned + 1);
    this.invalidate();
  }

  prev(): void {
    if (this.inspect) return;
    if (!this.book.isOpen) return;
    if (this.book.turned === 0) this.book.close();
    else this.book.turnTo(this.book.turned - 1);
    this.invalidate();
  }

  /** Esc: fecha a inspeção, depois o livro. */
  back(): void {
    if (this.inspect) this.closeInspect();
    else if (this.book.isOpen) this.book.close();
    this.invalidate();
  }

  flipInspected(): void {
    this.inspect?.card.flip();
    this.invalidate();
  }

  get inspectedCardId(): string | null {
    return this.inspect && !this.inspect.returning ? this.inspect.cardId : null;
  }

  resize(): void {
    this.camera.aspect = this.stage.aspect;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  // ───────────────────────── inspeção ─────────────────────────

  private openInspect(pageId: string, slot: number, cardId: string): void {
    const pose = this.book.slotPose(pageId, slot);
    const data = CARDS.findIndex((c) => c.id === cardId);
    const mats = this.assets.materials.get(CARDS[data]?.node ?? "");
    if (!pose || data < 0 || !mats) return;
    const card = new Card(data, CARDS[data]!, this.assets.geometry, mats);
    card.flipPop = 0.2;
    const holder = new Group();
    holder.add(card.root);
    this.scene.add(holder);
    const fromScale = pose.height / CARD_H;
    // A carta parte e pousa com o verso logo acima do bolso (que fica sobre o
    // papel): sem isso ela atravessa o bolso no fim da volta e aparece
    // "cortada" por ele.
    const from = pose.center.clone().addScaledVector(UP, POCKET_LIFT + (this.cardThickness() / 2) * fromScale + LAND_GAP);
    this.inspect = { cardId, card, holder, progress: new Spring(0, INSPECT_OPEN), from, fromScale, returning: false };
    this.inspect.progress.target = 1;
    // Bolso vazio exatamente sobre o espaço impresso.
    this.pocket.position.copy(pose.center).addScaledVector(UP, POCKET_LIFT);
    this.pocket.quaternion.copy(FLAT);
    this.pocket.scale.set(pose.width * 1.01, pose.height * 1.01, 1);
    this.pocket.visible = true;
    this.highlightOpacity.target = 0;
    this.stage.canvas.style.cursor = "grab";
    this.invalidate();
  }

  closeInspect(): void {
    const ins = this.inspect;
    if (!ins || ins.returning) return;
    ins.returning = true;
    ins.card.resetOrientation();
    ins.progress.setConfig(INSPECT_RETURN);
    ins.progress.target = 0;
    this.invalidate();
  }

  private updateInspect(dt: number): boolean {
    const ins = this.inspect;
    if (!ins) {
      this.veil.visible = false;
      return false;
    }
    let moving = ins.progress.step(dt);
    moving = ins.card.update(dt) || moving;
    // Na ida a mola pode passar de 1 (pulo leve); abaixo de 0 nunca.
    const p = Math.max(0, Math.min(1.08, ins.progress.value));
    const e = smooth(Math.min(1, p));
    // Na volta, o giro livre converge para a carta reta junto com o voo: ela
    // pousa deitada mesmo se o giro (mola própria) ainda não terminou.
    if (ins.returning) ins.card.spin.quaternion.slerp(IDENTITY, 1 - e);
    // Pose de inspeção: de frente para a câmera, ocupando ~62% da altura livre.
    const d = (CARD_H / 2) / Math.tan((FOV * Math.PI) / 360) / 0.62;
    const fwd = new Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const to = this.camera.position.clone().addScaledVector(fwd, d);
    const pos = ins.from.clone().lerp(to, e).addScaledVector(UP, Math.sin(Math.PI * Math.min(1, p)) * 0.9);
    ins.holder.position.copy(pos);
    ins.holder.quaternion.copy(FLAT).slerp(this.camera.quaternion, e);
    ins.holder.scale.setScalar(ins.fromScale + (1 - ins.fromScale) * p);
    this.veil.visible = p > 0.01;
    this.veil.material.opacity = 0.62 * e;
    this.veil.position.set(0, 0, -(d + 2.5));
    if (ins.returning && ins.progress.isSettled() && ins.progress.value < 0.01) {
      ins.holder.removeFromParent();
      this.inspect = null;
      this.pocket.visible = false;
      this.veil.visible = false;
    }
    return moving || !!this.inspect;
  }

  private thickness = 0;
  /** Espessura da carta (mundo, escala 1), medida uma vez na geometria. */
  private cardThickness(): number {
    if (!this.thickness) {
      const g = this.assets.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      const size = g.boundingBox!.getSize(new Vector3());
      this.thickness = Math.min(size.x, size.y, size.z);
    }
    return this.thickness;
  }

  // ───────────────────────── câmera ─────────────────────────

  private cameraTargets(): void {
    const open = this.book.cover.target > Math.PI / 2;
    const focus = this.book.focusPoint(open);
    const hud = this.view.insets();
    const s = this.book.group.scale.x;
    // Caixa a enquadrar (vista quase de cima): aberto = duas páginas; fechado = capa.
    // Altura com folga: na vista inclinada a borda de baixo (mais perto) cresce.
    const frame = open ? { cx: 0, cy: 0, w: 0.48 * s, h: 0.39 * s } : { cx: 0, cy: 0, w: 0.26 * s, h: 0.36 * s };
    // O livro é largo e a perspectiva aumenta a borda de baixo: reserva
    // sempre a faixa inteira da HUD (sem descer entre os blocos dos cantos).
    const f = frameAroundHud(frame, this.stage.aspect, FOV, { full: hud.full, compact: null, column: 0 });
    const c = this.cam;
    const elev = open ? 1.34 : 1.0; // rad acima do horizonte (aberto: quase de cima, páginas legíveis)
    // Desloca o alvo nos eixos da tela (direita = +X; "para cima" da câmera
    // inclinada = (0, cos, -sen)) para centralizar o livro na área livre da HUD.
    const k = this.zoom * (open ? 0.9 : 1.12);
    const upY = Math.cos(elev), upZ = -Math.sin(elev);
    c.tx.target = focus.x + f.offsetX * k;
    c.ty.target = focus.y + f.offsetY * k * upY;
    c.tz.target = focus.z + f.offsetY * k * upZ;
    c.dist.target = f.distance * k;
    c.elev.target = elev;
  }

  private applyCamera(dt: number): boolean {
    this.cameraTargets();
    let moving = false;
    for (const sp of Object.values(this.cam)) moving = sp.step(dt) || moving;
    const c = this.cam;
    const el = c.elev.value;
    const target = new Vector3(c.tx.value, c.ty.value, c.tz.value);
    // Paralaxe sutil: vista quase de cima amplifica deslocamentos laterais.
    const dir = new Vector3(c.px.value * 0.018, Math.sin(el), Math.cos(el) + c.py.value * 0.012).normalize();
    this.camera.position.copy(target).addScaledVector(dir, c.dist.value);
    this.camera.lookAt(target);
    return moving;
  }

  private snapCamera(): void {
    this.cameraTargets();
    for (const sp of Object.values(this.cam)) sp.jump(sp.target);
    this.applyCamera(0);
  }

  private setZoom(z: number): void {
    if (this.inspect) return;
    this.zoom = Math.max(0.55, Math.min(1.6, z));
    this.invalidate();
  }

  // ───────────────────────── laço ─────────────────────────

  invalidate(): void {
    if (this.raf || !this.active) return;
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (t: number): void => {
    this.raf = 0;
    const dt = Math.min(0.05, Math.max(0, (t - this.lastT) / 1000));
    this.lastT = t;
    let moving = this.book.update(dt);
    moving = this.applyCamera(dt) || moving;
    moving = this.updateHighlight(dt) || moving;
    moving = this.updateInspect(dt) || moving;
    this.stage.renderer.render(this.scene, this.camera);
    this.emitState();
    if (moving || this.drag) this.raf = requestAnimationFrame(this.frame);
  };

  private emitState(): void {
    const state: AlbumState = {
      open: this.book.isOpen,
      turned: this.book.turned,
      spreads: this.book.spreads,
      pages: this.book.spreadPages(),
      inspecting: this.inspectedCardId,
      canPrev: this.book.isOpen && !this.inspect,
      canNext: !this.inspect && (!this.book.isOpen || this.book.turned < this.book.sheets.length),
    };
    const key = JSON.stringify(state);
    if (key === this.lastState) return;
    this.lastState = key;
    this.view.onAlbumState(state);
  }

  // ───────────────────────── gestos ─────────────────────────

  private setNdc(x: number, y: number): void {
    this.ndc.set((x / this.stage.width) * 2 - 1, -(y / this.stage.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
  }

  /** O `Hit` do controle de gestos só sinaliza "há algo sob o ponteiro";
   *  o que exatamente (página, carta) fica em `lastPick`. */
  private pickAt(x: number, y: number): Hit | null {
    this.setNdc(x, y);
    if (this.inspect) {
      const hit = this.raycaster.intersectObject(this.inspect.card.mesh, false)[0];
      return hit ? { cardId: -2 } : null;
    }
    const b = this.book.pick(this.raycaster);
    this.lastPick = b;
    return b ? { cardId: -1 } : null;
  }

  private lastPick: BookHit | null = null;

  /** Cartas só são clicáveis com o livro aberto e as folhas paradas. */
  private canPickCards(): boolean {
    return this.book.isOpen && this.book.isSettled && !this.inspect;
  }

  private onHover(hit: Hit | null, x: number, y: number): void {
    const b = hit && !this.inspect ? this.lastPick : null;
    this.hover = b;
    const overCard = !!(b?.cardId && this.canPickCards());
    const overBook = !!b && !this.book.isOpen;
    this.book.hoverLift.target = overBook ? 0.06 : 0;
    this.stage.canvas.style.cursor = this.inspect ? (hit ? "grab" : "default") : overCard || overBook ? "pointer" : "default";
    this.highlightOpacity.target = overCard ? 0.9 : 0;
    if (overCard && b?.page !== undefined && b.slot !== undefined) {
      const pose = this.book.slotPose(b.page, b.slot);
      if (pose) {
        this.highlight.position.copy(pose.center).addScaledVector(UP, 0.006);
        this.highlight.quaternion.copy(FLAT);
        this.highlight.scale.set(pose.width * 1.3, pose.height * 1.22, 1);
      }
    }
    const inside = Number.isFinite(x) && Number.isFinite(y);
    const fine = matchMedia("(pointer: fine)").matches && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.cam.px.target = inside && fine ? (x / this.stage.width) * 2 - 1 : 0;
    this.cam.py.target = inside && fine ? (y / this.stage.height) * 2 - 1 : 0;
    this.invalidate();
  }

  private updateHighlight(dt: number): boolean {
    const moving = this.highlightOpacity.step(dt);
    this.highlight.material.opacity = this.highlightOpacity.value;
    this.highlight.visible = this.highlightOpacity.value > 0.004;
    return moving;
  }

  private onTap(hit: Hit | null): void {
    if (this.inspect) {
      if (!hit) this.closeInspect();
      return;
    }
    const b = hit ? this.lastPick : null;
    if (!this.book.isOpen) {
      if (b) this.toggleOpen();
      return;
    }
    if (b?.cardId && b.page && b.slot !== undefined && this.canPickCards()) this.openInspect(b.page, b.slot, b.cardId);
  }

  private onDoubleTap(hit: Hit | null): void {
    if (this.inspect && hit) this.flipInspected();
  }

  private onDragStart(hit: Hit | null, info: DragStart): boolean {
    if (this.inspect) {
      if (this.inspect.returning) return false;
      this.inspect.card.held = true;
      this.drag = { kind: "spin" };
      this.stage.canvas.style.cursor = "grabbing";
      return true;
    }
    const b = hit ? this.lastPick : null;
    if (!this.book.isOpen || !b || b.kind !== "page" || !this.book.isSettled) return false;
    // Direita: vira para frente a próxima folha; esquerda: devolve a última.
    const { right, left } = this.book.spreadPages();
    if (b.page === right && this.book.turned < this.book.sheets.length) {
      this.drag = { kind: "turn", sheet: this.book.turned, startX: info.x, dir: 1, lastX: info.x, v: 0, t: performance.now() };
    } else if (b.page === left && this.book.turned > 0) {
      this.drag = { kind: "turn", sheet: this.book.turned - 1, startX: info.x, dir: -1, lastX: info.x, v: 0, t: performance.now() };
    } else return false;
    this.highlightOpacity.target = 0;
    this.stage.canvas.style.cursor = "grabbing";
    return true;
  }

  private onDragMove(m: DragMove): void {
    const d = this.drag;
    if (!d) return;
    if (d.kind === "spin" && this.inspect) {
      const s = this.inspect.card.s;
      s.yaw.target += m.dx * SPIN_RATE;
      s.pitch.target += m.dy * SPIN_RATE;
    } else if (d.kind === "turn") {
      const span = this.stage.width * 0.42;
      const delta = (d.startX - m.x) / span; // arrastar para a esquerda = virar
      const progress = d.dir === 1 ? delta : 1 + delta;
      this.book.dragSheet(d.sheet, progress);
      const now = performance.now();
      d.v = d.v * 0.6 + (((d.lastX - m.x) / span) / Math.max(0.008, (now - d.t) / 1000)) * 0.4;
      d.lastX = m.x;
      d.t = now;
    }
    this.invalidate();
  }

  private onDragEnd(vx: number): void {
    const d = this.drag;
    this.drag = null;
    this.stage.canvas.style.cursor = "default";
    if (!d) return;
    if (d.kind === "spin" && this.inspect) {
      const c = this.inspect.card;
      c.held = false;
      c.spinVelocity.yaw = Math.max(-26, Math.min(26, vx * SPIN_RATE));
      c.onSpinRest = null;
    } else if (d.kind === "turn") {
      this.book.releaseSheet(d.sheet, d.v);
    }
    this.invalidate();
  }

  dispose(): void {
    this.setActive(false);
    this.input.dispose();
    this.book.dispose();
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

let glow: Texture | null = null;
function glowTexture(): Texture {
  if (glow) return glow;
  const c = document.createElement("canvas");
  c.width = 256; c.height = 340;
  const g = c.getContext("2d")!;
  // Anel: brilho só em volta da carta, sem lavar a arte impressa.
  g.filter = "blur(14px)";
  g.fillStyle = "#fff";
  g.beginPath();
  g.roundRect(34, 34, 188, 272, 18);
  g.fill();
  g.globalCompositeOperation = "destination-out";
  g.filter = "blur(4px)";
  g.beginPath();
  g.roundRect(48, 46, 160, 248, 10);
  g.fill();
  glow = new CanvasTexture(c);
  glow.colorSpace = SRGBColorSpace;
  return glow;
}

/** Bolso vazio: o papel do álbum com a sombra interna de onde a carta saiu. */
function pocketTexture(): Texture {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 344;
  const g = c.getContext("2d")!;
  g.fillStyle = "#d8c393";
  g.beginPath();
  g.roundRect(0, 0, 256, 344, 14);
  g.fill();
  const inner = g.createLinearGradient(0, 0, 0, 344);
  inner.addColorStop(0, "rgba(70,48,18,0.30)");
  inner.addColorStop(0.18, "rgba(70,48,18,0.06)");
  inner.addColorStop(1, "rgba(70,48,18,0.12)");
  g.fillStyle = inner;
  g.fill();
  g.strokeStyle = "rgba(122,94,46,0.55)";
  g.setLineDash([10, 8]);
  g.lineWidth = 3;
  g.beginPath();
  g.roundRect(10, 10, 236, 324, 10);
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}
