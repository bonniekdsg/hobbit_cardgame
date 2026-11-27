/**
 * Metadados das cartas, transcritos das artes da coleção em português
 * (refs/colecao-pt). Nomes, traços, poder e número como impressos.
 * `node` é o nome do objeto exportado do Blender (tools/build_cards.py) e a
 * ordem aqui é a ordem inicial da coleção (topo da pilha primeiro).
 */

export type Rarity = "Rare" | "Epic" | "Legendary" | "Mythic";

export interface CardData {
  readonly id: string;
  readonly node: string;
  readonly name: string;
  readonly traits: readonly string[];
  /** Poder impresso; `null` nas cartas de cenário, que trazem um selo. */
  readonly power: number | null;
  /** Selo no lugar do poder (ex.: "Campo", "Cenário"). */
  readonly badge?: string;
  readonly kind: "Character" | "Scenario";
  readonly rarity: Rarity;
  readonly number: string;
}

/** Rótulos como impressos nas cartas (masculino: "o card"). */
export const RARITY_LABEL: Record<Rarity, string> = {
  Rare: "Raro",
  Epic: "Épico",
  Legendary: "Legendário",
  Mythic: "Mítico",
};

const dwarf = (id: string, name: string, role: string): CardData => ({
  id,
  node: `Card_${name}`,
  name,
  traits: ["Anão", "Guerreiro", role],
  power: 140,
  kind: "Character",
  rarity: "Rare",
  number: "019/120",
});

export const CARDS: readonly CardData[] = [
  { id: "bilbo", node: "Card_Bilbo", name: "Bilbo Baggins", traits: ["Hobbit", "Andarilho", "Herói"], power: 120, kind: "Character", rarity: "Epic", number: "001/120" },
  { id: "gandalf", node: "Card_Gandalf", name: "Gandalf, o Cinzento", traits: ["Mago", "Guias", "Lenda"], power: 150, kind: "Character", rarity: "Legendary", number: "001/120" },
  { id: "thorin", node: "Card_Thorin", name: "Thorin Escudo de Carvalho", traits: ["Anão", "Rei", "Guerreiro"], power: 140, kind: "Character", rarity: "Epic", number: "012/120" },
  dwarf("balin", "Balin", "Conselheiro"),
  dwarf("dwalin", "Dwalin", "Escultor"),
  dwarf("fili", "Fili", "Explorador"),
  dwarf("kili", "Kili", "Conselheiro"),
  { id: "bard", node: "Card_Bard", name: "Bard, o Arqueiro", traits: ["Homem", "Arqueiro", "Guerreiro"], power: 130, kind: "Character", rarity: "Rare", number: "002/120" },
  { id: "smaug", node: "Card_Smaug", name: "Smaug", traits: ["Dragão", "Fogo", "Tirano"], power: 190, kind: "Character", rarity: "Mythic", number: "007/120" },
  { id: "erebor", node: "Card_Erebor", name: "Erebor", traits: ["Cenário", "Montanha", "Reino"], power: null, badge: "Cenário", kind: "Scenario", rarity: "Epic", number: "001/120" },
  { id: "hobbiton", node: "Card_Hobbiton", name: "Hobbiton", traits: ["Cenário", "Shire", "Paraíso"], power: null, badge: "Campo", kind: "Scenario", rarity: "Rare", number: "001/120" },
];
