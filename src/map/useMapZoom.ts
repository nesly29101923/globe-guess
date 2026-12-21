// Player zoom on the round's map: pinch in and out (around the fingers), drag while zoomed, double-tap to zoom in/out,
// and a button for one hand. It sits on top of the game camera (`base`): the camera still flies between questions and
// the zoom springs back to 1 at every new question.
//
// Zoomed in, the view is kept inside the view the camera framed: enough to see a tiny country. Zoomed out (to see
// where the place sits in the world), the view may move half a screen beyond the framing and never gets wider than
// `maxW`. While the fingers move, the painted images are simply scaled (the world image covers what lies beyond the
// question's image); when they stop, `onSettle` lets the screen paint a sharp one for the new view.
import { runOnJS, useDerivedValue, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import { camOk, type Box, type Cam } from './camera';

export const MAX_ZOOM = 6;
export const MIN_ZOOM = 0.4;
export const BUTTON_ZOOM = 2.6;
const SPRING = { damping: 18, stiffness: 180, mass: 0.8 };

export function useMapZoom({ base, box, H, enabled, maxW, onSettle }: {
  base: { readonly value: Cam };
  box: Box;
  H: number;
  enabled: SharedValue<boolean>;
  maxW: SharedValue<number>;   // the widest view allowed (map units): the whole world, the whole US map
  onSettle: () => void; // called (on the JS thread) when a zoom or drag has come to rest
}) {
  const settled = (fin?: boolean) => {
    'worklet';
    if (fin !== false) runOnJS(onSettle)();
  };
  const k = useSharedValue(1);   // zoom factor
  const px = useSharedValue(0);  // pan, map units
  const py = useSharedValue(0);
  const k0 = useSharedValue(1);
  const px0 = useSharedValue(0);
  const py0 = useSharedValue(0);
  const fmx = useSharedValue(0); // map point under the fingers when the pinch began
  const fmy = useSharedValue(0);
  const pinching = useSharedValue(0);
  const pointers = useSharedValue(0);
  const tx0 = useSharedValue(0);
  const ty0 = useSharedValue(0);
  const { fx, fy, W } = box;

  // pan limits for zoom z: zoomed in, the zoomed view stays inside the framed view; zoomed out, it may move half of
  // its own width away from the framing
  // A NaN or Infinity here would reach every frame of the map on the UI thread: a bad input gives no pan (0).
  const bad = (p: number, w: number, z: number) => {
    'worklet';
    return !Number.isFinite(p) || !Number.isFinite(w) || !Number.isFinite(z) || z <= 0 || !(W > 0);
  };
  const clampX = (p: number, w: number, z: number) => {
    'worklet';
    if (bad(p, w, z)) return 0;
    if (z < 1) {
      const m = (w / z) * 0.5;
      return Math.min(m, Math.max(-m, p));
    }
    const d = (w - w / z) / W;
    return Math.min((W - fx) * d, Math.max(-fx * d, p));
  };
  const clampY = (p: number, w: number, z: number) => {
    'worklet';
    if (bad(p, w, z)) return 0;
    if (z < 1) {
      const m = (w / z) * 0.5 * (H / W);
      return Math.min(m, Math.max(-m, p));
    }
    const d = (w - w / z) / W;
    return Math.min((H - fy) * d, Math.max(-fy * d, p));
  };
  /** The zoom range for the current framing: never wider than the whole map. */
  const zMin = (w: number) => {
    'worklet';
    const z = Math.min(1, Math.max(MIN_ZOOM, w / Math.max(maxW.value, 1e-6)));
    return Number.isFinite(z) ? z : 1;
  };
  const near1 = (z: number) => {
    'worklet';
    return Math.abs(z - 1) <= 0.0001;
  };

  const cam = useDerivedValue<Cam>(() => {
    const c = base.value;
    const z = k.value;
    if (near1(z) || !camOk(c) || !Number.isFinite(z) || z <= 0) return c;
    const z2 = { ux: c.ux + clampX(px.value, c.w, z), uy: c.uy + clampY(py.value, c.w, z), w: c.w / z };
    return camOk(z2) ? z2 : c;
  });

  /** Zoom to z keeping the map point (mx, my) under the screen point (sx, sy). */
  const zoomAround = (z: number, mx: number, my: number, sx: number, sy: number, animate: boolean) => {
    'worklet';
    const c = base.value;
    if (!camOk(c) || !Number.isFinite(z + mx + my + sx + sy) || !(W > 0)) return; // a bad frame: keep the zoom as it is
    const nz = Math.min(MAX_ZOOM, Math.max(zMin(c.w), z));
    const npx = clampX(mx - c.ux - ((sx - fx) * c.w) / (W * nz), c.w, nz);
    const npy = clampY(my - c.uy - ((sy - fy) * c.w) / (W * nz), c.w, nz);
    if (animate) {
      k.value = withSpring(nz, SPRING, settled);
      px.value = withSpring(npx, SPRING);
      py.value = withSpring(npy, SPRING);
    } else {
      k.value = nz;
      px.value = npx;
      py.value = npy;
    }
  };

  /** The map point under a screen point, with the current zoom. */
  const mapAt = (sx: number, sy: number) => {
    'worklet';
    const c = cam.value;
    if (!(W > 0) || !Number.isFinite(sx) || !Number.isFinite(sy)) return [c.ux, c.uy] as const;
    return [c.ux + ((sx - fx) * c.w) / W, c.uy + ((sy - fy) * c.w) / W] as const;
  };

  // defined before the gestures: a worklet captures what it uses when it is created
  const reset = () => {
    'worklet';
    k.value = withTiming(1, { duration: 220 }, settled);
    px.value = withTiming(0, { duration: 220 });
    py.value = withTiming(0, { duration: 220 });
  };

  const pinch = usePinchGesture({
    enabled,
    onActivate: (e) => {
      pinching.value = 1;
      k0.value = k.value;
      const [mx, my] = mapAt(e.focalX, e.focalY);
      fmx.value = mx;
      fmy.value = my;
    },
    onUpdate: (e) => {
      if (e.numberOfPointers < 2) return; // one finger left: its position is not the pinch's centre
      zoomAround(k0.value * e.scale, fmx.value, fmy.value, e.focalX, e.focalY, false);
    },
    onDeactivate: () => {
      pinching.value = 0;
      pointers.value = 0; // the drag starts again from where the pinch left the map
      // close to the framing: snap back to it exactly
      if (k.value > 0.92 && k.value < 1.08) reset();
      else settled();
    },
  });

  const pan = usePanGesture({
    enabled,
    minPointers: 1,
    maxPointers: 2,
    onBegin: () => {
      pointers.value = 0;
    },
    onUpdate: (e) => {
      // the pinch moves the map while two fingers are down; the drag takes over from where it is, and starts again
      // whenever a finger is added or lifted (the drag's centre point jumps then)
      if (pinching.value) {
        pointers.value = 0;
        return;
      }
      if (e.numberOfPointers !== pointers.value) {
        pointers.value = e.numberOfPointers;
        px0.value = px.value;
        py0.value = py.value;
        tx0.value = e.translationX;
        ty0.value = e.translationY;
      }
      const z = k.value;
      if (near1(z)) return;
      const c = base.value;
      const unit = c.w / z / W;
      if (!Number.isFinite(unit) || !Number.isFinite(e.translationX) || !Number.isFinite(e.translationY)) return;
      px.value = clampX(px0.value - (e.translationX - tx0.value) * unit, c.w, z);
      py.value = clampY(py0.value - (e.translationY - ty0.value) * unit, c.w, z);
    },
    onDeactivate: () => {
      if (!near1(k.value)) settled();
    },
  });

  const doubleTap = useTapGesture({
    enabled,
    numberOfTaps: 2,
    onDeactivate: (e) => {
      if (e.canceled) return;
      if (k.value > 1.2 || k.value < 0.9) reset();
      else {
        const [mx, my] = mapAt(e.x, e.y);
        zoomAround(BUTTON_ZOOM, mx, my, e.x, e.y, true);
      }
    },
  });

  const gesture = useSimultaneousGestures(pinch, pan, doubleTap);

  /** The magnifier button: zoom in on the target (the middle of the framed view), or back out. */
  const toggle = () => {
    'worklet';
    if (k.value > 1.2 || k.value < 0.9) reset();
    else zoomAround(BUTTON_ZOOM, base.value.ux, base.value.uy, fx, fy, true);
  };

  return { cam, gesture, reset, toggle, zoom: k };
}
