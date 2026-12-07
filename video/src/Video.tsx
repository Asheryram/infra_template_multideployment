import React from "react";
import { AbsoluteFill, useCurrentFrame } from "remotion";
import { TransitionSeries, linearTiming } from "@remotion/transitions";
import { fade } from "@remotion/transitions/fade";
import { z } from "zod";
import { C, Caption, Chart, F, Mark, Panel, Sonar, clamp, lerp, rise, useFonts, useIn } from "./theme";

// Everything a viewer reads is a prop (defaults below, overridable with --props), so the wording and the address can
// change without touching the scenes.
export const schema = z.object({
  url: z.string(),
  tagline: z.string(),
  scenes: z.object({
    loop: z.tuple([z.string(), z.string()]),
    isolated: z.tuple([z.string(), z.string()]),
    yours: z.tuple([z.string(), z.string()]),
    nosecrets: z.tuple([z.string(), z.string()]),
    data: z.tuple([z.string(), z.string()]),
    agents: z.tuple([z.string(), z.string()]),
  }),
});
export type Props = z.infer<typeof schema>;

export const defaultProps: Props = {
  url: "shiplet.yramz.site",
  tagline: "Open a pull request. Get a running app.",
  scenes: {
    loop: ["pull request #42", "An agent opens a pull request. You get a running app."],
    isolated: ["one per pull request", "Every pull request gets its own app, and its own database."],
    yours: ["your server", "It runs on your server, not ours."],
    nosecrets: ["github identity", "No secrets to copy. GitHub vouches for your repo."],
    data: ["preview data", "Data shaped like production. Never real people."],
    agents: ["built for agents", "When it breaks, the agent reads why, and fixes it."],
  },
};

export const SCENE = 150, LAST = 165, END = 120, FADE = 15;
export const DURATION = SCENE * 5 + LAST + END - 6 * FADE;

const mono = (size = 20, color = C.mist): React.CSSProperties => ({ fontFamily: F.mono, fontSize: size, color });
const Chip = ({ children, color = C.sky }: { children: React.ReactNode; color?: string }) => (
  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, padding: "6px 12px", borderRadius: 999, fontSize: 18,
    fontWeight: 600, color, background: `${color}1f`, border: `1px solid ${color}55`, whiteSpace: "nowrap" }}>{children}</span>
);

// ── 1. the loop: a pull request becomes a link ─────────────────────────────────────────────────────────────────────
function Loop({ t }: { t: Props["scenes"]["loop"] }) {
  const frame = useCurrentFrame();
  const pr = useIn(18), card = useIn(34), ready = frame >= 84, r = useIn(84), rows = [useIn(96), useIn(104), useIn(112)];
  const dots = ".".repeat(1 + (Math.floor(frame / 8) % 3));
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <div style={{ position: "absolute", left: 96, top: 330, display: "flex", gap: 40, alignItems: "center" }}>
      <Panel style={{ ...rise(pr), width: 430, padding: "26px 28px" }}>
        <div style={mono(18)}>pull request #42</div>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 32, margin: "8px 0 14px" }}>Add saved carts</div>
        <div style={{ fontSize: 19, color: C.mist }}>by coding-agent · 3 files changed</div>
      </Panel>
      <div style={{ opacity: card, width: 60, height: 2, background: `linear-gradient(90deg, ${C.rope}, ${C.beacon})` }} />
      <Panel style={{ ...rise(card), width: 560, padding: "26px 28px", borderColor: ready ? `${C.sea}66` : C.rope }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Mark size={30} /><span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 22 }}>Shiplet</span>
          <span style={{ marginLeft: "auto" }}>{ready ? <Chip color={C.sea}><Sonar size={9} /> live</Chip> : <Chip color={C.beacon}>deploying{dots}</Chip>}</span>
        </div>
        <div style={{ height: 150, marginTop: 18 }}>
          {!ready ? <div style={{ ...mono(19), lineHeight: 1.9 }}>
              <div style={{ opacity: lerp(frame, 40, 50) }}>building image sha-4f2a91c</div>
              <div style={{ opacity: lerp(frame, 54, 64) }}>creating database from preview data</div>
              <div style={{ opacity: lerp(frame, 68, 78) }}>waiting for health check</div></div>
            : <div style={{ ...rise(r, 8) }}>
              <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 30, color: C.sea, marginBottom: 12 }}>Preview ready</div>
              {[["app", "shop-pr-42.apps.example.com"], ["database", "its own, from cleaned data"], ["check", "end-to-end tests passed"]].map(([k, v], i) => (
                <div key={k} style={{ ...rise(rows[i], 6), display: "flex", gap: 18, padding: "5px 0", borderTop: `1px solid ${C.ropeSoft}`, fontSize: 19 }}>
                  <span style={{ width: 100, color: C.mist }}>{k}</span><span style={i === 0 ? mono(19, C.sea) : { color: C.foam }}>{v}</span></div>))}
            </div>}
        </div>
      </Panel>
    </div>
  </Chart>);
}

// ── 2. isolation: one app and one database per pull request ───────────────────────────────────────────────────────
function Isolated({ t }: { t: Props["scenes"]["isolated"] }) {
  const rows = [["prod", "shop.apps.example.com", "production"], ["pr-41", "shop-pr-41.apps.example.com", "preview"],
    ["pr-42", "shop-pr-42.apps.example.com", "preview"], ["pr-43", "shop-pr-43.apps.example.com", "preview"]];
  const ps = [useIn(20), useIn(32), useIn(44), useIn(56)];
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <Panel style={{ position: "absolute", left: 96, top: 330, width: 1088, padding: "10px 30px" }}>
      {rows.map(([env, url, kind], i) => (
        <div key={env} style={{ ...rise(ps[i], 10), display: "grid", gridTemplateColumns: "26px 120px 1fr 260px", alignItems: "center", gap: 18,
          padding: "20px 0", borderTop: i ? `1px solid ${C.ropeSoft}` : "none" }}>
          <Sonar size={11} color={kind === "production" ? C.sea : C.sky} period={54 + i * 6} />
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>{env}</span>
          <span style={mono(21, kind === "production" ? C.sea : C.foam)}>{url}</span>
          <span style={{ justifySelf: "end" }}><Chip color={kind === "production" ? C.sea : C.sky}>own database</Chip></span>
        </div>))}
    </Panel>
  </Chart>);
}

// ── 3. your server: the agent only calls out ───────────────────────────────────────────────────────────────────────
function Yours({ t }: { t: Props["scenes"]["yours"] }) {
  const frame = useCurrentFrame(), vps = useIn(16), cp = useIn(30), arrow = lerp(frame, 44, 70), outLabel = useIn(60), blocked = useIn(84);
  const stack = ["prod", "previews", "Postgres", "Shiplet agent"];
  const dash = -((frame * 2) % 24);
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <div style={{ position: "absolute", left: 96, top: 320, width: 1088, height: 360 }}>
      <Panel style={{ ...rise(vps), position: "absolute", left: 0, top: 0, width: 440, padding: "22px 26px" }}>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26, marginBottom: 14 }}>Your VPS</div>
        {stack.map((s, i) => (
          <div key={s} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 14px", marginTop: 8, borderRadius: 10,
            background: i === 3 ? `${C.beacon}14` : "rgba(9,20,37,.7)", border: `1px solid ${i === 3 ? `${C.beacon}66` : C.ropeSoft}`, fontSize: 20 }}>
            {i < 3 ? <Sonar size={9} period={60 + i * 7} /> : <span style={{ width: 9, height: 9, borderRadius: 2, background: C.beacon }} />}{s}</div>))}
        <div style={{ ...mono(16), marginTop: 14 }}>your code · your data · your bill</div>
      </Panel>
      <svg style={{ position: "absolute", left: 440, top: 0 }} width={210} height={360}>
        <line x1={10} y1={292} x2={10 + 180 * arrow} y2={292 - 170 * arrow} stroke={C.beacon} strokeWidth={3} strokeDasharray="10 8" strokeDashoffset={dash} />
        {arrow > 0.98 && <path d="M190 122 l-16 2 l8 13 z" fill={C.beacon} />}
        <g opacity={blocked}>
          <line x1={196} y1={250} x2={20} y2={250} stroke={C.flare} strokeWidth={3} strokeDasharray="6 8" />
          <path d="M98 236 l18 28 M116 236 l-18 28" stroke={C.flare} strokeWidth={4} strokeLinecap="round" />
        </g>
      </svg>
      <div style={{ position: "absolute", right: 0, top: 230, width: 420, display: "grid", gap: 12, paddingLeft: 26, whiteSpace: "nowrap" }}>
        <div style={{ ...rise(outLabel, 6), display: "flex", alignItems: "center", gap: 12, ...mono(19, C.beacon) }}>
          <span style={{ width: 34, borderTop: `3px dashed ${C.beacon}` }} />the agent calls out</div>
        <div style={{ ...rise(blocked, 6), display: "flex", alignItems: "center", gap: 12, ...mono(19, C.flare) }}>
          <span style={{ width: 34, borderTop: `3px dashed ${C.flare}` }} />no open ports, nothing calls in</div>
      </div>
      <Panel style={{ ...rise(cp), position: "absolute", right: 0, top: 40, width: 420, padding: "22px 26px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><Mark size={34} />
          <span style={{ fontFamily: F.display, fontWeight: 600, fontSize: 26 }}>Shiplet</span></div>
        <div style={{ fontSize: 19, color: C.mist, marginTop: 14, lineHeight: 1.6 }}>queues deploys, keeps who can do what, and logs every action</div>
      </Panel>
    </div>
  </Chart>);
}

// ── 4. no secrets: GitHub vouches for the repository ──────────────────────────────────────────────────────────────
function NoSecrets({ t }: { t: Props["scenes"]["nosecrets"] }) {
  const a = useIn(16), b = useIn(40), c = useIn(64), d = useIn(92);
  const box = (p: number, title: string, body: React.ReactNode, color: string = C.rope) => (
    <Panel style={{ ...rise(p), width: 320, padding: "20px 22px", borderColor: color }}>
      <div style={{ ...mono(16) }}>{title}</div><div style={{ marginTop: 10, fontSize: 21, lineHeight: 1.45 }}>{body}</div></Panel>);
  const link = (p: number) => <div style={{ opacity: p, width: 44, height: 2, background: C.beacon }} />;
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <div style={{ position: "absolute", left: 96, top: 340, display: "flex", alignItems: "center", gap: 12 }}>
      {box(a, "github actions", <><span style={mono(20, C.foam)}>acme/shop</span><br />push to <span style={mono(20, C.foam)}>main</span></>)}
      {link(b)}
      {box(b, "signed by github, 5 minutes", <>“this run is <b>acme/shop</b> at <b>refs/heads/main</b>”</>, `${C.beacon}88`)}
      {link(c)}
      {box(c, "shiplet", <><span style={{ color: C.sea, fontWeight: 600 }}>✓ registered project</span><br />deploys production</>, `${C.sea}77`)}
    </div>
    <div style={{ ...rise(d, 8), position: "absolute", left: 96, top: 560, display: "flex", gap: 14, alignItems: "center" }}>
      {["API keys", "deploy passwords", "tokens in CI"].map((s) => (
        <span key={s} style={{ ...mono(19, C.mist), textDecoration: "line-through", textDecorationColor: C.flare, textDecorationThickness: 2,
          padding: "6px 12px", border: `1px dashed ${C.rope}`, borderRadius: 8 }}>{s}</span>))}
      <span style={{ fontSize: 21, color: C.foam, marginLeft: 6 }}>nothing to leak, nothing to rotate</span>
    </div>
  </Chart>);
}

// ── 5. data: production-shaped, cleaned before any preview sees it ────────────────────────────────────────────────
function Data({ t }: { t: Props["scenes"]["data"] }) {
  const frame = useCurrentFrame(), left = useIn(14), band = useIn(36), sweep = lerp(frame, 54, 100);
  const people = [["Ama Mensah", "ama.mensah@gmail.com"], ["Kofi Boateng", "kofi.b@outlook.com"], ["Efua Owusu", "efua@company.gh"]];
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <div style={{ position: "absolute", left: 96, top: 330, display: "flex", gap: 28, alignItems: "stretch" }}>
      <Panel style={{ ...rise(left), width: 430, padding: "18px 24px" }}>
        <div style={mono(16)}>production · users</div>
        {people.map(([n, e]) => <div key={e} style={{ padding: "10px 0", borderTop: `1px solid ${C.ropeSoft}`, fontSize: 20 }}>
          {n}<div style={mono(17)}>{e}</div></div>)}
      </Panel>
      <div style={{ ...rise(band), width: 170, display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", gap: 10,
        border: `1px dashed ${C.beacon}88`, borderRadius: 14, background: `${C.beacon}0d`, padding: 14, textAlign: "center" }}>
        <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 22, color: C.beacon }}>clean-up SQL</div>
        <div style={mono(15)}>then a check query</div>
      </div>
      <Panel style={{ width: 430, padding: "18px 24px", borderColor: sweep >= 1 ? `${C.sea}66` : C.rope, opacity: lerp(frame, 46, 56) }}>
        <div style={mono(16)}>every preview · users</div>
        {people.map((_, i) => {
          const p = lerp(frame, 54 + i * 12, 70 + i * 12);
          return (<div key={i} style={{ padding: "10px 0", borderTop: `1px solid ${C.ropeSoft}`, fontSize: 20, opacity: p }}>
            User {i + 1}<div style={mono(17, C.sea)}>user-{i + 1}@example.test</div></div>);
        })}
      </Panel>
    </div>
  </Chart>);
}

// ── 6. agents: the failure goes back to the pull request, the agent fixes it ──────────────────────────────────────
function Agents({ t }: { t: Props["scenes"]["agents"] }) {
  const frame = useCurrentFrame(), fail = useIn(16), push = useIn(70), ok = useIn(112);
  const fixed = frame >= 112;
  return (<Chart>
    <Caption kicker={t[0]} text={t[1]} />
    <div style={{ position: "absolute", left: 96, top: 320, width: 1088 }}>
      <Panel style={{ ...rise(fail), padding: "20px 26px", borderColor: fixed ? `${C.sea}66` : `${C.flare}77` }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}><Mark size={28} /><span style={mono(17)}>comment on pull request #42</span></div>
        {!fixed ? <>
          <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 28, color: C.flare, margin: "12px 0 8px" }}>Preview failed</div>
          <div style={{ ...mono(19, C.foam), background: "#050b15", border: `1px solid ${C.ropeSoft}`, borderRadius: 10, padding: "12px 16px" }}>
            migrate: relation &quot;carts&quot; does not exist<br /><span style={{ color: C.fog }}>DATABASE_URL=postgres://***@…</span></div>
        </> : <div style={{ ...rise(ok, 6) }}>
          <div style={{ fontFamily: F.display, fontWeight: 600, fontSize: 28, color: C.sea, margin: "12px 0 8px", display: "flex", alignItems: "center", gap: 12 }}>
            <Sonar size={11} />Preview ready</div>
          <div style={mono(20, C.sea)}>shop-pr-42.apps.example.com</div></div>}
      </Panel>
      <div style={{ ...rise(push, 10), display: "flex", alignItems: "center", gap: 14, marginTop: 22, fontSize: 21 }}>
        <span style={{ width: 34, height: 34, borderRadius: 9, background: `linear-gradient(135deg, ${C.beacon}, #ff8a5c)` }} />
        <span><b>coding-agent</b> <span style={{ color: C.mist }}>read the comment and pushed</span> <span style={mono(20, C.foam)}>add carts migration</span></span>
      </div>
      <div style={{ opacity: lerp(frame, 20, 34), marginTop: 18, fontSize: 18, color: C.fog }}>secrets are removed before anything reaches the pull request</div>
    </div>
  </Chart>);
}

// ── 7. end card ───────────────────────────────────────────────────────────────────────────────────────────────────
function End({ tagline, url }: { tagline: string; url: string }) {
  const a = useIn(8), b = useIn(20), c = useIn(34);
  return (<Chart>
    <AbsoluteFill style={{ alignItems: "center", justifyContent: "center", flexDirection: "column", textAlign: "center" }}>
      <div style={{ ...rise(a), display: "flex", alignItems: "center", gap: 18 }}><Mark size={78} />
        <span style={{ fontFamily: F.display, fontWeight: 700, fontSize: 76 }}>Shiplet</span></div>
      <div style={{ ...rise(b), fontFamily: F.display, fontWeight: 600, fontSize: 44, marginTop: 30, maxWidth: 980 }}>{tagline}</div>
      <div style={{ ...rise(c), display: "flex", alignItems: "center", gap: 14, marginTop: 30, ...mono(28, C.sea) }}><Sonar size={13} />{url}</div>
    </AbsoluteFill>
  </Chart>);
}

export const Video: React.FC<Props> = ({ url, tagline, scenes }) => {
  useFonts();
  const T = linearTiming({ durationInFrames: FADE });
  return (
    <AbsoluteFill style={{ background: C.abyss }}>
      <TransitionSeries>
        <TransitionSeries.Sequence durationInFrames={SCENE}><Loop t={scenes.loop} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={SCENE}><Isolated t={scenes.isolated} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={SCENE}><Yours t={scenes.yours} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={SCENE}><NoSecrets t={scenes.nosecrets} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={SCENE}><Data t={scenes.data} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={LAST}><Agents t={scenes.agents} /></TransitionSeries.Sequence>
        <TransitionSeries.Transition presentation={fade()} timing={T} />
        <TransitionSeries.Sequence durationInFrames={END}><End tagline={tagline} url={url} /></TransitionSeries.Sequence>
      </TransitionSeries>
    </AbsoluteFill>
  );
};
void clamp;
