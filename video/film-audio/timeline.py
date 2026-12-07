"""One timeline for picture, captions, voice, music and effects (timeline.json, seconds).
Scenes: start, end (the picture is built on these). Lines: when each voice line starts; the picture times its words to the
phrase positions inside each line (audio/vo/segments.json). Cues: sound effects, each on a moment in the picture."""
import json
d = json.load(open("audio/vo/durations.json"))
seg = json.load(open("audio/vo/segments.json"))
s = json.load(open("script.json"))
text = {l["id"]: l["text"] for l in s["lines"]}
scenes = [("problem", 0.0), ("reveal", 13.1), ("pipeline", 19.6), ("server", 28.4), ("isolated", 38.6), ("data", 47.0),
          ("access", 58.6), ("agents", 66.4), ("ship", 74.2), ("close", 80.2)]
END = 91.0
lines = {
    "l01": 1.0,    # as the pull request appears and the migration is typed
    "l02": 4.3,    # "the checks are green" as the three checks pass (5.4-6.2)
    "l03": 7.5,    # the two questions on screen, the second with its words (9.46)
    "l04": 13.6,   # "Meet Shiplet" on the logo (13.45); the promise lines with their words (14.8, 17.06)
    "l05": 20.1,   # push, build (20.3-21.5), "Shiplet runs it" (22.6), "the link lands" as the comment lands (24.4)
    "l06": 28.9,   # server; secrets as the sealed secret travels (31.9); "calls out" (34.2); "no ports" (35.9)
    "l07": 39.1,   # own app (rows), own database; "Break anything" (42.9); "Production stays untouched" (44.4)
    "l08": 47.5,   # preview data; "cleaned by your own rules" on the clean-up SQL (50.3); migrations (52.4); production (55.6)
    "l09": 59.1,   # members; "share a link" (61.9); "its own token" (63.6)
    "l10": 67.1,   # failure; "the agent reads why, pushes a fix" (68.2); "You decide" (72.0)
    "l11": 74.7,   # "Merge with confidence"; "already seen it run" (76.2); the preview cleans up (77.7)
    "l12": 80.8,   # "Take the fear out of shipping."
    "l13": 83.2,   # word by word with the words on screen; "Shiplet" on the logo and chord (86.0)
}
out = {"duration": END, "fps": 30,
       "scenes": [{"name": n, "start": st, "end": (scenes[i + 1][1] if i + 1 < len(scenes) else END)} for i, (n, st) in enumerate(scenes)],
       "lines": [{"id": k, "start": v, "end": round(v + d[k], 2), "text": text[k], "phrases": [round(v + p, 2) for p in seg[k]]}
                 for k, v in sorted(lines.items())],
       "cues": [[t, "whoosh"] for _, t in scenes[1:]] + [
         [2.0, "type"], [3.0, "type"], [5.4, "check"], [5.8, "check"], [6.2, "check"], [7.4, "doubt"],
         [13.45, "impact"],
         [20.3, "tick"], [21.5, "tick"], [22.75, "tick"], [23.6, "tick"], [24.8, "ready"],
         [33.1, "lock"], [34.5, "pulse"], [35.3, "pulse"], [36.1, "tick"],
         [39.7, "tick"], [41.5, "tick"], [43.2, "error"], [44.6, "check"],
         [47.9, "tick"], [49.55, "tick"], [50.6, "tick"], [51.5, "tick"], [53.0, "tick"], [54.4, "ready"], [55.7, "check"],
         [59.6, "tick"], [62.15, "tick"], [63.95, "tick"],
         [66.8, "error"], [68.4, "tick"], [69.6, "tick"], [70.8, "ready"], [72.3, "approve"],
         [75.0, "merge"], [76.5, "ready"], [78.0, "close"],
         [86.0, "impact"]]}
out["cues"].sort()
json.dump(out, open("timeline.json", "w"), indent=1)
bad = 0
for l in out["lines"]:
    sc = next(x for x in out["scenes"] if x["start"] <= l["start"] < x["end"])
    over = l["end"] > sc["end"] - 0.3
    bad += over
    print(f"{l['id']} {l['start']:5.2f}-{l['end']:5.2f}  {sc['name']:9} ends {sc['end']:5.1f}  phrases at {', '.join(f'{p:.2f}' for p in l['phrases'])}"
          f"{'  <-- runs past its scene' if over else ''}")
print("lines past their scene:", bad)
