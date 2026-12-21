// The menu's map as a real globe. Drag to spin it (it keeps turning when flicked and slows down), pinch to zoom
// around the fingers. Tap a country and it lifts out of the globe in the target colour, the globe turns to it and a
// card shows its flag, capital and size.
//
// How it is drawn: one GPU shader (SkSL) wraps the same Mercator world image the rounds use onto a sphere. Per
// pixel it finds the latitude and longitude under it (orthographic projection), looks the colour up in the image and
// lights it. A frame is one shader over the screen whatever the zoom or the map detail, so spinning stays at the
// screen's rate. When the globe comes to rest zoomed in, a sharp image of just that part of the world is painted
// (on the JS thread) and faded in; the tapped country is a small mask image the shader tints.
//
// Taps: a tap is only a tap if the finger stayed within a few points and came up quickly; a touch that catches a
// spinning globe stops it and is not a tap; a pinch is never a tap. (The flat map read the end of short drags as taps.)
import { Canvas, Circle, Fill, FilterMode, Group, MipmapMode, ImageShader, LinearGradient, Points, Rect, Shader, Skia, vec, BlendMode, PaintStyle, type SkImage, type SkRuntimeEffect } from '@shopify/react-native-skia';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, runOnJS, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withDecay, withSpring, withTiming } from 'react-native-reanimated';
import { COUNTRIES } from '../data/gameData';
import { haptic } from '../feedback/haptics';
import { play } from '../feedback/sfx';
import type { Item } from '../logic/types';
import { globe as G, map as M, motion, type MapTheme } from '../theme';
import { useStyles } from '../theme/usePalette';
import { K, WORLD_TOP, WRAP, type Box, type Cam } from './camera';
import { PlaceCard } from './ExploreMap';
import { halfLayer, menuWorld, ofTheme, prewarmWorld, renderRegion, retire, worldLayer, type Layer } from './raster';
import { itemPath, whenIdle } from './shapes';

const SKSL = `
uniform shader world;      // the Mercator world image, in its own pixels
uniform shader worldHalf;  // the same at half size (for where the world is seen small)
uniform shader detail;     // a sharp image of the part of the world in view (at rest, zoomed in)
uniform shader pick;       // the tapped country: red = its area, green = its outline
uniform float2 center;
uniform float radius;
uniform float2 rot;        // longitude, latitude in the middle of the globe (radians)
uniform float4 worldGeo;   // x0, y0 (map units), pixels per unit, pixels per unit of worldHalf
uniform float4 detailGeo;  // x0, y0, pixels per unit, opacity
uniform float4 detailExt;  // width, height (pixels), middle x (map units)
uniform float4 pickGeo;    // x0, y0, pixels per unit, lift (0..1+)
uniform float4 pickExt;    // width, height (pixels), middle x (map units)
uniform float4 seaTop;
uniform float4 seaBottom;
uniform float4 atmo;
uniform float4 rim;
uniform float4 target;
uniform float4 targetEdge;
uniform float4 look;       // device pixels per point, shade, specular, glow reach (points)
uniform float shadowPt;

const float K = 100.0;
const float PI = 3.14159265;
const float WRAP = 628.31853;

float2 nearCopy(float mx, float my, float cx) {
  return float2(mx + WRAP * floor((cx - mx) / WRAP + 0.5), my);
}

half4 main(float2 p) {
  float2 d = (p - center) / radius;
  float r2 = dot(d, d);
  float r = sqrt(r2);
  // the glow around the globe
  float reach = look.w / radius;
  // the air around the globe: a thin bright line hugging it, then a wide soft glow
  float halo = r > 1.0 ? exp(-(r - 1.0) / max(reach * 0.12, 1e-4)) * 0.6 + exp(-(r - 1.0) / max(reach * 0.7, 1e-4)) * 0.45 : 0.0;
  float glow = min(halo, 1.0);
  if (r > 1.0 + reach * 5.0) return half4(0);
  half4 outside = half4(atmo.rgb * glow, glow);
  float inside = clamp((1.0 - r) * radius * look.x + 0.5, 0.0, 1.0);
  if (inside <= 0.0) return outside;

  float rr = min(r2, 1.0);
  float z = sqrt(1.0 - rr);
  float x = d.x;
  float y = -d.y;
  float sl = sin(rot.y); float cl = cos(rot.y); float so = sin(rot.x); float co = cos(rot.x);
  float3 P = z * float3(cl * co, cl * so, sl) + x * float3(-so, co, 0.0) + y * float3(-sl * co, -sl * so, cl);
  float lat = clamp(asin(clamp(P.z, -1.0, 1.0)), -1.55, 1.55);
  float lon = atan(P.y, P.x);
  float mx = lon * K;
  float my = -log(tan(PI * 0.25 + lat * 0.5)) * K;
  float cosl = max(cos(lat), 0.02);
  // map units per screen point here, along the most squeezed direction (towards the globe's edge)
  float upp = K / (radius * cosl * max(z, 0.06));

  // the sea: richer than the flat map's, and deeper towards the edge, so the ball reads as a ball against the sky
  float3 sea = mix(seaTop.rgb, seaBottom.rgb, clamp(d.y * 0.5 + 0.5, 0.0, 1.0));
  float luma = dot(sea, float3(0.299, 0.587, 0.114));
  sea = clamp(mix(float3(luma), sea, 1.45), 0.0, 1.0);
  sea = mix(sea * 1.02, sea * float3(0.5, 0.66, 0.86), pow(1.0 - z, 1.6)); // deeper and bluer, never grey
  float2 tp = float2((mx - worldGeo.x) * worldGeo.z, (my - worldGeo.y) * worldGeo.z);
  half4 full = world.eval(tp);
  half4 small = worldHalf.eval(float2((mx - worldGeo.x) * worldGeo.w, (my - worldGeo.y) * worldGeo.w));
  float texPerPx = upp * worldGeo.z / look.x;
  half4 land = mix(full, small, half(smoothstep(1.25, 2.2, texPerPx)));
  if (detailGeo.w > 0.0) {
    float2 m = nearCopy(mx, my, detailExt.z);
    float2 dp = float2((m.x - detailGeo.x) * detailGeo.z, (m.y - detailGeo.y) * detailGeo.z);
    if (dp.x >= 0.0 && dp.y >= 0.0 && dp.x <= detailExt.x && dp.y <= detailExt.y) {
      land = mix(land, detail.eval(dp), half(detailGeo.w));
    }
  }
  float la = float(land.a);
  float3 col = sea * (1.0 - la) + float3(land.rgb);

  // the tapped country, lifted: a shadow a few points below it, then its fill and outline in the target colour
  if (pickGeo.w > 0.001) {
    float2 m = nearCopy(mx, my, pickExt.z);
    float2 pp = float2((m.x - pickGeo.x) * pickGeo.z, (m.y - pickGeo.y) * pickGeo.z);
    if (pp.x >= -40.0 && pp.y >= -40.0 && pp.x <= pickExt.x + 40.0 && pp.y <= pickExt.y + 40.0) {
      float lift = pickGeo.w;
      float a = min(lift, 1.0);
      half4 mk = pick.eval(pp);
      float sh = shadowPt * lift * K / (radius * cosl) * pickGeo.z;
      half4 ms = pick.eval(pp - float2(0.0, sh));
      col = mix(col, targetEdge.rgb, 0.45 * float(ms.r) * (1.0 - float(mk.r)) * a);
      col = mix(col, target.rgb, float(mk.r) * a);
      col = mix(col, targetEdge.rgb, float(mk.g) * a);
    }
  }

  // light from the upper left. The land stays clean (it is what is read); the sea takes the shading.
  float3 n = float3(x, y, z);
  float3 L = normalize(float3(-0.45, 0.55, 0.75));
  float diff = max(dot(n, L), 0.0);
  float seaLight = (1.0 - look.y) + look.y * (0.45 + 0.75 * diff);
  float landLight = 0.9 + 0.1 * diff;
  col *= mix(seaLight, landLight, la);
  // a broad soft sheen on the lit side (no hard glint)
  col += (1.0 - col) * look.z * pow(diff, 5.0);
  // the edge: a thin band of air just inside it
  col = mix(col, rim.rgb, pow(1.0 - z, 5.0) * 0.75);
  half4 g = half4(half3(clamp(col, 0.0, 1.0)), 1.0);
  return mix(outside, g, half(inside));
}`;

let effect: SkRuntimeEffect | null | undefined;
function globeEffect(): SkRuntimeEffect | null {
  if (effect === undefined) effect = Skia.RuntimeEffect.Make(SKSL);
  return effect;
}

let blank: SkImage | null = null;
function blankImage(): SkImage | null {
  if (!blank) {
    const s = Skia.Surface.Make(2, 2);
    blank = s ? s.makeImageSnapshot() : null;
    s?.dispose();
  }
  return blank;
}

const rgba = (c: string) => {
  const f = Skia.Color(c);
  return [f[0], f[1], f[2], f[3]];
};
const unMerc = (y: number) => 2 * Math.atan(Math.exp(-y / K)) - Math.PI / 2;
const merc = (lat: number) => -Math.log(Math.tan(Math.PI / 4 + Math.max(-1.55, Math.min(1.55, lat)) / 2)) * K;
const LAT_MAX = 1.25; // the middle of the globe stays below 72°: further and the empty pole fills the view

/** Where a camera of the flat map points, as a globe orientation. */
export function camToGlobe(c: Cam): { lon: number; lat: number } {
  return { lon: c.ux / K, lat: Math.max(-LAT_MAX, Math.min(LAT_MAX, unMerc(c.uy))) };
}

type Props = {
  width: number; height: number; box: Box; theme: MapTheme;
  home: Cam;                           // where the globe rests: the current chapter's part of the world
  resetKey?: number;                   // change it to turn back home
  onMoved?: (moved: boolean) => void;  // the player has moved the globe away from home (or it is back)
  safeTop: number;                     // the place card stays between these two lines
  safeBottom: number;
};

function GlobeMapImpl({ width, height, box, theme, home, resetKey, onMoved, safeTop, safeBottom }: Props) {
  const st = useStyles(make_st);
  const pr = PixelRatio.get();
  const look = theme.dark ? G.dark : G.light;
  const { fx, fy } = box;
  const winMin = Math.min(box.fw, box.fh);
  // the globe fills the gap between the top bar and the stage card (the box passed in is 86% of that gap's height)
  const Rhome = useMemo(() => Math.min(box.W * 0.48, (box.fh / 0.86) * 0.5) * G.fill, [box]);
  const homeRot = useMemo(() => camToGlobe(home), [home]);
  const Rmin = Rhome * G.minZoom;
  const Rmax = Rhome * G.maxZoom;

  const lon = useSharedValue(homeRot.lon - G.introSpin);
  const lat = useSharedValue(homeRot.lat);
  const R = useSharedValue(Rhome * 0.92);
  const flinging = useSharedValue(0);
  const detailA = useSharedValue(0);
  // The globe's size and turn as the UI thread reads them. A NaN or Infinity would reach every frame (and abort
  // the worklet runtime), so a bad value reads as the home globe.
  const curR = () => {
    'worklet';
    const r = R.value;
    return Number.isFinite(r) && r > 0 ? r : Rhome;
  };
  const curLon = () => {
    'worklet';
    return Number.isFinite(lon.value) ? lon.value : homeRot.lon;
  };
  const curLat = () => {
    'worklet';
    return Number.isFinite(lat.value) ? lat.value : homeRot.lat;
  };

  // ---- the world images: the shared fine one (painted while idle), the menu's small one until then
  const [fullState, setFull] = useState<Layer | null>(() => menuWorld('world', theme));
  const [halfState, setHalf] = useState<Layer | null>(null);
  // right after a theme change the state may still hold the old theme's (freed) images, until the effect below runs
  const full = ofTheme(fullState, theme) ?? menuWorld('world', theme);
  const half = ofTheme(halfState, theme);
  useEffect(() => {
    let alive = true;
    const small = menuWorld('world', theme);
    setFull(small);
    setHalf(null);
    prewarmWorld('world', 'all', theme, () => {
      if (!alive) return;
      const l = worldLayer('world', 'all', theme);
      if (!l) return;
      whenIdle([() => {
        if (!alive) return;
        const h = halfLayer(l);
        setFull(l);
        setHalf(h);
      }]);
    });
    return () => {
      alive = false;
    };
  }, [theme]);
  const halfOrFull = half ?? full;

  // ---- the sharp image of the view, painted when the globe comes to rest zoomed in
  const [detail, setDetail] = useState<Layer | null>(null);
  const detailRef = useRef<Layer | null>(null);
  const showDetail = useCallback((l: Layer | null) => {
    const old = detailRef.current;
    detailRef.current = l;
    setDetail(l);
    if (old && old !== l) retire(old);
  }, []);
  useEffect(() => () => retire(detailRef.current), []);
  useEffect(() => {
    detailA.value = detail ? withTiming(1, { duration: 220 }) : 0;
  }, [detail, detailA]);

  const paintDetail = useCallback(() => {
    const r = R.value;
    if (!full || r < Rhome * 1.35) return showDetail(null);
    const lo = lon.value;
    const la = lat.value;
    // the latitudes and longitudes in view: sample the screen inside the globe
    const sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(lo), co = Math.cos(lo);
    let lonMin = Infinity, lonMax = -Infinity, latMin = Infinity, latMax = -Infinity;
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const x = ((i / steps) * width - fx) / r;
        const y = -((j / steps) * height - fy) / r;
        const r2 = x * x + y * y;
        if (r2 > 1) continue;
        const z = Math.sqrt(1 - r2);
        const px = z * cl * co - x * so - y * sl * co;
        const py = z * cl * so + x * co - y * sl * so;
        const pz = z * sl + y * cl;
        const pLat = Math.asin(Math.max(-1, Math.min(1, pz)));
        let pLon = Math.atan2(py, px);
        pLon += Math.round((lo - pLon) / (2 * Math.PI)) * 2 * Math.PI; // next to the middle, not across the date line
        lonMin = Math.min(lonMin, pLon); lonMax = Math.max(lonMax, pLon);
        latMin = Math.min(latMin, pLat); latMax = Math.max(latMax, pLat);
      }
    }
    if (!isFinite(lonMin)) return showDetail(null);
    const padL = (lonMax - lonMin) * 0.04, padA = (latMax - latMin) * 0.04;
    const y0 = Math.max(WORLD_TOP, merc(latMax + padA)), y1 = Math.min(128, merc(latMin - padA));
    const rect: [number, number, number, number] = [(lonMin - padL) * K, y0, (lonMax + padL) * K, y1];
    if (rect[3] <= rect[1]) return showDetail(null);
    // as fine as the screen's pixels in the middle, at most about 4.6 megapixels
    let ppu = (pr * r * Math.cos(la)) / K;
    const px = (rect[2] - rect[0]) * (rect[3] - rect[1]) * ppu * ppu;
    if (px > 4_600_000) ppu *= Math.sqrt(4_600_000 / px);
    if (ppu <= full.ppu * 1.15) return showDetail(null); // the world image is already as fine
    showDetail(renderRegion('world', theme, rect, ppu, pr));
  }, [full, R, lon, lat, Rhome, width, height, fx, fy, pr, theme, showDetail]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMoved = useCallback(() => {
    const dl = Math.abs(((lon.value - homeRot.lon + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
    return dl > 0.06 || Math.abs(lat.value - homeRot.lat) > 0.06 || Math.abs(R.value / Rhome - 1) > 0.06;
  }, [lon, lat, R, homeRot, Rhome]);
  const settle = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      paintDetail();
      onMoved?.(isMoved());
    }, 90);
  }, [paintDetail, onMoved, isMoved]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const settled = (fin?: boolean) => {
    'worklet';
    if (fin !== false) runOnJS(settle)();
  };

  // a move begins: the sharp image steps back (it only fits the view it was painted for)
  const moveBegins = () => {
    'worklet';
    cancelAnimation(lon);
    cancelAnimation(lat);
    cancelAnimation(R);
    flinging.value = 0;
    detailA.value = withTiming(0, { duration: 120 });
  };
  const clampLat = (v: number) => {
    'worklet';
    return Number.isFinite(v) ? Math.min(LAT_MAX, Math.max(-LAT_MAX, v)) : curLat();
  };
  const clampR = (v: number) => {
    'worklet';
    return Number.isFinite(v) ? Math.min(Rmax, Math.max(Rmin, v)) : curR();
  };
  const GLIDE = { duration: 520, easing: Easing.out(Easing.cubic) };
  const turnTo = (lo: number, la: number, r: number, ms = GLIDE.duration) => {
    'worklet';
    moveBegins();
    if (!Number.isFinite(lo) || !Number.isFinite(la) || !Number.isFinite(r) || !Number.isFinite(ms)) return settled();
    const tl = lo + Math.round((curLon() - lo) / (2 * Math.PI)) * 2 * Math.PI; // the short way round
    lon.value = withTiming(tl, { ...GLIDE, duration: ms });
    lat.value = withTiming(clampLat(la), { ...GLIDE, duration: ms });
    R.value = withTiming(clampR(r), { ...GLIDE, duration: ms }, settled);
  };

  /** The latitude and longitude under a screen point, or null off the globe. */
  const under = (sx: number, sy: number) => {
    'worklet';
    const r = curR();
    const x = (sx - fx) / r;
    const y = -(sy - fy) / r;
    const r2 = x * x + y * y;
    if (!(r2 <= 1)) return null; // off the globe, or not a number
    const z = Math.sqrt(1 - r2);
    const la = curLat(), lo = curLon();
    const sl = Math.sin(la), cl = Math.cos(la), so = Math.sin(lo), co = Math.cos(lo);
    const px = z * cl * co - x * so - y * sl * co;
    const py = z * cl * so + x * co - y * sl * so;
    const pz = z * sl + y * cl;
    const u = { lat: Math.asin(Math.max(-1, Math.min(1, pz))), lon: Math.atan2(py, px) };
    return Number.isFinite(u.lat) && Number.isFinite(u.lon) ? u : null;
  };

  // the menu opens: the globe turns into place
  useEffect(() => {
    R.value = withTiming(Rhome, { duration: 900, easing: Easing.out(Easing.cubic) });
    lon.value = withTiming(homeRot.lon, { duration: 1100, easing: Easing.out(Easing.cubic) }, settled);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // home changed (another chapter), or the screen asked to go back: turn home
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    putBack();
    turnTo(homeRot.lon, homeRot.lat, Rhome);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [homeRot, Rhome, resetKey]);

  // ---- a tapped place
  const [picked, setPicked] = useState<Item | null>(null);
  const [mask, setMask] = useState<{ image: SkImage; x: number; y: number; ppu: number; w: number; h: number; cx: number } | null>(null);
  const lift = useSharedValue(0);
  const ripple = useSharedValue(1);
  const tapLon = useSharedValue(0);
  const tapLat = useSharedValue(0);
  const anchor = useSharedValue({ lon: 0, lat0: 0, lat1: 0 }); // the place's middle, top and bottom: the card hangs on it
  const putBack = useCallback(() => {
    lift.value = withTiming(0, { duration: 160 });
    setPicked(null);
  }, [lift]);
  // an old mask is freed a moment after it is replaced (a frame in flight may still use it)
  useEffect(() => () => {
    if (mask) setTimeout(() => (mask.image as unknown as { dispose?: () => void }).dispose?.(), 2000);
  }, [mask]);
  useEffect(() => {
    if (!picked) {
      const t = setTimeout(() => setMask(null), 200);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [picked]);

  const pick = useCallback((la: number, lo: number, upp: number) => {
    const mx = lo * K;
    const my = merc(la);
    const reach = 14 * upp; // a finger is wider than Malta
    const shifts = [0, WRAP, -WRAP];
    const x = mx - Math.round(mx / WRAP) * WRAP;
    let hit: Item | null = null;
    // smallest first: a country inside another one (Lesotho, San Marino) wins over the one around it
    const inside = COUNTRIES.filter((it) => shifts.some((d) => x + d >= it.bbox[0] && x + d <= it.bbox[2] && my >= it.bbox[1] && my <= it.bbox[3]))
      .sort((a, b) => a.area_u - b.area_u);
    for (const it of inside) {
      if (shifts.some((d) => itemPath('world', it.id)?.contains(x + d, my))) {
        hit = it;
        break;
      }
    }
    if (!hit) {
      // nothing under the finger: a small place right next to it?
      let best = reach;
      for (const it of COUNTRIES) {
        for (const d of shifts) {
          const dist = Math.hypot(it.label[0] - (x + d), it.label[1] - my);
          if (dist < best) {
            best = dist;
            hit = it;
          }
        }
      }
    }
    if (!hit || hit.id === picked?.id) {
      // the sea, or the same place again: put it back
      if (picked) putBack();
      return;
    }
    const path = itemPath('world', hit.id);
    if (!path) return;
    const [fx0, fy0, fx1, fy1] = hit.focus;
    const cLat = unMerc((fy0 + fy1) / 2);
    const cLon = (fx0 + fx1) / 2 / K;
    // frame it: its size on the globe (radians) to a share of the window, never closer or wider than allowed
    const theta = (Math.max(fx1 - fx0, fy1 - fy0) * Math.cos(cLat)) / K;
    const r = Math.min(Rmax, Math.max(Rhome, (G.pickFill * winMin) / Math.max(theta, 1e-4)));
    // its mask: area in red, outline in green, painted for the zoom it will be seen at
    const b = path.getBounds();
    const want = (pr * r * Math.cos(cLat)) / K;
    const ppu = Math.min(want, 1536 / Math.max(b.width, b.height, 1e-6));
    const edgeUnits = Math.max((M.targetEdge * pr) / want, 1.5 / ppu);
    const pad = 4 / ppu;
    const x0 = b.x - pad, y0 = b.y - pad;
    const w = Math.ceil((b.width + 2 * pad) * ppu), h = Math.ceil((b.height + 2 * pad) * ppu);
    const surface = Skia.Surface.Make(Math.max(2, w), Math.max(2, h));
    if (!surface) return;
    const c = surface.getCanvas();
    c.scale(ppu, ppu);
    c.translate(-x0, -y0);
    const fillP = Skia.Paint();
    fillP.setAntiAlias(true);
    fillP.setColor(Skia.Color('#FF0000'));
    fillP.setBlendMode(BlendMode.Plus);
    c.drawPath(path, fillP);
    const edgeP = Skia.Paint();
    edgeP.setAntiAlias(true);
    edgeP.setColor(Skia.Color('#00FF00'));
    edgeP.setBlendMode(BlendMode.Plus);
    edgeP.setStyle(PaintStyle.Stroke);
    edgeP.setStrokeWidth(edgeUnits);
    c.drawPath(path, edgeP);
    surface.flush();
    const maskImage = surface.makeImageSnapshot();
    // free the surface's pixels now: left to the garbage collector, every tap kept up to 9 MB alive for minutes
    surface.dispose();
    fillP.dispose();
    edgeP.dispose();
    setMask({ image: maskImage, x: x0, y: y0, ppu, w, h, cx: b.x + b.width / 2 });
    setPicked(hit);
    play('pop');
    haptic.tap();
    anchor.value = { lon: cLon, lat0: unMerc(fy0), lat1: unMerc(fy1) };
    tapLon.value = lo;
    tapLat.value = la;
    ripple.value = 0;
    ripple.value = withTiming(1, { duration: 520, easing: Easing.out(Easing.quad) });
    lift.value = 0;
    lift.value = withSpring(1, motion.spring);
    turnTo(cLon, cLat, r);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, Rhome, Rmax, winMin, pr, putBack]);

  // ---- gestures
  const lon0 = useSharedValue(0);
  const lat0 = useSharedValue(0);
  const tx0 = useSharedValue(0);
  const ty0 = useSharedValue(0);
  const vLon = useSharedValue(0);
  const vLat = useSharedValue(0);
  const rebase = useSharedValue(1);
  const pinching = useSharedValue(0);
  const pinchSeq = useSharedValue(0);
  const R0 = useSharedValue(0);
  const fLon = useSharedValue(0);
  const fLat = useSharedValue(0);
  const fOn = useSharedValue(0);
  const tapBlocked = useSharedValue(0);
  const tapPinchSeq = useSharedValue(0);
  const pointers = useSharedValue(0); // fingers the drag saw last frame
  const twoFinger = useSharedValue(0); // a second finger touched during this touch: no fling when it ends

  const pan = usePanGesture({
    minPointers: 1,
    maxPointers: 2,
    minDistance: 10, // further than a tap may move: a touch is either a tap or a drag, never both
    onBegin: () => {
      rebase.value = 1;
      pointers.value = 0;
      twoFinger.value = 0;
    },
    onActivate: () => {
      moveBegins();
      rebase.value = 1;
    },
    onUpdate: (e) => {
      // A finger added or lifted moves the drag's centre point (it is the average of the fingers): start again from
      // here instead of jumping, and forget the speed measured across that change.
      if (e.numberOfPointers !== pointers.value) {
        if (pointers.value > 0) rebase.value = 1;
        pointers.value = e.numberOfPointers;
        vLon.value = 0;
        vLat.value = 0;
      }
      if (e.numberOfPointers > 1) twoFinger.value = 1;
      if (pinching.value) return; // two fingers: the pinch turns the globe, around the fingers
      if (rebase.value) {
        rebase.value = 0;
        lon0.value = curLon();
        lat0.value = curLat();
        tx0.value = e.translationX;
        ty0.value = e.translationY;
      }
      const r = curR();
      const c = Math.max(Math.cos(curLat()), 0.35);
      const nl = lon0.value - (e.translationX - tx0.value) / (r * c);
      if (Number.isFinite(nl)) lon.value = nl;
      lat.value = clampLat(lat0.value + (e.translationY - ty0.value) / r);
      vLon.value = -e.velocityX / (r * c);
      vLat.value = e.velocityY / r;
    },
    onDeactivate: () => {
      if (pinching.value) return;
      // let go: a flick keeps the globe turning and it slows down. Not after a pinch: lifting two fingers one after
      // the other reads as a fast flick that never happened.
      // (written so that a NaN speed also means no fling)
      if (twoFinger.value || !(Math.abs(vLon.value) + Math.abs(vLat.value) >= 0.15)) return settled();
      flinging.value = 1;
      lon.value = withDecay({ velocity: vLon.value, deceleration: 0.995 }, (fin) => {
        flinging.value = 0;
        settled(fin);
      });
      lat.value = withDecay({ velocity: vLat.value, deceleration: 0.99, clamp: [-LAT_MAX, LAT_MAX] });
    },
  });

  const pinch = usePinchGesture({
    onActivate: (e) => {
      moveBegins();
      pinching.value = 1;
      twoFinger.value = 1;
      pinchSeq.value += 1;
      R0.value = curR();
      const u = under(e.focalX, e.focalY);
      fOn.value = u ? 1 : 0;
      if (u) {
        fLon.value = u.lon;
        fLat.value = u.lat;
      }
    },
    onUpdate: (e) => {
      R.value = clampR(R0.value * e.scale);
      // keep the place under the fingers under them (also when the fingers move): one correction per frame. With one
      // finger left the "focal point" jumps to that finger: no correction then, or the globe would leap.
      if (!fOn.value || e.numberOfPointers < 2) return;
      const u = under(e.focalX, e.focalY);
      if (!u) return;
      let dl = fLon.value - u.lon;
      dl -= Math.round(dl / (2 * Math.PI)) * 2 * Math.PI;
      if (Number.isFinite(dl)) lon.value = curLon() + dl;
      lat.value = clampLat(curLat() + (fLat.value - u.lat));
    },
    onDeactivate: () => {
      pinching.value = 0;
      rebase.value = 1;
      settled();
    },
  });

  const tap = useTapGesture({
    maxDistance: 8,
    maxDuration: 350,
    onBegin: () => {
      // catching a turning globe stops it; that touch is not a tap on a country
      tapBlocked.value = flinging.value;
      tapPinchSeq.value = pinchSeq.value;
      if (flinging.value) {
        moveBegins();
        runOnJS(settle)();
      }
    },
    onDeactivate: (e) => {
      if (e.canceled || tapBlocked.value || pinchSeq.value !== tapPinchSeq.value || pinching.value) return;
      const u = under(e.x, e.y);
      if (!u) {
        runOnJS(pick)(90, 0, 0); // off the globe: like tapping the sea
        return;
      }
      runOnJS(pick)(u.lat, u.lon, K / (curR() * Math.max(Math.cos(u.lat), 0.05)));
    },
  });
  const gesture = useSimultaneousGestures(pinch, pan, tap);

  // tell the screen as soon as the globe leaves home (the "back" button appears while the finger is still down)
  useAnimatedReaction(
    () => {
      let dl = lon.value - homeRot.lon;
      dl -= Math.round(dl / (2 * Math.PI)) * 2 * Math.PI;
      return Math.abs(dl) > 0.06 || Math.abs(lat.value - homeRot.lat) > 0.06 || Math.abs(R.value / Rhome - 1) > 0.06;
    },
    (now, before) => {
      if (before !== null && now !== before && onMoved) runOnJS(onMoved)(now);
    },
  );

  // ---- drawing
  const colorsU = useMemo(() => ({
    seaTop: rgba(theme.seaTop), seaBottom: rgba(theme.seaBottom), atmo: rgba(look.atmosphere), rim: rgba(look.rim),
    target: rgba(theme.target), targetEdge: rgba(theme.targetEdge),
  }), [theme, look]);
  const fullGeo = full ? [full.x, full.y, full.ppu, halfOrFull ? halfOrFull.ppu : full.ppu] : [0, 0, 1, 1];
  const dGeo = detail ? [detail.x, detail.y, detail.ppu] : [0, 0, 1];
  const dExt = detail ? [detail.w * detail.ppu, detail.h * detail.ppu, detail.x + detail.w / 2, 0] : [0, 0, 0, 0];
  const pGeo = mask ? [mask.x, mask.y, mask.ppu] : [0, 0, 1];
  const pExt = mask ? [mask.w, mask.h, mask.cx, 0] : [0, 0, 0, 0];
  const spec = theme.dark ? G.specular * 0.5 : G.specular;
  const uniforms = useDerivedValue(() => ({
    center: [fx, fy],
    radius: curR(),
    rot: [curLon(), curLat()],
    worldGeo: fullGeo,
    detailGeo: [dGeo[0], dGeo[1], dGeo[2], detail ? detailA.value : 0],
    detailExt: dExt,
    pickGeo: [pGeo[0], pGeo[1], pGeo[2], mask ? lift.value : 0],
    pickExt: pExt,
    ...colorsU,
    // the sun's glint is a highlight on a ball: close up it would cover the whole screen, so it fades as the globe grows
    look: [pr, G.shade, spec * Math.min(1, (Rhome / curR()) ** 2), G.atmosphere],
    shadowPt: M.shadowOffset + 3,
  }), [full, half, detail, mask, colorsU, spec, Rhome, fx, fy]);

  // screen position of a place on the globe (z < 0: behind it)
  const project = (lo: number, la: number) => {
    'worklet';
    const dl = lo - curLon();
    const c = Math.cos(la);
    const gl = curLat();
    const x = c * Math.sin(dl);
    const y = Math.cos(gl) * Math.sin(la) - Math.sin(gl) * c * Math.cos(dl);
    const z = Math.sin(gl) * Math.sin(la) + Math.cos(gl) * c * Math.cos(dl);
    const r = curR();
    // not a number: treat it as behind the globe (the ripple and the card hide)
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return { x: fx, y: fy, z: -1 };
    return { x: fx + r * x, y: fy - r * y, z };
  };
  const rippleC = useDerivedValue(() => {
    const p = project(tapLon.value, tapLat.value);
    return vec(p.x, p.y);
  });
  const rippleR = useDerivedValue(() => 8 + 70 * ripple.value);
  const rippleW = useDerivedValue(() => 3 * (1 - ripple.value));
  const rippleO = useDerivedValue(() => (ripple.value >= 1 || project(tapLon.value, tapLat.value).z < 0 ? 0 : 1 - ripple.value));

  const cardW = useSharedValue(0);
  const cardH = useSharedValue(0);
  const cardStyle = useAnimatedStyle(() => {
    const a = anchor.value;
    if (!a) return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }] };
    const top = project(a.lon, a.lat0);
    const bot = project(a.lon, a.lat1);
    const mid = project(a.lon, (a.lat0 + a.lat1) / 2);
    const x = Math.min(width - 10 - cardW.value, Math.max(10, mid.x - cardW.value / 2));
    let y = Math.min(top.y, bot.y) - cardH.value - 12;
    if (y < safeTop) y = Math.max(top.y, bot.y) + 12;
    y = Math.max(safeTop, Math.min(safeBottom - cardH.value, y));
    return { opacity: cardW.value > 0 && mid.z > 0.1 ? 1 : 0, transform: [{ translateX: x }, { translateY: y }] };
  });

  const stars = useMemo(() => {
    let s = 7;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    return Array.from({ length: look.stars }, () => vec(rnd() * width, rnd() * height));
  }, [look.stars, width, height]);
  const space = useMemo(() => [look.spaceTop, look.spaceBottom], [look]);
  const src = globeEffect();
  const empty = blankImage();
  const style = { position: 'absolute' as const, left: 0, top: 0, width, height };

  return (
    <>
      <Canvas style={style} pointerEvents="none">
        <Rect x={0} y={0} width={width} height={height}>
          <LinearGradient start={vec(0, 0)} end={vec(0, height)} colors={space} />
        </Rect>
        {stars.length ? <Points points={stars} mode="points" color="rgba(255,255,255,0.55)" strokeWidth={1.6} strokeCap="round" /> : null}
        {src && full && empty ? (
          <Fill>
            <Shader source={src} uniforms={uniforms}>
              <ImageShader image={full.image} tx="repeat" ty="decal" sampling={SAMPLING} />
              <ImageShader image={(halfOrFull ?? full).image} tx="repeat" ty="decal" sampling={SAMPLING} />
              <ImageShader image={detail?.image ?? empty} tx="decal" ty="decal" sampling={SAMPLING} />
              <ImageShader image={mask?.image ?? empty} tx="decal" ty="decal" sampling={SAMPLING} />
            </Shader>
          </Fill>
        ) : null}
        <Group>
          <Circle c={rippleC} r={rippleR} color={theme.target} style="stroke" strokeWidth={rippleW} opacity={rippleO} />
        </Group>
      </Canvas>
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} testID="home-map" />
      </GestureDetector>
      {picked ? (
        <Animated.View style={[st.cardWrap, cardStyle]} pointerEvents="none"
          onLayout={(e) => {
            cardW.value = e.nativeEvent.layout.width;
            cardH.value = e.nativeEvent.layout.height;
          }}>
          <PlaceCard key={picked.id} item={picked} />
        </Animated.View>
      ) : null}
    </>
  );
}

const SAMPLING = { filter: FilterMode.Linear, mipmap: MipmapMode.None }; // a shader cannot pick a mip level: see halfLayer

const make_st = () => StyleSheet.create({
  cardWrap: { position: 'absolute', left: 0, top: 0 },
});

export const GlobeMap = React.memo(GlobeMapImpl);
