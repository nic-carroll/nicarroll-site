"""Aggregate anonymous click, download, and page counts from Cloud Run HTTP logs
into public/stats.json. Never stores IP addresses, user agents, cookies, or visitor IDs.

Requires gcloud authenticated with roles/logging.viewer on project claude-503801.
Exits 0 cleanly if gcloud is unavailable or permission is not yet enabled.

Run: python3 scripts/sync-stats.py
"""
from __future__ import annotations

import collections
import datetime as dt
import json
import pathlib
import subprocess
import sys
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parent.parent
STATS_PATH = ROOT / "public" / "stats.json"
PROJECT_ID = "claude-503801"
SERVICE = "nicarroll-site"


def pretty_label(slug: str) -> str:
    return slug.replace("_", " ").strip().title() or slug


def main() -> int:
    since = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    log_filter = (
        f'resource.type="cloud_run_revision" '
        f'resource.labels.service_name="{SERVICE}" '
        f'httpRequest.requestUrl:"/_t?" '
        f'timestamp>="{since}"'
    )
    cmd = [
        "gcloud", "logging", "read", log_filter,
        "--project", PROJECT_ID,
        "--limit", "5000",
        "--format", "value(httpRequest.requestUrl)",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45, check=False)
    except Exception as exc:
        print(f"note gcloud logging unavailable: {exc}", file=sys.stderr)
        return 0

    if proc.returncode != 0:
        print(f"note Cloud Logging sync skipped (grant roles/logging.viewer to enable): {proc.stderr.strip()[:200]}", file=sys.stderr)
        return 0

    counts: dict[str, collections.Counter[str]] = {
        "download": collections.Counter(),
        "click": collections.Counter(),
        "page": collections.Counter(),
    }

    for line in proc.stdout.splitlines():
        url = line.strip()
        if "/_t?" not in url:
            continue
        parsed = urllib.parse.urlparse(url)
        qs = urllib.parse.parse_qs(parsed.query)
        ev = (qs.get("e") or [""])[0]
        key = (qs.get("k") or [""])[0]
        if ev in counts and key:
            counts[ev][key] += 1

    def format_bucket(counter: collections.Counter[str]) -> list[dict[str, object]]:
        return [
            {"id": k, "label": pretty_label(k), "url": "", "count": c}
            for k, c in counter.most_common(20)
        ]

    if not any(counts.values()):
        print("note no beacon events recorded yet; keeping existing stats.json")
        return 0

    payload = {
        "updatedAt": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "window": "Last 30 Days",
        "source": "niccarroll.org anonymous click and download counters (zero cookies, zero visitor IDs)",
        "topDownloads": format_bucket(counts["download"]),
        "topClicks": format_bucket(counts["click"]),
        "topPages": format_bucket(counts["page"]),
    }
    STATS_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {STATS_PATH} (downloads={sum(counts['download'].values())}, clicks={sum(counts['click'].values())}, pages={sum(counts['page'].values())})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
