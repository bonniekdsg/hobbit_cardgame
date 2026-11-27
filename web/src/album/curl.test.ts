import { describe, expect, it } from "vitest";
import { curlColumns } from "./curl";

const base = { x0: 0.0005, width: 0.2285, segments: 48, lift: 0 };
const length = (o: Float32Array) => {
  let L = 0;
  for (let k = 1; k <= base.segments; k++) L += Math.hypot(o[k * 2]! - o[k * 2 - 2]!, o[k * 2 + 1]! - o[k * 2 - 1]!);
  return L;
};

describe("curlColumns", () => {
  it("deitada à direita em θ = 0 e à esquerda em θ = π, com qualquer dobra", () => {
    for (const bend of [0, 0.9, -0.9]) {
      const r = curlColumns({ ...base, theta: 0, bend });
      const l = curlColumns({ ...base, theta: Math.PI, bend });
      for (let k = 0; k <= base.segments; k++) {
        expect(r[k * 2 + 1]).toBeCloseTo(0, 6);
        expect(l[k * 2 + 1]).toBeCloseTo(0, 6);
        expect(l[k * 2]).toBeCloseTo(-r[k * 2]!, 6);
      }
      expect(r[base.segments * 2]).toBeCloseTo(base.x0 + base.width, 6);
    }
  });

  it("o comprimento da folha não muda durante a virada", () => {
    for (const theta of [0.3, 1.2, Math.PI / 2, 2.6]) {
      expect(length(curlColumns({ ...base, theta, bend: 0.9 }))).toBeCloseTo(base.width, 6);
    }
  });

  it("sem dobra é uma rotação rígida", () => {
    const o = curlColumns({ ...base, theta: Math.PI / 3, bend: 0 });
    const end = base.segments * 2;
    expect(Math.atan2(o[end + 1]!, o[end]!)).toBeCloseTo(Math.PI / 3, 6);
  });

  it("a borda externa atrasa no sentido da virada", () => {
    const fwd = curlColumns({ ...base, theta: Math.PI / 2, bend: 0.9 });
    const back = curlColumns({ ...base, theta: Math.PI / 2, bend: -0.9 });
    const end = base.segments * 2;
    expect(fwd[end]!).toBeGreaterThan(0); // ainda pendendo para a direita
    expect(back[end]!).toBeLessThan(0);
  });

  it("a altura de empilhamento é somada depois da rotação", () => {
    const o = curlColumns({ ...base, theta: Math.PI, bend: 0, lift: 0.0008 });
    expect(o[1]).toBeCloseTo(0.0008, 6);
  });
});
