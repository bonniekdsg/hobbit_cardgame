/**
 * Ferramentas de verificação, carregadas só com `?debug` (import dinâmico,
 * fora do bundle principal).
 *
 *   await __hobbitDebug.fidelity()  → mediana render/textura por canal (meta 0,97–1,03)
 *   await __hobbitDebug.fps(3000)   → FPS medido forçando render contínuo
 */

import { Vector3 } from "three";
import type { App } from "./app";
import { CARD_H, CARD_W } from "./core/layouts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function installDebug(app: App): void {
  const api = {
    app,

    /** Compara a carta em foco, de frente, com a textura original numa grade 15×20. */
    async fidelity(cardId = app.selected) {
      app.select(cardId);
      app.setMode("focus");
      await wait(2600);
      const card = app.cards[cardId]!;
      const map = (card.mesh.material as { map?: { image: CanvasImageSource & { width: number; height: number } } }[])[0]!.map!;
      const img = map.image;
      const c2 = new OffscreenCanvas(img.width, img.height);
      const g2 = c2.getContext("2d")!;
      g2.drawImage(img, 0, 0);
      const gl = app.stage.renderer.getContext();
      app.stage.render();
      const ratios: number[][] = [[], [], []];
      const p = new Vector3();
      const px = new Uint8Array(4);
      for (let i = 0; i < 20; i++) {
        for (let j = 0; j < 15; j++) {
          const u = 0.08 + (0.84 * j) / 14, v = 0.06 + (0.88 * i) / 19;
          p.set((u - 0.5) * CARD_W, (v - 0.5) * CARD_H, 0.006);
          card.mesh.localToWorld(p).project(app.stage.camera);
          gl.readPixels(
            Math.round((p.x * 0.5 + 0.5) * gl.drawingBufferWidth),
            Math.round((p.y * 0.5 + 0.5) * gl.drawingBufferHeight),
            1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px,
          );
          // Média 5×5 na textura para casar com o mipmap filtrado na tela.
          const t = g2.getImageData(Math.round(u * (img.width - 1)) - 2, Math.round((1 - v) * (img.height - 1)) - 2, 5, 5).data;
          const m = [0, 0, 0];
          for (let k = 0; k < 25; k++) for (let ch = 0; ch < 3; ch++) m[ch]! += t[k * 4 + ch]! / 25;
          for (let ch = 0; ch < 3; ch++) if (m[ch]! > 30) ratios[ch]!.push(px[ch]! / m[ch]!);
        }
      }
      const median = (a: number[]) => {
        const s = [...a].sort((x, y) => x - y);
        return Number((s[Math.floor(s.length / 2)] ?? 0).toFixed(3));
      };
      return { R: median(ratios[0]!), G: median(ratios[1]!), B: median(ratios[2]!), samples: ratios[0]!.length };
    },

    /** Força render contínuo por `ms` e mede quadros/s reais. */
    async fps(ms = 3000) {
      let frames = 0, running = true;
      const t0 = performance.now();
      const loop = () => {
        if (!running) return;
        app.stage.render();
        frames++;
        requestAnimationFrame(loop);
      };
      loop();
      await wait(ms);
      running = false;
      return Number(((frames * 1000) / (performance.now() - t0)).toFixed(1));
    },
  };
  (window as unknown as { __hobbitDebug: typeof api }).__hobbitDebug = api;
}
