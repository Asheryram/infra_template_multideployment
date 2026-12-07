"""WebVTT captions and a transcript from the shared timeline. A line that does not fit in two rows of 42 characters is
split between sentences or clauses (never leaving a word or two on its own), and each cue starts when the voice
starts that phrase (the phrase times in the timeline come from the pauses in the recorded voice)."""
import json, re, sys, textwrap
T = json.load(open(sys.argv[1]))
out_vtt, out_md = sys.argv[2], sys.argv[3]
def ts(t): return f"{int(t // 3600):02d}:{int(t % 3600 // 60):02d}:{t % 60:06.3f}"
ROW, ROWS = 42, 2

def chunks(text):
    """Clauses joined greedily into cues that fit; a clause too long on its own is wrapped by words."""
    clauses = [c for c in re.split(r"(?<=[.?!,])\s+", text) if c]
    out = []
    for c in clauses:
        if out and len(textwrap.wrap(out[-1] + " " + c, ROW, break_on_hyphens=False)) <= ROWS:
            out[-1] += " " + c
        else:
            rows = textwrap.wrap(c, ROW, break_on_hyphens=False)
            out += [" ".join(rows[i:i + ROWS]) for i in range(0, len(rows), ROWS)]
    return out

cues = []
for l in T["lines"]:
    parts = chunks(l["text"])
    words = len(l["text"].split())
    # each cue's start: estimated from its share of the words, then moved to the nearest phrase the voice starts
    starts, done = [], 0
    for ch in parts:
        guess = l["start"] + (l["end"] - l["start"]) * done / words
        near = min(l["phrases"], key=lambda p: abs(p - guess))
        starts.append(near if abs(near - guess) < 0.8 and (not starts or near > starts[-1]) else guess)
        done += len(ch.split())
    starts[0] = l["start"]
    for k, ch in enumerate(parts):
        cues.append((starts[k], starts[k + 1] if k + 1 < len(parts) else l["end"], "\n".join(textwrap.wrap(ch, ROW, break_on_hyphens=False))))
with open(out_vtt, "w") as f:
    f.write("WEBVTT\n\n")
    for i, (a, b, txt) in enumerate(cues, 1): f.write(f"{i}\n{ts(a)} --> {ts(b)}\n{txt}\n\n")
scenes = {s["name"]: s for s in T["scenes"]}
names = {"problem": "The problem", "reveal": "Shiplet", "pipeline": "From push to a live link", "server": "Your server, your data",
         "isolated": "One app and one database per pull request", "data": "Migrations rehearsed on real-looking data",
         "access": "Sharing without passwords", "agents": "Caught in a preview", "ship": "Merge with confidence", "close": "Close"}
sections = [{"title": names[name], "at": s["start"], "lines": [l["text"] for l in T["lines"] if s["start"] <= l["start"] < s["end"]]}
            for name, s in scenes.items()]
secs = round(T["duration"])
with open(out_md, "w") as f:
    f.write(f"# Shiplet — product film transcript\n\n{secs // 60}:{secs % 60:02d}. Narration by Kokoro, an open-source neural voice; music and sound "
            "effects composed in code for this film.\nProduct screens are the real Shiplet dashboard with sample data, labelled "
            "\"real dashboard · sample data\"; diagrams are labelled \"illustration\".\n\n")
    for sec, (name, s) in zip(sections, scenes.items()):
        f.write(f"## {sec['title']} ({s['start']:.0f}–{s['end']:.0f} s)\n\n")
        for text in sec["lines"]: f.write(f"{text}\n\n")
if len(sys.argv) > 4:   # the transcript shown under the film on the site
    with open(sys.argv[4], "w") as f:
        f.write("// Generated from the film's timeline (video/src/film/timeline.json) by video/captions.py: the transcript shown under the film.\n")
        f.write("export const FILM_TRANSCRIPT: { title: string; at: number; lines: string[] }[] = " + json.dumps(sections, indent=2) + ";\n")
print(len(cues), "caption cues")
