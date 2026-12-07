"""Voice: one WAV per script line from the built-in speech synthesiser (ffmpeg's flite), slowed a little without changing
pitch, cleaned up (high-pass, gentle compression, a touch of room), 48 kHz stereo. Prints each line's duration."""
import json, subprocess, sys
s = json.load(open("script.json"))
out = {}
for l in s["lines"]:
    say = l["say"].replace("'", "").replace(":", " ")
    path = f"audio/vo/{l['id']}.wav"
    chain = (f"atempo={s['tempo']},highpass=f=90,lowpass=f=7600,acompressor=threshold=-20dB:ratio=3:attack=5:release=120,"
             "aecho=0.8:0.5:28|46:0.10|0.06,aformat=sample_rates=48000:channel_layouts=stereo,loudnorm=I=-18:TP=-2:LRA=7")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"flite=text='{say}':voice={s['voice']}", "-af", chain, "-ar", "48000", path], check=True)
    d = float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path]))
    out[l["id"]] = round(d, 3)
    print(f"{l['id']} {d:5.2f}s  {l['text']}")
json.dump(out, open("audio/vo/durations.json", "w"), indent=1)
print("total speech", round(sum(out.values()), 1), "s")
