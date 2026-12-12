"""Writes index.html, the nine scenes and the caption track of the walkthrough.
Narration: assets/voice/<n>.wav (goonj en_sameer, from docs/walkthrough-script.md); word timings in words/<n>.json.
Footage: capture/record.mjs on a fresh demo account; cue times are its click log minus a 0.28 s video lead.
Run: python3 build.py"""
import json

VOICE = [8.6, 8.5, 16.6, 11.675, 5.875, 23.975, 13.4, 13.5, 8.525]
LEAD, TAIL, END_HOLD = 0.5, 0.8, 2.5
LAG = 0.28
EVENTS = json.load(open('capture/events.json'))

# id, chapter, code tag, footage [(clip, scene start, media start, rate)], diagram highlights (scene time, svg rect)
SVG_INPUTS = [(40, y, 210, 36) for y in (298, 340, 382, 424, 466)]
SOURCES, MONGO, GOOGLE = (286, 352, 152, 96), (1056, 345, 112, 112), (650, 210, 170, 30)
PIPE = [(476 + 116 * i, 364, 100, 72) for i in range(5)]
SCENES = [
  dict(id='hook', chapter=None, tag=None, clips=[],
       marks=[(0.9 + 0.45 * i, r) for i, r in enumerate(SVG_INPUTS)] + [(3.6, SOURCES)] + [(4.2 + 0.3 * i, r) for i, r in enumerate(PIPE)] + [(6.0, MONGO)]),
  dict(id='signin', chapter='Try the demo', tag='POST /api/auth/demo', clips=[('w2-signin', 0, 1.0, 0.72)]),
  dict(id='overview', chapter='Overview', tag='GET /api/summary', clips=[('w3-overview', 0, 1.0, 1.0)]),
  dict(id='ledger', chapter='Ledger', tag='PATCH /api/transactions/:id', clips=[('w4-ledger', 0, 2.3, 1.17)]),
  dict(id='budgets', chapter='Budgets', tag='PUT /api/budgets', clips=[('w5-budgets', 0, 1.0, 1.0)]),
  dict(id='import', chapter='Import, five ways', tag='services/ingest.ts', clips=[('w6-import', 0, 1.9, 1.0)]),
  dict(id='gmail', chapter='Gmail', tag='services/gmail.ts', clips=[('w6-import', 8.4, 27.0, 0.7)],
       marks=[(0.8, SVG_INPUTS[4]), (2.0, GOOGLE), (3.4, SOURCES)] + [(4.2 + 0.3 * i, r) for i, r in enumerate(PIPE)] + [(6.0, MONGO)], diagram_until=8.4),
  dict(id='accounts', chapter='Accounts and Profile', tag='GET /api/accounts', clips=[('w8-accounts', 0, 0.8, 0.72)]),
  dict(id='close', chapter=None, tag=None, clips=[]),
]
t = 0.0
for n, s in enumerate(SCENES):
    s['n'], s['start'] = n, t
    s['dur'] = VOICE[n] + LEAD + TAIL + (END_HOLD if s['id'] == 'close' else 0)
    t += s['dur']
TOTAL = round(t, 3)

K, OX, OY = 1.45, 90, 70  # diagram scale and position on the 1920x1080 frame
def box(r, pad=6):
    x, y, w, h = r
    return f'left:{OX + K * x - pad:.0f}px;top:{OY + K * y - pad:.0f}px;width:{K * w + 2 * pad:.0f}px;height:{K * h + 2 * pad:.0f}px'

CURSOR = '<svg width="40" height="51" viewBox="0 0 22 28"><path d="M2 2v21l5.5-5 3.6 8.2 3.6-1.6-3.5-8H19z" fill="#fff" stroke="#0b0814" stroke-width="1.6" stroke-linejoin="round"/></svg>'

def scene(s):
    sid, dur = s['id'], s['dur']
    html, js, css = [], [], []
    diagram_end = s.get('diagram_until', dur) if s.get('marks') else 0
    if diagram_end:
        html.append(f'<div id="{sid}-diagram"><img src="assets/art/architecture.svg" alt="" />'
                    + ''.join(f'<div id="{sid}-m{i}" class="mark" style="{box(r)}"></div>' for i, (_, r) in enumerate(s['marks'])) + '</div>')
        css.append(f'#{sid}-diagram {{ position:absolute; inset:0; }} #{sid}-diagram img {{ position:absolute; left:{OX}px; top:{OY}px; width:{1200 * K:.0f}px; height:{560 * K:.0f}px; }}'
                   f' #{sid}-diagram .mark {{ position:absolute; border:3px solid var(--lime); border-radius:16px; background:rgb(198 255 61 / 10%); }}')
        js.append(f'tl.fromTo("#{sid}-diagram img", {{ opacity: 0.5, scale: 1.03 }}, {{ opacity: 1, scale: 1, duration: 0.6, ease: "expo.out" }}, 0);')
        for i, (at, _) in enumerate(s['marks']):
            js.append(f'tl.fromTo("#{sid}-m{i}", {{ opacity: 0, scale: 1.12 }}, {{ opacity: 1, scale: 1, duration: 0.35, ease: "back.out(1.6)" }}, {at});')
        if diagram_end < dur:
            js.append(f'tl.to("#{sid}-diagram", {{ opacity: 0, duration: 0.3, ease: "power2.in" }}, {diagram_end - 0.3});')
    for c, (clip, at, ms, rate) in enumerate(s['clips']):
        cdur = dur - at
        html.append(f'<video id="{sid}-v{c}" class="clip" src="assets/ui/{clip}.mp4" data-start="{at}" data-duration="{cdur:.3f}" data-media-start="{ms}" data-playback-rate="{rate}" data-track-index="0" muted playsinline></video>')
        css.append(f'#{sid}-v{c} {{ position:absolute; inset:0; width:1920px; height:1080px; }}')
        js.append(f'tl.fromTo("#{sid}-v{c}", {{ opacity: 0 }}, {{ opacity: 1, duration: 0.35, ease: "power2.out" }}, {at});')
        clicks = [(at + (e['t'] - LAG - ms) / rate, e['x'], e['y']) for e in EVENTS[clip] if 'x' in e]
        clicks = [k for k in clicks if at + 0.3 < k[0] < dur - 0.2]
        if clicks:
            cur, ring = f'{sid}-cursor{c}', f'{sid}-ring{c}'
            html.append(f'<div id="{ring}" class="ring"></div><div id="{cur}" class="cursor">{CURSOR}</div>')
            t0, x0, y0 = clicks[0]
            js.append(f'tl.fromTo("#{cur}", {{ x: {x0 + 140:.0f}, y: {y0 + 90:.0f}, opacity: 0 }}, {{ opacity: 1, duration: 0.25 }}, {max(at, t0 - 0.9):.2f});')
            prev = (max(at, t0 - 0.9), x0 + 140, y0 + 90)
            for tc, x, y in clicks:
                move = min(0.55, max(tc - prev[0] - 0.05, 0.1))
                js.append(f'tl.fromTo("#{cur}", {{ x: {prev[1]:.0f}, y: {prev[2]:.0f} }}, {{ x: {x:.0f}, y: {y:.0f}, duration: {move:.2f}, ease: "power3.inOut", immediateRender: false }}, {tc - move:.2f});')
                js.append(f'tl.fromTo("#{ring}", {{ x: {x:.0f}, y: {y:.0f}, scale: 0.3, opacity: 0.9 }}, {{ scale: 1.6, opacity: 0, duration: 0.45, ease: "expo.out", immediateRender: false }}, {tc:.2f});')
                prev = (tc, x, y)
            js.append(f'tl.to("#{cur}", {{ opacity: 0, duration: 0.25 }}, {dur - 0.3:.2f});')
    if sid == 'close':
        html.append('''<img id="close-ribbons" src="assets/art/bg-ribbons-dark.webp" alt="" />
      <div id="close-lockup"><img src="assets/art/ledgerline.svg" alt="" /><span>Ledgerline</span></div>
      <div id="close-stats">
        <div id="close-s0"><b>302</b><span>automated tests</span></div>
        <div id="close-s1"><b>53</b><span>banks and card issuers</span></div>
        <div id="close-s2"><b>1,953</b><span>real bank emails, one inbox</span></div>
      </div>
      <div id="close-links">
        <div id="close-l0"><em>Live</em>ledgerline.openinvestor.in</div>
        <div id="close-l1"><em>Code</em>github.com/iayusshh/ledgerline</div>
      </div>
      <div id="close-stack">MongoDB · Express · React · Node</div>''')
        css.append('''#close-ribbons { position:absolute; inset:0; width:100%; height:100%; object-fit:cover; opacity:.3; }
    #close-lockup { position:absolute; left:0; right:0; top:120px; display:flex; justify-content:center; align-items:center; gap:28px; }
    #close-lockup img { width:110px; height:110px; }
    #close-lockup span { font-family:var(--display); font-weight:700; font-size:84px; letter-spacing:-0.03em; }
    #close-stats { position:absolute; left:0; right:0; top:340px; display:flex; justify-content:center; gap:150px; text-align:center; }
    #close-stats b { display:block; font-family:var(--display); font-weight:700; font-size:120px; letter-spacing:-0.04em; line-height:1; }
    #close-stats span { display:block; margin-top:14px; font-size:34px; font-weight:500; color:var(--muted); }
    #close-links { position:absolute; left:0; right:0; top:640px; display:flex; flex-direction:column; align-items:center; gap:18px; font-size:44px; font-weight:600; }
    #close-links em { font-style:normal; display:inline-block; width:120px; margin-right:18px; text-align:right; color:var(--lime); font-size:30px; font-weight:600; }
    #close-stack { position:absolute; left:0; right:0; top:820px; text-align:center; font-size:30px; font-weight:500; color:var(--muted); }''')
        js.append('tl.fromTo("#close-lockup", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "expo.out" }, 0.2);')
        for i, at in enumerate((0.7, 1.2, 1.7)):
            js.append(f'tl.fromTo("#close-s{i}", {{ y: 40, opacity: 0 }}, {{ y: 0, opacity: 1, duration: 0.5, ease: "expo.out" }}, {at});')
        js.append('tl.fromTo("#close-l0", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "expo.out" }, 5.0);')
        js.append('tl.fromTo("#close-l1", { y: 30, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "expo.out" }, 5.3);')
        js.append('tl.fromTo("#close-stack", { opacity: 0 }, { opacity: 1, duration: 0.5, ease: "power2.out" }, 6.0);')
    if s['chapter']:
        html.append(f'<div id="{sid}-chip" class="chip"><em>{s["n"]:02d}</em>{s["chapter"]}<code>{s["tag"]}</code></div>')
        js.append(f'tl.fromTo("#{sid}-chip", {{ y: -30, opacity: 0 }}, {{ y: 0, opacity: 1, duration: 0.45, ease: "back.out(1.6)" }}, 0.2);')
    return f'''<template>
  <style>
    #root {{ position:absolute; inset:0; background:var(--ground); overflow:hidden; }}
    {chr(10).join('    ' + c for c in css).lstrip()}
    .cursor {{ position:absolute; left:0; top:0; margin:-4px 0 0 -6px; filter:drop-shadow(0 6px 10px rgba(0,0,0,.45)); }}
    .ring {{ position:absolute; left:-36px; top:-36px; width:72px; height:72px; border-radius:50%; border:4px solid var(--lime); opacity:0; }}
    .chip {{ position:absolute; left:0; right:0; top:22px; margin:0 auto; width:max-content; display:flex; align-items:center; gap:14px;
      padding:12px 26px; border-radius:999px; background:var(--raised); border:1px solid rgba(244,241,251,.14);
      box-shadow:0 24px 60px -20px rgba(0,0,0,.8); font-size:28px; font-weight:600; color:var(--ink); white-space:nowrap; }}
    .chip em {{ font-style:normal; color:var(--lime); }}
    .chip code {{ font-family:"Geist Mono", monospace; font-size:28px; font-weight:500; color:var(--muted); padding-left:14px; border-left:1px solid rgba(244,241,251,.18); }}
  </style>
  <div id="root" data-composition-id="{sid}" data-width="1920" data-height="1080">
    {chr(10).join('    ' + h for h in html).lstrip()}
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    {chr(10).join('    ' + l for l in js).lstrip()}
    window.__timelines["{sid}"] = tl;
  </script>
</template>
'''

FIXES = [('Ledger Line', 'Ledgerline'), ('real-bank', 'real bank'), ("bank's own", "banks' own"), ('this cycle spending', "this cycle's spending"),
         ('once read only', 'once, read-only'), ('2000', '2,000'), ('a dinner and', 'a dinner, and'), ('In profile', 'In Profile')]
def chunks(n, offset):
    w = json.load(open(f'words/{n}.json')); w = w if isinstance(w, list) else w['words']
    out, cur = [], []
    for i, x in enumerate(w):
        cur.append(x)
        txt = x['text'].strip(); nxt = w[i + 1] if i + 1 < len(w) else None
        gap = (nxt['start'] - x['end']) if nxt else 9
        to_end = next((j - i for j in range(i, len(w)) if w[j]['text'].strip()[-1:] in '.?!'), 99)
        if txt[-1:] in '.?!' or (len(cur) >= 9 and to_end > 3) or len(cur) >= 13 or (txt.endswith(',') and len(cur) >= 5) or (gap > 0.35 and len(cur) >= 4) or not nxt:
            if nxt and nxt['text'].strip() == 'Line' and txt == 'Ledger':
                continue
            text = ' '.join(y['text'].strip() for y in cur)
            for a, b in FIXES: text = text.replace(a, b)
            out.append([offset + cur[0]['start'], offset + cur[-1]['end'], text]); cur = []
    for a, b in zip(out, out[1:]):
        a[1] = min(b[0], a[1] + 0.6)  # hold each line until the next starts, at most 0.6 s past its last word
    return out

caps = [c for s in SCENES for c in chunks(s['n'], s['start'] + LEAD)]
cap_html = '\n    '.join(f'<div id="cap{i}" class="clip cap" data-start="{a:.3f}" data-duration="{b - a:.3f}" data-track-index="0"><span>{t}</span></div>' for i, (a, b, t) in enumerate(caps))
open('compositions/captions.html', 'w').write(f'''<template>
  <style>
    #root {{ position:absolute; inset:0; pointer-events:none; }}
    .cap {{ position:absolute; left:0; right:0; top:900px; display:flex; justify-content:center; }}
    .cap span {{ max-width:1400px; padding:10px 24px; border-radius:14px; background:rgb(11 8 20 / 86%); text-align:center;
      font-size:40px; line-height:1.3; font-weight:600; color:var(--ink); }}
  </style>
  <div id="root" data-composition-id="captions" data-width="1920" data-height="1080">
    {cap_html}
  </div>
  <script>
    const tl = gsap.timeline({{ paused: true }});
    window.__timelines["captions"] = tl;
  </script>
</template>
''')

for s in SCENES:
    open(f'compositions/{s["id"]}.html', 'w').write(scene(s))

fonts = open('assets/fonts/fonts.css').read()
hosts = '\n'.join(f'      <div id="{s["id"]}" data-composition-id="{s["id"]}" data-composition-src="compositions/{s["id"]}.html" data-start="{s["start"]:.3f}" data-duration="{s["dur"]:.3f}" data-track-index="1" data-track-kind="graphics" data-width="1920" data-height="1080"></div>' for s in SCENES)
voices = '\n'.join(f'      <audio id="voice{s["n"]}" class="clip" src="assets/voice/{s["n"]}.wav" data-start="{s["start"] + LEAD:.3f}" data-duration="{VOICE[s["n"]]}" data-volume="1" data-track-index="3"></audio>' for s in SCENES)
open('index.html', 'w').write(f'''<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=1920, height=1080" />
    <script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script>
    <style>
{fonts}
      :root {{
        --ground: #0b0814; --surface: #151022; --raised: #1e172e; --ink: #f4f1fb; --muted: #a49cba; --lime: #c6ff3d;
        --display: "Unbounded", sans-serif; --sans: "Geist", sans-serif;
      }}
      * {{ margin: 0; padding: 0; box-sizing: border-box; }}
      html, body {{ width: 1920px; height: 1080px; overflow: hidden; background: var(--ground); }}
      #main {{ position: relative; width: 100%; height: 100%; font-family: var(--sans); color: var(--ink); }}
    </style>
  </head>
  <body>
    <div id="main" data-composition-id="main" data-start="0" data-duration="{TOTAL}" data-width="1920" data-height="1080">
{hosts}
      <div id="captions" data-composition-id="captions" data-composition-src="compositions/captions.html" data-start="0" data-duration="{TOTAL}" data-track-index="2" data-track-kind="captions" data-width="1920" data-height="1080"></div>
{voices}
      <audio id="bed" class="clip" src="assets/audio/bed.wav" data-start="0" data-duration="{min(TOTAL, 122.0):.3f}" data-volume="0.09" data-fade-in="1.5" data-fade-out="3" data-track-index="4"></audio>
    </div>
    <script>
      window.__timelines = window.__timelines || {{}};
      window.__timelines["main"] = gsap.timeline({{ paused: true }});
    </script>
  </body>
</html>
''')
print('total', TOTAL, 's,', len(caps), 'captions')
