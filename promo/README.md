# kiwiboard promo video

`kiwiboard-promo-4x3.mp4`: 1440 × 1080 (4:3), 60 fps, 58.7 s, H.264, with a synthesised music track (AAC, no drums).

| Time | Scene |
|---|---|
| 0–2.3 s | The kiwi springs in, the letters hop in, then the slogan |
| 2.3–4 s | 10 indicators + 6 stress checks: a name and a year of history on each tile |
| 4–11 s | Nov 20: VIX +3.0, Fear & Greed +2.0, RSI +1.4, S&P 500 PE +1.2 and NDX breadth +1.0 drop into the score one at a time, then HY widening −0.75 (stress, counted half): Buy +7.85, then the 7 bands |
| 11–29 s | Replay: Nasdaq Composite daily candles, Jan 28 → Nov 27, with the daily regime score, push toasts and the three calls (Mar 27 Buy +4.5, Sep 30 Risk −6.2, Nov 20 Buy +7.85) |
| 29–32 s | The chart fades out; the phone appears: "Now on your phone" |
| 32–39 s | Alerts: turn them on, tick "Buy points on the shared watchlist", then a regime push (shown large on the right) |
| 39–48 s | Market, then Watchlist (spotlight on the stop and the +3R target), Global, News (Stocks → tap NVDA → one swipe down to its headlines) |
| 48–55 s | The same News page in Safari (its toolbar slides up) → Share → Add to Home Screen → Home Screen → open the app |
| 55–59 s | Dark end card; the music resolves into one long chord |

## Data

- Candles: `^IXIC` daily OHLC from Yahoo Finance.
- Regime score: the site's own Market Regime history (v2), from `/api/indicator-history?indicator_id=market_regime`. Days before 2026-11-28 are v2 replayed on the stored end-of-day readings, the same numbers the Market Regime chart and the README track record show.
- In 2026 the score peaked at Buy +7.85 (Nov 20) and bottomed at Risk −6.2 (Sep 30, the top call). It never reached Strong Buy or Strong Risk.
- Tiles: the 10 scored indicators and the 6 stress checks, with the points each gave on 2026-11-20 (README track record).
- Pushes use the alert rules' own text (`Regime: Buy (+5.0)`, one decimal).
- Phone screens are light-mode captures of poortrader.com from 2026-11-30, about 5 PM SGT, with the Sign in button and the install icon hidden. That day Special Focus and Market Scan had no names, so the Watchlist spotlight is on the trade levels; the BTC detail had no news, so News shows NVDA (`news-pre.png` is the page before the tap). The alert dialog, iOS prompts, Safari and the Home Screen are redrawn in HTML.
- The Home Screen wallpaper is one solid colour from the kiwi logo: its skin brown, `#95683d`.

## Edit and re-render

The whole video is `kiwiboard-promo.html`. Every frame is a pure function of time. Scene timings live in `TL` and `TOUR` near the top of the script, and the replay's pacing lives in `KF`. To preview, serve the folder (for example `python3 -m http.server`) and open the page: Space plays, ← and → step through frames, and the bar scrubs.

```bash
python3 prep_data.py /tmp/kb-data                               # assets/data.js from the live API and Yahoo
node render.mjs frames /tmp/kb-frames 60 8                      # about 1 min, headless Chrome
swift encode.swift /tmp/kb-frames /tmp/kb-video.mp4 60 16000000
python3 music.py /tmp/kb-music.wav                              # 120 BPM, C major, plucks + electric piano, no drums; cues follow TL
afconvert -f m4af -d aac -b 192000 /tmp/kb-music.wav assets/music.m4a
swift mux.swift /tmp/kb-video.mp4 assets/music.m4a kiwiboard-promo-4x3.mp4
node render.mjs snap /tmp/kb-snaps 12.5,24.0,45.4               # single PNG frames to check
```

`encode.swift` uses AVFoundation, so ffmpeg isn't needed. `music.py` needs numpy and scipy.
