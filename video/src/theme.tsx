// The site's "harbour at night" tokens, so the video and the page are one thing.
import React from "react";
import { continueRender, delayRender, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig } from "remotion";

export const C = {
  abyss: "#08111f", hull: "#0e1a2d", deck: "#14243c", rope: "#22385a", ropeSoft: "#182b47",
  foam: "#e7eef7", mist: "#8fa3be", fog: "#5f7491",
  beacon: "#ffb347", sea: "#34d8be", sky: "#8ab4ff", flare: "#ff7a6b",
};
export const F = { display: "Chakra Petch", sans: "IBM Plex Sans", mono: "IBM Plex Mono" };

const FACES: [string, string, number][] = [
  [F.display, "chakra-petch-latin-600-normal.woff2", 600], [F.display, "chakra-petch-latin-700-normal.woff2", 700],
  [F.sans, "ibm-plex-sans-latin-400-normal.woff2", 400], [F.sans, "ibm-plex-sans-latin-600-normal.woff2", 600],
  [F.mono, "ibm-plex-mono-latin-400-normal.woff2", 400], [F.mono, "ibm-plex-mono-latin-500-normal.woff2", 500],
];
let loaded = false;
/** Loads the bundled fonts once; the render waits for them. */
export function useFonts() {
  if (loaded || typeof document === "undefined") return;
  loaded = true;
  const h = delayRender("fonts");
  Promise.all(FACES.map(([family, file, weight]) => {
    const f = new FontFace(family, `url(${staticFile(file)})`, { weight: String(weight) });
    (document.fonts as unknown as { add(f: FontFace): void }).add(f);
    return f.load();
  })).then(() => continueRender(h), () => continueRender(h));
}

/** 0→1 with a soft spring, starting at `at` frames. */
export function useIn(at: number, damping = 18) {
  const frame = useCurrentFrame(), { fps } = useVideoConfig();
  return spring({ frame: frame - at, fps, config: { damping, mass: 0.8 } });
}
/** Fade + rise for an element that enters at `at`. */
export function rise(p: number, px = 18): React.CSSProperties {
  return { opacity: p, transform: `translateY(${(1 - p) * px}px)` };
}
export const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
export const lerp = (frame: number, a: number, b: number, from = 0, to = 1) => interpolate(frame, [a, b], [from, to], clamp);

/** The background: the nautical chart grid, fading downwards, with a faint sea-glass glow. */
export function Chart({ children }: { children: React.ReactNode }) {
  return (
    <div style={{
      position: "absolute", inset: 0, overflow: "hidden", color: C.foam, fontFamily: F.sans,
      background: `radial-gradient(900px 340px at 50% -80px, rgba(52,216,190,.10), transparent 70%),
        linear-gradient(to bottom, transparent, ${C.abyss} 640px),
        repeating-linear-gradient(0deg, rgba(138,180,255,.05) 0 1px, transparent 1px 56px),
        repeating-linear-gradient(90deg, rgba(138,180,255,.05) 0 1px, transparent 1px 56px), ${C.abyss}`,
    }}>{children}</div>
  );
}

/** The signature: a live thing sends a slow sonar ring. */
export function Sonar({ size = 12, color = C.sea, period = 54 }: { size?: number; color?: string; period?: number }) {
  const frame = useCurrentFrame(), t = (frame % period) / period;
  return (
    <span style={{ position: "relative", display: "inline-block", width: size, height: size, flex: `0 0 ${size}px` }}>
      <span style={{ position: "absolute", inset: 0, borderRadius: "50%", background: color, boxShadow: `0 0 ${size}px ${color}` }} />
      <span style={{ position: "absolute", inset: 0, borderRadius: "50%", border: `1.5px solid ${color}`,
        transform: `scale(${1 + t * 2.6})`, opacity: 0.9 * (1 - t) }} />
    </span>
  );
}

/** A panel in the site's style. */
export function Panel({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ background: `linear-gradient(180deg, rgba(20,36,60,.85), rgba(14,26,45,.95))`, border: `1px solid ${C.rope}`,
      borderRadius: 18, boxShadow: "0 30px 70px -30px rgba(0,0,0,.8), inset 0 1px 0 rgba(231,238,247,.05)", ...style }}>{children}</div>
  );
}

/** The scene's one line of copy, top left: what this scene proves. */
export function Caption({ kicker, text, at = 4 }: { kicker: string; text: string; at?: number }) {
  const p = useIn(at), q = useIn(at + 6);
  return (
    <div style={{ position: "absolute", left: 96, top: 84, width: 1040 }}>
      <div style={{ ...rise(p, 10), fontFamily: F.mono, fontSize: 22, color: C.beacon, marginBottom: 14 }}>{kicker}</div>
      <div style={{ ...rise(q), fontFamily: F.display, fontWeight: 700, fontSize: 64, lineHeight: 1.04, letterSpacing: "-0.005em" }}>{text}</div>
    </div>
  );
}

export function Mark({ size = 56 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32">
      <rect width="32" height="32" rx="8" fill={C.deck} stroke={C.rope} />
      <path d="M9 19.5 16 9l7 10.5" fill="none" stroke={C.beacon} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7 23.5c3 0 3-1.6 6-1.6s3 1.6 6 1.6 3-1.6 6-1.6" fill="none" stroke={C.sea} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}
