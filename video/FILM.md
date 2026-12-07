# Shiplet product film

91 seconds, 1920×1080, 30 fps, narrated by a natural neural voice (Kokoro). On the public page (`control-plane/app/film-player.tsx`), with captions and a
transcript. Built with Remotion from `src/film/`; sound from `film-audio/`; the dashboard screens from `shots/`.

The film makes one promise: you see a change running before it ships, so shipping, and database migrations above all,
stops being a leap of faith. Every claim in it is something Shiplet does today. It stays clear of claims that would
mislead: production builds from main after the merge, so the film never says production gets "exactly what you tested".

## Storyboard

| Time | Scene | Shows | Narration |
|---|---|---|---|
| 0–13.1 | problem | coding-agent opens PR #42 "Add loyalty points" with a migration; lint, unit tests ("on an empty test database"), build pass; the scene steps back: "Green checks aren't proof." | Your coding agent just opened a pull request. The code looks right. The checks are green. But does the app actually work? And will that database migration survive production? |
| 13.1–19.6 | reveal | The mark draws itself on the impact, the wordmark; "Every pull request becomes a running app." / "Know it works before it ships." | Meet Shiplet. Every pull request becomes a running app, so you know it works before it ships. |
| 19.6–28.4 | pipeline | git push → GitHub Actions → Shiplet → your server; the "Preview ready" comment with `hello-infra-pr-42.apps.yramz.site`; the app open in a browser | Push a change, and GitHub builds it. Shiplet runs it on your server, and the link lands right on the pull request. |
| 28.4–38.6 | server | The real Servers page (vps-1: largest databases, most memory); a sealed secret travelling to vps-1 and opening only there; the agent's outbound line; "no inbound ports" | Your apps and data run on your own server. Only your server can read your secrets, and the agent only calls out, so there are no ports to open. |
| 38.6–47.0 | isolated | The real Environments page (pr-2, pr-5 with their own links), then each one's own database; then `DROP TABLE orders;` breaks pr-42 while production stays untouched, and Reset brings the preview back | Every pull request gets its own app and its own database. Break anything in a preview. Production stays untouched. |
| 47.0–58.6 | data | The real preview-data settings: a copy of prod, the clean-up SQL, the check SQL; then pr-42's deploy: preview data, `npm run migrate` on 12,480 customers, rollout; production only after the merge | Previews start from data shaped like production, cleaned by your own rules. So every migration is tested on real-looking data, before it reaches production. |
| 58.6–66.4 | access | The real Access page: members sign in with GitHub, a share link for someone outside, a coding agent's own token | Your team signs in to open previews. Share a link that expires, or give a coding agent its own token. |
| 66.4–74.2 | agents | Migration 043 fails in the preview (`column "tier" contains null values`); the agent reads the reason on the PR, pushes a fix, the preview updates; you approve. "Caught in a preview, not in production." | When something breaks, the agent reads why, pushes a fix, and the preview updates. You decide when it ships. |
| 74.2–80.2 | ship | PR #42 merges into main; production deploys and is health-checked; the preview's app, database and variables are removed | Merge with confidence. You've already seen it run. And the preview cleans itself up. |
| 80.2–91 | close | "Take the fear out of shipping."; "Code. Preview. Review. Ship." word by word; the logo on the final chord; `shiplet.yramz.site`, "Early access, by invitation." | Take the fear out of shipping. Code. Preview. Review. Ship. Shiplet. |

Screens marked "real dashboard · sample data" are captures of the control plane with made-up data (`shots/`, taken by
`capture-screens.mjs`). Drawn scenes are marked "illustration". The storefront in the pipeline scene stands in for a
customer's app.

## How it moves

The first cut looked flaky, and frame-by-frame measurement shows why: its cards sat in a CSS 3D scene (perspective,
preserve-3d, a camera tilted up to 30° and always moving), and headless Chrome drew that scene wrong in 253 of its
2,670 frames. A card would be cut and shifted in one frame and right in the next, so cards flickered. On top of that,
cards jumped toward the camera in a single frame when they lit up, and slow 3D drift skewed small text and made it
shimmer (a browser places text on whole pixels, so text that drifts slowly steps). The rules now (`src/film/kit.tsx`):

- Nothing is 3D. Every change is eased over several frames, nothing is blurred, and text never drifts: it moves only in
  short entrances and camera moves, and holds still in between.
- Product screens are real captures at 3x, shown in a browser window. The camera glides between points of the page and
  stops; a highlight dims the rest of the page and labels the element the voice is talking about.
- No `will-change`: in a test, a label on a layer of its own vanished every few frames.
- `motion-check.py` (`npm run film:check`) measures how much each frame differs from its neighbours. It lists jumps
  (what it still lists are words settling by one pixel at the end of their entrance) and broken frames: frames that
  differ from both neighbours while those two agree. Even flat, headless Chrome now and then delivers one (frame 125 of
  the first full render: a tiled, shifted picture). `npm run film:fix -- 125` draws listed frames again and puts them
  into the master.

## Sound

- **Voice:** Kokoro (82M-parameter open-source neural TTS, Apache-2.0) through kokoro-onnx, voice `af_heart`, run on this
  machine (`film-audio/audio/voice.py`; model from `film-audio/fetch-voice.sh`, checksum-verified). Leading silence trimmed,
  light high-pass and compression, -18 LUFS per line. "Code. Preview. Review. Ship. Shiplet." is spoken word by word, each
  word placed as it appears on screen, "Shiplet" on the final chord. Every other line starts so its phrases land on their
  moments in the picture (`film-audio/timeline.py`; the picture reads the phrase times from the timeline).
- **Music and effects:** composed in code for this film (`film-audio/audio/score.py`, numpy/scipy; no samples). B minor →
  D major, 100 BPM: tension (drone, heartbeat) → discovery (riser, open chord on the logo) → momentum (kick, hats, bass,
  arpeggio) → confidence (warmer from the data scene) → build (from the ship scene) → one chord on "Shiplet", then a quiet
  pad under the end card. The sections are placed from the timeline, so they follow when scenes move. Effects follow the
  timeline's cues (clicks, whooshes, chimes, the error, the impact).
- **Mix:** music ducked under the voice, two-pass loudness normalisation to −16 LUFS, −1.5 dBTP.

## Assets and licences

| Asset | Origin | Licence |
|---|---|---|
| Voice | Kokoro-82M (hexgrad) via kokoro-onnx (thewh1teagle), voice af_heart, generated here | Kokoro: Apache-2.0; kokoro-onnx: MIT; phonemes by espeak-ng (GPL-3.0) at generation time only, nothing of it is in the film |
| Music, effects | composed in code for this film | ours |
| Fonts | Chakra Petch, IBM Plex Sans, IBM Plex Mono (`control-plane/app/fonts`) | SIL Open Font License 1.1 |
| Dashboard screens | captures of Shiplet's own control plane with made-up data (`shots/`) | ours |
| Logo, diagrams | drawn in code (`src/`) | ours |
| Remotion | npm | free for individuals and teams of up to 3, commercial use included (see README) |

No external images, footage or music.

## Making it again

```bash
cd video && npm install
npm run film:screens    # only when the dashboard changed: see the top of capture-screens.mjs (local control plane, sample data)
npm run film:audio      # voice (downloads the model once), timeline, score, mix, intelligibility check → public/film-soundtrack.wav, src/film/timeline.json
npm run film:swap-sound # only the sound changed: put it into the finished videos without rendering the picture again
npm run studio          # edit; each scene is its own composition (film-problem, film-reveal, …) with its sound
npm run film:stills     # check frames across the film before rendering (out/film/t<seconds>.png)
npm run film:clip -- pipeline out/clip.mp4    # a quick 640×360 motion preview of one scene
npm run film:render     # the master, 1920×1080 (about 5 minutes on 2 cores); progress in out/render.log
npm run film:check      # jumps and broken frames in the master; then, if any frames are listed:
npm run film:fix -- 125 # draw those frames again (spans too: 300-320) and put them into the master
npm run film:encode     # website versions, posters, captions and transcript → out/deliver/
```

Copy the files to the site as `encode.sh` prints, then raise `V` in `control-plane/app/film-player.tsx` so browsers fetch
the new cut. Change the words in `film-audio/script.json` (`text` is the caption, `say` what the voice reads), then run
`film:audio`: the timeline is rebuilt from the new line lengths. If a line's phrases move, adjust its start in
`film-audio/timeline.py`. Needs `pip install kokoro-onnx soundfile` and ffmpeg.

## Checks done (7 Dec 2026)

- Stills of every scene at full size; fixed where a screen cut text at its edge, a node title wrapped, or a log line
  wrapped.
- The master, frame by frame: no broken frames after redrawing frame 125. No jumps either: the four frames still listed
  are words settling by one pixel at the end of their entrance (looked at, full size). The first cut, checked the same
  way: 253 broken frames and 199 jumps.
- Sound in the master against the soundtrack: 0 ms apart. Voice above the ducked music in every line: 12.6–21.4 dB.
  Loudness −16.0 LUFS, true peak −1.5 dBFS. No line runs past its scene; each key phrase lands with its picture.
- Captions break between phrases, each cue starting with its phrase in the voice.

Not done: listening by ear (the checks above are measurements), Firefox and WebKit (only Chromium is available here), a
4K master (not wanted; the site never serves one).
