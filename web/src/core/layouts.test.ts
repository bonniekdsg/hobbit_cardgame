import { describe, expect, it } from "vitest";
import { CARD_H, CARD_W, computeLayout, FAN, frameAroundHud, frameDistance, galleryGrid, nearestSlot, STACK, VIEW_MODES } from "./layouts";

const order = [0, 1, 2, 3];

describe("layouts", () => {
  it("carta com proporção 65,5x88 (artes da coleção) e 1,4 de altura", () => {
    expect(CARD_H).toBeCloseTo(1.4, 6);
    expect(CARD_W / CARD_H).toBeCloseTo(65.5 / 88, 6);
  });

  it.each(VIEW_MODES)("%s devolve pose finita para cada carta", (mode) => {
    const l = computeLayout({ mode, order, focusId: 2, aspect: 16 / 9 });
    for (const id of order) {
      const p = l.poses[id]!;
      expect(p).toBeDefined();
      for (const v of [p.x, p.y, p.z, p.rz, p.scale]) expect(Number.isFinite(v)).toBe(true);
    }
    expect(l.frame.w).toBeGreaterThan(0);
    expect(l.frame.h).toBeGreaterThan(0);
  });

  it("pilha: a carta da frente fica mais perto da câmera", () => {
    const l = computeLayout({ mode: "stack", order: [2, 0, 3, 1], focusId: 0, aspect: 1.6 });
    expect(l.poses[2]!.z).toBeGreaterThan(l.poses[0]!.z);
    expect(l.poses[1]!.z).toBeLessThan(l.poses[3]!.z);
  });

  it("galeria: linha no paisagem, grade 2x2 no retrato, sem sobreposição", () => {
    const wide = computeLayout({ mode: "gallery", order, focusId: 0, aspect: 1.8 });
    expect(new Set(order.map((id) => wide.poses[id]!.y.toFixed(3))).size).toBe(1);
    const tall = computeLayout({ mode: "gallery", order, focusId: 0, aspect: 0.5 });
    expect(new Set(order.map((id) => tall.poses[id]!.y.toFixed(3))).size).toBe(2);
    const xs = order.map((id) => wide.poses[id]!.x).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) expect(xs[i]! - xs[i - 1]!).toBeGreaterThan(CARD_W);
  });

  it("leque: simétrico e com rotações opostas nas pontas", () => {
    const l = computeLayout({ mode: "fan", order, focusId: 0, aspect: 1.6 });
    expect(l.poses[0]!.rz).toBeCloseTo(-l.poses[3]!.rz, 6);
    expect(l.poses[0]!.x).toBeCloseTo(-l.poses[3]!.x, 6);
  });

  it("leque: mais fechado (e mais estreito) em tela vertical", () => {
    const wide = computeLayout({ mode: "fan", order, focusId: 0, aspect: 1.6 });
    const tall = computeLayout({ mode: "fan", order, focusId: 0, aspect: 0.5 });
    expect(tall.frame.w).toBeLessThan(wide.frame.w);
  });

  it("foco: carta escolhida no centro, demais fora do quadro", () => {
    const l = computeLayout({ mode: "focus", order, focusId: 1, aspect: 1.6 });
    expect(l.poses[1]).toMatchObject({ x: 0, y: 0, z: 0, scale: 1 });
    for (const id of [0, 2, 3]) expect(l.poses[id]!.y).toBeLessThan(-CARD_H);
  });

  it("nearestSlot acha o slot pela posição", () => {
    const l = computeLayout({ mode: "gallery", order, focusId: 0, aspect: 1.8 });
    const p = l.poses[order[2]!]!;
    expect(nearestSlot(l, order, p.x + 0.1, p.y)).toBe(2);
  });

  it("frameDistance enquadra pela dimensão limitante e respeita a HUD", () => {
    const frame = { cx: 0, cy: 0, w: 1, h: 1 };
    const none = { top: 0, bottom: 0, left: 0, right: 0 };
    const a = frameDistance(frame, 1, 30, none);
    const b = frameDistance(frame, 1, 30, { ...none, bottom: 0.3 });
    expect(b.distance).toBeGreaterThan(a.distance);
    expect(b.offsetY).toBeLessThan(0); // alvo desce => conteúdo sobe, longe da HUD inferior
    const wide = frameDistance({ cx: 0, cy: 0, w: 4, h: 1 }, 0.5, 30, none);
    expect(wide.distance).toBeGreaterThan(frameDistance({ cx: 0, cy: 0, w: 4, h: 1 }, 2, 30, none).distance);
  });

  it("frameAroundHud: usa a coluna livre só até onde o conteúdo cabe nela", () => {
    const none = { top: 0.1, bottom: 0.05, left: 0, right: 0 };
    const full = { ...none, bottom: 0.3 };
    const narrow = { cx: 0, cy: 0, w: 1, h: 1.4 };
    const wide = { cx: 0, cy: 0, w: 3, h: 1.4 };
    const hud = { full, compact: none, column: 0.5 };
    // Estreito: cabe na coluna, fica tão perto quanto o compacto permite.
    expect(frameAroundHud(narrow, 1.8, 30, hud).distance).toBeCloseTo(frameDistance(narrow, 1.8, 30, none).distance, 6);
    // Largo: entre o compacto e o completo.
    const d = frameAroundHud(wide, 1.8, 30, hud).distance;
    expect(d).toBeGreaterThanOrEqual(frameDistance(wide, 1.8, 30, none).distance - 1e-9);
    expect(d).toBeLessThanOrEqual(frameDistance(wide, 1.8, 30, full).distance + 1e-9);
    // Sem cantos livres (celular): sempre o completo.
    expect(frameAroundHud(wide, 0.5, 30, { full, compact: null, column: 0 }).distance).toBeCloseTo(frameDistance(wide, 0.5, 30, full).distance, 6);
  });

});

describe("layouts com a coleção de 11 cartas", () => {
  const eleven = Array.from({ length: 11 }, (_, i) => i);

  it.each(VIEW_MODES)("%s: pose finita e única para cada uma das 11", (mode) => {
    for (const aspect of [16 / 9, 390 / 844]) {
      const l = computeLayout({ mode, order: eleven, focusId: 3, aspect });
      expect(eleven.every((id) => l.poses[id] && Number.isFinite(l.poses[id]!.x))).toBe(true);
    }
  });

  it("pilha: deslocamento total limitado, mesmo com 11", () => {
    const l = computeLayout({ mode: "stack", order: eleven, focusId: 0, aspect: 1.6 });
    const zs = eleven.map((id) => l.poses[id]!.z);
    expect(Math.max(...zs) - Math.min(...zs)).toBeLessThanOrEqual(STACK.maxDepth + 1e-9);
    const xs = eleven.map((id) => l.poses[id]!.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(STACK.maxSpreadX + 1e-9);
  });

  it("leque: abertura total respeita o teto", () => {
    for (const [aspect, max] of [[1.6, FAN.maxSpreadDeg], [0.5, FAN.maxSpreadDegPortrait]] as const) {
      const l = computeLayout({ mode: "fan", order: eleven, focusId: 0, aspect });
      const rz = eleven.map((id) => l.poses[id]!.rz);
      expect(((Math.max(...rz) - Math.min(...rz)) * 180) / Math.PI).toBeLessThanOrEqual(max + 1e-6);
    }
  });

  it("galeria: grade 6x2 no paisagem, 3x4 no retrato, sem sobreposição e última linha centralizada", () => {
    expect(galleryGrid(11, 16 / 9)).toEqual({ cols: 6, rows: 2 });
    expect(galleryGrid(11, 390 / 844)).toEqual({ cols: 3, rows: 4 });
    expect(galleryGrid(4, 1.8)).toEqual({ cols: 4, rows: 1 });
    const l = computeLayout({ mode: "gallery", order: eleven, focusId: 0, aspect: 16 / 9 });
    const ps = eleven.map((id) => l.poses[id]!);
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i]!, b = ps[j]!;
      const apart = Math.abs(a.x - b.x) >= CARD_W - 1e-9 || Math.abs(a.y - b.y) >= CARD_H - 1e-9;
      expect(apart).toBe(true);
    }
    const last = ps.slice(6);
    const mean = last.reduce((s, p) => s + p.x, 0) / last.length;
    expect(mean).toBeCloseTo(0, 6);
  });
});
