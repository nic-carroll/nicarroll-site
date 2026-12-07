"""Build or verify public/sitemap.xml from HTML pages under public/.
Run: python3 scripts/build-sitemap.py [--check]"""
import html, pathlib, re, sys

BASE = "https://niccarroll.org"
ROOT = pathlib.Path(__file__).resolve().parent.parent / "public"
OUT = ROOT / "sitemap.xml"
SKIP_PREFIXES = ("projects/example/",)
NOINDEX_RE = re.compile(r'<meta\s+[^>]*name=["\']robots["\'][^>]*content=["\'][^"\']*noindex', re.I)


def collect_urls() -> list[str]:
    paths: set[str] = set()
    for html_file in ROOT.rglob("*.html"):
        rel = html_file.relative_to(ROOT).as_posix()
        if any(rel.startswith(p) for p in SKIP_PREFIXES):
            continue
        head = html_file.read_text(encoding="utf-8", errors="ignore")[:4096]
        if NOINDEX_RE.search(head):
            continue
        if rel == "index.html":
            paths.add("/")
        elif rel.endswith("/index.html"):
            paths.add("/" + rel[: -len("index.html")])
        else:
            paths.add("/" + rel)
    ordered = sorted(paths, key=lambda p: (0 if p == "/" else p.rstrip("/").count("/"), p))
    return [BASE + p for p in ordered]


def render_xml(urls: list[str]) -> str:
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for url in urls:
        lines.append(f"  <url><loc>{html.escape(url, quote=True)}</loc></url>")
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def main() -> int:
    urls = collect_urls()
    expected = render_xml(urls)
    if "--check" in sys.argv[1:]:
        if not OUT.exists():
            print("FAIL public/sitemap.xml is missing; run python3 scripts/build-sitemap.py", file=sys.stderr)
            return 1
        actual = OUT.read_text(encoding="utf-8")
        if actual != expected:
            print("FAIL public/sitemap.xml is out of date; run python3 scripts/build-sitemap.py", file=sys.stderr)
            return 1
        print(f"ok   sitemap.xml ({len(urls)} URLs)")
        return 0
    OUT.write_text(expected, encoding="utf-8")
    print(f"wrote {OUT} ({len(urls)} URLs)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
