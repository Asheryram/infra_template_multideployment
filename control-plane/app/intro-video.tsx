"use client";
import { useEffect, useRef, useState } from "react";

/** The 30-second film on the public page: muted and looping, playing only while on screen. People who ask for reduced
 *  motion get the still and a play button instead. The words are also in the page, for screen readers. */
export function IntroVideo() {
  const ref = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(false);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setStill(true); return; }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => setStill(true)); else v.pause(); }, { threshold: 0.35 });
    io.observe(v);
    return () => io.disconnect();
  }, []);
  return (
    <video ref={ref} className="l-film-video" src="/shiplet-intro.mp4" poster="/shiplet-intro.jpg" muted loop playsInline
      preload="metadata" controls={still} aria-describedby="l-film-words" width={1920} height={1080} />
  );
}
