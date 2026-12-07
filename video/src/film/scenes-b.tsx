import React from "react";
import { C, F, Mark, Sonar } from "../theme";
import { Camera, Card, Illustrative, Packet, Pill, Stage, Words, mono, useClock } from "./kit";

const Kicker = ({ text, clock, at }: { text: string; clock: ReturnType<typeof useClock>; at: number }) => {
  const p = clock.p(at);
  return <div style={{ position: "absolute", left: 80, top: 56, ...mono(18, C.beacon), opacity: p, transform: `translateY(${(1 - p) * 8}px)` }}>{text}</div>;
};
const Avatar = ({ who, size = 30 }: { who: string; size?: number }) => {
  const hue = [...who].reduce((n, ch) => n + ch.charCodeAt(0), 0) % 360;
  return <span style={{ width: size, height: size, borderRadius: size * 0.3, display: "inline-grid", placeItems: "center", flex: `0 0 ${size}px`,
    background: `linear-gradient(135deg, hsl(${hue} 70% 62%), hsl(${(hue + 40) % 360} 70% 50%))`, color: "#0b1626", fontWeight: 700, fontSize: size * 0.45,
    fontFamily: F.display }}>{who[0].toUpperCase()}</span>;
};

// ── 6. preview data and secrets ───────────────────────────────────────────────────────────────────────────────────
export function Data() {
  const c = useClock("data");
  const opts = ["Empty", "Copy of an environment", "Link to a dump file", "Postgres connection string", "Upload a dump file"];
  const chosen = c.sec >= 48.2;
  const people = [["Ama Mensah", "ama.mensah@gmail.com"], ["Kofi Boateng", "kofi.b@outlook.com"]];
  const seal = c.k(52.6, 53.4), travel = c.k(53.6, 54.6);
  const raw = "sk_live_51Hq…9fZ2";
  const sealed = "v1.Qk9WR0xB…Ym5k";
  const shown = seal < 0.5 ? raw : sealed;
  return (<Stage glow={C.beacon} light={0.22}>
    <Kicker text="data and secrets" clock={c} at={46.8} />
    <Camera name="data" keys={[{ at: 46.5, rx: 14, ry: 8, z: -30 }, { at: 52, rx: 10, ry: 0, z: 0 }, { at: 57.5, rx: 12, ry: -8, z: 20 }]}>
      <Card z={20} style={{ left: 80, top: 120, width: 330, padding: "16px 18px", opacity: c.p(47.0) }}>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 19, marginBottom: 10 }}>New previews start from</div>
        {opts.map((o, i) => {
          const on = chosen && i === 1;
          return <div key={o} style={{ display: "flex", alignItems: "center", gap: 10, padding: "7px 10px", marginTop: 5, borderRadius: 9, fontSize: 15,
            border: `1px solid ${on ? C.beacon : C.ropeSoft}`, background: on ? `${C.beacon}12` : "transparent", opacity: c.p(47.2 + i * 0.12) }}>
            <span style={{ width: 14, height: 14, borderRadius: 7, border: `2px solid ${on ? C.beacon : C.fog}`, background: on ? C.beacon : "transparent" }} />
            {o}{on && <span style={{ marginLeft: "auto", ...mono(12, C.beacon) }}>staging</span>}</div>;
        })}
      </Card>
      <Card z={0} style={{ left: 440, top: 120, width: 300, padding: "14px 18px", opacity: c.p(48.6) }}>
        <div style={mono(13)}>staging · users</div>
        {people.map(([n, e]) => <div key={e} style={{ padding: "8px 0", borderTop: `1px solid ${C.ropeSoft}`, fontSize: 15 }}>{n}<div style={mono(13)}>{e}</div></div>)}
      </Card>
      <div style={{ position: "absolute", left: 470, top: 300, width: 240, textAlign: "center", padding: "9px 0", borderRadius: 10,
        border: `1px dashed ${C.beacon}99`, background: `${C.beacon}10`, ...mono(14, C.beacon), opacity: c.p(49.4) }}>clean-up SQL, then a check</div>
      <Card z={30} edge={`${C.sea}77`} style={{ left: 440, top: 360, width: 300, padding: "14px 18px", opacity: c.p(50.2) }}>
        <div style={mono(13)}>every preview · users</div>
        {people.map((_, i) => <div key={i} style={{ padding: "8px 0", borderTop: `1px solid ${C.ropeSoft}`, fontSize: 15, opacity: c.p(50.6 + i * 0.3) }}>
          User {i + 1}<div style={mono(13, C.sea)}>user-{i + 1}@example.test</div></div>)}
      </Card>
      {/* secrets: sealed in the browser, opened only by the server */}
      <Card z={60} style={{ left: 790, top: 120, width: 400, padding: "16px 18px", opacity: c.p(51.8) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, ...mono(13) }}>your browser</div>
        <div style={{ marginTop: 10, display: "grid", gap: 8 }}>
          <div style={{ ...mono(15, C.foam) }}>STRIPE_KEY <span style={{ color: C.fog }}>· production · secret</span></div>
          <div style={{ ...mono(15, seal >= 0.5 ? C.beacon : C.foam), padding: "8px 12px", borderRadius: 8, background: "#050b15",
            border: `1px solid ${seal >= 0.5 ? `${C.beacon}88` : C.ropeSoft}`, filter: `blur(${Math.sin(seal * Math.PI) * 3}px)` }}>
            {seal >= 0.5 ? "🔒 " : ""}{shown}</div>
        </div>
      </Card>
      <Packet x1={990} y1={248} x2={990} y2={360} t={travel} />
      <Card z={20} edge={`${C.sea}77`} style={{ left: 790, top: 360, width: 400, padding: "16px 18px", opacity: c.p(54.4) }}>
        <div style={{ ...mono(13) }}>vps-1</div>
        <div style={{ fontSize: 16, marginTop: 8, lineHeight: 1.5 }}>the only key that opens it lives here · production gets it</div>
        <div style={{ marginTop: 12, opacity: c.p(55.4) }}><Pill color={C.flare}>previews never get production secrets</Pill></div>
      </Card>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 7. teams, access, sharing ─────────────────────────────────────────────────────────────────────────────────────
export function Access() {
  const c = useClock("access");
  const members = [["Asheryram", "owner"], ["yaw-ops", "admin"], ["kofi-dev", "maintainer"], ["ama-qa", "operator · QA"]];
  return (<Stage glow={C.sky} light={0.26}>
    <Kicker text="teams and access" clock={c} at={57.8} />
    <Camera name="access" keys={[{ at: 57.5, rx: 12, ry: -10, z: -30 }, { at: 65.5, rx: 8, ry: 6, z: 30 }]}>
      <Card z={0} style={{ left: 90, top: 110, width: 470, padding: "16px 20px", opacity: c.p(57.9) }}>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 19 }}>Acme Studio · members</div>
        {members.map(([who, role], i) => (
          <div key={who} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: `1px solid ${C.ropeSoft}`, marginTop: i ? 0 : 10,
            opacity: c.p(58.2 + i * 0.18) }}>
            <Avatar who={who} /><span style={{ fontSize: 16 }}>{who}</span>
            <span style={{ marginLeft: "auto" }}><Pill color={role === "owner" ? C.beacon : C.mist}>{role}</Pill></span></div>))}
        <div style={{ marginTop: 12, padding: "10px 12px", borderRadius: 10, border: `1px solid ${C.beacon}66`, background: `${C.beacon}0d`, fontSize: 15,
          opacity: c.p(58.8) }}>Who opens previews: <b>owners, admins and the QA group</b></div>
      </Card>
      <Card z={50} style={{ left: 620, top: 130, width: 560, padding: "16px 20px", opacity: c.p(61.6), transform: `translateZ(50px) translateX(${(1 - c.p(61.6)) * 30}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 18 }}>Share link</span>
          <span style={{ marginLeft: "auto" }}><Pill color={C.sky}>pr-42</Pill></span></div>
        <div style={{ ...mono(15, C.foam), marginTop: 10 }}>for Ama at a client · expires in 3 days</div>
        <div style={{ ...mono(13, C.sea), marginTop: 6 }}>shiplet.yramz.site/g/igl_7Hq2…</div>
      </Card>
      <Card z={90} edge={`${C.beacon}66`} style={{ left: 640, top: 300, width: 540, padding: "16px 20px", opacity: c.p(63.4), transform: `translateZ(90px) translateX(${(1 - c.p(63.4)) * 30}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 18 }}>Access token</span>
          <span style={{ marginLeft: "auto" }}><Pill color={C.beacon}>e2e bot</Pill></span></div>
        <div style={{ ...mono(15, C.foam), marginTop: 10 }}>X-Preview-Token: eyJhbGciOi…</div>
        <div style={{ fontSize: 14, color: C.mist, marginTop: 6 }}>for coding agents and test runners · revoke any time</div>
      </Card>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 8. the loop with an agent: a problem, a fix, an approval ──────────────────────────────────────────────────────
export function Agents() {
  const c = useClock("agents");
  const fixed = c.sec >= 71.4;
  const row = (at: number, who: string, children: React.ReactNode, edge?: string) => {
    const p = c.p(at);
    return (<div style={{ display: "flex", gap: 14, alignItems: "flex-start", opacity: p, transform: `translateY(${(1 - p) * 16}px)` }}>
      <Avatar who={who} size={34} />
      <div style={{ flex: 1, padding: "10px 14px", borderRadius: 12, border: `1px solid ${edge ?? C.ropeSoft}`, background: "rgba(14,26,45,.92)", fontSize: 16 }}>{children}</div>
    </div>);
  };
  return (<Stage glow={fixed ? C.sea : C.flare} light={0.22}>
    <Kicker text="built for coding agents" clock={c} at={65.8} />
    <Camera name="agents" keys={[{ at: 65.5, rx: 10, ry: 10, z: -20 }, { at: 74.5, rx: 6, ry: -4, z: 30 }]}>
      <div style={{ position: "absolute", left: 90, top: 110, width: 600, display: "grid", gap: 14 }}>
        {row(65.9, "coding-agent", <><b>coding-agent</b> <span style={{ color: C.mist }}>pushed</span> <span style={mono(15, C.foam)}>add saved carts</span></>)}
        {row(66.6, "you", <><b>you</b> <span style={{ color: C.mist }}>on the preview:</span> <span style={{ color: C.flare }}>“Checkout does nothing on mobile.”</span></>, `${C.flare}77`)}
        {row(69.8, "coding-agent", <><b>coding-agent</b> <span style={{ color: C.mist }}>pushed</span> <span style={mono(15, C.foam)}>fix checkout on small screens</span></>)}
        {row(72.8, "you", <><b>you</b> <span style={{ color: C.sea }}>approved the pull request</span></>, `${C.sea}77`)}
      </div>
      <Card z={80} edge={fixed ? `${C.sea}99` : `${C.flare}88`} style={{ left: 740, top: 140, width: 440, padding: "18px 22px", opacity: c.p(66.2) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Mark size={22} /><span style={mono(14)}>preview pr-42</span>
          <span style={{ marginLeft: "auto" }}>{fixed ? <Pill color={C.sea}><Sonar size={8} /> updated</Pill> : <Pill color={C.flare}>needs a fix</Pill>}</span></div>
        <div style={{ marginTop: 18, padding: 16, borderRadius: 12, background: "linear-gradient(160deg, #f5f7fb, #e8eef7)", color: "#13233a" }}>
          <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 20 }}>Checkout</div>
          <div style={{ marginTop: 12, padding: "10px 0", borderRadius: 9, textAlign: "center", fontWeight: 700,
            background: fixed ? "#1f7a52" : "#c6ced8", color: fixed ? "#fff" : "#6b7a8f" }}>{fixed ? "Pay GH₵ 335 ✓" : "Pay GH₵ 335"}</div>
        </div>
        <div style={{ ...mono(14, C.sea), marginTop: 12 }}>hello-infra-pr-42.apps.yramz.site</div>
      </Card>
      <div style={{ position: "absolute", left: 740, top: 470, width: 440, fontSize: 15, color: C.mist, opacity: c.p(73.2) }}>
        The agent writes the change. <b style={{ color: C.foam }}>You decide when it ships.</b></div>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 9. merge → production; the preview cleans up ──────────────────────────────────────────────────────────────────
export function Ship() {
  const c = useClock("ship");
  const merge = c.k(75.2, 76.2), prod = c.p(77.4), gone = c.k(79.2, 80.2);
  return (<Stage glow={C.sea} light={0.32}>
    <Kicker text="merge and ship" clock={c} at={74.8} />
    <Camera name="ship" keys={[{ at: 74.5, rx: 16, ry: -6, z: -30 }, { at: 81, rx: 8, ry: 4, z: 40 }]}>
      <svg style={{ position: "absolute", left: 80, top: 140 }} width={1120} height={240}>
        <line x1={0} y1={170} x2={1120} y2={170} stroke={C.mist} strokeWidth={3} opacity={0.6} />
        <path d="M60 170 C 220 170, 220 60, 380 60 L 600 60 C 760 60, 760 170, 900 170" fill="none" stroke={C.beacon} strokeWidth={3}
          strokeDasharray="1200" strokeDashoffset={1200 * (1 - Math.min(1, 0.55 + merge * 0.45))} />
        <circle cx={900} cy={170} r={9 + 5 * merge} fill={merge > 0.95 ? C.sea : C.abyss} stroke={merge > 0.95 ? C.sea : C.beacon} strokeWidth={3} />
        <text x={0} y={200} fill={C.mist} style={{ font: `16px ${F.mono}` }}>main</text>
        <text x={400} y={44} fill={C.beacon} style={{ font: `16px ${F.mono}` }}>pull request #42 · approved</text>
      </svg>
      <Card z={60} edge={`${C.sea}99`} style={{ left: 700, top: 360, width: 480, padding: "18px 22px", opacity: prod, transform: `translateZ(60px) translateY(${(1 - prod) * 30}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><Sonar size={10} /><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 22 }}>production deployed</span></div>
        <div style={{ ...mono(17, C.sea), marginTop: 10 }}>hello-infra.apps.yramz.site</div>
        <div style={{ fontSize: 14, color: C.mist, marginTop: 6 }}>only from main · health-checked</div>
      </Card>
      <Card z={10} style={{ left: 110, top: 380, width: 440, padding: "16px 20px", opacity: c.p(75.0) * (1 - gone * 0.75),
        transform: `scale(${1 - gone * 0.12})`, filter: `grayscale(${gone})` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 19 }}>preview pr-42</span>
          <span style={{ marginLeft: "auto" }}>{gone > 0.4 ? <Pill color={C.mist}>removed</Pill> : <Pill color={C.sky}>running</Pill>}</span></div>
        <div style={{ fontSize: 14, color: C.mist, marginTop: 8 }}>{gone > 0.4 ? "app, database and its variables cleaned up" : "hello-infra-pr-42.apps.yramz.site"}</div>
      </Card>
    </Camera>
    <Illustrative />
  </Stage>);
}

// ── 10. close ─────────────────────────────────────────────────────────────────────────────────────────────────────
export function Close() {
  const c = useClock("close");
  const words = [["Code.", 83.0], ["Preview.", 83.75], ["Review.", 84.45], ["Ship.", 85.1]] as const;
  const logo = c.p(85.8, 14), flash = c.k(85.8, 86.8, 1, 0), url = c.p(86.9);
  const out = c.k(85.5, 85.9);
  return (<Stage glow={C.beacon} light={0.2 + 0.5 * flash}>
    <Camera name="close" keys={[{ at: 81, z: -60 }, { at: 89, z: 30 }]}>
      <div style={{ position: "absolute", left: 0, right: 0, top: 290, display: "flex", justifyContent: "center", gap: 36, opacity: 1 - out }}>
        {words.map(([w, at]) => {
          const p = c.p(at, 14);
          return <span key={w} style={{ fontFamily: F.display, fontWeight: 700, fontSize: 66, opacity: p, transform: `translateY(${(1 - p) * 26}px)`,
            filter: `blur(${(1 - p) * 6}px)`, color: w === "Ship." ? C.beacon : C.foam }}>{w}</span>;
        })}
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 200, display: "flex", flexDirection: "column", alignItems: "center", opacity: logo,
        transform: `scale(${0.9 + 0.1 * logo})` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 22, filter: `drop-shadow(0 0 ${30 * flash}px ${C.beacon})` }}>
          <Mark size={96} /><span style={{ fontFamily: F.display, fontWeight: 700, fontSize: 104 }}>Shiplet</span></div>
        <div style={{ marginTop: 26 }}><Words text="Every pull request, running on your server." at={86.3} clock={c} size={36} gap={0.06} style={{ fontWeight: 600 }} /></div>
        <div style={{ marginTop: 26, display: "flex", alignItems: "center", gap: 12, ...mono(26, C.sea), opacity: url }}><Sonar size={12} />shiplet.yramz.site</div>
      </div>
    </Camera>
  </Stage>);
}
