import "./styles.css";
import type { Album } from "./album/album";
import { App } from "./app";
import type { ViewMode } from "./core/layouts";
import { CARDS } from "./data/cards";
import { loadCardAssets, type CardAssets } from "./scene/loader";
import { Stage } from "./scene/stage";
import { Hud, type Section } from "./ui/hud";

const MODEL_URL = `${import.meta.env.BASE_URL}models/hobbit-cards.glb`;
const DEBUG = new URLSearchParams(location.search).has("debug");

const root = document.getElementById("app") as HTMLElement;
const canvas = document.getElementById("stage") as HTMLCanvasElement;

let app: App | null = null;
let stageRef: Stage | null = null;
let assetsRef: CardAssets | null = null;
let album: Album | null = null;
let albumLoading: Promise<Album> | null = null;
let section: Section = "colecao";
let switching = false;

const hud = new Hud(root, {
  setMode: (m) => app?.setMode(m),
  flip: () => app?.flip(),
  sendBack: () => app?.sendFrontToBack(),
  bringFront: () => app?.bringSelectedToFront(),
  zoom: (f) => app?.zoomBy(f),
  reset: () => app?.reset(),
  prev: () => app?.selectRelative(-1),
  next: () => app?.selectRelative(1),
  setSection: (s) => void setSection(s),
  album: {
    toggle: () => album?.toggleOpen(),
    prev: () => album?.prev(),
    next: () => album?.next(),
    back: () => album?.closeInspect(),
    viewer: () => void viewInCollection(),
  },
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Carrega o álbum na primeira visita (GLB próprio, ~2,6 MB). */
function ensureAlbum(): Promise<Album> {
  if (album) return Promise.resolve(album);
  if (!albumLoading) {
    hud.albumLoading(0);
    // Código e modelo do álbum só são baixados na primeira visita à seção.
    albumLoading = import("./album/album")
      .then(({ Album }) => Album.create(stageRef!, assetsRef!, hud, (p) => hud.albumLoading(p)))
      .then((a) => {
        album = a;
        hud.albumLoading(null);
        return a;
      })
      .catch((err) => {
        albumLoading = null;
        hud.albumLoading(null);
        throw err;
      });
  }
  return albumLoading;
}

/**
 * Troca de seção no mesmo canvas: escurece, troca a cena ativa, revela.
 * A Coleção pausa (nem renderiza nem ouve gestos) enquanto o Álbum está ativo.
 */
async function setSection(next: Section): Promise<void> {
  if (!app || next === section || switching) return;
  switching = true;
  root.classList.add("is-switching");
  try {
    hud.setSection(next);
    const loading = next === "album" ? ensureAlbum() : null;
    await wait(180);
    if (next === "album") {
      const a = await loading!;
      app.setActive(false);
      a.setActive(true);
    } else {
      album?.setActive(false);
      app.setActive(true);
    }
    section = next;
  } catch (err) {
    console.error(err);
    hud.setSection(section);
  } finally {
    root.classList.remove("is-switching");
    switching = false;
  }
}

/** "Ver na coleção": abre a carta inspecionada no Foco da Coleção. */
async function viewInCollection(): Promise<void> {
  const id = album?.inspectedCardId;
  const index = CARDS.findIndex((c) => c.id === id);
  if (!app || index < 0) return;
  album?.closeInspect();
  await setSection("colecao");
  app.focus(index);
}

function webglAvailable(): boolean {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  if (!webglAvailable()) {
    hud.error("Este visualizador precisa de WebGL 2. Use uma versão recente do Chrome, Safari, Firefox ou Edge.");
    return;
  }
  const stage = new Stage(canvas);
  stage.resize(root.clientWidth, root.clientHeight);

  let assets;
  try {
    assets = await loadCardAssets(MODEL_URL, CARDS.map((c) => c.node), stage.maxAnisotropy, (p) => hud.progress(p));
  } catch (err) {
    console.error(err);
    stage.dispose();
    hud.error("Não foi possível abrir a coleção.", () => location.reload());
    return;
  }

  // Compila shaders e sobe as texturas antes de revelar: sem engasgo no 1º quadro.
  app = new App(canvas, hud, assets, stage);
  stageRef = stage;
  assetsRef = assets;
  await stage.renderer.compileAsync(stage.scene, stage.camera);
  wire(app);
  // A abertura se dissolve e as cartas caem quando a cena aparece.
  hud.ready(() => app?.playEntrance());
}

function wire(a: App): void {
  new ResizeObserver(() => {
    hud.invalidateInsets();
    a.resize(root.clientWidth, root.clientHeight);
    album?.resize();
  }).observe(root);

  canvas.addEventListener("pointermove", (e) => {
    const r = canvas.getBoundingClientRect();
    a.trackPointer(e.clientX - r.left, e.clientY - r.top);
  });
  for (const type of ["pointerdown", "wheel"] as const) {
    canvas.addEventListener(type, () => hud.noteInteraction(), { passive: true });
  }

  const modes: Record<string, ViewMode> = { "1": "stack", "2": "fan", "3": "gallery", "4": "focus" };
  const STEP = Math.PI / 6;
  window.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    let handled = true;
    if (section === "album") {
      const al = album;
      if (!al) return;
      if (k === "ArrowRight") al.next();
      else if (k === "ArrowLeft") al.prev();
      else if (k === "Escape") al.back();
      else if (k === "Enter" || k === " ") al.toggleOpen();
      else if (k === "f" || k === "F") al.flipInspected();
      else handled = false;
      if (handled) e.preventDefault();
      return;
    }
    if (modes[k]) a.setMode(modes[k]);
    else if (k === "ArrowLeft") e.shiftKey ? a.rotateBy(-STEP, 0) : a.selectRelative(-1);
    else if (k === "ArrowRight") e.shiftKey ? a.rotateBy(STEP, 0) : a.selectRelative(1);
    else if (k === "ArrowUp" && e.shiftKey) a.rotateBy(0, -STEP);
    else if (k === "ArrowDown" && e.shiftKey) a.rotateBy(0, STEP);
    else if (k === "f" || k === "F") a.flip();
    else if (k === "Enter" && document.activeElement === canvas) a.focus();
    else if (k === "Escape") a.exitFocus();
    else if (k === "b" || k === "B") a.sendFrontToBack();
    else if (k === "t" || k === "T") a.bringSelectedToFront();
    else if (k === "r" || k === "R") a.reset();
    else if (k === "+" || k === "=") a.zoomBy(1 / 1.25);
    else if (k === "-" || k === "_") a.zoomBy(1.25);
    else handled = false;
    if (handled) {
      e.preventDefault();
      hud.noteInteraction();
    }
  });

  if (DEBUG) startDebug(a);
}

/** `?debug`: FPS, draw calls e acesso à App pelo console (testes). */
function startDebug(a: App): void {
  const el = root.querySelector<HTMLElement>(".debug")!;
  el.hidden = false;
  (window as unknown as { __hobbit: App }).__hobbit = a;
  Object.defineProperty(window, "__album", { get: () => album });
  void import("./debug").then((m) => m.installDebug(a));
  let frames = a.frames, t0 = performance.now(), fps = 0;
  const tick = () => {
    const t = performance.now();
    if (t - t0 >= 500) {
      fps = ((a.frames - frames) * 1000) / (t - t0);
      frames = a.frames;
      t0 = t;
      const info = a.stage.renderer.info;
      el.textContent = [
        `fps (rendering) ${fps.toFixed(0)}`,
        `frames ${a.frames}`,
        `calls ${info.render.calls}  tris ${info.render.triangles}`,
        `geometries ${info.memory.geometries}  textures ${info.memory.textures}`,
        `mode ${a.mode}  order ${a.order.join(",")}`,
      ].join("\n");
    }
    requestAnimationFrame(tick);
  };
  tick();
}

void boot();
