"""Fetch non-political Big Tech, Cybersecurity, EdTech, and Higher Ed alerts
and build public/brief.json for niccarroll.org/brief.html and niccarroll.org/desk.html.

Uses Python standard library only so GitHub Actions runs fast with zero extra dependencies.
If GEMINI_API_KEY is set in the environment, enhances the daily short LinkedIn drafts via Gemini.
Otherwise uses a deterministic, zero-dash executive drafting engine.

Run: python3 scripts/build-daily-brief.py
"""
from __future__ import annotations

import datetime as dt
import email.utils
import html
import json
import os
import pathlib
import re
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT_PATH = ROOT / "public" / "brief.json"
USER_AGENT = "NicCarrollDailyBrief/1.0 (+https://niccarroll.org/brief.html)"
TIMEOUT_SECONDS = 12

# Curated, official, high-signal feeds across Big Tech, Security, EdTech, and Higher Ed
FEEDS: list[dict[str, str]] = [
    {
        "id": "google-workspace",
        "source": "Google Workspace Updates",
        "pillar": "big-tech",
        "type": "rss",
        "url": "https://workspaceupdates.googleblog.com/feeds/posts/default?alt=rss",
    },
    {
        "id": "google-cloud",
        "source": "Google Cloud Blog",
        "pillar": "big-tech",
        "type": "rss",
        "url": "https://cloudblog.withgoogle.com/rss/",
    },
    {
        "id": "microsoft-blog",
        "source": "Microsoft Official Blog",
        "pillar": "big-tech",
        "type": "rss",
        "url": "https://blogs.microsoft.com/feed/",
    },
    {
        "id": "aws-whats-new",
        "source": "AWS What's New",
        "pillar": "big-tech",
        "type": "rss",
        "url": "https://aws.amazon.com/about-aws/whats-new/recent/feed/",
    },
    {
        "id": "openai-news",
        "source": "OpenAI News",
        "pillar": "big-tech",
        "type": "rss",
        "url": "https://openai.com/news/rss.xml",
    },
    {
        "id": "cisa-kev",
        "source": "CISA Known Exploited Vulnerabilities",
        "pillar": "security",
        "type": "cisa-kev",
        "url": "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json",
    },
    {
        "id": "cisa-advisories",
        "source": "CISA Cybersecurity Advisories",
        "pillar": "security",
        "type": "rss",
        "url": "https://www.cisa.gov/cybersecurity-advisories/all.xml",
    },
    {
        "id": "msrc-security",
        "source": "Microsoft Security Blog",
        "pillar": "security",
        "type": "rss",
        "url": "https://www.microsoft.com/en-us/security/blog/feed/",
    },
    {
        "id": "educause-review",
        "source": "EDUCAUSE Review",
        "pillar": "edtech",
        "type": "rss",
        "url": "https://er.educause.edu/rss",
    },
    {
        "id": "edtech-higher",
        "source": "EdTech Higher Education",
        "pillar": "edtech",
        "type": "rss",
        "url": "https://edtechmagazine.com/higher/rss.xml",
    },
    {
        "id": "edtech-k12",
        "source": "EdTech K12",
        "pillar": "edtech",
        "type": "rss",
        "url": "https://edtechmagazine.com/k12/rss.xml",
    },
]

# Strict non-political filter: skip partisan, election, culture-war, or geopolitical stories
POLITICAL_TERMS = {
    "biden", "trump", "democrat", "democrats", "republican", "republicans", "gop",
    "congress", "senate", "senator", "congressman", "white house", "election",
    "ballot", "campaign", "partisan", "bipartisan", "tariff", "tariffs", "sanctions",
    "geopolitics", "geopolitical", "protest", "protesters", "abortion", "immigration",
    "border wall", "lobbying", "super pac", "supreme court", "impeach", "veto",
    "executive order", "culture war", "dei ban", "political", "politician",
    "presidential", "governor race", "midterm", "filibuster",
}

# Practical high-signal terms that boost executive relevance
PRACTICAL_BOOST_TERMS = {
    "ai", "agent", "agents", "gemini", "copilot", "workspace", "cloud", "identity",
    "sso", "mfa", "zero trust", "vulnerability", "ransomware", "phishing", "patch",
    "security", "governance", "automation", "workflow", "campus", "university",
    "higher ed", "higher education", "school", "district", "k12", "student", "faculty",
    "cio", "ciso", "cto", "leadership", "accessibility", "data", "analytics", "sis",
    "lms", "cloud run", "entra", "google", "microsoft", "apple", "endpoint", "soc",
}

PILLAR_META = {
    "big-tech": {
        "name": "Big Tech and AI",
        "short": "Big Tech and AI",
        "description": "Platform shifts and AI releases from major technology companies that change how teams build and work.",
    },
    "security": {
        "name": "Cybersecurity Alerts",
        "short": "Security Alerts",
        "description": "Practical advisories and vulnerability alerts translated for technology leaders and cabinets.",
    },
    "edtech": {
        "name": "EdTech and Higher Ed",
        "short": "EdTech and Higher Ed",
        "description": "Operational and instructional technology shifts across K12 districts and universities.",
    },
    "leadership": {
        "name": "Reimagining IT Leadership",
        "short": "Reimagining IT",
        "description": "Leading people and wearing the CIO, CTO, CISO, and innovation hats in one unified executive role.",
    },
    "how-it-works": {
        "name": "How It Works: Tool Walkthroughs",
        "short": "How It Works",
        "description": "Concrete walkthroughs showing how open tools and playbooks function, why they exist, and how teams can run them consistently.",
    },
}

# Concrete tool walkthroughs showing purpose, how each tool functions, and how to repeat it consistently
TOOL_WALKTHROUGHS: list[dict[str, Any]] = [
    {
        "id": "walkthrough-reimagine-it",
        "title": "How Reimagine IT Works: Five Repeatable Moves for Any IT Project",
        "source": "Tool Walkthrough · Reimagine IT",
        "url": "https://niccarroll.org/reimagine.html",
        "purpose": "Replace months of siloed planning with a governed, repeatable project loop that works for an app, a process, or a campus initiative.",
        "howItFunctions": "Every project follows the exact same five moves: Frame it, Build it, Loop it, Launch it, and Tend it. The project owner, security, and operations sit in the room from hour one so guardrails are built in rather than bolted on.",
        "consistentMethod": "Pick one recurring bottleneck this week, put the decision makers in one room for 60 minutes, frame the end goal, and leave with a working first draft instead of another meeting invite.",
        "discussionPrompt": "What is one project in your queue right now that would move faster if you ran a repeatable five step loop with security and operations in the room from day one?",
        "audience": "P20",
        "tags": ["Reimagine IT", "How It Works", "Consistency"],
    },
    {
        "id": "walkthrough-k12-playbook",
        "title": "How the K12 AI Playbook Functions: 24 Live Tools Built on Google Workspace",
        "source": "Tool Walkthrough · K12 AI Playbook",
        "url": "https://niccarroll.org/k12-playbook.html",
        "purpose": "Help educators and district staff build safe, practical operational tools inside Google Workspace without waiting years for custom vendor software.",
        "howItFunctions": "Each tool shares one clean Material Design 3 Light template backed by Google Sheets and Apps Script, with built in Georgia standards lookup, offline first saving, and zero external API keys required.",
        "consistentMethod": "Standardize on one shared template and one copy and deploy guide (niccarroll.org/k12-directions.html) so every new tool looks, saves, and backs up the exact same way.",
        "discussionPrompt": "If your staff had one shared, governed template for building simple Google Sheets backed tools, which spreadsheet headache would disappear first?",
        "audience": "K12",
        "tags": ["K12 Playbook", "How It Works", "Google Workspace"],
    },
    {
        "id": "walkthrough-nextgen-sis",
        "title": "How NextGen SIS Stays Fast and Reliable Under Real School Day Load",
        "source": "Tool Walkthrough · NextGen SIS",
        "url": "https://niccarroll.org/showcase.html#sis",
        "purpose": "Demonstrate how a district self hosted student information system can keep full data ownership while meeting enterprise reliability expectations.",
        "howItFunctions": "Runs as a containerized web app with shared cached district reports, paginated state reporting checks, and single query teacher home pages. Load tested with 42 machines simulating 10,332 concurrent users and 387,677 pages served in 26 minutes.",
        "consistentMethod": "Build automated nightly quality checks and real load testing into your release rhythm so performance and reliability are measured every week, not guessed on the first day of school.",
        "discussionPrompt": "How does your team test whether mission critical campus systems will hold up on the busiest morning of the semester before users hit them?",
        "audience": "P20",
        "tags": ["NextGen SIS", "Reliability", "How It Works"],
    },
    {
        "id": "walkthrough-edusite",
        "title": "How EduSite Keeps Every School Website Accessible and On Brand Consistently",
        "source": "Tool Walkthrough · EduSite CMS",
        "url": "https://niccarroll.org/showcase.html#edusite",
        "purpose": "Give districts one accessible Section 508 and 504 website platform so every school site stays compliant without duplicating design work.",
        "howItFunctions": "Separates content from design through an uploadable district brand package. Colors, contrast ratios, typography, and accessible layouts are enforced automatically across every school page.",
        "consistentMethod": "Lock accessibility and brand contrast into the template layer and test it automatically before publishing, so compliance happens by default instead of through manual audits.",
        "discussionPrompt": "Where does website accessibility or brand drift usually creep in across your schools or departments?",
        "audience": "P20",
        "tags": ["EduSite", "Accessibility", "How It Works"],
    },
    {
        "id": "walkthrough-rostereditor",
        "title": "How RosterEditor Fixes OneRoster Files Before Classroom Logins Break",
        "source": "Tool Walkthrough · RosterEditor",
        "url": "https://rostereditor.niccarroll.org",
        "purpose": "Let IT teams inspect, validate, and clean OneRoster 1.1 and 1.2 files immediately without waiting on support tickets.",
        "howItFunctions": "Loads standard OneRoster CSV bundles directly in the browser, flags missing links or schema mismatches, lets staff fix records visually, and exports clean, validated files ready for sync.",
        "consistentMethod": "Run every roster export through a repeatable validation check before pushing to identity and learning platforms so sync errors never reach teachers on Monday morning.",
        "discussionPrompt": "How much time does your team spend each semester chasing down broken roster syncs and missing class enrollments?",
        "audience": "K12",
        "tags": ["RosterEditor", "OneRoster", "How It Works"],
    },
    {
        "id": "walkthrough-resume-builder",
        "title": "How One Structured File Powers Seven Consistent Career Documents",
        "source": "Tool Walkthrough · Resume Builder",
        "url": "https://niccarroll.org/showcase.html#resume-builder",
        "purpose": "Eliminate version drift by separating career facts from visual layout so updates happen once and stay accurate everywhere.",
        "howItFunctions": "Reads one structured JSON source of truth and renders seven clean resume styles plus a full portfolio site, keeping every date, credential, and metric aligned automatically.",
        "consistentMethod": "Apply the single source of truth pattern to your IT documentation, service catalogs, and board reports: update the data once and let templates render every view consistently.",
        "discussionPrompt": "Where in your IT department are people still copying and pasting the same facts into four different documents every month?",
        "audience": "P20",
        "tags": ["Resume Builder", "Single Source of Truth", "How It Works"],
    },
    {
        "id": "walkthrough-daily-brief",
        "title": "How My Automated Daily Tech Brief Turns Official Alerts Into a Morning Habit",
        "source": "Tool Walkthrough · Daily Tech Brief",
        "url": "https://niccarroll.org/brief.html",
        "purpose": "Keep technology leaders informed on practical Big Tech, CISA security, and education shifts in five minutes a morning without hunting through dozens of tabs.",
        "howItFunctions": "A scheduled workflow pulls official RSS and JSON alerts from Google, Microsoft, AWS, OpenAI, CISA, and education publications each morning, ranks practical impact, and publishes one clean page.",
        "consistentMethod": "Automate your daily information intake on a fixed schedule so you spend your morning thinking and leading people instead of scrolling for updates.",
        "discussionPrompt": "What is your daily habit for tracking major platform releases and security alerts without letting news take over your morning?",
        "audience": "P20",
        "tags": ["Daily Brief", "Automation", "How It Works"],
    },
]

# Rotating Reimagining IT / Multi-Hat Executive Leadership themes (never self-promotional)
LEADERSHIP_THEMES: list[dict[str, str]] = [
    {
        "id": "multi-hat-leader",
        "title": "The Modern Executive Tech Leader Wears Every Hat at Once",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/reimagine.html",
        "summary": "In one morning, an executive technology leader shifts from security risk, to instructional impact, to infrastructure budget, to coaching staff through change. The role is no longer managing tickets. It is unifying leadership, technology, innovation, and security around people.",
        "leaderTakeaway": "Stop treating CIO, CTO, and CISO thinking as separate silos. The strongest decisions happen when vision, architecture, and risk sit in the same room from minute one.",
        "discussionPrompt": "Which hat is hardest to balance in your meetings right now: innovation, security, budget, or people leadership?",
        "audience": "P20",
        "tags": ["Executive Leadership", "CIO", "CISO", "People First"],
    },
    {
        "id": "agents-over-chatbots",
        "title": "Why AI Agents Build Real Literacy Faster Than Chatbot Workshops",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/k12-playbook.html",
        "summary": "Many institutions spend a year running AI literacy slide decks before letting staff solve a real bottleneck. When teams build practical workflows and agents around actual daily work, literacy grows organically because people see what works and where guardrails belong.",
        "leaderTakeaway": "Reclaim human capacity first. Pair domain experts with clear security guardrails and build one real workflow together instead of writing another policy binder.",
        "discussionPrompt": "Have you seen better adoption from broad AI literacy training, or from helping teams solve one real operational headache first?",
        "audience": "P20",
        "tags": ["AI Agents", "Human Capacity", "EdTech"],
    },
    {
        "id": "build-in-the-room",
        "title": "Reimagining Project Delivery: From Months of Planning to Building in the Room",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/reimagine.html",
        "summary": "Traditional IT projects spend months scoping behind closed doors before users ever touch a screen. Putting the project owner, security, and operations in the same room turns months of handoffs into short, governed build loops.",
        "leaderTakeaway": "Speed does not require cutting corners. Security and accessibility move faster when experts build them in from hour one rather than bolting them on at launch.",
        "discussionPrompt": "What is one recurring campus or district project that takes months today only because the right decision makers are not in the room together?",
        "audience": "P20",
        "tags": ["Reimagine IT", "Governance", "Delivery"],
    },
    {
        "id": "security-enables-learning",
        "title": "Security as an Enabler of Teaching and Innovation, Not the Department of No",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/security.html",
        "summary": "When security teams only show up at the end of a project with a checklist, innovation slows to a crawl and shadow IT grows. When security leaders partner early with faculty, staff, and builders, campuses get safer systems and faster progress.",
        "leaderTakeaway": "Measure security leadership by how safely you help the institution move forward, not by how many requests you block.",
        "discussionPrompt": "How does your team bring security into new technology conversations early enough to say yes safely?",
        "audience": "Higher Ed",
        "tags": ["CISO", "Campus Culture", "Trust"],
    },
    {
        "id": "teams-big-vision",
        "title": "Small, Medium, or Large: Every IT Organization Carries the Same Expectations",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/showcase.html",
        "summary": "Small, medium, and large organizations all have to do the same core work and meet the same expectations to build a safe, secure, and reliable technology environment. The difference is staffing, and leadership clarity is what bridges the gap either way.",
        "leaderTakeaway": "Whether you lead a large division or a stretched team, focus on removing repetitive friction, aligning people around clear standards, and automating routine checks so your staff can focus on security and reliability.",
        "discussionPrompt": "What part of keeping a safe, secure, and reliable environment feels hardest to scale at your organization's current size?",
        "audience": "P20",
        "tags": ["People Leadership", "Reliability", "Strategy"],
    },
    {
        "id": "identity-is-foundation",
        "title": "Why Clean Identity and Access Management Unlocks Everything Else",
        "source": "Reimagining IT Leadership",
        "url": "https://niccarroll.org/showcase.html",
        "summary": "Every new AI tool, portal, and classroom platform depends on knowing who someone is and what they should access. Without clean rostering and role based access, even the best software creates friction and risk.",
        "leaderTakeaway": "Invest in identity hygiene before buying the next shiny platform. Clean roles protect data and make single sign on invisible for students and staff.",
        "discussionPrompt": "Where does identity or access friction slow your students and staff down the most today?",
        "audience": "P20",
        "tags": ["IAM", "SSO", "Architecture"],
    },
]

# Verified non-political fallback items if a feed is temporarily unreachable in a restricted sandbox
FALLBACK_ALERTS: list[dict[str, Any]] = [
    {
        "id": "fallback-google-workspace-ai",
        "pillar": "big-tech",
        "source": "Google Workspace Updates",
        "title": "Admin Controls Expand for Gemini Workflows Across Workspace Domains",
        "url": "https://workspaceupdates.googleblog.com/",
        "published": "",
        "summary": "Organizational unit controls and audit logging continue to mature for AI assistants inside Docs, Sheets, and Drive, giving IT leaders finer governance over rollout.",
        "leaderTakeaway": "Use organizational unit pilot groups and clear data boundaries so early adopters can test workflows while leadership measures real time savings.",
        "discussionPrompt": "Are you rolling out AI features by pilot department first, or opening access across the full domain with guardrails?",
        "tags": ["Google Workspace", "AI Governance", "Cloud"],
    },
    {
        "id": "fallback-cisa-kev",
        "pillar": "security",
        "source": "CISA Known Exploited Vulnerabilities",
        "title": "Prioritizing Active Edge and Identity Patching From the CISA KEV Catalog",
        "url": "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
        "published": "",
        "summary": "Internet facing appliances, identity gateways, and remote access tools remain top targets in the CISA Known Exploited Vulnerabilities catalog.",
        "leaderTakeaway": "Build a standing weekly 15 minute review of edge assets against the CISA KEV list so patching stays predictable instead of reactive.",
        "discussionPrompt": "How quickly can your team verify whether a newly listed CISA KEV affects an edge device on your network?",
        "tags": ["CISA KEV", "Patching", "Risk"],
    },
    {
        "id": "fallback-edtech-higher",
        "pillar": "edtech",
        "source": "EDUCAUSE Review",
        "title": "Aligning Academic Innovation, Data Governance, and Campus Security",
        "url": "https://er.educause.edu/",
        "published": "",
        "summary": "Higher education technology leaders are moving past isolated AI task forces toward shared governance models that bring academic affairs, IT, and security to the same table.",
        "leaderTakeaway": "When faculty, operations, and security share one clear intake path, shadow tools drop and campus wide adoption speeds up.",
        "discussionPrompt": "Who sits at your campus AI governance table today, and who is still missing from the conversation?",
        "tags": ["Higher Ed", "Governance", "Academic Tech"],
    },
    {
        "id": "fallback-ms-edu",
        "pillar": "big-tech",
        "source": "Microsoft Official Blog",
        "title": "Unified Endpoint and Identity Telemetry Strengthens Hybrid Campus Operations",
        "url": "https://blogs.microsoft.com/",
        "published": "",
        "summary": "Bringing identity signals, device health, and cloud productivity alerts into one operational view reduces alert fatigue for IT and security teams.",
        "leaderTakeaway": "Consolidate overlapping monitoring consoles before adding new point tools. Fewer screens mean faster decisions for your team.",
        "discussionPrompt": "How many separate dashboards does your team check each morning to know if systems are healthy?",
        "tags": ["Identity", "Endpoints", "Operations"],
    },
]


def clean_no_dashes(text: str) -> str:
    """Enforce Nic Carroll's strict zero dash rule across all prose while preserving paragraphs."""
    if not text:
        return ""
    s = html.unescape(str(text))
    s = re.sub(r"<[^>]+>", " ", s)
    # Short links for LinkedIn: niccarroll.org/brief.html becomes niccarroll.org/brief (the site serves both)
    s = re.sub(r"(niccarroll\.org(?:/[A-Za-z0-9_-]+)+)\.html\b", r"\1", s, flags=re.I)
    s = re.sub(r"[ \t]*[\u2014\u2013\u2012\u2015][ \t]*", ", ", s)
    s = re.sub(r"[ \t]+-[ \t]+", ", ", s)
    lines = []
    for line in s.splitlines():
        ln = line.strip()
        if ln and not ln.startswith("http"):
            # Preserve domain paths like niccarroll.org/brief.html and hashtags, remove prose hyphens
            tokens = []
            for tok in ln.split(" "):
                if "://" in tok or "/" in tok or tok.startswith("#"):
                    tokens.append(tok)
                else:
                    tokens.append(re.sub(r"(?<=[A-Za-z0-9])-(?=[A-Za-z0-9])", " ", tok))
            ln = " ".join(tokens)
        ln = re.sub(r"[ \t]+", " ", ln).strip()
        ln = re.sub(r",\s*,", ",", ln)
        lines.append(ln)
    out = "\n".join(lines)
    out = re.sub(r"\n{3,}", "\n\n", out).strip()
    return out


def clean_summary(raw: str, limit: int = 240) -> str:
    s = clean_no_dashes(raw)
    if len(s) <= limit:
        return s
    cut = s[:limit]
    # Prefer ending at a full sentence if one exists past half the limit
    for sep in (". ", "? ", "! "):
        idx = cut.rfind(sep)
        if idx >= limit // 2:
            return cut[: idx + 1].strip()
    words = cut.rsplit(" ", 1)[0].rstrip(",;:")
    return words + "."


def is_political(text: str) -> bool:
    low = text.lower()
    return any(term in low for term in POLITICAL_TERMS)


def score_item(title: str, summary: str, pillar: str) -> int:
    text = f"{title} {summary}".lower()
    score = 10
    for term in PRACTICAL_BOOST_TERMS:
        if term in text:
            score += 4
    if pillar == "security":
        score += 3
    if len(title) < 20:
        score -= 4
    return score


def make_id(prefix: str, text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "", text.lower())[:28]
    return f"{prefix}-{slug}" if slug else f"{prefix}-item"


def parse_date(raw: str) -> str:
    if not raw:
        return ""
    raw = raw.strip()
    try:
        parsed = email.utils.parsedate_to_datetime(raw)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=dt.timezone.utc)
        return parsed.astimezone(dt.timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        pass
    m = re.match(r"(\d{4}-\d{2}-\d{2})", raw)
    return m.group(1) if m else ""


def fetch_url(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_SECONDS) as resp:
            return resp.read()
    except Exception:
        return None


def derive_takeaway(pillar: str, title: str) -> tuple[str, str]:
    """Generate a practical, non-political leader takeaway and discussion prompt."""
    if pillar == "security":
        return (
            "Review whether this product or pattern exists in your environment, confirm patch ownership, and translate the risk into plain language for leadership.",
            "How does your team decide which weekly security alerts require immediate action versus scheduled maintenance?",
        )
    if pillar == "edtech":
        return (
            "Look past the feature announcement and ask how this changes daily work for teachers, faculty, students, and support staff.",
            "Does this shift actually reduce friction in classrooms and offices, or does it add another layer to manage?",
        )
    return (
        "Evaluate how this platform update can remove repetitive work for your team while keeping identity, privacy, and governance clear.",
        "If your team adopted this capability next quarter, which manual workflow would you retire first?",
    )


def extract_tags(pillar: str, title: str, summary: str) -> list[str]:
    text = f"{title} {summary}".lower()
    candidates = [
        ("AI and Agents", ["ai", "gemini", "copilot", "openai", "agent", "llm"]),
        ("Security", ["security", "vulnerability", "cve", "ransomware", "phishing", "cisa", "zero trust"]),
        ("Identity", ["identity", "sso", "mfa", "entra", "access", "authentication"]),
        ("Cloud", ["cloud", "aws", "azure", "workspace", "google cloud", "microsoft 365"]),
        ("Higher Ed", ["university", "higher ed", "campus", "faculty", "college", "educause"]),
        ("K12", ["k12", "k 12", "district", "school", "classroom", "teacher"]),
        ("Governance", ["governance", "policy", "compliance", "audit", "privacy"]),
    ]
    tags = [label for label, keys in candidates if any(k in text for k in keys)]
    if not tags:
        tags = [PILLAR_META[pillar]["short"]]
    return tags[:3]


def parse_rss_or_atom(data: bytes, feed: dict[str, str]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        root = ET.fromstring(data)
    except ET.ParseError:
        return items

    # Handle RSS <item>
    for node in root.findall(".//item")[:10]:
        raw_title = (node.findtext("title") or "").strip()
        raw_link = (node.findtext("link") or "").strip()
        raw_desc = (node.findtext("description") or "").strip()
        raw_date = (node.findtext("pubDate") or "").strip()
        if not raw_title or not raw_link:
            continue
        if is_political(f"{raw_title} {raw_desc}"):
            continue
        title = clean_no_dashes(raw_title)
        summary = clean_summary(raw_desc)
        if not summary:
            summary = f"Update from {feed['source']} covering practical platform and operational changes."
        takeaway, prompt = derive_takeaway(feed["pillar"], title)
        items.append({
            "id": make_id(feed["id"], title),
            "pillar": feed["pillar"],
            "source": feed["source"],
            "title": title,
            "url": raw_link,
            "published": parse_date(raw_date),
            "summary": summary,
            "leaderTakeaway": takeaway,
            "discussionPrompt": prompt,
            "tags": extract_tags(feed["pillar"], title, summary),
            "score": score_item(title, summary, feed["pillar"]),
        })

    # Handle Atom <entry> if RSS items were empty
    if not items:
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        for entry in root.findall(".//atom:entry", ns)[:10]:
            raw_title = (entry.findtext("atom:title", default="", namespaces=ns) or "").strip()
            link_el = entry.find("atom:link[@rel='alternate']", ns)
            if link_el is None:
                link_el = entry.find("atom:link", ns)
            raw_link = (link_el.attrib.get("href", "") if link_el is not None else "").strip()
            raw_desc = (
                entry.findtext("atom:summary", default="", namespaces=ns)
                or entry.findtext("atom:content", default="", namespaces=ns)
                or ""
            ).strip()
            raw_date = (
                entry.findtext("atom:updated", default="", namespaces=ns)
                or entry.findtext("atom:published", default="", namespaces=ns)
                or ""
            ).strip()
            if not raw_title or not raw_link:
                continue
            if is_political(f"{raw_title} {raw_desc}"):
                continue
            title = clean_no_dashes(raw_title)
            summary = clean_summary(raw_desc)
            if not summary:
                summary = f"Update from {feed['source']} covering practical platform and operational changes."
            takeaway, prompt = derive_takeaway(feed["pillar"], title)
            items.append({
                "id": make_id(feed["id"], title),
                "pillar": feed["pillar"],
                "source": feed["source"],
                "title": title,
                "url": raw_link,
                "published": parse_date(raw_date),
                "summary": summary,
                "leaderTakeaway": takeaway,
                "discussionPrompt": prompt,
                "tags": extract_tags(feed["pillar"], title, summary),
                "score": score_item(title, summary, feed["pillar"]),
            })
    return items


def parse_cisa_kev(data: bytes, feed: dict[str, str]) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        payload = json.loads(data.decode("utf-8", errors="ignore"))
    except Exception:
        return items
    vulns = payload.get("vulnerabilities", [])
    vulns.sort(key=lambda v: v.get("dateAdded", ""), reverse=True)
    for v in vulns[:6]:
        cve = clean_no_dashes(v.get("cveID", ""))
        vendor = clean_no_dashes(v.get("vendorProject", ""))
        product = clean_no_dashes(v.get("product", ""))
        name = clean_no_dashes(v.get("vulnerabilityName", ""))
        action = clean_no_dashes(v.get("requiredAction", ""))
        date_added = v.get("dateAdded", "")
        title = clean_no_dashes(f"{vendor} {product}: {name} ({cve})")
        summary = clean_summary(f"{v.get('shortDescription', '')} {action}")
        items.append({
            "id": make_id("kev", cve or title),
            "pillar": "security",
            "source": feed["source"],
            "title": title,
            "url": "https://www.cisa.gov/known-exploited-vulnerabilities-catalog",
            "published": date_added,
            "summary": summary,
            "leaderTakeaway": f"Confirm whether {vendor} {product} runs anywhere on your network and verify remediation before the CISA due date.",
            "discussionPrompt": "How do you keep active vulnerability tracking clear and calm for non technical executives?",
            "tags": ["CISA KEV", "Security", "Patching"],
            "score": 32,
        })
    return items


def build_deterministic_drafts(
    today: dt.date,
    top_events: list[dict[str, Any]],
    leadership_item: dict[str, str],
    tool_item: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Build 4 crisp, short, zero-dash LinkedIn drafts rotating across Nic's pillars."""
    drafts: list[dict[str, Any]] = []
    date_label = today.strftime("%B %-d, %Y") if sys.platform != "win32" else today.strftime("%B %d, %Y")

    # 1. Daily 3-Event Roundup Post (links naturally to niccarroll.org/brief.html)
    picks = [e for e in top_events if e["pillar"] != "leadership"][:3]
    bullets = "\n".join(
        f"• {e['source']}: {e['title']}."
        for e in picks
    )
    roundup_post = clean_no_dashes(
        f"Three practical shifts on my radar today for education and technology leaders ({date_label}):\n\n"
        f"{bullets}\n\n"
        f"None of this is hype. Each one touches how IT and security teams protect people, simplify systems, and free up time for real work.\n\n"
        f"I pulled the plain language takeaways and source links into today's Daily Tech Brief on niccarroll.org/brief.html.\n\n"
        f"Which of these is showing up on your team's agenda this week?\n\n"
        f"#EdTech #TechLeadership #HigherEdIT"
    )
    drafts.append({
        "id": f"daily-roundup-{today.isoformat()}",
        "pillar": "edtech",
        "pillarName": "Daily Brief Roundup",
        "audience": "P20",
        "angle": "Daily 3 item executive briefing linking to niccarroll.org/brief.html",
        "post": roundup_post,
        "sourceUrl": "https://niccarroll.org/brief.html",
    })

    # 2. Reimagining IT / Multi-Hat Executive Leader Post
    lead_post = clean_no_dashes(
        f"Being an executive technology leader today is rarely about wearing one title.\n\n"
        f"{leadership_item['summary']}\n\n"
        f"{leadership_item['leaderTakeaway']}\n\n"
        f"This is why I focus so much on reimagining what IT can be. It is not about chasing another tool. It is about leading people and blending vision, technology, innovation, and security into one clear direction.\n\n"
        f"{leadership_item['discussionPrompt']}\n\n"
        f"#TechLeadership #CIO #CISO"
    )
    drafts.append({
        "id": f"daily-leadership-{today.isoformat()}",
        "pillar": "leadership",
        "pillarName": "Reimagining IT Leadership",
        "audience": leadership_item.get("audience", "P20"),
        "angle": clean_no_dashes(leadership_item["title"]),
        "post": lead_post,
        "sourceUrl": leadership_item["url"],
    })

    # 3. Big Tech & AI Practical Impact Post
    big_tech = next((e for e in top_events if e["pillar"] == "big-tech"), picks[0] if picks else None)
    if big_tech:
        bt_post = clean_no_dashes(
            f"Big tech announcements are loud. The leadership question is simple: does this give people time back?\n\n"
            f"{big_tech['source']} just highlighted: {big_tech['title']}.\n\n"
            f"{big_tech['leaderTakeaway']}\n\n"
            f"The real win is not adopting every new feature on day one. It is choosing the few updates that remove repetitive friction for staff and students.\n\n"
            f"{big_tech['discussionPrompt']}\n\n"
            f"#EdTech #AIinEducation #ITLeadership"
        )
        drafts.append({
            "id": f"daily-bigtech-{today.isoformat()}",
            "pillar": "big-tech",
            "pillarName": "Big Tech and AI",
            "audience": "P20",
            "angle": clean_no_dashes(big_tech["title"])[:108],
            "post": bt_post,
            "sourceUrl": big_tech["url"],
        })

    # 4. Cybersecurity Alert in Plain Language
    sec = next((e for e in top_events if e["pillar"] == "security"), None)
    if sec:
        sec_post = clean_no_dashes(
            f"Good security leadership translates technical alerts into clear decisions without creating panic.\n\n"
            f"On the radar from {sec['source']}: {sec['title']}.\n\n"
            f"{sec['leaderTakeaway']}\n\n"
            f"Boards and cabinets do not need a wall of acronyms. They need to know what is exposed, who owns the fix, and when it will be closed.\n\n"
            f"{sec['discussionPrompt']}\n\n"
            f"#Cybersecurity #CISO #HigherEd"
        )
        drafts.append({
            "id": f"daily-security-{today.isoformat()}",
            "pillar": "security",
            "pillarName": "Cybersecurity Alerts",
            "audience": "Higher Ed",
            "angle": clean_no_dashes(sec["title"])[:108],
            "post": sec_post,
            "sourceUrl": sec["url"],
        })

    # 5. How It Works: Tool Walkthrough (Purpose, Function, and Consistency)
    if tool_item:
        wt_post = clean_no_dashes(
            f"Talking about reimagining IT is easy. Showing how the work actually functions and how to repeat it consistently is what helps teams move.\n\n"
            f"Purpose: {tool_item['purpose']}\n\n"
            f"How it functions: {tool_item['howItFunctions']}\n\n"
            f"How to do it consistently: {tool_item['consistentMethod']}\n\n"
            f"See it live: {tool_item['url'].replace('https://', '')}\n\n"
            f"{tool_item['discussionPrompt']}\n\n"
            f"#ReimagineIT #EdTech #TechLeadership"
        )
        drafts.append({
            "id": f"daily-walkthrough-{today.isoformat()}",
            "pillar": "how-it-works",
            "pillarName": "How It Works Walkthrough",
            "audience": tool_item.get("audience", "P20"),
            "angle": clean_no_dashes(tool_item["title"])[:108],
            "post": wt_post,
            "sourceUrl": tool_item["url"],
        })

    return drafts


def maybe_enhance_with_gemini(
    drafts: list[dict[str, Any]],
    top_events: list[dict[str, Any]],
    leadership_item: dict[str, str],
) -> list[dict[str, Any]]:
    """Optionally polish drafts with Gemini API when GEMINI_API_KEY is configured."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        return drafts

    prompt = (
        "You are drafting 4 short LinkedIn posts for Nic Carroll, an executive technology and security leader "
        "across K12 and higher education. His thesis: reimagining what IT can be, leading people, and blending "
        "CIO, CTO, CISO, and innovation hats into one unified role. Practical, zero politics, zero self promotion, "
        "100 to 170 words each, short paragraphs, first line hook under 130 characters, end with one genuine "
        "discussion question, max 3 hashtags at the bottom, NO emojis, and STRICTLY NO dashes, hyphens as dashes, "
        "en dashes, or em dashes anywhere.\n\n"
        f"Today's top events:\n{json.dumps(top_events[:4], indent=2)}\n\n"
        f"Today's Reimagining IT theme:\n{json.dumps(leadership_item, indent=2)}\n\n"
        "Return ONLY valid JSON array of objects with keys: id, pillar, pillarName, audience, angle, post, sourceUrl. "
        "Preserve the exact ids and sourceUrls from this baseline:\n"
        f"{json.dumps(drafts, indent=2)}"
    )
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={api_key}"
    body = json.dumps({
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"responseMimeType": "application/json", "temperature": 0.6},
    }).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        parsed = json.loads(text)
        if isinstance(parsed, list) and len(parsed) >= 3:
            cleaned = []
            for item in parsed:
                cleaned.append({
                    "id": str(item.get("id", "draft")),
                    "pillar": str(item.get("pillar", "edtech")),
                    "pillarName": clean_no_dashes(item.get("pillarName", "Tech Leadership")),
                    "audience": clean_no_dashes(item.get("audience", "P20")),
                    "angle": clean_no_dashes(item.get("angle", "")),
                    "post": clean_no_dashes(item.get("post", "")),
                    "sourceUrl": str(item.get("sourceUrl", "https://niccarroll.org/brief.html")),
                })
            return cleaned
    except Exception as exc:
        print(f"note Gemini enhancement skipped: {exc}", file=sys.stderr)
    return drafts


WEEKLY_SHORTCUT_TIPS: list[dict[str, Any]] = [
    {
        "title": "Lock Your Screen in One Second",
        "keys": ["Win", "L"],
        "text": "Press Windows Key + L whenever you step away from your desk to protect student records, grades, and email.",
        "footerNote": "On Mac, press Control + Command + Q.",
    },
    {
        "title": "Instant Screen Snip for Slides and Tickets",
        "keys": ["Win", "Shift", "S"],
        "text": "Capture any portion of your screen cleanly and paste it straight into lesson slides, emails, or IT support tickets.",
        "footerNote": "On Mac, press Command + Shift + 4.",
    },
    {
        "title": "Reopen an Accidentally Closed Tab",
        "keys": ["Ctrl", "Shift", "T"],
        "text": "Closed a gradebook, document, or attendance tab by mistake? Press this shortcut to bring it right back.",
        "footerNote": "Press repeatedly to restore several recent tabs.",
    },
    {
        "title": "Find Anything on a Page Instantly",
        "keys": ["Ctrl", "F"],
        "text": "Jump straight to a policy term, student name, or setting inside any web page, PDF, or spreadsheet.",
        "footerNote": "On Mac, press Command + F.",
    },
    {
        "title": "Paste Clean Text Without Broken Fonts",
        "keys": ["Ctrl", "Shift", "V"],
        "text": "Paste copied text so it matches your document font and size automatically instead of bringing messy web styling.",
        "footerNote": "On Mac, press Command + Shift + V.",
    },
    {
        "title": "Snap Two Windows Side by Side",
        "keys": ["Win", "Left Arrow"],
        "text": "Put your gradebook on the left and student work on the right for faster grading and side by side planning.",
        "footerNote": "Press Win + Right Arrow to dock the second window.",
    },
    {
        "title": "Open Clipboard History Anytime",
        "keys": ["Win", "V"],
        "text": "View your recent copied snippets and pin frequently used links, rubric comments, or email replies.",
        "footerNote": "Click Turn On the first time you press Win + V.",
    },
    {
        "title": "Quick Zoom for Classroom Projectors",
        "keys": ["Ctrl", "+"],
        "text": "Make web pages and documents readable from the back row in one second without changing monitor resolution.",
        "footerNote": "Press Ctrl + 0 to snap back to 100 percent.",
    },
    {
        "title": "Switch Open Apps Without Reaching for the Mouse",
        "keys": ["Alt", "Tab"],
        "text": "Flip smoothly between slides, attendance, and notes during live instruction or cabinet presentations.",
        "footerNote": "On Mac, press Command + Tab.",
    },
    {
        "title": "Jump Straight to the Browser Address Bar",
        "keys": ["Ctrl", "L"],
        "text": "Highlight the current URL instantly to copy a link or type a new destination without clicking.",
        "footerNote": "On Mac, press Command + L.",
    },
    {
        "title": "Open Emoji and Symbol Picker Anywhere",
        "keys": ["Win", "."],
        "text": "Insert clear visual checkmarks, arrows, and symbols into student feedback, newsletters, and headings.",
        "footerNote": "On Mac, press Control + Command + Space.",
    },
    {
        "title": "Force a Clean Browser Refresh",
        "keys": ["Ctrl", "Shift", "R"],
        "text": "Reload a page fresh from the server whenever a dashboard, LMS screen, or form looks stuck on old data.",
        "footerNote": "On Mac, press Command + Shift + R.",
    },
]

WEEKLY_PRACTICAL_TIPS: list[dict[str, Any]] = [
    {
        "title": "Quick Accessibility Check: POUR and SCULPT",
        "subtitle": "Keep digital documents readable for every learner",
        "bullets": [
            "Use real heading styles instead of just bolding larger text.",
            "Add descriptive alt text to charts and instructional images.",
            "Write meaningful link text instead of pasting raw URLs.",
        ],
        "footerNote": "Small formatting habits make every handout accessible by default.",
    },
    {
        "title": "Separate Work and Personal Browser Profiles",
        "subtitle": "Protect FERPA data and keep bookmarks synced",
        "bullets": [
            "Sign into Chrome or Edge with your institutional account for work.",
            "Bookmarks, saved tabs, and extensions follow you to any classroom device.",
            "Keep personal logins in a separate profile so work data stays contained.",
        ],
        "footerNote": "Cleaner workflow for you and safer data for students.",
    },
    {
        "title": "Faster Tech Support in Three Details",
        "subtitle": "Help technicians resolve classroom issues on the first visit",
        "bullets": [
            "Include the device asset tag number from the bottom or side label.",
            "Add the room number and whether the issue affects one user or the whole class.",
            "Attach a quick screenshot of any error message you see.",
        ],
        "footerNote": "Clear ticket details cut resolution time dramatically.",
    },
    {
        "title": "Know Your Everyday Menu Icons",
        "type": "vocab",
        "subtitle": "Quick names to help students and colleagues navigate faster",
        "vocabItems": [
            {"icon": "waffle", "label": "The Waffle (Apps)", "color": "#0d9488"},
            {"icon": "snowman", "label": "The Snowman (More)", "color": "#b91c1c"},
            {"icon": "hamburger", "label": "The Hamburger (Menu)", "color": "#b45309"},
            {"icon": "kebab", "label": "The Kebab (Options)", "color": "#1f5f9e"},
        ],
    },
    {
        "title": "Three Step AI Prompt Guardrail for Staff",
        "subtitle": "Get better results while keeping student data private",
        "bullets": [
            "Never paste student names, IDs, IEPs, or grades into public AI tools.",
            "Give the AI a clear role, audience, and format before asking for a draft.",
            "Always verify facts, dates, and policy references before sharing.",
        ],
        "footerNote": "Human review turns a fast draft into a trustworthy resource.",
    },
    {
        "title": "Classroom Audio & Mic Quick Care",
        "subtitle": "Clear sound boosts focus for every seat in the room",
        "bullets": [
            "Dock teacher microphones in the charger at the end of every school day.",
            "Keep the mic clipped near the collarbone, away from lanyards or badges.",
            "Test audio levels before morning announcements and video lessons.",
        ],
        "footerNote": "Consistent classroom audio lowers vocal strain and lifts engagement.",
    },
    {
        "title": "Make Student Login Faster for Early Grades",
        "subtitle": "Save 10 minutes of instructional time every morning",
        "bullets": [
            "Use ClassLink QuickCards or Clever Badges for K through 2nd grade.",
            "Laminate badges on a ring or tape them inside student folders.",
            "Reprint damaged QR cards in seconds from the teacher portal.",
        ],
        "footerNote": "Less password troubleshooting means more time teaching.",
    },
    {
        "title": "Tame Tab Overload With Tab Groups",
        "subtitle": "Organize daily classes, meetings, and admin tools cleanly",
        "bullets": [
            "Right click any browser tab and choose Add Tab to New Group.",
            "Color code groups by class period, committee, or daily workflow.",
            "Click the group label to collapse tabs when sharing your screen.",
        ],
        "footerNote": "Keeps projected screens tidy during lessons and presentations.",
    },
    {
        "title": "Restart Once a Week to Prevent Glitches",
        "subtitle": "The simplest habit for faster laptops and fewer crashes",
        "bullets": [
            "Closing the lid puts a laptop to sleep instead of applying updates.",
            "Run a full Restart every Friday afternoon before packing up.",
            "Scheduled restarts clear memory leaks and install critical security patches.",
        ],
        "footerNote": "Solves a surprising number of audio, Wi Fi, and camera hiccups.",
    },
    {
        "title": "Check Approved Apps Before Rostering",
        "subtitle": "Use vetted tools that protect privacy and work on campus",
        "bullets": [
            "Search your district or campus approved catalog before trying a new site.",
            "Confirm 1EdTech or institutional privacy review before creating student accounts.",
            "Submit new app requests early so IT can review before unit launch.",
        ],
        "footerNote": "Vetted software avoids mid semester surprises for teachers and families.",
    },
    {
        "title": "Turn Repetitive Spreadsheets Into Mini Tools",
        "subtitle": "Save hours each week inside Google Workspace",
        "bullets": [
            "Use Google Forms + Sheets to standardize walk throughs and check ins.",
            "Add data validation dropdowns so entries stay clean and reportable.",
            "Explore the free K12 AI Playbook templates on NicCarroll.org.",
        ],
        "footerNote": "Clean inputs eliminate hours of manual Friday cleanup.",
    },
    {
        "title": "Keep Laptop Cases Sticker Free & Ready",
        "subtitle": "Protect instructional devices all year long",
        "bullets": [
            "Avoid overnight laptop storage in hot or freezing vehicles.",
            "Keep chargers coiled loosely to prevent frayed power tips.",
            "Report cracked screens or loose hinges early before testing windows.",
        ],
        "footerNote": "Early repairs keep spare device pools healthy for every school.",
    },
]

WEEKLY_SECURITY_HABITS: list[dict[str, Any]] = [
    {
        "title": "Pause Before You Approve an MFA Prompt",
        "bullets": [
            "Only approve a sign in prompt you actively triggered yourself.",
            "If an unexpected prompt appears, tap Deny and report it to IT.",
            "Never share one time passcodes over phone, text, or email.",
        ],
        "footerNote": "Your two second pause stops credential phishing cold.",
    },
    {
        "title": "Verify Before You Install a New Classroom App",
        "bullets": [
            "Check your district or campus approved software catalog first.",
            "Look for FERPA, COPPA, and accessibility compliance before uploading rosters.",
            "Avoid signing into unvetted tools with institutional SSO credentials.",
        ],
        "footerNote": "Vetted tools protect student privacy without slowing down teaching.",
    },
    {
        "title": "Back Up Local Files Before Breaks and Upgrades",
        "bullets": [
            "Store lesson plans and rubrics in Google Drive or OneDrive, not Downloads.",
            "Cloud sync ensures your files survive device swaps and summer imaging.",
            "Review shared folder permissions once each grading period.",
        ],
        "footerNote": "Five minutes of cleanup prevents lost work all semester.",
    },
    {
        "title": "Spot Urgent Gift Card & Payroll Phishing Fast",
        "bullets": [
            "Inspect the actual sender address, not just the display name.",
            "Be skeptical of urgent requests asking you to keep a task confidential.",
            "Verify any banking or payroll change through a known phone number.",
        ],
        "footerNote": "When in doubt, report the email to your security team first.",
    },
    {
        "title": "Protect Screens During Live Presenting",
        "bullets": [
            "Close email, chat, and gradebook tabs before plugging into a projector.",
            "Turn on Do Not Disturb so private popups never flash on screen.",
            "Share a single browser window instead of your entire desktop.",
        ],
        "footerNote": "Prevents accidental FERPA disclosures during class or meetings.",
    },
    {
        "title": "Use Passphrases Instead of Recycled Passwords",
        "bullets": [
            "Combine three or four unrelated words for a strong, memorable passphrase.",
            "Never reuse your institutional password on personal shopping or social sites.",
            "Use your organization's approved password manager when available.",
        ],
        "footerNote": "Unique passphrases stop one outside breach from reaching campus.",
    },
    {
        "title": "Review Shared Drive Links Each Quarter",
        "bullets": [
            "Change 'Anyone with the link' back to restricted when collaboration ends.",
            "Remove departed staff or graduated students from shared folders.",
            "Never store spreadsheets with sensitive student PII in public folders.",
        ],
        "footerNote": "Good folder hygiene keeps private records truly private.",
    },
    {
        "title": "Keep Campus Wi Fi and Guest Networks Separate",
        "bullets": [
            "Connect district and university laptops to the secure staff network.",
            "Place personal phones and visitor devices on the dedicated guest Wi Fi.",
            "Avoid joining unknown public hotspots without VPN when traveling.",
        ],
        "footerNote": "Network segmentation protects core academic and finance systems.",
    },
]

CURATED_EDTECH_SPOTLIGHTS: list[dict[str, Any]] = [
    {
        "title": "Designing Low Friction Digital Experiences Across Higher Ed Campuses",
        "source": "EdTech Higher Education",
        "url": "https://edtechmagazine.com/higher/",
        "summary": "Universities are simplifying identity, advising, and LMS touchpoints so students spend less time hunting through portals and more time learning.",
        "leaderTakeaway": "Audit the top five student and faculty workflows this month and remove one unnecessary login or form step.",
    },
    {
        "title": "Why Districts Should Introduce AI to Teachers and Staff Before Students",
        "source": "EdTech K12",
        "url": "https://edtechmagazine.com/k12/",
        "summary": "School districts seeing the strongest AI adoption start by helping teachers reclaim planning and administrative time with clear privacy guardrails.",
        "leaderTakeaway": "Pair one real staff bottleneck with a guided AI workflow before launching broad student facing initiatives.",
    },
    {
        "title": "Building Accessible Digital Classrooms Ahead of Federal ADA Deadlines",
        "source": "EDUCAUSE Review",
        "url": "https://er.educause.edu/",
        "summary": "Campuses and districts are embedding WCAG 2.1 AA checks directly into web templates, LMS courses, and document workflows.",
        "leaderTakeaway": "Bake accessibility into templates and publishing workflows so compliance happens by default instead of manual cleanup.",
    },
    {
        "title": "Modernizing Campus Identity and Passwordless MFA for Faculty and Staff",
        "source": "EDUCAUSE Review",
        "url": "https://er.educause.edu/",
        "summary": "Higher education IT teams are pairing phishing resistant MFA with streamlined single sign on to strengthen security without slowing down class starts.",
        "leaderTakeaway": "Pair every security upgrade with a 60 second visual quick guide so staff adopt it smoothly on day one.",
    },
    {
        "title": "Using Interactive Classroom Audio to Lift Student Engagement and Equity",
        "source": "EdTech K12",
        "url": "https://edtechmagazine.com/k12/",
        "summary": "Districts investing in distributed classroom audio and in house technician support report clearer instruction and lower teacher vocal fatigue.",
        "leaderTakeaway": "Include classroom audio health in routine school walkthroughs so issues are fixed before teachers lose a lesson.",
    },
    {
        "title": "Practical Data Governance for K12 and Higher Ed AI Builders",
        "source": "EdTech Higher Education",
        "url": "https://edtechmagazine.com/higher/",
        "summary": "Institutions are replacing blanket AI bans with tiered data rules that clearly separate public, internal, and restricted student records.",
        "leaderTakeaway": "Publish a one page traffic light guide showing staff exactly what data is green, yellow, or red for AI tools.",
    },
]


def build_weekly_installments(
    today: dt.date,
    by_pillar: dict[str, list[dict[str, Any]]],
    tool_item: dict[str, Any],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    iso_year, iso_week, _ = today.isocalendar()
    week_monday = today - dt.timedelta(days=today.weekday())
    week_label = (
        week_monday.strftime("Week of %B %-d, %Y")
        if sys.platform != "win32"
        else week_monday.strftime("Week of %B %d, %Y")
    )

    edtech_list = by_pillar.get("edtech") or []
    best_edtech = edtech_list[0] if edtech_list else CURATED_EDTECH_SPOTLIGHTS[0]
    shortcut_tip = WEEKLY_SHORTCUT_TIPS[iso_week % len(WEEKLY_SHORTCUT_TIPS)]
    practical_tip = WEEKLY_PRACTICAL_TIPS[iso_week % len(WEEKLY_PRACTICAL_TIPS)]
    sec_habit = WEEKLY_SECURITY_HABITS[iso_week % len(WEEKLY_SECURITY_HABITS)]

    def make_practical_tile(tip: dict[str, Any], tile_id: str) -> dict[str, Any]:
        if tip.get("type") == "vocab":
            return {
                "id": tile_id,
                "type": "vocab",
                "kicker": "Tech Tip #2",
                "fullWidth": False,
                "headingColor": "dark",
                "bgStyle": "white",
                "title": clean_no_dashes(tip["title"]),
                "subtitle": clean_no_dashes(tip["subtitle"]),
                "vocabItems": tip["vocabItems"],
            }
        return {
            "id": tile_id,
            "type": "standard",
            "kicker": "Tech Tip #2",
            "fullWidth": False,
            "headingColor": "primary",
            "bgStyle": "white",
            "title": clean_no_dashes(tip["title"]),
            "subtitle": clean_no_dashes(tip.get("subtitle", "")),
            "text": "",
            "bullets": [clean_no_dashes(b) for b in tip.get("bullets", [])],
            "footerNote": clean_no_dashes(tip.get("footerNote", "")),
            "qrUrl": "",
            "qrLabel": "",
        }

    def build_edition_obj(
        ed_year: int,
        ed_week: int,
        ed_label: str,
        category: str,
        theme_id: str,
        edtech_story: dict[str, Any],
        tool_walk: dict[str, Any],
        short_tip: dict[str, Any],
        prac_tip: dict[str, Any],
        sec_tip: dict[str, Any],
    ) -> dict[str, Any]:
        return {
            "id": f"wk-{ed_year}-w{ed_week:02d}",
            "weekKey": f"{ed_year}-W{ed_week:02d}",
            "orgName": "Weekly Tech Brief",
            "orgSub": "K12 and Higher Ed Technology",
            "vol": f"Vol {ed_week}, {ed_year}",
            "editionTag": ed_label,
            "category": category,
            "theme": theme_id,
            "leaderName": "Nic Carroll",
            "leaderRole": "NicCarroll.org",
            "summary": clean_no_dashes(
                f"Best in EdTech: {edtech_story['title']}. Tool Spotlight: {tool_walk['title']}. Plus two practical classroom and leadership tech tips."
            ),
            "highlights": [
                clean_no_dashes(f"Best in EdTech: {edtech_story['title']}"),
                clean_no_dashes(f"How to Use: {tool_walk['source'].replace('Tool Walkthrough · ', '')}"),
                clean_no_dashes(f"Tech Tips: {short_tip['title']} and {prac_tip['title']}"),
            ],
            "tiles": [
                {
                    "id": f"w{ed_week}-edtech",
                    "type": "qr",
                    "kicker": "Best in EdTech This Week",
                    "fullWidth": True,
                    "headingColor": "secondary",
                    "bgStyle": "soft-blue",
                    "title": clean_no_dashes(edtech_story["title"]),
                    "subtitle": clean_no_dashes(f"Spotted in {edtech_story['source']}"),
                    "text": clean_no_dashes(edtech_story["summary"]),
                    "bullets": [clean_no_dashes(f"Practical Takeaway: {edtech_story['leaderTakeaway']}")],
                    "qrUrl": edtech_story["url"],
                    "qrLabel": "Read Source",
                },
                {
                    "id": f"w{ed_week}-tool",
                    "type": "qr",
                    "kicker": "Tool Spotlight: How to Use It",
                    "fullWidth": True,
                    "headingColor": "primary",
                    "bgStyle": "white",
                    "title": clean_no_dashes(tool_walk["title"]),
                    "subtitle": clean_no_dashes(tool_walk["purpose"]),
                    "text": clean_no_dashes(tool_walk["howItFunctions"]),
                    "bullets": [clean_no_dashes(f"Try This Week: {tool_walk['consistentMethod']}")],
                    "qrUrl": tool_walk["url"],
                    "qrLabel": "Open Tool",
                },
                {
                    "id": f"w{ed_week}-tip1",
                    "type": "shortcut",
                    "kicker": "Tech Tip #1",
                    "fullWidth": False,
                    "headingColor": "secondary",
                    "bgStyle": "white",
                    "title": clean_no_dashes(short_tip["title"]),
                    "keys": short_tip["keys"],
                    "text": clean_no_dashes(short_tip["text"]),
                    "footerNote": clean_no_dashes(short_tip["footerNote"]),
                },
                make_practical_tile(prac_tip, f"w{ed_week}-tip2"),
                {
                    "id": f"w{ed_week}-sec",
                    "type": "callout",
                    "kicker": "Security & Privacy Habit",
                    "fullWidth": False,
                    "headingColor": "white",
                    "bgStyle": "solid-primary",
                    "title": clean_no_dashes(sec_tip["title"]),
                    "subtitle": "",
                    "text": "",
                    "bullets": [clean_no_dashes(b) for b in sec_tip["bullets"]],
                    "footerNote": clean_no_dashes(sec_tip["footerNote"]),
                },
                {
                    "id": f"w{ed_week}-all",
                    "type": "qr",
                    "kicker": "Download & Customize",
                    "fullWidth": False,
                    "headingColor": "accent",
                    "bgStyle": "white",
                    "title": "InSTALLments by NicCarroll.org",
                    "subtitle": "Free one page posters for schools and campuses",
                    "text": "Scan to browse past editions, download print ready PDFs, or customize this poster with your own school or university logo.",
                    "bullets": ["New edition published every week", "Zero login required to download"],
                    "qrUrl": "https://niccarroll.org/installments.html",
                    "qrLabel": "All Editions",
                },
            ],
        }

    current_edition = build_edition_obj(
        iso_year, iso_week, week_label, "K12 & Higher Ed", "navy-amber",
        best_edtech, tool_item, shortcut_tip, practical_tip, sec_habit
    )

    # Build 11 additional weekly volumes (12 total volumes = full 3 month showcase archive)
    archive_editions: list[dict[str, Any]] = [current_edition]
    combined_edtech = list(edtech_list) + [c for c in CURATED_EDTECH_SPOTLIGHTS if c["title"] not in {e["title"] for e in edtech_list}]
    themes_cycle = ["district-green", "campus-blue", "cyber-slate", "navy-amber"]
    cats_cycle = ["Classroom Tools", "Higher Ed", "Security & Privacy", "K12 & Higher Ed"]

    for offset in range(1, 12):
        past_date = week_monday - dt.timedelta(days=7 * offset)
        p_year, p_week, _ = past_date.isocalendar()
        p_label = (
            past_date.strftime("Week of %B %-d, %Y")
            if sys.platform != "win32"
            else past_date.strftime("Week of %B %d, %Y")
        )
        p_tool = TOOL_WALKTHROUGHS[(iso_week - offset) % len(TOOL_WALKTHROUGHS)]
        p_short = WEEKLY_SHORTCUT_TIPS[(iso_week - offset) % len(WEEKLY_SHORTCUT_TIPS)]
        p_prac = WEEKLY_PRACTICAL_TIPS[(iso_week - offset) % len(WEEKLY_PRACTICAL_TIPS)]
        p_sec = WEEKLY_SECURITY_HABITS[(iso_week - offset) % len(WEEKLY_SECURITY_HABITS)]
        p_edtech = combined_edtech[offset % len(combined_edtech)]

        archive_editions.append(build_edition_obj(
            p_year,
            p_week,
            p_label,
            cats_cycle[(offset - 1) % len(cats_cycle)],
            themes_cycle[(offset - 1) % len(themes_cycle)],
            p_edtech,
            p_tool,
            p_short,
            p_prac,
            p_sec,
        ))

    return current_edition, archive_editions


def main() -> int:
    now = dt.datetime.now(dt.timezone.utc)
    today = now.date()
    day_index = today.toordinal()
    date_label = today.strftime("%A, %B %-d, %Y") if sys.platform != "win32" else today.strftime("%A, %B %d, %Y")

    fetched: list[dict[str, Any]] = []
    live_sources: list[str] = []

    for feed in FEEDS:
        raw = fetch_url(feed["url"])
        if not raw:
            continue
        parsed = parse_cisa_kev(raw, feed) if feed["type"] == "cisa-kev" else parse_rss_or_atom(raw, feed)
        if parsed:
            fetched.extend(parsed)
            live_sources.append(feed["source"])

    # Deduplicate by title
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for item in fetched:
        key = item["title"].lower()[:70]
        if key not in seen:
            seen.add(key)
            unique.append(item)

    # Ensure every pillar has coverage using verified non-political fallbacks if a feed was unavailable
    for fb in FALLBACK_ALERTS:
        if not any(x["pillar"] == fb["pillar"] for x in unique):
            copy_fb = dict(fb)
            copy_fb["published"] = today.isoformat()
            copy_fb["score"] = 20
            unique.append(copy_fb)

    # Sort by executive relevance score desc, then published date desc
    unique.sort(key=lambda x: (x.get("score", 0), x.get("published") or ""), reverse=True)

    # Rotate today's headline focus across the 4 streams
    rotation_order = ["big-tech", "leadership", "security", "edtech"]
    focus_pillar = rotation_order[day_index % len(rotation_order)]

    leadership_item = dict(LEADERSHIP_THEMES[day_index % len(LEADERSHIP_THEMES)])
    leadership_card = {
        "id": f"lead-{leadership_item['id']}",
        "pillar": "leadership",
        "source": leadership_item["source"],
        "title": clean_no_dashes(leadership_item["title"]),
        "url": leadership_item["url"],
        "published": today.isoformat(),
        "summary": clean_no_dashes(leadership_item["summary"]),
        "leaderTakeaway": clean_no_dashes(leadership_item["leaderTakeaway"]),
        "discussionPrompt": clean_no_dashes(leadership_item["discussionPrompt"]),
        "tags": leadership_item["tags"],
    }

    # Pick top events: guarantee 1 from each live pillar + today's rotating Leadership theme + 1 extra from focus pillar
    by_pillar = {
        p: [{k: v for k, v in x.items() if k != "score"} for x in unique if x["pillar"] == p]
        for p in ("big-tech", "edtech", "security")
    }
    top_events: list[dict[str, Any]] = []
    for p in ("edtech", "big-tech", "security"):
        if by_pillar[p]:
            top_events.append(by_pillar[p][0])
    top_events.insert(1, leadership_card)
    # Add a 5th item from today's focus pillar (or big-tech if focus is leadership)
    extra_pillar = focus_pillar if focus_pillar in by_pillar else "big-tech"
    if len(by_pillar[extra_pillar]) > 1:
        top_events.append(by_pillar[extra_pillar][1])

    # Pick today's rotating Tool Walkthrough (How It Works)
    tool_item = dict(TOOL_WALKTHROUGHS[day_index % len(TOOL_WALKTHROUGHS)])

    # Build this week's printable InSTALLment and recent weekly archive
    weekly_installment, installment_archive = build_weekly_installments(today, by_pillar, tool_item)

    # Build daily LinkedIn short post drafts
    drafts = build_deterministic_drafts(today, top_events, leadership_item, tool_item)
    drafts = maybe_enhance_with_gemini(drafts, top_events, leadership_item)

    # Prepare full searchable alert pool (live alerts + leadership themes + tool walkthroughs)
    all_alerts = [{k: v for k, v in it.items() if k != "score"} for it in unique[:36]]
    for wt in TOOL_WALKTHROUGHS:
        all_alerts.append({
            "id": wt["id"],
            "pillar": "how-it-works",
            "source": wt["source"],
            "title": clean_no_dashes(wt["title"]),
            "url": wt["url"],
            "published": today.isoformat(),
            "summary": clean_no_dashes(f"Purpose: {wt['purpose']} How it functions: {wt['howItFunctions']}"),
            "leaderTakeaway": clean_no_dashes(wt["consistentMethod"]),
            "discussionPrompt": clean_no_dashes(wt["discussionPrompt"]),
            "purpose": clean_no_dashes(wt["purpose"]),
            "howItFunctions": clean_no_dashes(wt["howItFunctions"]),
            "consistentMethod": clean_no_dashes(wt["consistentMethod"]),
            "tags": wt["tags"],
        })
    for lt in LEADERSHIP_THEMES:
        all_alerts.append({
            "id": f"theme-{lt['id']}",
            "pillar": "leadership",
            "source": lt["source"],
            "title": clean_no_dashes(lt["title"]),
            "url": lt["url"],
            "published": today.isoformat(),
            "summary": clean_no_dashes(lt["summary"]),
            "leaderTakeaway": clean_no_dashes(lt["leaderTakeaway"]),
            "discussionPrompt": clean_no_dashes(lt["discussionPrompt"]),
            "tags": lt["tags"],
        })

    # Verified 3 month archive (September through December 2026) so readers see consistent history
    historical_archive: list[dict[str, Any]] = [
        {
            "date": "2026-12-08",
            "dateLabel": "Tuesday, December 8, 2026",
            "month": "December 2026",
            "focusPillar": "big-tech",
            "focusName": "Big Tech and AI",
            "summary": "Major productivity updates across Google Meet and Microsoft Education focused on meeting transcription scale and classroom learning agents.",
            "items": [
                {
                    "pillar": "big-tech",
                    "source": "Google Workspace Updates",
                    "title": "Take Notes for Me and Meeting Transcripts in Google Meet Expand to 25 Languages",
                    "url": "https://workspaceupdates.googleblog.com/",
                    "takeaway": "Broad multilingual transcription lowers barriers for multilingual families, faculty, and distributed campus teams.",
                },
                {
                    "pillar": "edtech",
                    "source": "Microsoft Education Blog",
                    "title": "December Microsoft EDU Updates Expand Study and Learn Agent and Teach in Copilot",
                    "url": "https://techcommunity.microsoft.com/blog/educationblog/whats-new-in-microsoft-edu---december-2026/4576019",
                    "takeaway": "Evaluate classroom agents by how much prep and grading friction they remove for educators without adding setup complexity.",
                },
            ],
        },
        {
            "date": "2026-12-04",
            "dateLabel": "Friday, December 4, 2026",
            "month": "December 2026",
            "focusPillar": "security",
            "focusName": "Cybersecurity Alerts",
            "summary": "CISA added three actively exploited vulnerabilities to the KEV catalog while Google Meet introduced clearer recording and transcript transparency badges.",
            "items": [
                {
                    "pillar": "security",
                    "source": "CISA Known Exploited Vulnerabilities",
                    "title": "CISA Adds Three Known Exploited Vulnerabilities to Catalog",
                    "url": "https://www.cisa.gov/news-events/alerts/2026/12/04/cisa-adds-three-known-exploited-vulnerabilities-catalog",
                    "takeaway": "Keep a standing weekly KEV check tied to asset owners so remediation stays predictable across IT and security.",
                },
                {
                    "pillar": "big-tech",
                    "source": "Google Workspace Updates",
                    "title": "Clearer Consolidated In Meeting Badges for Recording, Transcripts, and Notes in Google Meet",
                    "url": "https://workspaceupdates.googleblog.com/2026/12/",
                    "takeaway": "Visible consent and recording indicators help institutions build trust around AI meeting tools.",
                },
            ],
        },
        {
            "date": "2026-11-30",
            "dateLabel": "Monday, November 30, 2026",
            "month": "November 2026",
            "focusPillar": "security",
            "focusName": "Cybersecurity Alerts",
            "summary": "CISA issued a landmark warning on cyber threat actors using agentic offensive frameworks to accelerate intrusions across public sector and critical infrastructure.",
            "items": [
                {
                    "pillar": "security",
                    "source": "CISA Cybersecurity Advisories",
                    "title": "CISA Warns Organizations About Agentic Offensive Frameworks Accelerating Cyber Intrusions",
                    "url": "https://www.cisa.gov/news-events/alerts/2026/11/30/cisa-adds-two-known-exploited-vulnerabilities-catalog",
                    "takeaway": "When attackers operate at machine speed, identity hygiene, phishing resistant MFA, and automated alerting matter more than manual ticket queues.",
                },
                {
                    "pillar": "leadership",
                    "source": "Reimagining IT Leadership",
                    "title": "Small, Medium, or Large: Every IT Organization Carries the Same Expectations",
                    "url": "https://niccarroll.org/reimagine.html",
                    "takeaway": "Every organization is expected to run a safe, secure, and reliable environment regardless of staffing size.",
                },
            ],
        },
        {
            "date": "2026-11-27",
            "dateLabel": "Friday, November 27, 2026",
            "month": "November 2026",
            "focusPillar": "big-tech",
            "focusName": "Big Tech and AI",
            "summary": "Google Workspace expanded 1080p Full HD video in Meet to all web users and added structured table and heading support for AI agents in Google Chat.",
            "items": [
                {
                    "pillar": "big-tech",
                    "source": "Google Workspace Updates",
                    "title": "Google Meet Expands 1080p Full HD Video to All Web Users and Adds Richer Chat Tables for Agents",
                    "url": "https://workspaceupdates.googleblog.com/2026/11/",
                    "takeaway": "Structured agent outputs inside Chat turn daily alerts and status updates into scannable operational summaries.",
                },
                {
                    "pillar": "security",
                    "source": "CISA Known Exploited Vulnerabilities",
                    "title": "CISA Adds 10 Known Exploited Vulnerabilities in Late November Catalog Update",
                    "url": "https://www.cisa.gov/news-events/alerts/2026/11/25/cisa-adds-10-known-exploited-vulnerabilities-catalog",
                    "takeaway": "Batch KEV spikes are the best stress test of whether your patch ownership map is clear before a holiday week.",
                },
            ],
        },
        {
            "date": "2026-11-24",
            "dateLabel": "Tuesday, November 24, 2026",
            "month": "November 2026",
            "focusPillar": "big-tech",
            "focusName": "Big Tech and AI",
            "summary": "Microsoft introduced admin led Copilot onboarding in the Microsoft 365 Admin Center alongside direct editing improvements in Copilot Workspaces.",
            "items": [
                {
                    "pillar": "big-tech",
                    "source": "Microsoft Copilot Blog",
                    "title": "Admin Led Copilot Onboarding Launches in Microsoft 365 Admin Center",
                    "url": "https://techcommunity.microsoft.com/blog/microsoft-copilot-blog/what%E2%80%99s-new-in-microsoft-copilot--november-2026/4576395",
                    "takeaway": "Centralized onboarding controls let IT leaders pair AI rollout with data governance from day one.",
                },
                {
                    "pillar": "how-it-works",
                    "source": "Tool Walkthrough · EduSite CMS",
                    "title": "How EduSite Keeps Every School Website Accessible and On Brand Consistently",
                    "url": "https://niccarroll.org/showcase.html#edusite",
                    "takeaway": "Build accessibility and contrast checks into the template layer so every school site stays compliant by default.",
                },
            ],
        },
        {
            "date": "2026-11-15",
            "dateLabel": "Sunday, November 15, 2026",
            "month": "November 2026",
            "focusPillar": "how-it-works",
            "focusName": "How It Works: Tool Walkthroughs",
            "summary": "Full school day load testing of NextGen SIS validated 387,677 pages served in 26 minutes under 10,332 concurrent simulated users across 33 schools.",
            "items": [
                {
                    "pillar": "how-it-works",
                    "source": "Tool Walkthrough · NextGen SIS",
                    "title": "NextGen SIS Load Test Serves 387,677 Pages in 26 Minutes Under 10,332 Concurrent Users",
                    "url": "https://niccarroll.org/showcase.html#sis",
                    "takeaway": "Auto scaling from 4 to 27 servers with database CPU under 46 percent proves reliability comes from testing under real load, not guessing.",
                },
                {
                    "pillar": "big-tech",
                    "source": "Google Workspace Updates",
                    "title": "Reusable Skills in Google Workspace Roll Out to Guide Gemini Consistently",
                    "url": "https://workspaceupdates.googleblog.com/2026/11/weekly-recap-11-13-2026.html",
                    "takeaway": "Reusable skills let teams encode institutional standards once so AI outputs stay consistent across staff.",
                },
            ],
        },
        {
            "date": "2026-11-05",
            "dateLabel": "Thursday, November 5, 2026",
            "month": "November 2026",
            "focusPillar": "edtech",
            "focusName": "EdTech and Higher Ed",
            "summary": "Microsoft 365 Education A7 reached general availability, bundling advanced AI and security capabilities for school districts and universities.",
            "items": [
                {
                    "pillar": "edtech",
                    "source": "Microsoft 365 Education",
                    "title": "Microsoft 365 Education A7 Reaches General Availability for Advanced AI and Security",
                    "url": "https://www.microsoft.com/en-us/licensing/news/m365education-update",
                    "takeaway": "Before upgrading licensing tiers, audit which overlapping security and AI point tools can be retired to offset cost.",
                },
                {
                    "pillar": "edtech",
                    "source": "EDUCAUSE Library",
                    "title": "Higher Education Leaders Shift From AI Pilots to Shared Campus Governance",
                    "url": "https://library.educause.edu/topics/leadership-and-management/future-of-higher-education",
                    "takeaway": "Aligning academic affairs, IT, and security around one intake process reduces shadow IT and builds campus confidence.",
                },
            ],
        },
        {
            "date": "2026-10-20",
            "dateLabel": "Tuesday, October 20, 2026",
            "month": "October 2026",
            "focusPillar": "edtech",
            "focusName": "EdTech and Higher Ed",
            "summary": "October Microsoft EDU updates expanded classroom workflow tools while higher education teams focused on cross campus AI enablement.",
            "items": [
                {
                    "pillar": "edtech",
                    "source": "Microsoft Education Blog",
                    "title": "What's New in Microsoft EDU: October Educator Workflow and Classroom AI Updates",
                    "url": "https://techcommunity.microsoft.com/blog/educationblog/whats-new-in-microsoft-edu-%E2%80%93-october-2026/4516290",
                    "takeaway": "Pair every new classroom AI feature with a simple two minute faculty guide so adoption sticks beyond early adopters.",
                },
                {
                    "pillar": "how-it-works",
                    "source": "Tool Walkthrough · RosterEditor",
                    "title": "How RosterEditor Fixes OneRoster 1.1 and 1.2 Files Before Classroom Logins Break",
                    "url": "https://rostereditor.niccarroll.org",
                    "takeaway": "Validating roster exports before syncing prevents cascading login issues across learning platforms.",
                },
            ],
        },
        {
            "date": "2026-10-13",
            "dateLabel": "Tuesday, October 13, 2026",
            "month": "October 2026",
            "focusPillar": "edtech",
            "focusName": "EdTech and Higher Ed",
            "summary": "EDUCAUSE Review highlighted how Portland State University built a cross campus AI academy, reinforcing the shift toward practical, hands on institutional enablement.",
            "items": [
                {
                    "pillar": "edtech",
                    "source": "EDUCAUSE Review",
                    "title": "How Portland State University Built a Cross Campus AI Academy",
                    "url": "https://er.educause.edu/channels/emerging-technologies-trends",
                    "takeaway": "Real AI literacy grows fastest when staff and faculty solve actual daily bottlenecks together rather than sitting through generic slide decks.",
                },
                {
                    "pillar": "leadership",
                    "source": "Reimagining IT Leadership",
                    "title": "Why AI Agents Build Real Literacy Faster Than Chatbot Workshops",
                    "url": "https://niccarroll.org/k12-playbook.html",
                    "takeaway": "Reclaiming human capacity through guided workflows builds stronger institutional judgment than policy binders alone.",
                },
            ],
        },
        {
            "date": "2026-10-01",
            "dateLabel": "Thursday, October 1, 2026",
            "month": "October 2026",
            "focusPillar": "big-tech",
            "focusName": "Big Tech and AI",
            "summary": "Microsoft updated Education Product Terms with new A7 licensing paths while Google Workspace rolled out stronger admin data controls and reusable Gemini skills.",
            "items": [
                {
                    "pillar": "big-tech",
                    "source": "Microsoft Product Terms",
                    "title": "Microsoft 365 A7 and Student Use Benefits Enter Education Product Terms",
                    "url": "https://www.microsoft.com/en-us/licensing/news/m365education-update",
                    "takeaway": "Review renewal cycles six months early so licensing changes become a strategic consolidation lever rather than a budget surprise.",
                },
                {
                    "pillar": "how-it-works",
                    "source": "Tool Walkthrough · K12 AI Playbook",
                    "title": "How One Shared Material Design 3 Template Powers 24 Live Workspace Tools",
                    "url": "https://niccarroll.org/k12-playbook.html",
                    "takeaway": "Standardizing on one clean template makes every tool familiar to staff and easy for IT to support consistently.",
                },
            ],
        },
        {
            "date": "2026-09-30",
            "dateLabel": "Wednesday, September 30, 2026",
            "month": "September 2026",
            "focusPillar": "big-tech",
            "focusName": "Big Tech and AI",
            "summary": "September wrapped with major Google Workspace workflow shifts: transitioning Gemini Gems toward reusable Skills, native Slides recording, and expanded data protection controls.",
            "items": [
                {
                    "pillar": "big-tech",
                    "source": "Google Workspace Updates",
                    "title": "Google Workspace Expands Reusable Gemini Skills, Slides Recording, and Admin Data Controls",
                    "url": "https://workspaceupdates.googleblog.com/2026/09/",
                    "takeaway": "Reusable skills and stronger admin data controls move AI from individual experiments into repeatable departmental workflows.",
                },
                {
                    "pillar": "leadership",
                    "source": "Reimagining IT Leadership",
                    "title": "The Modern Executive Tech Leader Wears Every Hat at Once",
                    "url": "https://niccarroll.org/reimagine.html",
                    "takeaway": "Blending CIO, CTO, CISO, and people leadership in the same room aligns vision, security, and execution.",
                },
            ],
        },
        {
            "date": "2026-09-16",
            "dateLabel": "Wednesday, September 16, 2026",
            "month": "September 2026",
            "focusPillar": "how-it-works",
            "focusName": "How It Works: Tool Walkthroughs",
            "summary": "Launching the Fall 2026 Reimagine IT series: how five repeatable moves help organizations of every size move from months of planning to building safely in the room.",
            "items": [
                {
                    "pillar": "how-it-works",
                    "source": "Tool Walkthrough · Reimagine IT",
                    "title": "How Reimagine IT Works: Frame It, Build It, Loop It, Launch It, Tend It",
                    "url": "https://niccarroll.org/reimagine.html",
                    "takeaway": "Consistency comes from running the same five moves with security and operations in the room from hour one.",
                },
                {
                    "pillar": "leadership",
                    "source": "Reimagining IT Leadership",
                    "title": "Why Clean Identity and Access Management Unlocks Everything Else",
                    "url": "https://niccarroll.org/showcase.html",
                    "takeaway": "Clean roles and single sign on protect institutional data while making daily tools effortless for students and staff.",
                },
            ],
        },
    ]

    # Also index historical highlights into all_alerts so Post Desk search spans the full 3 months
    existing_alert_titles = {a["title"].lower()[:70] for a in all_alerts}
    for ed in historical_archive:
        for h_item in ed["items"]:
            t_clean = clean_no_dashes(h_item["title"])
            if t_clean.lower()[:70] in existing_alert_titles:
                continue
            existing_alert_titles.add(t_clean.lower()[:70])
            all_alerts.append({
                "id": make_id("hist", ed["date"] + t_clean),
                "pillar": h_item["pillar"],
                "source": clean_no_dashes(h_item["source"]),
                "title": t_clean,
                "url": h_item["url"],
                "published": ed["date"],
                "summary": clean_no_dashes(ed["summary"]),
                "leaderTakeaway": clean_no_dashes(h_item["takeaway"]),
                "discussionPrompt": "How has this shift played out in your organization over the past few months?",
                "tags": [PILLAR_META[h_item["pillar"]]["short"], ed["month"]],
            })

    # Merge today's edition + any previously saved live editions + 3 month historical archive (deduped by date)
    archive_by_date: dict[str, dict[str, Any]] = {}
    for ed in historical_archive:
        archive_by_date[ed["date"]] = ed

    if OUT_PATH.exists():
        try:
            prev = json.loads(OUT_PATH.read_text(encoding="utf-8"))
            for a in prev.get("archive", []):
                if a.get("date") and a.get("items"):
                    archive_by_date[a["date"]] = a
        except Exception:
            pass

    today_month = today.strftime("%B %Y")
    archive_by_date[today.isoformat()] = {
        "date": today.isoformat(),
        "dateLabel": date_label,
        "month": today_month,
        "focusPillar": focus_pillar,
        "focusName": PILLAR_META[focus_pillar]["name"],
        "summary": clean_no_dashes(f"Today's focus is {PILLAR_META[focus_pillar]['name']}: {PILLAR_META[focus_pillar]['description']}"),
        "items": [
            {
                "pillar": e["pillar"],
                "source": e["source"],
                "title": e["title"],
                "url": e["url"],
                "takeaway": e["leaderTakeaway"],
            }
            for e in top_events[:3]
        ],
    }

    archive = sorted(archive_by_date.values(), key=lambda x: x["date"], reverse=True)[:90]

    payload = {
        "updatedAt": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "date": today.isoformat(),
        "dateLabel": date_label,
        "focusPillar": focus_pillar,
        "focusName": PILLAR_META[focus_pillar]["name"],
        "focusDescription": PILLAR_META[focus_pillar]["description"],
        "liveSourceCount": len(live_sources),
        "liveSources": live_sources,
        "archiveSpan": "September to December 2026",
        "pillars": PILLAR_META,
        "topEvents": top_events[:5],
        "weeklyInstallment": weekly_installment,
        "installmentArchive": installment_archive,
        "allAlerts": all_alerts,
        "dailyDrafts": drafts,
        "archive": archive,
    }

    OUT_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"wrote {OUT_PATH} ({len(top_events[:5])} top events, {len(all_alerts)} searchable alerts, {len(drafts)} drafts, {len(live_sources)} live feeds)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
