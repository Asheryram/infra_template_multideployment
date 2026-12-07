// node film-render.mjs stills <sec,sec,…> <out-dir>     frames of the film at those seconds (no sound)
// node film-render.mjs clip <scene> <out.mp4>            a quick 640×360 motion preview of one scene, with its sound
// node film-render.mjs master <out.mp4>                  the full film, 1920×1080, AAC sound; progress → out/render.log
// node film-render.mjs proxy <out.mp4>                   the full film, 640×360, no sound: for checking motion frame by frame
// node film-render.mjs range <from-s> <to-s> <out.mp4>   part of the film at full size, no sound (motion close-ups)
// node film-render.mjs fix <master.mp4> <frames>          draw frames again (e.g. 125,300-320: the broken frames motion-check.py
//                                                          lists) and put them into the master, which is encoded once more
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { execFileSync } from "node:child_process";
import { appendFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const [mode, a, b, c] = process.argv.slice(2);
const browserExecutable = process.env.CHROME ?? null;
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts"), publicDir: path.resolve("public") });
const t0 = Date.now();
const log = (line) => { appendFileSync("out/render.log", line + "\n"); };

if (mode === "stills") {
  const comp = await selectComposition({ serveUrl, id: "film", browserExecutable, inputProps: { sound: false } });
  for (const s of a.split(",")) {
    await renderStill({ serveUrl, composition: comp, frame: Math.round(Number(s) * 30), output: `${b}/t${s}.png`, browserExecutable, inputProps: { sound: false }, scale: Number(process.env.SCALE ?? 1.5) });
  }
} else if (mode === "fix") {
  // Draw the frames again, one span at a time and one tab only, then lay each span over the master at its own time and
  // encode the master once more (sound copied). A headless browser now and then hands over a broken frame (a tiled,
  // shifted picture); drawn again, it comes out right.
  const comp = await selectComposition({ serveUrl, id: "film", browserExecutable, inputProps: { sound: true } });
  const spans = b.split(",").map((s) => s.split("-").map(Number)).map(([x, y]) => [x, y ?? x]).sort((p, q) => p[0] - q[0]);
  const args = ["-v", "error", "-y", "-i", a];
  for (const [x, y] of spans) {
    const part = `out/fix-${x}-${y}.mp4`;
    await renderMedia({ serveUrl, composition: comp, codec: "h264", outputLocation: part, browserExecutable, inputProps: { sound: false },
      scale: 1.5, concurrency: 1, muted: true, crf: 10, x264Preset: "medium", pixelFormat: "yuv420p", frameRange: [x, y] });
    args.push("-i", part);
  }
  // cut the master around the spans and join the pieces (an overlay would convert the two inputs' colour ranges
  // differently); everything stays in Remotion's own pixel format
  const pieces = [];
  let at = 0, graph = `[0:v]split=${spans.length + 1}${spans.map((_, k) => `[m${k}]`).join("")}[m${spans.length}];`;
  spans.forEach(([x, y], k) => {
    graph += `[m${k}]trim=start_frame=${at}:end_frame=${x},setpts=PTS-STARTPTS[s${k}];[${k + 1}:v]setpts=PTS-STARTPTS[f${k}];`;
    pieces.push(`[s${k}]`, `[f${k}]`);
    at = y + 1;
  });
  graph += `[m${spans.length}]trim=start_frame=${at},setpts=PTS-STARTPTS[s${spans.length}];`;
  pieces.push(`[s${spans.length}]`);
  graph += `${pieces.join("")}concat=n=${pieces.length}:v=1:a=0[v]`;
  const tmp = a.replace(/\.mp4$/, ".fixing.mp4");
  execFileSync("ffmpeg", [...args, "-filter_complex", graph, "-map", "[v]", "-map", "0:a", "-c:a", "copy", "-c:v", "libx264", "-crf", "16",
    "-preset", "medium", "-movflags", "+faststart", tmp], { stdio: "inherit" });
  renameSync(tmp, a);
  log(`fixed frames ${b} in ${a}`);
} else {
  const id = mode === "clip" ? `film-${a}` : "film";
  const small = mode === "clip" || mode === "proxy", quiet = mode === "proxy" || mode === "range";
  const out = mode === "clip" ? b : mode === "range" ? c : a;
  const comp = await selectComposition({ serveUrl, id, browserExecutable, inputProps: mode === "clip" ? { name: a } : { sound: !quiet } });
  writeFileSync("out/render.log", `${new Date().toISOString()} ${id}: ${comp.durationInFrames} frames → ${out}\n`);
  let last = -1;
  await renderMedia({
    serveUrl, composition: comp, codec: "h264", audioCodec: "aac", audioBitrate: "192k", outputLocation: out, browserExecutable,
    inputProps: mode === "clip" ? { name: a } : { sound: !quiet }, scale: small ? 0.5 : 1.5, concurrency: 2, muted: quiet,
    frameRange: mode === "range" ? [Math.round(Number(a) * 30), Math.round(Number(b) * 30)] : undefined,
    crf: small ? 23 : 16, x264Preset: small ? "veryfast" : "medium", pixelFormat: "yuv420p",
    onProgress: ({ renderedFrames, progress }) => {
      const pct = Math.floor(progress * 100);
      if (pct === last || pct % 5) return;
      last = pct;
      const el = (Date.now() - t0) / 1000, fps = renderedFrames / Math.max(el, 1);
      const eta = progress > 0 ? el / progress - el : 0;
      const line = `${pct}% frames ${renderedFrames}/${comp.durationInFrames} ${fps.toFixed(1)} fps elapsed ${el.toFixed(0)}s eta ${eta.toFixed(0)}s`;
      log(line); process.stdout.write(line + "\n");
    },
  });
  log(`done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
console.log("done", ((Date.now() - t0) / 1000).toFixed(0) + "s");
