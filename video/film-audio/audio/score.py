"""Original score and sound effects for the Shiplet film, synthesised here (no samples, no licences needed).
Writes audio/music.wav and audio/sfx.wav (48 kHz, stereo) from timeline.json.

Score, in B minor / D major at 100 BPM, its sections placed from the timeline (scene starts, lines and cues):
  start - reveal          tension   low drone, a slow heartbeat, a faint dissonance above it
  reveal - pipeline       discovery a riser into the logo, then an open D major pad with a shimmer
  pipeline - "Code."      momentum  soft kick, hats, bass and a plucked arpeggio over Bm-G-D-A; warmer from the data scene
                                    (confidence), a rising pad and a gentle roll from the ship scene (build)
  "Code." - end           resolve   the beat drops out under "Code. Preview. Review. Ship.", one wide chord on "Shiplet",
                                    then a quiet pad under the end card
"""
import json
import numpy as np
from scipy.signal import butter, lfilter

SR = 48000
T = json.load(open("timeline.json"))
N = int(T["duration"] * SR)
rng = np.random.default_rng(7)
SC = {s["name"]: s["start"] for s in T["scenes"]}
LN = {l["id"]: l for l in T["lines"]}
IMPACTS = [t for t, kind in T["cues"] if kind == "impact"]
REVEAL, LOGO, MOMENTUM = SC["reveal"], IMPACTS[0], SC["pipeline"]
WARM, BUILD = SC["data"], SC["ship"]
RESOLVE, CHORD, END = LN["l13"]["start"], IMPACTS[-1], T["duration"]


def hz(note):  # MIDI → Hz
    return 440.0 * 2 ** ((note - 69) / 12)


def lp(x, f, order=2):
    b, a = butter(order, min(f, SR / 2 - 100) / (SR / 2), "low")
    return lfilter(b, a, x)


def hp(x, f, order=2):
    b, a = butter(order, f / (SR / 2), "high")
    return lfilter(b, a, x)


def bp(x, lo, hi):
    b, a = butter(2, [lo / (SR / 2), hi / (SR / 2)], "band")
    return lfilter(b, a, x)


def env(n, a=0.01, r=0.2, sustain=True):
    """attack / release envelope over n samples (a, r in seconds)."""
    e = np.ones(n)
    na, nr = min(n, int(a * SR)), min(n, int(r * SR))
    if na: e[:na] = np.linspace(0, 1, na)
    if nr: e[-nr:] *= np.linspace(1, 0, nr)
    return e


def osc(freq, dur, kind="sine", detune=0.0):
    t = np.arange(int(dur * SR)) / SR
    f = freq * (1 + detune)
    if kind == "sine": return np.sin(2 * np.pi * f * t)
    if kind == "saw": return 2 * ((t * f) % 1) - 1
    if kind == "tri": return 2 * np.abs(2 * ((t * f) % 1) - 1) - 1
    if kind == "square": return np.sign(np.sin(2 * np.pi * f * t))
    raise ValueError(kind)


def add(buf, start, sig, gain=1.0, pan=0.0):
    i = int(start * SR)
    if i >= len(buf): return
    sig = sig[: len(buf) - i]
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
    buf[i:i + len(sig), 0] += sig * gain * l
    buf[i:i + len(sig), 1] += sig * gain * r


def pad(notes, dur, bright=900, gain=0.12):
    """a soft, slightly detuned saw pad, low-passed."""
    s = sum(osc(hz(n), dur, "saw", d) for n in notes for d in (-0.004, 0.004))
    return lp(s, bright) * env(len(s), 0.8, 1.2) * gain / max(1, len(notes))


def reverb(st, wet=0.22):
    """a cheap room: a few feedback delays per channel."""
    out = st.copy()
    for ch, delays in ((0, (0.029, 0.037, 0.051, 0.067)), (1, (0.031, 0.041, 0.053, 0.071))):
        y = np.zeros(len(st))
        for d in delays:
            k = int(d * SR)
            tmp = np.zeros(len(st))
            tmp[k:] = st[:-k, ch]
            for _ in range(4):
                tmp[k:] += 0.45 * tmp[:-k]
            y += tmp
        out[:, ch] += lp(y, 5000) * wet / len(delays)
    return out


music = np.zeros((N, 2))
beat = 60 / 100

# ── tension ──
add(music, 0, lp(osc(hz(35), REVEAL + 0.5, "saw", -0.003) + osc(hz(42), REVEAL + 0.5, "saw", 0.003), 260) * env(int((REVEAL + 0.5) * SR), 3, 1.5) * 0.07)
add(music, 0, osc(hz(72), REVEAL, "sine") * env(int(REVEAL * SR), 6, 2) * 0.012, pan=0.4)  # a faint C over B: unease
for k in range(int((LOGO - 2.2) / 1.25)):                                                  # heartbeat
    for off, g in ((0, 0.5), (0.22, 0.32)):
        n = int(0.25 * SR); t = np.arange(n) / SR
        add(music, 0.6 + k * 1.25 + off, np.sin(2 * np.pi * (60 - 25 * t) * t) * np.exp(-t * 18) * g * 0.3)

# ── discovery ──
n = int(1.4 * SR); t = np.arange(n) / SR                                                    # riser into the logo
riser = bp(rng.standard_normal(n), 300, 6000) * (t / 1.4) ** 2 * 0.25
add(music, LOGO - 1.4, riser)
add(music, LOGO, pad([50, 57, 62, 66], MOMENTUM - LOGO + 0.6, 1400, 0.16))                  # D major opens
for k in range(int((MOMENTUM - LOGO - 0.4) / (beat / 2))):
    note = [74, 81, 78, 81][k % 4]
    add(music, LOGO + 0.4 + k * beat / 2, osc(hz(note), 0.5, "tri") * np.exp(-np.arange(int(0.5 * SR)) / SR * 7) * 0.035, pan=(-0.3, 0.3)[k % 2])

# ── momentum → confidence → build ──
prog = [(47, [59, 62, 66]), (43, [55, 59, 62]), (50, [57, 62, 66]), (45, [57, 61, 64])]     # Bm G D A
start, stop = MOMENTUM, RESOLVE
bar = 4 * beat
nbars = int((stop - start) / bar) + 1
for b in range(nbars):
    t0 = start + b * bar
    if t0 >= stop: break
    root, chord = prog[b % 4]
    warm = 1.0 + (0.6 if WARM <= t0 < BUILD else 0) + (0.9 if t0 >= BUILD else 0)
    add(music, t0, pad([n + 12 for n in chord], min(bar + 0.6, stop - t0 + 0.6), 1100 + 300 * warm, 0.075 * warm))
    for q in range(4):                                                                      # soft kick on 1 and 3
        tb = t0 + q * beat
        if tb >= stop: break
        if q in (0, 2):
            m = int(0.3 * SR); tt = np.arange(m) / SR
            add(music, tb, np.sin(2 * np.pi * (90 * np.exp(-tt * 18) + 45) * tt) * np.exp(-tt * 9) * 0.22)
        h = int(0.05 * SR)                                                                  # hats on the off-beats
        add(music, tb + beat / 2, hp(rng.standard_normal(h), 7000) * np.exp(-np.arange(h) / SR * 70) * 0.03, pan=0.25)
        add(music, tb, lp(osc(hz(root - 12), beat * 0.9, "saw"), 220) * env(int(beat * 0.9 * SR), 0.01, 0.15) * 0.10)
        for e8 in range(2):                                                                 # plucked arpeggio
            note = chord[(q * 2 + e8) % 3] + 12
            m = int(0.35 * SR)
            add(music, tb + e8 * beat / 2, lp(osc(hz(note), 0.35, "saw"), 2400) * np.exp(-np.arange(m) / SR * 9) * 0.03,
                pan=(-0.35, 0.35)[e8])
    if t0 >= BUILD + 2.8:                                                                   # the build: a gentle roll
        for k in range(8):
            h = int(0.06 * SR)
            add(music, t0 + k * beat / 2, bp(rng.standard_normal(h), 1500, 6000) * np.exp(-np.arange(h) / SR * 40) * (0.02 + 0.006 * k))

# ── resolve ──
add(music, RESOLVE, pad([50, 57, 62], CHORD - RESOLVE + 0.2, 900, 0.10))
big = [38, 50, 57, 62, 66, 69, 74]
add(music, CHORD, pad(big, 3.4, 2600, 0.30))
m = int(3.2 * SR); tt = np.arange(m) / SR
add(music, CHORD, np.sin(2 * np.pi * hz(26) * tt) * np.exp(-tt * 1.6) * 0.25)                # sub under the chord
add(music, CHORD + 2.4, pad([50, 57, 62, 66, 69], END - CHORD - 2.4, 1600, 0.10))           # under the end card
music = reverb(music, 0.25)
fade = int(1.2 * SR); music[-fade:] *= np.linspace(1, 0, fade)[:, None]

# ── sound effects ──
sfx = np.zeros((N, 2))


def bell(note, dur=0.9, g=0.08):
    m = int(dur * SR); tt = np.arange(m) / SR
    return (np.sin(2 * np.pi * hz(note) * tt) + 0.35 * np.sin(2 * np.pi * hz(note) * 2.01 * tt) +
            0.15 * np.sin(2 * np.pi * hz(note) * 3.02 * tt)) * np.exp(-tt * 5) * g


def click(g=0.05, f=3000):
    m = int(0.025 * SR)
    return (hp(rng.standard_normal(m), 2500) * 0.5 + np.sin(2 * np.pi * f * np.arange(m) / SR)) * np.exp(-np.arange(m) / SR * 220) * g


for t, kind in T["cues"]:
    if kind == "whoosh":
        m = int(0.6 * SR); tt = np.arange(m) / SR
        w = rng.standard_normal(m)
        b, a = butter(2, [400 / (SR / 2), 4000 / (SR / 2)], "band")
        add(sfx, t - 0.35, lfilter(b, a, w) * np.sin(np.pi * tt / 0.6) ** 2 * 0.06, pan=-0.2)
    elif kind == "type":
        for k in range(5): add(sfx, t + k * 0.09, click(0.03, 2400 + 300 * (k % 2)), pan=0.2)
    elif kind == "check": add(sfx, t, bell(86, 0.4, 0.035), pan=0.3)
    elif kind == "doubt":
        add(sfx, t, lp(osc(hz(46), 1.6, "saw"), 300) * env(int(1.6 * SR), 0.3, 1.0) * 0.07)
    elif kind == "impact":
        m = int(2.0 * SR); tt = np.arange(m) / SR
        add(sfx, t, (np.sin(2 * np.pi * (70 * np.exp(-tt * 3) + 28) * tt) * np.exp(-tt * 2.2) * 0.35 +
                     lp(rng.standard_normal(m), 1800) * np.exp(-tt * 9) * 0.12))
    elif kind == "tick": add(sfx, t, click(0.04, 2800), pan=0.15)
    elif kind == "ready":
        add(sfx, t, bell(74, 0.9, 0.06), pan=-0.1); add(sfx, t + 0.12, bell(81, 1.1, 0.06), pan=0.1)
    elif kind == "pulse":
        add(sfx, t, bell(91, 0.7, 0.03)); add(sfx, t + 0.18, bell(91, 0.7, 0.012), pan=0.4)
    elif kind == "close":
        add(sfx, t, bell(81, 0.6, 0.04)); add(sfx, t + 0.13, bell(74, 0.8, 0.04))
    elif kind == "lock":
        add(sfx, t, click(0.06, 1800))
        m = int(0.25 * SR); add(sfx, t + 0.04, np.sin(2 * np.pi * 110 * np.arange(m) / SR) * np.exp(-np.arange(m) / SR * 20) * 0.12)
    elif kind == "error":
        for k in range(2): add(sfx, t + k * 0.22, lp(osc(hz(45), 0.18, "square"), 900) * env(int(0.18 * SR), 0.005, 0.06) * 0.05)
    elif kind == "approve":
        for k, n in enumerate((74, 78, 81)): add(sfx, t + k * 0.09, bell(n, 0.8, 0.045), pan=(-0.2, 0, 0.2)[k])
    elif kind == "merge":
        add(sfx, t, bell(69, 1.0, 0.05)); add(sfx, t + 0.1, bell(76, 1.2, 0.05))

sfx = reverb(sfx, 0.18)


def write(path, x, gain):
    """fixed gain (so changing one part never changes the level of the others), with a guard against clipping"""
    x = x * gain
    peak = np.max(np.abs(x))
    if peak > 0.98:
        print(f"  {path}: peak {peak:.2f}, scaled down to avoid clipping")
        x = x / peak * 0.98
    import wave
    with wave.open(path, "wb") as w:
        w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((x * 32767).astype("<i2").tobytes())


write("audio/music.wav", music, 1.6)
write("audio/sfx.wav", sfx, 1.8)
print("music + sfx:", round(N / SR, 1), "s; peaks", round(float(np.max(np.abs(music)) * 1.6), 2), round(float(np.max(np.abs(sfx)) * 1.8), 2))
