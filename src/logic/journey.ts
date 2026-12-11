import { balance } from '../config/balance';
import { CHAPTERS, LEVELS, LEVEL_BY_ID, PACK_BY_ID, PACK_LEVELS, PACKS, type LevelDef } from '../config/levels';
import type { SaveState } from './save';

/** Stars on the Journey (packs have their own and do not open Journey chapters). */
export function totalStars(s: SaveState): number {
  let n = 0;
  for (const l of LEVELS) n += s.journey.stars[l.id] ?? 0;
  return n;
}

/** The levels of a Journey chapter or of a pack. */
export function groupLevels(id: string): LevelDef[] {
  return PACK_LEVELS[id] ?? LEVELS.filter((l) => l.chapter === id);
}

export function chapterStars(s: SaveState, chapterId: string): { have: number; max: number } {
  const ls = groupLevels(chapterId);
  return { have: ls.reduce((a, l) => a + (s.journey.stars[l.id] ?? 0), 0), max: ls.length * 3 };
}

// ---------------------------------------------------------------- packs

/** A pack can be played: bought, or the player has reached its level. */
export function packOpen(s: SaveState, id: string): boolean {
  const p = PACK_BY_ID[id];
  return !!p && (s.packs.owned.includes(id) || s.level >= p.openLevel);
}

/** Open a pack early for coins. */
export function buyPack(s: SaveState, id: string): { state: SaveState; ok: boolean; reason?: 'coins' | 'open' | 'unknown' } {
  const p = PACK_BY_ID[id];
  if (!p) return { state: s, ok: false, reason: 'unknown' };
  if (packOpen(s, id)) return { state: s, ok: false, reason: 'open' };
  if (s.coins < p.price) return { state: s, ok: false, reason: 'coins' };
  return { state: { ...s, coins: s.coins - p.price, packs: { ...s.packs, owned: [...s.packs.owned, id] } }, ok: true };
}

/** Packs that are open and not started yet: shown as a number on the Packs button. */
export function freshPacks(s: SaveState): number {
  return PACKS.filter((p) => packOpen(s, p.id) && !(s.journey.stars[PACK_LEVELS[p.id][0].id] ?? 0)).length;
}

/** The level a pack points at: the first open level without a star, else the last one. */
export function currentPackLevel(s: SaveState, id: string): LevelDef {
  const ls = PACK_LEVELS[id];
  let last = ls[0];
  for (const l of ls) {
    if (!isLevelOpen(s, l)) break;
    last = l;
    if (!s.journey.stars[l.id]) return l;
  }
  return last;
}

export type ChapterLock = { open: boolean; needStars: number; needBoss: string | null };

export function chapterLock(s: SaveState, chapterIndex: number): ChapterLock {
  const c = CHAPTERS[chapterIndex];
  if (chapterIndex === 0) return { open: true, needStars: 0, needBoss: null };
  const prev = CHAPTERS[chapterIndex - 1];
  const prevBoss = LEVELS.filter((l) => l.chapter === prev.id).slice(-1)[0];
  const bossOk = (s.journey.stars[prevBoss.id] ?? 0) > 0;
  const stars = totalStars(s);
  return { open: bossOk && stars >= c.starsToOpen, needStars: Math.max(0, c.starsToOpen - stars), needBoss: bossOk ? null : prevBoss.id };
}

export function isLevelOpen(s: SaveState, l: LevelDef): boolean {
  if (l.pack) {
    if (!packOpen(s, l.pack)) return false;
    return l.index === 0 || (s.journey.stars[PACK_LEVELS[l.pack][l.index - 1].id] ?? 0) > 0;
  }
  if (!chapterLock(s, l.chapterIndex).open) return false;
  if (l.globalIndex === 0) return true;
  const prev = LEVELS[l.globalIndex - 1];
  return (s.journey.stars[prev.id] ?? 0) > 0;
}

/** The level the Journey points at: the first open level without a star, else the last open level. */
export function currentLevel(s: SaveState): LevelDef {
  let last = LEVELS[0];
  for (const l of LEVELS) {
    if (!isLevelOpen(s, l)) break;
    last = l;
    if (!s.journey.stars[l.id]) return l;
  }
  return last;
}

export function nextLevelAfter(s: SaveState, id: string): LevelDef | null {
  const l = LEVEL_BY_ID[id];
  if (!l) return null;
  const n = l.pack ? PACK_LEVELS[l.pack][l.index + 1] : LEVELS[l.globalIndex + 1];
  return n && isLevelOpen(s, n) ? n : null;
}

// ---------------------------------------------------------------- hearts

/** Hearts after regeneration at `now`. One comes back every refillMinutes. */
export function heartsNow(s: SaveState, now: number): { count: number; since: number; nextInMs: number } {
  const { max, refillMinutes } = balance.hearts;
  const per = refillMinutes * 60000;
  let { count, since } = s.hearts;
  if (count >= max) return { count: max, since: now, nextInMs: 0 };
  if (now < since) since = now; // clock set back
  const gained = Math.floor((now - since) / per);
  count = Math.min(max, count + gained);
  since = count >= max ? now : since + gained * per;
  return { count, since, nextInMs: count >= max ? 0 : per - (now - since) };
}

export function syncHearts(s: SaveState, now: number): SaveState {
  const h = heartsNow(s, now);
  if (h.count === s.hearts.count && h.since === s.hearts.since) return s;
  return { ...s, hearts: { count: h.count, since: h.since } };
}

export function loseHeart(s: SaveState, now: number): SaveState {
  if (!balance.hearts.enabled) return s;
  const h = heartsNow(s, now);
  const count = Math.max(0, h.count - 1);
  return { ...s, hearts: { count, since: h.count >= balance.hearts.max ? now : h.since } };
}

export function canPlayJourney(s: SaveState, now: number): boolean {
  return !balance.hearts.enabled || heartsNow(s, now).count > 0;
}

export function refillHearts(s: SaveState, now: number, n: number = balance.hearts.max): SaveState {
  const h = heartsNow(s, now);
  return { ...s, hearts: { count: Math.min(balance.hearts.max, h.count + n), since: now } };
}

/** "N more stars to open <chapter>" for the next locked chapter, if any. */
export function nextChapterGoal(s: SaveState): { chapterIndex: number; needStars: number; needBoss: string | null } | null {
  for (let i = 1; i < CHAPTERS.length; i++) {
    const lock = chapterLock(s, i);
    if (!lock.open) return { chapterIndex: i, ...lock };
  }
  return null;
}
