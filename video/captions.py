"""WebVTT captions and a transcript from the shared timeline. Long lines are split into cues of at most two rows of
42 characters, timed in proportion to their words; cues start 0.2 s in (the synthesiser's leading silence)."""
import json, sys, textwrap
T = json.load(open(sys.argv[1]))
out_vtt, out_md = sys.argv[2], sys.argv[3]
def ts(t): return f"{int(t // 3600):02d}:{int(t % 3600 // 60):02d}:{t % 60:06.3f}"
cues = []
for l in T["lines"]:
    start, end = l["start"] + 0.2, l["end"]
    words = l["text"].split()
    rows = textwrap.wrap(l["text"], 42)
    chunks = [" ".join(rows[i:i + 2]) for i in range(0, len(rows), 2)]
    t, total = start, len(words)
    for ch in chunks:
        n = len(ch.split()); d = (end - start) * n / total
        cues.append((t, t + d, "\n".join(textwrap.wrap(ch, 42))))
        t += d
with open(out_vtt, "w") as f:
    f.write("WEBVTT\n\n")
    for i, (a, b, txt) in enumerate(cues, 1): f.write(f"{i}\n{ts(a)} --> {ts(b)}\n{txt}\n\n")
scenes = {s["name"]: s for s in T["scenes"]}
names = {"problem": "The problem", "reveal": "Shiplet", "pipeline": "From pull request to running app", "server": "Your infrastructure",
         "isolated": "One environment per pull request", "data": "Data and secrets", "access": "Teams and access", "agents": "Built for coding agents",
         "ship": "Merge and ship", "close": "Close"}
script = {l["id"]: l for l in T["lines"]}
with open(out_md, "w") as f:
    f.write("# Shiplet — product film transcript\n\n89 seconds. Narration by a built-in speech synthesiser; music and sound effects composed in code for this film.\n"
            "Every product screen shows sample data, labelled \"illustration · sample data\".\n\n")
    for name, s in scenes.items():
        f.write(f"## {names[name]} ({s['start']:.0f}–{s['end']:.0f} s)\n\n")
        for l in T["lines"]:
            if s["start"] <= l["start"] < s["end"]: f.write(f"{l['text']}\n\n")
print(len(cues), "caption cues")
