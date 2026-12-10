import atexit
import io
import csv
import json
import sqlite3
import os
import re
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple
from src.models import Job, normalize_date, clean_url
from src.classifier import is_work_authorized_location, classify_experience_level

VALID_STATUSES = {"new", "saved", "in_progress", "applied", "ignored"}
VALID_STAGES = {"applied", "hr_screening", "tech_exam", "final_interview", "offer", "rejected", "screening", "interview", "technical", "withdrawn"}

def normalize_company(name: str) -> str:
    if not name:
        return ""
    s = name.lower().strip()
    s = re.sub(r"\b(inc|incorporated|corp|corporation|llc|ltd|limited|pvt|co|gmbh|solutions|technologies|technology|philippines|ph)\b\.?", "", s)
    s = re.sub(r"[^\w\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def normalize_title(title: str) -> str:
    if not title:
        return ""
    s = title.lower().strip()
    s = re.sub(r"[\(\[\{]\s*(remote|hybrid|wfh|full[\s\-]*time|part[\s\-]*time|philippines|day\s*shift|night\s*shift)\s*[\)\]\}]", "", s)
    s = re.sub(r"[^\w\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip()

def normalize_location(loc: str) -> str:
    if not loc:
        return ""
    s = loc.lower().strip()
    s = re.sub(r"\bp\d+\b", "", s)
    s = re.sub(r"\b\d{4,5}\b", "", s)
    s = re.sub(r"[,\-\/\|]", " ", s)
    s = re.sub(r"\b(city|province|region|ncr|national capital region)\b", "", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s

def is_compatible_location(loc1: str, loc2: str) -> bool:
    if not loc1 or not loc2:
        return True
    l1 = (loc1 or "").strip().lower()
    l2 = (loc2 or "").strip().lower()
    if l1 == l2:
        return True

    remote_keywords = ("remote", "wfh", "work from home", "anywhere", "worldwide")
    if any(k in l1 for k in remote_keywords) and any(k in l2 for k in remote_keywords):
        return True

    n1 = normalize_location(l1)
    n2 = normalize_location(l2)
    if n1 == n2 or n1 in n2 or n2 in n1:
        return True

    ph_cities = {
        "taguig", "makati", "manila", "pasig", "quezon", "mandaluyong",
        "alabang", "muntinlupa", "paranaque", "pasay", "cebu", "davao",
        "clark", "angeles", "pampanga", "cavite", "laguna", "baguio",
        "iloilo", "bacolod", "cagayan"
    }
    tokens1 = set(n1.split())
    tokens2 = set(n2.split())
    matched1 = tokens1.intersection(ph_cities)
    matched2 = tokens2.intersection(ph_cities)
    if matched1 and matched2:
        return bool(matched1.intersection(matched2))

    ph_general = {"philippines", "ph", "metro manila", "remote", "wfh"}
    if any(k in l1 for k in ph_general) and any(k in l2 for k in ph_general):
        return True

    return False

SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    dedup_hash TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    company TEXT NOT NULL,
    location TEXT,
    platform TEXT NOT NULL,
    tier INTEGER NOT NULL,
    job_url TEXT NOT NULL,
    salary TEXT,
    description TEXT DEFAULT '',
    role_category TEXT NOT NULL,
    experience_level TEXT NOT NULL,
    date_posted TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new',
    pipeline_stage TEXT DEFAULT 'applied',
    follow_up_date TEXT,
    application_handling TEXT DEFAULT '',
    notes TEXT,
    sources TEXT DEFAULT '[]',
    applied_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS user_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admin_login_attempts (
    client_key TEXT PRIMARY KEY,
    window_started INTEGER NOT NULL,
    attempts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_level ON jobs(experience_level);
CREATE INDEX IF NOT EXISTS idx_jobs_category ON jobs(role_category);
CREATE INDEX IF NOT EXISTS idx_jobs_tier ON jobs(tier);
CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(job_url);
CREATE INDEX IF NOT EXISTS idx_jobs_status_date ON jobs(status, date_posted DESC, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_date_order ON jobs(date_posted DESC, updated_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_applied_date ON jobs(status, applied_at DESC, updated_at DESC, id DESC);
"""

try:
    import libsql_client
    HAS_LIBSQL = True
except ImportError:
    libsql_client = None
    HAS_LIBSQL = False

class TursoRow:
    def __init__(self, cols, vals):
        self._dict = dict(zip(cols, vals))
        self._vals = vals

    def __getitem__(self, k):
        if isinstance(k, int):
            return self._vals[k]
        return self._dict[k]

    def get(self, k, default=None):
        return self._dict.get(k, default)

    def keys(self):
        return self._dict.keys()

    def values(self):
        return self._dict.values()

    def items(self):
        return self._dict.items()

    def __iter__(self):
        return iter(self._dict.items())

    def __contains__(self, k):
        return k in self._dict

    def __len__(self):
        return len(self._dict)

    def __repr__(self):
        return f"<TursoRow {self._dict}>"

class TursoCursor:
    def __init__(self, client):
        self._client = client
        self._last_rs = None
        self._row_idx = 0
        self.rowcount = -1
        self.lastrowid = None
        self.description = None

    def execute(self, sql, params=None):
        try:
            if params is None:
                self._last_rs = self._client.execute(sql)
            else:
                clean_params = [p if p is not None else None for p in list(params)]
                self._last_rs = self._client.execute(sql, clean_params)
        except Exception as exc:
            if "closed" in str(exc).lower():
                _evict_pooled_turso_client(self._client)
            raise
        self._row_idx = 0
        self.rowcount = getattr(self._last_rs, "rows_affected", 0) if self._last_rs is not None else 0
        self.lastrowid = getattr(self._last_rs, "last_insert_rowid", None) if self._last_rs is not None else None
        self.description = (
            [(c, None, None, None, None, None, None) for c in self._last_rs.columns]
            if self._last_rs is not None and hasattr(self._last_rs, "columns") and self._last_rs.columns
            else None
        )
        return self

    def executemany(self, sql, seq_of_params):
        stmts = [(sql, list(p)) for p in seq_of_params]
        if stmts:
            try:
                self._client.batch(stmts)
            except Exception as exc:
                if "closed" in str(exc).lower():
                    _evict_pooled_turso_client(self._client)
                raise
            self.rowcount = len(stmts)
        else:
            self.rowcount = 0
        return self

    def fetchone(self):
        if self._last_rs is None or self._row_idx >= len(self._last_rs.rows):
            return None
        r = self._last_rs.rows[self._row_idx]
        self._row_idx += 1
        return TursoRow(self._last_rs.columns, r)

    def fetchall(self):
        if self._last_rs is None:
            return []
        rows = [TursoRow(self._last_rs.columns, r) for r in self._last_rs.rows[self._row_idx:]]
        self._row_idx = len(self._last_rs.rows)
        return rows

class TursoConnection:
    def __init__(self, client, close_client: bool = True):
        self._client = client
        self._close_client = close_client
        self.row_factory = None

    def cursor(self):
        return TursoCursor(self._client)

    def execute(self, sql, params=None):
        cur = self.cursor()
        return cur.execute(sql, params)

    def executescript(self, script):
        for stmt in script.strip().split(";"):
            s = stmt.strip()
            if s:
                try:
                    self._client.execute(s)
                except Exception:
                    pass

    def commit(self):
        pass

    def close(self):
        if not self._close_client:
            return
        try:
            self._client.close()
        except Exception:
            pass

_TURSO_CLIENT_POOL: Dict[Tuple[str, str], Any] = {}
_TURSO_POOL_LOCK = threading.Lock()

def _evict_pooled_turso_client(client: Any) -> None:
    with _TURSO_POOL_LOCK:
        for key, pooled in list(_TURSO_CLIENT_POOL.items()):
            if pooled is client:
                _TURSO_CLIENT_POOL.pop(key, None)

class _DaemonTursoThread(threading.Thread):
    def __init__(self, *args, **kwargs):
        kwargs["daemon"] = True
        super().__init__(*args, **kwargs)

def _create_pooled_turso_client(url: str, token: str):
    sync_mod = getattr(libsql_client, "sync", None)
    orig_thread = getattr(getattr(sync_mod, "threading", None), "Thread", None)
    if orig_thread is not None:
        sync_mod.threading.Thread = _DaemonTursoThread
        try:
            return libsql_client.create_client_sync(url, auth_token=token)
        finally:
            sync_mod.threading.Thread = orig_thread
    return libsql_client.create_client_sync(url, auth_token=token)

def close_pooled_turso_clients() -> None:
    with _TURSO_POOL_LOCK:
        clients = list(_TURSO_CLIENT_POOL.values())
        _TURSO_CLIENT_POOL.clear()
    for client in clients:
        try:
            client.close()
        except Exception:
            pass

atexit.register(close_pooled_turso_clients)

def get_turso_url() -> str:
    url = os.environ.get("TURSO_DATABASE_URL", "").strip()
    if not url and os.environ.get("VERCEL"):
        url = "https://job-accelerator-rhettrina.aws-ap-northeast-1.turso.io"
    if url.startswith("libsql://"):
        url = url.replace("libsql://", "https://")
    elif url and not url.startswith("https://") and not url.startswith("http://"):
        url = f"https://{url}"
    return url

def get_turso_token() -> str:
    token = os.environ.get("TURSO_AUTH_TOKEN", "").strip()
    if not token and os.environ.get("VERCEL"):
        raise RuntimeError("TURSO_AUTH_TOKEN must be configured for Vercel")
    return token

def is_turso_active(db_path: str = "") -> bool:
    url = get_turso_url()
    token = get_turso_token()
    if not url or not token:
        return False
    norm = (db_path or "").replace("\\", "/").lower()
    # Isolate guest sandboxes to local SQLite
    if "guest" in norm:
        return False
    # Unit tests targeting temp files (e.g. server_test.db) run locally
    if "_test.db" in norm or "test_" in norm:
        return False
    return True

def get_db_connection(db_path: str = "data/jobs.db", timeout: float = 25.0):
    if is_turso_active(db_path) and not HAS_LIBSQL:
        raise RuntimeError("libsql-client is required for the configured cloud database")
    if is_turso_active(db_path) and HAS_LIBSQL:
        url = get_turso_url()
        token = get_turso_token()
        pool_key = (url, token)
        with _TURSO_POOL_LOCK:
            client = _TURSO_CLIENT_POOL.get(pool_key)
            if client is None or getattr(client, "closed", False):
                client = _create_pooled_turso_client(url, token)
                _TURSO_CLIENT_POOL[pool_key] = client
        return TursoConnection(client, close_client=False)
    conn = sqlite3.connect(db_path, timeout=timeout)
    conn.execute("PRAGMA busy_timeout = 25000;")
    return conn

def init_db(db_path: str = "data/jobs.db") -> None:
    if is_turso_active(db_path):
        conn = get_db_connection(db_path)
        try:
            columns = {row[1] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}
            if "application_handling" not in columns:
                try:
                    conn.execute("ALTER TABLE jobs ADD COLUMN application_handling TEXT DEFAULT ''")
                except Exception:
                    if "application_handling" not in {row[1] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}:
                        raise
                conn.execute("UPDATE jobs SET application_handling='applied_human' WHERE status='applied' AND COALESCE(application_handling, '')=''")
            if "description" not in columns:
                try:
                    conn.execute("ALTER TABLE jobs ADD COLUMN description TEXT DEFAULT ''")
                except Exception:
                    # Another cold start may have completed the same additive migration.
                    columns = {row[1] for row in conn.execute("PRAGMA table_info(jobs)").fetchall()}
                    if "description" not in columns:
                        raise
            migration_key = "entry_description_backfill_20261024_pass4_linkedin_batch2"
            if not conn.execute("SELECT value FROM user_settings WHERE key = ?", (migration_key,)).fetchone():
                enrichments = json.loads(Path(__file__).with_name("entry_description_enrichment_20261022.json").read_text(encoding="utf-8"))
                enrichment_tuples = [(item["description"], item["id"], item["url"]) for item in enrichments]
                for start in range(0, len(enrichment_tuples), 50):
                    conn.cursor().executemany(
                        "UPDATE jobs SET description = ? WHERE id = ? AND job_url = ? AND (description IS NULL OR trim(description) = '')",
                        enrichment_tuples[start:start + 50],
                    )
                rows = conn.execute("SELECT id, title, description FROM jobs WHERE experience_level = 'Mid-Level'").fetchall()
                changes = [("Junior / Entry", row[0]) for row in rows
                           if classify_experience_level(row[1], row[2] or "") == "Junior / Entry"]
                for start in range(0, len(changes), 50):
                    conn.cursor().executemany("UPDATE jobs SET experience_level = ? WHERE id = ? AND experience_level = 'Mid-Level'", changes[start:start + 50])
                conn.execute("INSERT INTO user_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING",
                             (migration_key, str(len(changes))))
        finally:
            conn.close()
        return
    parent = os.path.dirname(db_path)
    if parent and not os.path.exists(parent):
        os.makedirs(parent, exist_ok=True)
    conn = get_db_connection(db_path)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.executescript(SCHEMA)

        # Safe migration for existing DB files
        cursor = conn.cursor()
        cursor.execute("PRAGMA table_info(jobs);")
        existing_cols = {col[1] for col in cursor.fetchall()}
        if "application_handling" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN application_handling TEXT DEFAULT ''")
            conn.execute("UPDATE jobs SET application_handling='applied_human' WHERE status='applied'")
        if "description" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN description TEXT DEFAULT ''")
        if "pipeline_stage" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN pipeline_stage TEXT DEFAULT 'applied';")
        if "follow_up_date" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN follow_up_date TEXT;")
        if "sources" not in existing_cols:
            conn.execute("ALTER TABLE jobs ADD COLUMN sources TEXT DEFAULT '[]';")

        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_stage ON jobs(pipeline_stage);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(job_url);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_status_date ON jobs(status, date_posted DESC, updated_at DESC, id DESC);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_date_order ON jobs(date_posted DESC, updated_at DESC, id DESC);")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_jobs_applied_date ON jobs(status, applied_at DESC, updated_at DESC, id DESC);")
        conn.execute("UPDATE jobs SET date_posted = '' WHERE date_posted IS NULL;")

        # Safe backfill for legacy unclassified junior/entry opportunities
        try:
            cursor.execute("SELECT id, title, experience_level, description FROM jobs WHERE experience_level != 'Junior / Entry';")
            legacy_rows = cursor.fetchall()
            to_update = []
            for row in legacy_rows:
                jid, title, old_lvl = row[0], row[1], row[2]
                new_lvl = classify_experience_level(title, row[3] or "")
                if new_lvl == "Junior / Entry" and old_lvl != "Junior / Entry":
                    to_update.append((new_lvl, jid))
            if to_update:
                cursor.executemany("UPDATE jobs SET experience_level = ? WHERE id = ?;", to_update)
        except Exception:
            pass

        conn.commit()
    finally:
        conn.close()

class ExecutionLeaseLost(RuntimeError):
    pass


def execution_condition(guard):
    return ("EXISTS (SELECT 1 FROM user_settings WHERE key=? "
            "AND json_extract(value, '$.id')=? AND json_extract(value, '$.fence')=? "
            "AND json_extract(value, '$.status')='running' "
            "AND json_extract(value, '$.lease_until')>CAST(strftime('%s','now') AS INTEGER) "
            "AND json_extract(value, '$.expires_at')>CAST(strftime('%s','now') AS INTEGER))",
            [guard["key"], guard["id"], guard["fence"]])


def insert_jobs(db_path: str, jobs: List[Job], *, sync_cache: Optional[dict] = None, execution_guard=None,
                inserted_positions: Optional[List[int]] = None) -> Tuple[int, int]:
    if not jobs:
        return 0, 0
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    added = 0
    skipped = 0
    new_rows = []
    try:
        cursor = conn.cursor()
        cloud = isinstance(conn, TursoConnection)
        pending = []
        catalog = {}
        known_hashes = set()
        catalog_by_url = {}
        if cloud and sync_cache is not None and sync_cache.get("db_path") == db_path and "catalog" in sync_cache:
            catalog = sync_cache["catalog"]
            catalog_by_url = sync_cache.get("catalog_by_url", {})
            known_hashes = sync_cache["known_hashes"]
        elif cloud:
            for row in cursor.execute("SELECT dedup_hash, company, title, location, platform, job_url, salary, description, date_posted, sources, status, experience_level FROM jobs ORDER BY id DESC").fetchall():
                item = dict(row)
                norm_co = normalize_company(item["company"]) or item["company"].strip().lower()
                norm_ti = normalize_title(item["title"]) or item["title"].strip().lower()
                catalog.setdefault((norm_co, norm_ti), []).append(item)
                cu = clean_url(item.get("job_url", ""))
                if cu:
                    catalog_by_url.setdefault(cu, []).append(item)
                try:
                    s_list = json.loads(item["sources"] or "[]")
                    for s in s_list:
                        if isinstance(s, dict) and s.get("url"):
                            scu = clean_url(s["url"])
                            if scu and scu != cu:
                                catalog_by_url.setdefault(scu, []).append(item)
                except Exception:
                    pass
                known_hashes.add(item["dedup_hash"])

        def write(sql, params):
            if execution_guard:
                predicate, fence_params = execution_condition(execution_guard)
                sql = sql.strip().rstrip(";")
                if sql.startswith("UPDATE"):
                    sql += " AND " + predicate
                else:
                    sql = sql.replace("VALUES (", "SELECT ", 1)
                    sql = sql.replace(")\n                    ON CONFLICT", " WHERE " + predicate + "\n                    ON CONFLICT", 1)
                params = [*params, *fence_params]
            if cloud:
                pending.append((sql, list(params)))
            else:
                cursor.execute(sql, params)

        for position, job in enumerate(jobs):
            classified = classify_experience_level(
                job.title,
                job.description or "",
                salary=job.salary or "",
                raw_level=job.experience_level if job.experience_level not in ("", "Unspecified") else "",
                platform=job.platform or "",
            )
            if classified == "Junior / Entry":
                job.experience_level = "Junior / Entry"
            elif job.experience_level in ("", "Unspecified") and classified != "Unspecified":
                job.experience_level = classified
            if not is_work_authorized_location(job.location, job.title, job.platform, job.description):
                skipped += 1
                continue
            norm_date = normalize_date(job.date_posted) if job.date_posted else ""
            canonical_co = normalize_company(job.company) or job.company.strip().lower()
            canonical_title = normalize_title(job.title) or job.title.strip().lower()

            clean_job_url = clean_url(job.job_url)
            if cloud:
                candidates = list(catalog.get((canonical_co, canonical_title), []))
                if clean_job_url:
                    for url_match in catalog_by_url.get(clean_job_url, []):
                        if url_match not in candidates:
                            candidates.append(url_match)
            else:
                cursor.execute(
                    """
                    SELECT id, dedup_hash, platform, job_url, salary, description, date_posted, sources, status, location, company, title, experience_level
                    FROM jobs
                    WHERE lower(trim(company)) = ? AND lower(trim(title)) = ?
                    ORDER BY id DESC;
                    """,
                    (job.company.strip().lower(), job.title.strip().lower()),
                )
                candidates = [dict(r) for r in cursor.fetchall()]
                if not candidates and clean_job_url:
                    cursor.execute(
                        """
                        SELECT id, dedup_hash, platform, job_url, salary, description, date_posted, sources, status, location, company, title, experience_level
                        FROM jobs
                        WHERE job_url = ? OR job_url = ?
                        ORDER BY id DESC;
                        """,
                        (job.job_url, clean_job_url),
                    )
                    candidates = [dict(r) for r in cursor.fetchall()]
                if not candidates:
                    cursor.execute(
                        """
                        SELECT id, dedup_hash, platform, job_url, salary, description, date_posted, sources, status, location, company, title, experience_level
                        FROM jobs
                        WHERE lower(trim(company)) LIKE ?
                        ORDER BY id DESC;
                        """,
                        (f"%{canonical_co[:8]}%",),
                    )
                    all_c = [dict(r) for r in cursor.fetchall()]
                    candidates = [
                        r for r in all_c
                        if (normalize_company(r["company"]) or r["company"].strip().lower()) == canonical_co
                        and (normalize_title(r["title"]) or r["title"].strip().lower()) == canonical_title
                    ]
            def sources_for(row):
                try:
                    sources = json.loads(row["sources"] or "[]")
                    if not isinstance(sources, list):
                        sources = []
                except (ValueError, TypeError):
                    sources = []
                return [{"platform": row["platform"], "url": row["job_url"]}] + [source for source in sources if isinstance(source, dict)]

            existing = next((row for row in candidates
                             if any(clean_url(source.get("url", "")) == clean_url(job.job_url)
                                    for source in sources_for(row))), None)
            if existing is None:
                existing = next((row for row in candidates
                                 if is_compatible_location(row["location"], job.location)), None)
            if existing:
                # Aggregate source platform and link
                try:
                    sources_list = json.loads(existing["sources"]) if existing["sources"] else []
                except Exception:
                    sources_list = []
                if not sources_list:
                    sources_list = [{"platform": existing["platform"], "url": existing["job_url"]}]

                already_present = any(
                    clean_url(s.get("url", "")) == clean_url(job.job_url)
                    for s in sources_list
                )

                new_salary = job.salary or existing["salary"] or ""
                old_description = existing.get("description") or ""
                new_description = job.description if len(job.description or "") > len(old_description) else old_description

                # Check if incoming listing has a newer date or fresh date vs empty
                existing_date = existing["date_posted"] or ""
                if norm_date and existing_date:
                    is_newer_date = norm_date > existing_date
                    new_date = norm_date if is_newer_date else existing_date
                else:
                    is_newer_date = bool(norm_date and not existing_date)
                    new_date = norm_date or existing_date

                new_job_url = (
                    job.job_url
                    if (not already_present
                        and existing["platform"].lower() == job.platform.lower()
                        and (not existing_date or not norm_date or norm_date >= existing_date))
                    else existing["job_url"]
                )
                if not already_present:
                    new_source_entry = {"platform": job.platform, "url": job.job_url}
                    if new_job_url == job.job_url:
                        sources_list.insert(0, new_source_entry)
                    else:
                        sources_list.append(new_source_entry)

                existing_status = existing["status"]
                is_new_source = not already_present
                is_new_post = is_newer_date or is_new_source

                # Re-post / Archive handling:
                # 1. If previously archived ('ignored') and a new post arrives (newer date or new platform/url),
                #    bring it out again to Inbox ('new') so the candidate never misses refreshed opportunities!
                # 2. If 'new', keep in Inbox with updated date and sources.
                # 3. If 'applied' or 'saved', preserve applicant's tracking state.
                if existing_status == "ignored" and is_new_post:
                    target_status = "new"
                    added += 1
                else:
                    target_status = existing_status
                    skipped += 1

                encoded_sources = json.dumps(sources_list)
                reclassified = classify_experience_level(
                    existing["title"],
                    new_description,
                    salary=new_salary,
                    platform=existing.get("platform") or job.platform or "",
                )
                if existing.get("experience_level") != "Junior / Entry" and reclassified == "Junior / Entry":
                    write("UPDATE jobs SET experience_level = ? WHERE dedup_hash = ?",
                          ("Junior / Entry", existing["dedup_hash"]))
                    existing["experience_level"] = "Junior / Entry"
                elif existing.get("experience_level") in ("", "Unspecified", None) and reclassified != "Unspecified":
                    write("UPDATE jobs SET experience_level = ? WHERE dedup_hash = ?",
                          (reclassified, existing["dedup_hash"]))
                    existing["experience_level"] = reclassified
                if (encoded_sources == existing["sources"]
                        and new_job_url == existing["job_url"]
                        and new_salary == (existing["salary"] or "")
                        and new_date == existing_date
                        and new_description == old_description):
                    continue

                write(
                    """
                    UPDATE jobs
                    SET job_url = ?, sources = ?, salary = ?, date_posted = ?, description = ?,
                        status = CASE WHEN status = 'ignored' AND ? THEN 'new' ELSE status END,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE dedup_hash = ?
                    """,
                    (new_job_url, encoded_sources, new_salary, new_date, new_description, int(is_new_post), existing["dedup_hash"]),
                )
                if cloud:
                    existing.update(job_url=new_job_url, sources=encoded_sources, salary=new_salary, description=new_description, date_posted=new_date, status=target_status)
                    if clean_job_url and existing not in catalog_by_url.get(clean_job_url, []):
                        catalog_by_url.setdefault(clean_job_url, []).append(existing)
            else:
                initial_sources = json.dumps([{"platform": job.platform, "url": job.job_url}])
                write(
                    """
                    INSERT INTO jobs (dedup_hash, title, company, location, platform, tier, job_url, salary, role_category, experience_level, date_posted, status, sources, description)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)
                    ON CONFLICT(dedup_hash) DO NOTHING;
                    """,
                    (
                        job.dedup_hash,
                        job.title,
                        job.company,
                        job.location,
                        job.platform,
                        job.tier,
                        job.job_url,
                        job.salary,
                        job.role_category,
                        job.experience_level,
                        norm_date,
                        initial_sources,
                        job.description or "",
                    ),
                )
                inserted = job.dedup_hash not in known_hashes if cloud else cursor.rowcount > 0
                if inserted:
                    added += 1
                    if inserted_positions is not None:
                        new_rows.append(position)
                    known_hashes.add(job.dedup_hash)
                    if cloud:
                        new_item = {**vars(job), "date_posted": norm_date, "sources": initial_sources, "status": "new"}
                        catalog.setdefault((canonical_co, canonical_title), []).append(new_item)
                        if clean_job_url:
                            catalog_by_url.setdefault(clean_job_url, []).append(new_item)
                else:
                    skipped += 1
        if cloud:
            for start in range(0, len(pending), 50):
                conn._client.batch(pending[start:start + 50])
        conn.commit()
        if inserted_positions is not None:
            inserted_positions.extend(new_rows)
        if cloud and sync_cache is not None:
            sync_cache.update(db_path=db_path, catalog=catalog, catalog_by_url=catalog_by_url, known_hashes=known_hashes)
    except Exception:
        if sync_cache is not None:
            sync_cache.clear()
        raise
    finally:
        conn.close()
    return added, skipped

def get_jobs(
    db_path: str,
    status: Optional[str] = None,
    role_category: Optional[str] = None,
    experience_level: Optional[str] = None,
    tier: Optional[int] = None,
    search: Optional[str] = None,
    date_filter: Optional[str] = None,
    has_salary: bool = False,
    remote_only: bool = False,
    hide_senior: bool = False,
    include_va: bool = False,
    platform: Optional[str] = None,
    limit: int = 100,
    offset: int = 0,
    with_total: bool = False,
    pipeline_stage: Optional[str] = None,
    tag_filter: Optional[str] = None,
    application_handling: Optional[str] = None,
    exclude_platforms: Optional[List[str]] = None,
    bulacan_mode: bool = False,
    bulacan_include_qc: bool = False,
) -> List[Dict[str, Any]]:
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    try:
        clauses = []
        params: List[Any] = []

        if status:
            if "," in status:
                statuses = [s.strip() for s in status.split(",") if s.strip()]
                placeholders = ",".join(["?"] * len(statuses))
                clauses.append(f"status IN ({placeholders})")
                params.extend(statuses)
            else:
                clauses.append("status = ?")
                params.append(status)
        role_sql = None
        role_params: List[Any] = []
        if role_category and role_category != "All":
            from src.role_filters import role_predicate
            role_sql, role_params = role_predicate(role_category.strip(), title_col="_norm_title")

        is_explicit_unspecified = experience_level and any(u in experience_level for u in ("Unspecified", "Other", "Others", "Unspecified / Other"))
        va_roles = ("VIRTUAL ASSISTANT", "VA", "VA & ADMIN", "VA (WITH TRAINING)", "ADMINISTRATIVE SUPPORT", "EXECUTIVE ASSISTANCE", "CUSTOMER SUPPORT", "TECHNICAL SUPPORT", "DATA ENTRY")
        if not include_va and not is_explicit_unspecified and (not role_category or role_category.strip().upper() not in va_roles):
            clauses.append("(role_category != 'Virtual Assistant' AND lower(title) NOT LIKE '%virtual assistant%' AND lower(title) NOT LIKE '%administrative assistant%')")
        if experience_level and experience_level != "All":
            raw_levels = [l.strip() for l in experience_level.split(",") if l.strip() and l.strip() != "All"]
            if raw_levels:
                level_clauses = []
                for el in raw_levels:
                    if el in ("Junior / Entry", "Junior", "Entry", "Junior / Entry Level"):
                        senior_guard = "lower(title) NOT LIKE '%senior%' AND lower(title) NOT LIKE '%sr%' AND lower(title) NOT LIKE '%lead%' AND lower(title) NOT LIKE '%director%' AND lower(title) NOT LIKE '%manager%'"
                        roman_guard = "lower(title) NOT LIKE '%engineer ii%' AND lower(title) NOT LIKE '%developer ii%' AND lower(title) NOT LIKE '%programmer ii%' AND lower(title) NOT LIKE '%tester ii%' AND lower(title) NOT LIKE '%analyst ii%'"
                        jr_sub = [
                            "experience_level = 'Junior / Entry'",
                            f"(lower(title) LIKE '%junior%' AND {senior_guard})",
                            f"(lower(title) LIKE '%jr%' AND lower(title) NOT LIKE '%jr-%' AND lower(title) NOT LIKE '%project%' AND {senior_guard})",
                            f"(lower(title) LIKE '%entry level%' OR lower(title) LIKE '%entry-level%')",
                            f"(lower(title) LIKE '%associate%' AND (lower(title) LIKE '%developer%' OR lower(title) LIKE '%engineer%' OR lower(title) LIKE '%software%' OR lower(title) LIKE '%qa%' OR lower(title) LIKE '%web%') AND {senior_guard})",
                            f"(lower(title) LIKE '%intern%' AND lower(title) NOT LIKE '%internal%' AND lower(title) NOT LIKE '%international%' AND {senior_guard})",
                            f"(lower(title) LIKE '%trainee%' AND {senior_guard})",
                            f"(lower(title) LIKE '%apprentice%' AND {senior_guard})",
                            f"(lower(title) LIKE '%fresh grad%' AND {senior_guard})",
                            f"(lower(title) LIKE '%early career%' AND {senior_guard})",
                            f"(lower(title) LIKE '%ojt%' AND {senior_guard})",
                            f"(lower(title) LIKE '%engineer i%' AND {senior_guard} AND {roman_guard})",
                            f"(lower(title) LIKE '%developer i%' AND {senior_guard} AND {roman_guard})",
                            f"(lower(title) LIKE '%programmer i%' AND {senior_guard} AND {roman_guard})",
                            f"(lower(title) LIKE '%tester i%' AND {senior_guard} AND {roman_guard})",
                            f"(lower(title) LIKE '%analyst i%' AND {senior_guard} AND {roman_guard})",
                            f"(lower(title) LIKE '%0-1 year%' AND {senior_guard})",
                            f"(lower(title) LIKE '%0-2 year%' AND {senior_guard})"
                        ]
                        level_clauses.append(f"({' OR '.join(jr_sub)})")
                    elif el in ("Senior / Lead", "Senior", "Lead"):
                        level_clauses.append("(experience_level = 'Senior / Lead' OR lower(title) LIKE '%senior%' OR lower(title) LIKE '%sr%' OR lower(title) LIKE '%lead%' OR lower(title) LIKE '%principal%')")
                    elif el in ("Mid-Level", "Mid"):
                        level_clauses.append("(experience_level = 'Mid-Level' OR ((experience_level IS NULL OR experience_level IN ('', 'Unspecified', 'Other')) AND (lower(title) LIKE '%engineer ii%' OR lower(title) LIKE '%developer ii%')))")
                    elif el in ("Unspecified", "Other", "Others", "Unspecified / Other"):
                        level_clauses.append("(experience_level = 'Unspecified' OR experience_level IS NULL OR experience_level = '' OR experience_level = 'Other')")
                    else:
                        level_clauses.append("experience_level = ?")
                        params.append(el)
                if level_clauses:
                    clauses.append(f"({' OR '.join(level_clauses)})")

        if hide_senior:
            clauses.append("(experience_level != 'Senior / Lead' AND lower(title) NOT LIKE '%senior%' AND lower(title) NOT LIKE '%sr%' AND lower(title) NOT LIKE '%lead%' AND lower(title) NOT LIKE '%principal%' AND lower(title) NOT LIKE '%staff%' AND lower(title) NOT LIKE '%architect%')")
        if tier:
            clauses.append("tier = ?")
            params.append(tier)
        if platform and platform != "All":
            p_clean = platform.strip()
            clauses.append("(platform = ? OR sources LIKE ?)")
            params.extend([p_clean, f'%"{p_clean}"%'])
        elif exclude_platforms:
            placeholders = ",".join(["?"] * len(exclude_platforms))
            clauses.append(f"platform NOT IN ({placeholders})")
            params.extend(exclude_platforms)
        if has_salary:
            clauses.append("(salary IS NOT NULL AND salary != '')")
        if remote_only:
            clauses.append("(location LIKE '%remote%' OR location LIKE '%wfh%' OR location LIKE '%worldwide%')")
        if bulacan_mode:
            from src.bulacan_outreach import bulacan_location_sql
            b_sql, b_params = bulacan_location_sql(include_full_qc=bulacan_include_qc)
            clauses.append(b_sql)
            params.extend(b_params)
        if search:
            words = [w.strip() for w in search.strip().split() if w.strip()]
            for word in words:
                query_param = f"%{word}%"
                clauses.append("(title LIKE ? OR company LIKE ? OR location LIKE ? OR role_category LIKE ? OR experience_level LIKE ? OR notes LIKE ?)")
                params.extend([query_param, query_param, query_param, query_param, query_param, query_param])

        if date_filter and date_filter != "all":
            df_lower = str(date_filter).lower().strip()
            modifier_map = {
                "today": None, "1d": None, "24h": None,
                "3days": "-3 days", "3d": "-3 days",
                "7days": "-7 days", "7d": "-7 days",
                "14days": "-14 days", "14d": "-14 days",
                "15days": "-15 days", "15d": "-15 days",
            }
            if df_lower in modifier_map:
                modifier = modifier_map[df_lower]
                date_bound = f"date('now', 'localtime', '{modifier}')" if modifier else "date('now', 'localtime')"
                # If querying applied jobs, filter by when the user actually applied (COALESCE(applied_at, updated_at, date_posted))
                if status == "applied" or (status and "applied" in status):
                    clauses.append("COALESCE(applied_at, updated_at, date_posted) IS NOT NULL")
                    clauses.append(f"date(COALESCE(applied_at, updated_at, date_posted), 'localtime') >= {date_bound}")
                else:
                    # Use direct index-range comparison on normalized ISO YYYY-MM-DD date_posted
                    clauses.append(f"date_posted >= {date_bound}")
                    clauses.append("date_posted GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*'")

        if pipeline_stage and pipeline_stage != "All":
            p_stage = pipeline_stage.strip()
            if p_stage == "needs_human":
                clauses.append("application_handling = 'needs_human'")
            elif "," in p_stage:
                stages = [s.strip() for s in p_stage.split(",") if s.strip()]
                placeholders = ",".join(["?"] * len(stages))
                clauses.append(f"pipeline_stage IN ({placeholders})")
                params.extend(stages)
            elif p_stage == "screening":
                clauses.append("pipeline_stage IN ('screening', 'hr_screening')")
            elif p_stage == "tech_exam":
                clauses.append("pipeline_stage IN ('tech_exam', 'technical')")
            else:
                clauses.append("pipeline_stage = ?")
                params.append(p_stage)

        if application_handling and application_handling.strip().lower() != "all":
            ah_val = application_handling.strip()
            eff_ah = "CASE WHEN COALESCE(application_handling, '') != '' THEN application_handling WHEN status = 'applied' THEN 'applied_human' ELSE '' END"
            if ah_val.lower() == "unlabeled":
                clauses.append(f"({eff_ah}) = ''")
            else:
                clauses.append(f"({eff_ah}) = ?")
                params.append(ah_val)

        if tag_filter and tag_filter.strip().lower() != "all":
            tf_val = tag_filter.strip()
            if tf_val.lower() == "untagged":
                clauses.append("(notes IS NULL OR upper(notes) NOT LIKE '%[TAG:%]%')")
            else:
                tag_map = {
                    "CAPTCHA": ("CAPTCHA", "CLOUDFLARE", "TURNSTILE"),
                    "LOGIN_OTP": ("OTP", "LOGIN", "WORKDAY"),
                    "SCREENING": ("SCREENING",),
                    "VIDEO_REQ": ("VIDEO", "AUDIO", "VOICE"),
                    "FILE_UPLOAD": ("FILE", "UPLOAD", "SPEED"),
                    "PAYWALL_BID": ("PAYWALL", "BID", "CONNECT"),
                    "INELIGIBLE": ("INELIGIBLE", "OUT_OF_SCOPE", "CHECKED_SKIP"),
                    "ALREADY_APPLIED": ("APPLIED", "RECEIPT"),
                    "REVIEW_REQUIRED": ("REVIEW",),
                    "EXPIRED_OR_REDIRECTED": ("EXPIRED", "REDIRECT"),
                }
                kws = tag_map.get(tf_val.upper(), (tf_val.upper(),))
                clauses.append("(" + " OR ".join(["upper(notes) LIKE ?" for _ in kws]) + ")")
                params.extend([f"%[TAG:%{kw}%]%" for kw in kws])

        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        is_applied_query = status == "applied" or (status and "applied" in status)
        order_by = "applied_at DESC, updated_at DESC, id DESC" if is_applied_query else "date_posted DESC, updated_at DESC, id DESC"
        matching_total = None
        if role_sql:
            from src.role_filters import TITLE as NORM_TITLE_EXPR
            if with_total:
                query = (
                    f"WITH _base AS MATERIALIZED ("
                    f"SELECT *, {NORM_TITLE_EXPR} AS _norm_title FROM jobs {where_sql}"
                    f"), _matched AS MATERIALIZED ("
                    f"SELECT * FROM _base WHERE {role_sql}"
                    f") SELECT *, (SELECT COUNT(*) FROM _matched) AS matching_total "
                    f"FROM _matched ORDER BY {order_by} LIMIT ? OFFSET ?"
                )
            else:
                query = (
                    f"WITH _base AS MATERIALIZED ("
                    f"SELECT *, {NORM_TITLE_EXPR} AS _norm_title FROM jobs {where_sql}"
                    f") SELECT * FROM _base WHERE {role_sql} ORDER BY {order_by} LIMIT ? OFFSET ?"
                )
            cursor = conn.execute(query, params + role_params + [limit, offset])
            raw_rows = cursor.fetchall()
        else:
            query = f"SELECT * FROM jobs {where_sql} ORDER BY {order_by} LIMIT ? OFFSET ?"
            cursor = conn.execute(query, params + [limit, offset])
            raw_rows = cursor.fetchall()
            if with_total and raw_rows:
                if offset == 0 and len(raw_rows) < limit:
                    matching_total = len(raw_rows)
                else:
                    count_row = conn.execute(f"SELECT COUNT(*) FROM jobs {where_sql}", params).fetchone()
                    matching_total = int(count_row[0]) if count_row else len(raw_rows)
        rows = []
        for row in raw_rows:
            d = dict(row)
            d.pop("_norm_title", None)
            if with_total and matching_total is not None:
                d["matching_total"] = matching_total
            raw_sources = d.get("sources")
            if raw_sources:
                try:
                    d["sources"] = json.loads(raw_sources)
                except Exception:
                    d["sources"] = [{"platform": d["platform"], "url": d["job_url"]}]
            else:
                d["sources"] = [{"platform": d["platform"], "url": d["job_url"]}]
            rows.append(d)
        return rows
    finally:
        conn.close()

def update_job_status(
    db_path: str,
    job_id: int,
    status: Optional[str] = None,
    notes: Optional[str] = None,
    pipeline_stage: Optional[str] = None,
    follow_up_date: Optional[str] = None,
    application_handling: Optional[str] = None,
) -> bool:
    if application_handling is not None and application_handling not in ("", "needs_human", "in_progress", "applied_ai", "applied_human"):
        raise ValueError("Unsupported application handling")
    if application_handling in ("applied_ai", "applied_human"):
        if status is not None and status != "applied":
            raise ValueError("Applied handling requires applied status")
        status = "applied"
    if status is not None and status not in VALID_STATUSES:
        raise ValueError("Unsupported job status")
    if pipeline_stage is not None and pipeline_stage not in VALID_STAGES:
        raise ValueError("Unsupported pipeline stage")
    if notes is not None and (not isinstance(notes, str) or len(notes) > 10000):
        raise ValueError("Notes must be text of at most 10000 characters")
    if follow_up_date:
        from datetime import date
        if not isinstance(follow_up_date, str):
            raise ValueError("Follow-up date must use YYYY-MM-DD")
        try:
            date.fromisoformat(follow_up_date)
        except ValueError:
            raise ValueError("Follow-up date must use YYYY-MM-DD") from None
    conn = get_db_connection(db_path)
    try:
        set_clauses = ["updated_at = CURRENT_TIMESTAMP"]
        params: List[Any] = []

        if status is not None:
            set_clauses.append("status = ?")
            params.append(status)
            if status == "applied":
                set_clauses.append("applied_at = COALESCE(applied_at, CURRENT_TIMESTAMP)")
        if application_handling is not None:
            set_clauses.append("application_handling = ?")
            params.append(application_handling)
        elif status == "applied":
            set_clauses.append("application_handling = CASE WHEN application_handling = 'applied_ai' THEN 'applied_ai' ELSE 'applied_human' END")
        elif status in ("new", "saved", "in_progress"):
            set_clauses.append("application_handling = CASE WHEN application_handling IN ('needs_human', 'in_progress') THEN application_handling ELSE '' END")
        if notes is not None:
            set_clauses.append("notes = ?")
            params.append(notes)
        if pipeline_stage is not None:
            set_clauses.append("pipeline_stage = ?")
            params.append(pipeline_stage)
        if follow_up_date is not None:
            set_clauses.append("follow_up_date = ?")
            params.append(follow_up_date)

        query = f"UPDATE jobs SET {', '.join(set_clauses)} WHERE id = ?"
        params.append(job_id)
        cursor = conn.execute(query, params)

        conn.commit()
        return cursor.rowcount > 0
    finally:
        conn.close()

def export_jobs_csv(db_path: str, status: Optional[str] = "applied") -> str:
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    try:
        query = "SELECT * FROM jobs"
        params: List[Any] = []
        if status and status != "all":
            query += " WHERE status = ?"
            params.append(status)
        query += " ORDER BY COALESCE(applied_at, created_at) DESC"
        cursor = conn.execute(query, params)
        rows = cursor.fetchall()

        output = io.StringIO()
        writer = csv.writer(output, quoting=csv.QUOTE_MINIMAL)
        headers = [
            "ID",
            "Title",
            "Company",
            "Location",
            "Platform",
            "Tier",
            "Salary",
            "Role Category",
            "Experience Level",
            "Status",
            "Pipeline Stage",
            "Date Posted",
            "Applied At",
            "Follow Up Date",
            "Notes",
            "Job URL",
        ]
        writer.writerow(headers)
        for r in rows:
            writer.writerow([
                r["id"],
                r["title"],
                r["company"],
                r["location"] or "",
                r["platform"],
                r["tier"],
                r["salary"] or "",
                r["role_category"],
                r["experience_level"],
                r["status"],
                r["pipeline_stage"] or "applied",
                r["date_posted"] or "",
                r["applied_at"] or "",
                r["follow_up_date"] or "",
                r["notes"] or "",
                r["job_url"],
            ])
        return output.getvalue()
    finally:
        conn.close()

def get_stats(
    db_path: str,
    exclude_platforms: Optional[List[str]] = None,
    bulacan_mode: bool = False,
    bulacan_include_qc: bool = False,
) -> Dict[str, Any]:
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    try:
        cursor = conn.cursor()
        clauses: List[str] = []
        params: List[Any] = []
        if exclude_platforms:
            placeholders = ",".join(["?"] * len(exclude_platforms))
            clauses.append(f"(status = 'applied' OR platform NOT IN ({placeholders}))")
            params.extend(exclude_platforms)
        if bulacan_mode:
            from src.bulacan_outreach import bulacan_location_sql
            b_sql, b_params = bulacan_location_sql(include_full_qc=bulacan_include_qc)
            clauses.append(b_sql)
            params.extend(b_params)
        where_sql = ("WHERE " + " AND ".join(clauses)) if clauses else ""
        cursor.execute(f"""SELECT status, experience_level, pipeline_stage, COUNT(*) AS cnt,
            SUM(CASE WHEN role_category = 'Virtual Assistant' OR lower(title) LIKE '%virtual assistant%' THEN 1 ELSE 0 END) AS va
            FROM jobs {where_sql} GROUP BY status, experience_level, pipeline_stage""", params)
        status_counts, level_counts, stage_counts = {}, {}, {}
        total = va_count = 0
        for row in cursor.fetchall():
            count = row["cnt"]
            total += count
            va_count += row["va"] or 0
            status_counts[row["status"]] = status_counts.get(row["status"], 0) + count
            if row["status"] == "new":
                level = row["experience_level"]
                level_counts[level] = level_counts.get(level, 0) + count
            if row["status"] == "applied":
                stage = row["pipeline_stage"] or "applied"
                stage_counts[stage] = stage_counts.get(stage, 0) + count

        return {
            "total": total,
            "new": status_counts.get("new", 0),
            "saved": status_counts.get("saved", 0),
            "in_progress": status_counts.get("in_progress", 0),
            "applied": status_counts.get("applied", 0),
            "ignored": status_counts.get("ignored", 0),
            "va": va_count,
            "by_level": level_counts,
            "by_stage": stage_counts,
        }
    finally:
        conn.close()

def decode_setting_value(raw):
    try:
        value = json.loads(raw)
        if isinstance(value, dict) and "__preference_revision" in value and "value" in value:
            return value["value"]
    except (ValueError, TypeError):
        pass
    return raw


def get_user_setting(db_path: str, key: str, default: Optional[str] = None) -> Optional[str]:
    conn = get_db_connection(db_path)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM user_settings WHERE key = ?", (key,))
        row = cursor.fetchone()
        if row and row[0] is not None:
            return decode_setting_value(row[0])
        return default
    finally:
        conn.close()

def set_user_setting(db_path: str, key: str, value: str, revision: Optional[int] = None) -> bool:
    conn = get_db_connection(db_path)
    try:
        cursor = conn.cursor()
        stored = value if revision is None else json.dumps({"__preference_revision": revision, "value": value})
        condition = "" if revision is None else "WHERE CASE WHEN json_valid(user_settings.value) THEN COALESCE(json_extract(user_settings.value, '$.__preference_revision'), 0) ELSE 0 END <= ?"
        params = (key, stored) if revision is None else (key, stored, revision)
        cursor.execute(
            "INSERT INTO user_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP " + condition,
            params,
        )
        conn.commit()
        return True
    finally:
        conn.close()


def set_sync_checkpoint(db_path: str, checkpoint: str, status: str, execution_guard=None) -> None:
    conn = get_db_connection(db_path)
    try:
        sql = ("INSERT INTO user_settings (key, value, updated_at) "
               "SELECT column1, column2, column3 FROM (VALUES "
               "('sync_batch_progress', ?, CURRENT_TIMESTAMP), ('sync_status', ?, CURRENT_TIMESTAMP)) WHERE ")
        params = [checkpoint, status]
        if execution_guard:
            predicate, fence_params = execution_condition(execution_guard)
            sql += predicate
            params.extend(fence_params)
        else:
            sql += "1"
        sql += " ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=CURRENT_TIMESTAMP"
        conn.execute(sql, params)
        conn.commit()
    finally:
        conn.close()


def acquire_sync_lease(db_path: str, lease: str, now: int, key: str = "sync_lease") -> bool:
    conn = get_db_connection(db_path)
    try:
        cursor = conn.execute("""
            INSERT INTO user_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value=excluded.value
            WHERE CAST(substr(user_settings.value, 1, instr(user_settings.value, '|') - 1) AS INTEGER) <= ?
        """, (key, lease, now))
        conn.commit()
        return cursor.rowcount > 0
    finally:
        conn.close()


def release_sync_lease(db_path: str, lease: str, key: str = "sync_lease") -> None:
    conn = get_db_connection(db_path)
    try:
        conn.execute("DELETE FROM user_settings WHERE key=? AND value=?", (key, lease))
        conn.commit()
    finally:
        conn.close()


def renew_sync_lease(db_path: str, owner: str, expires_at: int, now: int, key: str = "sync_lease") -> bool:
    conn = get_db_connection(db_path)
    try:
        cursor = conn.execute(
            "UPDATE user_settings SET value=? WHERE key=? "
            "AND substr(value, instr(value, '|') + 1)=? "
            "AND CAST(substr(value, 1, instr(value, '|') - 1) AS INTEGER)>?",
            (f"{expires_at}|{owner}", key, owner, now),
        )
        conn.commit()
        return cursor.rowcount > 0
    finally:
        conn.close()

def get_all_user_settings(db_path: str) -> Dict[str, str]:
    conn = get_db_connection(db_path)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT key, value FROM user_settings")
        rows = cursor.fetchall()
        return {row[0]: decode_setting_value(row[1]) for row in rows}
    finally:
        conn.close()


