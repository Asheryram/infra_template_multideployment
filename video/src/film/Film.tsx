// The product film: ten scenes on one timeline (timeline.json), the soundtrack under them, and a preview composition per
// scene so a sequence can be checked without rendering the whole film.
import React from "react";
import { AbsoluteFill, Sequence, staticFile, Audio } from "remotion";
import { useFonts } from "../theme";
import { C } from "../theme";
import { FPS, OVERLAP, scene, timeline, useSceneFade } from "./kit";
import { Isolated, Pipeline, Problem, Reveal, Server } from "./scenes-a";
import { Access, Agents, Close, Data, Ship } from "./scenes-b";

export const SCENES: [string, React.FC][] = [["problem", Problem], ["reveal", Reveal], ["pipeline", Pipeline], ["server", Server],
  ["isolated", Isolated], ["data", Data], ["access", Access], ["agents", Agents], ["ship", Ship], ["close", Close]];
export const FILM_FRAMES = Math.round(timeline.duration * FPS);

function Shell({ name, Scene }: { name: string; Scene: React.FC }) {
  const o = useSceneFade(name);
  return <AbsoluteFill style={{ opacity: o }}><Scene /></AbsoluteFill>;
}

export const Film: React.FC<{ sound?: boolean }> = ({ sound = true }) => {
  useFonts();
  return (
    <AbsoluteFill style={{ background: C.abyss }}>
      {SCENES.map(([name, S]) => {
        const s = scene(name);
        const from = Math.round(s.start * FPS), dur = Math.round((s.end - s.start + (name === "close" ? 0 : OVERLAP)) * FPS);
        return <Sequence key={name} from={from} durationInFrames={dur} name={name}><Shell name={name} Scene={S} /></Sequence>;
      })}
      {sound && <Audio src={staticFile("film-soundtrack.wav")} />}
    </AbsoluteFill>
  );
};

/** One scene with its own sound, for previews: the film shifted so the scene starts at frame 0. */
export const ScenePreview: React.FC<{ name: string }> = ({ name }) => {
  const from = Math.round(scene(name).start * FPS);
  return <Sequence from={-from}><Film /></Sequence>;
};
