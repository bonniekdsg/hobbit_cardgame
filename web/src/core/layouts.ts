/**
 * Layouts puros dos quatro modos de visualização. Recebem a ordem da coleção
 * e devolvem, por carta, a pose-alvo em unidades de mundo; as molas da cena
 * fazem o caminho até lá. Sem dependência de three.js: testável em Node.
 */

import type { Order } from "./order";

/** Escala do modelo do Blender (metros) para a cena: carta com 1,4 de altura. */
export const MODEL_SCALE = 1.4 / 0.088;
/** 65,5 x 88 mm: aspecto das artes da coleção (tools/build_cards.py). */
export const CARD_W = 0.0655 * MODEL_SCALE;
export const CARD_H = 0.088 * MODEL_SCALE;

export type ViewMode = "stack" | "fan" | "gallery" | "focus";
export const VIEW_MODES: readonly ViewMode[] = ["stack", "fan", "gallery", "focus"];

export interface Pose {
  x: number;
  y: number;
  z: number;
  /** Rotação no plano da tela (rad). */
  rz: number;
  scale: number;
}

export interface Layout {
  /** Indexado pelo id da carta. */
  poses: Pose[];
  /** Caixa a enquadrar (centro e tamanho) em unidades de mundo. */
  frame: { cx: number; cy: number; w: number; h: number };
}

export interface LayoutInput {
  mode: ViewMode;
  order: Order;
  focusId: number;
  aspect: number;
}

const DEG = Math.PI / 180;

/**
 * Deslocamentos por carta, com teto para o total: a pilha de 4 tem o
 * espaçamento cheio; uma de 11 fica mais compacta em vez de ir longe demais.
 */
export const STACK = {
  dx: 0.05, dy: -0.042, dz: -0.07,
  maxSpreadX: 0.36, maxSpreadY: 0.3, maxDepth: 0.45,
  jitter: [0, 2.2, -2.6, 3.2, -1.8],
} as const;
/** Abertura por carta, limitada pela abertura total do leque. */
export const FAN = { stepDeg: 10, stepDegPortrait: 6, maxSpreadDeg: 60, maxSpreadDegPortrait: 36, radius: 3.4, dz: 0.022 } as const;
export const GALLERY = { gap: 0.24 } as const;

function pose(x: number, y: number, z: number, rz = 0, scale = 1): Pose {
  return { x, y, z, rz, scale };
}

/** Passo por item: o natural, a não ser que a soma passe do teto. */
const stepWithin = (natural: number, total: number, n: number): number =>
  n > 1 ? Math.min(natural, total / (n - 1)) : natural;

function stack(order: Order): Layout {
  const n = order.length;
  const dx = stepWithin(STACK.dx, STACK.maxSpreadX, n);
  const dy = -stepWithin(-STACK.dy, STACK.maxSpreadY, n);
  const dz = -stepWithin(-STACK.dz, STACK.maxDepth, n);
  const poses: Pose[] = [];
  const mid = (n - 1) / 2;
  order.forEach((id, k) => {
    poses[id] = pose((k - mid) * dx, (k - mid) * dy, k * dz, (STACK.jitter[k % STACK.jitter.length] ?? 0) * DEG);
  });
  return {
    poses,
    frame: { cx: 0, cy: 0, w: CARD_W + (n - 1) * dx + 0.12, h: CARD_H + (n - 1) * Math.abs(dy) + 0.1 },
  };
}

function fan(order: Order, aspect: number): Layout {
  const n = order.length;
  const mid = (n - 1) / 2;
  // Tela em pé: leque mais fechado, cartas maiores.
  const portrait = aspect < 1;
  const step = stepWithin(portrait ? FAN.stepDegPortrait : FAN.stepDeg, portrait ? FAN.maxSpreadDegPortrait : FAN.maxSpreadDeg, n) * DEG;
  const raw = order.map((id, k) => {
    const t = (k - mid) * step;
    // Pivô abaixo da mão; carta da esquerda por cima (order[0] = frente).
    return { id, x: FAN.radius * Math.sin(t), y: FAN.radius * Math.cos(t) - FAN.radius, z: (n - 1 - k) * FAN.dz, rz: -t };
  });
  // Caixa aproximada considerando a rotação de cada carta.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const r of raw) {
    const c = Math.abs(Math.cos(r.rz)), s = Math.abs(Math.sin(r.rz));
    const hw = (CARD_W * c + CARD_H * s) / 2, hh = (CARD_W * s + CARD_H * c) / 2;
    minX = Math.min(minX, r.x - hw); maxX = Math.max(maxX, r.x + hw);
    minY = Math.min(minY, r.y - hh); maxY = Math.max(maxY, r.y + hh);
  }
  const cy = (minY + maxY) / 2;
  const poses: Pose[] = [];
  for (const r of raw) poses[r.id] = pose(r.x, r.y - cy, r.z, r.rz);
  // Folga em cima para a carta que sobe no hover.
  return { poses, frame: { cx: 0, cy: 0.08, w: maxX - minX + 0.1, h: maxY - minY + 0.36 } };
}

/**
 * Grade da galeria: testa todas as quantidades de colunas e fica com a que
 * deixa as cartas maiores na proporção da tela. A última linha, se
 * incompleta, fica centralizada.
 */
export function galleryGrid(n: number, aspect: number): { cols: number; rows: number } {
  const sx = CARD_W + GALLERY.gap, sy = CARD_H + GALLERY.gap;
  let best = { cols: n, rows: 1 }, bestScale = -Infinity;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const scale = Math.min(aspect / (cols * sx), 1 / (rows * sy));
    if (scale > bestScale + 1e-9) { bestScale = scale; best = { cols, rows }; }
  }
  return best;
}

function gallery(order: Order, aspect: number): Layout {
  const n = order.length;
  const { cols, rows } = galleryGrid(n, aspect);
  const sx = CARD_W + GALLERY.gap, sy = CARD_H + GALLERY.gap;
  const poses: Pose[] = [];
  order.forEach((id, k) => {
    const c = k % cols, r = Math.floor(k / cols);
    const inRow = r === rows - 1 ? n - cols * (rows - 1) : cols;
    poses[id] = pose((c - (inRow - 1) / 2) * sx, -(r - (rows - 1) / 2) * sy, 0);
  });
  return { poses, frame: { cx: 0, cy: 0, w: cols * sx, h: rows * sy } };
}

function focus(order: Order, focusId: number): Layout {
  const poses: Pose[] = [];
  const rest = order.filter((id) => id !== focusId);
  poses[focusId] = pose(0, 0, 0);
  const m = rest.length;
  const step = stepWithin(7, 48, m) * DEG;
  rest.forEach((id, j) => {
    // As demais descem para fora do quadro e esperam, em leque baixo.
    const t = (j - (m - 1) / 2) * step;
    poses[id] = pose(Math.sin(t) * 2.2, -CARD_H * 1.9 + (Math.cos(t) - 1) * 2.2, -0.9 - j * 0.03, -t, 0.78);
  });
  return { poses, frame: { cx: 0, cy: 0, w: CARD_W + 0.1, h: CARD_H + 0.1 } };
}

export function computeLayout({ mode, order, focusId, aspect }: LayoutInput): Layout {
  switch (mode) {
    case "stack":
      return stack(order);
    case "fan":
      return fan(order, aspect);
    case "gallery":
      return gallery(order, aspect);
    case "focus":
      return focus(order, focusId);
  }
}

/** Slot (índice na ordem) mais próximo de um ponto, nos modos com slots lado a lado. */
export function nearestSlot(layout: Layout, order: Order, x: number, y: number): number {
  let best = 0, bestD = Infinity;
  order.forEach((id, k) => {
    const p = layout.poses[id];
    if (!p) return;
    const d = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (d < bestD) { bestD = d; best = k; }
  });
  return best;
}

export interface Insets { top: number; bottom: number; left: number; right: number }

export interface Framing {
  distance: number;
  offsetX: number;
  offsetY: number;
}

/** Deslocamento do alvo, a uma distância dada, para centralizar na área livre. */
export function framingAt(frame: Layout["frame"], aspect: number, fovDeg: number, insets: Insets, distance: number): Framing {
  const viewH = 2 * Math.tan((fovDeg * DEG) / 2) * distance;
  const viewW = viewH * aspect;
  return {
    distance,
    offsetY: frame.cy - ((insets.bottom - insets.top) / 2) * viewH,
    offsetX: frame.cx - ((insets.left - insets.right) / 2) * viewW,
  };
}

/**
 * Distância de câmera para que a caixa caiba na área livre da tela (fora da
 * HUD), com fov vertical `fovDeg`, e o deslocamento do alvo que a centraliza.
 */
export function frameDistance(frame: Layout["frame"], aspect: number, fovDeg: number, insets: Insets): Framing {
  const tanHalf = Math.tan((fovDeg * DEG) / 2);
  const freeH = Math.max(0.2, 1 - insets.top - insets.bottom);
  const freeW = Math.max(0.2, 1 - insets.left - insets.right);
  const distance = Math.max(frame.h / (2 * tanHalf * freeH), frame.w / (2 * tanHalf * aspect * freeW));
  return framingAt(frame, aspect, fovDeg, insets, distance);
}

/**
 * Enquadramento ciente da HUD nos cantos: se o conteúdo couber na coluna
 * central livre (`column`, fração da largura), pode descer até a margem
 * inferior compacta; senão, respeita a faixa inteira da HUD. Contínuo: a
 * câmera para exatamente onde o conteúdo deixa de invadir os cantos.
 */
export function frameAroundHud(
  frame: Layout["frame"],
  aspect: number,
  fovDeg: number,
  hud: { full: Insets; compact: Insets | null; column: number },
): Framing {
  const full = frameDistance(frame, aspect, fovDeg, hud.full);
  if (!hud.compact || hud.column <= 0) return full;
  const compact = frameDistance(frame, aspect, fovDeg, hud.compact);
  const tanHalf = Math.tan((fovDeg * DEG) / 2);
  const fitsColumn = frame.w / (2 * tanHalf * aspect * hud.column);
  if (fitsColumn >= full.distance) return full;
  return framingAt(frame, aspect, fovDeg, hud.compact, Math.max(compact.distance, fitsColumn));
}
