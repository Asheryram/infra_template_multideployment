"""Voice: one WAV per script line from Kokoro (an open-source neural voice, Apache-2.0) through kokoro-onnx.
Model files: KOKORO_DIR (default ../tts-models) holding kokoro-v1.0.onnx and voices-v1.0.bin (see fetch-voice.sh).
Each line: leading silence trimmed, a gentle clean-up (high-pass, light compression), loudness -18 LUFS, 48 kHz stereo.
Writes audio/vo/<id>.wav and audio/vo/durations.json, and the pauses inside each line (audio/vo/segments.json) so
lines with word-by-word visuals can be lined up with them."""
import json, os, subprocess
import numpy as np, soundfile as sf
from kokoro_onnx import Kokoro

s = json.load(open("script.json"))
d = os.environ.get("KOKORO_DIR", os.path.join(os.path.dirname(os.path.abspath(".")), "tts-models"))
k = Kokoro(os.path.join(d, "kokoro-v1.0.onnx"), os.path.join(d, "voices-v1.0.bin"))
os.makedirs("audio/vo", exist_ok=True)
out, segs = {}, {}
for l in s["lines"]:
    if "parts" in l:
        # words placed by hand (e.g. timed to words appearing on screen): each spoken alone, trimmed, then laid out
        clips = []
        for text, at in l["parts"]:
            a, sr = k.create(text, voice=s["voice"], speed=s.get("speed", 1.0), lang="en-us")
            loud = np.nonzero(np.abs(a) > 0.01)[0]
            clips.append((a[loud[0]:] if len(loud) else a, at))
        audio = np.zeros(int((max(at for _, at in clips) + 2.0) * sr))
        for a, at in clips:
            i = int(at * sr); audio[i:i + len(a)] += a[: len(audio) - i]
        audio = audio[: max(int(at * sr) + len(a) for a, at in clips)]
    else:
        audio, sr = k.create(l["say"], voice=s["voice"], speed=s.get("speed", 1.0), lang="en-us")
    raw = f"audio/vo/{l['id']}.raw.wav"
    sf.write(raw, audio, sr)
    path = f"audio/vo/{l['id']}.wav"
    chain = ("silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.02,"
             "highpass=f=70,acompressor=threshold=-22dB:ratio=2.2:attack=8:release=160,"
             "aformat=sample_rates=48000:channel_layouts=stereo,loudnorm=I=-18:TP=-2:LRA=9")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", raw, "-af", chain, "-ar", "48000", path], check=True)
    os.remove(raw)
    x, xr = sf.read(path); x = x.mean(1)
    dur = len(x) / xr
    # spoken stretches, from 20 ms energy: where each phrase starts (for word-by-word visuals)
    hop = int(0.02 * xr); e = np.array([np.sqrt(np.mean(x[i:i + hop] ** 2)) for i in range(0, len(x) - hop, hop)])
    on = 20 * np.log10(e + 1e-9) > -40
    starts, quiet = [], 99
    for i, v in enumerate(on):
        if v and quiet >= 9: starts.append(round(i * 0.02, 2))      # speech after at least 180 ms of quiet
        quiet = 0 if v else quiet + 1
    out[l["id"]] = round(dur, 3); segs[l["id"]] = starts
    print(f"{l['id']} {dur:5.2f}s  phrases at {starts}  {l['text']}")
json.dump(out, open("audio/vo/durations.json", "w"), indent=1)
json.dump(segs, open("audio/vo/segments.json", "w"), indent=1)
print("total speech", round(sum(out.values()), 1), "s")
