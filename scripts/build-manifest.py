"""Build or verify public/authenticity.json with SHA-256 checksums for downloadable works.

Run:
    python3 scripts/build-manifest.py          # regenerate public/authenticity.json
    python3 scripts/build-manifest.py --check  # fail if out of date
"""
from __future__ import annotations

import hashlib
import json
import pathlib
import sys

BASE = "https://niccarroll.org"
ROOT = pathlib.Path(__file__).resolve().parent.parent / "public"
OUT = ROOT / "authenticity.json"
OUT_ROOT = ROOT / "authenticity.sha384"

# Include downloadable works and official brand assets, skipping generated manifest/stats.
INCLUDE_GLOBS = (
    "Nic_Carroll_Resume.pdf",
    "resume.json",
    "k12-code/*.txt",
    "agents/**/*",
    "brand/*.svg",
    "brand/*.png",
    "brand/*.ico",
    "assets/resume/*.pdf",
    "installments/*.html",
)


def hash_file(path: pathlib.Path) -> tuple[str, str]:
    h384 = hashlib.sha384()
    h256 = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h384.update(chunk)
            h256.update(chunk)
    return h384.hexdigest(), h256.hexdigest()


def collect_entries() -> list[dict]:
    seen: set[str] = set()
    files: list[pathlib.Path] = []
    for pattern in INCLUDE_GLOBS:
        for p in ROOT.glob(pattern):
            if not p.is_file():
                continue
            rel = p.relative_to(ROOT).as_posix()
            if rel in seen:
                continue
            seen.add(rel)
            files.append(p)
    entries = []
    for p in sorted(files, key=lambda item: item.relative_to(ROOT).as_posix()):
        rel = p.relative_to(ROOT).as_posix()
        digest384, digest256 = hash_file(p)
        entries.append(
            {
                "path": "/" + rel,
                "sha384": digest384,
                "sha256": digest256,
                "bytes": p.stat().st_size,
            }
        )
    return entries


def build_manifest() -> dict:
    entries = collect_entries()
    canonical = "\n".join(f"{e['sha384']}  {e['sha256']}  {e['path']}" for e in entries)
    fingerprint = hashlib.sha384(canonical.encode("utf-8")).hexdigest()
    return {
        "schema": "niccarroll-authenticity/v2",
        "issuer": "Nic Carroll",
        "domain": BASE,
        "watermark": "Original work by Nic Carroll (niccarroll.org)",
        "verifyUrl": f"{BASE}/verify.html",
        "algorithm": "SHA-384",
        "algorithms": ["SHA-384", "SHA-256"],
        "fingerprint": fingerprint,
        "count": len(entries),
        "files": entries,
    }


def main() -> int:
    manifest = build_manifest()
    expected = json.dumps(manifest, indent=2) + "\n"
    expected_root = f"{manifest['fingerprint']}  authenticity.json\n"
    if "--check" in sys.argv[1:]:
        if not OUT.exists() or not OUT_ROOT.exists():
            print(
                "FAIL public/authenticity.json or authenticity.sha384 is missing; run python3 scripts/build-manifest.py",
                file=sys.stderr,
            )
            return 1
        actual = OUT.read_text(encoding="utf-8")
        actual_root = OUT_ROOT.read_text(encoding="utf-8")
        if actual != expected or actual_root != expected_root:
            print(
                "FAIL public/authenticity.json or authenticity.sha384 is out of date; run python3 scripts/build-manifest.py",
                file=sys.stderr,
            )
            return 1
        print(f"ok   authenticity.json ({manifest['count']} files, fingerprint {manifest['fingerprint'][:12]})")
        return 0
    OUT.write_text(expected, encoding="utf-8")
    OUT_ROOT.write_text(expected_root, encoding="utf-8")
    print(f"wrote {OUT} ({manifest['count']} files, fingerprint {manifest['fingerprint'][:12]})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
