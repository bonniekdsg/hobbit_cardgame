/**
 * Mola amortecida (massa unitária) com solução analítica exata. É a base de todo movimento da cena: interrompível a
 * qualquer momento, preserva velocidade (inércia) e nunca "salta".
 */

export interface SpringConfig {
  /** Rigidez k (1/s²). Maior = mais rápido. */
  readonly stiffness: number;
  /** Razão de amortecimento ζ. 1 = crítico; < 1 = leve sobressalto. */
  readonly damping: number;
}

export const SPRINGS = {
  position: { stiffness: 190, damping: 0.8 },
  rotation: { stiffness: 150, damping: 0.74 },
  flip: { stiffness: 95, damping: 0.78 },
  tilt: { stiffness: 220, damping: 0.9 },
  soft: { stiffness: 70, damping: 1 },
  camera: { stiffness: 60, damping: 1 },
} as const satisfies Record<string, SpringConfig>;

const EPS_VALUE = 1e-4;
const EPS_VELOCITY = 1e-3;

export class Spring {
  value: number;
  target: number;
  velocity = 0;
  private config: SpringConfig;

  constructor(value: number, config: SpringConfig) {
    this.value = value;
    this.target = value;
    this.config = config;
  }

  setConfig(config: SpringConfig): void {
    this.config = config;
  }

  /** Posiciona sem animar (zera a velocidade). */
  jump(value: number): void {
    this.value = value;
    this.target = value;
    this.velocity = 0;
  }

  /**
   * Avança `dt` segundos pela solução analítica do oscilador amortecido:
   * exata para qualquer `dt`, logo idêntica a 30, 60, 120 ou 144 Hz.
   * Retorna `true` se ainda estiver em movimento.
   */
  step(dt: number): boolean {
    if (this.isSettled()) {
      this.value = this.target;
      this.velocity = 0;
      return false;
    }
    const t = Math.min(Math.max(dt, 0), 0.1); // aba em segundo plano não dá salto
    const w = Math.sqrt(this.config.stiffness);
    const z = this.config.damping;
    const y0 = this.value - this.target;
    const v0 = this.velocity;
    let y: number, v: number;
    if (Math.abs(z - 1) < 1e-4) {
      const e = Math.exp(-w * t);
      const b = v0 + w * y0;
      y = (y0 + b * t) * e;
      v = (b - w * (y0 + b * t)) * e;
    } else if (z < 1) {
      const wd = w * Math.sqrt(1 - z * z);
      const e = Math.exp(-z * w * t);
      const cos = Math.cos(wd * t), sin = Math.sin(wd * t);
      const b = (v0 + z * w * y0) / wd;
      y = e * (y0 * cos + b * sin);
      v = e * ((b * wd - z * w * y0) * cos - (y0 * wd + z * w * b) * sin);
    } else {
      const sq = Math.sqrt(z * z - 1);
      const r1 = -w * (z - sq), r2 = -w * (z + sq);
      const c2 = (v0 - r1 * y0) / (r2 - r1);
      const c1 = y0 - c2;
      const e1 = Math.exp(r1 * t), e2 = Math.exp(r2 * t);
      y = c1 * e1 + c2 * e2;
      v = c1 * r1 * e1 + c2 * r2 * e2;
    }
    this.value = this.target + y;
    this.velocity = v;
    return !this.isSettled();
  }

  isSettled(): boolean {
    return Math.abs(this.target - this.value) < EPS_VALUE && Math.abs(this.velocity) < EPS_VELOCITY;
  }
}

/** Utilitário: grupo nomeado de molas avançadas juntas. */
export class SpringSet<K extends string> {
  readonly s: Record<K, Spring>;

  constructor(init: Record<K, [number, SpringConfig]>) {
    const s = {} as Record<K, Spring>;
    for (const key of Object.keys(init) as K[]) {
      const [v, cfg] = init[key];
      s[key] = new Spring(v, cfg);
    }
    this.s = s;
  }

  step(dt: number): boolean {
    let moving = false;
    for (const key in this.s) moving = this.s[key].step(dt) || moving;
    return moving;
  }
}
