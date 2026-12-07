// Building blocks for the product film: a perspective camera, light, kinetic type, and timing by timeline seconds, so
// the picture lands on the voice and the sound cues (timeline.json is shared with the audio scripts).
import React from "react";
import { interpolate, spring, useCurrentFrame, useVideoConfig, Easing } from "remotion";
import { C, F } from "../theme";
import TL from "./timeline.json";

export const FPS = 30;
export const timeline = TL as { duration: number; fps: number; scenes: { name: string; start: number; end: number }[];
  lines: { id: string; start: number; end: number; text: string }[]; cues: [number, string][] };
export const scene = (name: string) => timeline.scenes.find((s) => s.name === name)!;
export const OVERLAP = 0.4;   // seconds each scene stays to cross-fade into the next

/** Timing inside a scene, in absolute timeline seconds: `p(at)` springs 0→1 from that moment; `k(a, b)` eases between two. */
export function useClock(name: string) {
  const s = scene(name), frame = useCurrentFrame(), { fps } = useVideoConfig();
  const sec = s.start + frame / fps;
  const p = (at: number, damping = 20) => spring({ frame: frame - Math.round((at - s.start) * fps), fps, config: { damping, mass: 0.9 } });
  const k = (a: number, b: number, from = 0, to = 1, ease = Easing.inOut(Easing.cubic)) =>
    interpolate(sec, [a, b], [from, to], { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: ease });
  return { sec, p, k, s, frame };
}

/** Fade in at the start of a scene and out over the overlap at its end. */
export function useSceneFade(name: string) {
  const { sec, s } = useClock(name);
  return Math.min(interpolate(sec, [s.start, s.start + 0.45], [0, 1], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }),
    interpolate(sec, [s.end, s.end + OVERLAP], [1, 0], { extrapolateLeft: "clamp", extrapolateRight: "clamp" }));
}

/** A slowly moving camera: perspective, tilt and push-in over the scene, interpolated between keyframes. */
export function Camera({ name, keys, children }: {
  name: string; keys: { at: number; rx?: number; ry?: number; z?: number; x?: number; y?: number }[]; children: React.ReactNode;
}) {
  const { sec } = useClock(name);
  const val = (prop: "rx" | "ry" | "z" | "x" | "y") => {
    const pts = keys.filter((kf) => kf[prop] !== undefined);
    if (pts.length === 0) return 0;
    if (pts.length === 1) return pts[0][prop]!;
    return interpolate(sec, pts.map((p) => p.at), pts.map((p) => p[prop]!),
      { extrapolateLeft: "clamp", extrapolateRight: "clamp", easing: Easing.inOut(Easing.sin) });
  };
  return (
    <div style={{ position: "absolute", inset: 0, perspective: 1500, perspectiveOrigin: "50% 40%" }}>
      <div style={{ position: "absolute", inset: 0, transformStyle: "preserve-3d",
        // +44px: frame the content a little lower, so scenes don't sit in the top of the picture
        transform: `translate3d(${val("x")}px, ${val("y") + 44}px, ${val("z")}px) rotateX(${val("rx")}deg) rotateY(${val("ry")}deg)` }}>
        {children}
      </div>
    </div>
  );
}

/** The stage: chart-grid floor, a soft key light, vignette and a faint haze, behind every scene. */
export function Stage({ children, glow = C.sea, light = 0.5 }: { children: React.ReactNode; glow?: string; light?: number }) {
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: C.abyss, color: C.foam, fontFamily: F.sans }}>
      <div style={{ position: "absolute", inset: -200, transform: "perspective(900px) rotateX(62deg) translateY(260px)", opacity: 0.55,
        background: `repeating-linear-gradient(0deg, rgba(138,180,255,.07) 0 1px, transparent 1px 64px),
                     repeating-linear-gradient(90deg, rgba(138,180,255,.07) 0 1px, transparent 1px 64px)`,
        maskImage: "linear-gradient(to top, black 10%, transparent 75%)" }} />
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(800px 420px at 50% 18%, ${glow}${Math.round(light * 40).toString(16).padStart(2, "0")}, transparent 70%)` }} />
      {children}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none",
        background: "radial-gradient(ellipse at 50% 45%, transparent 55%, rgba(2,6,14,.75) 100%)" }} />
    </div>
  );
}

/** A floating panel with depth: lifted on Z, with a light edge and a shadow on the floor. */
export function Card({ z = 0, children, style, edge = C.rope }: { z?: number; children: React.ReactNode; style?: React.CSSProperties; edge?: string }) {
  return (
    <div style={{ position: "absolute", transform: `translateZ(${z}px)`, transformStyle: "preserve-3d",
      background: "linear-gradient(180deg, rgba(22,40,66,.96), rgba(12,23,40,.98))", border: `1px solid ${edge}`, borderRadius: 18,
      boxShadow: `0 40px 80px -30px rgba(0,0,0,.85), 0 0 0 1px rgba(255,255,255,.02) inset, 0 1px 0 rgba(231,238,247,.07) inset`, ...style }}>
      {children}
    </div>
  );
}

/** Kinetic headline: words rise in one after another from `at`. */
export function Words({ text, at, clock, size = 60, color = C.foam, gap = 0.07, style }: {
  text: string; at: number; clock: ReturnType<typeof useClock>; size?: number; color?: string; gap?: number; style?: React.CSSProperties;
}) {
  return (
    <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: size, lineHeight: 1.06, color, letterSpacing: "-0.005em", ...style }}>
      {text.split(" ").map((w, i) => {
        const p = clock.p(at + i * gap, 16);
        return <span key={i} style={{ display: "inline-block", marginRight: size * 0.26, opacity: p,
          transform: `translateY(${(1 - p) * size * 0.45}px)`, filter: `blur(${(1 - p) * 6}px)` }}>{w}</span>;
      })}
    </div>
  );
}

export const mono = (size = 18, color = C.mist): React.CSSProperties => ({ fontFamily: F.mono, fontSize: size, color });
export const Pill = ({ children, color = C.sky, style }: { children: React.ReactNode; color?: string; style?: React.CSSProperties }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 12px", borderRadius: 999, fontSize: 16, fontWeight: 600,
    color, background: `${color}1c`, border: `1px solid ${color}55`, whiteSpace: "nowrap", ...style }}>{children}</span>
);

/** "Illustration" tag: every product screen in the film shows sample data, and says so. */
export function Illustrative() {
  return <div style={{ position: "absolute", right: 24, bottom: 18, ...mono(13, C.mist), padding: "3px 9px", borderRadius: 6,
    background: "rgba(8,17,31,.7)", border: `1px solid ${C.ropeSoft}` }}>illustration · sample data</div>;
}

/** A light travelling along a path between two points (0..1 progress), with a short trail. */
export function Packet({ x1, y1, x2, y2, t, color = C.beacon }: { x1: number; y1: number; x2: number; y2: number; t: number; color?: string }) {
  if (t <= 0 || t >= 1) return null;
  const x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
  return (<>
    <div style={{ position: "absolute", left: x - 6, top: y - 6, width: 12, height: 12, borderRadius: 6, background: color,
      boxShadow: `0 0 18px 4px ${color}aa` }} />
  </>);
}
