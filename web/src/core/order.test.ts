import { describe, expect, it } from "vitest";
import { bringToFront, cycle, moveTo, sendToBack } from "./order";

describe("order", () => {
  const o = [0, 1, 2, 3];
  it("manda o topo para o fim da pilha", () => expect(sendToBack(o, 0)).toEqual([1, 2, 3, 0]));
  it("traz uma carta para a frente", () => expect(bringToFront(o, 2)).toEqual([2, 0, 1, 3]));
  it("move para um índice e limita os extremos", () => {
    expect(moveTo(o, 3, 1)).toEqual([0, 3, 1, 2]);
    expect(moveTo(o, 0, 99)).toEqual([1, 2, 3, 0]);
    expect(moveTo(o, 1, -5)).toEqual([1, 0, 2, 3]);
  });
  it("não muta a entrada e ignora id inexistente", () => {
    const copy = [...o];
    moveTo(o, 9, 0);
    expect(o).toEqual(copy);
  });
  it("cicla a seleção nos dois sentidos", () => {
    expect(cycle(o, 3, 1)).toBe(0);
    expect(cycle(o, 0, -1)).toBe(3);
  });
});
