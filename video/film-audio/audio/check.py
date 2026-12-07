"""Intelligibility check: how far the voice sits above the ducked music during each voice line (aim: 10 dB or more)."""
import json, subprocess, numpy as np, soundfile as sf
T = json.load(open("timeline.json"))
ins, delays = ["-i", "audio/music.wav"], []
for k, l in enumerate(T["lines"]):
    ins += ["-i", f"audio/vo/{l['id']}.wav"]; ms = int(l["start"] * 1000); delays.append(f"[{k+1}:a]adelay={ms}|{ms}[v{k}]")
n = len(T["lines"])
fc = (";".join(delays) + ";" + "".join(f"[v{k}]" for k in range(n)) + f"amix=inputs={n}:normalize=0,apad=whole_dur={T['duration']},asplit=2[a][b];"
      "[0:a]volume=0.55[m];[m][a]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=450:makeup=1[duck]")
subprocess.run(["ffmpeg", "-v", "error", "-y", *ins, "-filter_complex", fc, "-map", "[duck]", "-ar", "48000", "/tmp/duck.wav", "-map", "[b]", "-ar", "48000", "/tmp/vo.wav"], check=True)
d, sr = sf.read("/tmp/duck.wav"); v, _ = sf.read("/tmp/vo.wav"); d, v = d.mean(1), v.mean(1)
res = []
for l in T["lines"]:
    a, b = int(l["start"] * sr), int(l["end"] * sr)
    res.append((l["id"], 20 * np.log10(np.sqrt(np.mean(v[a:b] ** 2)) / max(np.sqrt(np.mean(d[a:b] ** 2)), 1e-9))))
print("  ".join(f"{i} {x:.1f}" for i, x in res)); print("worst", round(min(x for _, x in res), 1), "dB")
