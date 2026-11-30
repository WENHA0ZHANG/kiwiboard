# Clean, upbeat "tech product" backing track for the promo, synthesised from scratch (no samples,
# no licences).   python3 music.py out.wav
# 120 BPM in C major. Instruments: a plucked-string ostinato (Karplus–Strong), an FM electric piano,
# a soft lead, a warm sine pad and a round bass. No drums, no saw synths, nothing sharp.
# Bars are 2 s on a grid that starts at 1.3 s, so the chorus starts exactly with the chart (11.3 s).
# Shape: logo → gentle intro → build through the indicators → chorus with the chart → groove (the
# tune steps back, the rhythm carries on) as the phone appears and under the alerts → chorus for the
# page tour → lift for the install → IV–V–I cadence that lands on C with the end-card logo.
# Cue times follow TL in kiwiboard-promo.html; change them together.
import sys, wave
import numpy as np
from scipy.signal import butter, sosfilt

SR, DUR, BAR, G0 = 48000, 58.7, 2.0, 1.3
N = int(SR * DUR)
RESOLVE = 55.3                                            # the end-card logo pops at 55.2
MERGE_HITS = [7.75 + 0.28 * k for k in range(6)]         # the six points dropping into the score
CALLS = [(16.7, 1), (21.7, -1), (26.1, 1)]                # Mar 27 Buy, Sep 30 Risk, Nov 20 Buy
BANNER = 36.8
rng = np.random.default_rng(5)
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)
tt = lambda d: np.arange(int(d * SR)) / SR
bar_t = lambda b: G0 + b * BAR


class Bus:
    def __init__(self): self.L = np.zeros(N); self.R = np.zeros(N)
    def add(self, sig, t0, gain=1.0, pan=0.0):
        i = int(round(t0 * SR))
        if i >= N or i + len(sig) <= 0: return
        if i < 0: sig, i = sig[-i:], 0
        sig = sig[: N - i] * gain
        self.L[i:i + len(sig)] += sig * np.sqrt(1 - pan)
        self.R[i:i + len(sig)] += sig * np.sqrt(1 + pan)
    def lp(self, fc):
        sos = butter(2, fc, "low", fs=SR, output="sos"); self.L = sosfilt(sos, self.L); self.R = sosfilt(sos, self.R); return self
    def echo(self, g, d=0.375):
        k = int(d * SR); L2, R2 = self.L.copy(), self.R.copy()
        L2[k:] += g * self.R[:-k]; R2[k:] += g * self.L[:-k]
        L2[2 * k:] += g * g * self.L[:-2 * k]; R2[2 * k:] += g * g * self.R[:-2 * k]
        self.L, self.R = L2, R2; return self


def pluck(m, d=0.7, bright=0.5, sustain=1.1):
    """Plucked string, built from its harmonics (exactly in tune): the upper ones die away first,
    so it starts crisp and settles warm, like a nylon guitar or a harp."""
    t, f = tt(d), hz(m)
    y = np.zeros(len(t))
    for k in range(1, int(min(14, 3600 / f)) + 1):
        amp = k ** -(1.6 - 0.6 * bright) * abs(np.sin(np.pi * k * 0.18))      # plucked near one end
        tau = sustain / (1 + 0.35 * (k - 1) ** 2)
        y += amp * np.sin(2 * np.pi * k * f * t + rng.random() * 0.3) * np.exp(-t / tau)
    return y / 0.9 * np.minimum(1, t / 0.0015) * np.clip((d - t) / 0.04, 0, 1)


def epiano(m, d=1.5, vel=0.8, rel=0.2):
    """FM electric piano (1:1 ratio, decaying index): bright attack, mellow body."""
    t, f = tt(d), hz(m)
    idx = vel * (1.6 * np.exp(-t / 0.2) + 0.3)
    y = np.sin(2 * np.pi * f * t + idx * np.sin(2 * np.pi * f * t))
    y += 0.6 * np.sin(2 * np.pi * f * 1.0016 * t + 0.9 * idx * np.sin(2 * np.pi * f * 1.0016 * t))
    env = np.minimum(1, t / 0.002) * np.exp(-t / (1.3 if m < 64 else 0.9)) * np.clip((d - t) / rel, 0, 1)
    return y * env / 1.6


def lead(m, d):
    """Soft, rounded lead (a little like a flute), with a slow vibrato."""
    t, f = tt(d + 0.25), hz(m)
    vib = 1 + 0.0035 * np.sin(2 * np.pi * 5.2 * t) * np.minimum(1, t / 0.3)
    ph = 2 * np.pi * f * np.cumsum(vib) / SR
    env = np.minimum(1, t / 0.025) * (0.72 + 0.28 * np.exp(-t / 0.25)) * np.clip((d + 0.25 - t) / 0.25, 0, 1)
    return (np.sin(ph) + 0.28 * np.sin(2 * ph) + 0.08 * np.sin(3 * ph)) * env


def pad(ms, d, swell=False):
    t = tt(d)
    env = np.minimum(1, t / 0.5) * np.clip((d - t) / 0.6, 0, 1) * (np.linspace(0.55, 1.5, len(t)) if swell else 1)
    y = sum(np.sin(2 * np.pi * hz(m) * t) + 0.8 * np.sin(2 * np.pi * hz(m) * 1.003 * t + 1.3) for m in ms)
    return y * env / len(ms)


def bass(m, d=0.45):
    t, f = tt(d), hz(m)
    env = np.minimum(1, t / 0.006) * (0.65 + 0.35 * np.exp(-t / 0.12)) * np.clip((d - t) / 0.06, 0, 1)
    return np.tanh(1.6 * np.sin(2 * np.pi * f * t)) * env


# C, G, Am, F: bass root, e-piano voicing, the two-cycle pluck pattern, and the lead phrase (in 8ths)
CHORDS = [
    (36, [60, 64, 67, 72], [72, 67, 76, 67], [(0, 76, 2), (2, 79, 2), (4, 76, 1), (5, 74, 1), (6, 72, 2)]),
    (43, [59, 62, 67, 71], [71, 67, 74, 67], [(0, 74, 2), (2, 79, 2), (4, 74, 2), (6, 71, 2)]),
    (45, [60, 64, 69, 72], [72, 69, 76, 69], [(0, 72, 2), (2, 76, 2), (4, 81, 2), (6, 79, 1), (7, 76, 1)]),
    (41, [60, 65, 69, 72], [72, 69, 77, 69], [(0, 77, 2), (2, 76, 2), (4, 74, 2), (6, 72, 2)]),
]
# Bar b starts at 1.3 + 2b. Chord per bar and the section it belongs to.
PLAN = {-1: (0, "intro"), 0: (1, "intro"), 1: (2, "intro"), 2: (3, "build"), 3: (0, "build"), 4: (1, "build")}
for b in range(5, 14): PLAN[b] = ((b - 5) % 4, "chorus")       # 11.3–29.3: the chart
PLAN[14] = (3, "groove")                                          # 29.3: the phone appears; the music keeps going
for b in range(15, 19): PLAN[b] = ((b - 15) % 4, "groove")      # 31.3: alerts
for b in range(19, 23): PLAN[b] = ((b - 19) % 4, "chorus")      # 39.3: the page tour
PLAN.update({23: (0, "lift"), 24: (2, "lift"), 25: (3, "lift"), 26: (1, "chorus")})   # install; F → G → C

plucks, keys, leads, pads, basses = (Bus() for _ in range(5))

# Logo pop at 0 s: a soft rising electric-piano arpeggio over the first chord.
for k, m in enumerate([60, 64, 67, 72]): keys.add(epiano(m, 2.4, 0.7, 0.8), 0.05 + 0.2 * k, 0.2, -0.3 + 0.2 * k)
for b, (ci, sec) in sorted(PLAN.items()):
    t0 = bar_t(b)
    root, voicing, pat, phrase = CHORDS[ci]
    swell = b in (4, 25)
    pads.add(pad([m - 12 for m in voicing[:3]] + [voicing[0]], BAR + 0.6, swell),
             t0, {"intro": 0.10, "build": 0.09, "break": 0.13, "lift": 0.09}.get(sec, 0.075))
    # electric piano
    if sec in ("intro", "break"):
        for m in voicing: keys.add(epiano(m, 2.2, 0.6, 0.6), t0, 0.12)
    elif sec in ("build", "lift"):
        for q in range(4):
            v = 0.45 + 0.1 * q if swell else 0.55
            for m in voicing: keys.add(epiano(m, 0.48, v), t0 + q * 0.5, 0.085)
    else:                                                          # syncopated stabs: 1, 2-and, 4
        for e, d in ((0, 0.7), (3, 0.6), (6, 0.5)):
            for m in voicing: keys.add(epiano(m, d, 0.85 if sec == "chorus" else 0.7), t0 + e * 0.25, 0.1)
    # plucked 8th-note ostinato
    if sec != "break" and b >= 0:
        g = {"intro": 0.16, "build": 0.22, "lift": 0.22, "groove": 0.25}.get(sec, 0.25)
        for e in range(8):
            plucks.add(pluck(pat[e % 4], 0.6, 0.55 if e % 2 == 0 else 0.4), t0 + e * 0.25, g * (1.0 if e % 2 == 0 else 0.8),
                       -0.35 if e % 2 else 0.35)
    # bass
    if b >= 0:
        if sec == "intro":
            for e in (0, 4): basses.add(bass(root, 0.95), t0 + e * 0.25, 0.26)
        elif sec == "break":
            basses.add(bass(root, 1.9), t0, 0.26)
        elif sec in ("build", "lift"):
            for q in range(4): basses.add(bass(root, 0.45), t0 + q * 0.5, 0.3)
        else:
            for e, m in ((0, root), (2, root), (4, root), (6, root), (7, root + 7)):
                basses.add(bass(m, 0.22 if e == 7 else 0.45), t0 + e * 0.25, 0.34 if e != 7 else 0.24)
    # the lead tune in the choruses (softly in the break)
    if sec in ("chorus", "break"):
        for e, m, ln in phrase:
            d = ln * 0.25
            leads.add(lead(m, d), t0 + e * 0.25, 0.15 if sec == "chorus" else 0.08)
            leads.add(epiano(m + 12, d + 0.4, 0.5), t0 + e * 0.25, 0.035 if sec == "chorus" else 0.0, 0.2)

# Story beats: the six points landing, the three calls on the chart, the push notification.
for k, at in enumerate(MERGE_HITS):
    plucks.add(pluck([67, 72, 76, 79, 84, 64][k], 0.9, 0.6), at, 0.26, -0.3 + 0.12 * k)
for at, up in CALLS:
    b = int((at - G0) // BAR); v = CHORDS[PLAN[b][0]][1]
    notes = [v[1] + 12, v[3] + 12] if up > 0 else [v[3] + 12, v[1] + 12]
    for k, m in enumerate(notes): keys.add(epiano(m, 1.0, 0.7), at + 0.13 * k, 0.16, 0.25)
b = int((BANNER - G0) // BAR); v = CHORDS[PLAN[b][0]][1]
for k, m in enumerate([v[1] + 12, v[3] + 12]): keys.add(epiano(m, 1.0, 0.7), BANNER + 0.13 * k, 0.16, 0.25)

# The landing: B (the G bar's last note) resolves to C under the logo; everything rings out.
for m in [48, 60, 64, 67, 72]: keys.add(epiano(m, 3.4, 0.8, 1.6), RESOLVE, 0.12)
pads.add(pad([48, 55, 60, 64], 3.4), RESOLVE, 0.12)
basses.add(bass(36, 3.0) * np.exp(-tt(3.0) / 1.3), RESOLVE, 0.32)
leads.add(lead(72, 2.6) * np.exp(-tt(2.85) / 1.4), RESOLVE, 0.15)
for e in range(8):                                               # the pluck pattern plays on for one bar, fading
    plucks.add(pluck([72, 67, 76, 67][e % 4], 0.8), RESOLVE + e * 0.25, 0.22 * (1 - e / 8))

plucks.lp(3500).echo(0.2)
keys.lp(4200)
leads.lp(3600).echo(0.24)
pads.lp(2000)
basses.lp(650)
buses = (plucks, keys, leads, pads, basses)
mix = np.stack([sum(b.L for b in buses), sum(b.R for b in buses)], 1)
mix = sosfilt(butter(2, 8000, "low", fs=SR, output="sos"), mix, axis=0)
mix = np.tanh(1.2 * mix / np.percentile(np.abs(mix), 99.95)) / np.tanh(1.2) * 0.86
mix[: int(0.01 * SR)] *= np.linspace(0, 1, int(0.01 * SR))[:, None]
fade = int(2.8 * SR); mix[-fade:] *= np.linspace(1, 0, fade)[:, None] ** 1.6
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())
print("wrote", sys.argv[1], f"{DUR} s")
