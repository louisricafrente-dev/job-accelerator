"""Harvest real companies & public HR/contact emails in SJDM, Bulacan & 1-Ride Metro Manila corridor.

Sources (100% public, no auth/CAPTCHA bypass):
1. Curated verified major & local employers (SJDM, Bulacan, Fairview, UP-Ayala TechnoHub, North QC)
2. OpenStreetMap Overpass API (IT offices, companies, hospitals, colleges in SJDM/Bulacan/Fairview/QC bbox)
3. Official website crawler (extracts published careers URL & public HR/contact email from homepage/contact/careers)
4. Existing Job Accelerator `jobs` table (syncs hiring companies already scraped in the corridor)
"""
import argparse
import concurrent.futures
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Tuple

from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.bulacan_outreach import (
    classify_bulacan_tier,
    extract_first_public_email,
    init_bulacan_outreach,
    sync_companies_from_jobs,
    upsert_outreach_company,
)

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

GMAPS_QUERIES: List[Tuple[str, str]] = [
    ("software company San Jose del Monte Bulacan", "Software / Agency"),
    ("IT solutions San Jose del Monte Bulacan", "Software / Agency"),
    ("web development San Jose del Monte Bulacan", "Software / Agency"),
    ("software company Bulacan", "Software / Agency"),
    ("IT solutions Marilao Meycauayan Bulacan", "Software / Agency"),
    ("software company Fairview Quezon City", "Software / Agency"),
    ("IT solutions Fairview Novaliches", "Software / Agency"),
    ("digital agency Fairview Quezon City", "Software / Agency"),
    ("BPO company Fairview Commonwealth", "BPO / Tech Support"),
    ("software company Valenzuela Caloocan", "Software / Agency"),
]

# 4-Day Rotating Bulacan Role & Industry Matrix (aligned with target roles & nearby towns)
GMAPS_MATRIX_BATCHES: List[List[Tuple[str, str]]] = [
    # Day 0: Core Software / Web / Mobile & Agencies (SJDM, Bulacan, Fairview, Valenzuela)
    GMAPS_QUERIES,
    # Day 1: Neighboring Bulacan Towns & IT Support / Systems
    [
        ("software company Malolos Bulacan", "Software / Agency"),
        ("IT services Santa Maria Bocaue Bulacan", "Software / Agency"),
        ("web design Plaridel Baliwag Bulacan", "Software / Agency"),
        ("computer repair IT support San Jose del Monte Bulacan", "Software / Agency"),
        ("IT company Guiguinto Balagtas Bulacan", "Software / Agency"),
        ("mobile app development Bulacan", "Software / Agency"),
    ],
    # Day 2: BPO, Tech Support & Shared Services (1-Ride Corridor)
    [
        ("BPO company Fairview Commonwealth", "BPO / Tech Support"),
        ("call center technical support Novaliches Caloocan", "BPO / Tech Support"),
        ("BPO UP Ayala TechnoHub Quezon City", "BPO / Tech Support"),
        ("IT helpdesk support Bulacan", "BPO / Tech Support"),
        ("outsourcing company Valenzuela Bulacan", "BPO / Tech Support"),
        ("tech support agency North EDSA Vertis North", "BPO / Tech Support"),
    ],
    # Day 3: Hospitals, Schools, Logistics & Industrial Internal IT / MIS
    [
        ("private hospital San Jose del Monte Bulacan", "Hospital / Healthcare"),
        ("college school San Jose del Monte Bulacan", "School / Academy"),
        ("logistics warehouse Marilao Meycauayan Bulacan", "Industrial / Logistics"),
        ("manufacturing company Meycauayan Santa Maria Bulacan", "Industrial / Logistics"),
        ("accounting firm Fairview Commonwealth Quezon City", "Corporate / Retail"),
        ("hospital Fairview Novaliches Quezon City", "Hospital / Healthcare"),
    ],
]


def get_daily_matrix_queries(day_str: str = "") -> List[Tuple[str, str]]:
    """Return today's rotating Bulacan Google Maps matrix batch (based on Manila date)."""
    from datetime import datetime
    from zoneinfo import ZoneInfo
    if not day_str:
        day_str = datetime.now(ZoneInfo("Asia/Manila")).date().isoformat()
    try:
        ordinal = datetime.fromisoformat(day_str).toordinal()
    except ValueError:
        ordinal = 0
    return list(GMAPS_MATRIX_BATCHES[ordinal % len(GMAPS_MATRIX_BATCHES)])

BROWSER_CANDIDATES = (
    r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
)


def _find_browser_exe() -> str:
    for p in BROWSER_CANDIDATES:
        if os.path.exists(p):
            return p
    return ""


def harvest_google_maps_bulacan(
    queries: List[Tuple[str, str]] = None,
    max_per_query: int = 10,
    on_progress=None,
    stop_event=None,
) -> List[Dict[str, str]]:
    """Harvest real local tech/IT companies from Google Maps in SJDM, Bulacan & 1-Ride corridor.

    Extracts business name, address, phone, and official website (no CAPTCHA bypass).
    """
    exe = _find_browser_exe()
    if not exe:
        return []
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        return []

    target_queries = queries if queries is not None else GMAPS_QUERIES
    seen_names = set()
    results: List[Dict[str, str]] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=exe)
        context = browser.new_context(locale="en-US", viewport={"width": 1280, "height": 900})
        page = context.new_page()
        try:
            for idx, (q, default_cat) in enumerate(target_queries):
                if stop_event is not None and stop_event.is_set():
                    break
                if on_progress:
                    on_progress(idx, len(target_queries), q, len(results))
                url = "https://www.google.com/maps/search/" + urllib.parse.quote_plus(q) + "/"
                try:
                    page.goto(url, timeout=18000, wait_until="domcontentloaded")
                    page.wait_for_timeout(3200)
                except Exception:
                    continue

                # Respect anti-bot/CAPTCHA gates strictly — stop if challenged
                body_sample = (page.title() or "").lower()
                if "sorry" in body_sample or "unusual traffic" in body_sample or "captcha" in body_sample:
                    break

                # Scroll results pane once to load more local businesses
                try:
                    page.evaluate("""() => {
                        const feed = document.querySelector('div[role="feed"]');
                        if (feed) feed.scrollBy(0, 1200);
                    }""")
                    page.wait_for_timeout(1200)
                except Exception:
                    pass

                cards = page.eval_on_selector_all(
                    'a[href*="/maps/place/"]',
                    """els => els.map(e => ({
                        name: (e.getAttribute("aria-label") || e.textContent || "").trim(),
                        href: e.href
                    })).filter(x => x.name && x.name.length >= 2)"""
                )

                picked = []
                for c in cards:
                    key = c["name"].lower().strip()
                    if key in seen_names:
                        continue
                    seen_names.add(key)
                    picked.append(c)
                    if len(picked) >= max_per_query:
                        break

                for item in picked:
                    if stop_event is not None and stop_event.is_set():
                        break
                    name = item["name"]
                    address = ""
                    phone = ""
                    website = ""
                    try:
                        page.goto(item["href"], timeout=12000, wait_until="domcontentloaded")
                        page.wait_for_timeout(1600)
                        details = page.evaluate("""() => {
                            const addrBtn = document.querySelector('button[data-item-id="address"]');
                            const phoneBtn = document.querySelector('button[data-item-id^="phone:tel:"]');
                            const webLink = document.querySelector('a[data-item-id="authority"]');
                            return {
                                address: addrBtn ? (addrBtn.getAttribute("aria-label") || addrBtn.innerText || "").replace(/^Address:\\s*/i, "").trim() : "",
                                phone: phoneBtn ? (phoneBtn.getAttribute("aria-label") || phoneBtn.innerText || "").replace(/^Phone:\\s*/i, "").trim() : "",
                                website: webLink ? (webLink.href || "").trim() : ""
                            };
                        }""")
                        address = str(details.get("address") or "").strip()
                        phone = str(details.get("phone") or "").strip()
                        website = str(details.get("website") or "").strip()
                    except Exception:
                        pass

                    loc_text = address or q
                    tier = classify_bulacan_tier(loc_text)
                    if not tier:
                        # Fallback to query location if address omitted city
                        tier = classify_bulacan_tier(q) or "1-Ride Corridor"

                    results.append({
                        "name": name,
                        "category": default_cat,
                        "location": address or q,
                        "commute_tier": tier,
                        "website": website,
                        "contact_phone": phone,
                        "source": "google_maps",
                        "notes": f"Harvested from Google Maps ({q})",
                    })
        finally:
            browser.close()
    return results

# Real, verified employers in SJDM, Bulacan, Fairview, UP-Ayala TechnoHub & North QC
# Emails are crawled live from their official websites (never guessed/fabricated).
SEED_COMPANIES: List[Dict[str, str]] = [
    # --- SJDM & Bulacan Core ---
    {
        "name": "City Government of San Jose del Monte (CSJDM / PESO)",
        "category": "Government / LGU",
        "location": "San Jose del Monte, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://csjdm.gov.ph",
        "careers_url": "https://csc.gov.ph/career/",
        "notes": "LGU IT / MIS / Programmer roles; also check PESO SJDM FB page for local job fairs.",
    },
    {
        "name": "QualiMed Hospital San Jose del Monte (Altaraza)",
        "category": "Hospital / Healthcare",
        "location": "Altaraza Town Center, San Jose del Monte, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://www.qualimed.com.ph",
        "careers_url": "https://www.qualimed.com.ph/careers/",
        "notes": "Hospital IT Support / HIS / Systems Staff right inside SJDM.",
    },
    {
        "name": "Skyline Hospital and Medical Center",
        "category": "Hospital / Healthcare",
        "location": "San Jose del Monte, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://skylinehospital.com.ph",
        "notes": "Local SJDM hospital — target for IT Support / MIS / Systems Admin.",
    },
    {
        "name": "STI College San Jose del Monte",
        "category": "School / Academy",
        "location": "Tungkong Mangga, San Jose del Monte, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://www.sti.edu",
        "careers_url": "https://www.sti.edu/careers.asp",
        "notes": "MIS / IT Lab Support / IT Instructor roles in SJDM.",
    },
    {
        "name": "Bulacan State University (Sarmiento & Main Campus)",
        "category": "School / Academy",
        "location": "San Jose del Monte & Malolos, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://bulsu.edu.ph",
        "careers_url": "https://csc.gov.ph/career/",
        "notes": "SUC IT / Computer Programmer / Information Systems Analyst roles.",
    },
    {
        "name": "SM City San Jose del Monte (SM Supermalls / SM Retail)",
        "category": "Corporate / Retail",
        "location": "Tungkong Mangga, San Jose del Monte, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://www.smsupermalls.com",
        "careers_url": "https://careers.smretail.com",
        "notes": "Store IT Support, POS Systems, Network & Corporate IT roles.",
    },
    {
        "name": "Provincial Government of Bulacan (Malolos)",
        "category": "Government / LGU",
        "location": "Malolos, Bulacan",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://bulacan.gov.ph",
        "careers_url": "https://csc.gov.ph/career/",
        "notes": "Provincial Information Technology Office (PITO) roles.",
    },
    {
        "name": "MediaNeth Web & Software Solutions",
        "category": "Software / Agency",
        "location": "Bulacan, Philippines",
        "commute_tier": "SJDM / Bulacan",
        "website": "https://medianeth.dev",
        "notes": "Regional Bulacan web & custom software agency (React/Next.js/Node.js).",
    },
    # --- 1-Ride Corridor (Fairview, Novaliches, Commonwealth / UP-Ayala TechnoHub, North EDSA) ---
    {
        "name": "Teleperformance Fairview",
        "category": "BPO / Tech Support",
        "location": "SM City Fairview / Fairview Terraces, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.teleperformance.com",
        "careers_url": "https://www.teleperformance.com/en-us/locations/philippines-site/philippines/",
        "notes": "1 ride from SJDM — Technical Support, IT Service Desk, WFM/Systems.",
    },
    {
        "name": "TTEC Fairview / Novaliches",
        "category": "BPO / Tech Support",
        "location": "Fairview / Novaliches, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.ttecjobs.com",
        "careers_url": "https://www.ttecjobs.com/en/locations/philippines",
        "notes": "1 ride from SJDM — Tech Support & IT Helpdesk.",
    },
    {
        "name": "Afni Philippines (Fairview / Commonwealth)",
        "category": "BPO / Tech Support",
        "location": "SM Fairview & Commonwealth, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://afnicareers.com",
        "careers_url": "https://afnicareers.com/ph",
        "notes": "1 ride from SJDM via Quirino Hwy / Commonwealth — IT Support & Tech Support.",
    },
    {
        "name": "Concentrix (UP-Ayala TechnoHub & Fairview)",
        "category": "BPO / Tech Support",
        "location": "UP-Ayala TechnoHub, Commonwealth Ave, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.concentrix.com",
        "careers_url": "https://jobs.concentrix.com",
        "notes": "1 ride via Commonwealth Ave — IT Service Desk, Tech Support, Junior Dev.",
    },
    {
        "name": "IBM Philippines (UP-Ayala TechnoHub)",
        "category": "Software / Agency",
        "location": "UP-Ayala TechnoHub, Commonwealth Ave, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.ibm.com/ph-en",
        "careers_url": "https://www.ibm.com/careers/search?field_keyword_05[0]=Philippines",
        "notes": "Major enterprise tech hub along Commonwealth Ave (1 ride from SJDM).",
    },
    {
        "name": "Manulife Business Processing Services (UP-Ayala TechnoHub)",
        "category": "Corporate / Retail",
        "location": "UP-Ayala TechnoHub, Commonwealth Ave, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.manulife.com.ph",
        "careers_url": "https://careers.manulife.com",
        "notes": "Software Engineering, QA, and IT Support roles at UP TechnoHub.",
    },
    {
        "name": "RELX / Reed Elsevier Philippines (UP-Ayala TechnoHub)",
        "category": "Software / Agency",
        "location": "UP-Ayala TechnoHub, Commonwealth Ave, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.reedelsevier.com.ph",
        "careers_url": "https://www.reedelsevier.com.ph/careers/",
        "notes": "Strong software dev, QA, and data engineering hub at UP TechnoHub.",
    },
    {
        "name": "HSBC Technology & Services (UP-Ayala TechnoHub)",
        "category": "Corporate / Retail",
        "location": "UP-Ayala TechnoHub, Commonwealth Ave, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.hsbc.com.ph",
        "careers_url": "https://mycareer.hsbc.com",
        "notes": "Global banking IT, software engineering, and systems support at TechnoHub.",
    },
    {
        "name": "Telus Digital Philippines (Vertis North / Cubao)",
        "category": "BPO / Tech Support",
        "location": "Vertis North, North EDSA, Quezon City",
        "commute_tier": "1-Ride Corridor",
        "website": "https://www.telusdigital.com",
        "careers_url": "https://jobs.telusdigital.com",
        "notes": "Software engineering, QA, and technical support at Vertis North.",
    },
    # --- Broader Quezon City (Optional Toggle) ---
    {
        "name": "Accenture Philippines (Cubao / Eastwood / QC)",
        "category": "Software / Agency",
        "location": "Cubao & Eastwood, Quezon City",
        "commute_tier": "Quezon City",
        "website": "https://www.accenture.com/ph-en",
        "careers_url": "https://www.accenture.com/ph-en/careers",
        "notes": "Associate Software Engineer (ASE) & IT Support pipelines.",
    },
    {
        "name": "Pointwest Technologies",
        "category": "Software / Agency",
        "location": "Quezon City / UP-Ayala TechnoHub",
        "commute_tier": "Quezon City",
        "website": "https://pointwest.com.ph",
        "careers_url": "https://pointwest.com.ph/careers/",
        "notes": "PH-grown software engineering & QA company.",
    },
    {
        "name": "White Cloak Technologies",
        "category": "Software / Agency",
        "location": "Quezon City / Pasig (Hybrid)",
        "commute_tier": "Quezon City",
        "website": "https://whitecloak.com",
        "careers_url": "https://whitecloak.com/careers/",
        "notes": "Android/Kotlin, Web, and QA engineering shop.",
    },
    {
        "name": "Yondu Inc.",
        "category": "Software / Agency",
        "location": "Metro Manila / Hybrid QC",
        "commute_tier": "Quezon City",
        "website": "https://www.yondu.com",
        "careers_url": "https://www.yondu.com/careers",
        "notes": "IT solutions, mobile/web dev, and managed IT services.",
    },
]


def _fetch_html(url: str, timeout: int = 8) -> str:
    try:
        req = urllib.request.Request(url, headers=HEADERS)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if getattr(resp, "status", 200) >= 400:
                return ""
            raw = resp.read(250_000)
            return raw.decode("utf-8", errors="ignore")
    except Exception:
        return ""


def enrich_company_from_website(website: str) -> Tuple[str, str, str]:
    """Crawl homepage + /contact + /careers to find real published HR/contact email, careers URL & Facebook page."""
    if not website or not website.startswith(("http://", "https://")):
        return "", "", ""
    base = website.rstrip("/")
    found_email = ""
    found_careers = ""
    found_fb = ""

    pages = [base, f"{base}/contact", f"{base}/contact-us", f"{base}/careers"]
    for page_url in pages:
        html = _fetch_html(page_url, timeout=4)
        if not html:
            continue
        if not found_email:
            # Check mailto: first for highest accuracy
            mailtos = re.findall(r'mailto:([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})', html, re.I)
            if mailtos:
                found_email = extract_first_public_email(" ".join(mailtos))
            if not found_email:
                found_email = extract_first_public_email(html)
        if not found_careers:
            m_car = re.search(r'href=["\']([^"\']*(?:career|jobs|hiring)[^"\']*)["\']', html, re.I)
            if m_car:
                href = m_car.group(1).strip()
                if href.startswith("/"):
                    found_careers = urllib.parse.urljoin(base + "/", href)
                elif href.startswith("http"):
                    found_careers = href
        if not found_fb:
            for fb_m in re.findall(r'href=["\'](https?://(?:www\.|m\.)?facebook\.com/[^"\'\s?#]+)["\']', html, re.I):
                fb_low = fb_m.lower()
                if any(bad in fb_low for bad in ("/sharer", "/share", "/tr?", "/plugins/", "/dialog/", "facebook.com/facebook")):
                    continue
                found_fb = fb_m.rstrip("/")
                break
        if found_email and found_careers and found_fb:
            break
    return found_email, found_careers, found_fb


_JOB_TITLE_ROLE_RE = re.compile(
    r"\b(?:developer|engineer|programmer|qa|tester|analyst|support|helpdesk|"
    r"technician|administrator|sysadmin|devops|architect|designer|ui/ux|"
    r"specialist|coordinator|assistant|associate|intern|trainee|encoder|"
    r"operator|officer|manager|lead|consultant|staff|clerk|representative)\b",
    re.I,
)
_BOILERPLATE_TITLE_RE = re.compile(
    r"^(?:apply\s*now|view\s*all|learn\s*more|read\s*more|careers?|join\s*(?:our\s*team|us)|"
    r"work\s*with\s*us|about\s*us|contact(?:\s*us)?|privacy(?:\s*policy)?|cookie(?:\s*policy)?|"
    r"terms(?:\s*of\s*service)?|log\s*in|sign\s*in|blog|news|services?|portfolio|case\s*stud(?:y|ies)|"
    r"home|see\s*all|explore|submit|send\s*resume|back\s*to\s*top)$",
    re.I,
)
_JOB_LINK_HINT_RE = re.compile(
    r"(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|myworkdayjobs\.com|"
    r"breezy\.hr|bamboohr\.com|smartrecruiters\.com|zohorecruit|recruitee\.com|"
    r"docs\.google\.com/forms|forms\.gle|typeform\.com|jotform\.com|"
    r"/career|/job|/position|/opening|/apply|/vacancy|/opportunity)",
    re.I,
)
_HIRING_PAGE_SIGNAL_RE = re.compile(
    r"\b(?:open\s+positions?|we\s+are\s+hiring|we're\s+hiring|current\s+openings?|"
    r"job\s+openings?|responsibilities|qualifications|requirements|job\s+description|"
    r"apply\s+now|vacancies)\b",
    re.I,
)
_BOARD_DOMAIN_RE = re.compile(
    r"(?:jobstreet\.|indeed\.|linkedin\.|kalibrr\.|bossjob\.|talent\.com|"
    r"foundit\.|philjobnet\.|onlinejobs\.ph|glassdoor\.)",
    re.I,
)


def _clean_job_title_text(raw: str) -> str:
    return re.sub(r"\s+", " ", str(raw or "")).strip(" \t\r\n|•·-–—")


def _is_valid_job_title(title: str, min_len: int = 6, max_len: int = 100) -> bool:
    if not title or len(title) < min_len or len(title) > max_len:
        return False
    if _BOILERPLATE_TITLE_RE.match(title):
        return False
    return bool(_JOB_TITLE_ROLE_RE.search(title))


def extract_careers_jobs_from_html(
    html: str,
    page_url: str,
    company: Dict[str, Any],
    *,
    max_per_company: int = 12,
) -> List[Any]:
    """Extract genuine open job postings from a company's careers/jobs HTML page."""
    if not html or not company or not company.get("name"):
        return []
    from src.classifier import classify_experience_level, classify_role
    from src.models import MANILA, Job

    comp_name = str(company["name"]).strip()
    comp_loc = str(company.get("location") or "Bulacan / North QC Corridor").strip()
    today_manila = datetime.now(MANILA).strftime("%Y-%m-%d")

    soup = BeautifulSoup(html, "html.parser")
    results: List[Job] = []
    seen_titles = set()

    def _add_job(title: str, url: str, desc: str = "", date_posted: str = "") -> None:
        clean_t = _clean_job_title_text(title)
        key = clean_t.lower()
        if not clean_t or key in seen_titles or len(results) >= max_per_company:
            return
        seen_titles.add(key)
        full_desc = (desc or f"Direct careers posting from {comp_name} ({url}).").strip()
        if len(full_desc) > 2000:
            full_desc = full_desc[:1997] + "..."
        results.append(
            Job(
                title=clean_t,
                company=comp_name,
                location=comp_loc,
                platform="Company Careers",
                tier=1,
                job_url=url or page_url,
                role_category=classify_role(clean_t, full_desc),
                experience_level=classify_experience_level(clean_t, full_desc, platform="Company Careers"),
                date_posted=date_posted or today_manila,
                description=full_desc,
                notes=f"Direct company careers page: {page_url}",
            )
        )

    # Pass 1: JSON-LD JobPosting
    for script in soup.find_all("script", attrs={"type": re.compile(r"ld\+json", re.I)}):
        raw_json = script.string or script.get_text() or ""
        if not raw_json.strip():
            continue
        try:
            payload = json.loads(raw_json)
        except Exception:
            continue
        items: List[Dict[str, Any]] = []
        if isinstance(payload, dict):
            if isinstance(payload.get("@graph"), list):
                items.extend([x for x in payload["@graph"] if isinstance(x, dict)])
            else:
                items.append(payload)
        elif isinstance(payload, list):
            items.extend([x for x in payload if isinstance(x, dict)])
        for item in items:
            raw_type = item.get("@type")
            types = [raw_type] if isinstance(raw_type, str) else (raw_type if isinstance(raw_type, list) else [])
            if not any(str(t).lower() == "jobposting" for t in types):
                continue
            title = _clean_job_title_text(str(item.get("title") or item.get("name") or ""))
            if not title:
                continue
            job_url = str(item.get("url") or page_url).strip()
            if job_url.startswith("/"):
                job_url = urllib.parse.urljoin(page_url, job_url)
            desc = str(item.get("description") or "").strip()
            date_posted = str(item.get("datePosted") or "").strip()
            _add_job(title, job_url, desc=desc, date_posted=date_posted)

    # Pass 2: HTML job links & headings (strip nav/header/footer/scripts)
    for tag in soup(["nav", "header", "footer", "script", "style", "noscript"]):
        tag.decompose()
    body_text = soup.get_text(" ", strip=True)
    has_hiring_signal = bool(_HIRING_PAGE_SIGNAL_RE.search(body_text))

    for a in soup.find_all("a", href=True):
        if len(results) >= max_per_company:
            break
        href = str(a.get("href") or "").strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        title = _clean_job_title_text(a.get_text(" ", strip=True))
        if not _is_valid_job_title(title, min_len=6, max_len=100):
            continue
        resolved = urllib.parse.urljoin(page_url, href)
        if _JOB_LINK_HINT_RE.search(resolved) or has_hiring_signal:
            _add_job(title, resolved)

    if not results and has_hiring_signal:
        for h in soup.find_all(["h2", "h3", "h4"]):
            if len(results) >= max_per_company:
                break
            title = _clean_job_title_text(h.get_text(" ", strip=True))
            if _is_valid_job_title(title, min_len=6, max_len=90):
                _add_job(title, page_url)

    return results


def crawl_company_careers_jobs(
    companies: List[Dict[str, Any]],
    *,
    max_workers: int = 8,
    stop_event=None,
    overall_timeout: float = 45.0,
) -> List[Any]:
    """Crawl local company websites/careers pages in parallel and return genuine open Job objects."""
    if not companies:
        return []

    def _candidate_urls(comp: Dict[str, Any]) -> List[str]:
        urls: List[str] = []
        careers_url = str(comp.get("careers_url") or "").strip()
        website = str(comp.get("website") or "").strip()
        if careers_url.startswith(("http://", "https://")) and not _BOARD_DOMAIN_RE.search(careers_url):
            urls.append(careers_url)
        if website.startswith(("http://", "https://")) and not _BOARD_DOMAIN_RE.search(website):
            base = website.rstrip("/")
            for suffix in ("/careers", "/jobs", "/hiring"):
                u = f"{base}{suffix}"
                if u not in urls:
                    urls.append(u)
        return urls[:3]

    targets = [(c, _candidate_urls(c)) for c in companies]
    targets = [(c, urls) for c, urls in targets if urls]
    if not targets:
        return []

    def _crawl_one(pair: Tuple[Dict[str, Any], List[str]]) -> List[Any]:
        comp, urls = pair
        for url in urls:
            if stop_event is not None and stop_event.is_set():
                return []
            html = _fetch_html(url, timeout=4)
            if not html:
                continue
            jobs = extract_careers_jobs_from_html(html, url, comp)
            if jobs:
                return jobs
        return []

    collected: List[Any] = []
    pool = concurrent.futures.ThreadPoolExecutor(max_workers=max_workers)
    try:
        futures = [pool.submit(_crawl_one, pair) for pair in targets]
        done, _pending = concurrent.futures.wait(futures, timeout=overall_timeout)
        for fut in done:
            if stop_event is not None and stop_event.is_set():
                break
            try:
                jobs = fut.result()
                if jobs:
                    collected.extend(jobs)
            except Exception:
                continue
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    return collected


def harvest_osm_overpass(timeout: int = 20) -> List[Dict[str, str]]:
    """Query OpenStreetMap Overpass API for IT offices, companies, hospitals & colleges near SJDM/Bulacan/Fairview."""
    # BBox covering Valenzuela, Caloocan, Fairview, Novaliches, Commonwealth, SJDM, Marilao, Meycauayan, Sta Maria, Malolos
    bbox = "14.64,120.92,14.90,121.15"
    query = f"""
    [out:json][timeout:18];
    (
      node["office"~"it|company|telecommunication"]["name"]({bbox});
      way["office"~"it|company|telecommunication"]["name"]({bbox});
      node["amenity"~"hospital|college|university"]["name"]["website"]({bbox});
      way["amenity"~"hospital|college|university"]["name"]["website"]({bbox});
    );
    out center 120;
    """
    data = urllib.parse.urlencode({"data": query}).encode("utf-8")
    req = urllib.request.Request(
        "https://overpass-api.de/api/interpreter",
        data=data,
        headers={**HEADERS, "Content-Type": "application/x-www-form-urlencoded"},
    )
    results: List[Dict[str, str]] = []
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception:
        return results

    for el in payload.get("elements") or []:
        tags = el.get("tags") or {}
        name = str(tags.get("name") or "").strip()
        if not name or len(name) < 3:
            continue
        website = str(tags.get("website") or tags.get("contact:website") or "").strip()
        email = str(tags.get("email") or tags.get("contact:email") or "").strip().lower()
        phone = str(tags.get("phone") or tags.get("contact:phone") or "").strip()
        fb = str(tags.get("contact:facebook") or "").strip()
        city = str(tags.get("addr:city") or tags.get("addr:suburb") or tags.get("addr:barangay") or "").strip()
        street = str(tags.get("addr:street") or "").strip()
        loc = ", ".join(filter(None, [street, city])) or "Bulacan / North QC Corridor"

        amenity = str(tags.get("amenity") or "")
        office = str(tags.get("office") or "")
        if amenity == "hospital":
            category = "Hospital / Healthcare"
        elif amenity in ("college", "university"):
            category = "School / Academy"
        elif office == "it":
            category = "Software / Agency"
        else:
            category = "Corporate / Retail"

        tier = classify_bulacan_tier(loc) or "1-Ride Corridor"
        results.append({
            "name": name,
            "category": category,
            "location": loc,
            "commute_tier": tier,
            "website": website,
            "contact_email": email,
            "contact_phone": phone,
            "facebook_url": fb,
            "source": "osm_overpass",
            "notes": f"Harvested from OpenStreetMap ({office or amenity})",
        })
    return results


def run_harvest(db_path: str = "data/jobs.db", crawl_emails: bool = True, include_osm: bool = True) -> Dict[str, Any]:
    init_bulacan_outreach(db_path)
    seeded = 0
    emails_found = 0

    all_records = list(SEED_COMPANIES)
    osm_count = 0
    if include_osm:
        osm_rows = harvest_osm_overpass()
        osm_count = len(osm_rows)
        all_records.extend(osm_rows)

    def _enrich(rec: Dict[str, str]) -> Tuple[Dict[str, str], bool]:
        item = dict(rec)
        item.setdefault("source", "seed")
        got_email = False
        if crawl_emails and item.get("website") and (not item.get("contact_email") or not item.get("facebook_url")):
            email, careers, fb = enrich_company_from_website(item["website"])
            if email and not item.get("contact_email"):
                item["contact_email"] = email
                got_email = True
            if careers and not item.get("careers_url"):
                item["careers_url"] = careers
            if fb and not item.get("facebook_url"):
                item["facebook_url"] = fb
        return item, got_email

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        enriched = list(pool.map(_enrich, all_records))

    for item, got_email in enriched:
        if got_email:
            emails_found += 1
        upsert_outreach_company(db_path, item)
        seeded += 1

    synced = sync_companies_from_jobs(db_path, include_full_qc=True)
    return {
        "processed": seeded,
        "osm_discovered": osm_count,
        "emails_crawled": emails_found,
        "synced_from_jobs": synced.get("synced", 0),
    }


def main():
    parser = argparse.ArgumentParser(description="Harvest Near-Bulacan & 1-Ride companies + public emails")
    parser.add_argument("--db", default=os.environ.get("JOB_ACCEL_DB", "data/jobs.db"))
    parser.add_argument("--no-crawl", action="store_true", help="Skip live website email crawling")
    parser.add_argument("--no-osm", action="store_true", help="Skip OpenStreetMap Overpass query")
    args = parser.parse_args()
    res = run_harvest(db_path=args.db, crawl_emails=not args.no_crawl, include_osm=not args.no_osm)
    print(json.dumps(res, indent=2))


if __name__ == "__main__":
    main()
