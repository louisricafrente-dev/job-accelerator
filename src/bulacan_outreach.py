"""Near-Bulacan / SJDM 1-Ride Corridor matcher & Direct Company Outreach backend."""
import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from src.database import get_db_connection, normalize_company


def _connect(db_path: str):
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    return conn


def get_outreach_company(db_path: str, company_id: int) -> Optional[Dict[str, Any]]:
    init_bulacan_outreach(db_path)
    conn = _connect(db_path)
    try:
        row = conn.execute("SELECT * FROM outreach_companies WHERE id = ?", (company_id,)).fetchone()
        return _row_to_company(dict(row)) if row else None
    finally:
        conn.close()

BULACAN_CORE_TERMS = (
    "san jose del monte", "sjdm", "csjdm", "bulacan",
    "marilao", "meycauayan", "santa maria", "sta. maria", "sta maria",
    "bocaue", "balagtas", "guiguinto", "malolos", "plaridel",
    "norzagaray", "baliwag", "baliuag", "obando", "pulilan",
    "calumpit", "san rafael", "san ildefonso", "san miguel",
    "pandi", "bustos", "hagonoy", "paombong", "angat",
    "altaraza", "tungkong mangga", "muzon", "sapang palay", "graceville", "gaya-gaya",
)

NEAR_CORRIDOR_TERMS = (
    "fairview", "novaliches", "caloocan", "north caloocan",
    "commonwealth", "regalado", "technohub", "up-ayala", "up ayala",
    "valenzuela", "mindanao ave", "lagro", "zabarte", "quirino highway",
    "sm fairview", "fairview terraces", "batasan", "litex", "diliman",
    "north edsa", "vertis north", "trinoma", "sm north", "munoz", "muñoz",
)

FULL_QC_TERMS = (
    "quezon city", "cubao", "eastwood", "libis", "araneta",
    "timog", "tomas morato", "katipunan", "kamuning", "diliman",
)

# Ordered outreach funnel, aligned with the job Pipeline stages.
OUTREACH_STATUSES = (
    "new", "drafted", "emailed", "follow_up", "replied",
    "screening", "tech_exam", "interview", "offer",
    "rejected", "not_interested", "bounced",
)
VALID_OUTREACH_STATUSES = set(OUTREACH_STATUSES)
VALID_COMMUTE_TIERS = {"SJDM / Bulacan", "1-Ride Corridor", "Quezon City"}
VALID_CATEGORIES = {
    "Software / Agency",
    "BPO / Tech Support",
    "Corporate / Retail",
    "Hospital / Healthcare",
    "School / Academy",
    "Industrial / Logistics",
    "Government / LGU",
    "Startup",
}

_EMAIL_RE = re.compile(r"([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})")
_IGNORED_EMAIL_DOMAINS = (
    "example.com", "email.com", "domain.com", "yoursite.com",
    "sentry.io", "wixpress.com", "schema.org",
    "w3.org", "wordpress.org", "gravatar.com", "googleapis.com",
    "facebook.com", "twitter.com", "instagram.com", "linkedin.com",
)

SCHEMA = """CREATE TABLE IF NOT EXISTS outreach_companies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    normalized_name TEXT UNIQUE NOT NULL,
    category TEXT NOT NULL DEFAULT 'Software / Agency',
    location TEXT NOT NULL DEFAULT '',
    commute_tier TEXT NOT NULL DEFAULT 'SJDM / Bulacan',
    website TEXT DEFAULT '',
    careers_url TEXT DEFAULT '',
    contact_email TEXT DEFAULT '',
    contact_phone TEXT DEFAULT '',
    facebook_url TEXT DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual',
    outreach_status TEXT NOT NULL DEFAULT 'new',
    notes TEXT DEFAULT '',
    last_contacted_at TEXT DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_outreach_status ON outreach_companies(outreach_status, commute_tier, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_outreach_tier ON outreach_companies(commute_tier, category);
"""


def init_bulacan_outreach(db_path: str) -> None:
    conn = _connect(db_path)
    try:
        for stmt in SCHEMA.split(";"):
            if stmt.strip():
                conn.execute(stmt)
        conn.commit()
    finally:
        conn.close()


def classify_bulacan_tier(location: str = "", title: str = "") -> str:
    """Return commute tier label from SJDM, Bulacan, or empty string if outside corridor."""
    haystack = f"{location or ''} {title or ''}".lower()
    if not haystack.strip():
        return ""
    if any(term in haystack for term in BULACAN_CORE_TERMS):
        return "SJDM / Bulacan"
    if any(term in haystack for term in NEAR_CORRIDOR_TERMS):
        return "1-Ride Corridor"
    if any(term in haystack for term in FULL_QC_TERMS) or re.search(r"\bqc\b", haystack):
        return "Quezon City"
    return ""


def bulacan_location_sql(include_full_qc: bool = False) -> Tuple[str, List[str]]:
    """Build SQL WHERE predicate matching Near-Bulacan / 1-Ride corridor jobs."""
    terms = list(BULACAN_CORE_TERMS) + list(NEAR_CORRIDOR_TERMS)
    if include_full_qc:
        terms.extend(FULL_QC_TERMS)

    subclauses: List[str] = []
    params: List[str] = []
    for term in terms:
        like_val = f"%{term}%"
        subclauses.append("(lower(COALESCE(location, '')) LIKE ? OR lower(COALESCE(title, '')) LIKE ?)")
        params.extend([like_val, like_val])
    if include_full_qc:
        subclauses.append("(lower(COALESCE(location, '')) LIKE '%, qc%' OR lower(COALESCE(location, '')) LIKE '% qc %' OR lower(COALESCE(location, '')) = 'qc')")
    return "(" + " OR ".join(subclauses) + ")", params


def extract_first_public_email(text: str) -> str:
    """Extract the best public contact/HR email from arbitrary text."""
    if not text:
        return ""
    candidates = []
    for match in _EMAIL_RE.findall(text):
        email = match.strip().strip(".,;:)>]").lower()
        if "@" not in email:
            continue
        domain = email.split("@", 1)[1]
        if any(domain == bad or domain.endswith("." + bad) for bad in _IGNORED_EMAIL_DOMAINS):
            continue
        if email.endswith((".png", ".jpg", ".jpeg", ".svg", ".webp", ".gif", ".css", ".js")):
            continue
        candidates.append(email)
    if not candidates:
        return ""
    # Prefer careers/hr/recruitment/jobs/talent emails over generic info@
    priority_prefixes = ("careers@", "career@", "hr@", "hiring@", "recruitment@", "recruit@", "talent@", "jobs@", "apply@", "people@")
    for pref in priority_prefixes:
        for c in candidates:
            if c.startswith(pref):
                return c
    return candidates[0]


def _row_to_company(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": int(row["id"]),
        "name": str(row.get("name") or ""),
        "normalized_name": str(row.get("normalized_name") or ""),
        "category": str(row.get("category") or "Software / Agency"),
        "location": str(row.get("location") or ""),
        "commute_tier": str(row.get("commute_tier") or "SJDM / Bulacan"),
        "website": str(row.get("website") or ""),
        "careers_url": str(row.get("careers_url") or ""),
        "contact_email": str(row.get("contact_email") or ""),
        "contact_phone": str(row.get("contact_phone") or ""),
        "facebook_url": str(row.get("facebook_url") or ""),
        "source": str(row.get("source") or "manual"),
        "outreach_status": str(row.get("outreach_status") or "new"),
        "notes": str(row.get("notes") or ""),
        "last_contacted_at": str(row.get("last_contacted_at") or ""),
        "created_at": str(row.get("created_at") or ""),
        "updated_at": str(row.get("updated_at") or ""),
    }


def upsert_outreach_company(db_path: str, data: Dict[str, Any]) -> Dict[str, Any]:
    """Insert or enrich a company in outreach_companies without clobbering outreach progress."""
    name = str(data.get("name") or "").strip()
    if not name:
        raise ValueError("Company name is required")

    norm = normalize_company(name) or re.sub(r"\s+", " ", name.lower()).strip()
    location = str(data.get("location") or "").strip()
    commute_tier = str(data.get("commute_tier") or "").strip()
    if commute_tier not in VALID_COMMUTE_TIERS:
        commute_tier = classify_bulacan_tier(location) or "SJDM / Bulacan"

    category = str(data.get("category") or "Software / Agency").strip()
    if category not in VALID_CATEGORIES:
        category = "Software / Agency"

    outreach_status = str(data.get("outreach_status") or "new").strip().lower()
    if outreach_status not in VALID_OUTREACH_STATUSES:
        outreach_status = "new"

    website = str(data.get("website") or "").strip()
    careers_url = str(data.get("careers_url") or "").strip()
    contact_email = str(data.get("contact_email") or "").strip().lower()
    contact_phone = str(data.get("contact_phone") or "").strip()
    facebook_url = str(data.get("facebook_url") or "").strip()
    source = str(data.get("source") or "manual").strip()
    notes = str(data.get("notes") or "").strip()
    last_contacted_at = str(data.get("last_contacted_at") or "").strip()

    init_bulacan_outreach(db_path)
    conn = _connect(db_path)
    try:
        existing = conn.execute(
            "SELECT * FROM outreach_companies WHERE normalized_name = ?",
            (norm,),
        ).fetchone()

        if existing:
            ex = dict(existing)
            conn.execute(
                """
                UPDATE outreach_companies
                SET name = ?,
                    category = ?,
                    location = ?,
                    commute_tier = ?,
                    website = ?,
                    careers_url = ?,
                    contact_email = ?,
                    contact_phone = ?,
                    facebook_url = ?,
                    notes = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
                """,
                (
                    name or ex["name"],
                    category if data.get("category") else ex["category"],
                    location or ex["location"],
                    commute_tier if data.get("commute_tier") or not ex["commute_tier"] else ex["commute_tier"],
                    website or ex["website"],
                    careers_url or ex["careers_url"],
                    contact_email or ex["contact_email"],
                    contact_phone or ex["contact_phone"],
                    facebook_url or ex["facebook_url"],
                    notes or ex["notes"],
                    ex["id"],
                ),
            )
            conn.commit()
            row = conn.execute("SELECT * FROM outreach_companies WHERE id = ?", (ex["id"],)).fetchone()
            return _row_to_company(dict(row))

        cursor = conn.execute(
            """
            INSERT INTO outreach_companies (
                name, normalized_name, category, location, commute_tier,
                website, careers_url, contact_email, contact_phone, facebook_url,
                source, outreach_status, notes, last_contacted_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                name, norm, category, location, commute_tier,
                website, careers_url, contact_email, contact_phone, facebook_url,
                source, outreach_status, notes, last_contacted_at,
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM outreach_companies WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return _row_to_company(dict(row))
    finally:
        conn.close()


def update_outreach_company(db_path: str, company_id: int, changes: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    init_bulacan_outreach(db_path)
    conn = _connect(db_path)
    try:
        existing = conn.execute("SELECT * FROM outreach_companies WHERE id = ?", (company_id,)).fetchone()
        if not existing:
            return None

        allowed = {
            "name", "category", "location", "commute_tier", "website",
            "careers_url", "contact_email", "contact_phone", "facebook_url",
            "outreach_status", "notes", "last_contacted_at",
        }
        sets = []
        params: List[Any] = []
        for key, val in changes.items():
            if key not in allowed or val is None:
                continue
            val_str = str(val).strip()
            if key == "outreach_status":
                val_str = val_str.lower()
                if val_str not in VALID_OUTREACH_STATUSES:
                    raise ValueError(f"Invalid outreach_status: {val_str}")
                if val_str in ("emailed", "follow_up") and not changes.get("last_contacted_at"):
                    sets.append("last_contacted_at = ?")
                    params.append(datetime.now().strftime("%Y-%m-%d"))
            if key == "contact_email":
                val_str = val_str.lower()
            sets.append(f"{key} = ?")
            params.append(val_str)

        if not sets:
            return _row_to_company(dict(existing))

        sets.append("updated_at = CURRENT_TIMESTAMP")
        params.append(company_id)
        conn.execute(f"UPDATE outreach_companies SET {', '.join(sets)} WHERE id = ?", params)
        conn.commit()
        row = conn.execute("SELECT * FROM outreach_companies WHERE id = ?", (company_id,)).fetchone()
        return _row_to_company(dict(row)) if row else None
    finally:
        conn.close()


def delete_outreach_company(db_path: str, company_id: int) -> bool:
    init_bulacan_outreach(db_path)
    conn = _connect(db_path)
    try:
        cur = conn.execute("DELETE FROM outreach_companies WHERE id = ?", (company_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()


def list_outreach_companies(
    db_path: str,
    status: str = "all",
    tier: str = "all",
    category: str = "all",
    search: str = "",
    has_email_only: bool = False,
    limit: int = 200,
    offset: int = 0,
) -> Dict[str, Any]:
    init_bulacan_outreach(db_path)
    conn = _connect(db_path)
    try:
        clauses: List[str] = []
        params: List[Any] = []
        if status and status.lower() != "all":
            clauses.append("outreach_status = ?")
            params.append(status.lower().strip())
        if tier and tier.lower() != "all":
            clauses.append("commute_tier = ?")
            params.append(tier.strip())
        if category and category.lower() != "all":
            clauses.append("category = ?")
            params.append(category.strip())
        if has_email_only:
            clauses.append("COALESCE(contact_email, '') != ''")
        if search and search.strip():
            q = f"%{search.strip()}%"
            clauses.append("(name LIKE ? OR location LIKE ? OR category LIKE ? OR contact_email LIKE ? OR notes LIKE ?)")
            params.extend([q, q, q, q, q])

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        total_row = conn.execute(f"SELECT COUNT(*) AS cnt FROM outreach_companies {where_sql}", params).fetchone()
        total = int(total_row["cnt"]) if total_row else 0

        rows = conn.execute(
            f"""
            SELECT * FROM outreach_companies
            {where_sql}
            ORDER BY
                CASE commute_tier
                    WHEN 'SJDM / Bulacan' THEN 1
                    WHEN '1-Ride Corridor' THEN 2
                    ELSE 3
                END,
                CASE WHEN COALESCE(contact_email, '') != '' THEN 0 ELSE 1 END,
                updated_at DESC, id DESC
            LIMIT ? OFFSET ?
            """,
            params + [limit, offset],
        ).fetchall()

        stats = _get_stats_conn(conn)
        return {
            "companies": [_row_to_company(dict(r)) for r in rows],
            "total": total,
            "stats": stats,
            "statuses": list(OUTREACH_STATUSES),
        }
    finally:
        conn.close()


def _get_stats_conn(conn) -> Dict[str, int]:
    rows = conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN COALESCE(contact_email, '') != '' THEN 1 ELSE 0 END) AS with_email,
            SUM(CASE WHEN outreach_status = 'new' THEN 1 ELSE 0 END) AS new_count,
            SUM(CASE WHEN outreach_status = 'emailed' THEN 1 ELSE 0 END) AS emailed_count,
            SUM(CASE WHEN outreach_status = 'replied' THEN 1 ELSE 0 END) AS replied_count,
            SUM(CASE WHEN commute_tier = 'SJDM / Bulacan' THEN 1 ELSE 0 END) AS bulacan_core,
            SUM(CASE WHEN commute_tier = '1-Ride Corridor' THEN 1 ELSE 0 END) AS one_ride,
            SUM(CASE WHEN commute_tier = 'Quezon City' THEN 1 ELSE 0 END) AS qc_count
        FROM outreach_companies
        """
    ).fetchone()
    if not rows:
        return {"total": 0, "with_email": 0, "new": 0, "emailed": 0, "replied": 0, "bulacan_core": 0, "one_ride": 0, "qc": 0}
    d = dict(rows)
    return {
        "total": int(d.get("total") or 0),
        "with_email": int(d.get("with_email") or 0),
        "new": int(d.get("new_count") or 0),
        "emailed": int(d.get("emailed_count") or 0),
        "replied": int(d.get("replied_count") or 0),
        "bulacan_core": int(d.get("bulacan_core") or 0),
        "one_ride": int(d.get("one_ride") or 0),
        "qc": int(d.get("qc_count") or 0),
    }


def sync_companies_from_jobs(db_path: str, include_full_qc: bool = True, limit: int = 300) -> Dict[str, int]:
    """Harvest unique Near-Bulacan / 1-Ride companies already present in the jobs table."""
    init_bulacan_outreach(db_path)
    loc_sql, loc_params = bulacan_location_sql(include_full_qc=include_full_qc)
    conn = _connect(db_path)
    try:
        rows = conn.execute(
            f"""
            SELECT company, location, title, job_url, description, role_category
            FROM jobs
            WHERE {loc_sql}
              AND COALESCE(company, '') != ''
              AND lower(company) NOT IN ('confidential', 'company confidential', 'private advertiser', 'unknown', 'n/a', 'undisclosed')
            ORDER BY date_posted DESC, id DESC
            LIMIT ?
            """,
            loc_params + [limit],
        ).fetchall()
    finally:
        conn.close()

    added = 0
    seen = set()
    for row in rows:
        r = dict(row)
        cname = str(r.get("company") or "").strip()
        norm = normalize_company(cname)
        if not norm or norm in seen:
            continue
        seen.add(norm)
        loc = str(r.get("location") or "").strip()
        tier = classify_bulacan_tier(loc, str(r.get("title") or ""))
        if not tier:
            continue
        email = extract_first_public_email(str(r.get("description") or ""))
        role_cat = str(r.get("role_category") or "")
        if "IT" in role_cat or "Support" in str(r.get("title") or ""):
            cat = "Corporate / Retail"
        else:
            cat = "Software / Agency"
        upsert_outreach_company(
            db_path,
            {
                "name": cname,
                "category": cat,
                "location": loc,
                "commute_tier": tier,
                "careers_url": str(r.get("job_url") or ""),
                "contact_email": email,
                "source": "jobs_db",
                "notes": f"Synced from Job Accelerator posting: {r.get('title') or ''}",
            },
        )
        added += 1
    return {"synced": added}


def generate_cold_email_draft(company: Dict[str, Any]) -> Dict[str, str]:
    """Generate a truthful, anti-slop cold outreach email grounded in Louis Michael Ricafrente's profile."""
    name = str(company.get("name") or "your team").strip()
    category = str(company.get("category") or "Software / Agency").strip()
    location = str(company.get("location") or "Bulacan / North QC").strip()

    if category in ("Hospital / Healthcare", "School / Academy", "Industrial / Logistics", "Government / LGU"):
        role_focus = "Junior Software Developer / IT Support / MIS Staff"
        body = (
            f"Hi {name} HR / IT Team,\n\n"
            f"I'm Louis Michael Ricafrente, a BS Information Systems graduate (GWA 1.6371, Best Capstone Project & Best OJT Awardee) "
            f"looking for an on-site or hybrid {role_focus} role near {location}.\n\n"
            f"I have hands-on experience building production software and troubleshooting hardware/systems:\n"
            f"- Android & Full-Stack Development at HeroApps (Kotlin, Jetpack Compose, Firebase, REST APIs; shipped Google Play apps with 50K+ downloads and 5.0/5.0 rating)\n"
            f"- Built Museo Bulawan MIS (React, Node.js, Express, MySQL, Socket.IO) and desktop inventory/automation tools (Java, C#/.NET, MySQL)\n"
            f"- Practical PC/mobile hardware diagnostics, OS/software troubleshooting, and 1-on-1 user technical support\n\n"
            f"Even if you don't have a public opening right now, I'd love to share my resume in case your IT or systems team needs an extra pair of hands. "
            f"I'm available for immediate on-site work.\n\n"
            f"Portfolio: https://louisricafrente-dev.vercel.app\n"
            f"GitHub: https://github.com/louisricafrente-dev\n"
            f"Phone: +63 905 668 6509\n\n"
            f"Best regards,\n"
            f"Louis Michael Ricafrente"
        )
    else:
        role_focus = "Junior Software / Android / Full-Stack Developer"
        body = (
            f"Hi {name} Team,\n\n"
            f"I'm Louis Michael Ricafrente, a BS Information Systems graduate (GWA 1.6371, Best OJT & Best Capstone Awardee) "
            f"reaching out to ask if you have any upcoming openings for a {role_focus} or Junior QA / IT role near {location}.\n\n"
            f"Quick snapshot of what I've shipped:\n"
            f"- Android Developer at HeroApps Software Development Services: top contributor (340+ commits) on MLBB Game Guide (50K+ Google Play downloads, 5.0/5.0 rating) using Kotlin, Jetpack Compose, Hilt, Room DB, and Firebase; also built cross-platform features in Compose Multiplatform (Android & iOS) and a custom Media3/ExoPlayer video engine\n"
            f"- Full-Stack Web: built Museo Bulawan MIS (React, Node.js, Express, MySQL, Socket.IO) and The Retro Rack (PHP, MySQL, JS)\n"
            f"- Strong Git workflow, API integration, bug triage, and fast ramp-up on existing codebases\n\n"
            f"I'm based nearby and available for immediate on-site, hybrid, or remote work. Happy to send my resume or hop on a quick call if your team is hiring soon.\n\n"
            f"Portfolio: https://louisricafrente-dev.vercel.app\n"
            f"GitHub: https://github.com/louisricafrente-dev\n"
            f"LinkedIn: https://linkedin.com/in/louisricafrente-dev\n"
            f"Phone: +63 905 668 6509\n\n"
            f"Best regards,\n"
            f"Louis Michael Ricafrente"
        )

    return {
        "to": str(company.get("contact_email") or ""),
        "subject": f"Application / Inquiry: {role_focus} - Louis Michael Ricafrente",
        "body": body,
    }
