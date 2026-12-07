# Shiplet product film

89 seconds, 1920×1080, 30 fps, narrated. On the public page (`control-plane/app/film-player.tsx`), with captions and a
transcript. Built with Remotion from `src/film/`; sound from `film-audio/`.

## Storyboard

| Time | Scene | Shows | Narration |
|---|---|---|---|
| 0–12 | problem | An agent writes code and opens PR #42; lint, tests, build pass; the picture darkens: "Does the app actually work?", with the risks (never run on a real server, a shared test database, production keys within reach) | Your coding agent just opened a pull request. The code looks right. The checks are green. But does the app actually work? |
| 12–18.5 | reveal | The mark draws itself, a ring on the impact, the wordmark | Meet Shiplet. Every pull request becomes a running app. |
| 18.5–28.5 | pipeline | PR → GitHub Actions build → Shiplet → agent on vps-1 → preview; the "Preview ready" comment with `hello-infra-pr-42.apps.yramz.site`; the app opening in a browser | Push a change and GitHub builds it. Shiplet sends it to your server, and the preview link appears on the pull request. |
| 28.5–37.5 | server | The hosted control plane (deploy queue, roles, activity log, sealed secrets) above your server (prod, previews, Postgres, agent); the agent's outbound line; instructions coming down it; no inbound ports | Your apps and databases run on your own server. The agent there only calls out, so you open no ports. |
| 37.5–46.5 | isolated | prod, then pr-41/42/43, each with its own database; "previews never touch production"; pr-41 closes and is removed | Each pull request gets its own app and its own database, apart from production. Close it, and it's cleaned up. |
| 46.5–57.5 | data | The five preview-data sources (copy of staging chosen); staging rows → clean-up SQL and check → `user-1@example.test`; a production secret sealed in the browser, opened only on vps-1; "previews never get production secrets" | Previews start from data you choose, cleaned by your own rules. Secrets are encrypted in your browser, and only your server can read them. |
| 57.5–65.5 | access | Members and roles; who opens previews (owners, admins and a group); a share link that expires; an agent access token (`X-Preview-Token`) | Your team signs in to open previews. Share a link that expires, or give a coding agent its own token. |
| 65.5–74.5 | agents | The agent pushes; you report a problem on the preview; the agent pushes a fix; the preview updates; you approve | When something breaks, the agent reads why, pushes a fix, and the preview updates. You decide when it ships. |
| 74.5–81 | ship | The PR merges into main; production deploys (`hello-infra.apps.yramz.site`); the preview is removed | Merge, and production deploys from main. The preview cleans itself up. |
| 81–89 | close | "Code. Preview. Review. Ship." word by word; the logo on the final chord; `shiplet.yramz.site` | Code. Preview. Review. Ship. Shiplet. |

Everything shown exists in Shiplet today. Product screens use sample data and say so ("illustration · sample data").
The cart app in the pipeline and agents scenes is a stand-in for a customer's app.

## Sound

- **Voice:** the CMU Flite synthesiser (ffmpeg's `flite` filter, voice `slt`), slowed to 90 % without changing pitch, cleaned
  (high-pass, compression, a little room). Each line is one file; its length sets the timeline (`film-audio/timeline.py`).
- **Music and effects:** composed in code for this film (`film-audio/audio/score.py`, numpy/scipy; no samples). B minor →
  D major, 100 BPM: tension (drone, heartbeat) → discovery (riser, open chord) → momentum (kick, hats, bass, arpeggio) →
  confidence (warmer from 46 s) → build → one chord on "Shiplet". Effects follow the timeline's cues (clicks, whooshes,
  chimes, the impact).
- **Mix:** music ducked under the voice, two-pass loudness normalisation to −16 LUFS, −1.5 dBTP.

## Assets and licences

| Asset | Origin | Licence |
|---|---|---|
| Voice | CMU Flite via ffmpeg, generated here | Flite: BSD-style (Carnegie Mellon University) |
| Music, effects | composed in code for this film | ours |
| Fonts | Chakra Petch, IBM Plex Sans, IBM Plex Mono (`control-plane/app/fonts`) | SIL Open Font License 1.1 |
| Logo, screens, diagrams | drawn in code (`src/`) | ours |
| Remotion | npm | free for individuals and teams of up to 3, commercial use included (see README) |

No external images, footage or music.

## Making it again

```bash
cd video && npm install
npm run film:audio      # voice, timeline, score, mix, intelligibility check → public/film-soundtrack.wav, src/film/timeline.json
npm run studio          # edit; each scene is its own composition (film-problem, film-reveal, …) with its sound
npm run film:stills     # check frames across the film before rendering (out/film/t<seconds>.png)
npm run film:clip -- pipeline out/clip.mp4    # a quick 640×360 motion preview of one scene
npm run film:render     # the master, 1920×1080 (about 7 minutes on 2 cores); progress in out/render.log
npm run film:encode     # website versions, posters, captions and transcript → out/deliver/
```

Change the words in `film-audio/script.json` (`text` is the caption, `say` what the voice reads), then run everything from
`film:audio`: the timeline is rebuilt from the new line lengths. `npm run film:audio` needs an ffmpeg built with libflite.

## Checks done (7 Dec 2026)

- Every scene inspected as stills, and the reveal, a scene change and the closing words frame by frame (every 0.25 s).
- Voice above the ducked music in every line: 15–21 dB. Loudness of the master: −15.9 LUFS, true peak −1.7 dBFS.
- Voice timing in the master located by cross-correlation: all 12 lines within 0 ms of the timeline.
- Compression: the smallest text compared in the master, the web 1080p and the 720p WebM; all readable.
- The page in Chromium at 1280 and 390 wide: the right file (1080p MP4 / 720p WebM), muted autoplay with captions,
  "Watch with sound" restarts with sound, controls and no loop; reduced motion gets the still with controls.

Not done: listening by ear (the checks above are measurements), Firefox and WebKit (only Chromium is available here), a
4K master (not wanted; the site never serves one).
