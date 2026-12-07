import React from "react";
import { Composition } from "remotion";
import { DURATION, Video, defaultProps, schema } from "./Video";
import { FILM_FRAMES, Film, SCENES, ScenePreview } from "./film/Film";
import { FPS, OVERLAP, scene } from "./film/kit";

// Laid out at 1280×720 and rendered at --scale 1.5 (1920×1080), so text stays sharp on large screens.
export const Root: React.FC = () => (
  <>
    <Composition id="shiplet" component={Video} schema={schema} defaultProps={defaultProps}
      durationInFrames={DURATION} fps={30} width={1280} height={720} />
    <Composition id="film" component={Film} defaultProps={{ sound: true }} durationInFrames={FILM_FRAMES} fps={FPS} width={1280} height={720} />
    {SCENES.map(([name]) => {
      const s = scene(name);
      return <Composition key={name} id={`film-${name}`} component={ScenePreview} defaultProps={{ name }}
        durationInFrames={Math.round((s.end - s.start + OVERLAP) * FPS)} fps={FPS} width={1280} height={720} />;
    })}
  </>
);
