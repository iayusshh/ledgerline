# Walkthrough review

124.85 s, 1920x1080, 9 scenes, 46 caption lines. `check` passes; the two warnings left are accepted
(46 caption clips in one captions composition is the intended single caption track; the Gmail scene's
footage starts 8.4 s in by design, after the diagram).

| Moment | Found | Fix |
|---|---|---|
| Captions | Lines stranded one or two words ("row.", "alerts.") | A line may run three words long to finish its sentence |
| Captions | "Ledger Line", "real-bank", "bank's own" from the transcript | Spelling fixes in `FIXES` |
| Voice | Every clip read as playing to the end of the film | Explicit `data-duration` per voice clip |
| Chips | Code tags at 22 px, below the 28 px floor; chip covered the logo | One tag per chip at 28 px |
| 0 s | Frame 0 blank (diagram faded in from 0) | Diagram starts at half opacity |
| Sign-in, Overview | Clips opened on a blank loading frame | Media start 1.0 s for both |

Render: `render -q delivery` came out at -25.1 LUFS (voice at 1.0 over a 0.09 bed). After each render, normalise:
`ffmpeg -i renders/ledgerline-walkthrough.mp4 -c:v copy -af loudnorm=I=-16:TP=-1.5:LRA=11 -c:a aac -b:a 192k out.mp4`
(-16.5 LUFS, peak -1.0 dBFS; the launch film is -15.4).
