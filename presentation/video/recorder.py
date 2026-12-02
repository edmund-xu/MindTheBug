"""Real-time demo recorder for MindTheBug (after onetake's record_footage.py).

Drives the real app with Playwright, captures crisp frames through the
Chrome DevTools screencast (2x pixel density), draws the cursor and clicks
back in (the viewer must see the cause), shows a caption pill, and marks
AI waits so the editor can fast-forward them with an honest on-screen label.

Usage: python3 recorder.py demo1|demo2|all  [--url http://localhost:5179/]
Writes out/<name>.mp4 plus out/<name>.frames.json (timestamps, speed segments).
"""

import argparse
import asyncio
import base64
import json
import math
import os
import shutil
import subprocess
import time

from playwright.async_api import async_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")

VIEW_W, VIEW_H, DPR = 1280, 720, 2
OUT_W, OUT_H, FPS = 1920, 1080, 30
AI_SPEEDUP = 6.0

OVERLAY_JS = r"""
(() => {
  if (document.getElementById('__demo_cursor')) return;
  const style = document.createElement('style');
  style.textContent = `
    #__demo_cursor{position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483646;
      pointer-events:none;transform:translate(-3px,-2px);transition:none}
    #__demo_cursor svg{filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}
    .__demo_ripple{position:fixed;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;
      border:3px solid rgba(37,99,235,.85);z-index:2147483645;pointer-events:none;
      animation:__rip .5s ease-out forwards}
    @keyframes __rip{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}
    #__demo_caption{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);
      max-width:860px;padding:10px 20px;border-radius:12px;background:rgba(15,23,42,.92);
      color:#f8fafc;font:600 17px/1.35 Inter,-apple-system,BlinkMacSystemFont,sans-serif;
      text-align:center;z-index:2147483647;box-shadow:0 8px 30px rgba(0,0,0,.35);
      pointer-events:none;display:none}
    #__demo_caption .k{display:block;margin-bottom:2px;color:#93c5fd;font-size:12px;
      letter-spacing:.06em;text-transform:uppercase}
    #__demo_caption.fast{background:rgba(30,41,59,.92);color:#fde68a}
    body{padding-bottom:84px}
  `;
  document.head.appendChild(style);
  const c = document.createElement('div');
  c.id = '__demo_cursor';
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13.2 19.3 L10.3 12.9 L16.5 12.9 Z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.body.appendChild(c);
  const cap = document.createElement('div');
  cap.id = '__demo_caption';
  document.body.appendChild(cap);
  document.addEventListener('mousemove', e => {
    c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px';
  }, true);
  document.addEventListener('mousedown', e => {
    const r = document.createElement('div'); r.className = '__demo_ripple';
    r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    document.body.appendChild(r); setTimeout(() => r.remove(), 600);
  }, true);
  window.__caption = (kicker, text, fast) => {
    if (!text) { cap.style.display = 'none'; return; }
    cap.className = fast ? 'fast' : '';
    cap.innerHTML = (kicker ? '<span class="k">' + kicker + '</span>' : '') + text;
    cap.style.display = 'block';
  };
})();
"""


class Take:
    """One recorded take: frames from the screencast plus edit marks."""

    def __init__(self, page, cdp, name):
        self.page, self.cdp, self.name = page, cdp, name
        self.frames = []
        self.fast = []          # [(t0, t1)] spans to fast-forward
        self.dir = os.path.join(OUT, f"frames_{name}")
        shutil.rmtree(self.dir, ignore_errors=True)
        os.makedirs(self.dir)
        self.mouse = (VIEW_W / 2, VIEW_H / 2)
        self.kicker = ""

    async def start(self):
        self.cdp.on("Page.screencastFrame", self._on_frame)
        await self.cdp.send("Page.startScreencast", {
            "format": "jpeg", "quality": 92,
            "maxWidth": VIEW_W * DPR, "maxHeight": VIEW_H * DPR,
            "everyNthFrame": 1,
        })

    def _on_frame(self, params):
        ts = params["metadata"]["timestamp"]
        path = os.path.join(self.dir, f"{len(self.frames):05d}.jpg")
        with open(path, "wb") as fh:
            fh.write(base64.b64decode(params["data"]))
        self.frames.append((ts, path))
        asyncio.ensure_future(
            self.cdp.send("Page.screencastFrameAck", {"sessionId": params["sessionId"]})
        )

    async def stop(self):
        await self.cdp.send("Page.stopScreencast")

    # ---- helpers the scripts use ----

    async def caption(self, text, kicker=None, fast=False):
        await self.page.evaluate(
            "([k,t,f]) => window.__caption(k,t,f)",
            [self.kicker if kicker is None else kicker, text, fast],
        )

    async def hold(self, ms):
        await self.page.wait_for_timeout(ms)

    async def move(self, x, y, ms=550):
        x0, y0 = self.mouse
        steps = max(8, int(ms / 16))
        t0 = time.time()
        for i in range(1, steps + 1):
            k = i / steps
            k = 0.5 - 0.5 * math.cos(math.pi * k)       # sine in-out
            await self.page.mouse.move(x0 + (x - x0) * k, y0 + (y - y0) * k)
            lag = t0 + ms / 1000 * i / steps - time.time()
            if lag > 0:
                await asyncio.sleep(lag)
        self.mouse = (x, y)

    async def point(self, locator, ms=550, dx=0.5, dy=0.5):
        await locator.scroll_into_view_if_needed()
        box = await locator.bounding_box()
        await self.move(box["x"] + box["width"] * dx, box["y"] + box["height"] * dy, ms)

    async def click(self, locator, ms=550, pause=180):
        await self.point(locator, ms)
        await self.hold(pause)
        await self.page.mouse.down()
        await self.hold(70)
        await self.page.mouse.up()

    async def type(self, text, delay=55):
        await self.page.keyboard.type(text, delay=delay)

    async def scroll_to(self, locator, block="center"):
        await locator.evaluate(
            f"el => el.scrollIntoView({{behavior:'smooth', block:'{block}'}})"
        )
        await self.hold(700)

    async def ai_wait(self, wait_coro, label="AI is responding"):
        """Fast-forward a model wait, saying so on screen."""
        await self.caption(f"⏩ {label} · sped up {AI_SPEEDUP:g}×", fast=True)
        t0 = time.time()
        await wait_coro
        self.fast.append((t0, time.time()))

    # ---- assembly ----

    def assemble(self, out_mp4):
        """Frames → constant 30 fps MP4, fast spans divided by AI_SPEEDUP."""
        if not self.frames:
            raise RuntimeError("no frames captured")
        wall = time.time()
        # Screencast timestamps are wall-clock seconds.
        marks = []
        for i, (ts, path) in enumerate(self.frames):
            nxt = self.frames[i + 1][0] if i + 1 < len(self.frames) else ts + 1.2
            dur = max(0.0, nxt - ts)
            for f0, f1 in self.fast:
                overlap = max(0.0, min(nxt, f1) - max(ts, f0))
                dur -= overlap * (1 - 1 / AI_SPEEDUP)
            marks.append((path, max(dur, 0.001)))
        lst = os.path.join(self.dir, "list.ffconcat")
        with open(lst, "w") as fh:
            fh.write("ffconcat version 1.0\n")
            for path, dur in marks:
                fh.write(f"file '{os.path.basename(path)}'\nduration {dur:.4f}\n")
            fh.write(f"file '{os.path.basename(marks[-1][0])}'\n")
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst,
            "-vf", f"scale={OUT_W}:{OUT_H}:flags=lanczos,fps={FPS},format=yuv420p",
            "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-movflags", "+faststart",
            out_mp4,
        ], check=True)
        total = sum(d for _, d in marks)
        json.dump({
            "frames": len(marks), "seconds": round(total, 2),
            "fast_spans": [[round(a - self.frames[0][0], 2), round(b - self.frames[0][0], 2)]
                           for a, b in self.fast],
            "speedup": AI_SPEEDUP, "assembled_in": round(time.time() - wall, 1),
        }, open(out_mp4.replace(".mp4", ".frames.json"), "w"), indent=1)
        return total


async def open_take(browser, url, name):
    ctx = await browser.new_context(
        viewport={"width": VIEW_W, "height": VIEW_H},
        device_scale_factor=DPR,
        permissions=["clipboard-read", "clipboard-write"],
    )
    page = await ctx.new_page()
    await page.goto(url, wait_until="load")
    await page.wait_for_selector(".monaco-editor")
    await page.evaluate(OVERLAY_JS)
    # Let the Pyodide worker finish loading so the first Run in
    # the film is not a long download.
    await page.wait_for_timeout(7000)
    cdp = await ctx.new_cdp_session(page)
    take = Take(page, cdp, name)
    return ctx, take


async def wait_output(page, text, absent=None, timeout=90000):
    await page.wait_for_function(
        """([t, a]) => { const o = document.querySelector('.output-console').innerText;
            return o.includes(t) && !o.startsWith('Running') && (!a || !o.includes(a)); }""",
        arg=[text, absent], timeout=timeout,
    )


async def main():
    from demos import DEMOS

    ap = argparse.ArgumentParser()
    ap.add_argument("which", choices=[*DEMOS.keys(), "all"])
    ap.add_argument("--url", default="http://localhost:5179/")
    args = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    names = list(DEMOS) if args.which == "all" else [args.which]
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=["--force-device-scale-factor=2"])
        for name in names:
            ctx, take = await open_take(browser, args.url, name)
            await take.start()
            await DEMOS[name](take)
            await take.stop()
            await ctx.close()
            out = os.path.join(OUT, f"{name}.mp4")
            seconds = take.assemble(out)
            print(f"{name}: {seconds:.1f}s → {out}", flush=True)
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
