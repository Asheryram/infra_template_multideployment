import React from "react";
import { C, F, Mark, Sonar } from "../theme";
import { Camera, Card, Illustrative, Packet, Pill, Stage, Words, mono, useClock } from "./kit";

const Kicker = ({ text, clock, at }: { text: string; clock: ReturnType<typeof useClock>; at: number }) => {
  const p = clock.p(at);
  return <div style={{ position: "absolute", left: 80, top: 56, ...mono(18, C.beacon), opacity: p, transform: `translateY(${(1 - p) * 8}px)` }}>{text}</div>;
};

// ── 1. the problem: green checks, but nobody has seen it run ──────────────────────────────────────────────────────
export function Problem() {
  const c = useClock("problem");
  const code = [
    ["+", "export async function saveCart(user, items) {"],
    ["+", "  const cart = await db.carts.upsert({ userId: user.id })"],
    ["+", "  await db.cartItems.insertMany(items.map(toRow(cart)))"],
    ["+", "  return cart"],
    ["+", "}"],
  ];
  const typed = c.k(1.2, 4.2, 0, code.reduce((n, [, l]) => n + l.length, 0));
  let left = typed;
  const doubt = c.k(8.2, 8.9);
  return (<Stage glow={C.sky} light={0.35}>
    <div style={{ position: "absolute", inset: 0, filter: `blur(${doubt * 5}px)` }}>
    <Camera name="problem" keys={[{ at: 0, rx: 16, ry: -14, z: -60 }, { at: 8, rx: 8, ry: 2, z: 20 }, { at: 12, rx: 4, ry: 6, z: 60 }]}>
      <Card z={0} style={{ left: 120, top: 150, width: 640, height: 330, padding: 0, overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 16px", borderBottom: `1px solid ${C.ropeSoft}`, background: "rgba(5,11,21,.6)" }}>
          {[C.flare, C.beacon, C.sea].map((col) => <span key={col} style={{ width: 10, height: 10, borderRadius: 5, background: col, opacity: 0.7 }} />)}
          <span style={{ ...mono(14), marginLeft: 10 }}>cart.ts · written by coding-agent</span>
        </div>
        <div style={{ padding: "18px 20px", ...mono(17, C.foam), lineHeight: 1.9 }}>
          {code.map(([sign, line], i) => {
            const shown = Math.max(0, Math.min(line.length, Math.floor(left))); left -= line.length;
            return <div key={i} style={{ whiteSpace: "pre", color: shown ? C.foam : "transparent" }}>
              <span style={{ color: C.sea, marginRight: 14 }}>{shown ? sign : " "}</span>{line.slice(0, shown)}
              {shown > 0 && shown < line.length && <span style={{ background: C.beacon, width: 9, display: "inline-block" }}>&nbsp;</span>}</div>;
          })}
        </div>
      </Card>
      <Card z={70} edge={`${C.sky}66`} style={{ left: 800, top: 150, width: 360, padding: "18px 20px", opacity: c.p(2.4), transform: `translateZ(70px) translateY(${(1 - c.p(2.4)) * 20}px)` }}>
        <div style={mono(14)}>pull request #42</div>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 24, margin: "6px 0 8px" }}>Add saved carts</div>
        <div style={{ fontSize: 15, color: C.mist }}>opened by coding-agent · 3 files</div>
      </Card>
      <Card z={110} style={{ left: 820, top: 310, width: 330, padding: "14px 20px", opacity: c.p(4.8) }}>
        {[["lint", 5.4], ["unit tests", 5.9], ["build", 6.4]].map(([n, t]) => {
          const p = c.p(t as number, 14);
          return <div key={n as string} style={{ display: "flex", alignItems: "center", gap: 12, padding: "7px 0", fontSize: 17 }}>
            <span style={{ width: 22, height: 22, borderRadius: 11, display: "grid", placeItems: "center", fontSize: 13, fontWeight: 700,
              background: `rgba(52,216,190,${0.18 * p})`, color: C.sea, transform: `scale(${0.6 + 0.4 * p})` }}>{p > 0.3 ? "✓" : ""}</span>
            <span style={{ color: p > 0.3 ? C.foam : C.fog }}>{n}</span><span style={{ marginLeft: "auto", ...mono(13, C.sea), opacity: p }}>passed</span></div>;
        })}
      </Card>
    </Camera>
    </div>
    <div style={{ position: "absolute", inset: 0, background: `rgba(4,9,18,${0.8 * doubt})` }} />
    <div style={{ position: "absolute", left: 0, right: 0, top: 250, textAlign: "center" }}>
      <Words text="Does the app actually work?" at={8.5} clock={c} size={68} style={{ display: "inline-block" }} />
    </div>
    {[["never run on a real server", 9.6, 220, 400, C.beacon], ["a shared test database", 10.0, 560, 430, C.beacon],
      ["production keys within reach", 10.4, 860, 400, C.flare]].map(([t, at, x, y, col]) => {
      const p = c.p(at as number);
      return <div key={t as string} style={{ position: "absolute", left: x as number, top: (y as number) + (1 - p) * 14, opacity: p }}>
        <Pill color={col as string}>{t as string}</Pill></div>;
    })}
  </Stage>);
}

// ── 2. the reveal ─────────────────────────────────────────────────────────────────────────────────────────────────
export function Reveal() {
  const c = useClock("reveal");
  const draw = c.k(12.5, 13.4, 1, 0), wave = c.k(13.1, 13.7, 1, 0), flash = c.k(13.4, 14.4, 1, 0), ring = c.k(13.4, 14.6);
  const word = c.p(13.6);
  return (<Stage glow={C.beacon} light={0.25 + 0.4 * flash}>
    <Camera name="reveal" keys={[{ at: 12, z: -120 }, { at: 18.5, z: 40 }]}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 170, display: "flex", justifyContent: "center", alignItems: "center", gap: 26 }}>
        <div style={{ position: "relative", width: 120, height: 120 }}>
          <div style={{ position: "absolute", inset: -40, borderRadius: "50%", border: `2px solid ${C.beacon}`, opacity: 0.7 * (1 - ring),
            transform: `scale(${0.6 + ring * 1.8})` }} />
          <svg width={120} height={120} viewBox="0 0 32 32" style={{ filter: `drop-shadow(0 0 ${18 * flash}px ${C.beacon})` }}>
            <rect width="32" height="32" rx="8" fill={C.deck} stroke={C.rope} opacity={1 - draw * 0.8} />
            <path d="M9 19.5 16 9l7 10.5" fill="none" stroke={C.beacon} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round"
              strokeDasharray="30" strokeDashoffset={30 * draw} />
            <path d="M7 23.5c3 0 3-1.6 6-1.6s3 1.6 6 1.6 3-1.6 6-1.6" fill="none" stroke={C.sea} strokeWidth="2.2" strokeLinecap="round"
              strokeDasharray="22" strokeDashoffset={22 * wave} />
          </svg>
        </div>
        <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 112, letterSpacing: "0.01em", opacity: word,
          transform: `translateX(${(1 - word) * -30}px)`, filter: `blur(${(1 - word) * 8}px)` }}>Shiplet</div>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 400, textAlign: "center" }}>
        <Words text="Every pull request becomes a running app." at={14.9} clock={c} size={48} gap={0.09} style={{ display: "inline-block", fontWeight: 600 }} />
      </div>
    </Camera>
  </Stage>);
}

// ── 3. pull request → running app ─────────────────────────────────────────────────────────────────────────────────
export function Pipeline() {
  const c = useClock("pipeline");
  const nodes = [["pull request #42", "opened", 19.4], ["GitHub Actions", "builds the image", 20.2], ["Shiplet", "queues the deploy", 21.6],
    ["agent on vps-1", "pulls and starts it", 23.0], ["preview pr-42", "running, own database", 24.4]] as const;
  const X = (i: number) => 70 + i * 232, Y = 190;
  const comment = c.p(25.6), browser = c.p(26.3);
  return (<Stage glow={C.sea} light={0.3}>
    <Kicker text="pull request → running app" clock={c} at={18.8} />
    <Camera name="pipeline" keys={[{ at: 18.5, rx: 22, ry: -10, z: -40 }, { at: 25, rx: 14, ry: 0, z: 0 }, { at: 28.5, rx: 10, ry: 5, z: 30 }]}>
      {nodes.map(([title, sub, at], i) => {
        const p = c.p(at), lit = c.sec >= at;
        return (<Card key={title} z={lit ? 30 : 0} edge={lit ? (i === 4 ? `${C.sea}aa` : `${C.beacon}88`) : C.rope}
          style={{ left: X(i), top: Y, width: 200, padding: "16px 16px", opacity: 0.35 + 0.65 * p, transform: `translateZ(${lit ? 30 : 0}px)` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            {i === 2 ? <Mark size={22} /> : i === 4 && lit ? <Sonar size={9} /> : <span style={{ width: 9, height: 9, borderRadius: 3, background: lit ? C.beacon : C.fog }} />}
            <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 17 }}>{title}</span></div>
          <div style={{ fontSize: 14, color: C.mist, marginTop: 8 }}>{sub}</div>
        </Card>);
      })}
      {nodes.slice(1).map(([, , at], i) => (
        <React.Fragment key={i}>
          <div style={{ position: "absolute", left: X(i) + 200, top: Y + 42, width: 32, height: 2, background: c.sec >= at ? C.beacon : C.rope }} />
          <Packet x1={X(i) + 196} y1={Y + 43} x2={X(i + 1) + 4} y2={Y + 43} t={c.k(at - 0.6, at)} />
        </React.Fragment>))}
      <Card z={120} edge={`${C.sea}88`} style={{ left: 120, top: 360, width: 520, padding: "18px 22px", opacity: comment,
        transform: `translateZ(120px) translateY(${(1 - comment) * 40}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Mark size={22} /><span style={mono(14)}>comment on pull request #42</span></div>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26, color: C.sea, margin: "10px 0 8px" }}>Preview ready</div>
        <div style={{ ...mono(18, C.sea) }}>hello-infra-pr-42.apps.yramz.site</div>
      </Card>
      <Card z={170} style={{ left: 690, top: 330, width: 480, height: 250, padding: 0, overflow: "hidden", opacity: browser,
        transform: `translateZ(170px) scale(${0.92 + 0.08 * browser})` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "10px 14px", background: "rgba(5,11,21,.7)", borderBottom: `1px solid ${C.ropeSoft}` }}>
          {[0, 1, 2].map((k) => <span key={k} style={{ width: 9, height: 9, borderRadius: 5, background: C.rope }} />)}
          <span style={{ ...mono(13, C.foam), marginLeft: 10, padding: "3px 10px", borderRadius: 6, background: C.hull }}>🔒 hello-infra-pr-42.apps.yramz.site</span>
        </div>
        <div style={{ padding: "22px 24px", background: "linear-gradient(160deg, #f5f7fb, #e8eef7)", color: "#13233a", height: "100%" }}>
          <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 26 }}>Your cart</div>
          <div style={{ fontSize: 15, color: "#4a5a70", margin: "4px 0 14px" }}>Saved carts · preview of pull request #42</div>
          {[["Linen shirt", "GH₵ 240"], ["Canvas tote", "GH₵ 95"]].map(([n, pr], i) => (
            <div key={n} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid #d5dde7", fontSize: 15,
              opacity: c.p(26.8 + i * 0.25) }}><span>{n}</span><b>{pr}</b></div>))}
        </div>
      </Card>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 4. your infrastructure: orchestration hosted, execution on your server ────────────────────────────────────────
export function Server() {
  const c = useClock("server");
  const pulse = (at: number) => c.k(at, at + 0.8);
  const box = (t: string, col: string, p: number) => (
    <div style={{ padding: "10px 14px", borderRadius: 10, background: "rgba(9,20,37,.75)", border: `1px solid ${col}55`, fontSize: 16,
      opacity: p, transform: `translateY(${(1 - p) * 10}px)`, display: "flex", alignItems: "center", gap: 10 }}>
      {col === C.beacon ? <span style={{ width: 9, height: 9, borderRadius: 2, background: C.beacon }} /> : <Sonar size={8} color={col} period={50} />}{t}</div>);
  return (<Stage glow={C.sky} light={0.3}>
    <Kicker text="your infrastructure" clock={c} at={28.8} />
    <Camera name="server" keys={[{ at: 28.5, rx: 30, ry: -12, z: -60 }, { at: 33, rx: 24, ry: -2, z: 0 }, { at: 37.5, rx: 18, ry: 8, z: 30 }]}>
      <Card z={0} edge={`${C.beacon}66`} style={{ left: 300, top: 90, width: 680, padding: "16px 22px", opacity: c.p(29.0) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><Mark size={26} />
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 20 }}>Shiplet control plane</span>
          <span style={{ ...mono(13), marginLeft: "auto" }}>hosted · orchestration</span></div>
        <div style={{ display: "flex", gap: 10, marginTop: 14, flexWrap: "wrap" }}>
          {["deploy queue", "teams and roles", "activity log", "sealed secrets"].map((t, i) => <Pill key={t} color={C.mist} style={{ opacity: c.p(29.4 + i * 0.15) }}>{t}</Pill>)}
        </div>
      </Card>
      <Card z={-40} edge={`${C.sea}66`} style={{ left: 200, top: 360, width: 880, padding: "18px 24px", opacity: c.p(29.6) }}>
        <div style={{ display: "flex", alignItems: "center" }}>
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 20 }}>Your server · vps-1</span>
          <span style={{ ...mono(13), marginLeft: "auto" }}>execution · your code and data</span></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: 10, marginTop: 14 }}>
          {box("hello-infra · prod", C.sea, c.p(29.9))}{box("pr-41", C.sky, c.p(30.05))}{box("pr-42", C.sky, c.p(30.2))}
          {box("Postgres", C.sea, c.p(30.35))}{box("Shiplet agent", C.beacon, c.p(30.5))}
        </div>
      </Card>
      {/* the agent's outbound connection, up to the control plane; instructions come back down it */}
      <div style={{ position: "absolute", left: 952, top: 196, width: 3, height: 164, background: `linear-gradient(${C.beacon}, ${C.beacon}33)`,
        opacity: c.k(30.6, 31.0), boxShadow: `0 0 14px ${C.beacon}` }} />
      <Packet x1={953} y1={360} x2={953} y2={200} t={pulse(31.2)} />
      <Packet x1={953} y1={200} x2={953} y2={360} t={pulse(32.8)} color={C.sea} />
      <div style={{ position: "absolute", left: 975, top: 262, ...mono(15, C.beacon), opacity: c.p(31.4) }}>agent calls out ↑</div>
      <div style={{ position: "absolute", left: 975, top: 288, ...mono(15, C.sea), opacity: c.p(33.0) }}>“deploy pr-42” ↓</div>
      <div style={{ position: "absolute", left: 120, top: 262, display: "flex", alignItems: "center", gap: 10, opacity: c.p(34.0) }}>
        <Pill color={C.flare}>no inbound ports opened</Pill></div>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 5. isolated previews, and their lifecycle ─────────────────────────────────────────────────────────────────────
export function Isolated() {
  const c = useClock("isolated");
  const close = c.k(43.8, 44.8);
  const Db = ({ color }: { color: string }) => (
    <div style={{ position: "relative", width: 34, height: 40 }}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 6, bottom: 0, background: `${color}22`, border: `1.5px solid ${color}`, borderTop: "none", borderRadius: "0 0 17px 17px / 0 0 7px 7px" }} />
      <div style={{ position: "absolute", left: 0, right: 0, top: 0, height: 12, borderRadius: "50%", background: `${color}44`, border: `1.5px solid ${color}` }} />
    </div>);
  const lanes = [["pr-41", 38.6], ["pr-42", 39.4], ["pr-43", 40.2]] as const;
  return (<Stage glow={C.sea} light={0.28}>
    <Kicker text="one per pull request" clock={c} at={37.8} />
    <Camera name="isolated" keys={[{ at: 37.5, rx: 18, ry: 10, z: -40 }, { at: 46.5, rx: 10, ry: -6, z: 30 }]}>
      <Card z={40} edge={`${C.sea}88`} style={{ left: 150, top: 110, width: 980, padding: "16px 24px", opacity: c.p(37.9) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <Sonar size={11} /><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 22, width: 120 }}>prod</span>
          <span style={{ ...mono(17, C.sea), flex: 1 }}>hello-infra.apps.yramz.site</span><Db color={C.sea} /><Pill color={C.sea}>production</Pill></div>
      </Card>
      <div style={{ position: "absolute", left: 150, top: 212, width: 980, borderTop: `1px dashed ${C.rope}`, opacity: c.p(41.2) }} />
      <div style={{ position: "absolute", left: 470, top: 199, opacity: c.p(41.4), padding: "0 12px", background: C.abyss }}><Pill color={C.beacon}>previews never touch production</Pill></div>
      {lanes.map(([env, at], i) => {
        const p = c.p(at), gone = i === 0 ? close : 0;
        return (<Card key={env} z={0} style={{ left: 150, top: 250 + i * 96, width: 980, padding: "14px 24px",
          opacity: p * (1 - gone), transform: `translateY(${(1 - p) * 20}px) scaleY(${1 - gone * 0.4})` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Sonar size={10} color={C.sky} period={46 + i * 8} />
            <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 20, width: 120 }}>{env}</span>
            <span style={{ ...mono(16, C.foam), flex: 1 }}>hello-infra-{env}.apps.yramz.site</span><Db color={C.sky} /><Pill color={C.sky}>own database</Pill></div>
        </Card>);
      })}
      <div style={{ position: "absolute", left: 300, top: 266, opacity: c.p(44.1) * (1 - c.k(45.8, 46.4) * 0.3), zIndex: 3 }}>
        <Pill color={C.mist}>pull request #41 closed · app, database and its variables removed</Pill></div>
    </Camera>
    <Illustrative />
  </Stage>);
}
