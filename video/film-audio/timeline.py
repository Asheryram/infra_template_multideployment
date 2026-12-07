"""One timeline for picture, captions, voice, music and effects (timeline.json, seconds).
Scenes: start, end. Lines: when each voice line starts (its own audio length decides the end). Cues: sound effects."""
import json
d = json.load(open("audio/vo/durations.json"))
s = json.load(open("script.json"))
text = {l["id"]: l["text"] for l in s["lines"]}
scenes = [  # name, start, line, voice lead-in after the scene starts
    ("problem", 0.0, None, 0), ("reveal", 12.0, "l04", 1.6), ("pipeline", 18.5, "l05", 0.7), ("server", 28.5, "l06", 0.8),
    ("isolated", 37.5, "l07", 0.8), ("data", 46.5, "l08", 0.8), ("access", 57.5, "l09", 0.7), ("agents", 65.5, "l10", 0.7),
    ("ship", 74.5, "l11", 0.7), ("close", 81.0, "l12", 2.0)]
END = 89.0
lines = {"l01": 1.0, "l02": 4.6, "l03": 8.4}
for name, start, line, lead in scenes:
    if line: lines[line] = round(start + lead, 2)
out = {"duration": END, "fps": 30,
       "scenes": [{"name": n, "start": st, "end": (scenes[i + 1][1] if i + 1 < len(scenes) else END)} for i, (n, st, _, _) in enumerate(scenes)],
       "lines": [{"id": k, "start": v, "end": round(v + d[k], 2), "text": text[k]} for k, v in sorted(lines.items())],
       # sound effects: (time, kind) — clicks for UI, whooshes between scenes, chimes when something becomes ready
       "cues": [[t, "whoosh"] for _, t, _, _ in scenes[1:]] + [
         [2.0, "type"], [3.2, "type"], [5.4, "check"], [5.9, "check"], [6.4, "check"], [9.6, "doubt"],
         [13.4, "impact"], [20.2, "tick"], [21.6, "tick"], [23.0, "tick"], [24.4, "tick"], [25.6, "ready"],
         [29.6, "tick"], [31.2, "pulse"], [32.8, "pulse"], [38.6, "tick"], [39.4, "tick"], [40.2, "tick"], [43.8, "close"],
         [48.2, "tick"], [52.6, "lock"], [58.8, "tick"], [61.6, "tick"], [63.4, "tick"], [66.6, "error"], [69.8, "tick"],
         [71.4, "ready"], [72.8, "approve"], [75.6, "merge"], [77.4, "ready"], [79.2, "close"], [85.8, "impact"]]}
out["cues"].sort()
json.dump(out, open("timeline.json", "w"), indent=1)
for l in out["lines"]:
    sc = next(x for x in out["scenes"] if x["start"] <= l["start"] < x["end"])
    flag = "  <-- runs past its scene" if l["end"] > sc["end"] - 0.3 else ""
    print(f"{l['id']} {l['start']:5.1f}-{l['end']:5.1f}  {sc['name']:9} ends {sc['end']:5.1f}{flag}")
