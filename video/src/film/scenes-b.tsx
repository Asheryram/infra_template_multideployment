import React from "react";
import { Easing } from "remotion";
import { C, F, Mark, Sonar } from "../theme";
import { Avatar, Check, Cross, Headline, LockGlyph, Node, OUT, Pill, Screen, Stage, Tag, Wire, box, mix, mono, panel, rgba, said, useClock } from "./kit";

const URL_PROJECT = "shiplet.yramz.site/o/acme/projects/hello-infra";

// ── 6. preview data shaped like production, and migrations rehearsed on it ────────────────────────────────────────────
export function Data() {
  const c = useClock("data");
  const swap = 52.25;                                             // from the settings to the deploy that uses them
  const log = c.e(swap + 0.15, 0.7);
  const rows: [string, React.ReactNode, number][] = [
    ["preview data", <>copy of prod, <span style={{ color: C.sea }}>cleaned ✓ checked ✓</span></>, 52.7],
    ["migrate", <span style={{ color: C.foam }}>npm run migrate</span>, 53.0],
    ["", <span style={{ color: C.foam }}>042_loyalty.sql</span>, 53.4],
    ["", <span style={{ color: C.sea }}>✓ migrations done</span>, 54.4],
    ["rollout", <>pr-42 <span style={{ color: C.sea }}>healthy ✓</span></>, 54.9],
  ];
  const run = c.k(53.5, 54.3, 0, 1, Easing.inOut(Easing.quad));
  const later = c.e(said("l08", 3), 0.6);
  return (
    <Stage glow={C.beacon} light={0.3}>
      <Headline text={"Production-shaped data,\ncleaned by your own rules."} at={said("l08", 0)} gap={0.07} clock={c} size={42} out={swap - 0.1}
        style={{ position: "absolute", left: 88, top: 44 }} />
      <Screen clock={c} frame={{ x: 88, y: 168, w: 1104, h: 472 }} at={47.1} until={swap} glow={C.beacon} pages={[{
        shot: "dbs", url: URL_PROJECT + "?tab=databases", from: 47.0,
        cams: [{ at: 47.0, x: 548, y: 445, z: 1.66 }, { at: 48.7, x: 548, y: 445, z: 1.66 }, { at: 49.45, x: 640, y: 862, z: 1.2 },
          { at: 50.25, x: 640, y: 862, z: 1.2 }, { at: 50.95, x: 640, y: 1256, z: 1.2 }],
        marks: [
          { box: box("dbs", "source"), at: 47.85, until: 48.9, pad: 10 },
          { box: box("dbs", "envSelect"), at: 49.55, until: 50.4, label: "a copy of production" },
          { box: box("dbs", "cleanup"), at: 50.6, until: 51.45, label: "your clean-up rules" },
          { box: box("dbs", "check"), at: 51.5, until: 52.4, label: "no clean check, no preview data" },
        ],
      }]} />
      {/* the deploy of pr-42: migrations run on that data first */}
      <Headline text={"Rehearse every migration\non real-looking data."} at={said("l08", 2)} gap={0.07} clock={c} size={42}
        style={{ position: "absolute", left: 88, top: 44 }} />
      <div style={{ position: "absolute", left: 88, top: 196, width: 700, ...panel, padding: "18px 26px 20px", opacity: log, transform: `translateY(${(1 - log) * 30}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, ...mono(17, C.mist), paddingBottom: 12, borderBottom: `1px solid ${C.ropeSoft}` }}>
          <Sonar size={9} color={C.sky} period={40} />deploy · preview pr-42</div>
        {rows.map(([k, v, at], i) => {
          const p = c.e(at, 0.45);
          return (
            <div key={i} style={{ display: "grid", gridTemplateColumns: "150px 1fr", alignItems: "center", minHeight: 44, ...mono(20, C.mist), opacity: p,
              transform: `translateY(${(1 - p) * 10}px)` }}>
              <span style={{ color: C.fog }}>{k}</span>
              <span>{v}{i === 2 && <>
                <span style={{ display: "inline-block", width: 104, height: 8, borderRadius: 4, background: C.ropeSoft, margin: "0 12px", verticalAlign: 3, overflow: "hidden" }}>
                  <span style={{ display: "block", width: `${run * 100}%`, height: "100%", background: C.beacon }} /></span>
                <span style={{ color: C.mist, fontSize: 18 }}>{Math.round(run * 12480).toLocaleString("en-US")} customers</span></>}</span>
            </div>
          );
        })}
      </div>
      {/* and only then production */}
      <Node x={850} y={206} w={342} h={98} vis={c.e(54.3, 0.6)} lit={c.e(54.4, 0.5)} color={C.sea}>
        <div style={{ padding: "18px 22px", display: "flex", alignItems: "center", gap: 14 }}>
          <Check p={c.e(54.5, 0.5)} size={34} />
          <div><div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 23 }}>preview pr-42</div>
            <div style={{ fontSize: 17, color: C.mist }}>migrated, running</div></div>
        </div>
      </Node>
      <Wire x1={1021} y1={312} x2={1021} y2={408} draw={c.k(said("l08", 3) - 0.1, said("l08", 3) + 0.4)} lit={later} arrow dashed />
      <Node x={850} y={416} w={342} h={110} vis={later} lit={0.35} color={C.mist}>
        <div style={{ padding: "18px 22px", display: "flex", alignItems: "center", gap: 14 }}>
          <LockGlyph size={26} color={C.beacon} />
          <div><div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 23 }}>production</div>
            <div style={{ fontSize: 17, color: C.mist }}>gets it after you merge</div></div>
        </div>
      </Node>
      <Tag text="real dashboard · sample data" clock={c} at={47.2} out={swap - 0.2} />
      <Tag text="illustration" clock={c} at={swap + 0.3} />
    </Stage>
  );
}

// ── 7. who sees a preview: the team signs in; guests get links that expire; agents get tokens ─────────────────────────
export function Access() {
  const c = useClock("access");
  return (
    <Stage glow={C.sky} light={0.36}>
      <Headline text="Share previews, not passwords." at={59.2} clock={c} size={46} style={{ position: "absolute", left: 88, top: 62 }} />
      <Screen clock={c} frame={{ x: 88, y: 150, w: 1104, h: 480 }} at={58.7} pages={[{
        shot: "access", url: URL_PROJECT + "?tab=access", from: 58.6,
        cams: [{ at: 58.6, x: 640, y: 478, z: 1.2 }, { at: 61.35, x: 640, y: 478, z: 1.2 }, { at: 62.1, x: 640, y: 795, z: 1.24 },
          { at: 63.15, x: 640, y: 795, z: 1.24 }, { at: 63.95, x: 640, y: 1118, z: 1.24 }],
        marks: [
          { box: box("access", "everyone"), at: 59.6, until: 61.45, label: "your team, signed in with GitHub" },
          { box: box("access", "ama"), at: 62.15, until: 63.3, label: "a link for someone outside" },
          { box: box("access", "coding"), at: 63.95, until: 66.4, label: "a coding agent's own token" },
        ],
      }]} />
      <Tag text="real dashboard · sample data" clock={c} at={58.8} />
    </Stage>
  );
}

// ── 8. the loop with an agent: a migration fails in the preview, the agent fixes it, you decide ───────────────────────
export function Agents() {
  const c = useClock("agents");
  const fixed = c.e(70.8, 0.6);
  const events: { at: number; who: string; color?: string; title: React.ReactNode; detail?: React.ReactNode }[] = [
    { at: 66.75, who: "shiplet", color: C.flare, title: <>Preview pr-42 <b style={{ color: C.flare }}>failed</b> at migrate</>,
      detail: <>043: column "tier" contains null values</> },
    { at: 68.35, who: "coding-agent", title: <>coding-agent read the reason on the pull request</> },
    { at: 69.55, who: "coding-agent", title: <>coding-agent pushed a fix</>, detail: <>backfill tier, then require it</> },
    { at: 70.75, who: "shiplet", color: C.sea, title: <>Preview pr-42 <b style={{ color: C.sea }}>updated</b></>, detail: <>hello-infra-pr-42.apps.yramz.site</> },
    { at: 72.2, who: "you", color: C.sea, title: <>you approved the pull request</> },
  ];
  return (
    <Stage glow={mix(fixed, C.flare, C.sea)} light={0.32}>
      <Headline text="Caught in a preview, not in production." at={66.95} clock={c} size={44} style={{ position: "absolute", left: 88, top: 62 }} />
      <div style={{ position: "absolute", left: 88, top: 158, width: 640 }}>
        {events.map((ev, i) => {
          const p = c.e(ev.at, 0.55);
          return (
            <div key={i} style={{ display: "flex", gap: 16, alignItems: "flex-start", height: 88, opacity: p, transform: `translateY(${(1 - p) * 18}px)` }}>
              {ev.who === "shiplet" ? <span style={{ flex: "0 0 40px" }}><Mark size={40} /></span> : <Avatar who={ev.who} size={40} />}
              <div style={{ flex: 1, padding: "10px 16px", borderRadius: 12, background: "rgba(14,26,45,.94)",
                border: `1px solid ${ev.color ? rgba(ev.color, 0.6) : C.ropeSoft}` }}>
                <div style={{ fontSize: 20 }}>{ev.title}</div>
                {ev.detail && <div style={{ ...mono(17, ev.color === C.flare ? "#ffb1a6" : C.mist), marginTop: 4 }}>{ev.detail}</div>}
              </div>
            </div>
          );
        })}
      </div>
      <div style={{ position: "absolute", left: 776, top: 158, width: 416, ...panel, padding: "22px 26px", opacity: c.e(66.6, 0.6),
        border: `1.5px solid ${mix(fixed, C.flare, C.sea)}`, boxShadow: `0 36px 80px -34px rgba(0,0,0,.9), 0 0 44px ${rgba(mix(fixed, C.flare, C.sea), 0.25)}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 25 }}>preview pr-42</span>
          <span style={{ marginLeft: "auto", position: "relative", width: 120, height: 32 }}>
            <Pill color={C.flare} style={{ position: "absolute", right: 0, opacity: 1 - fixed }}>failed</Pill>
            <Pill color={C.sea} style={{ position: "absolute", right: 0, opacity: fixed }}>running</Pill>
          </span>
        </div>
        <div style={{ ...mono(17, C.mist), marginTop: 22 }}>migrations</div>
        {[["042_loyalty.sql", 1], ["043_require_tier.sql", 0]].map(([name, ok]) => (
          <div key={name as string} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderTop: `1px solid ${C.ropeSoft}`, marginTop: 8 }}>
            <span style={{ position: "relative", width: 28, height: 28 }}>
              <span style={{ position: "absolute", inset: 0, opacity: ok ? 0 : 1 - fixed }}><Cross p={c.e(66.8, 0.4)} /></span>
              <span style={{ position: "absolute", inset: 0 }}><Check p={ok ? 1 : fixed} /></span>
            </span>
            <span style={mono(19, C.foam)}>{name}</span>
          </div>
        ))}
        <div style={{ marginTop: 18, padding: "12px 14px", borderRadius: 10, background: rgba(C.sea, 0.08), border: `1px solid ${rgba(C.sea, 0.3)}`,
          fontSize: 18, color: C.foam }}>production: <b style={{ color: C.sea }}>untouched</b></div>
        <div style={{ marginTop: 16, fontSize: 18, color: C.mist, opacity: c.e(said("l10", 2), 0.6) }}>You decide when it ships.</div>
      </div>
      <Tag text="illustration" clock={c} at={66.6} />
    </Stage>
  );
}

// ── 9. merge with confidence; production deploys; the preview cleans itself up ───────────────────────────────────────
export function Ship() {
  const c = useClock("ship");
  const merge = c.k(74.8, 75.9, 0, 1, OUT), prod = c.e(76.35, 0.7), gone = c.e(77.85, 0.8);
  return (
    <Stage glow={C.sea} light={0.42}>
      <Headline text="Merge with confidence." at={said("l11", 0)} clock={c} size={64} align="center" style={{ position: "absolute", left: 0, right: 0, top: 70 }} />
      <svg style={{ position: "absolute", left: 0, top: 0 }} width={1280} height={720}>
        <line x1={110} y1={346} x2={1170} y2={346} stroke={C.mist} strokeWidth={3} opacity={0.55} strokeLinecap="round" />
        <path d="M 220 346 C 330 346, 330 238, 440 238 L 700 238 C 810 238, 810 346, 920 346" fill="none" stroke={C.beacon} strokeWidth={3.5}
          strokeLinecap="round" pathLength={1} strokeDasharray="1 2" strokeDashoffset={1 - (0.42 + 0.58 * merge)} />
        <circle cx={920} cy={346} r={9 + 5 * merge} fill={mix(merge, C.abyss, C.sea)} stroke={mix(merge, C.beacon, C.sea)} strokeWidth={3} opacity={c.e(74.8, 0.4)} />
        <circle cx={220} cy={346} r={7} fill={C.abyss} stroke={C.beacon} strokeWidth={3} />
      </svg>
      <div style={{ position: "absolute", left: 110, top: 362, ...mono(18, C.mist) }}>main</div>
      <div style={{ position: "absolute", left: 452, top: 196, ...mono(18, C.beacon) }}>pull request #42 · approved</div>
      <div style={{ position: "absolute", left: 664, top: 418, width: 506, ...panel, padding: "20px 24px", opacity: prod, transform: `translateY(${(1 - prod) * 30}px)`,
        border: `1.5px solid ${rgba(C.sea, 0.6)}`, boxShadow: `0 36px 80px -34px rgba(0,0,0,.9), 0 0 40px ${rgba(C.sea, 0.22 * prod)}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><Sonar size={11} />
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>production deployed</span></div>
        <div style={{ ...mono(20, C.sea), marginTop: 12 }}>hello-infra.apps.yramz.site</div>
        <div style={{ fontSize: 17, color: C.mist, marginTop: 8 }}>the migrations you already saw run · health-checked</div>
      </div>
      <div style={{ position: "absolute", left: 110, top: 418, width: 506, ...panel, padding: "20px 24px", opacity: c.e(74.9, 0.6) * (1 - 0.55 * gone) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>preview pr-42</span>
          <span style={{ marginLeft: "auto", position: "relative", width: 120, height: 32 }}>
            <Pill color={C.sky} style={{ position: "absolute", right: 0, opacity: 1 - gone }}>running</Pill>
            <Pill color={C.mist} style={{ position: "absolute", right: 0, opacity: gone }}>removed</Pill>
          </span>
        </div>
        <div style={{ position: "relative", height: 56, marginTop: 12 }}>
          <div style={{ position: "absolute", ...mono(20, C.sky), opacity: 1 - gone }}>hello-infra-pr-42.apps.yramz.site</div>
          <div style={{ position: "absolute", fontSize: 18, color: C.mist, opacity: gone, lineHeight: 1.45 }}>its app, database and variables are cleaned up</div>
        </div>
      </div>
      <Tag text="illustration" clock={c} at={74.6} />
    </Stage>
  );
}

// ── 10. close ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export function Close() {
  const c = useClock("close");
  const words = [["Code.", 83.2], ["Preview.", 83.94], ["Review.", 84.65], ["Ship.", 85.3]] as const;
  const L = 86.0;
  const logo = c.e(L, 0.9), flash = c.k(L, L + 1.5, 1, 0, Easing.out(Easing.quad));
  const url = c.e(87.4, 0.7), invite = c.e(87.9, 0.7), end = c.k(90.35, 91.0);
  return (
    <Stage glow={C.beacon} light={0.3 + 0.6 * flash}>
      <div style={{ position: "absolute", inset: 0, opacity: 1 - end }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 296 }}>
          <Headline text="Take the fear out of shipping." at={said("l12", 0)} clock={c} size={68} align="center" out={82.75} />
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, top: 300, display: "flex", justifyContent: "center", gap: 38, opacity: 1 - c.e(85.75, 0.4) }}>
          {words.map(([w, at]) => {
            const p = c.e(at, 0.55);
            return <span key={w} style={{ display: "inline-block", overflow: "hidden", paddingBottom: "0.16em", marginBottom: "-0.16em" }}>
              <span style={{ display: "inline-block", fontFamily: F.display, fontWeight: 700, fontSize: 68, transform: `translateY(${(1 - p) * 112}%)`,
                color: w === "Ship." ? C.beacon : C.foam }}>{w}</span></span>;
          })}
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, top: 168, display: "flex", flexDirection: "column", alignItems: "center", opacity: logo,
          transform: `translateY(${(1 - logo) * 16}px)` }}>
          <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 24 }}>
            <div style={{ position: "absolute", left: -120, right: -120, top: -90, bottom: -90, background: `radial-gradient(closest-side, ${rgba(C.beacon, 0.28 * flash)}, transparent)` }} />
            <Mark size={100} /><span style={{ position: "relative", fontFamily: F.display, fontWeight: 700, fontSize: 108, lineHeight: 1 }}>Shiplet</span>
          </div>
          <div style={{ marginTop: 30 }}><Headline text="Know it works before it ships." at={L + 0.45} clock={c} size={40} weight={600} align="center" /></div>
          <div style={{ marginTop: 40, display: "flex", alignItems: "center", gap: 14, ...mono(30, C.sea), opacity: url, transform: `translateY(${(1 - url) * 10}px)` }}>
            <Sonar size={13} />shiplet.yramz.site</div>
          <div style={{ marginTop: 14, fontSize: 21, color: C.mist, opacity: invite }}>Early access, by invitation.</div>
        </div>
      </div>
    </Stage>
  );
}
