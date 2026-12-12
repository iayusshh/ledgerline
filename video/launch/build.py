"""Writes index.html and the five real-UI scenes. Scene cuts sit on the music's downbeats
(122 BPM; the bed starts at 2.615 s so its first full bar lands on the reveal at 10.5 s).
UI cue times are the capture's click log (capture/events.json) minus 0.28 s video lead.
Run: python3 build.py"""
import json

BAR = 60 / 122 * 4
SCENES = [('hook', 0, 4.5), ('tension', 4.5, 6.0), ('reveal', 10.5, 2 * BAR), ('sms', 14.43, 3 * BAR),
          ('eml', 20.34, 3 * BAR), ('shot', 26.24, 3 * BAR), ('ledger', 32.14, 2 * BAR), ('overview', 36.07, 4 * BAR),
          ('claim', 43.94, 3 * BAR), ('endcard', 49.84, 6.16)]
START = {i: s for i, s, _ in SCENES}
END = 56.0

# id, clip, media start, still at (scene s), punch (cx, cy, scale, at), pills [(text, at)], cursor [(t, x, y, click)], flyer
UI = {
  'sms': dict(clip='c1-sms', ms=1.7, still=3.5, punch=(1303, 560, 1.8, 3.5),
              pills=[('<em>01</em> Paste the SMS', 0.15), ('<em>Created</em> one ledger row', 3.6)],
              cursor=[(0.3, 714, 553, False), (2.1, 714, 553, False), (2.55, 492, 721, True)],
              flyer=('sms', 0.0, 0.32, (714, 470))),
  'eml': dict(clip='c2-eml', ms=1.3, still=3.3, punch=(1303, 560, 1.8, 3.3),
              pills=[('<em>02</em> Drop the bank email', 0.15), ('<em>Merged</em> same UPI reference', 3.4)],
              cursor=[(0.0, 900, 420, False), (0.33, 612, 246, True), (1.9, 612, 246, False), (2.33, 495, 843, True)],
              flyer=('mail', 0.9, 1.42, (710, 470))),
  'shot': dict(clip='c3-shot', ms=1.4, still=4.2, punch=(1303, 560, 1.8, 4.2),
               pills=[('<em>03</em> Add the UPI screenshot', 0.15), ('<em>Merged</em> same payment, read by OCR', 3.9)],
               cursor=[(0.0, 900, 420, False), (0.3, 751, 246, True), (1.9, 751, 246, False), (2.3, 514, 827, True)],
               flyer=('receipt', 0.85, 1.4, (710, 470))),
  'ledger': dict(clip='c4-ledger', ms=2.0, still=2.5, punch=(960, 430, 1.55, 2.5),
                 pills=[('<em>04</em> The Ledger', 0.15), ('Three messages. <em>One row.</em>', 2.6)],
                 cursor=[(0.0, 800, 360, False), (0.2, 602, 267, True)], flyer=None),
  'overview': dict(clip='c5-overview', ms=1.0, still=None, punch=(700, 330, 1.2, 0.5),
                   pills=[('<em>05</em> Your month, already sorted', 0.15), ('Budgets warn you <em>before</em> the bill', 3.4)],
                   cursor=[], flyer=None),
}

FLYERS = {
  'sms': '<div class="ui-note"><div class="head">Messages · HDFC Bank</div><p>Sent <b>Rs.412.00</b> From HDFC Bank A/C *4821 To SWIGGY On 12/12/26 Ref 612340000412</p></div>',
  'mail': '<div class="ui-note"><div class="head">Mail · HDFC Bank InstaAlerts</div><p><b>Rs.412.00</b> has been debited from account **4821 to VPA swiggy@icici</p><span class="file">hdfc-swiggy.eml</span></div>',
  'receipt': '<img class="ui-receipt" src="assets/ui/swiggy-receipt.png" alt="" />',
}

CURSOR = '<svg width="44" height="56" viewBox="0 0 22 28"><path d="M2 2v21l5.5-5 3.6 8.2 3.6-1.6-3.5-8H19z" fill="#fff" stroke="#0b0814" stroke-width="1.6" stroke-linejoin="round"/></svg>'

def ui_scene(sid, s, dur):
    c = UI[sid]; px, py, ps, pat = c['punch']
    still_end = dur if c['still'] is None else c['still'] + 0.1
    vid_dur = dur if c['still'] is None else c['still'] + 0.1
    still = '' if c['still'] is None else f'<img id="{sid}-still" class="clip ui-still" src="assets/ui/{c["clip"]}-end.png" data-start="{c["still"]}" data-duration="{dur - c["still"]:.3f}" data-track-index="1" alt="" />'
    pills = ''.join(f'<div id="{sid}-pill{n}" class="ui-pill">{t}</div>' for n, (t, _) in enumerate(c['pills']))
    flyer = ''
    js = []
    js.append(f'tl.fromTo("#{sid}-frame", {{ scale: 1.05, opacity: 0.4 }}, {{ scale: 1, opacity: 1, duration: 0.5, ease: "expo.out", transformOrigin: "50% 50%" }}, 0);')
    # pills: first in, swap to second
    js.append(f'tl.fromTo("#{sid}-pill0", {{ y: -30, opacity: 0 }}, {{ y: 0, opacity: 1, duration: 0.45, ease: "back.out(1.6)" }}, {c["pills"][0][1]});')
    js.append(f'tl.to("#{sid}-pill0", {{ y: -30, opacity: 0, duration: 0.25, ease: "power2.in" }}, {c["pills"][1][1] - 0.25});')
    js.append(f'tl.fromTo("#{sid}-pill1", {{ y: 30, opacity: 0 }}, {{ y: 0, opacity: 1, duration: 0.45, ease: "back.out(1.6)" }}, {c["pills"][1][1]});')
    # punch-in
    if sid == 'overview':
        js.append(f'tl.fromTo("#{sid}-frame", {{ scale: 1 }}, {{ scale: {ps}, duration: 1.9, ease: "power2.inOut", transformOrigin: "{px}px {py}px" }}, {pat});')
        js.append(f'tl.to("#{sid}-frame", {{ scale: 1, duration: 0.6, ease: "power2.inOut" }}, 2.45);')
    else:
        js.append(f'tl.fromTo("#{sid}-frame", {{ scale: 1 }}, {{ scale: {ps}, duration: 0.6, ease: "power2.inOut", transformOrigin: "{px}px {py}px", immediateRender: false }}, {pat});')
    # cursor
    cur = c['cursor']
    if cur:
        t0, x0, y0, _ = cur[0]
        js.append(f'tl.fromTo("#{sid}-cursor", {{ x: {x0}, y: {y0}, opacity: 0 }}, {{ opacity: 1, duration: 0.2 }}, {max(t0 - 0.2, 0)});')
        prev = cur[0]
        for t, x, y, click in cur[1:]:
            if (x, y) != prev[1:3]:
                js.append(f'tl.fromTo("#{sid}-cursor", {{ x: {prev[1]}, y: {prev[2]} }}, {{ x: {x}, y: {y}, duration: {t - prev[0]:.2f}, ease: "power3.inOut", immediateRender: false }}, {prev[0]});')
            if click:
                js.append(f'tl.fromTo("#{sid}-cursor svg", {{ scale: 1 }}, {{ scale: 0.82, duration: 0.08, ease: "power2.out", yoyo: true, repeat: 1, immediateRender: false }}, {t});')
                js.append(f'tl.fromTo("#{sid}-ring", {{ x: {x}, y: {y}, scale: 0.3, opacity: 0.9 }}, {{ scale: 1.6, opacity: 0, duration: 0.45, ease: "expo.out", immediateRender: false }}, {t});')
            prev = (t, x, y, click)
        hide = c['still'] if c['still'] is not None else dur
        js.append(f'tl.to("#{sid}-cursor", {{ opacity: 0, duration: 0.2 }}, {hide - 0.2});')
    if c['flyer']:
        kind, a, b, (tx, ty) = c['flyer']
        flyer = f'<div id="{sid}-flyer" class="ui-flyer">{FLYERS[kind]}</div>'
        js.append(f'tl.fromTo("#{sid}-flyer", {{ x: 1480, y: 260, scale: 1, opacity: 0 }}, {{ opacity: 1, duration: 0.12 }}, {max(a - 0.12, 0)});')
        js.append(f'tl.fromTo("#{sid}-flyer", {{ x: 1480, y: 260, scale: 1 }}, {{ x: {tx}, y: {ty}, scale: 0.45, duration: {b - a:.2f}, ease: "power3.in", immediateRender: false }}, {a});')
        js.append(f'tl.to("#{sid}-flyer", {{ opacity: 0, duration: 0.1 }}, {b - 0.05});')
    cursor_html = f'<div id="{sid}-ring"></div><div id="{sid}-cursor">{CURSOR}</div>' if cur else ''
    return f'''<template>
  <style>
    #root {{ position: absolute; inset: 0; background: var(--ground); overflow: hidden; }}
    #{sid}-frame {{ position: absolute; inset: 0; }}
    #{sid}-frame video, #{sid}-frame .ui-still {{ position: absolute; inset: 0; width: 1920px; height: 1080px; }}
    #{sid}-cursor {{ position: absolute; left: 0; top: 0; width: 44px; height: 56px; margin: -4px 0 0 -6px; filter: drop-shadow(0 6px 10px rgba(0,0,0,.45)); }}
    #{sid}-cursor svg {{ transform-origin: 4px 4px; }}
    #{sid}-ring {{ position: absolute; left: -40px; top: -40px; width: 80px; height: 80px; border-radius: 50%; border: 4px solid var(--lime); opacity: 0; }}
    .ui-pill {{ position: absolute; left: 50%; top: 26px; transform: translateX(-50%); }}
    #{sid}-pills {{ position: absolute; left: 0; right: 0; top: 0; height: 120px; }}
    #{sid}-pills .ui-pill {{ left: 0; right: 0; margin: 0 auto; width: max-content; transform: none; padding: 16px 30px; border-radius: 999px;
      background: var(--raised); border: 1px solid rgba(244,241,251,.14); box-shadow: 0 24px 60px -20px rgba(0,0,0,.8);
      font-size: 34px; font-weight: 600; letter-spacing: -0.01em; color: var(--ink); white-space: nowrap; }}
    #{sid}-pills em {{ font-style: normal; color: var(--lime); margin-right: 6px; }}
    #{sid}-flyer {{ position: absolute; left: 0; top: 0; transform-origin: 0 0; }}
    #{sid}-flyer .ui-note {{ width: 520px; margin: -80px 0 0 -260px; padding: 22px 24px; border-radius: 26px; background: #2a2340;
      color: #fff; box-shadow: 0 40px 80px rgba(0,0,0,.55); }}
    #{sid}-flyer .head {{ font-size: 20px; font-weight: 600; color: rgba(255,255,255,.75); }}
    #{sid}-flyer p {{ margin-top: 8px; font-size: 24px; line-height: 1.3; }}
    #{sid}-flyer .file {{ display: inline-block; margin-top: 12px; padding: 6px 12px; border-radius: 10px; background: rgba(255,255,255,.12); font-size: 18px; }}
    #{sid}-flyer .ui-receipt {{ width: 360px; margin: -180px 0 0 -180px; border-radius: 18px; box-shadow: 0 40px 80px rgba(0,0,0,.55); }}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="1920" data-height="1080">
    <div id="{sid}-frame">
      <video id="{sid}-video" class="clip" src="assets/ui/{c["clip"]}.mp4" data-start="0" data-duration="{vid_dur:.3f}" data-media-start="{c["ms"]}" data-track-index="0" muted playsinline></video>
      {still}
      {cursor_html}
    </div>
    {flyer}
    <div id="{sid}-pills">{pills}</div>
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    {chr(10).join('    ' + l for l in js).lstrip()}
    window.__timelines["{sid}"] = tl;
  </script>
</template>
'''

for sid, s, d in SCENES:
    if sid in UI:
        open(f'compositions/{sid}.html', 'w').write(ui_scene(sid, s, d))

# sound: (id, file, at, duration, volume, media start)
CLICK = ('sfx_002', 0.1, 0.115)
def click(i, at, v=0.6): return (i, CLICK[0], at, CLICK[1], v, CLICK[2])
S = START
SFX = [
  ('pop1', 'sfx_001', 0.05, 0.7, 0.55, 0), ('pop2', 'sfx_001', 0.65, 0.7, 0.6, 0), ('pop3', 'sfx_001', 1.25, 0.7, 0.65, 0),
  ('swish-wipe', 'sfx_003', 4.05, 0.3, 0.5, 0), ('swish-square', 'sfx_003', 10.0, 0.3, 0.35, 0), ('thud-reveal', 'sfx_004', 10.5, 0.86, 0.6, 0),
  ('swish-sms', 'sfx_003', S['sms'], 0.3, 0.4, 0), click('click-sms', S['sms'] + 2.55, 0.7),
  click('click-eml1', S['eml'] + 0.33), ('swish-eml', 'sfx_003', S['eml'] + 0.9, 0.3, 0.4, 0), click('click-eml2', S['eml'] + 2.33, 0.7),
  ('thud-eml', 'sfx_004', S['eml'] + 2.7, 0.86, 0.45, 0),
  click('click-shot1', S['shot'] + 0.3), ('swish-shot', 'sfx_003', S['shot'] + 0.85, 0.3, 0.4, 0), click('click-shot2', S['shot'] + 2.3, 0.7),
  ('thud-shot', 'sfx_004', S['shot'] + 3.74, 0.86, 0.45, 0),
  click('click-ledger', S['ledger'] + 0.2), ('riser', 'sfx_005', S['overview'] - 2.0, 2.3, 0.5, 0), ('thud-payoff', 'sfx_004', S['overview'], 0.86, 0.55, 0),
  ('swish-end', 'sfx_003', S['endcard'], 0.3, 0.45, 0), ('pop-end', 'sfx_001', S['endcard'] + 1.4, 0.7, 0.5, 0),
]

fonts = open('assets/fonts/fonts.css').read()
hosts = '\n'.join(f'      <div id="{i}" data-composition-id="{i}" data-composition-src="compositions/{i}.html" data-start="{s:.3f}" data-duration="{d:.3f}" data-track-index="1" data-track-kind="graphics" data-width="1920" data-height="1080"></div>' for i, s, d in SCENES)
audio = '\n'.join(f'      <audio id="{i}" class="clip" src="assets/sfx/{f}.mp3" data-start="{a:.3f}" data-duration="{d}" data-media-start="{m}" data-volume="{v}" data-track-index="{3 + n % 2}"></audio>' for n, (i, f, a, d, v, m) in enumerate(SFX))
open('index.html', 'w').write(f'''<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
{fonts}
      :root {{
        --ground: #0b0814; --surface: #151022; --raised: #1e172e; --line: rgb(244 241 251 / 9%);
        --ink: #f4f1fb; --muted: #a49cba; --lime: #c6ff3d; --on-lime: #12100a; --violet: #8b6cff;
        --paper: #f4f2fa; --paper-ink: #140f20;
        --display: "Unbounded", sans-serif; --sans: "Geist", sans-serif;
      }}
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: var(--ground); }}
      #main {{ position: relative; width: 100%; height: 100%; font-family: var(--sans); color: var(--ink); }}
    </style>
  </head>
  <body>
    <div id="main" data-composition-id="main" data-start="0" data-duration="{END}" data-width="1920" data-height="1080">
{hosts}
      <audio id="bed" class="clip" src="assets/audio/bed.wav" data-start="2.615" data-duration="{END - 2.615:.3f}" data-volume="0.7" data-fade-in="1.2" data-fade-out="2.5" data-track-index="2"></audio>
{audio}
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
''')
print('ok', [(i, round(s, 2), round(d, 2)) for i, s, d in SCENES])
