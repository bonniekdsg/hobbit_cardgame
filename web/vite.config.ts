/// <reference types="vitest/config" />
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

/**
 * Só no dev server: POST /__capture?name=<slug> grava um PNG em
 * ../figma/renders (renders das cartas para o arquivo do Figma).
 * Nome validado (sem path traversal), só PNG, limite de 12 MB.
 */
const capture: Plugin = {
  name: "hobbit-capture",
  apply: "serve",
  configureServer(server) {
    const dir = fileURLToPath(new URL("../figma/renders", import.meta.url));
    server.middlewares.use("/__capture", (req, res) => {
      const name = new URL(req.url ?? "", "http://x").searchParams.get("name") ?? "";
      if (req.method !== "POST" || !/^[a-z0-9-]{1,48}$/.test(name)) {
        res.statusCode = 400;
        return res.end("bad request");
      }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size > 12 * 1024 * 1024) req.destroy();
        else chunks.push(c);
      });
      req.on("end", () => {
        const buf = Buffer.concat(chunks);
        const isPng = buf.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
        if (!isPng) {
          res.statusCode = 415;
          return res.end("png only");
        }
        mkdirSync(dir, { recursive: true });
        writeFileSync(resolve(dir, `${name}.png`), buf);
        res.end(`saved ${name}.png (${buf.length} bytes)`);
      });
    });
  },
};

/**
 * Content-Security-Policy injetada só no build de produção (o dev server da
 * Vite precisa de websocket/HMR). Nada externo é carregado: fontes, modelo e
 * texturas são servidos pela própria origem.
 */
const csp: Plugin = {
  name: "hobbit-csp",
  apply: "build",
  // "post": calcula os hashes sobre o HTML final, depois do processamento da Vite.
  transformIndexHtml: {
    order: "post",
    handler(html) {
      // O único CSS inline é o estilo crítico do <head> (evita a página sem
      // estilo antes do CSS principal). Liberado por hash, não por 'unsafe-inline'.
      const hashes = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map(
        (m) => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`,
      );
      const policy = [
        "default-src 'self'",
        "script-src 'self'",
        ["style-src 'self'", ...hashes].join(" "),
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self' data: blob:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
      ].join("; ");
      return html.replace(
        "<head>",
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
      );
    },
  },
};

export default defineConfig({
  plugins: [csp, capture],
  server: { port: 4410, strictPort: true, host: "127.0.0.1" },
  preview: { port: 4411, strictPort: true, host: "127.0.0.1" },
  build: {
    target: "es2022",
    assetsInlineLimit: 0,
    // ~650 kB é o próprio WebGLRenderer do three.js (168 kB gzip); não há o
    // que dividir sem atrasar o primeiro quadro.
    chunkSizeWarningLimit: 720,
  },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
