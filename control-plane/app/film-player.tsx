"use client";
import { useEffect, useRef, useState } from "react";

type Mode = "auto" | "still";

/** The product film on the public page.
 *  - Starts muted and looping, with captions on, but only while on screen and only when the visitor hasn't asked for
 *    reduced motion or data saving (those get the poster and a play button instead).
 *  - "Watch with sound" restarts it from the beginning with the narration, once through.
 *  - Small screens and slow connections get the 720p file (WebM where supported); large screens 1080p. */
/** Bumped with every new cut of the film, so browsers and caches fetch the new files instead of the old ones. */
const V = "?v=2";

export function FilmPlayer() {
  const ref = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<Mode>("auto");
  const [small, setSmall] = useState(true);
  const [withSound, setWithSound] = useState(false);

  useEffect(() => {
    const conn = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const slow = !!conn && (conn.saveData === true || /(^|-)2g|3g/.test(conn.effectiveType ?? ""));
    setSmall(slow || window.innerWidth < 900 || window.devicePixelRatio * window.innerWidth < 1100);
    if (slow || window.matchMedia("(prefers-reduced-motion: reduce)").matches) setMode("still");
  }, []);

  useEffect(() => {
    const v = ref.current;
    if (!v || mode !== "auto" || withSound) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => setMode("still")); else v.pause(); }, { threshold: 0.4 });
    io.observe(v);
    return () => io.disconnect();
  }, [mode, small, withSound]);

  function watchWithSound() {
    const v = ref.current;
    if (!v) return;
    setWithSound(true);
    v.loop = false; v.muted = false; v.currentTime = 0;
    v.play().catch(() => { /* the visitor can press play */ });
  }

  const poster = (small ? "/film/poster-720.jpg" : "/film/poster-1080.jpg") + V;
  return (
    <div className="film">
      <video key={small ? "s" : "l"} ref={ref} className="film-video" poster={poster} playsInline muted={!withSound} loop={!withSound}
        preload={mode === "still" ? "none" : "metadata"} controls={withSound || mode === "still"} width={1920} height={1080}
        aria-label="Shiplet product film, 91 seconds, with narration; transcript below">
        {small && <source src={"/film/shiplet-film-720p.webm" + V} type='video/webm; codecs="vp9, opus"' />}
        <source src={(small ? "/film/shiplet-film-720p.mp4" : "/film/shiplet-film-1080p.mp4") + V} type="video/mp4" />
        <track kind="captions" src={"/film/shiplet-film.en.vtt" + V} srcLang="en" label="English" default />
      </video>
      {!withSound && (
        <button type="button" className="film-sound" onClick={watchWithSound}>
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M3 9v6h4l5 4V5L7 9H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" /></svg>
          Watch with sound <span className="film-len">1:31</span>
        </button>)}
    </div>
  );
}
