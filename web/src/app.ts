/**
 * Orquestra a experiência: estado (modo, ordem, seleção, zoom), tradução dos
 * gestos em intenções e, a cada quadro, os alvos das molas de cada carta e da
 * câmera. O laço só roda enquanto há movimento: parado, não gasta GPU.
 */

import { Plane, Raycaster, Vector2, Vector3 } from "three";
import {
  CARD_H,
  CARD_W,
  computeLayout,
  frameAroundHud,
  nearestSlot,
  STACK,
  type Insets,
  type Layout,
  type Pose,
  type ViewMode,
} from "./core/layouts";
import { bringToFront, cycle, moveTo, sameOrder, sendToBack } from "./core/order";
import { SPRINGS, type SpringConfig } from "./core/spring";
import { CARDS } from "./data/cards";
import { InputController, type DragMove, type DragStart, type Hit } from "./interaction/input";
import { Card } from "./scene/card";
import type { CardAssets } from "./scene/loader";
import { FOV, Stage } from "./scene/stage";

export interface HudInsets {
  full: Insets;
  compact: Insets | null;
  /** Fração da largura livre no centro, entre os blocos dos cantos. */
  column: number;
}

export interface AppView {
  /** Áreas ocupadas pela HUD, em fração da tela. */
  insets(): HudInsets;
  onState(state: AppState): void;
}

export interface AppState {
  mode: ViewMode;
  selected: number;
  order: readonly number[];
  showingBack: boolean;
  zoom: number;
  canZoomIn: boolean;
  canZoomOut: boolean;
}

interface RouteStep {
  until: number;
  pose: Partial<Pose>;
}

type Drag =
  | { kind: "move"; card: Card; planeZ: number; offset: Vector2; started: number; lastX: number; lastY: number; vx: number; vy: number }
  | { kind: "spin"; card: Card };

const ZOOM_MIN = 0.32;
const ZOOM_MAX = 2.4;
const SPIN_RATE = 0.0088; // rad por pixel
const DRAG_SPRING: SpringConfig = { stiffness: 1400, damping: 0.95 };
const MODE_STAGGER = 0.05;
/** Queda de entrada: altura acima do layout (mundo; carta = 1,4 de altura),
 *  degrau extra por carta, aproximação da câmera, giro e cadência. */
const ENTRANCE = { drop: 5.2, dropStep: 0.18, depth: 1.1, spin: 0.34, delay: 0.05, stagger: 0.085 } as const;
const FOCUS_DELAY_MS = 300;

export class App {
  readonly stage: Stage;
  readonly cards: Card[] = [];
  private readonly input: InputController;

  mode: ViewMode = "stack";
  private lastNonFocus: Exclude<ViewMode, "focus"> = "stack";
  private prevMode: ViewMode = "stack";
  private modeChangedAt = -Infinity;
  order: number[];
  private readonly initialOrder: number[];
  selected = 0;
  private hovered: number | null = null;
  private hoverLocal = new Vector2();
  private zoom = 1;
  private pan = new Vector2();
  private drag: Drag | null = null;
  private readonly routes = new Map<number, RouteStep[]>();
  /** Cartas esperando fora da tela pela queda de entrada. */
  private entranceHeld = false;
  private focusTimer: number | null = null;
  private reducedMotion: boolean;
  private finePointer: boolean;

  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly plane = new Plane(new Vector3(0, 0, 1), 0);
  private readonly tmp = new Vector3();

  private raf = 0;
  private active = true;
  private lastT = 0;
  private now = 0;
  private lastState = "";
  private framesRendered = 0;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly view: AppView,
    assets: CardAssets,
    stage: Stage,
  ) {
    this.stage = stage;
    this.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.finePointer = matchMedia("(pointer: fine)").matches;

    CARDS.forEach((data, id) => {
      const mats = assets.materials.get(data.node);
      if (!mats) throw new Error(`Materiais ausentes: ${data.node}`);
      const card = new Card(id, data, assets.geometry, mats);
      if (this.reducedMotion) card.flipPop = 0;
      this.cards.push(card);
      this.stage.cards.add(card.root);
    });
    this.order = this.cards.map((c) => c.id);
    this.initialOrder = [...this.order];
    this.selected = this.order[0] ?? 0;

    this.input = new InputController(canvas, {
      pick: (x, y) => this.pick(x, y),
      hover: (hit, x, y) => this.onHover(hit, x, y),
      tap: (hit) => this.onTap(hit),
      doubleTap: (hit) => this.onDoubleTap(hit),
      dragStart: (hit, info) => this.onDragStart(hit, info),
      dragMove: (m) => this.onDragMove(m),
      dragEnd: (vx, vy) => this.onDragEnd(vx, vy),
      pinch: (scale, rot) => this.onPinch(scale, rot),
      wheel: (d) => this.onWheel(d),
      activity: () => this.invalidate(),
    });

    // As cartas nascem fora da tela, acima do quadro, e ficam lá (paradas,
    // sem gastar quadros) até playEntrance(): nada aparece no lugar final
    // enquanto a abertura se dissolve.
    this.entranceHeld = !this.reducedMotion;
    this.snapToLayout();
    this.invalidate();
  }

  /** Pose de espera da entrada: acima do quadro, mais perto da câmera e girada. */
  private entranceHold(pose: Pose, k: number): Partial<Pose> {
    const rank = this.order.length - 1 - k; // a do fundo cai primeiro
    return {
      y: pose.y + ENTRANCE.drop + rank * ENTRANCE.dropStep,
      z: pose.z + ENTRANCE.depth,
      rz: pose.rz + (rank % 2 ? ENTRANCE.spin : -ENTRANCE.spin * 0.85),
    };
  }

  /**
   * Entrada: as cartas caem de fora da tela, uma a uma, de trás para a frente,
   * e montam o layout atual. Cada carta espera acima do quadro (roteiro com
   * prazo) e solta na sua vez; a mola de posição faz o pouso com leve quique.
   */
  playEntrance(): void {
    if (!this.entranceHeld) return;
    this.entranceHeld = false;
    const layout = this.layoutFor(this.mode);
    const n = this.order.length;
    this.order.forEach((id, k) => {
      // Mantém a espera por um roteiro com prazo; a carta solta na sua vez.
      const rank = n - 1 - k;
      const hold = this.entranceHold(layout.poses[id]!, k);
      this.routes.set(id, [{ until: this.now + ENTRANCE.delay + rank * ENTRANCE.stagger, pose: hold }]);
    });
    this.invalidate();
  }

  // ───────────────────────────── ações públicas ─────────────────────────────

  setMode(mode: ViewMode): void {
    if (mode === this.mode) return;
    this.cancelFocusTimer();
    const leaving = this.mode;
    if (leaving === "focus") this.cards[this.selected]?.settleToFace();
    if (mode !== "focus") this.lastNonFocus = mode;
    this.prevMode = leaving;
    this.mode = mode;
    this.modeChangedAt = this.now;
    this.zoom = 1;
    this.pan.set(0, 0);
    this.routes.clear();
    this.invalidate();
  }

  focus(id = this.selected): void {
    this.selected = id;
    if (this.mode === "focus") {
      this.modeChangedAt = this.now;
      this.invalidate();
      return;
    }
    this.setMode("focus");
  }

  exitFocus(): void {
    if (this.mode === "focus") this.setMode(this.lastNonFocus);
  }

  select(id: number): void {
    if (this.mode === "focus" && id !== this.selected) {
      this.cards[this.selected]?.settleToFace();
      this.modeChangedAt = this.now;
    }
    this.selected = id;
    this.invalidate();
  }

  selectRelative(delta: number): void {
    this.select(cycle(this.order, this.selected, delta));
  }

  flip(id = this.selected): void {
    this.cards[id]?.flip();
    this.invalidate();
  }

  /** Gira a carta selecionada por passos (teclado). */
  rotateBy(yaw: number, pitch: number): void {
    const c = this.cards[this.selected];
    if (!c) return;
    c.s.yaw.target += yaw;
    c.s.pitch.target += pitch;
    this.invalidate();
  }

  /** Manda a carta da frente para o fim (topo da pilha → fundo). */
  sendFrontToBack(): void {
    const id = this.order[0];
    if (id === undefined || this.order.length < 2) return;
    this.reorderWithRoute(id, "back");
  }

  /** Traz a carta selecionada para a frente das demais. */
  bringSelectedToFront(): void {
    if (this.order[0] === this.selected) return;
    this.reorderWithRoute(this.selected, "front");
  }

  zoomBy(factor: number): void {
    this.setZoom(this.zoom * factor);
  }

  reset(): void {
    this.cancelFocusTimer();
    this.routes.clear();
    this.order = [...this.initialOrder];
    for (const c of this.cards) c.resetOrientation();
    this.selected = this.order[0] ?? 0;
    this.zoom = 1;
    this.pan.set(0, 0);
    if (this.mode !== "stack") this.setMode("stack");
    this.lastNonFocus = "stack";
    this.invalidate();
  }

  /** Liga/desliga a Coleção (o Álbum usa o mesmo canvas e renderizador). */
  setActive(active: boolean): void {
    this.active = active;
    this.input.enabled = active;
    if (!active) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.hovered = null;
    } else {
      this.view.insets(); // força nova medição na volta
      this.invalidate();
    }
  }

  get isActive(): boolean {
    return this.active;
  }

  resize(width: number, height: number): void {
    this.stage.resize(width, height);
    this.invalidate();
  }

  // ───────────────────────────── laço de quadros ─────────────────────────────

  invalidate(): void {
    if (this.raf || !this.active) return;
    this.lastT = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  private frame = (t: number): void => {
    this.raf = 0;
    const dt = Math.min(0.05, Math.max(0, (t - this.lastT) / 1000));
    this.lastT = t;
    this.now += dt;

    const layout = this.layoutFor(this.mode);
    const prevLayout = this.now - this.modeChangedAt < MODE_STAGGER * this.cards.length ? this.layoutFor(this.prevMode) : null;
    let moving = this.applyTargets(layout, prevLayout);
    moving = this.updateCamera(layout) || moving;
    for (const c of this.cards) moving = c.update(dt) || moving;
    moving = this.stage.updateCamera(dt) || moving;

    this.stage.render();
    this.framesRendered++;
    this.emitState();

    if (moving || this.routes.size > 0 || prevLayout || this.drag) {
      this.raf = requestAnimationFrame(this.frame);
    } else {
      for (const c of this.cards) c.normalizeTurns();
    }
  };

  get frames(): number {
    return this.framesRendered;
  }

  private layoutFor(mode: ViewMode): Layout {
    return computeLayout({ mode, order: this.order, focusId: this.selected, aspect: this.stage.aspect });
  }

  /** Define os alvos de todas as molas. Retorna `true` se algo ainda depende do tempo. */
  private applyTargets(layout: Layout, prevLayout: Layout | null): boolean {
    const tiltOn = this.finePointer && !this.reducedMotion;
    let pending = false;

    this.order.forEach((id, k) => {
      const card = this.cards[id]!;
      const s = card.s;
      const stagger = this.reducedMotion ? 0 : k * MODE_STAGGER;
      const usePrev = prevLayout && this.now - this.modeChangedAt < stagger;
      const base = (usePrev ? prevLayout.poses[id] : layout.poses[id])!;
      if (usePrev) pending = true;

      // Roteiro ativo (reordenação da pilha) sobrepõe o layout por etapas.
      let pose: Pose = { ...base };
      if (this.entranceHeld) Object.assign(pose, this.entranceHold(base, k));
      const route = this.routes.get(id);
      if (route) {
        while (route.length && route[0]!.until <= this.now) route.shift();
        if (route.length) Object.assign(pose, route[0]!.pose);
        else this.routes.delete(id);
      }

      const dragging = this.drag?.card === card;
      const isHover = this.hovered === id && !this.drag && !this.input.isDragging;
      const selected = this.selected === id;

      // Posição
      if (!(dragging && this.drag?.kind === "move")) {
        s.px.target = pose.x;
        s.py.target = pose.y;
        s.pz.target = pose.z;
      }
      s.rz.target = pose.rz;

      // Elevação, escala e inclinação por modo
      let lift = 0, scale = pose.scale, tiltX = 0, tiltY = 0;
      if (isHover) {
        if (this.mode === "fan") {
          const up = 0.3;
          s.px.target += -Math.sin(pose.rz) * up;
          s.py.target += Math.cos(pose.rz) * up;
          lift = 0.16;
          scale *= 1.04;
        } else if (this.mode === "gallery") {
          lift = 0.2;
          scale *= 1.03;
        } else if (this.mode === "stack") {
          lift = k === 0 ? 0.14 : Math.abs(STACK.dz) * 0.35;
        }
        if (tiltOn) {
          const amp = this.mode === "focus" ? 0.5 : 1;
          tiltY = this.hoverLocal.x * 0.2 * amp;
          tiltX = -this.hoverLocal.y * 0.16 * amp;
        }
      }
      if (dragging && this.drag?.kind === "move") {
        scale *= 1.05;
        if (tiltOn || !this.finePointer) {
          tiltY = clamp(this.drag.vx * 0.00045, -0.32, 0.32);
          tiltX = clamp(-this.drag.vy * 0.00045, -0.32, 0.32);
        }
      }
      s.lift.target = lift;
      s.scale.target = scale;
      s.tiltX.target = tiltX;
      s.tiltY.target = tiltY;

      // Halo de seleção e manipulação
      s.glow.target = dragging ? 0.6 : selected && this.mode !== "focus" ? 0.26 : 0;

      // Profundidade: cartas mais ao fundo da pilha ficam levemente mais escuras
      const dim = this.mode === "stack" ? 1 - Math.min(k * 0.075, 0.32) : this.mode === "focus" && id !== this.selected ? 0.55 : 1;
      card.setDim(dim);
    });

    return pending;
  }

  private updateCamera(layout: Layout): boolean {
    const f = frameAroundHud(layout.frame, this.stage.aspect, FOV, this.view.insets());
    if (this.zoom >= 0.999) this.pan.multiplyScalar(0.85);
    const cam = this.stage.cam;
    cam.distance.target = f.distance * this.zoom;
    cam.tx.target = f.offsetX * this.zoom + this.pan.x;
    cam.ty.target = f.offsetY * this.zoom + this.pan.y;
    return this.zoom >= 0.999 && this.pan.lengthSq() > 1e-6;
  }

  private snapToLayout(): void {
    const layout = this.layoutFor(this.mode);
    this.applyTargets(layout, null);
    for (const c of this.cards) for (const s of Object.values(c.s)) s.jump(s.target);
    this.updateCamera(layout);
    for (const s of Object.values(this.stage.cam)) s.jump(s.target);
    this.stage.updateCamera(0);
  }

  private emitState(): void {
    const card = this.cards[this.selected];
    const state: AppState = {
      mode: this.mode,
      selected: this.selected,
      order: this.order,
      showingBack: card ? !card.isFrontFacing(this.stage.camera.position) : false,
      zoom: this.zoom,
      canZoomIn: this.zoom > ZOOM_MIN + 1e-3,
      canZoomOut: this.zoom < ZOOM_MAX - 1e-3,
    };
    const key = JSON.stringify(state);
    if (key === this.lastState) return;
    this.lastState = key;
    this.view.onState(state);
  }

  // ───────────────────────────── reordenação ─────────────────────────────

  private reorderWithRoute(id: number, to: "front" | "back", fromDrag = false): void {
    const card = this.cards[id]!;
    const next = to === "back" ? sendToBack(this.order, id) : bringToFront(this.order, id);
    if (sameOrder(next, this.order)) return;

    if (this.mode === "stack" && !this.reducedMotion) {
      const before = this.layoutFor("stack");
      this.order = next;
      const after = this.layoutFor("stack");
      const from = before.poses[id]!, dest = after.poses[id]!;
      const frontZ = after.poses[next[0]!]!.z;
      const dir = to === "back" ? 1 : -1;
      // Sai pela lateral sem atravessar as outras, troca de profundidade, entra.
      const out = fromDrag
        ? { x: card.s.px.value + Math.sign(card.s.px.value - from.x || dir) * 0.12, y: card.s.py.value }
        : { x: from.x + dir * CARD_W * 1.08, y: from.y + 0.12 };
      const t = this.now;
      const tOut = fromDrag ? 0.06 : 0.22;
      this.routes.set(id, [
        { until: t + tOut, pose: { ...out, z: Math.max(from.z, frontZ) + 0.3, rz: dir * 0.14 } },
        { until: t + tOut + 0.24, pose: { ...out, z: (to === "back" ? dest.z - 0.1 : frontZ + 0.3), rz: dir * 0.08 } },
      ]);
    } else {
      this.order = next;
      if (this.mode === "fan") {
        // No leque, a carta passa por cima das vizinhas.
        this.routes.set(id, [{ until: this.now + 0.3, pose: { z: 0.4 } }]);
      }
    }
    if (to === "front") this.selected = id;
    else if (this.selected === id) this.selected = this.order[0] ?? id;
    this.invalidate();
  }

  // ───────────────────────────── gestos ─────────────────────────────

  private pick(x: number, y: number): Hit | null {
    this.setNdc(x, y);
    this.raycaster.setFromCamera(this.ndc, this.stage.camera);
    const hits = this.raycaster.intersectObjects(this.cards.map((c) => c.mesh), false);
    const first = hits[0];
    if (!first) return null;
    const id = first.object.userData.cardId as number;
    const card = this.cards[id]!;
    // Coordenadas locais normalizadas (-1..1) para a inclinação no hover.
    this.tmp.copy(first.point);
    card.root.worldToLocal(this.tmp);
    this.hoverLocal.set(clamp(this.tmp.x / (CARD_W / 2), -1, 1), clamp(this.tmp.y / (CARD_H / 2), -1, 1));
    return { cardId: id };
  }

  private setNdc(x: number, y: number): void {
    this.ndc.set((x / this.stage.width) * 2 - 1, -(y / this.stage.height) * 2 + 1);
  }

  private worldAt(x: number, y: number, z: number, out: Vector3): Vector3 | null {
    this.setNdc(x, y);
    this.raycaster.setFromCamera(this.ndc, this.stage.camera);
    this.plane.constant = -z;
    return this.raycaster.ray.intersectPlane(this.plane, out);
  }

  private worldPerPixel(z: number): number {
    const d = this.stage.camera.position.z - z;
    return (2 * Math.tan((FOV * Math.PI) / 360) * d) / this.stage.height;
  }

  private onHover(hit: Hit | null, x: number, y: number): void {
    const id = hit?.cardId ?? null;
    this.hovered = id;
    this.stage.canvas.style.cursor = id !== null ? "grab" : "default";
    if (this.finePointer && !this.reducedMotion) {
      const inside = Number.isFinite(x) && Number.isFinite(y);
      this.stage.cam.px.target = inside ? (x / this.stage.width) * 2 - 1 : 0;
      this.stage.cam.py.target = inside ? -((y / this.stage.height) * 2 - 1) : 0;
    }
    this.invalidate();
  }

  private onTap(hit: Hit | null): void {
    this.cancelFocusTimer();
    if (!hit) {
      if (this.mode === "focus") this.exitFocus();
      return;
    }
    const id = hit.cardId;
    if (this.mode === "focus") {
      if (id !== this.selected) this.focus(id);
      return;
    }
    if (this.mode === "stack" && this.order[0] !== id) {
      this.reorderWithRoute(id, "front");
      return;
    }
    if (this.selected !== id) {
      this.select(id);
      return;
    }
    // Segundo clique na carta já selecionada abre o foco (se não virar duplo clique).
    this.focusTimer = window.setTimeout(() => {
      this.focusTimer = null;
      this.focus(id);
    }, FOCUS_DELAY_MS);
  }

  private onDoubleTap(hit: Hit | null): void {
    this.cancelFocusTimer();
    if (!hit) return;
    this.selected = hit.cardId;
    this.flip(hit.cardId);
  }

  private cancelFocusTimer(): void {
    if (this.focusTimer !== null) {
      clearTimeout(this.focusTimer);
      this.focusTimer = null;
    }
  }

  private onDragStart(hit: Hit | null, info: DragStart): boolean {
    this.cancelFocusTimer();
    if (this.mode === "focus") {
      // No foco, arrastar em qualquer lugar gira a carta em destaque.
      const card = this.cards[hit && hit.cardId !== this.selected ? hit.cardId : this.selected]!;
      if (card.id !== this.selected) return false;
      card.held = true;
      card.spinVelocity.yaw = card.spinVelocity.pitch = 0;
      this.drag = { kind: "spin", card };
      this.stage.canvas.style.cursor = "grabbing";
      return true;
    }
    if (!hit) return false;
    const card = this.cards[hit.cardId]!;
    this.selected = card.id;
    if (info.rotate) {
      card.held = true;
      card.onSpinRest = null;
      card.spinVelocity.yaw = card.spinVelocity.pitch = 0;
      this.drag = { kind: "spin", card };
    } else {
      const planeZ = card.s.pz.value;
      const p = this.worldAt(info.x, info.y, planeZ, this.tmp);
      if (!p) return false;
      this.routes.delete(card.id);
      card.s.px.setConfig(DRAG_SPRING);
      card.s.py.setConfig(DRAG_SPRING);
      this.drag = {
        kind: "move",
        card,
        planeZ,
        offset: new Vector2(card.s.px.value - p.x, card.s.py.value - p.y),
        started: this.now,
        lastX: info.x,
        lastY: info.y,
        vx: 0,
        vy: 0,
      };
    }
    this.hovered = null;
    this.stage.canvas.style.cursor = "grabbing";
    this.invalidate();
    return true;
  }

  private onDragMove(m: DragMove): void {
    const drag = this.drag;
    if (!drag) return;
    const s = drag.card.s;
    if (drag.kind === "spin") {
      s.yaw.target += m.dx * SPIN_RATE;
      s.pitch.target += m.dy * SPIN_RATE;
      this.invalidate();
      return;
    }
    const p = this.worldAt(m.x, m.y, drag.planeZ, this.tmp);
    if (!p) return;
    s.px.target = p.x + drag.offset.x;
    s.py.target = p.y + drag.offset.y;
    // Velocidade suavizada em px/s, usada para inclinar a carta no movimento.
    const dt = Math.max(1 / 240, this.now - drag.started);
    drag.started = this.now;
    drag.vx = drag.vx * 0.7 + ((m.x - drag.lastX) / dt) * 0.3;
    drag.vy = drag.vy * 0.7 + ((m.y - drag.lastY) / dt) * 0.3;
    drag.lastX = m.x;
    drag.lastY = m.y;

    const layout = this.layoutFor(this.mode);
    const slot = layout.poses[drag.card.id]!;
    const displaced = Math.hypot(s.px.target - slot.x, s.py.target - slot.y);
    const frontZ = layout.poses[this.order[0]!]!.z;

    if (this.mode === "stack") {
      // Só sobe para a frente depois de sair de cima das outras.
      s.pz.target = displaced > CARD_W * 0.55 ? frontZ + 0.35 : slot.z + 0.02;
    } else {
      s.pz.target = Math.max(slot.z, frontZ) + 0.35;
      const target = nearestSlot(layout, this.order, s.px.target, s.py.target);
      if (target !== this.order.indexOf(drag.card.id)) this.order = moveTo(this.order, drag.card.id, target);
    }
    this.invalidate();
  }

  private onDragEnd(vx: number, vy: number): void {
    const drag = this.drag;
    this.drag = null;
    this.stage.canvas.style.cursor = "default";
    if (!drag) return;
    const card = drag.card;
    const s = card.s;

    if (drag.kind === "spin") {
      card.held = false;
      const cap = 26;
      card.spinVelocity.yaw = clamp(vx * SPIN_RATE, -cap, cap);
      card.spinVelocity.pitch = clamp(vy * SPIN_RATE, -cap, cap);
      if (this.mode !== "focus") {
        card.onSpinRest = () => card.settleToFace();
        if (Math.hypot(vx, vy) < 40) card.settleToFace();
      } else {
        card.onSpinRest = null;
      }
      this.invalidate();
      return;
    }

    s.px.setConfig(SPRINGS.position);
    s.py.setConfig(SPRINGS.position);
    const wpp = this.worldPerPixel(s.pz.value);
    s.px.velocity = clamp(vx * wpp, -14, 14);
    s.py.velocity = clamp(-vy * wpp, -14, 14);

    if (this.mode === "stack") {
      const slot = this.layoutFor("stack").poses[card.id]!;
      const displaced = Math.hypot(s.px.value - slot.x, s.py.value - slot.y);
      const speed = Math.hypot(vx, vy) * wpp;
      if (displaced > CARD_W * 0.6 || (speed > 3.5 && displaced > CARD_W * 0.18)) {
        this.reorderWithRoute(card.id, this.order[0] === card.id ? "back" : "front", true);
      }
    }
    this.invalidate();
  }

  private onPinch(scale: number, rotation: number): void {
    this.setZoom(this.zoom / scale);
    if (this.mode === "focus" && Math.abs(rotation) > 0) {
      const c = this.cards[this.selected];
      if (c) c.s.roll.target -= rotation;
    }
  }

  private onWheel(delta: number): void {
    this.setZoom(this.zoom * Math.exp(delta * 0.0015), true);
  }

  private setZoom(z: number, anchorToPointer = false): void {
    const next = clamp(z, ZOOM_MIN, ZOOM_MAX);
    if (anchorToPointer && next < this.zoom && this.lastPointer) {
      // Aproxima em direção ao ponto sob o cursor.
      const p = this.worldAt(this.lastPointer.x, this.lastPointer.y, 0, this.tmp);
      if (p) {
        const k = 1 - next / this.zoom;
        this.pan.x += (p.x - this.stage.cam.tx.target) * k;
        this.pan.y += (p.y - this.stage.cam.ty.target) * k;
        const lim = 1.2;
        this.pan.set(clamp(this.pan.x, -lim, lim), clamp(this.pan.y, -lim, lim));
      }
    }
    this.zoom = next;
    this.invalidate();
  }

  private lastPointer: { x: number; y: number } | null = null;

  trackPointer(x: number, y: number): void {
    this.lastPointer = { x, y };
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.input.dispose();
    this.stage.dispose();
  }
}

function clamp(v: number, a: number, b: number): number {
  return Math.min(b, Math.max(a, v));
}
