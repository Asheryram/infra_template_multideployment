// Building blocks for the product film: real dashboard screens with a gliding camera and highlights, flat diagrams and
// kinetic type, all timed in timeline seconds so the picture lands on the voice and the sound cues (timeline.json is
// shared with the audio scripts). Every change of state is eased over several frames: nothing jumps between two frames,
// nothing is tilted in 3D, and no text is blurred. Text never drifts slowly: the browser places text on whole pixels,
// so a slow continuous move (the old film's always-moving 3D camera) makes it step and shimmer. Text moves only in
// short eased entrances and camera moves, and holds still in between. No will-change either: in a frame-by-frame
// render a layer of its own can miss a frame (a label vanished every few frames in a test), which reads as flicker.
import React from "react";
import { Easing, Img, interpolate, interpolateColors, staticFile, useCurrentFrame, useVideoConfig } from "remotion";
import { C, F } from "../theme";
import TL from "./timeline.json";
import SHOT_DATA from "./shots.json";

export const FPS = 30;
type Line = { id: string; start: number; end: number; text: string; phrases: number[] };
export const timeline = TL as { duration: number; fps: number; scenes: { name: string; start: number; end: number }[];
  lines: Line[]; cues: [number, string][] };
export const scene = (name: string) => timeline.scenes.find((s) => s.name === name)!;
/** When phrase `i` of voice line `id` is spoken (timeline seconds), so words on screen arrive with the words heard. */
export const said = (id: string, i = 0) => timeline.lines.find((l) => l.id === id)!.phrases[i];
export const OVERLAP = 0.4;   // seconds each scene stays to cross-fade into the next

export const OUT = Easing.bezier(0.22, 1, 0.36, 1);      // entrances: quick start, long soft landing
export const INOUT = Easing.bezier(0.65, 0, 0.35, 1);    // camera moves and exits
const CLAMP = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
type Ease = (t: number) => number;

/** Timing inside a scene, in timeline seconds. e(at, dur): 0→1 from `at`, eased out. k(a, b, from, to): between two
 *  moments, eased in and out. span(a, b): in at a, out at b. */
export function useClock(name: string) {
  const s = scene(name), frame = useCurrentFrame(), { fps } = useVideoConfig();
  const sec = s.start + frame / fps;
  const e = (at: number, dur = 0.6, ease: Ease = OUT) => interpolate(sec, [at, at + dur], [0, 1], { ...CLAMP, easing: ease });
  const k = (a: number, b: number, from = 0, to = 1, ease: Ease = INOUT) => interpolate(sec, [a, b], [from, to], { ...CLAMP, easing: ease });
  const span = (a: number, b: number, din = 0.5, dout = 0.4) => Math.min(e(a, din), 1 - e(b, dout, INOUT));
  return { sec, e, k, span, s, frame };
}
export type Clock = ReturnType<typeof useClock>;

/** Fade in at the start of a scene and out over the overlap at its end. */
export function useSceneFade(name: string) {
  const { sec, s } = useClock(name);
  return Math.min(interpolate(sec, [s.start, s.start + 0.45], [0, 1], CLAMP),
    interpolate(sec, [s.end, s.end + OVERLAP], [1, 0], CLAMP));
}

export const rgba = (hex: string, a: number) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
};
export const mix = (t: number, a: string, b: string) => interpolateColors(Math.max(0, Math.min(1, t)), [0, 1], [a, b]);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const mono = (size = 18, color: string = C.mist): React.CSSProperties => ({ fontFamily: F.mono, fontSize: size, color });

/** The backdrop: deep water, a slow drifting key light, a fine dot grid and a vignette. Nothing here has hard edges, so
 *  the drift never shimmers. */
export function Stage({ children, glow = C.sea, glow2 = C.sky, light = 0.5 }: {
  children: React.ReactNode; glow?: string; glow2?: string; light?: number;
}) {
  const f = useCurrentFrame();
  const gx = 50 + Math.sin(f / 160) * 4, gy = 14 + Math.cos(f / 210) * 3;
  return (
    <div style={{ position: "absolute", inset: 0, overflow: "hidden", background: C.abyss, color: C.foam, fontFamily: F.sans }}>
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(780px 440px at ${gx}% ${gy}%, ${rgba(glow, 0.2 * light)}, transparent 72%)` }} />
      <div style={{ position: "absolute", inset: 0, background: `radial-gradient(640px 420px at 90% 100%, ${rgba(glow2, 0.08)}, transparent 70%)` }} />
      <div style={{ position: "absolute", inset: 0, opacity: 0.5, backgroundImage: "radial-gradient(rgba(138,180,255,.2) 1px, transparent 1.5px)",
        backgroundSize: "28px 28px", maskImage: "radial-gradient(ellipse 72% 64% at 50% 42%, black 15%, transparent 80%)" }} />
      {children}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "radial-gradient(ellipse at 50% 45%, transparent 60%, rgba(2,6,14,.68) 100%)" }} />
    </div>
  );
}

/** Kinetic headline: each word slides up from behind its own mask, one after another from `at`; `out` fades it away.
 *  "\n" breaks a line. The words hold their places from the first frame, so the line never reflows. */
export function Headline({ text, at, clock, size = 48, color = C.foam, weight = 700, gap = 0.055, align = "left", out, style, font = F.display }: {
  text: string; at: number; clock: Clock; size?: number; color?: string; weight?: number; gap?: number;
  align?: "left" | "center" | "right"; out?: number; style?: React.CSSProperties; font?: string;
}) {
  let n = 0;
  const gone = out === undefined ? 0 : clock.e(out, 0.45, INOUT);
  return (
    <div style={{ fontFamily: font, fontWeight: weight, fontSize: size, lineHeight: 1.12, color, textAlign: align, letterSpacing: "-0.005em",
      opacity: 1 - gone, transform: `translateY(${-gone * 12}px)`, ...style }}>
      {text.split("\n").map((ln, li) => (
        <div key={li}>
          {ln.split(" ").map((w, i, all) => {
            const p = clock.e(at + (n++) * gap, 0.62);
            return (
              <span key={i} style={{ display: "inline-block", overflow: "hidden", verticalAlign: "top", paddingTop: "0.08em", paddingBottom: "0.16em",
                marginTop: "-0.08em", marginBottom: "-0.16em", marginRight: i < all.length - 1 ? "0.25em" : 0 }}>
                <span style={{ display: "inline-block", transform: `translateY(${(1 - p) * 112}%)` }}>{w}</span>
              </span>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** A short line above or beside a headline. */
export function Kicker({ text, at, clock, color = C.beacon, size = 20, style, out }: {
  text: string; at: number; clock: Clock; color?: string; size?: number; style?: React.CSSProperties; out?: number;
}) {
  const p = clock.e(at, 0.6) * (out === undefined ? 1 : 1 - clock.e(out, 0.4, INOUT));
  return <div style={{ fontFamily: F.sans, fontWeight: 600, fontSize: size, color, opacity: p, transform: `translateY(${(1 - p) * 10}px)`, ...style }}>{text}</div>;
}

/** What the viewer is looking at: the real dashboard with sample data, or an illustration. */
export function Tag({ text, clock, at, out }: { text: string; clock: Clock; at: number; out?: number }) {
  const p = clock.e(at, 0.5) * (out === undefined ? 1 : 1 - clock.e(out, 0.4, INOUT));
  return <div style={{ position: "absolute", right: 26, bottom: 20, ...mono(14, C.mist), padding: "4px 10px", borderRadius: 7, opacity: p * 0.9,
    background: "rgba(8,17,31,.75)", border: `1px solid ${C.ropeSoft}` }}>{text}</div>;
}

export const Pill = ({ children, color = C.sky, solid = false, style }: { children: React.ReactNode; color?: string; solid?: boolean; style?: React.CSSProperties }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "5px 13px", borderRadius: 999, fontSize: 17, fontWeight: 600, whiteSpace: "nowrap",
    color: solid ? "#0b1626" : color, background: solid ? color : rgba(color, 0.12), border: `1px solid ${rgba(color, solid ? 1 : 0.4)}`, ...style }}>{children}</span>
);

/** A panel in the site's style. */
export const panel: React.CSSProperties = {
  background: "linear-gradient(180deg, rgba(22,40,66,.96), rgba(12,23,40,.98))", border: `1px solid ${C.rope}`, borderRadius: 18,
  boxShadow: "0 36px 80px -34px rgba(0,0,0,.9), inset 0 1px 0 rgba(231,238,247,.06)",
};

// ── screens ──────────────────────────────────────────────────────────────────────────────────────────────────────────
type Box = { x: number; y: number; w: number; h: number };
type PageInfo = { w: number; h: number };
const SHOTS = SHOT_DATA as unknown as Record<string, Record<string, Box> & { page: PageInfo }>;
/** Where an element is on a captured page (CSS pixels), from shots.json (written by capture-screens.mjs). */
export const box = (shot: string, name: string): Box => {
  const b = SHOTS[shot]?.[name];
  if (!b) throw new Error(`no box ${shot}.${name}`);
  return b;
};
export const union = (...bs: Box[]): Box => {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
};

export type Cam = { at: number; x: number; y: number; z: number };   // look at (x, y) of the page; z = zoom over fit-to-width
export type Mark = { box: Box; at: number; until: number; label?: string; color?: string; pad?: number; dim?: boolean; place?: "above" | "below" };
export type ScreenPage = { shot: string; url: string; from: number; cams: Cam[]; marks?: Mark[] };
const BAR = 40;

function camAt(sec: number, cams: Cam[]) {
  if (cams.length === 1) return cams[0];
  const ts = cams.map((c) => c.at);
  const f = (p: "x" | "y" | "z") => interpolate(sec, ts, cams.map((c) => c[p]), { ...CLAMP, easing: INOUT });
  return { x: f("x"), y: f("y"), z: f("z") };
}

function Chrome({ urls }: { urls: [string, number][] }) {
  return (
    <div style={{ position: "absolute", left: 0, top: 0, right: 0, height: BAR, display: "flex", alignItems: "center", gap: 8, padding: "0 16px",
      background: "linear-gradient(180deg, #14243c, #0f1c31)", borderBottom: `1px solid ${C.ropeSoft}` }}>
      {[C.flare, C.beacon, C.sea].map((col) => <span key={col} style={{ width: 11, height: 11, borderRadius: 6, background: col, opacity: 0.55 }} />)}
      <div style={{ position: "relative", marginLeft: 14, flex: 1, maxWidth: 540, height: 26, borderRadius: 8, background: "#081222", border: `1px solid ${C.ropeSoft}` }}>
        {urls.map(([u, v], i) => {
          const cut = u.indexOf("/"), host = cut < 0 ? u : u.slice(0, cut), path = cut < 0 ? "" : u.slice(cut);
          return (
            <div key={i} style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", gap: 8, padding: "0 12px", opacity: v,
              ...mono(14, C.mist), whiteSpace: "nowrap", overflow: "hidden" }}>
              <LockGlyph size={12} color={C.sea} /><span style={{ color: C.foam }}>{host}</span><span>{path}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A soft band of light that crosses a window once as it arrives. */
function Sweep({ clock, at }: { clock: Clock; at: number }) {
  const t = clock.k(at + 0.25, at + 1.7, 0, 1, Easing.inOut(Easing.quad));
  if (t <= 0 || t >= 1) return null;
  const c = -30 + t * 160;
  return <div style={{ position: "absolute", inset: 0, pointerEvents: "none",
    background: `linear-gradient(105deg, transparent ${c - 14}%, rgba(255,255,255,.075) ${c}%, transparent ${c + 14}%)` }} />;
}

/** The window's frame: arrives (eased rise and settle), can glide to another place (`to`), and leaves. */
function useWindow(clock: Clock, frame: Box, at: number, until?: number, to?: { at: number; dur: number; frame: Box }) {
  const enter = clock.e(at, 0.9), leave = until === undefined ? 0 : clock.e(until, 0.5, INOUT);
  const m = to ? clock.k(to.at, to.at + to.dur) : 0;
  const fr = to ? { x: lerp(frame.x, to.frame.x, m), y: lerp(frame.y, to.frame.y, m), w: lerp(frame.w, to.frame.w, m), h: lerp(frame.h, to.frame.h, m) } : frame;
  const style: React.CSSProperties = { position: "absolute", left: fr.x, top: fr.y, width: fr.w, height: fr.h, opacity: Math.min(enter, 1 - leave),
    transform: `translateY(${(1 - enter) * 34 - leave * 14}px) scale(${0.965 + 0.035 * enter})`, transformOrigin: "50% 70%" };
  return { fr, style, visible: enter > 0.001 && leave < 0.999 };
}

const glass = (glow: string): React.CSSProperties => ({ position: "absolute", inset: 0, borderRadius: 14, overflow: "hidden",
  border: `1px solid ${rgba(C.sky, 0.24)}`, boxShadow: `0 44px 90px -36px rgba(0,0,0,.92), 0 30px 120px -46px ${rgba(glow, 0.42)}` });

/** A browser window showing real dashboard screens. The camera glides between points of the page (cams), highlights
 *  dim the page around one element and label it, and the window can hold several pages that cross-fade (pages[i].from). */
export function Screen({ clock, frame, at, until, pages, to, glow = C.sky }: {
  clock: Clock; frame: Box; at: number; until?: number; pages: ScreenPage[]; to?: { at: number; dur: number; frame: Box }; glow?: string;
}) {
  const w = useWindow(clock, frame, at, until, to);
  if (!w.visible) return null;
  const vis = pages.map((p, i) => Math.min(i === 0 ? 1 : clock.e(p.from, 0.55, INOUT), i + 1 < pages.length ? 1 - clock.e(pages[i + 1].from, 0.55, INOUT) : 1));
  const cw = w.fr.w, ch = w.fr.h - BAR;
  return (
    <div style={w.style}>
      <div style={{ ...glass(glow), background: C.abyss }}>
        <Chrome urls={pages.map((p, i) => [p.url, vis[i]])} />
        <div style={{ position: "absolute", left: 0, top: BAR, width: cw, height: ch, overflow: "hidden" }}>
          {pages.map((p, i) => vis[i] > 0.001 ? <PageView key={i} clock={clock} page={p} cw={cw} ch={ch} v={vis[i]} /> : null)}
        </div>
        <Sweep clock={clock} at={at} />
      </div>
    </div>
  );
}

function PageView({ clock, page, cw, ch, v }: { clock: Clock; page: ScreenPage; cw: number; ch: number; v: number }) {
  const P = SHOTS[page.shot].page;
  const cam = camAt(clock.sec, page.cams);
  const z = cam.z;
  const S = (cw / P.w) * z;
  const hw = cw / 2 / S, hh = ch / 2 / S;
  const fx = hw * 2 >= P.w ? P.w / 2 : Math.min(Math.max(cam.x, hw), P.w - hw);
  const fy = hh * 2 >= P.h ? P.h / 2 : Math.min(Math.max(cam.y, hh), P.h - hh);
  const tx = cw / 2 - fx * S, ty = ch / 2 - fy * S;
  const marks = page.marks ?? [];
  return (
    <div style={{ position: "absolute", inset: 0, opacity: v }}>
      <div style={{ position: "absolute", left: 0, top: 0, width: P.w, height: P.h, transformOrigin: "0 0", transform: `translate(${tx}px, ${ty}px) scale(${S})` }}>
        <Img src={staticFile(`shots/${page.shot}.png`)} style={{ position: "absolute", left: 0, top: 0, width: P.w, height: P.h }} />
        {marks.map((m, i) => {
          const o = clock.span(m.at, m.until, 0.45, 0.4);
          if (o < 0.002) return null;
          const pad = m.pad ?? 8, col = m.color ?? C.beacon;
          return <div key={i} style={{ position: "absolute", left: m.box.x - pad, top: m.box.y - pad, width: m.box.w + 2 * pad, height: m.box.h + 2 * pad,
            borderRadius: 12, border: `${2.4 / S}px solid ${col}`, opacity: o,
            boxShadow: `${m.dim === false ? "" : "0 0 0 4000px rgba(4,9,18,.55), "}0 0 ${26 / S}px ${rgba(col, 0.55)}, inset 0 0 ${20 / S}px ${rgba(col, 0.14)}` }} />;
        })}
      </div>
      {marks.map((m, i) => {
        if (!m.label) return null;
        const o = clock.span(m.at + 0.12, m.until, 0.45, 0.35);
        if (o < 0.002) return null;
        const pad = m.pad ?? 8, col = m.color ?? C.beacon;
        const sy = ty + (m.box.y - pad) * S, sh = (m.box.h + 2 * pad) * S, sr = tx + (m.box.x + m.box.w + pad) * S;
        let top = m.place === "below" ? sy + sh + 10 : sy - 46;
        if (top < 8) top = sy + 10;
        if (top > ch - 44) top = sy + sh - 44;
        const right = Math.max(14, cw - sr + (top > sy && top < sy + sh ? 12 : 0));
        return <div key={i} style={{ position: "absolute", top: 0, right: 0, height: 36, display: "inline-flex", alignItems: "center", padding: "0 15px",
          borderRadius: 9, background: col, color: "#0b1626", fontFamily: F.sans, fontWeight: 600, fontSize: 18, whiteSpace: "nowrap", opacity: o,
          transform: `translate(${-right}px, ${top + (1 - o) * 8}px)`, boxShadow: "0 12px 30px -10px rgba(0,0,0,.7)" }}>{m.label}</div>;
      })}
    </div>
  );
}

/** A browser window around an illustrated page (for the sample app). */
export function Browser({ clock, frame, at, until, url, children, glow = C.sea, bg = "#f4f7fb" }: {
  clock: Clock; frame: Box; at: number; until?: number; url: string; children: React.ReactNode; glow?: string; bg?: string;
}) {
  const w = useWindow(clock, frame, at, until);
  if (!w.visible) return null;
  return (
    <div style={w.style}>
      <div style={{ ...glass(glow), background: bg }}>
        <Chrome urls={[[url, 1]]} />
        <div style={{ position: "absolute", left: 0, top: BAR, right: 0, bottom: 0, overflow: "hidden" }}>{children}</div>
        <Sweep clock={clock} at={at} />
      </div>
    </div>
  );
}

// ── diagrams ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A diagram box. `lit` (0..1) warms its edge and glow; `vis` (0..1) brings it in. */
export function Node({ x, y, w, h, lit = 0, vis = 1, color = C.beacon, children, style }: {
  x: number; y: number; w: number; h: number; lit?: number; vis?: number; color?: string; children?: React.ReactNode; style?: React.CSSProperties;
}) {
  return (
    <div style={{ position: "absolute", left: x, top: y, width: w, height: h, ...panel, borderRadius: 16, border: `1.5px solid ${mix(lit, C.rope, color)}`,
      boxShadow: `0 30px 70px -30px rgba(0,0,0,.9), 0 0 ${34 * lit}px ${rgba(color, 0.32 * lit)}, inset 0 1px 0 rgba(231,238,247,.06)`,
      opacity: vis, transform: `translateY(${(1 - vis) * 18}px)`, ...style }}>{children}</div>
  );
}

/** A straight connector that draws itself (`draw` 0..1) and warms when lit; optional arrow head at the end. */
export function Wire({ x1, y1, x2, y2, draw = 1, lit = 0, color = C.beacon, arrow = false, dashed = false, width = 2.5 }: {
  x1: number; y1: number; x2: number; y2: number; draw?: number; lit?: number; color?: string; arrow?: boolean; dashed?: boolean; width?: number;
}) {
  if (draw <= 0) return null;
  const col = mix(lit, C.rope, color);
  const ang = Math.atan2(y2 - y1, x2 - x1), hx = x1 + (x2 - x1) * draw, hy = y1 + (y2 - y1) * draw;
  return (
    <svg style={{ position: "absolute", left: 0, top: 0, overflow: "visible" }} width={1} height={1}>
      <line x1={x1} y1={y1} x2={hx} y2={hy} stroke={col} strokeWidth={width} strokeLinecap="round" strokeDasharray={dashed ? "6 7" : undefined} />
      {arrow && draw > 0.98 && <path d={`M ${x2} ${y2} l ${-12 * Math.cos(ang - 0.45)} ${-12 * Math.sin(ang - 0.45)} M ${x2} ${y2} l ${-12 * Math.cos(ang + 0.45)} ${-12 * Math.sin(ang + 0.45)}`}
        stroke={col} strokeWidth={width} strokeLinecap="round" fill="none" opacity={(draw - 0.98) / 0.02} />}
    </svg>
  );
}

/** A light travelling between two points (t 0..1), fading in and out at the ends. */
export function Packet({ x1, y1, x2, y2, t, color = C.beacon, size = 12 }: { x1: number; y1: number; x2: number; y2: number; t: number; color?: string; size?: number }) {
  if (t <= 0 || t >= 1) return null;
  const x = lerp(x1, x2, t), y = lerp(y1, y2, t), o = Math.sin(Math.PI * t) ** 0.5;
  return <div style={{ position: "absolute", left: 0, top: 0, width: size, height: size, borderRadius: size, background: color, opacity: o,
    transform: `translate(${x - size / 2}px, ${y - size / 2}px)`, boxShadow: `0 0 18px 5px ${rgba(color, 0.6)}` }} />;
}

// ── small pictures ───────────────────────────────────────────────────────────────────────────────────────────────────
/** A check in a circle that draws itself (p 0..1). */
export function Check({ p, size = 28, color = C.sea, idle = C.fog }: { p: number; size?: number; color?: string; idle?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" style={{ flex: `0 0 ${size}px` }}>
      <circle cx={14} cy={14} r={12.5} fill={rgba(color, 0.16 * p)} stroke={mix(p, idle, color)} strokeWidth={1.8} />
      <path d="M8.2 14.6 12.2 18.4 19.8 10" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
        pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - p} opacity={Math.min(1, p * 5)} />
    </svg>
  );
}
/** A cross in a circle (failure), drawn in by p. */
export function Cross({ p, size = 28, color = C.flare }: { p: number; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" style={{ flex: `0 0 ${size}px` }}>
      <circle cx={14} cy={14} r={12.5} fill={rgba(color, 0.16 * p)} stroke={rgba(color, p)} strokeWidth={1.8} />
      <path d="M9.5 9.5 18.5 18.5 M18.5 9.5 9.5 18.5" fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" opacity={p} />
    </svg>
  );
}
export function LockGlyph({ size = 16, color = C.beacon, open = 0 }: { size?: number; color?: string; open?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" style={{ flex: `0 0 ${size}px`, overflow: "visible" }}>
      <path d="M4.5 7V5a3.5 3.5 0 0 1 7 0v2" fill="none" stroke={color} strokeWidth={1.6} strokeLinecap="round"
        transform={`translate(0 ${-2.6 * open}) rotate(${-24 * open} 4.5 7)`} />
      <rect x={2.5} y={7} width={11} height={8} rx={2} fill={color} />
    </svg>
  );
}
/** A database: a cylinder whose contents (fill 0..1) rise or drain. */
export function Db({ size = 48, color = C.sea, fill = 1 }: { size?: number; color?: string; fill?: number }) {
  const h = 34, top = 9 + (1 - fill) * (h - 4), id = `db-${size}-${color.replace(/[^a-z0-9]/gi, "")}`;
  return (
    <svg width={size} height={size * 1.15} viewBox="0 0 40 46" style={{ flex: `0 0 ${size}px` }}>
      <clipPath id={id}><path d="M3 8v30c0 3.3 7.6 6 17 6s17-2.7 17-6V8" /></clipPath>
      <rect x={0} y={top} width={40} height={46} fill={rgba(color, 0.32)} clipPath={`url(#${id})`} />
      <path d="M3 8v30c0 3.3 7.6 6 17 6s17-2.7 17-6V8" fill="none" stroke={color} strokeWidth={2} />
      <ellipse cx={20} cy={8} rx={17} ry={6} fill={rgba(color, 0.2)} stroke={color} strokeWidth={2} />
    </svg>
  );
}
export function Avatar({ who, size = 34 }: { who: string; size?: number }) {
  const hue = [...who].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 360;
  return <span style={{ width: size, height: size, borderRadius: size * 0.3, display: "inline-grid", placeItems: "center", flex: `0 0 ${size}px`,
    background: `linear-gradient(135deg, hsl(${hue} 70% 62%), hsl(${(hue + 40) % 360} 70% 50%))`, color: "#0b1626", fontWeight: 700,
    fontSize: size * 0.45, fontFamily: F.display }}>{who[0].toUpperCase()}</span>;
}
