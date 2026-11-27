/**
 * Dobra de uma folha que vira em torno da lombada. Pura (sem three.js).
 *
 * A folha é uma faixa de comprimento `width` que começa em `x0` (distância da
 * dobradiça). Cada ponto a distância s da dobradiça tem inclinação
 *   φ(s) = θ − bend · sin θ · (s / L)^1.35
 * θ = 0 é a folha deitada à direita, θ = π deitada à esquerda. O termo de
 * dobra some nos extremos (sin θ = 0) e faz a borda externa "atrasar" como
 * papel: com bend > 0 a folha vira para a esquerda; bend < 0, para a direita.
 * A posição é a integral de (cos φ, sin φ): o comprimento da folha nunca muda.
 */

export interface CurlInput {
  /** Ângulo de virada (rad), 0..π. */
  theta: number;
  /** Intensidade (rad) e sentido da dobra. */
  bend: number;
  /** Início da folha (distância da dobradiça) e comprimento. */
  x0: number;
  width: number;
  /** Número de colunas (segmentos) ao longo da folha. */
  segments: number;
  /** Altura extra (empilhamento), somada depois da rotação. */
  lift: number;
}

const EXP = 1.35;

/**
 * Preenche `out` com (x, y) de cada uma das `segments + 1` colunas, no plano
 * perpendicular à lombada (x para a direita, y para cima), dobradiça na origem.
 */
export function curlColumns(p: CurlInput, out: Float32Array = new Float32Array((p.segments + 1) * 2)): Float32Array {
  const L = p.x0 + p.width;
  const sinT = Math.sin(p.theta);
  const phi = (s: number) => p.theta - p.bend * sinT * Math.pow(s / L, EXP);
  // Trecho rígido da dobradiça até o começo da folha.
  let x = p.x0 * Math.cos(p.theta);
  let y = p.x0 * Math.sin(p.theta);
  out[0] = x;
  out[1] = y + p.lift;
  const ds = p.width / p.segments;
  for (let k = 1; k <= p.segments; k++) {
    // Ponto médio do segmento: integração estável e precisa o bastante.
    const sMid = p.x0 + (k - 0.5) * ds;
    const a = phi(sMid);
    x += Math.cos(a) * ds;
    y += Math.sin(a) * ds;
    out[k * 2] = x;
    out[k * 2 + 1] = y + p.lift;
  }
  return out;
}
