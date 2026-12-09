"""Generate per-volume shareable pages, 1-page Letter PDFs, and 1200x630 LinkedIn OG thumbnails
for every InSTALLments by NicCarroll.org volume in public/brief.json.

Outputs for each volume (for example, Vol 50, 2026 -> slug 'vol-50'):
  - public/installments/vol-50.html     (shareable page with custom OG image + Download PDF)
  - public/installments/vol-50.pdf      (1-page Letter PDF ready to upload to LinkedIn)
  - public/installments/og-vol-50.jpg   (1200x630 LinkedIn preview thumbnail)
  - public/assets/og/installments.jpg   (default OG image for /installments.html)

Run: python3 scripts/build-installment-assets.py
"""
from __future__ import annotations

import functools
import html
import http.server
import json
import pathlib
import re
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
BRIEF_PATH = PUBLIC / "brief.json"
OUT_DIR = PUBLIC / "installments"
OG_DIR = PUBLIC / "assets" / "og"
CHROME = shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")


def vol_slug(ed: dict) -> str:
    m = re.search(r"vol\s*(\d+)", str(ed.get("vol", "")), re.I)
    if m:
        return f"vol-{m.group(1)}"
    return re.sub(r"[^a-z0-9]+", "-", str(ed.get("id", "edition")).lower()).strip("-")


def render_volume_page(ed: dict, slug: str) -> str:
    vol = html.escape(str(ed.get("vol", "Weekly Edition")))
    tag = html.escape(str(ed.get("editionTag", "")))
    cat = html.escape(str(ed.get("category", "K12 and Higher Ed")))
    summary = html.escape(str(ed.get("summary", "Weekly one page IT and EdTech poster from NicCarroll.org.")))
    title = f"InSTALLments {vol} · Nic Carroll"
    page_url = f"https://niccarroll.org/installments/{slug}.html"
    og_url = f"https://niccarroll.org/installments/og-{slug}.jpg"
    pdf_file = f"{slug}.pdf"
    ed_json = json.dumps(ed, ensure_ascii=False).replace("</", "<\\/")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title}</title>
<meta name="description" content="{summary}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Nic Carroll">
<meta property="og:title" content="InSTALLments by NicCarroll.org · {vol} ({tag})">
<meta property="og:description" content="{summary}">
<meta property="og:url" content="{page_url}">
<meta property="og:image" content="{og_url}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="InSTALLments by NicCarroll.org {vol} poster preview">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="{og_url}">
<link rel="canonical" href="{page_url}">
<link rel="icon" href="/brand/favicon.ico" sizes="32x32">
<link rel="icon" href="/brand/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/schemes.css">
<script src="/schemes.js"></script>
<script src="/sitebar.js" defer></script>
<script src="/track.js" defer></script>
<script src="/installments-kit.js?v=20261209c"></script>
<style>
  @font-face {{ font-family: "Bricolage"; src: url("/fonts/bricolage-grotesque-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 200 800; font-display: swap; }}
  @font-face {{ font-family: "Public Sans"; src: url("/fonts/public-sans-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 100 900; font-display: swap; }}
  :root {{ --surface: #ffffff; --ink: #0f1c2e; --ink-soft: #4d5b6e; --line: #d9e0e9; --display: "Bricolage", "Arial Narrow", sans-serif; --body: "Public Sans", system-ui, sans-serif; }}
  * {{ box-sizing: border-box; }}
  body {{ margin: 0; background: var(--paper); color: var(--ink); font: 400 16.5px/1.6 var(--body); -webkit-font-smoothing: antialiased; }}
  .wrap {{ width: min(980px, 100% - 36px); margin-inline: auto; }}
  .hero-strip {{ background: linear-gradient(150deg, var(--night) 0%, var(--night-2) 65%, var(--night-3) 100%); color: #fff; padding: 34px 0 28px; border-bottom: 4px solid var(--accent-fill); }}
  .eyebrow {{ display: inline-flex; gap: 10px; align-items: center; font: 700 12px/1 var(--body); letter-spacing: .12em; text-transform: uppercase; color: var(--amber); margin: 0 0 10px; }}
  .hero-strip h1 {{ font: 700 clamp(1.65rem, 3.6vw, 2.5rem)/1.12 var(--display); margin: 0 0 10px; letter-spacing: -.02em; }}
  .hero-strip p {{ margin: 0 0 20px; color: #d6e3f2; max-width: 68ch; font-size: 16px; }}
  .actions {{ display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }}
  .btn {{ display: inline-flex; align-items: center; gap: 8px; padding: 11px 18px; border-radius: 999px; font: 600 14.5px/1 var(--body); text-decoration: none; border: 1.5px solid rgba(255,255,255,.32); color: #fff; background: transparent; cursor: pointer; }}
  .btn:hover {{ background: rgba(255,255,255,.12); }}
  .btn.fill {{ background: var(--accent-fill); color: var(--on-accent); border-color: transparent; }}
  .btn.fill:hover {{ background: var(--accent-fill-hover); }}
  main {{ padding: 30px 0 72px; }}
  .poster-stage {{ display: flex; justify-content: center; }}
  .poster-stage > .inst-poster {{ flex: none; }}
  @media print {{ .poster-stage > .inst-poster {{ zoom: 1 !important; transform: none !important; margin: 0 !important; }} }}
  @page {{ size: letter portrait; margin: .2in; }}
  @media print {{
    #nc-sitebar, .hero-strip {{ display: none !important; }}
    body {{ background: #fff; }}
    main {{ padding: 0; }}
    .wrap {{ width: 100%; margin: 0; }}
    .inst-poster {{ width: 100% !important; min-height: 10.4in !important; box-shadow: none !important; border: none !important; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }}
  }}
</style>
</head>
<body>
<header class="hero-strip">
  <div class="wrap">
    <p class="eyebrow">InSTALLments by NicCarroll.org · {cat} · {tag}</p>
    <h1>{vol}: Printable Weekly IT and EdTech One Pager</h1>
    <p>{summary}</p>
    <div class="actions">
      <a class="btn fill" href="{pdf_file}" download="InSTALLments_{slug}_NicCarroll.pdf" data-track-id="pdf_{slug}" data-track-label="InSTALLments {vol} PDF">Download 1 Page PDF</a>
      <button type="button" class="btn" id="btn-print">Print Poster</button>
      <a class="btn" href="/installments.html#builder">Customize With Your Brand</a>
      <a class="btn" href="/installments.html">View All 12 Editions</a>
    </div>
  </div>
</header>
<main class="wrap">
  <div class="poster-stage" id="mount"></div>
</main>
<script>
(function () {{
  var edition = {ed_json};
  if (window.InstallmentsKit) {{
    window.InstallmentsKit.injectPosterStyles();
    document.getElementById("mount").innerHTML = window.InstallmentsKit.renderPosterHTML(edition);
  }}
  /* Phones: shrink the full letter size poster to the screen width instead of squeezing and clipping it. */
  function fitPoster() {{ var m = document.getElementById("mount"), p = m && m.querySelector(".inst-poster"); if (!p) return; var w = m.clientWidth; if (window.InstallmentsKit && window.InstallmentsKit.fitPoster) window.InstallmentsKit.fitPoster(p, w); }}
  fitPoster(); window.addEventListener("resize", fitPoster); window.addEventListener("load", fitPoster); window.addEventListener("orientationchange", fitPoster); if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitPoster);
  document.getElementById("btn-print").addEventListener("click", function () {{ window.print(); }});
}})();
</script>
</body>
</html>
"""


def render_print_html(ed: dict) -> str:
    ed_json = json.dumps(ed, ensure_ascii=False).replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<script src="/installments-kit.js?v=20261209c"></script>
<style>
  @font-face {{ font-family: "Bricolage"; src: url("/fonts/bricolage-grotesque-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 200 800; }}
  @font-face {{ font-family: "Public Sans"; src: url("/fonts/public-sans-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 100 900; }}
  @page {{ size: letter portrait; margin: 0.18in; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #ffffff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
  #mount {{ width: 780px; margin: 0 auto; transform-origin: top center; }}
  .inst-poster {{ width: 100% !important; max-width: 100% !important; min-height: 0 !important; box-shadow: none !important; border-radius: 10px !important; }}
</style>
</head>
<body>
<div id="mount"></div>
<script>
  var edition = {ed_json};
  window.InstallmentsKit.injectPosterStyles();
  var mount = document.getElementById("mount");
  mount.innerHTML = window.InstallmentsKit.renderPosterHTML(edition);
  // Fit the poster onto exactly one Letter page (printable area about 1020px tall at 96 dpi).
  var maxH = 1010;
  var h = mount.scrollHeight;
  if (h > maxH) {{ mount.style.zoom = (maxH / h).toFixed(4); }}
</script>
</body>
</html>
"""


def render_og_html(ed: dict) -> str:
    vol = html.escape(str(ed.get("vol", "Weekly Edition")))
    tag = html.escape(str(ed.get("editionTag", "")))
    cat = html.escape(str(ed.get("category", "K12 and Higher Ed")))
    hl = ed.get("highlights") or []
    bullets = "".join(f"<li>{html.escape(str(h))}</li>" for h in hl[:3])
    ed_json = json.dumps(ed, ensure_ascii=False).replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<script src="/installments-kit.js?v=20261209c"></script>
<style>
  @font-face {{ font-family: "Bricolage"; src: url("/fonts/bricolage-grotesque-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 200 800; }}
  @font-face {{ font-family: "Public Sans"; src: url("/fonts/public-sans-latin-wght-normal.woff2") format("woff2-variations"); font-weight: 100 900; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; width: 1200px; height: 630px; overflow: hidden; background: linear-gradient(135deg, #0c1a2e 0%, #13263f 60%, #1c3354 100%); color: #ffffff; font-family: "Public Sans", system-ui, sans-serif; }}
  .canvas {{ width: 1200px; height: 630px; display: grid; grid-template-columns: 640px 560px; padding: 44px 48px 44px 56px; gap: 24px; position: relative; }}
  .left {{ display: flex; flex-direction: column; justify-content: space-between; z-index: 2; }}
  .brand {{ display: flex; align-items: center; gap: 14px; }}
  .brand svg {{ width: 46px; height: 46px; }}
  .brand span {{ font: 700 22px/1 "Bricolage", sans-serif; letter-spacing: -.02em; }}
  .brand small {{ display: block; font: 600 13px/1.2 "Public Sans", sans-serif; color: #f2b43c; letter-spacing: .1em; text-transform: uppercase; margin-top: 4px; }}
  .badges {{ display: flex; gap: 10px; margin-top: 26px; }}
  .badge {{ padding: 7px 14px; border-radius: 999px; font: 700 14px/1 "Public Sans", sans-serif; letter-spacing: .06em; text-transform: uppercase; }}
  .badge.amber {{ background: #f2b43c; color: #0c1a2e; }}
  .badge.soft {{ background: rgba(255,255,255,.12); color: #e4eef8; border: 1px solid rgba(255,255,255,.22); }}
  h1 {{ font: 700 44px/1.08 "Bricolage", sans-serif; letter-spacing: -.025em; margin: 18px 0 10px; }}
  h1 em {{ font-style: normal; color: #f2b43c; }}
  .sub {{ font: 500 18px/1.4 "Public Sans", sans-serif; color: #8fb8de; margin: 0 0 18px; }}
  ul {{ margin: 0; padding: 0 0 0 20px; display: grid; gap: 9px; font: 500 16.5px/1.38 "Public Sans", sans-serif; color: #eaf2fb; }}
  ul li::marker {{ color: #f2b43c; }}
  .foot {{ font: 600 16px/1 "Public Sans", sans-serif; color: #f2b43c; letter-spacing: .02em; }}
  .right {{ position: relative; display: block; }}
  .poster-wrap {{ position: absolute; top: 6px; left: 14px; width: 816px; transform: scale(0.5); transform-origin: top left; border-radius: 18px; overflow: hidden; box-shadow: 0 26px 60px rgba(0,0,0,.55), 0 0 0 2px rgba(255,255,255,.18); background: #fff; }}
</style>
</head>
<body>
<div class="canvas">
  <div class="left">
    <div>
      <div class="brand">
        <svg viewBox="0 0 120 120"><g transform="translate(8 12) scale(.86)" fill="none" stroke-linecap="round"><path stroke="#f2b43c" transform="translate(2 2)" stroke-width="5" d="M104 22 C70 6 22 40 14 88 C11 108 30 112 48 104 C66 96 80 84 90 70"/><path stroke="#ffffff" transform="translate(6 8) scale(.9)" stroke-width="7" stroke-linejoin="miter" stroke-miterlimit="12" d="M20 88 C40 76 56 52 64 24 L58 94 C64 62 80 32 100 10"/></g></svg>
        <div><span>NicCarroll.org</span><small>Weekly Printable IT One Pager</small></div>
      </div>
      <div class="badges">
        <span class="badge amber">{vol}</span>
        <span class="badge soft">{cat}</span>
      </div>
      <h1>InSTALLments <em>Weekly Brief</em></h1>
      <p class="sub">{tag}</p>
      <ul>{bullets}</ul>
    </div>
    <div class="foot">Download Free PDF or Customize at niccarroll.org/installments.html</div>
  </div>
  <div class="right">
    <div class="poster-wrap" id="mount"></div>
  </div>
</div>
<script>
  var edition = {ed_json};
  window.InstallmentsKit.injectPosterStyles();
  document.getElementById("mount").innerHTML = window.InstallmentsKit.renderPosterHTML(edition);
</script>
</body>
</html>
"""


def main() -> int:
    if not CHROME:
        print("FAIL google-chrome or chromium not found", file=sys.stderr)
        return 1
    brief = json.loads(BRIEF_PATH.read_text(encoding="utf-8"))
    editions = brief.get("installmentArchive") or []
    if not editions:
        print("FAIL no installmentArchive in brief.json", file=sys.stderr)
        return 1

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OG_DIR.mkdir(parents=True, exist_ok=True)

    # Start lightweight local HTTP server serving public/ so /fonts, /installments-kit.js, etc. load cleanly
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(PUBLIC))
    class QuietServer(socketserver.TCPServer):
        allow_reuse_address = True
    httpd = QuietServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()

    tmp_dir = PUBLIC / "_tmp_render"
    tmp_dir.mkdir(exist_ok=True)

    try:
        missing_only = "--missing-only" in sys.argv
        for idx, ed in enumerate(editions):
            slug = vol_slug(ed)
            if missing_only and all((OUT_DIR / f).exists() for f in (f"{slug}.html", f"{slug}.pdf", f"og-{slug}.jpg", f"poster-{slug}.jpg")):
                if idx == 0:
                    shutil.copy2(OUT_DIR / f"og-{slug}.jpg", OG_DIR / "installments.jpg")
                print(f"skip {slug}: assets already exist")
                continue
            # 1. Write public shareable HTML page
            (OUT_DIR / f"{slug}.html").write_text(render_volume_page(ed, slug), encoding="utf-8")

            # 2. Write temp print HTML and render 1-page Letter PDF via headless Chrome
            print_tmp = tmp_dir / f"print-{slug}.html"
            print_tmp.write_text(render_print_html(ed), encoding="utf-8")
            pdf_out = OUT_DIR / f"{slug}.pdf"
            subprocess.run([
                CHROME, "--headless=new", "--no-sandbox", "--disable-gpu",
                "--print-to-pdf-no-header", "--virtual-time-budget=3000",
                f"--print-to-pdf={pdf_out}",
                f"http://127.0.0.1:{port}/_tmp_render/print-{slug}.html",
            ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

            # 2b. Portrait poster image (used as the on site preview picture)
            poster_png = tmp_dir / f"poster-{slug}.png"
            poster_jpg = OUT_DIR / f"poster-{slug}.jpg"
            subprocess.run([
                CHROME, "--headless=new", "--no-sandbox", "--disable-gpu",
                "--window-size=816,1056", "--hide-scrollbars", "--virtual-time-budget=3000",
                f"--screenshot={poster_png}",
                f"http://127.0.0.1:{port}/_tmp_render/print-{slug}.html",
            ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with Image.open(poster_png) as im:
                im.convert("RGB").save(poster_jpg, "JPEG", quality=84, optimize=True)

            # 3. Write temp OG HTML and capture 1200x630 PNG -> compressed JPG
            og_tmp = tmp_dir / f"og-{slug}.html"
            og_tmp.write_text(render_og_html(ed), encoding="utf-8")
            png_out = tmp_dir / f"og-{slug}.png"
            jpg_out = OUT_DIR / f"og-{slug}.jpg"
            subprocess.run([
                CHROME, "--headless=new", "--no-sandbox", "--disable-gpu",
                "--window-size=1200,630", "--hide-scrollbars", "--virtual-time-budget=3000",
                f"--screenshot={png_out}",
                f"http://127.0.0.1:{port}/_tmp_render/og-{slug}.html",
            ], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            with Image.open(png_out) as im:
                im.convert("RGB").save(jpg_out, "JPEG", quality=86, optimize=True)

            if idx == 0:
                shutil.copy2(jpg_out, OG_DIR / "installments.jpg")
            print(f"ok   {slug}: html + pdf ({pdf_out.stat().st_size // 1024} KB) + og jpg ({jpg_out.stat().st_size // 1024} KB)")
    finally:
        httpd.shutdown()
        shutil.rmtree(tmp_dir, ignore_errors=True)

    print(f"done generated {len(editions)} InSTALLment pages, PDFs, and 1200x630 LinkedIn thumbnails")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
