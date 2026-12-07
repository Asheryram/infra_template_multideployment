"""Finds jumps in a rendered film: how much the picture changes from each frame to the next, against the frames around it.
An eased move changes a little every frame; a pop changes a lot in one frame and almost nothing in the next. Scene
cross-fades and deliberate cuts are listed so they can be told apart.  python3 motion-check.py out/proxy.mp4 timeline.json"""
import json, subprocess, sys
import numpy as np

path, tl = sys.argv[1], json.load(open(sys.argv[2]))
W, H = 320, 180
raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-vf", f"scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "gray", "-"],
                     capture_output=True, check=True).stdout
f = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.float32)
ad = np.abs(np.diff(f, axis=0))
d_all = ad.mean(axis=(1, 2))                                # change over the whole picture
# change in the busiest 20x20 block, so a small element that pops is caught too
d = ad.reshape(len(ad), H // 20, 20, W // 20, 20).mean(axis=(2, 4)).max(axis=(1, 2))
fps = tl["fps"]
starts = [s["start"] for s in tl["scenes"]]
near_cut = lambda t: any(abs(t - s) < 0.7 for s in starts)
print(f"{len(f)} frames; whole picture: median change {np.median(d_all):.2f}; busiest block: median {np.median(d):.2f}, 99th percentile {np.percentile(d, 99):.2f}")
flagged = []
for i in range(2, len(d) - 2):
    around = np.median(np.r_[d[i - 2:i], d[i + 1:i + 3]])
    # a pop: one frame-to-frame change well above its neighbours (and visible at all)
    if d[i] > 6 and d[i] > 3.5 * max(around, 0.6):
        t = (i + 1) / fps
        flagged.append((t, d[i], around))
for t, v, a in flagged:
    print(f"  {t:6.2f}s  change {v:5.2f} (around {a:4.2f}){'  [scene change]' if near_cut(t) else ''}")
print("jumps outside scene changes:", sum(1 for t, _, _ in flagged if not near_cut(t)))

# A broken frame: one that differs from both its neighbours while they agree with each other (a frame the browser drew
# wrong, as against motion, which changes every frame a little). Prints them as frame numbers, for re-rendering.
blk = lambda a, b: np.abs(f[a] - f[b]).reshape(H // 20, 20, W // 20, 20).mean(axis=(1, 3)).max()
broken = [i for i in range(1, len(f) - 1) if d[i - 1] > 6 and d[i] > 6 and blk(i - 1, i + 1) < 0.35 * min(d[i - 1], d[i])]
print("broken frames:", " ".join(str(i) for i in broken) if broken else "none")
