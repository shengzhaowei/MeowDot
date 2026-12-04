import { type CSSProperties, memo, useEffect, useId, useRef, useState } from "react";

/**
 * 3D Layered Kawaii Holo Mascot system inspired by dsh-visualizer's `sparkle` rig.
 * 8 distinct shapes: 6 studio-rendered 3D layered WebP rigs (sparkle, nova, blip,
 * cubit, facet, ringo) + 2 pearlescent rainbow holographic 3D shapes (prism-heart,
 * aurora-cloud), all featuring:
 *  - Live cursor-tracking glossy eyes (global pointermove + RAF)
 *  - Organic randomized single & double blinking
 *  - Buoyant 3D breathing float & iridescent hue shimmer
 *  - Hover Joy expression swap (starry eyes, ^ ^ smile, wink-tongue, heart eyes, etc.)
 *  - Poke / Press Ouch (> <) + glossy sweat-drop scrunch & sparkle burst reaction
 *  - Thinking / Streaming rainbow halo & orbiting sparkle motes
 */

export type MascotShape =
  | "sparkle"
  | "nova"
  | "blip"
  | "cubit"
  | "facet"
  | "ringo"
  | "prism-heart"
  | "aurora-cloud";

export type MascotMood = "idle" | "thinking" | "happy" | "ouch";

export interface BlobStyleSpec {
  id: string;
  label: string;
  shape: MascotShape;
  fill: string;
  pibotShape: string;
  pibotColor: string;
  iridescent?: boolean;
}

interface LayerBox {
  left: number;
  top: number;
  width: number;
  src: string;
}

interface MascotRig {
  bodyImg?: string;
  bodySvg?: "prism-heart" | "aurora-cloud";
  eyes: [LayerBox, LayerBox];
  mouth: LayerBox;
  joy: LayerBox;
  ouch: LayerBox;
  sweat: LayerBox;
  iridescent?: boolean;
  auraColor: string;
}

const MASCOT_RIGS: Record<MascotShape, MascotRig> = {
  sparkle: {
    bodyImg: "/mascots/sparkle-body.webp",
    eyes: [
      { left: 33.05, top: 45.52, width: 13.91, src: "/mascots/sparkle-eyes-0.webp" },
      { left: 52.94, top: 42.95, width: 14.37, src: "/mascots/sparkle-eyes-1.webp" },
    ],
    mouth: { left: 45.79, top: 55.74, width: 10.0, src: "/mascots/sparkle-mouth.webp" },
    joy: { left: 32.5, top: 42.0, width: 35.0, src: "/mascots/nova-joy.webp" },
    ouch: { left: 34.01, top: 44.62, width: 32.03, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 60.12, top: 29.9, width: 14.84, src: "/mascots/sparkle-sweat.webp" },
    iridescent: true,
    auraColor: "conic-gradient(from 0deg, #ff7aa8, #ffcf6b, #86f5b7, #6be2ff, #a78bfa, #ff7aa8)",
  },
  nova: {
    bodyImg: "/mascots/nova-body.webp",
    eyes: [
      { left: 34.0, top: 41.0, width: 13.4, src: "/mascots/nova-eyes-0.webp" },
      { left: 53.2, top: 43.5, width: 13.4, src: "/mascots/nova-eyes-1.webp" },
    ],
    mouth: { left: 44.5, top: 54.5, width: 9.8, src: "/mascots/nova-mouth.webp" },
    joy: { left: 33.5, top: 41.0, width: 34.5, src: "/mascots/nova-joy.webp" },
    ouch: { left: 34.0, top: 43.0, width: 32.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 62.0, top: 28.0, width: 14.0, src: "/mascots/sparkle-sweat.webp" },
    auraColor: "conic-gradient(from 40deg, #fde047, #fb923c, #fef08a, #f59e0b, #fde047)",
  },
  blip: {
    bodyImg: "/mascots/blip-body.webp",
    eyes: [
      { left: 31.5, top: 43.0, width: 14.0, src: "/mascots/blip-eyes-0.webp" },
      { left: 54.5, top: 43.0, width: 14.0, src: "/mascots/blip-eyes-1.webp" },
    ],
    mouth: { left: 45.0, top: 56.5, width: 10.5, src: "/mascots/blip-mouth.webp" },
    joy: { left: 31.5, top: 44.5, width: 37.0, src: "/mascots/blip-joy.webp" },
    ouch: { left: 33.5, top: 45.0, width: 33.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 66.0, top: 26.0, width: 14.0, src: "/mascots/sparkle-sweat.webp" },
    auraColor: "conic-gradient(from 10deg, #ff7e67, #fda4af, #fbbf24, #fb7185, #ff7e67)",
  },
  cubit: {
    bodyImg: "/mascots/cubit-body.webp",
    eyes: [
      { left: 24.0, top: 48.0, width: 13.0, src: "/mascots/cubit-eyes-0.webp" },
      { left: 44.5, top: 47.5, width: 13.0, src: "/mascots/cubit-eyes-1.webp" },
    ],
    mouth: { left: 35.5, top: 60.5, width: 10.0, src: "/mascots/cubit-mouth.webp" },
    joy: { left: 23.5, top: 48.5, width: 35.0, src: "/mascots/cubit-joy.webp" },
    ouch: { left: 24.5, top: 49.0, width: 32.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 56.0, top: 28.0, width: 14.0, src: "/mascots/sparkle-sweat.webp" },
    auraColor: "conic-gradient(from 90deg, #bef264, #34d399, #fde047, #4ade80, #bef264)",
  },
  facet: {
    bodyImg: "/mascots/facet-body.webp",
    eyes: [
      { left: 34.0, top: 41.5, width: 13.2, src: "/mascots/facet-eyes-0.webp" },
      { left: 52.8, top: 41.5, width: 13.2, src: "/mascots/facet-eyes-1.webp" },
    ],
    mouth: { left: 45.2, top: 54.0, width: 9.6, src: "/mascots/facet-mouth.webp" },
    joy: { left: 33.5, top: 42.0, width: 33.0, src: "/mascots/facet-joy.webp" },
    ouch: { left: 34.0, top: 43.0, width: 32.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 64.0, top: 25.0, width: 13.5, src: "/mascots/sparkle-sweat.webp" },
    auraColor: "conic-gradient(from 180deg, #a78bfa, #f472b6, #60a5fa, #8b5cf6, #a78bfa)",
  },
  ringo: {
    bodyImg: "/mascots/ringo-body.webp",
    eyes: [
      { left: 38.0, top: 36.5, width: 11.8, src: "/mascots/ringo-eyes-0.webp" },
      { left: 54.2, top: 33.2, width: 11.8, src: "/mascots/ringo-eyes-1.webp" },
    ],
    mouth: { left: 47.5, top: 45.5, width: 8.8, src: "/mascots/ringo-mouth.webp" },
    joy: { left: 37.5, top: 34.5, width: 29.5, src: "/mascots/ringo-joy.webp" },
    ouch: { left: 38.0, top: 35.5, width: 28.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 62.0, top: 21.0, width: 12.5, src: "/mascots/sparkle-sweat.webp" },
    auraColor: "conic-gradient(from 220deg, #60a5fa, #d9f99d, #818cf8, #38bdf8, #60a5fa)",
  },
  "prism-heart": {
    bodySvg: "prism-heart",
    eyes: [
      { left: 31.5, top: 39.5, width: 13.8, src: "/mascots/sparkle-eyes-0.webp" },
      { left: 54.5, top: 39.5, width: 13.8, src: "/mascots/sparkle-eyes-1.webp" },
    ],
    mouth: { left: 45.0, top: 52.5, width: 10.2, src: "/mascots/sparkle-mouth.webp" },
    joy: { left: 31.5, top: 40.0, width: 37.0, src: "/mascots/ringo-joy.webp" },
    ouch: { left: 33.5, top: 42.0, width: 33.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 65.0, top: 24.0, width: 14.0, src: "/mascots/sparkle-sweat.webp" },
    iridescent: true,
    auraColor: "conic-gradient(from 30deg, #ff7eb6, #fde68a, #7dd3fc, #c4b5fd, #ff7eb6)",
  },
  "aurora-cloud": {
    bodySvg: "aurora-cloud",
    eyes: [
      { left: 32.0, top: 44.5, width: 13.4, src: "/mascots/sparkle-eyes-0.webp" },
      { left: 54.6, top: 44.5, width: 13.4, src: "/mascots/sparkle-eyes-1.webp" },
    ],
    mouth: { left: 45.0, top: 57.5, width: 10.0, src: "/mascots/sparkle-mouth.webp" },
    joy: { left: 32.0, top: 46.0, width: 36.0, src: "/mascots/blip-joy.webp" },
    ouch: { left: 34.0, top: 47.0, width: 32.0, src: "/mascots/sparkle-ouch.webp" },
    sweat: { left: 65.0, top: 27.0, width: 13.8, src: "/mascots/sparkle-sweat.webp" },
    iridescent: true,
    auraColor: "conic-gradient(from 140deg, #67e8f9, #f9a8d4, #fef08a, #a5f3fc, #c4b5fd, #67e8f9)",
  },
};

export const GROK_BLOB_PRESETS: BlobStyleSpec[] = [
  {
    id: "holo-sparkle",
    label: "全息星光 · 彩虹四角星",
    shape: "sparkle",
    fill: "#A78BFA",
    pibotShape: "tri",
    pibotColor: "violet",
    iridescent: true,
  },
  {
    id: "gold-nova",
    label: "流金星芒 · 五角星",
    shape: "nova",
    fill: "#F59E0B",
    pibotShape: "flower",
    pibotColor: "amber",
  },
  {
    id: "peach-blip",
    label: "蜜桃气泡 · 琉璃球",
    shape: "blip",
    fill: "#FB7185",
    pibotShape: "circle",
    pibotColor: "orange",
  },
  {
    id: "lime-cubit",
    label: "青柠果冻 · 3D方块",
    shape: "cubit",
    fill: "#A3E635",
    pibotShape: "blob",
    pibotColor: "green",
  },
  {
    id: "amethyst-facet",
    label: "紫晶棱镜 · 切面宝石",
    shape: "facet",
    fill: "#8B5CF6",
    pibotShape: "hex",
    pibotColor: "ink",
  },
  {
    id: "saturn-ringo",
    label: "星环土星 · 霓虹行星",
    shape: "ringo",
    fill: "#3B82F6",
    pibotShape: "drop",
    pibotColor: "blue",
  },
  {
    id: "prism-heart",
    label: "幻彩糖心 · 彩虹桃心",
    shape: "prism-heart",
    fill: "#EC4899",
    pibotShape: "ghost",
    pibotColor: "pink",
    iridescent: true,
  },
  {
    id: "aurora-cloud",
    label: "极光软云 · 彩虹云团",
    shape: "aurora-cloud",
    fill: "#38BDF8",
    pibotShape: "cloud",
    pibotColor: "teal",
    iridescent: true,
  },
];

/* Backend avatarShapes + direct mascot names mapped to our 8 3D holo mascot shapes */
const SHAPE_ALIAS: Record<string, MascotShape> = {
  sparkle: "sparkle",
  tri: "sparkle",
  diamond: "sparkle",
  nova: "nova",
  flower: "nova",
  star: "nova",
  starburst: "nova",
  blip: "blip",
  circle: "blip",
  pebble: "blip",
  round: "blip",
  pumpkin: "blip",
  cubit: "cubit",
  blob: "cubit",
  pill: "cubit",
  cat: "cubit",
  facet: "facet",
  hex: "facet",
  petal: "facet",
  ringo: "ringo",
  drop: "ringo",
  bean: "ringo",
  puddle: "ringo",
  "prism-heart": "prism-heart",
  ghost: "prism-heart",
  "aurora-cloud": "aurora-cloud",
  cloud: "aurora-cloud",
};

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function resolveBlobSpec(input: {
  id: string;
  avatarShape?: string | null;
  avatarColor?: string | null;
  isMain?: boolean;
}): { shape: MascotShape; fill: string } {
  if (
    input.isMain &&
    (!input.avatarShape ||
      (input.avatarShape === "blob" && (!input.avatarColor || input.avatarColor === "violet")))
  ) {
    return { shape: "sparkle", fill: "#A78BFA" };
  }
  const alias = input.avatarShape ? SHAPE_ALIAS[input.avatarShape] : undefined;
  const byPreset = alias ? GROK_BLOB_PRESETS.find((p) => p.shape === alias) : undefined;
  const fallback = GROK_BLOB_PRESETS[hashString(input.id) % GROK_BLOB_PRESETS.length]!;
  return {
    shape: byPreset?.shape ?? fallback.shape,
    fill: byPreset?.fill ?? fallback.fill,
  };
}

/* ---------------------------------------------------------------------------
 * Shared single global pointer tracker (zero per-instance listeners!)
 * Drives smooth cursor-following glossy eyes & gentle 3D iridescent tilt.
 * --------------------------------------------------------------------------- */
type TrackTarget = {
  el: HTMLSpanElement;
  size: number;
};

const trackedTargets = new Set<TrackTarget>();
let pointerX = 0;
let pointerY = 0;
let pointerActive = false;
let rafId = 0;
let listenersBound = false;

function scheduleEyeFlush() {
  if (rafId || trackedTargets.size === 0) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = 0;
    for (const item of trackedTargets) {
      if (!pointerActive) {
        item.el.style.setProperty("--hm-ex", "0px");
        item.el.style.setProperty("--hm-ey", "0px");
        item.el.style.setProperty("--hm-hue", "0deg");
        continue;
      }
      const rect = item.el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = pointerX - cx;
      const dy = pointerY - cy;
      const dist = Math.hypot(dx, dy) || 1;
      const maxShift = Math.max(1.2, item.size * 0.042);
      const strength = Math.min(1, dist / 220);
      const ex = (dx / dist) * maxShift * strength;
      const ey = (dy / dist) * maxShift * strength;
      const hue = Math.max(-24, Math.min(24, (dx / Math.max(240, window.innerWidth * 0.45)) * 24));
      item.el.style.setProperty("--hm-ex", `${ex.toFixed(2)}px`);
      item.el.style.setProperty("--hm-ey", `${ey.toFixed(2)}px`);
      item.el.style.setProperty("--hm-hue", `${hue.toFixed(1)}deg`);
    }
  });
}

function onGlobalPointerMove(e: PointerEvent) {
  pointerX = e.clientX;
  pointerY = e.clientY;
  pointerActive = true;
  scheduleEyeFlush();
}

function onGlobalPointerLeave() {
  pointerActive = false;
  scheduleEyeFlush();
}

function bindGlobalPointer() {
  if (listenersBound || typeof window === "undefined") return;
  listenersBound = true;
  window.addEventListener("pointermove", onGlobalPointerMove, { passive: true });
  document.documentElement.addEventListener("pointerleave", onGlobalPointerLeave, {
    passive: true,
  });
  window.addEventListener("blur", onGlobalPointerLeave, { passive: true });
}

function boxStyle(b: LayerBox): CSSProperties {
  return {
    left: `${b.left}%`,
    top: `${b.top}%`,
    width: `${b.width}%`,
  };
}

/* Custom 3D Glossy Rainbow Iridescent SVG Bodies matching sparkle-body.webp's luster */
function HoloSvgBody({ variant }: { variant: "prism-heart" | "aurora-cloud" }) {
  const uid = useId().replace(/:/g, "");

  if (variant === "prism-heart") {
    return (
      <svg
        className="hm-body"
        viewBox="0 0 200 200"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`${uid}-base`} x1="18%" y1="12%" x2="86%" y2="88%">
            <stop offset="0%" stopColor="#ffb3e6" />
            <stop offset="26%" stopColor="#fff3b0" />
            <stop offset="52%" stopColor="#a7f3ff" />
            <stop offset="76%" stopColor="#d8b4fe" />
            <stop offset="100%" stopColor="#ff94c8" />
          </linearGradient>
          <radialGradient id={`${uid}-core`} cx="44%" cy="38%" r="58%">
            <stop offset="0%" stopColor="#ffffff" stopOpacity="0.72" />
            <stop offset="35%" stopColor="#c4f1ff" stopOpacity="0.32" />
            <stop offset="72%" stopColor="#d89eff" stopOpacity="0.24" />
            <stop offset="100%" stopColor="#9333ea" stopOpacity="0.28" />
          </radialGradient>
          <radialGradient id={`${uid}-rim`} cx="68%" cy="74%" r="52%">
            <stop offset="0%" stopColor="#7ef9d6" stopOpacity="0.55" />
            <stop offset="65%" stopColor="#f472b6" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
          </radialGradient>
          <filter id={`${uid}-cheek`} x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4.8" />
          </filter>
          <filter id={`${uid}-gloss`} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur stdDeviation="1.4" />
          </filter>
        </defs>
        <path
          d="M100 174 C88 174 24 134 22 79 C20 46 46 24 73 27 C87 28 96 38 100 48 C104 38 113 28 127 27 C154 24 180 46 178 79 C176 134 112 174 100 174 Z"
          fill={`url(#${uid}-base)`}
        />
        <path
          d="M100 174 C88 174 24 134 22 79 C20 46 46 24 73 27 C87 28 96 38 100 48 C104 38 113 28 127 27 C154 24 180 46 178 79 C176 134 112 174 100 174 Z"
          fill={`url(#${uid}-core)`}
        />
        <path
          d="M100 174 C88 174 24 134 22 79 C20 46 46 24 73 27 C87 28 96 38 100 48 C104 38 113 28 127 27 C154 24 180 46 178 79 C176 134 112 174 100 174 Z"
          fill={`url(#${uid}-rim)`}
        />
        {/* Crisp studio glossy specular highlights */}
        <path
          d="M44 59 C47 41 64 33 78 37 C72 44 59 54 54 71 C51 77 42 72 44 59 Z"
          fill="#ffffff"
          fillOpacity="0.88"
          filter={`url(#${uid}-gloss)`}
        />
        <path
          d="M150 48 C161 55 166 70 163 85 C159 71 153 60 144 53 Z"
          fill="#ffffff"
          fillOpacity="0.68"
        />
        <ellipse
          cx="59"
          cy="113"
          rx="12"
          ry="7.5"
          fill="#ff5a9d"
          fillOpacity="0.58"
          filter={`url(#${uid}-cheek)`}
        />
        <ellipse
          cx="141"
          cy="113"
          rx="12"
          ry="7.5"
          fill="#ff5a9d"
          fillOpacity="0.58"
          filter={`url(#${uid}-cheek)`}
        />
      </svg>
    );
  }

  return (
    <svg
      className="hm-body"
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-cbase`} x1="12%" y1="16%" x2="88%" y2="86%">
          <stop offset="0%" stopColor="#9ef0ff" />
          <stop offset="28%" stopColor="#e2c2ff" />
          <stop offset="56%" stopColor="#fff4b8" />
          <stop offset="80%" stopColor="#a7f3d0" />
          <stop offset="100%" stopColor="#ffb3db" />
        </linearGradient>
        <radialGradient id={`${uid}-ccore`} cx="46%" cy="34%" r="60%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.82" />
          <stop offset="40%" stopColor="#bae6fd" stopOpacity="0.34" />
          <stop offset="78%" stopColor="#c084fc" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#6366f1" stopOpacity="0.24" />
        </radialGradient>
        <filter id={`${uid}-ccheek`} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="4.8" />
        </filter>
        <filter id={`${uid}-cgloss`} x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="1.4" />
        </filter>
      </defs>
      {/* Plump kawaii 3D cloud marshmallow silhouette */}
      <path
        d="M54 156 C28 156 14 137 16 113 C18 93 33 81 50 79 C54 50 78 32 106 34 C132 36 151 54 154 78 C172 81 185 95 184 115 C183 139 167 156 144 156 Z"
        fill={`url(#${uid}-cbase)`}
      />
      <path
        d="M54 156 C28 156 14 137 16 113 C18 93 33 81 50 79 C54 50 78 32 106 34 C132 36 151 54 154 78 C172 81 185 95 184 115 C183 139 167 156 144 156 Z"
        fill={`url(#${uid}-ccore)`}
      />
      {/* Glossy jelly specular curves */}
      <path
        d="M74 52 C85 41 106 39 122 46 C113 51 96 54 83 64 C75 68 68 58 74 52 Z"
        fill="#ffffff"
        fillOpacity="0.9"
        filter={`url(#${uid}-cgloss)`}
      />
      <path
        d="M32 104 C35 93 44 87 52 88 C45 95 41 103 40 112 Z"
        fill="#ffffff"
        fillOpacity="0.65"
      />
      <path
        d="M161 94 C169 99 174 110 171 122 C168 111 164 103 156 98 Z"
        fill="#ffffff"
        fillOpacity="0.65"
      />
      <ellipse
        cx="56"
        cy="122"
        rx="12"
        ry="7.2"
        fill="#ff5a9d"
        fillOpacity="0.56"
        filter={`url(#${uid}-ccheek)`}
      />
      <ellipse
        cx="144"
        cy="122"
        rx="12"
        ry="7.2"
        fill="#ff5a9d"
        fillOpacity="0.56"
        filter={`url(#${uid}-ccheek)`}
      />
    </svg>
  );
}

export const BlobAvatar = memo(function BlobAvatar({
  id,
  avatarShape,
  avatarColor,
  isMain,
  size = 32,
  shapeOverride,
  fillOverride,
  mood = "idle",
  interactive,
  showAura,
}: {
  id: string;
  avatarShape?: string | null;
  avatarColor?: string | null;
  isMain?: boolean;
  size?: number;
  shapeOverride?: MascotShape | string;
  fillOverride?: string;
  mood?: MascotMood;
  interactive?: boolean;
  showAura?: boolean;
}) {
  const mappedOverride = shapeOverride ? SHAPE_ALIAS[shapeOverride] : undefined;
  const resolved = mappedOverride
    ? { shape: mappedOverride, fill: fillOverride || "#A78BFA" }
    : resolveBlobSpec({ id, avatarShape, avatarColor, isMain });

  const rig = MASCOT_RIGS[resolved.shape];
  const isHero = size >= 48;
  const isInteractive = interactive ?? size >= 28;
  const withAura = showAura ?? (isHero || mood === "thinking");

  const rootRef = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [poked, setPoked] = useState(false);
  const [burstKey, setBurstKey] = useState(0);
  const [blinking, setBlinking] = useState(false);

  // Register for lightweight global cursor eye-tracking
  useEffect(() => {
    if (!isInteractive || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const el = rootRef.current;
    if (!el) return;
    bindGlobalPointer();
    const target: TrackTarget = { el, size };
    trackedTargets.add(target);
    scheduleEyeFlush();
    return () => {
      trackedTargets.delete(target);
    };
  }, [isInteractive, size]);

  // Organic staggered blinking cadence (single + occasional double blink)
  useEffect(() => {
    if (size < 22 || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    let endTimer = 0;
    let alive = true;

    const scheduleNext = (initial = false) => {
      const base = initial ? 800 + (hashString(id) % 2400) : 2400 + Math.random() * 3200;
      timer = window.setTimeout(() => {
        if (!alive) return;
        setBlinking(true);
        const isDouble = Math.random() < 0.25;
        endTimer = window.setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          if (isDouble) {
            timer = window.setTimeout(() => {
              if (!alive) return;
              setBlinking(true);
              endTimer = window.setTimeout(() => {
                if (!alive) return;
                setBlinking(false);
                scheduleNext();
              }, 160);
            }, 130);
          } else {
            scheduleNext();
          }
        }, 170);
      }, base);
    };

    scheduleNext(true);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      window.clearTimeout(endTimer);
    };
  }, [id, size]);

  const activeOuch = poked || mood === "ouch";
  const activeJoy = !activeOuch && (hovered || mood === "happy");
  const floatDelay = `${-((hashString(id) % 36) / 10).toFixed(1)}s`;

  return (
    <span
      ref={rootRef}
      className="hm-mascot"
      data-hero={isHero}
      data-iridescent={Boolean(rig.iridescent)}
      data-mood={mood}
      data-joy={activeJoy}
      data-ouch={activeOuch}
      data-blink={blinking && !activeJoy && !activeOuch}
      data-interactive={isInteractive}
      style={
        {
          width: size,
          height: size,
          "--hm-aura": rig.auraColor,
          "--hm-delay": floatDelay,
        } as CSSProperties
      }
      onPointerEnter={isInteractive ? () => setHovered(true) : undefined}
      onPointerLeave={
        isInteractive
          ? () => {
              setHovered(false);
              setPoked(false);
            }
          : undefined
      }
      onPointerDown={
        isHero
          ? () => {
              setPoked(true);
            }
          : undefined
      }
      onPointerUp={
        isHero
          ? () => {
              if (poked) {
                setPoked(false);
                setBurstKey((k) => k + 1);
              }
            }
          : undefined
      }
      onPointerCancel={isHero ? () => setPoked(false) : undefined}
      aria-hidden="true"
    >
      {/* Ambient holographic glow aura behind hero or thinking mascots */}
      {withAura && <span className="hm-aura" />}

      {/* Orbiting 4-point star sparkles on Hero / Thinking */}
      {withAura && size >= 44 && (
        <span className="hm-motes">
          <i className="hm-mote hm-mote-1" />
          <i className="hm-mote hm-mote-2" />
          <i className="hm-mote hm-mote-3" />
        </span>
      )}

      {/* Celebratory rainbow sparkle burst on poke release */}
      {burstKey > 0 && isHero && (
        <span key={burstKey} className="hm-burst">
          <i className="hm-spark hm-spark-1" />
          <i className="hm-spark hm-spark-2" />
          <i className="hm-spark hm-spark-3" />
          <i className="hm-spark hm-spark-4" />
          <i className="hm-spark hm-spark-5" />
          <i className="hm-spark hm-spark-6" />
        </span>
      )}

      {/* Main animated 3D creature layer */}
      <span className="hm-orb">
        {/* Soft grounded drop shadow under body */}
        {rig.bodyImg && isHero && (
          <img className="hm-shade" src={rig.bodyImg} alt="" draggable={false} />
        )}

        {/* 3D Glossy Body */}
        {rig.bodyImg ? (
          <img className="hm-body" src={rig.bodyImg} alt="" draggable={false} />
        ) : (
          <HoloSvgBody variant={rig.bodySvg!} />
        )}

        {/* Live pointer-tracking & blinking eyes */}
        {rig.eyes.map((eye) => (
          <i key={eye.src} className="hm-eye" style={boxStyle(eye)}>
            <img className="hm-pupil" src={eye.src} alt="" draggable={false} />
          </i>
        ))}

        {/* Glossy smile */}
        <img
          className="hm-smile"
          style={boxStyle(rig.mouth)}
          src={rig.mouth.src}
          alt=""
          draggable={false}
        />

        {/* Hover Joy expression */}
        <img
          className="hm-joy"
          style={boxStyle(rig.joy)}
          src={rig.joy.src}
          alt=""
          draggable={false}
        />

        {/* Poke / Ouch expression (> <) + glossy blue sweat drop */}
        <img
          className="hm-ouch"
          style={boxStyle(rig.ouch)}
          src={rig.ouch.src}
          alt=""
          draggable={false}
        />
        <img
          className="hm-drip"
          style={boxStyle(rig.sweat)}
          src={rig.sweat.src}
          alt=""
          draggable={false}
        />
      </span>
    </span>
  );
});
