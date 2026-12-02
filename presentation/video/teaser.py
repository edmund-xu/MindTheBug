"""~12 s teaser, concept "help that waits", cut from the real Demo 1 take.

Beat sheet (t · beat · what moves · what carries):
 0.0  card   "Your code crashed. Twice."            type lands       → the crash is why the next shot exists
 1.2  shot A student keeps typing; hint is held     slow push-in     → the held hint is the subject
 3.6  card   "It waited until you paused."  (0.7 s) cut on the pause → the pause is what releases the card
 4.3  shot B the offer card appears                 push-in          → the offer leads to what it explains
 5.9  card   "Then it showed its work."             (1.1 s)
 7.0  shot C trace lands on i = 5, out of range     tight push-in, hold to read
10.0  end    wordmark + one-line claim               (2.4 s hold)
Shot lengths 0.7–3.0 s (4.3×). Look: the product's own colours (navy, blue, red).
"""

import asyncio
import os
import subprocess

from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
SRC = os.path.join(OUT, "demo1_2560.mp4")
W, H, FPS = 1920, 1080, 30

CARD_HTML = """<!doctype html><html><head><style>
html,body{margin:0;width:1920px;height:1080px;background:#0b1222;overflow:hidden}
.wrap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
  font-family:-apple-system,BlinkMacSystemFont,'SF Pro Display',Inter,sans-serif;color:#f8fafc;text-align:center}
h1{margin:0;font-size:{size}px;font-weight:750;letter-spacing:-0.02em;line-height:1.08;max-width:1500px}
h1 em{font-style:normal;color:{accent}}
p{margin:28px 0 0;font-size:34px;color:#94a3b8;font-weight:500}
.mark{display:flex;align-items:center;gap:26px;margin-bottom:34px}
.logo{width:96px;height:96px;border-radius:22px;background:#2563eb;display:flex;align-items:center;justify-content:center;
  font:700 40px ui-monospace,Menlo,monospace;color:#fff}
.name{font-size:84px;font-weight:800;letter-spacing:-0.03em}
</style></head><body><div class="wrap">{body}</div></body></html>"""

CARDS = {
    "c1": dict(size=96, accent="#f87171", body="<h1>Your code crashed. <em>Twice.</em></h1>"),
    "c2": dict(size=96, accent="#93c5fd", body="<h1>It waited until <em>you paused.</em></h1>"),
    "c3": dict(size=96, accent="#86efac", body="<h1>Then it showed <em>its work.</em></h1>"),
    "end": dict(size=60, accent="#93c5fd", body=(
        '<div class="mark"><div class="logo">&lt;/&gt;</div><div class="name">MindTheBug</div></div>'
        "<h1>AI help that <em>waits for you</em>, and <em>shows its work</em>.</h1>"
        "<p>CSCI 599 · Intelligent User Interactions</p>")),
}

# (name, kind, seconds, source start, crop box in 2560×1440 source, push-in fraction)
CUT = [
    ("c1", "card", 1.2),
    ("a", "shot", 2.4, 5.8, (200, 170, 2240, 1260), 0.06),
    ("c2", "card", 0.7),
    ("b", "shot", 1.6, 10.9, (940, 170, 1600, 900), 0.05),
    ("c3", "card", 1.1),
    ("c", "shot", 3.0, 30.4, (1550, 530, 1000, 563), 0.07),
    ("end", "card", 2.4),
]


async def render_cards():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": W, "height": H})
        for name, spec in CARDS.items():
            html = CARD_HTML
            for key, value in spec.items():
                html = html.replace("{" + key + "}", str(value))
            await page.set_content(html)
            await page.screenshot(path=os.path.join(OUT, f"teaser_{name}.png"))
        await browser.close()


def segment(item, path):
    if item[1] == "card":
        name, _, dur = item
        png = os.path.join(OUT, f"teaser_{name}.png")
        # A slow settle (scale 1.03 → 1.0) so cards are not dead stills.
        vf = (f"scale={W*2}:{H*2},zoompan=z='1.03-0.03*on/{int(dur*FPS)}':"
              f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={int(dur*FPS)}:s={W}x{H}:fps={FPS}")
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-loop", "1", "-i", png, "-vf", vf,
               "-t", f"{dur}", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", path]
    else:
        name, _, dur, start, (x, y, w, h), push = item
        n = int(dur * FPS)
        # Crop the region, then push in by `push` over the shot (an operated camera, not a jump).
        vf = (f"crop={w}:{h}:{x}:{y},scale={W*2}:{H*2}:flags=lanczos,"
              f"zoompan=z='1+{push}*on/{n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
              f"d=1:s={W}x{H}:fps={FPS}")
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{start}", "-t", f"{dur}", "-i", SRC,
               "-vf", vf, "-frames:v", str(n), "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", path]
    subprocess.run(cmd, check=True)


def main():
    asyncio.run(render_cards())
    parts = []
    for item in CUT:
        path = os.path.join(OUT, f"teaser_part_{item[0]}.mp4")
        segment(item, path)
        parts.append(path)
    lst = os.path.join(OUT, "teaser_list.txt")
    with open(lst, "w") as fh:
        fh.writelines(f"file '{p}'\n" for p in parts)
    out = os.path.join(OUT, "teaser.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
                    "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-r", str(FPS),
                    "-movflags", "+faststart", out], check=True)
    print("teaser →", out)


if __name__ == "__main__":
    main()
