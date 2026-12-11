// Level definitions: topics, the Journey chapters and their levels, Quick Play and Daily Challenge recipes.
import type { Tier } from '../logic/types';

export type Topic = 'world' | 'europe' | 'asia' | 'africa' | 'americas' | 'oceania' | 'usa';
export type QType = 'map' | 'flag' | 'name_to_flag' | 'capital' | 'bigger' | 'borders';

/** Tier weights for a level, in order very_easy..very_hard. */
export type TierMix = [number, number, number, number, number];

export const TIER_MIX: Record<string, TierMix> = {
  ve: [1, 0, 0, 0, 0],
  ve_e: [0.6, 0.4, 0, 0, 0],
  e: [0.2, 0.8, 0, 0, 0],
  e_m: [0, 0.5, 0.5, 0, 0],
  m: [0, 0.2, 0.8, 0, 0],
  m_h: [0, 0, 0.5, 0.5, 0],
  h: [0, 0, 0.2, 0.8, 0],
  h_vh: [0, 0, 0, 0.5, 0.5],
  vh: [0, 0, 0, 0.3, 0.7],
  mixed: [0.22, 0.24, 0.22, 0.18, 0.14],
  boss_easy: [0.3, 0.4, 0.3, 0, 0],
  boss_mid: [0, 0.3, 0.4, 0.3, 0],
  boss_hard: [0, 0, 0.3, 0.4, 0.3],
};

/** Question types in the order the Journey introduces them. */
export const TYPE_ORDER: QType[] = ['map', 'flag', 'name_to_flag', 'capital', 'bigger', 'borders'];

export type ChapterDef = {
  id: string;
  starsToOpen: number;   // total Journey stars needed to open the chapter (plus the previous boss cleared)
  icon: string;          // icon name (Material Community Icons) for the path and home
  /** the question type this chapter brings in (its third level teaches it, one notch easier); null: nothing new */
  introduces: QType | null;
};

// ---------------------------------------------------------------- the Journey
// One road for everyone, the whole world, every kind of question mixed. It starts with famous countries on the map
// and famous flags, brings in one new kind of question per chapter, and gets harder level by level from the very
// first to the last, with a breather after each boss. Places that only some players care about (the US states, one
// continent in depth) are Packs, below.

export const CHAPTERS: ChapterDef[] = [
  { id: 'first_steps', starsToOpen: 0, icon: 'earth', introduces: null },
  { id: 'around_world', starsToOpen: 14, icon: 'airplane', introduces: 'name_to_flag' },
  { id: 'capital_cities', starsToOpen: 30, icon: 'city-variant', introduces: 'capital' },
  { id: 'size_matters', starsToOpen: 46, icon: 'resize', introduces: 'bigger' },
  { id: 'good_neighbours', starsToOpen: 62, icon: 'vector-difference', introduces: 'borders' },
  { id: 'pathfinder', starsToOpen: 78, icon: 'compass', introduces: null },
  { id: 'wayfarer', starsToOpen: 94, icon: 'map-legend', introduces: null },
  { id: 'trailblazer', starsToOpen: 110, icon: 'map-marker-path', introduces: null },
  { id: 'mapmaker', starsToOpen: 126, icon: 'map-search', introduces: null },
  { id: 'world_expert', starsToOpen: 142, icon: 'compass-rose', introduces: null },
  { id: 'grand_tour', starsToOpen: 158, icon: 'earth-arrow-right', introduces: null },
  { id: 'living_legend', starsToOpen: 174, icon: 'crown', introduces: null },
];

const LEVELS_PER_CHAPTER = 10;

/** What each level of a chapter asks, by position: one kind of question in focus or a mix, so two levels in a row
 *  never feel the same. The last one is the boss (a mix of everything so far). */
const SHAPE: ('map' | 'flags' | 'new' | 'mix' | 'boss')[] = ['map', 'flags', 'new', 'mix', 'map', 'flags', 'mix', 'new', 'mix', 'boss'];

/** Difficulty on a 0 (very easy) .. 4 (very hard) scale for level i of chapter c. It climbs through the whole
 *  Journey; each chapter starts a little below where the previous boss was. */
export function journeyDifficulty(c: number, i: number, boss: boolean): number {
  const n = CHAPTERS.length;
  const start = 3.55 * Math.pow(c / (n - 1), 1.15);
  const span = 0.55;
  return Math.min(4, start + (span * i) / (LEVELS_PER_CHAPTER - 1) + (boss ? 0.3 : 0));
}

/** Tier weights centred on a difficulty: a smooth bell, so a level is mostly its tier with a little of the
 *  neighbours (and never two tiers away). */
export function mixFor(d: number): TierMix {
  const w = [0, 1, 2, 3, 4].map((k) => Math.exp(-((k - d) ** 2) / (2 * 0.5 * 0.5)));
  const kept = w.map((x) => (x < 0.06 ? 0 : x));
  const sum = kept.reduce((a, b) => a + b, 0) || 1;
  return kept.map((x) => Math.round((x / sum) * 100) / 100) as TierMix;
}

/** The question types a Journey level uses (shares add up to 1). */
export function journeyTypes(c: number, i: number): Partial<Record<QType, number>> {
  const known = new Set<QType>(['map', 'flag']);
  for (let k = 0; k <= c; k++) if (CHAPTERS[k].introduces) known.add(CHAPTERS[k].introduces!);
  const newest = CHAPTERS[c].introduces;
  const flagKind: QType = known.has('name_to_flag') && i % 2 === 1 ? 'name_to_flag' : 'flag';
  const shape = SHAPE[i];
  if (c === 0 && i < 2) return shape === 'flags' ? { flag: 1 } : { map: 1 }; // the very start: one kind at a time
  // the newest kind is taught in its own level; in later chapters "new" levels revisit the special kinds
  const special: QType[] = (['capital', 'bigger', 'borders'] as QType[]).filter((x) => known.has(x));
  const fresh: QType | null = newest ?? (special.length ? special[(c + i) % special.length] : null);
  switch (shape) {
    case 'map':
      return known.has('capital') ? { map: 0.8, capital: 0.2 } : { map: 1 };
    case 'flags':
      return flagKind === 'name_to_flag' ? { flag: 0.5, name_to_flag: 0.5 } : { flag: 1 };
    case 'new':
      return fresh ? { [fresh]: 0.6, map: 0.4 } : { map: 0.5, flag: 0.5 };
    case 'mix':
    case 'boss': {
      // a bit of everything known, maps and flags first
      const share: Partial<Record<QType, number>> = {};
      const base: Record<QType, number> = { map: 0.35, flag: 0.25, name_to_flag: 0.1, capital: 0.15, bigger: 0.08, borders: 0.07 };
      let sum = 0;
      for (const t of TYPE_ORDER) if (known.has(t)) sum += base[t];
      for (const t of TYPE_ORDER) if (known.has(t)) share[t] = Math.round((base[t] / sum) * 100) / 100;
      return share;
    }
  }
  return { map: 1 };
}

// ---------------------------------------------------------------- packs
// Packs are separate roads for a place or a kind of question in depth. Each opens for free at a player level, or
// earlier for coins. They use the same levels, stars, hearts and boss chests as the Journey, but do not count
// towards opening Journey chapters.

const RAMP_EASY = ['ve', 've', 've', 've_e', 've_e', 'e', 'e', 'e_m', 'e_m', 'boss_easy'];
const RAMP_MID = ['ve_e', 'e', 'e', 'e_m', 'e_m', 'm', 'm', 'm_h', 'm_h', 'boss_mid'];
const RAMP_HARD = ['e_m', 'm', 'm', 'm_h', 'm_h', 'h', 'h', 'h_vh', 'h_vh', 'boss_hard'];

export type PackDef = {
  id: string;
  topic: Topic;
  icon: string;
  color: string;          // the pack card's colour
  openLevel: number;      // opens for free at this player level
  price: number;          // coins to open it before that
  /** its levels, in order: question types and the tier ramp (the last entry of each part is a boss) */
  parts: { types: Partial<Record<QType, number>>; ramp: string[] }[];
};

export const PACKS: PackDef[] = [
  { id: 'europe', topic: 'europe', icon: 'castle', color: '#2563EB', openLevel: 4, price: 400,
    parts: [{ types: { map: 0.6, capital: 0.2, flag: 0.1, borders: 0.1 }, ramp: RAMP_MID }] },
  { id: 'americas', topic: 'americas', icon: 'pine-tree', color: '#059669', openLevel: 6, price: 500,
    parts: [{ types: { map: 0.6, flag: 0.15, capital: 0.15, bigger: 0.1 }, ramp: RAMP_MID }] },
  { id: 'usa_states', topic: 'usa', icon: 'flag-variant', color: '#DC2626', openLevel: 8, price: 600,
    parts: [{ types: { map: 1 }, ramp: RAMP_EASY }, { types: { map: 0.6, borders: 0.2, bigger: 0.2 }, ramp: RAMP_HARD }] },
  { id: 'asia', topic: 'asia', icon: 'temple-buddhist', color: '#D97706', openLevel: 10, price: 700,
    parts: [{ types: { map: 0.6, name_to_flag: 0.15, capital: 0.15, borders: 0.1 }, ramp: RAMP_MID }] },
  { id: 'flag_master', topic: 'world', icon: 'flag-checkered', color: '#7C3AED', openLevel: 12, price: 800,
    parts: [{ types: { flag: 0.6, name_to_flag: 0.4 }, ramp: RAMP_HARD }] },
  { id: 'africa', topic: 'africa', icon: 'elephant', color: '#B45309', openLevel: 14, price: 800,
    parts: [{ types: { map: 0.6, flag: 0.15, capital: 0.15, borders: 0.1 }, ramp: RAMP_MID }] },
  { id: 'usa_capitals', topic: 'usa', icon: 'bank', color: '#1D4ED8', openLevel: 16, price: 900,
    parts: [{ types: { capital: 1 }, ramp: RAMP_HARD }] },
  { id: 'oceania', topic: 'oceania', icon: 'palm-tree', color: '#0891B2', openLevel: 18, price: 900,
    parts: [{ types: { map: 0.5, flag: 0.2, capital: 0.2, bigger: 0.1 }, ramp: RAMP_MID }] },
  { id: 'capital_master', topic: 'world', icon: 'city-variant', color: '#0F766E', openLevel: 20, price: 1000,
    parts: [{ types: { capital: 1 }, ramp: RAMP_HARD }] },
];

export const PACK_BY_ID: Record<string, PackDef> = Object.fromEntries(PACKS.map((p) => [p.id, p]));

export type LevelDef = {
  id: string;            // "first_steps-3", "europe-2"
  chapter: string;       // the chapter's id, or the pack's id
  chapterIndex: number;  // Journey chapter, -1 for a pack level
  pack: string | null;   // the pack's id, null on the Journey
  index: number;         // 0-based inside the chapter or pack
  globalIndex: number;   // 0-based along the Journey, or along the pack
  topic: Topic;
  types: Partial<Record<QType, number>>;
  mix: TierMix;
  boss: boolean;
  teaches: QType | null; // this level brings in a new kind of question
};

export const LEVELS: LevelDef[] = CHAPTERS.flatMap((c, ci) =>
  Array.from({ length: LEVELS_PER_CHAPTER }, (_, i) => {
    const boss = i === LEVELS_PER_CHAPTER - 1;
    const teaches = c.introduces && i === 2 ? c.introduces : null;
    return {
      id: `${c.id}-${i + 1}`,
      chapter: c.id,
      chapterIndex: ci,
      pack: null,
      index: i,
      globalIndex: ci * LEVELS_PER_CHAPTER + i,
      topic: 'world' as Topic,
      types: journeyTypes(ci, i),
      // a level that teaches something new is one notch easier
      mix: mixFor(Math.max(0, journeyDifficulty(ci, i, boss) - (teaches ? 0.8 : 0))),
      boss,
      teaches,
    };
  }),
);

export const PACK_LEVELS: Record<string, LevelDef[]> = Object.fromEntries(PACKS.map((p) => {
  const levels = p.parts.flatMap((part) => part.ramp.map((m, i) => ({ types: part.types, mix: TIER_MIX[m], boss: i === part.ramp.length - 1 })));
  return [p.id, levels.map((l, i) => ({
    id: `${p.id}-${i + 1}`, chapter: p.id, chapterIndex: -1, pack: p.id, index: i, globalIndex: i, topic: p.topic,
    types: l.types, mix: l.mix, boss: l.boss, teaches: null,
  }))];
}));

export const LEVEL_BY_ID: Record<string, LevelDef> = Object.fromEntries(
  [...LEVELS, ...Object.values(PACK_LEVELS).flat()].map((l) => [l.id, l]),
);

/** The string key of a level's chapter or pack name. */
export function groupNameKey(l: LevelDef): string {
  return l.pack ? `pack_${l.pack}` : `chapter_${l.chapter}`;
}

/** The very first round: the video, playable. */
export const FIRST_ROUND = { levelId: 'first_steps-1', next: 'first_steps-2', topic: 'world' as Topic, types: { map: 1 }, mix: TIER_MIX.ve, firstIds: ['US', 'BR', 'AU'] };

/** Daily Challenge: same for everyone; seeded by the date. */
export const DAILY_RECIPE: { topic: Topic; type: QType; count: number }[] = [
  { topic: 'world', type: 'map', count: 4 },
  { topic: 'world', type: 'bigger', count: 1 },
  { topic: 'world', type: 'capital', count: 1 },
  { topic: 'world', type: 'flag', count: 2 },
  { topic: 'usa', type: 'map', count: 2 },
];

/** Quick Play menu: like the video formats. */
export const QUICK_TOPICS: { id: string; topic: Topic; type: QType }[] = [
  { id: 'world_map', topic: 'world', type: 'map' },
  { id: 'usa_map', topic: 'usa', type: 'map' },
  { id: 'world_flags', topic: 'world', type: 'flag' },
  { id: 'europe_map', topic: 'europe', type: 'map' },
  { id: 'asia_map', topic: 'asia', type: 'map' },
  { id: 'africa_map', topic: 'africa', type: 'map' },
  { id: 'americas_map', topic: 'americas', type: 'map' },
  { id: 'oceania_map', topic: 'oceania', type: 'map' },
  { id: 'europe_flags', topic: 'europe', type: 'flag' },
  { id: 'pick_flag', topic: 'world', type: 'name_to_flag' },
  { id: 'world_capitals', topic: 'world', type: 'capital' },
  { id: 'europe_capitals', topic: 'europe', type: 'capital' },
  { id: 'usa_capitals', topic: 'usa', type: 'capital' },
  { id: 'world_bigger', topic: 'world', type: 'bigger' },
  { id: 'world_borders', topic: 'world', type: 'borders' },
  { id: 'usa_borders', topic: 'usa', type: 'borders' },
];

export const TIERS: Tier[] = ['very_easy', 'easy', 'medium', 'hard', 'very_hard'];
