// The map as textures. This is what makes the map cheap to draw.
//
// Drawing the land as vector outlines costs the phone tens of thousands of points per frame, and a camera move is
// 60 such frames a second. Here the land is painted ONCE into images, on the JS thread (never the drawing thread):
// - a world layer: the whole map at low resolution, used while the camera is far out or on the way;
// - a view layer: exactly what a camera position shows, pixel for pixel, so the map at rest is as sharp as vectors.
// A frame is then a handful of images moved by the camera transform.
import { FilterMode, MipmapMode, PaintStyle, Skia, type SkCanvas, type SkImage, type SkPaint } from '@shopify/react-native-skia';
import { Dimensions, PixelRatio } from 'react-native';
import type { Topic } from '../config/levels';
import { COUNTRIES, STATES } from '../data/gameData';
import type { Scene } from '../logic/types';
import { map as M, type MapTheme } from '../theme';
import { lodFor, WORLD_TOP, WRAP, type Box, type Cam } from './camera';
import { backgroundIds, graticulePath, inScopeFn, itemPath, whenIdle, type Lod, type Rect4 } from './shapes';

/** An image of the map, where it sits in map units, and how fine it is (image pixels per map unit). */
export type Layer = { image: SkImage; x: number; y: number; w: number; h: number; ppu: number; scene: Scene; theme?: string };
/** A shared world image is freed as soon as another map theme is chosen: a screen still holding one in its state
 *  (one hidden under another while the theme changed) must not draw it, Skia throws on a freed image. */
export const ofTheme = (l: Layer | null, theme: MapTheme): Layer | null => (l && l.theme === theme.id ? l : null);
/** What the map shows at one camera position: the exact view, and a coarser image of the land around it. */
export type Stop = { view: Layer; around: Layer | null };
/** A layer on screen. `leaving`: the camera is flying away from it. */
export type ShownLayer = Layer & { leaving?: boolean };

const MAX_VIEW_PX = 4_600_000;   // a view layer never has more pixels than this (large tablets render a little softer)
const MARGIN = 0.02;             // a view layer extends this share of the screen beyond the view on each side
const AROUND_SPAN = 2.6;         // the image around a view covers this many screens each way...
const MAX_AROUND_PX = 2_200_000; // ...with at most this many pixels
/** A layer the camera is leaving is drawn until it is this many times smaller than painted (smaller would shimmer). */
export const MAX_SHRINK = 2.2;
/** A layer the camera flies to fades in between these sizes (1 = as painted): the land sharpens as the camera
 *  arrives, instead of a sharp rectangle growing in the middle of a soft picture. */
export const FADE_IN = [0.68, 0.92] as const;

type DrawOpts = {
  scene: Scene; topic: Topic | 'all'; theme: MapTheme; lod: Lod;
  rect: Rect4;        // map units covered
  ppu: number;        // pixels per map unit
  dp: number;         // pixels per screen point: line widths and the shadow offset are given in points
  done?: string[];
  doneColor?: string; // tint of the `done` places (default: the theme's)
};

// paints made by fill() and stroke() for the land steps being built: landSteps hands them to its last step
const made: SkPaint[] = [];

function fill(color: string): SkPaint {
  const p = Skia.Paint();
  made.push(p);
  p.setAntiAlias(true);
  p.setColor(Skia.Color(color));
  return p;
}
function stroke(color: string, width: number): SkPaint {
  const p = fill(color);
  p.setStyle(PaintStyle.Stroke);
  p.setStrokeWidth(width);
  return p;
}

/** The land as a list of small drawing steps (one outline each), so a big image can be painted a few at a time. */
function landSteps(c: SkCanvas, o: DrawOpts): (() => void)[] {
  const { scene, theme: th, rect, ppu, lod } = o;
  const usa = scene === 'usa';
  const u = o.dp / ppu; // one screen point in map units
  const px = 1 / ppu;   // one pixel of this image: no line is thinner, or it would fade away in the coarse layers
  const steps: (() => void)[] = [];
  steps.push(() => {
    c.scale(ppu, ppu);
    c.translate(-rect[0], -rect[1]);
  });
  // the world repeats sideways: which copies of it touch this rectangle
  const ks: number[] = [];
  if (usa) ks.push(0);
  else for (let k = Math.floor((rect[0] + WRAP / 2) / WRAP) - 1; k <= Math.floor((rect[2] + WRAP / 2) / WRAP) + 1; k++) ks.push(k);
  const pad = 6 * u;
  const visible = (b: number[], k: number) => b[0] + k * WRAP <= rect[2] + pad && b[2] + k * WRAP >= rect[0] - pad && b[1] <= rect[3] + pad && b[3] >= rect[1] - pad;

  const inScope = usa ? () => true : inScopeFn(o.topic);
  const items = usa ? STATES : COUNTRIES;
  type Ref = { id: string; k: number };
  const scope: Ref[] = [];
  const other: Ref[] = [];
  for (const it of items) {
    const list = inScope(it as (typeof COUNTRIES)[number]) ? scope : other;
    for (const k of ks) if (visible(it.bbox, k)) list.push({ id: it.id, k });
  }
  if (usa) for (const id of backgroundIds('usa')) other.push({ id, k: 0 });

  const each = (list: Ref[], paint: SkPaint, dy = 0) => {
    for (const { id, k } of list) {
      steps.push(() => {
        const p = itemPath(scene, id, lod);
        if (!p) return;
        if (k === 0 && dy === 0) return c.drawPath(p, paint);
        c.save();
        c.translate(k * WRAP, dy);
        c.drawPath(p, paint);
        c.restore();
      });
    }
  };

  if (!usa) {
    const gp = stroke(th.graticule, Math.max(0.8 * u, 0.8 * px));
    for (const k of ks) {
      steps.push(() => {
        const g = graticulePath();
        if (!g) return;
        c.save();
        c.translate(k * WRAP, 0);
        c.drawPath(g, gp);
        c.restore();
      });
    }
  }
  // paper cut-out: the quiz land's shadow, a few points below it
  each(scope, fill(th.shadow), M.shadowOffset * u);
  each(other, fill(th.other));
  each(other, stroke(th.otherEdge, Math.max(M.edge * 0.8 * u, px)));
  each(scope, fill(th.land));
  each(scope, stroke(th.landEdge, Math.max(M.edge * u, px)));
  if (o.done?.length) {
    const ids = new Set(o.done);
    const done = [...scope, ...other].filter((x) => ids.has(x.id));
    each(done, fill(o.doneColor ?? th.done));
    each(done, stroke(th.landEdge, Math.max(M.edge * u, px)));
  }
  // the last step frees this image's paints at once (not whenever the garbage collector runs)
  const paints = made.splice(0);
  steps.push(() => paints.forEach((x) => x.dispose()));
  return steps;
}

/** Painting times, newest last (read by the automated play sessions). */
export const paintLog: { ms: number; px: number; lod: Lod }[] = [];
if (typeof document !== 'undefined') (globalThis as unknown as Record<string, unknown>).__paintLog = paintLog;

type Disposable = { dispose?: () => void };

function paint(wPx: number, hPx: number, o: DrawOpts): SkImage | null {
  let surface: ReturnType<typeof Skia.Surface.Make> = null;
  try {
    const t0 = performance.now();
    surface = Skia.Surface.Make(wPx, hPx);
    if (!surface) return null;
    for (const step of landSteps(surface.getCanvas(), o)) step();
    surface.flush();
    const image = surface.makeImageSnapshot();
    paintLog.push({ ms: Math.round(performance.now() - t0), px: wPx * hPx, lod: o.lod });
    if (paintLog.length > 60) paintLog.shift();
    return image;
  } catch {
    return null;
  } finally {
    // also when painting failed: a view-sized surface is several MB
    (surface as unknown as Disposable | null)?.dispose?.();
  }
}

// ---------------------------------------------------------------- world layers (one per scene, colouring and theme)

// The world is painted finer than a screen needs when it shows the whole map, because the camera also sees it
// zoomed in: right after leaving a place and just before reaching one. 4096 is every phone GPU's safe texture width.
// Sized by the screen's real pixels, not its density: the home globe at rest is about 0.46 x the screen's short side
// in radius, so 3072 px around the world (489 px per radian) is already one texel per pixel on a 1080 px wide phone.
// 4096 there cost 45 MB more per world image (its CPU copy and its GPU texture, plus the half-size one) and a longer
// paint; only screens wider than about 1100 px need it.
const SHORT_SIDE_PX = Math.min(Dimensions.get('screen').width, Dimensions.get('screen').height) * PixelRatio.get();
const WORLD_PX = SHORT_SIDE_PX > 1100 ? 4096 : 3072;
const USA_PX = 2048;

type World = { layer: Layer | null; used: number; failed: boolean; finish: () => Layer | null; drop: () => void };
const worlds = new Map<string, World>();
let clock = 0;

function usaBounds(): Rect4 {
  let b: Rect4 = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x0: number, y0: number, x1: number, y1: number) => (b = [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)]);
  for (const s of STATES) add(s.bbox[0], s.bbox[1], s.bbox[2], s.bbox[3]);
  for (const id of backgroundIds('usa')) {
    const r = itemPath('usa', id, 2)?.getBounds();
    if (r) add(r.x, r.y, r.x + r.width, r.y + r.height);
  }
  return b;
}

/** Start a world layer. It is painted step by step: by `finish()` at once, or a few steps at a time by `step()`. */
function startWorld(scene: Scene, topic: Topic | 'all', theme: MapTheme): World & { step: () => void } {
  const rect: Rect4 = scene === 'world' ? [-WRAP / 2, WORLD_TOP, WRAP / 2, 128] : usaBounds();
  const w = rect[2] - rect[0];
  const wPx = scene === 'world' ? WORLD_PX : USA_PX;
  const ppu = wPx / w;
  const hPx = Math.min(4096, Math.ceil((rect[3] - rect[1]) * ppu));
  let surface: ReturnType<typeof Skia.Surface.Make> = null;
  let steps: (() => void)[] = [];
  let at = 0;
  let spent = 0;
  const one = () => {
    const t0 = performance.now();
    try {
      if (!surface) {
        surface = Skia.Surface.Make(wPx, hPx);
        if (!surface) throw new Error('no surface');
        steps = landSteps(surface.getCanvas(), { scene, topic, theme, lod: 2, rect, ppu, dp: 1 });
      } else if (at < steps.length) steps[at++]();
      if (surface && at >= steps.length && !world.layer) {
        surface.flush();
        world.layer = { image: surface.makeImageSnapshot(), x: rect[0], y: rect[1], w, h: hPx / ppu, ppu, scene, theme: theme.id };
        (surface as unknown as Disposable).dispose?.();
        surface = null;
        paintLog.push({ ms: Math.round(spent + performance.now() - t0), px: wPx * hPx, lod: 2 });
      }
    } catch {
      world.failed = true;
    }
    spent += performance.now() - t0;
  };
  const world: World & { step: () => void } = {
    layer: null,
    used: ++clock,
    failed: false,
    step: () => {
      if (!world.layer && !world.failed) one();
    },
    finish: () => {
      while (!world.layer && !world.failed) one();
      return world.layer;
    },
    // dropped from the cache: free its pixels now (about 45 MB at 4096 px), not whenever the garbage collector runs
    drop: () => {
      world.failed = true; // a paint still queued stops here
      (surface as unknown as Disposable | null)?.dispose?.();
      surface = null;
      const l = world.layer;
      if (!l) return;
      const half = halves.get(l.image);
      halves.delete(l.image);
      retire(half);
      retire(l);
    },
  };
  return world;
}

// 'world' and 'all' colour the land the same way: one image, not two
const worldKey = (scene: Scene, topic: Topic | 'all', theme: MapTheme) => `${scene}:${scene === 'usa' ? 'usa' : topic === 'world' ? 'all' : topic}:${theme.id}`;

function worldFor(scene: Scene, topic: Topic | 'all', theme: MapTheme): World & { step?: () => void } {
  const key = worldKey(scene, topic, theme);
  let hit = worlds.get(key);
  if (!hit) {
    // Another theme's worlds are no longer shown anywhere (every map follows the one chosen theme), so they go now.
    // Kept, every switch between light and dark or another map theme left about 110 MB of old images alive.
    for (const [k, w] of [...worlds.entries()]) {
      if (!k.endsWith(`:${theme.id}`)) {
        worlds.delete(k);
        w.drop();
      }
    }
    hit = startWorld(scene, topic, theme);
    worlds.set(key, hit);
    // a few stay cached; older ones are dropped and their pixels freed (a moment later, see retire). Each quiz topic
    // colours the land its own way, so every new topic made another 45 MB image and memory grew all session. The
    // menus' own images for this theme ('all' colouring, world and USA) are never dropped: the home globe and the
    // explore map under the play screen still show them.
    if (worlds.size > 3) {
      const keep = (k: string) => k === key || (k.endsWith(`:${theme.id}`) && /^(world:all|usa:usa):/.test(k));
      const oldest = [...worlds.entries()].filter(([k]) => !keep(k)).sort((a, b) => a[1].used - b[1].used)[0];
      if (oldest) {
        worlds.delete(oldest[0]);
        oldest[1].drop();
      }
    }
  }
  hit.used = ++clock;
  return hit;
}

/** The whole map as one image. Shown wherever no finer layer is: far out, and on the way between two places. */
export function worldLayer(scene: Scene, topic: Topic | 'all', theme: MapTheme): Layer | null {
  return worldFor(scene, topic, theme).finish();
}

/** Paint a world layer before it is needed, a few milliseconds at a time between frames (see whenIdle).
 *  `onReady` is called once it exists (at once if it already does). */
export function prewarmWorld(scene: Scene, topic: Topic | 'all', theme: MapTheme, onReady?: () => void) {
  const w = worldFor(scene, topic, theme) as World & { step: () => void; queued?: boolean; waiting?: (() => void)[] };
  if (w.layer) return onReady?.();
  if (onReady) (w.waiting ??= []).push(onReady);
  if (w.queued) return;
  w.queued = true;
  const job = () => {
    if (!w.layer) w.step();
    if (!w.layer && !w.failed) return whenIdle([job]);
    const waiting = w.waiting ?? [];
    w.waiting = [];
    waiting.forEach((f) => f());
  };
  whenIdle([job]);
}

/** How fine the shared world image is (pixels per map unit), without painting it. */
export function worldPpu(scene: Scene): number {
  if (scene === 'world') return WORLD_PX / WRAP;
  const b = usaBounds();
  return USA_PX / (b[2] - b[0]);
}

// The whole map painted for the menu's zoom: about one screen point per map unit, with lines as wide as a sharp
// view has there. The menu shows it while its map is dragged and the Atlas shows it as its overview: the shared world
// image is finer, but its lines are made for close-ups and look washed out from this far. About the size of a
// screen, so it is painted in one go. One per scene and theme, kept.
const menus = new Map<string, Layer>();

export function menuWorldPpu(): number {
  return PixelRatio.get();
}

export function menuWorld(scene: Scene, theme: MapTheme): Layer | null {
  const key = `${scene}:${theme.id}`;
  const hit = menus.get(key);
  if (hit) return hit;
  const rect: Rect4 = scene === 'world' ? [-WRAP / 2, WORLD_TOP, WRAP / 2, 128] : usaBounds();
  const w = rect[2] - rect[0];
  const wPx = Math.min(4096, Math.ceil(w * menuWorldPpu()));
  const k = wPx / w;
  const hPx = Math.min(4096, Math.ceil((rect[3] - rect[1]) * k));
  const image = paint(wPx, hPx, { scene, topic: 'all', theme, lod: 2, rect, ppu: k, dp: PixelRatio.get() });
  if (!image) return null;
  const layer: Layer = { image, x: rect[0], y: rect[1], w, h: hPx / k, ppu: k, scene, theme: theme.id };
  // an old theme's menu images are not shown any more: free their pixels (a moment later, see retire), not whenever
  // the garbage collector runs, which does not see Skia's native memory
  for (const [k2, l] of [...menus.entries()]) {
    if (!k2.endsWith(`:${theme.id}`)) {
      menus.delete(k2);
      retire(l);
    }
  }
  menus.set(key, layer);
  return layer;
}

// ---------------------------------------------------------------- the globe's images

/** Paint any rectangle of the map (map units) at `ppu` image pixels per unit; lines are `dp` pixels per point.
 *  The globe paints the part of the world it is zoomed in on with this. */
export function renderRegion(scene: Scene, theme: MapTheme, rect: Rect4, ppu: number, dp: number): Layer | null {
  const wPx = Math.max(2, Math.ceil((rect[2] - rect[0]) * ppu));
  const hPx = Math.max(2, Math.ceil((rect[3] - rect[1]) * ppu));
  const image = paint(wPx, hPx, { scene, topic: 'all', theme, lod: lodFor(dp / ppu, scene === 'usa') as Lod, rect, ppu, dp });
  return image ? { image, x: rect[0], y: rect[1], w: wPx / ppu, h: hPx / ppu, ppu, scene } : null;
}

const halves = new WeakMap<SkImage, Layer>();

/** A world image at half its size, filtered properly. A shader samples an image without mipmaps, so where the globe
 *  shows the world image smaller than painted (zoomed out, near the edge of the globe, far north) it reads this one
 *  instead of letting thin coastlines flicker. Made once per world image, in about 30 ms. */
export function halfLayer(l: Layer): Layer | null {
  const hit = halves.get(l.image);
  if (hit) return hit;
  try {
    const w = Math.max(2, Math.round(l.image.width() / 2));
    const h = Math.max(2, Math.round(l.image.height() / 2));
    const surface = Skia.Surface.Make(w, h);
    if (!surface) return null;
    surface.getCanvas().drawImageRectOptions(l.image, Skia.XYWHRect(0, 0, l.image.width(), l.image.height()), Skia.XYWHRect(0, 0, w, h), FilterMode.Linear, MipmapMode.Linear);
    surface.flush();
    const out: Layer = { ...l, image: surface.makeImageSnapshot(), ppu: (l.ppu * w) / l.image.width() };
    (surface as unknown as Disposable).dispose?.();
    halves.set(l.image, out);
    return out;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- view layers

export type ViewSpec = { scene: Scene; topic: Topic | 'all'; theme: MapTheme; cam: Cam; box: Box; width: number; height: number; done?: string[]; doneColor?: string };

const norm = (x: number) => x - Math.round(x / WRAP) * WRAP;

function specKey(s: ViewSpec): string {
  const c = s.cam;
  const ux = s.scene === 'world' ? norm(c.ux) : c.ux;
  return `${s.scene}:${s.topic}:${s.theme.id}:${ux.toFixed(2)}:${c.uy.toFixed(2)}:${c.w.toFixed(2)}:${s.width}x${s.height}:${(s.done ?? []).join(',')}`;
}

/** Paint what a camera shows, `span` screens wide and high around the middle of the screen, with at most maxPx pixels. */
function renderRect(s: ViewSpec, span: number, marginPx: number, maxPx: number, minPpu = 0): Layer | null {
  const { cam, box } = s;
  let pr = PixelRatio.get() / span;
  let m = Math.round(marginPx * pr);
  const total = (s.width * span * pr + 2 * m) * (s.height * span * pr + 2 * m);
  if (total > maxPx) {
    const f = Math.sqrt(maxPx / total);
    pr *= f;
    m = Math.round(m * f);
  }
  const upp = cam.w / box.W; // map units per screen point
  const ppu = pr / upp;      // image pixels per map unit
  if (ppu < minPpu) return null; // not finer than an image already shown: not worth its pixels
  // the screen's rectangle on the map, grown to `span` screens around its middle
  const cx = cam.ux + (s.width / 2 - box.fx) * upp;
  const cy = cam.uy + (s.height / 2 - box.fy) * upp;
  const wPx = Math.ceil(s.width * span * pr) + 2 * m;
  const hPx = Math.ceil(s.height * span * pr) + 2 * m;
  // the image's pixel (m, m) is the screen's top-left pixel when span is 1: at rest the layer sits exactly on the
  // screen's pixels and is as sharp as drawing the outlines
  const x0 = cx - (s.width * span * upp) / 2 - m / ppu;
  const y0 = cy - (s.height * span * upp) / 2 - m / ppu;
  const rect: Rect4 = [x0, y0, x0 + wPx / ppu, y0 + hPx / ppu];
  const usa = s.scene === 'usa';
  const image = paint(wPx, hPx, {
    scene: s.scene, topic: s.topic, theme: s.theme, lod: lodFor(PixelRatio.get() / ppu, usa) as Lod, rect, ppu, dp: pr, done: s.done, doneColor: s.doneColor,
  });
  return image ? { image, x: x0, y: y0, w: wPx / ppu, h: hPx / ppu, ppu, scene: s.scene } : null;
}

/** Only the exact view (used for the sharper image after the player zoomed in). */
export function renderView(s: ViewSpec): Layer | null {
  return renderRect(s, 1, Math.max(s.width, s.height) * MARGIN, MAX_VIEW_PX);
}

/** Everything the map needs at one camera position. 15-80 ms on the JS thread; the drawing thread is not touched. */
export function renderStop(s: ViewSpec): Stop | null {
  const view = renderRect(s, 1, Math.max(s.width, s.height) * MARGIN, MAX_VIEW_PX);
  if (!view) return null;
  // the land around the view, coarser: what the camera sees first when it pulls back. Not needed when the world
  // layer is already as fine as it would be: then it is not painted at all (it used to be painted, about 9 MB, and
  // thrown away at once, a spike in memory on every wide question).
  const world = worldLayer(s.scene, s.topic, s.theme);
  const around = renderRect(s, AROUND_SPAN, 0, MAX_AROUND_PX, world ? world.ppu * 1.25 : 0);
  return { view, around };
}

// one stop painted ahead of time (the next question's view), waiting to be used
let ahead: { key: string; stop: Stop } | null = null;

export function prerenderStop(s: ViewSpec) {
  const key = specKey(s);
  if (ahead?.key === key) return;
  if (ahead) retireStop(ahead.stop);
  const stop = renderStop(s);
  ahead = stop ? { key, stop } : null;
}

/** Is the stop for this view already painted? Then taking it costs nothing. */
export function hasAhead(s: ViewSpec): boolean {
  return ahead?.key === specKey(s);
}

/** Forget the stop painted ahead (the round is over). */
export function dropAhead() {
  if (ahead) retireStop(ahead.stop);
  ahead = null;
}

/** The stop for a view: the one painted ahead if it matches (moved next to the camera across the date line), else painted now. */
export function takeStop(s: ViewSpec): Stop | null {
  const key = specKey(s);
  if (ahead?.key !== key) return renderStop(s);
  const stop = ahead.stop;
  ahead = null;
  if (s.scene !== 'world') return stop;
  const upp = s.cam.w / s.box.W;
  const want = s.cam.ux + (s.width / 2 - s.box.fx) * upp; // middle of the screen on the map
  const move = (l: Layer): Layer => {
    const k = Math.round((want - (l.x + l.w / 2)) / WRAP);
    return k ? { ...l, x: l.x + k * WRAP } : l;
  };
  return { view: move(stop.view), around: stop.around ? move(stop.around) : null };
}

/** A layer no screen shows any more: free its pixels, a moment later so a frame in flight can still finish.
 *  1 s is many frames and React commits; at 2 s every question kept two or three retired 10-20 MB images alive
 *  at once next to the new ones (memory peaks of 700+ MB on a 1080 px phone). */
export function retire(layer: Layer | null | undefined, afterMs = 1000) {
  if (!layer) return;
  const free = () => {
    try {
      (layer.image as unknown as { dispose?: () => void }).dispose?.();
    } catch {
      /* already gone */
    }
  };
  if (afterMs <= 0) free();
  else setTimeout(free, afterMs);
}

export function retireStop(stop: Stop | null | undefined) {
  if (!stop) return;
  retire(stop.view);
  retire(stop.around);
}
