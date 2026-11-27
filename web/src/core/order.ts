/**
 * Operações puras sobre a ordem da coleção. `order[0]` é a carta da frente:
 * topo da pilha, primeira do leque e da galeria.
 */

export type Order = readonly number[];

export function moveTo(order: Order, id: number, index: number): number[] {
  const from = order.indexOf(id);
  if (from === -1) return [...order];
  const clamped = Math.max(0, Math.min(order.length - 1, index));
  const next = order.filter((x) => x !== id);
  next.splice(clamped, 0, id);
  return next;
}

export const sendToBack = (order: Order, id: number): number[] => moveTo(order, id, order.length - 1);

export const bringToFront = (order: Order, id: number): number[] => moveTo(order, id, 0);

/** Avança/recua a seleção circularmente na ordem atual. */
export function cycle(order: Order, id: number, delta: number): number {
  const n = order.length;
  const i = order.indexOf(id);
  const j = (((i === -1 ? 0 : i) + delta) % n + n) % n;
  return order[j] ?? id;
}

export const sameOrder = (a: Order, b: Order): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);
