/**
 * HUD em DOM: modos, informação da carta selecionada, ferramentas, dica de
 * gestos e carregamento. Lê o estado da App e devolve as áreas ocupadas para
 * que a câmera enquadre as cartas fora delas.
 */

import type { AlbumState, AlbumView } from "../album/album";
import type { AppState, AppView, HudInsets } from "../app";
import type { Insets, ViewMode } from "../core/layouts";
import { VIEW_MODES } from "../core/layouts";
import { CARDS, RARITY_LABEL, type Rarity } from "../data/cards";
import album from "../data/album.json";

export type Section = "colecao" | "album";

export interface HudActions {
  setMode(mode: ViewMode): void;
  flip(): void;
  sendBack(): void;
  bringFront(): void;
  zoom(factor: number): void;
  reset(): void;
  prev(): void;
  next(): void;
  setSection(section: Section): void;
  album: {
    toggle(): void;
    prev(): void;
    next(): void;
    back(): void;
    viewer(): void;
  };
}

const PAGE_TITLE = new Map<string, string>(album.pages.map((p) => [p.id, ("title" in p && p.title) || ""]));
const PAGE_NUMBER = new Map<string, number>(album.pages.map((p) => [p.id, ("number" in p && p.number) || 0]));
const ALBUM_SLOTS = album.pages.flatMap((p) => ("slots" in p ? p.slots : []));
const ALBUM_HAVE = ALBUM_SLOTS.filter(Boolean).length;

const ALBUM_HINTS: Record<"fine" | "touch", Record<"closed" | "open" | "inspect", string>> = {
  fine: {
    closed: "Clique no álbum para abrir.",
    open: "Arraste a página para virar. Clique numa carta para ver.",
    inspect: "Arraste para girar. Duplo clique para virar. Esc para voltar.",
  },
  touch: {
    closed: "Toque no álbum para abrir.",
    open: "Arraste a página para virar. Toque numa carta para ver.",
    inspect: "Arraste para girar. Toque duas vezes para virar.",
  },
};

const GEM: Record<Rarity, string> = {
  Rare: "var(--gem-rare)",
  Epic: "var(--gem-epic)",
  Legendary: "var(--gem-legendary)",
  Mythic: "var(--gem-mythic)",
};

const HINTS: Record<"fine" | "touch", Record<ViewMode, string>> = {
  fine: {
    stack: "Arraste a carta do topo para fora. Duplo clique para virar.",
    fan: "Arraste para reordenar. Duplo clique para virar.",
    gallery: "Arraste para reordenar. Clique duas vezes para inspecionar.",
    focus: "Arraste para girar. Role para aproximar. Esc para voltar.",
  },
  touch: {
    stack: "Deslize a carta do topo para fora. Toque duas vezes para virar.",
    fan: "Arraste para reordenar. Toque duas vezes para virar.",
    gallery: "Arraste para reordenar. Toque de novo para inspecionar.",
    focus: "Arraste para girar. Pince para aproximar. Torça para inclinar.",
  },
};

const $ = <T extends Element>(root: ParentNode, sel: string): T => {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`HUD: ${sel} ausente`);
  return el;
};

/** Abertura: duração mínima desde o início da navegação (título + uma
 *  passada do brilho), tempo com a barra cheia, atraso da queda das cartas
 *  e tempo até remover o elemento (≥ saída do CSS + entrada da HUD). */
const INTRO_MIN_MS = 2300;
const INTRO_FULL_BAR_MS = 260;
const INTRO_REVEAL_DELAY_MS = 240;
const INTRO_EXIT_MS = 1400;

export class Hud implements AppView, AlbumView {
  private readonly top: HTMLElement;
  private readonly modes: HTMLElement;
  private readonly tabs: HTMLButtonElement[];
  private readonly info: HTMLElement;
  private readonly tools: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly loader: HTMLElement;
  private readonly fields: Record<string, HTMLElement>;
  private readonly buttons: Record<string, HTMLButtonElement>;
  private state: AppState | null = null;
  private cachedInsets: HudInsets | null = null;
  private swapTimer = 0;
  private hintCount = 0;
  private readonly pointer: "fine" | "touch";
  private section: Section = "colecao";
  private readonly sections: HTMLElement;
  private readonly sectionTabs: HTMLButtonElement[];
  private readonly albumHud: HTMLElement;
  private readonly albumFields: Record<string, HTMLElement>;
  private readonly albumButtons: Record<string, HTMLButtonElement>;
  private readonly albumNav: HTMLElement;
  private readonly albumInspect: HTMLElement;
  private readonly albumCaption: HTMLElement;
  private albumState: AlbumState | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly actions: HudActions,
  ) {
    this.top = $(root, ".top");
    this.modes = $(root, ".modes");
    this.tabs = [...root.querySelectorAll<HTMLButtonElement>(".modes__tab")];
    this.info = $(root, ".info");
    this.tools = $(root, ".tools");
    this.hint = $(root, ".hint");
    this.loader = $(root, ".loader");
    this.fields = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>("[data-field]")].map((el) => [el.dataset.field!, el]),
    );
    this.buttons = Object.fromEntries(
      [...root.querySelectorAll<HTMLButtonElement>("[data-action]")].map((el) => [el.dataset.action!, el]),
    );
    this.pointer = matchMedia("(pointer: fine)").matches ? "fine" : "touch";

    for (const tab of this.tabs) tab.addEventListener("click", () => actions.setMode(tab.dataset.mode as ViewMode));
    const bind: Record<string, () => void> = {
      flip: actions.flip,
      "send-back": actions.sendBack,
      "bring-front": actions.bringFront,
      "zoom-in": () => actions.zoom(1 / 1.25),
      "zoom-out": () => actions.zoom(1.25),
      reset: actions.reset,
      prev: actions.prev,
      next: actions.next,
    };
    for (const [name, fn] of Object.entries(bind)) this.buttons[name]?.addEventListener("click", fn);
    this.sections = $(root, ".sections");
    this.sectionTabs = [...root.querySelectorAll<HTMLButtonElement>(".sections__tab")];
    for (const tab of this.sectionTabs) tab.addEventListener("click", () => actions.setSection(tab.dataset.section as Section));
    this.albumHud = $(root, ".album-hud");
    this.albumNav = $(root, ".album-nav");
    this.albumInspect = $(root, ".album-inspect");
    this.albumCaption = $(root, ".album-caption");
    this.albumFields = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>("[data-album]")].map((el) => [el.dataset.album!, el]),
    );
    this.albumButtons = Object.fromEntries(
      [...root.querySelectorAll<HTMLButtonElement>("[data-album-action]")].map((el) => [el.dataset.albumAction!, el]),
    );
    const albumBind: Record<string, () => void> = {
      toggle: actions.album.toggle, prev: actions.album.prev, next: actions.album.next,
      back: actions.album.back, viewer: actions.album.viewer,
    };
    for (const [name, fn] of Object.entries(albumBind)) this.albumButtons[name]?.addEventListener("click", fn);

    this.setHint("stack");
    const count = root.querySelector<HTMLElement>("[data-count]");
    if (count) count.textContent = `${String(CARDS.length).padStart(2, "0")} cartas`;
  }

  // ───────── AppView ─────────

  insets(): HudInsets {
    return (this.cachedInsets ??= this.measure());
  }

  onState(s: AppState): void {
    const prev = this.state;
    this.state = s;

    if (!prev || prev.mode !== s.mode) {
      const i = VIEW_MODES.indexOf(s.mode);
      this.modes.style.setProperty("--i", String(i));
      this.tabs.forEach((t) => t.setAttribute("aria-pressed", String(t.dataset.mode === s.mode)));
      this.root.dataset.mode = s.mode;
      this.setHint(s.mode);
      this.invalidateInsets();
    }

    if (!prev || prev.selected !== s.selected) this.swapInfo(s.selected, !prev);
    // Aproximou para inspecionar: a ficha recua e a carta fica sozinha.
    this.root.classList.toggle("is-zoomed", s.zoom < 0.72);
    this.fields.side!.hidden = !s.showingBack;

    const front = s.order[0];
    this.buttons["bring-front"]!.disabled = front === s.selected || s.mode === "focus";
    this.buttons["send-back"]!.disabled = s.mode === "focus";
    this.buttons["zoom-in"]!.disabled = !s.canZoomIn;
    this.buttons["zoom-out"]!.disabled = !s.canZoomOut;
  }

  // ───────── Seções ─────────

  setSection(section: Section): void {
    this.section = section;
    this.root.dataset.section = section;
    this.sections.style.setProperty("--i", section === "album" ? "1" : "0");
    this.sectionTabs.forEach((t) => t.setAttribute("aria-pressed", String(t.dataset.section === section)));
    this.albumHud.hidden = section !== "album";
    if (section === "colecao") {
      this.root.classList.remove("is-album-card");
      if (this.state) {
        this.swapInfo(this.state.selected, true);
        this.setHint(this.state.mode);
      }
    } else {
      this.hint.textContent = ALBUM_HINTS[this.pointer][this.albumState?.open ? "open" : "closed"];
      this.hint.classList.remove("is-hidden");
    }
    this.invalidateInsets();
  }

  /** Progresso do carregamento do álbum (0..1), ou null quando pronto. */
  albumLoading(ratio: number | null): void {
    this.albumFields.meta!.textContent = ratio === null ? `${ALBUM_HAVE} de ${ALBUM_SLOTS.length} cartas` : `Abrindo o álbum · ${Math.round(ratio * 100)}%`;
    this.albumButtons.toggle!.disabled = ratio !== null;
  }

  onAlbumState(s: AlbumState): void {
    const prev = this.albumState;
    this.albumState = s;
    const inspecting = s.inspecting !== null;
    // Inspeção: a ficha da carta (a mesma da Coleção) toma o lugar da legenda.
    this.root.classList.toggle("is-album-card", inspecting);
    this.albumCaption.hidden = inspecting;
    this.albumNav.hidden = inspecting;
    this.albumInspect.hidden = !inspecting;
    if (inspecting && s.inspecting !== prev?.inspecting) {
      const idx = CARDS.findIndex((c) => c.id === s.inspecting);
      if (idx >= 0) this.swapInfo(idx, !prev?.inspecting);
      this.fields.side!.hidden = true;
    }
    const f = this.albumFields;
    if (!s.open) {
      f.eyebrow!.textContent = "Álbum da coleção";
      f.title!.textContent = "Quest of Erebor";
      f.meta!.textContent = `${ALBUM_HAVE} de ${ALBUM_SLOTS.length} cartas`;
    } else {
      const titles = [s.pages.left, s.pages.right].map((id) => PAGE_TITLE.get(id)).filter(Boolean);
      const nums = [s.pages.left, s.pages.right].map((id) => PAGE_NUMBER.get(id)).filter((n): n is number => !!n);
      f.eyebrow!.textContent = nums.length ? `Página${nums.length > 1 ? "s" : ""} ${nums.join("–")}` : "Abertura";
      f.title!.textContent = titles.length ? titles.join(" · ") : "Quest of Erebor";
      f.meta!.textContent = `${s.turned + 1} de ${s.spreads} · ${ALBUM_HAVE} de ${ALBUM_SLOTS.length} cartas`;
    }
    this.albumButtons.toggle!.textContent = s.open ? "Fechar álbum" : "Abrir álbum";
    this.albumButtons.prev!.disabled = !s.canPrev;
    this.albumButtons.next!.disabled = !s.canNext;
    if (this.section === "album") {
      const mode = inspecting ? "inspect" : s.open ? "open" : "closed";
      this.hint.textContent = ALBUM_HINTS[this.pointer][mode];
    }
    if (!prev || prev.open !== s.open || prev.inspecting !== s.inspecting) this.invalidateInsets();
  }

  // ───────── Carregamento ─────────

  progress(ratio: number): void {
    const r = Math.max(0, Math.min(1, ratio));
    this.loader.style.setProperty("--p", r.toFixed(3));
    const pct = this.loader.querySelector<HTMLElement>("[data-loader-pct]");
    if (pct) pct.textContent = `${Math.round(r * 100)}%`;
  }

  /**
   * Encerra a abertura. Espera o tempo mínimo da animação (com cache o
   * carregamento é instantâneo e a abertura não chegaria a ser vista), deixa
   * a barra cheia por um instante e então dissolve; `onReveal` dispara quando
   * a cena começa a aparecer (é quando as cartas caem).
   */
  ready(onReveal: () => void): void {
    this.progress(1);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wait = reduced ? 0 : Math.max(0, INTRO_MIN_MS - performance.now()) + INTRO_FULL_BAR_MS;
    window.setTimeout(() => {
      this.loader.classList.add("is-done");
      this.loader.setAttribute("aria-hidden", "true");
      this.root.classList.add("is-revealing");
      window.setTimeout(onReveal, reduced ? 0 : INTRO_REVEAL_DELAY_MS);
      window.setTimeout(() => {
        this.loader.remove();
        this.root.classList.remove("is-revealing");
      }, INTRO_EXIT_MS);
    }, wait);
  }

  error(message: string, retry?: () => void): void {
    this.loader.classList.add("is-error");
    $<HTMLElement>(this.loader, "[data-loader-label]").textContent = message;
    const pct = this.loader.querySelector<HTMLElement>("[data-loader-pct]");
    if (pct) pct.hidden = true;
    const btn = $<HTMLButtonElement>(this.loader, ".loader__retry");
    btn.hidden = !retry;
    if (retry) btn.onclick = retry;
  }

  // ───────── Dica ─────────

  /** Some depois de algumas interações: quem já aprendeu não precisa ler. */
  noteInteraction(): void {
    this.hintCount++;
    if (this.hintCount === 6) this.hint.classList.add("is-hidden");
  }

  private setHint(mode: ViewMode): void {
    this.hint.textContent = HINTS[this.pointer][mode];
    if (this.hintCount < 6) this.hint.classList.remove("is-hidden");
  }

  // ───────── Internos ─────────

  invalidateInsets(): void {
    this.cachedInsets = null;
  }

  private swapInfo(id: number, immediate: boolean): void {
    const card = CARDS[id];
    if (!card) return;
    const write = () => {
      this.fields.rarity!.textContent = RARITY_LABEL[card.rarity];
      this.fields.name!.textContent = card.name;
      this.fields.traits!.textContent = card.traits.join(" · ");
      // Cenários trazem um selo no lugar do poder; sem rótulo para não repetir.
      this.fields.power!.textContent = card.power === null ? (card.badge ?? "") : String(card.power);
      this.fields.powerLabel!.textContent = card.power === null ? "" : "Poder";
      this.fields.number!.textContent = card.number;
      this.fields.rarity!.parentElement!.style.setProperty("--gem", GEM[card.rarity]);
      this.invalidateInsets();
    };
    window.clearTimeout(this.swapTimer);
    if (immediate) return write();
    this.info.classList.add("is-swapping");
    this.swapTimer = window.setTimeout(() => {
      write();
      this.info.classList.remove("is-swapping");
    }, 170);
  }

  /**
   * Duas opções de enquadramento: `full` reserva toda a faixa inferior da HUD;
   * `compact` só a margem, válido quando o conteúdo cabe na coluna central
   * livre entre os blocos dos cantos (`column`, fração da largura).
   */
  private measure(): HudInsets {
    const W = Math.max(1, window.innerWidth), H = Math.max(1, window.innerHeight);
    const pad = 18;
    // A dica some só por opacidade: o espaço fica reservado e a câmera não pula.
    const hintBox = getComputedStyle(this.hint).display === "none" ? null : this.hint.getBoundingClientRect();
    const top = (Math.max(this.top.getBoundingClientRect().bottom, hintBox?.bottom ?? 0) + pad) / H;
    const album = this.section === "album";
    const info = (album ? this.albumCaption : this.info).getBoundingClientRect();
    const tools = (album ? this.albumNav : this.tools).getBoundingClientRect();
    const hudTop = Math.min(info.top, tools.top);
    const side = { left: 0.03, right: 0.03 };
    const full: Insets = { top, bottom: Math.min(0.45, (H - hudTop + pad) / H), ...side };
    const inCorners = info.right < W * 0.42 && tools.left > W * 0.58;
    const column = inCorners ? 1 - (2 * Math.max(info.right + pad, W - tools.left + pad)) / W : 0;
    return {
      full,
      compact: inCorners ? { top, bottom: (pad + 24) / H, ...side } : null,
      column,
    };
  }
}
