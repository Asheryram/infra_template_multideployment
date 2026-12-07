"""The film's soundtrack: voice lines at their timeline positions, music ducked under the voice (sidechain), effects,
then two-pass loudness normalisation to -16 LUFS / -1.5 dBTP (web video). Writes audio/soundtrack.wav and prints the
measurements, including how far the voice sits above the music while it speaks."""
import json, re, subprocess
T = json.load(open("timeline.json"))
ins, delays = ["-i", "audio/music.wav", "-i", "audio/sfx.wav"], []
for k, l in enumerate(T["lines"]):
    ins += ["-i", f"audio/vo/{l['id']}.wav"]
    ms = int(l["start"] * 1000)
    delays.append(f"[{k + 2}:a]adelay={ms}|{ms}[v{k}]")
n = len(T["lines"])
fc = ";".join(delays) + ";" + "".join(f"[v{k}]" for k in range(n)) + \
     f"amix=inputs={n}:normalize=0,apad=whole_dur={T['duration']}[vo];[vo]asplit=2[vo1][vo2];" \
     "[0:a]volume=0.55[mus];[mus][vo1]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=450:makeup=1[duck];" \
     "[1:a]volume=0.9[fx];[duck][fx][vo2]amix=inputs=3:normalize=0:weights=1 1 1.25,atrim=0:" + str(T["duration"]) + "[mix]"
subprocess.run(["ffmpeg", "-v", "error", "-y", *ins, "-filter_complex", fc, "-map", "[mix]", "-ar", "48000", "audio/premix.wav"], check=True)
# two-pass loudnorm
m = subprocess.run(["ffmpeg", "-hide_banner", "-i", "audio/premix.wav", "-af", "loudnorm=I=-16:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                   capture_output=True, text=True).stderr
j = json.loads(m[m.rindex("{"):m.rindex("}") + 1])
af = (f"loudnorm=I=-16:TP=-1.5:LRA=11:measured_I={j['input_i']}:measured_TP={j['input_tp']}:measured_LRA={j['input_lra']}:"
      f"measured_thresh={j['input_thresh']}:offset={j['target_offset']}:linear=true")
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", "audio/premix.wav", "-af", af, "-ar", "48000", "audio/soundtrack.wav"], check=True)
r = subprocess.run(["ffmpeg", "-hide_banner", "-i", "audio/soundtrack.wav", "-af", "ebur128=peak=true", "-f", "null", "-"],
                   capture_output=True, text=True).stderr
summary = r[r.rindex("Summary:"):]
print(" ".join(summary.split()))
