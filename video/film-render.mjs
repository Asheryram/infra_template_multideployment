// node film-render.mjs stills <sec,sec,…> <out-dir>     frames of the film at those seconds (no sound)
// node film-render.mjs clip <scene> <out.mp4>            a quick 640×360 motion preview of one scene, with its sound
// node film-render.mjs master <out.mp4>                  the full film, 1920×1080, AAC sound; progress → out/render.log
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [mode, a, b] = process.argv.slice(2);
const browserExecutable = process.env.CHROME ?? null;
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts"), publicDir: path.resolve("public") });
const t0 = Date.now();
const log = (line) => { appendFileSync("out/render.log", line + "\n"); };

if (mode === "stills") {
  const comp = await selectComposition({ serveUrl, id: "film", browserExecutable, inputProps: { sound: false } });
  for (const s of a.split(",")) {
    await renderStill({ serveUrl, composition: comp, frame: Math.round(Number(s) * 30), output: `${b}/t${s}.png`, browserExecutable, inputProps: { sound: false } });
  }
} else {
  const id = mode === "clip" ? `film-${a}` : "film";
  const out = mode === "clip" ? b : a;
  const comp = await selectComposition({ serveUrl, id, browserExecutable, inputProps: mode === "clip" ? { name: a } : { sound: true } });
  writeFileSync("out/render.log", `${new Date().toISOString()} ${id}: ${comp.durationInFrames} frames → ${out}\n`);
  let last = -1;
  await renderMedia({
    serveUrl, composition: comp, codec: "h264", audioCodec: "aac", audioBitrate: "192k", outputLocation: out, browserExecutable,
    inputProps: mode === "clip" ? { name: a } : { sound: true }, scale: mode === "clip" ? 0.5 : 1.5, concurrency: 2,
    crf: mode === "clip" ? 30 : 16, x264Preset: mode === "clip" ? "veryfast" : "medium", pixelFormat: "yuv420p",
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
