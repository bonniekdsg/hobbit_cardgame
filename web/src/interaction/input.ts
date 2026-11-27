/**
 * Reconhecedor de gestos sobre o canvas. Unifica mouse, caneta e toque com
 * Pointer Events e traduz em intenções: hover, toque, duplo toque, arraste
 * (mover ou girar), pinça (zoom + torção) e roda do mouse.
 * Não conhece three.js além do `pick` injetado.
 */

export interface Hit {
  cardId: number;
}

export interface DragStart {
  x: number;
  y: number;
  /** Arraste de rotação: Shift, Alt ou botão direito. */
  rotate: boolean;
  touch: boolean;
}

export interface DragMove {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

export interface InputHandlers {
  pick(x: number, y: number): Hit | null;
  /** x/y em NaN quando o ponteiro sai do elemento. */
  hover(hit: Hit | null, x: number, y: number): void;
  tap(hit: Hit | null): void;
  doubleTap(hit: Hit | null): void;
  /** Retorna `false` para recusar o arraste. */
  dragStart(hit: Hit | null, info: DragStart): boolean;
  dragMove(move: DragMove): void;
  /** Velocidade de soltura em px/s. */
  dragEnd(vx: number, vy: number): void;
  pinch(scale: number, rotation: number): void;
  wheel(delta: number): void;
  activity(): void;
}

interface Tracked {
  id: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  touch: boolean;
}

const DRAG_SLOP_MOUSE = 4;
const DRAG_SLOP_TOUCH = 9;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_PX = 28;
const VELOCITY_WINDOW_MS = 90;

export class InputController {
  /** Desligado, ignora todos os eventos (a outra seção está ativa). */
  enabled = true;
  private readonly pointers = new Map<number, Tracked>();
  private dragging = false;
  private dragHit: Hit | null = null;
  private rotateIntent = false;
  private samples: { t: number; x: number; y: number }[] = [];
  private pinchPrev: { d: number; a: number } | null = null;
  private lastTap: { t: number; x: number; y: number; card: number | null } | null = null;
  private suppressTap = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly el: HTMLElement,
    private readonly h: InputHandlers,
  ) {
    const o = { signal: this.abort.signal };
    el.addEventListener("pointerdown", this.onDown, o);
    el.addEventListener("pointermove", this.onMove, o);
    el.addEventListener("pointerup", this.onUp, o);
    el.addEventListener("pointercancel", this.onCancel, o);
    el.addEventListener("pointerleave", this.onLeave, o);
    el.addEventListener("wheel", this.onWheel, { signal: this.abort.signal, passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault(), o);
  }

  dispose(): void {
    this.abort.abort();
  }

  get isDragging(): boolean {
    return this.dragging;
  }

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onDown = (e: PointerEvent): void => {
    if (!this.enabled) return;
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2) return;
    try {
      this.el.setPointerCapture(e.pointerId);
    } catch {
      // Ponteiro já inativo (ou sintético): segue sem captura.
    }
    const { x, y } = this.local(e);
    this.pointers.set(e.pointerId, { id: e.pointerId, x, y, sx: x, sy: y, touch: e.pointerType !== "mouse" });
    this.h.activity();

    if (this.pointers.size === 1) {
      this.dragHit = this.h.pick(x, y);
      this.rotateIntent = e.shiftKey || e.altKey || e.button === 2;
      this.suppressTap = e.button === 2;
      this.samples = [{ t: e.timeStamp, x, y }];
    } else if (this.pointers.size === 2) {
      // Segundo dedo: encerra o arraste e começa a pinça.
      if (this.dragging) this.endDrag(0, 0);
      this.suppressTap = true;
      this.pinchPrev = this.pinchMetrics();
    }
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.enabled) return;
    const { x, y } = this.local(e);
    const p = this.pointers.get(e.pointerId);

    if (!p) {
      if (e.pointerType === "mouse" && this.pointers.size === 0) this.h.hover(this.h.pick(x, y), x, y);
      return;
    }
    const dx = x - p.x, dy = y - p.y;
    p.x = x; p.y = y;

    if (this.pointers.size === 2) {
      const now = this.pinchMetrics();
      if (this.pinchPrev && now) {
        let da = now.a - this.pinchPrev.a;
        if (da > Math.PI) da -= 2 * Math.PI;
        if (da < -Math.PI) da += 2 * Math.PI;
        this.h.pinch(now.d / Math.max(1, this.pinchPrev.d), da);
      }
      this.pinchPrev = now;
      return;
    }
    if (this.pointers.size !== 1) return;

    if (!this.dragging) {
      const slop = p.touch ? DRAG_SLOP_TOUCH : DRAG_SLOP_MOUSE;
      if (Math.hypot(x - p.sx, y - p.sy) < slop) return;
      const accepted = this.h.dragStart(this.dragHit, { x: p.sx, y: p.sy, rotate: this.rotateIntent, touch: p.touch });
      this.suppressTap = true;
      if (!accepted) return;
      this.dragging = true;
      this.h.dragMove({ x, y, dx: x - p.sx, dy: y - p.sy });
    } else {
      this.h.dragMove({ x, y, dx, dy });
    }
    this.samples.push({ t: e.timeStamp, x, y });
    const cutoff = e.timeStamp - VELOCITY_WINDOW_MS;
    while (this.samples.length > 2 && this.samples[0]!.t < cutoff) this.samples.shift();
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    if (this.el.hasPointerCapture(e.pointerId)) this.el.releasePointerCapture(e.pointerId);

    if (this.pointers.size === 1) {
      // Saiu um dos dedos da pinça: o que ficou não vira arraste.
      this.pinchPrev = null;
      return;
    }
    if (this.pointers.size > 0) return;
    this.pinchPrev = null;

    if (this.dragging) {
      const v = this.releaseVelocity(e.timeStamp);
      this.endDrag(v.vx, v.vy);
      return;
    }
    if (this.suppressTap) return;

    const hit = this.h.pick(p.x, p.y);
    const card = hit?.cardId ?? null;
    const last = this.lastTap;
    if (last && e.timeStamp - last.t < DOUBLE_TAP_MS && Math.hypot(p.x - last.x, p.y - last.y) < DOUBLE_TAP_PX && last.card === card) {
      this.lastTap = null;
      this.h.doubleTap(hit);
    } else {
      this.lastTap = { t: e.timeStamp, x: p.x, y: p.y, card };
      this.h.tap(hit);
    }
  };

  private onCancel = (e: PointerEvent): void => {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 0) {
      this.pinchPrev = null;
      if (this.dragging) this.endDrag(0, 0);
    }
  };

  private onLeave = (e: PointerEvent): void => {
    // Saiu do canvas: posição indefinida (NaN), não o canto (0, 0).
    if (e.pointerType === "mouse" && this.pointers.size === 0) this.h.hover(null, Number.NaN, Number.NaN);
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    // Pinça do trackpad chega como wheel + ctrlKey: mais sensível.
    this.h.wheel(e.deltaY * unit * (e.ctrlKey ? 2.2 : 1));
  };

  private endDrag(vx: number, vy: number): void {
    this.dragging = false;
    this.dragHit = null;
    this.h.dragEnd(vx, vy);
  }

  private releaseVelocity(now: number): { vx: number; vy: number } {
    const s = this.samples;
    if (s.length < 2) return { vx: 0, vy: 0 };
    const a = s[0]!, b = s[s.length - 1]!;
    // Parado antes de soltar: sem arremesso.
    if (now - b.t > 60) return { vx: 0, vy: 0 };
    const dt = Math.max(8, b.t - a.t) / 1000;
    return { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt };
  }

  private pinchMetrics(): { d: number; a: number } | null {
    const [a, b] = [...this.pointers.values()];
    if (!a || !b) return null;
    return { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x) };
  }
}
