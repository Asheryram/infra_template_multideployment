"""One timeline for picture, captions, voice, music and effects (timeline.json, seconds).
Scenes: start, end (the picture is built on these). Lines: when each voice line starts, chosen so its key phrase lands on
its moment in the picture (phrase positions from audio/vo/segments.json). Cues: sound effects."""
import json
d = json.load(open("audio/vo/durations.json"))
seg = json.load(open("audio/vo/segments.json"))
s = json.load(open("script.json"))
text = {l["id"]: l["text"] for l in s["lines"]}
scenes = [("problem", 0.0), ("reveal", 12.0), ("pipeline", 18.5), ("server", 28.5), ("isolated", 37.5), ("data", 46.5),
          ("access", 57.5), ("agents", 65.5), ("ship", 74.5), ("close", 81.0)]
END = 89.0
# "Every pull request becomes a running app" appears word by word from 14.9 s: its spoken start goes there
every = seg["l04"][1] if len(seg["l04"]) > 1 else 1.2
lines = {
    "l01": 1.0,              # while the agent types and opens the pull request
    "l02": 4.5,              # "the checks are green" as the three checks pass (5.4-6.4)
    "l03": 8.4,              # with "Does the app actually work?" (8.5)
    "l04": round(min(14.2, max(13.4, 14.9 - every)), 2),
    "l05": 19.8,             # "Shiplet sends it to your server" as Shiplet and the agent light up; the link with the comment
    "l06": 29.3,             # "you open no ports" with the "no inbound ports" label (34.0)
    "l07": 38.3,             # "apart from production" with that label (41.4); "close it" as pr-41 closes (43.8)
    "l08": 47.3,             # "cleaned by your own rules" at the clean-up step; "encrypted in your browser" as the secret seals
    "l09": 58.45,            # "share a link that expires" with the share link (61.6), "its own token" with the token (63.4)
    "l10": 67.9,             # "pushes a fix" with the fix (69.8); "you decide when it ships" with the approval (72.8)
    "l11": 76.3,             # "the preview cleans itself up" as the preview is removed (79.2)
    "l12": 83.0,             # word by word with the words on screen; "Shiplet" on the logo and chord (85.8)
}
out = {"duration": END, "fps": 30,
       "scenes": [{"name": n, "start": st, "end": (scenes[i + 1][1] if i + 1 < len(scenes) else END)} for i, (n, st) in enumerate(scenes)],
       "lines": [{"id": k, "start": v, "end": round(v + d[k], 2), "text": text[k]} for k, v in sorted(lines.items())],
       "cues": [[t, "whoosh"] for _, t in scenes[1:]] + [
         [2.0, "type"], [3.2, "type"], [5.4, "check"], [5.9, "check"], [6.4, "check"], [9.6, "doubt"],
         [13.4, "impact"], [20.2, "tick"], [21.6, "tick"], [23.0, "tick"], [24.4, "tick"], [25.6, "ready"],
         [29.6, "tick"], [31.2, "pulse"], [32.8, "pulse"], [38.6, "tick"], [39.4, "tick"], [40.2, "tick"], [43.8, "close"],
         [48.2, "tick"], [52.6, "lock"], [58.8, "tick"], [61.6, "tick"], [63.4, "tick"], [66.6, "error"], [69.8, "tick"],
         [71.4, "ready"], [72.8, "approve"], [75.6, "merge"], [77.4, "ready"], [79.2, "close"], [85.8, "impact"]]}
out["cues"].sort()
json.dump(out, open("timeline.json", "w"), indent=1)
bad = 0
for l in out["lines"]:
    sc = next(x for x in out["scenes"] if x["start"] <= l["start"] < x["end"])
    over = l["end"] > sc["end"] - 0.3
    bad += over
    phrases = ", ".join(f"{l['start'] + p:.1f}" for p in seg[l["id"]])
    print(f"{l['id']} {l['start']:5.2f}-{l['end']:5.2f}  {sc['name']:9} ends {sc['end']:5.1f}  phrases at {phrases}{'  <-- runs past its scene' if over else ''}")
print("lines past their scene:", bad)
