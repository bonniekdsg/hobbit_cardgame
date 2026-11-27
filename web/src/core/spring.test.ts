import { describe, expect, it } from "vitest";
import { Spring, SPRINGS } from "./spring";

const run = (s: Spring, seconds: number, fps = 60) => {
  for (let i = 0, n = Math.round(seconds * fps); i < n; i++) s.step(1 / fps);
};

describe("Spring", () => {
  it("converge para o alvo e assenta", () => {
    const s = new Spring(0, SPRINGS.position);
    s.target = 1;
    run(s, 2);
    expect(s.value).toBeCloseTo(1, 4);
    expect(s.isSettled()).toBe(true);
  });

  it("é independente da taxa de quadros", () => {
    const a = new Spring(0, SPRINGS.rotation), b = new Spring(0, SPRINGS.rotation);
    a.target = b.target = Math.PI;
    run(a, 0.5, 30);
    run(b, 0.5, 144);
    expect(Math.abs(a.value - b.value)).toBeLessThan(1e-9);
  });

  it("preserva a velocidade inicial (inércia)", () => {
    const s = new Spring(0, SPRINGS.position);
    s.velocity = 8;
    s.step(1 / 60);
    expect(s.value).toBeGreaterThan(0.1);
  });

  it("com ζ = 1 não ultrapassa o alvo", () => {
    const s = new Spring(0, SPRINGS.soft);
    s.target = 1;
    let max = 0;
    for (let i = 0; i < 300; i++) { s.step(1 / 60); max = Math.max(max, s.value); }
    expect(max).toBeLessThanOrEqual(1 + 1e-6);
  });

  it("um dt gigante (aba em segundo plano) não diverge", () => {
    const s = new Spring(0, SPRINGS.position);
    s.target = 1;
    s.step(5);
    expect(Number.isFinite(s.value)).toBe(true);
    expect(Math.abs(s.value)).toBeLessThan(2);
  });
});

describe("Spring — três regimes de amortecimento", () => {
  it.each([0.5, 1, 1.6])("ζ = %s converge sem divergir", (damping) => {
    const s = new Spring(0, { stiffness: 120, damping });
    s.target = -2;
    s.velocity = 5;
    for (let i = 0; i < 600; i++) s.step(1 / 60);
    expect(s.value).toBeCloseTo(-2, 4);
  });
});
