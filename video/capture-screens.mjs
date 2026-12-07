// The real dashboard screens in the film: captured at 3x from a running control plane, so the film's camera can move in
// close and stay sharp (shots/*.png, copied to public/ by `npm run fonts`), plus where each element the film points at
// sits on its page (CSS pixels from the page's top left) in src/film/shots.json.
//
//   SHIPLET_URL=http://localhost:3000 SHIPLET_SESSION=<authjs.session-token of an owner> SHIPLET_PROJECT=<project id> \
//   CHROME=/usr/bin/google-chrome node capture-screens.mjs
//
// The film expects the sample data it was made with: organization "acme" (Acme Studio) with members, a project
// hello-infra on server vps-1 with prod, pr-2 and pr-5 running, preview data copied from prod with clean-up and check SQL,
// two share links ("Design review", "Ama at a client"), two agent tokens ("coding agent", "e2e bot"), and server metrics.
// Use a local database with made-up data only: everything captured here is published in the film.
import puppeteer from "puppeteer-core";
import fs from "node:fs";

const BASE = process.env.SHIPLET_URL ?? "http://localhost:3000";
const SESSION = process.env.SHIPLET_SESSION, PROJECT = process.env.SHIPLET_PROJECT, ORG = process.env.SHIPLET_ORG ?? "acme";
if (!SESSION || !PROJECT) { console.error("set SHIPLET_SESSION and SHIPLET_PROJECT (see the top of this file)"); process.exit(2); }
const P = `/o/${ORG}/projects/${PROJECT}`;

// [file, path, setup, targets]. A target is [selector, words it contains, words it must not contain, inside target]:
// the smallest such element is taken.
const shots = [
  ["env", P, null, { running: ["section", "Running now"], prod: ["li", "production"], pr2: ["li", "pr-2"], pr5: ["li", "pr-5"],
    urlProd: ["a.open-link", "hello-infra.apps"], urlPr2: ["a.open-link", "pr-2.apps"], urlPr5: ["a.open-link", "pr-5.apps"] }],
  ["dbs", P + "?tab=databases", "open", { previewData: ["section.card2:first-of-type", ""], source: ["p", ["a copy of prod"]],
    chosen: ["label.choice.on", ""], envSelect: ["select", ""], cleanup: ["textarea[name=scrub]", ""], check: ["textarea[name=check]", ""] }],
  ["dbs-envs", P + "?tab=databases", null, { source: ["p", ["a copy of prod"]], perEnv: ["section", ["Per environment"]],
    dbProd: ["div", ["prod", "Check"], "pr-2"], dbPr2: ["div", ["pr-2", "Reset"], "pr-5"], dbPr5: ["div", ["pr-5", "Reset"], "pr-2"] }],
  ["access", P + "?tab=access", null, { members: ["section", "Members"], everyone: ["label", ["Everyone in"]], guests: ["section", "Guests"],
    ama: ["li", "Ama at a client"], design: ["li", "Design review"], tokens: ["section", "Agents: access tokens"],
    coding: ["li", "coding agent"], e2e: ["li", "e2e bot"] }],
  ["servers", "/admin/servers", null, { vps1: ["section", ["vps-1"]], meters: ["div", ["CPU", "Memory", "Disk"], "Largest", "vps1"],
    largest: ["div", ["Largest databases"], "Most memory", "vps1"], mostMemory: ["div", ["Most memory"], "Largest databases", "vps1"] }],
];

const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const boxes = {};
fs.mkdirSync("shots", { recursive: true });
for (const [name, path, setup, targets] of shots) {
  const p = await b.newPage();
  await p.setViewport({ width: 1280, height: 800, deviceScaleFactor: 3 });
  await p.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);   // nothing caught mid-animation
  await p.setCookie({ name: "authjs.session-token", value: SESSION, url: BASE });
  await p.goto(BASE + path, { waitUntil: "networkidle0", timeout: 120000 });
  await p.evaluate(async (setup) => {
    document.querySelectorAll("nextjs-portal").forEach((e) => e.remove());               // the dev-mode badge
    if (setup === "open") document.querySelector("section details.add")?.setAttribute("open", "");
    await document.fonts.ready; window.scrollTo(0, 0);
  }, setup);
  await new Promise((r) => setTimeout(r, 700));
  boxes[name] = await p.evaluate((targets) => {
    const out = { page: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight } };
    const found = {};
    for (const [key, [sel, text, not, inside]] of Object.entries(targets)) {
      const want = Array.isArray(text) ? text : [text];
      const scope = inside ? found[inside] : document;
      const els = scope ? [...scope.querySelectorAll(sel)].filter((e) => {
        const t = e.innerText || e.value || "";
        return want.every((w) => t.includes(w)) && !(not && t.includes(not));
      }) : [];
      els.sort((a, c) => (a.innerText || "").length - (c.innerText || "").length);
      const e = els[0];
      if (!e) { out[key] = null; continue; }
      found[key] = e;
      const r = e.getBoundingClientRect();
      out[key] = { x: Math.round(r.left + scrollX), y: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height) };
    }
    return out;
  }, targets);
  const missing = Object.entries(boxes[name]).filter(([, v]) => v === null).map(([k]) => k);
  if (missing.length) { console.error(`${name}: not found on the page: ${missing.join(", ")}`); process.exitCode = 1; }
  await p.screenshot({ path: `shots/${name}.png`, fullPage: true });
  console.log(name, JSON.stringify(boxes[name]));
  await p.close();
}
// the server scene points at the apps and the data on vps-1 together
const { largest: l, mostMemory: m } = boxes.servers;
if (l && m) boxes.servers.appsData = { x: Math.min(l.x, m.x), y: Math.min(l.y, m.y), w: Math.max(l.x + l.w, m.x + m.w) - Math.min(l.x, m.x),
  h: Math.max(l.y + l.h, m.y + m.h) - Math.min(l.y, m.y) };
fs.writeFileSync("src/film/shots.json", JSON.stringify(boxes, null, 1) + "\n");
await b.close();
