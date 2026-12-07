// node render.mjs still <frame> <out.png> [props.json] | node render.mjs video <out.mp4> [props.json]
// Input props override the defaults (https://www.remotion.dev/docs/passing-props): the same object goes to
// selectComposition() and to the render.
import { bundle } from "@remotion/bundler";
import { renderMedia, renderStill, selectComposition } from "@remotion/renderer";
import { readFileSync } from "node:fs";
import path from "node:path";

const [mode, a, b, propsFile] = process.argv.slice(2);
const inputProps = propsFile ? JSON.parse(readFileSync(propsFile, "utf8")) : {};
const browserExecutable = process.env.CHROME ?? null;
const serveUrl = await bundle({ entryPoint: path.resolve("src/index.ts"), publicDir: path.resolve("public") });
const composition = await selectComposition({ serveUrl, id: "shiplet", inputProps, browserExecutable });
if (mode === "still") {
  for (const f of a.split(",")) {
    await renderStill({ serveUrl, composition, frame: Number(f), output: b.replace("%f", f), inputProps, browserExecutable, scale: 1 });
  }
} else {
  await renderMedia({ serveUrl, composition, codec: "h264", crf: 24, x264Preset: "veryfast", pixelFormat: "yuv420p",
    outputLocation: a, inputProps, browserExecutable, scale: 1.5, concurrency: 2,
    onProgress: ({ progress }) => { if (Math.round(progress * 100) % 20 === 0) process.stdout.write(`${Math.round(progress * 100)}% `); } });
}
console.log("\ndone");
