import React from "react";
import { Easing } from "remotion";
import { C, F, Mark, Sonar } from "../theme";
import { Avatar, Browser, Check, Db, Headline, Kicker, LockGlyph, Node, OUT, Packet, Pill, Screen, Stage, Tag, Wire, box, mix, mono, panel,
  rgba, said, union, useClock } from "./kit";

const URL_PROJECT = "shiplet.yramz.site/o/acme/projects/hello-infra";

// ── 1. the problem: green checks, a migration nobody has run on real data ─────────────────────────────────────────────
export function Problem() {
  const c = useClock("problem");
  const sql = ["ALTER TABLE customers", "  ADD COLUMN tier text;", "ALTER TABLE orders", "  ADD COLUMN points int DEFAULT 0;"];
  const total = sql.reduce((n, l) => n + l.length, 0);
  const typed = c.k(1.8, 4.1, 0, total, Easing.linear);
  const back = c.k(6.7, 7.5);                                   // the scene steps back for the questions
  const pr = c.e(1.0, 0.8), checks = c.e(4.4, 0.7), cursor = c.e(1.8, 0.2) * (1 - c.e(4.15, 0.3));
  let left = typed;
  const rows: [string, number, string][] = [["lint", 5.4, ""], ["unit tests", 5.8, "on an empty test database"], ["build", 6.2, ""]];
  return (
    <Stage glow={C.sky} light={0.5 - 0.3 * back}>
      <div style={{ position: "absolute", inset: 0, opacity: 1 - 0.94 * back }}>
        <div style={{ position: "absolute", left: 96, top: 148, width: 650, ...panel, opacity: pr, transform: `translateY(${(1 - pr) * 26}px)` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "20px 26px 16px" }}>
            <Avatar who="coding-agent" size={42} />
            <div>
              <div style={{ fontSize: 18, color: C.mist }}>coding-agent opened pull request #42</div>
              <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 31, marginTop: 2 }}>Add loyalty points</div>
            </div>
          </div>
          <div style={{ margin: "0 26px 24px", borderRadius: 12, background: "#050c18", border: `1px solid ${C.ropeSoft}`, overflow: "hidden" }}>
            <div style={{ padding: "10px 16px", borderBottom: `1px solid ${C.ropeSoft}`, ...mono(17, C.mist) }}>migrations/042_loyalty.sql</div>
            <div style={{ padding: "14px 16px 18px", ...mono(21, C.foam), lineHeight: 1.75, minHeight: 4 * 21 * 1.75 }}>
              {sql.map((ln, i) => {
                const shown = Math.max(0, Math.min(ln.length, Math.floor(left)));
                // the cursor sits where the typing is, and stays at the end once it is done, fading out there
                const typing = (left > 0 && left < ln.length) || (i === sql.length - 1 && left >= ln.length);
                left -= ln.length;
                return (
                  <div key={i} style={{ whiteSpace: "pre", height: 21 * 1.75 }}>
                    <span style={{ color: C.sea, marginRight: 14, opacity: shown ? 1 : 0 }}>+</span>{ln.slice(0, shown)}
                    {typing && <span style={{ display: "inline-block", width: 11, height: 22, marginLeft: 1, verticalAlign: -3, background: C.beacon, opacity: cursor }} />}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <div style={{ position: "absolute", left: 792, top: 188, width: 396, padding: "20px 26px 12px", ...panel, opacity: checks, transform: `translateY(${(1 - checks) * 26}px)` }}>
          <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 24, marginBottom: 6 }}>Checks</div>
          {rows.map(([name, t, sub]) => {
            const p = c.e(t, 0.45);
            return (
              <div key={name} style={{ display: "flex", alignItems: "center", gap: 14, padding: "13px 0", borderTop: `1px solid ${C.ropeSoft}` }}>
                <Check p={p} size={30} />
                <div>
                  <div style={{ fontSize: 21, color: mix(p, C.mist, C.foam) }}>{name}</div>
                  {sub && <div style={{ ...mono(15, C.fog), marginTop: 2 }}>{sub}</div>}
                </div>
                <span style={{ marginLeft: "auto", ...mono(17, C.sea), opacity: p }}>passed</span>
              </div>
            );
          })}
        </div>
      </div>
      <div style={{ position: "absolute", left: 0, right: 0, top: 206, textAlign: "center" }}>
        <Kicker text="Green checks aren't proof." at={6.9} clock={c} size={26} />
        <Headline text="Does the app actually work?" at={said("l03", 0)} clock={c} size={62} align="center" style={{ marginTop: 22 }} />
        <Headline text={"Will the migration\nsurvive production?"} at={said("l03", 1)} clock={c} size={62} align="center" color={C.beacon} style={{ marginTop: 14 }} />
      </div>
      <Tag text="illustration" clock={c} at={1.0} out={6.8} />
    </Stage>
  );
}

// ── 2. the reveal ─────────────────────────────────────────────────────────────────────────────────────────────────────
export function Reveal() {
  const c = useClock("reveal");
  const L = 13.45;                                               // the logo lands on the impact
  const draw = c.k(L - 0.5, L + 0.35, 1, 0, OUT), wave = c.k(L - 0.1, L + 0.6, 1, 0, OUT);
  const flash = c.k(L, L + 1.4, 1, 0, Easing.out(Easing.quad)), ring = c.e(L, 1.5, Easing.out(Easing.quad));
  const word = c.e(L + 0.1, 0.9);
  return (
    <Stage glow={C.beacon} light={0.35 + 0.6 * flash}>
      <div style={{ position: "absolute", inset: 0 }}>
        <div style={{ position: "absolute", left: 0, right: 0, top: 136, display: "flex", justifyContent: "center", alignItems: "center", gap: 30 }}>
          <div style={{ position: "relative", width: 124, height: 124 }}>
            <div style={{ position: "absolute", inset: -90, borderRadius: "50%", background: `radial-gradient(circle, ${rgba(C.beacon, 0.32 * flash)}, transparent 62%)` }} />
            <div style={{ position: "absolute", inset: -30, borderRadius: "50%", border: `2px solid ${rgba(C.beacon, 0.7 * (1 - ring) * Math.min(1, ring * 8))}`,
              transform: `scale(${0.6 + ring * 1.6})` }} />
            <svg width={124} height={124} viewBox="0 0 32 32" style={{ position: "relative" }}>
              <rect x={0.5} y={0.5} width={31} height={31} rx={8} fill={C.deck} stroke={C.rope} opacity={1 - draw * 0.85} />
              <path d="M9 19.5 16 9l7 10.5" fill="none" stroke={C.beacon} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round"
                pathLength={1} strokeDasharray="1 2" strokeDashoffset={draw} opacity={Math.min(1, (1 - draw) * 6)} />
              <path d="M7 23.5c3 0 3-1.6 6-1.6s3 1.6 6 1.6 3-1.6 6-1.6" fill="none" stroke={C.sea} strokeWidth={2.2} strokeLinecap="round"
                pathLength={1} strokeDasharray="1 2" strokeDashoffset={wave} opacity={Math.min(1, (1 - wave) * 6)} />
            </svg>
          </div>
          <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 120, lineHeight: 1, letterSpacing: "0.005em",
            clipPath: `inset(-25% ${(1 - word) * 100}% -25% 0)`, transform: `translateX(${(1 - word) * -26}px)` }}>Shiplet</div>
        </div>
        <div style={{ position: "absolute", left: 0, right: 0, top: 358 }}>
          <Headline text="Every pull request becomes a running app." at={said("l04", 1)} clock={c} size={46} weight={600} align="center" />
          <Headline text="Know it works before it ships." at={said("l04", 2)} clock={c} size={52} align="center" color={C.beacon} style={{ marginTop: 18 }} />
        </div>
      </div>
    </Stage>
  );
}

// ── 3. push → build → Shiplet → your server → the link on the pull request ───────────────────────────────────────────
function PushIcon({ color }: { color: string }) {
  return <svg width={26} height={26} viewBox="0 0 26 26"><circle cx={13} cy={13} r={4.5} fill="none" stroke={color} strokeWidth={2.2} />
    <path d="M2 13h6.5M17.5 13H24" stroke={color} strokeWidth={2.2} strokeLinecap="round" /></svg>;
}
function BoxIcon({ color }: { color: string }) {
  return <svg width={26} height={26} viewBox="0 0 26 26"><path d="M13 3 22 7.5v11L13 23 4 18.5v-11z M4 7.5 13 12l9-4.5 M13 12v11" fill="none"
    stroke={color} strokeWidth={2} strokeLinejoin="round" /></svg>;
}
export function ServerIcon({ color, size = 26 }: { color: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 26 26"><rect x={3} y={4} width={20} height={7.5} rx={2} fill="none" stroke={color} strokeWidth={2} />
    <rect x={3} y={14.5} width={20} height={7.5} rx={2} fill="none" stroke={color} strokeWidth={2} />
    <circle cx={7.5} cy={7.75} r={1.3} fill={color} /><circle cx={7.5} cy={18.25} r={1.3} fill={color} /></svg>;
}

export function Pipeline() {
  const c = useClock("pipeline");
  const nodes = [
    { title: "git push", sub: "to pull request #42", at: 20.3, icon: (col: string) => <PushIcon color={col} /> },
    { title: "GitHub Actions", sub: "builds the image", at: 21.5, icon: (col: string) => <BoxIcon color={col} /> },
    { title: "Shiplet", sub: "sends the deploy", at: 22.75, icon: () => <Mark size={26} /> },
    { title: "your server", sub: "runs preview pr-42", at: 23.6, icon: (col: string) => <ServerIcon color={col} /> },
  ];
  const X = (i: number) => 88 + i * 282, Y = 178, W = 252, H = 116;
  const comment = c.e(24.4, 0.8);
  return (
    <Stage glow={C.sea} light={0.4}>
      <Headline text="A live link on every pull request." at={19.95} clock={c} size={46} style={{ position: "absolute", left: 88, top: 64 }} />
      {nodes.map((n, i) => {
        const lit = c.e(n.at - 0.12, 0.5), vis = c.e(19.85 + i * 0.12, 0.7), col = i === 3 ? C.sea : C.beacon;
        return (
          <Node key={n.title} x={X(i)} y={Y} w={W} h={H} lit={lit} vis={vis} color={col}>
            <div style={{ padding: "20px 20px 0", display: "flex", alignItems: "center", gap: 12 }}>
              {n.icon(mix(lit, C.fog, col))}
              <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 22, whiteSpace: "nowrap" }}>{n.title}</span>
            </div>
            <div style={{ padding: "8px 20px 0", fontSize: 18, color: mix(lit, C.fog, C.mist) }}>{n.sub}</div>
          </Node>
        );
      })}
      {nodes.slice(1).map((n, i) => (
        <React.Fragment key={n.title}>
          <Wire x1={X(i) + W + 4} y1={Y + H / 2} x2={X(i + 1) - 4} y2={Y + H / 2} draw={c.k(n.at - 0.6, n.at - 0.2)} lit={c.e(n.at - 0.2, 0.4)} />
          <Packet x1={X(i) + W - 10} y1={Y + H / 2} x2={X(i + 1) + 10} y2={Y + H / 2} t={c.k(n.at - 0.62, n.at - 0.05, 0, 1, Easing.inOut(Easing.quad))} />
        </React.Fragment>
      ))}
      <div style={{ position: "absolute", left: 88, top: 368, width: 540, padding: "22px 26px", ...panel, border: `1px solid ${rgba(C.sea, 0.55)}`,
        opacity: comment, transform: `translateY(${(1 - comment) * 40}px)` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 18, color: C.mist }}><Mark size={26} />Shiplet commented on pull request #42</div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 16 }}>
          <Check p={c.e(24.8, 0.5)} size={34} />
          <span style={{ fontFamily: F.display, fontWeight: 700, fontSize: 32, color: C.sea }}>Preview ready</span>
        </div>
        <div style={{ ...mono(21, C.sea), marginTop: 12 }}>hello-infra-pr-42.apps.yramz.site ↗</div>
        <div style={{ fontSize: 17, color: C.mist, marginTop: 10 }}>its own app and database · updates on every push</div>
      </div>
      <Browser clock={c} frame={{ x: 668, y: 346, w: 524, h: 300 }} at={25.4} url="hello-infra-pr-42.apps.yramz.site">
        <div style={{ padding: "22px 28px", color: "#13233a", fontFamily: F.sans }}>
          <div style={{ fontFamily: F.display, fontWeight: 700, fontSize: 30 }}>Rewards</div>
          <div style={{ fontSize: 19, color: "#45566c", marginTop: 4 }}>Ama, you have <b style={{ color: "#13233a" }}>240 points</b></div>
          <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 18 }}>
            <span style={{ padding: "6px 14px", borderRadius: 999, background: "#ffb347", color: "#3a2400", fontWeight: 700, fontSize: 16 }}>Gold tier</span>
            <div style={{ flex: 1, height: 10, borderRadius: 5, background: "#dbe3ee", overflow: "hidden" }}>
              <div style={{ width: `${80 * c.e(26.0, 1.2)}%`, height: "100%", background: "#1f9e86" }} /></div>
            <span style={{ fontSize: 15, color: "#5b6b80" }}>60 to Platinum</span>
          </div>
          {[["Linen shirt", "+24 points"], ["Canvas tote", "+10 points"]].map(([n, pts], i) => (
            <div key={n} style={{ display: "flex", justifyContent: "space-between", padding: "11px 0", marginTop: i ? 0 : 16, borderTop: "1px solid #d5dde7",
              fontSize: 18, opacity: c.e(26.1 + i * 0.25, 0.5) }}><span>{n}</span><b style={{ color: "#1f7a52" }}>{pts}</b></div>))}
        </div>
      </Browser>
      <Tag text="illustration" clock={c} at={20.0} />
    </Stage>
  );
}

// ── 4. your server, your data, your secrets ───────────────────────────────────────────────────────────────────────────
export function Server() {
  const c = useClock("server");
  const apps = box("servers", "appsData");
  const Xs = 780, Ws = 412, lineX = Xs + Ws / 2;                  // the diagram, right of the screen
  const sp = 150, sv = 424;                                       // tops of the Shiplet and server boxes
  const secretIn = c.e(31.9, 0.5), travel = c.k(32.3, 33.1), unlock = c.e(33.1, 0.5);
  const calls = c.e(34.2, 0.6), ports = c.e(35.95, 0.6);
  return (
    <Stage glow={C.sky} light={0.4}>
      <Headline text="Your server. Your data. Your secrets." at={28.95} clock={c} size={44} style={{ position: "absolute", left: 88, top: 62 }} />
      <Screen clock={c} frame={{ x: 88, y: 150, w: 650, h: 472 }} at={28.6} pages={[{
        shot: "servers", url: "shiplet.yramz.site/admin/servers", from: 28.4,
        cams: [{ at: 28.4, x: 640, y: 427, z: 1.25 }, { at: 29.9, x: 640, y: 427, z: 1.25 }, { at: 31.0, x: 480, y: 470, z: 1.95 }],
        marks: [{ box: apps, at: 30.7, until: 37.0, label: "your apps and data, on vps-1", pad: 6 }],
      }]} />
      {/* Shiplet coordinates; the server runs everything */}
      <Node x={Xs} y={sp} w={Ws} h={96} vis={c.e(29.3, 0.7)} lit={0.25 + 0.75 * calls}>
        <div style={{ padding: "18px 22px", display: "flex", alignItems: "center", gap: 14 }}>
          <Mark size={34} />
          <div><div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 24 }}>Shiplet</div>
            <div style={{ fontSize: 17, color: C.mist }}>coordinates deploys and access</div></div>
        </div>
      </Node>
      <Wire x1={lineX} y1={sv - 4} x2={lineX} y2={sp + 100} draw={c.e(31.5, 0.6)} lit={calls} arrow={calls > 0.5} width={3} />
      <Packet x1={lineX} y1={sv - 6} x2={lineX} y2={sp + 104} t={c.k(34.5, 35.2, 0, 1, Easing.inOut(Easing.quad))} />
      <Packet x1={lineX} y1={sv - 6} x2={lineX} y2={sp + 104} t={c.k(35.3, 36.0, 0, 1, Easing.inOut(Easing.quad))} />
      <div style={{ position: "absolute", left: lineX + 16, top: 300, ...mono(18, C.beacon), opacity: calls, transform: `translateY(${(1 - calls) * 8}px)` }}>
        the agent calls out</div>
      <Node x={Xs} y={sv} w={Ws} h={198} vis={c.e(29.5, 0.7)} lit={0.7} color={C.sea}>
        <div style={{ padding: "18px 22px 0", display: "flex", alignItems: "center", gap: 12 }}>
          <ServerIcon color={C.sea} /><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 24 }}>vps-1</span>
          <span style={{ fontSize: 17, color: C.mist }}>your server</span>
        </div>
        <div style={{ display: "flex", gap: 10, padding: "14px 22px 0" }}>
          {["apps", "databases", "agent"].map((t, i) => <Pill key={t} color={C.sea} style={{ opacity: c.e(29.8 + i * 0.15, 0.5) }}>{t}</Pill>)}
        </div>
        <div style={{ margin: "16px 22px 0", height: 50, borderRadius: 11, border: `1.5px dashed ${rgba(C.sea, 0.4 * (1 - unlock))}`, display: "flex", alignItems: "center",
          padding: "0 14px", fontSize: 16, color: C.fog, opacity: c.e(31.6, 0.5) * (1 - unlock) }}>secrets open only here</div>
      </Node>
      {/* a secret, sealed until it reaches the one server that can open it */}
      <div style={{ position: "absolute", left: lineX - 165, width: 330, top: 0, transform: `translateY(${sp + 112 + travel * (sv - sp)}px)`, height: 50, borderRadius: 11,
        display: "flex", alignItems: "center", gap: 12, padding: "0 16px", ...panel, border: `1.5px solid ${mix(unlock, C.beacon, C.sea)}`,
        boxShadow: `0 16px 40px -16px rgba(0,0,0,.9), 0 0 24px ${rgba(mix(unlock, C.beacon, C.sea), 0.3)}`, opacity: secretIn }}>
        <LockGlyph size={18} color={mix(unlock, C.beacon, C.sea)} open={unlock} />
        <span style={mono(18, C.foam)}>STRIPE_KEY</span>
        <span style={{ marginLeft: "auto", position: "relative", fontSize: 16, width: 126, height: 20 }}>
          <span style={{ position: "absolute", right: 0, color: C.beacon, opacity: 1 - unlock }}>sealed</span>
          <span style={{ position: "absolute", right: 0, color: C.sea, opacity: unlock, whiteSpace: "nowrap" }}>opened on vps-1</span>
        </span>
      </div>
      <div style={{ position: "absolute", left: Xs + 18, top: sv - 18, opacity: ports, transform: `translateY(${(1 - ports) * 8}px)` }}>
        <Pill color={C.sea} solid>no inbound ports</Pill></div>
      <Tag text="real dashboard · sample data" clock={c} at={28.8} />
    </Stage>
  );
}

// ── 5. one app and one database per pull request; break a preview, production never notices ─────────────────────────
export function Isolated() {
  const c = useClock("isolated");
  const swap = 42.5;                                              // the screens give way to the demonstration
  const apps = union(box("env", "pr2"), box("env", "pr5"));
  const dbs = union(box("dbs-envs", "dbPr2"), box("dbs-envs", "dbPr5"));
  const demo = c.e(swap + 0.1, 0.7);
  const typed = Math.floor(c.k(42.7, 43.15, 0, 19, Easing.linear));
  const broken = c.e(43.2, 0.5), reset = c.e(45.85, 0.7), safe = c.e(44.45, 0.6);
  return (
    <Stage glow={C.sea} light={0.38}>
      <Headline text="Its own app. Its own database." at={39.15} clock={c} size={44} out={swap - 0.1} style={{ position: "absolute", left: 88, top: 58 }} />
      <Screen clock={c} frame={{ x: 140, y: 136, w: 1000, h: 510 }} at={38.7} until={swap} pages={[
        { shot: "env", url: URL_PROJECT, from: 38.6,
          cams: [{ at: 38.6, x: 640, y: 500, z: 1.08 }, { at: 39.6, x: 630, y: 512, z: 1.12 }, { at: 40.4, x: 612, y: 572, z: 1.36 }],
          marks: [{ box: apps, at: 39.7, until: 41.0, label: "a running app for each pull request" }] },
        { shot: "dbs-envs", url: URL_PROJECT + "?tab=databases", from: 41.0,
          cams: [{ at: 41.0, x: 612, y: 812, z: 1.36 }],
          marks: [{ box: dbs, at: 41.45, until: 42.8, label: "and its own database" }] },
      ]} />
      {/* the demonstration */}
      <div style={{ position: "absolute", left: 0, right: 0, top: 70, opacity: demo }}>
        <Headline text="Break anything in a preview." at={said("l07", 1)} clock={c} size={54} align="center" />
        <Headline text="Production stays untouched." at={said("l07", 2)} clock={c} size={54} align="center" color={C.sea} style={{ marginTop: 10 }} />
      </div>
      <div style={{ position: "absolute", left: 150, top: 268, width: 450, height: 300, ...panel, padding: "22px 26px", opacity: demo,
        transform: `translateY(${(1 - demo) * 30}px)`, border: `1.5px solid ${mix(broken * (1 - reset), C.rope, C.flare)}`,
        boxShadow: `0 36px 80px -34px rgba(0,0,0,.9), 0 0 40px ${rgba(C.flare, 0.28 * broken * (1 - reset))}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>preview pr-42</span>
          <span style={{ marginLeft: "auto", position: "relative", width: 150, height: 32 }}>
            <Pill color={C.sky} style={{ position: "absolute", right: 0, opacity: 1 - broken }}>running</Pill>
            <Pill color={C.flare} style={{ position: "absolute", right: 0, opacity: broken * (1 - reset) }}>broken</Pill>
            <Pill color={C.sea} style={{ position: "absolute", right: 0, opacity: reset }}>fresh again</Pill>
          </span>
        </div>
        <div style={{ marginTop: 20, padding: "12px 16px", borderRadius: 10, background: "#050c18", border: `1px solid ${C.ropeSoft}`, ...mono(21, C.flare), height: 54 }}>
          <span style={{ color: C.fog }}>&gt; </span>{"DROP TABLE orders;".slice(0, typed)}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 22 }}>
          <Db size={50} color={mix(broken * (1 - reset), C.sky, C.flare)} fill={1 - broken + reset} />
          <div style={{ position: "relative", height: 52, flex: 1 }}>
            <div style={{ position: "absolute", fontSize: 21, opacity: 1 - broken + reset }}>orders <span style={{ ...mono(18, C.mist) }}>12,480 rows</span></div>
            <div style={{ position: "absolute", fontSize: 21, color: C.flare, opacity: broken * (1 - reset) }}>orders: gone</div>
            <div style={{ position: "absolute", top: 28, fontSize: 16, color: C.mist }}>pr-42's own database</div>
          </div>
          <span style={{ padding: "8px 14px", borderRadius: 9, fontSize: 16, fontWeight: 600, border: `1px solid ${mix(c.e(45.5, 0.4), C.rope, C.beacon)}`,
            color: mix(c.e(45.5, 0.4), C.mist, C.beacon), background: rgba(C.beacon, 0.12 * c.span(45.5, 46.2, 0.3, 0.4)), opacity: c.e(44.9, 0.5) }}>Reset</span>
        </div>
      </div>
      <div style={{ position: "absolute", left: 639, top: 278, height: 280, borderLeft: `1.5px dashed ${rgba(C.mist, 0.35)}`, opacity: demo }} />
      <div style={{ position: "absolute", left: 680, top: 268, width: 450, height: 300, ...panel, padding: "22px 26px", opacity: demo,
        transform: `translateY(${(1 - demo) * 30}px)`, border: `1.5px solid ${mix(safe, C.rope, C.sea)}`,
        boxShadow: `0 36px 80px -34px rgba(0,0,0,.9), 0 0 40px ${rgba(C.sea, 0.25 * safe)}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Sonar size={11} /><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>production</span>
          <span style={{ marginLeft: "auto" }}><Pill color={C.sea} style={{ opacity: safe }}>untouched</Pill></span>
        </div>
        <div style={{ ...mono(19, C.sea), marginTop: 26 }}>hello-infra.apps.yramz.site</div>
        <div style={{ display: "flex", alignItems: "center", gap: 16, marginTop: 30 }}>
          <Db size={50} color={C.sea} fill={1} />
          <div>
            <div style={{ fontSize: 21 }}>orders <span style={mono(18, C.mist)}>12,480 rows</span></div>
            <div style={{ fontSize: 16, color: C.mist, marginTop: 6 }}>a separate database</div>
          </div>
          <span style={{ marginLeft: "auto" }}><Check p={safe} size={36} /></span>
        </div>
      </div>
      <Tag text="real dashboard · sample data" clock={c} at={38.8} out={swap - 0.2} />
      <Tag text="illustration" clock={c} at={swap + 0.3} />
    </Stage>
  );
}
