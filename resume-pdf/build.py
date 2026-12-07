"""Render all 7 resume PDFs, page preview JPGs, and showcase card JPGs.
Run: python3 resume-pdf/build.py [chromium_executable_path]"""
import asyncio
import base64
import io
import json
import pathlib
import shutil
import sys

from PIL import Image
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
PUBLIC = HERE.parent / "public"
RESUMES_DIR = PUBLIC / "assets" / "resumes"
PREVIEW_DIR = RESUMES_DIR / "preview"
SHOWCASE_DIR = PUBLIC / "assets" / "showcase"

EXPECTED_PAGES = {
    "navy": 2,
    "modern": 2,
    "executive": 3,
    "patriot": 3,
    "graphite": 4,
    "terminal": 4,
    "plain": 4,
}

FILE_NAMES = {
    "navy": "Nic_Carroll_Resume_Navy.pdf",
    "modern": "Nic_Carroll_Resume_Modern.pdf",
    "executive": "Nic_Carroll_Resume_Executive.pdf",
    "patriot": "Nic_Carroll_Resume_Patriot.pdf",
    "graphite": "Nic_Carroll_Resume_Graphite.pdf",
    "terminal": "Nic_Carroll_Resume_Terminal.pdf",
    "plain": "Nic_Carroll_Resume_ATS_Plain.pdf",
}


def load_photo_data_uri() -> str:
    raw = (HERE / "photo.jpg").read_bytes()
    return "data:image/jpeg;base64," + base64.b64encode(raw).decode("ascii")


def build_site_resume_payload(photo_uri: str) -> dict:
    site = json.loads((PUBLIC / "resume.json").read_text(encoding="utf-8"))
    experience = []
    for role in site.get("experience", []):
        bullets = []
        for b in role.get("bullets", []):
            if isinstance(b, str):
                bullets.append({"heading": "", "text": b})
            elif isinstance(b, dict) and b.get("t"):
                bullets.append({"heading": b.get("h", ""), "text": b["t"]})
        experience.append({
            "title": role.get("title", ""),
            "org": role.get("org", ""),
            "place": role.get("place", ""),
            "dates": role.get("dates", ""),
            "blurb": role.get("blurb", ""),
            "bullets": bullets,
        })
    return {
        "header": {
            "name": site.get("name", ""),
            "credentials": site.get("credentials", ""),
            "headline": site.get("headline", ""),
            "phone": site.get("phone", ""),
            "email": site.get("email", ""),
            "linkedin": site.get("linkedin", ""),
            "site": site.get("site", "https://niccarroll.org"),
            "location": site.get("location", ""),
            "photo": photo_uri,
        },
        "summary": site.get("summary", ""),
        "experience": experience,
        "competencies": site.get("competencies", []),
        "skills": site.get("skills", []),
        "certifications": site.get("certifications", []),
        "education": site.get("education", []),
        "boards": site.get("boards", []),
    }


def convert_concise_payload(raw_r: dict, photo_uri: str) -> dict:
    name_parts = [p.strip() for p in raw_r["name"].split(",", 1)]
    return {
        "header": {
            "name": name_parts[0],
            "credentials": name_parts[1] if len(name_parts) > 1 else "",
            "headline": raw_r["tagline"],
            "phone": raw_r["phone"],
            "email": raw_r["email"],
            "linkedin": raw_r["linkedin"],
            "site": raw_r["site"],
            "location": raw_r["location"],
            "photo": photo_uri,
        },
        "summary": raw_r["summary"],
        "experience": [
            {
                "title": j["title"],
                "org": j["org"],
                "place": j["place"],
                "dates": j["dates"],
                "blurb": j["blurb"],
                "bullets": [{"heading": "", "text": t} for t in j["bullets"]],
            }
            for j in raw_r["jobs"]
        ],
        "competencies": [c[1] for c in raw_r["competencies"]],
        "education": [
            {"degree": e[0], "school": e[1], "place": e[2]}
            for e in raw_r["education"]
        ],
        "skills": raw_r["skills"],
        "certifications": [
            {"name": c[0], "issuer": c[1]}
            for c in raw_r["certs"]
        ],
        "boards": [
            {"name": b[0], "org": b[1]}
            for b in raw_r["boards"]
        ],
    }


async def save_page_images(pg, key: str, count: int) -> None:
    for extra in PREVIEW_DIR.glob(f"{key}-*.jpg"):
        try:
            n = int(extra.stem.split("-")[-1])
        except ValueError:
            continue
        if n > count:
            extra.unlink()
    page_els = pg.locator(".page")
    for idx in range(count):
        png_bytes = await page_els.nth(idx).screenshot(type="png")
        with Image.open(io.BytesIO(png_bytes)) as im:
            rgb = im.convert("RGB")
            prev = rgb.resize((850, 1100), Image.Resampling.LANCZOS)
            prev.save(PREVIEW_DIR / f"{key}-{idx + 1}.jpg", format="JPEG", quality=88, optimize=True)
            if idx == 0:
                card = rgb.resize((935, 1210), Image.Resampling.LANCZOS)
                card.save(SHOWCASE_DIR / f"resume-{key}.jpg", format="JPEG", quality=88, optimize=True)


async def main() -> int:
    PREVIEW_DIR.mkdir(parents=True, exist_ok=True)
    SHOWCASE_DIR.mkdir(parents=True, exist_ok=True)
    photo_uri = load_photo_data_uri()
    site_payload = build_site_resume_payload(photo_uri)

    launch_opts = {"args": ["--no-sandbox", "--disable-dev-shm-usage"]}
    if len(sys.argv) > 1:
        launch_opts["executable_path"] = sys.argv[1]

    async with async_playwright() as p:
        browser = await p.chromium.launch(**launch_opts)
        context = await browser.new_context(
            viewport={"width": 816, "height": 1056},
            device_scale_factor=2,
        )
        pg = await context.new_page()

        # 1. Primary Navy resume from resume.html
        await pg.goto((HERE / "resume.html").as_uri(), wait_until="load")
        await pg.wait_for_selector("body[data-ready='1']")
        navy_pages = int(await pg.evaluate("Number(document.body.dataset.pages)"))
        raw_r = await pg.evaluate("R")
        concise_payload = convert_concise_payload(raw_r, photo_uri)

        navy_out = RESUMES_DIR / FILE_NAMES["navy"]
        await pg.pdf(path=str(navy_out), print_background=True, prefer_css_page_size=True)
        shutil.copyfile(navy_out, PUBLIC / "Nic_Carroll_Resume.pdf")
        await save_page_images(pg, "navy", navy_pages)
        print(f"navy       pages={navy_pages} (expected {EXPECTED_PAGES['navy']}) -> {navy_out.name} + Nic_Carroll_Resume.pdf")
        if navy_pages != EXPECTED_PAGES["navy"]:
            raise RuntimeError(f"navy rendered {navy_pages} pages, expected {EXPECTED_PAGES['navy']}")

        # 2. Remaining 6 styles from styles.html
        await pg.goto((HERE / "styles.html").as_uri(), wait_until="load")
        for key in ("modern", "executive", "patriot", "graphite", "terminal", "plain"):
            payload = concise_payload if key in ("modern", "executive") else site_payload
            pages = int(await pg.evaluate("([s, r]) => window.renderStyle(s, r)", [key, payload]))
            await pg.wait_for_selector("body[data-ready='1']")
            out_pdf = RESUMES_DIR / FILE_NAMES[key]
            await pg.pdf(path=str(out_pdf), print_background=True, prefer_css_page_size=True)
            await save_page_images(pg, key, pages)
            print(f"{key:10} pages={pages} (expected {EXPECTED_PAGES[key]}) -> {out_pdf.name}")
            if pages != EXPECTED_PAGES[key]:
                raise RuntimeError(f"{key} rendered {pages} pages, expected {EXPECTED_PAGES[key]}")

        await browser.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
