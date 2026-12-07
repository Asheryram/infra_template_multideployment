import React from "react";
import { Composition } from "remotion";
import { DURATION, Video, defaultProps, schema } from "./Video";

// Laid out at 1280×720 and rendered at --scale 1.5 (1920×1080), so text stays sharp on large screens.
export const Root: React.FC = () => (
  <Composition id="shiplet" component={Video} schema={schema} defaultProps={defaultProps}
    durationInFrames={DURATION} fps={30} width={1280} height={720} />
);
