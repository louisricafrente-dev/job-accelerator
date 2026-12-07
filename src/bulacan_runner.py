"""Isolated background runner & live progress state for Bulacan Job Scraper + Company/Email Harvester.

Kept completely separate from the main Aggregator sync lease and progress bar so
Bulacan Mode scraping never collides with or overwrites global scrape state.
"""
import concurrent.futures
import json
import sys
import threading
import time
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

from src.bulacan_outreach import (
    classify_bulacan_tier,
    init_bulacan_outreach,
    list_outreach_companies,
    sync_companies_from_jobs,
    upsert_outreach_company,
)
from src.database import get_user_setting, init_db, insert_jobs, set_user_setting

_LOCK = threading.Lock()
_STOP_EVENT = threading.Event()
_THREAD: Optional[threading.Thread] = None

_STATE: Dict[str, Any] = {
    "running": False,
    "state": "idle",  # idle | running | complete | stopped | error
    "mode": "all",
    "pct": 0,
    "completed_units": 0,
    "total_units": 0,
    "step": "Idle",
    "detail": "Ready to scrape Near-Bulacan jobs & harvest local companies.",
    "jobs_fetched": 0,
    "jobs_added": 0,
    "companies_processed": 0,
    "gmaps_discovered": 0,
    "osm_discovered": 0,
    "emails_crawled": 0,
    "synced_from_jobs": 0,
    "errors": [],
    "started_at": "",
    "updated_at": "",
}


def _now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


STATUS_KEY = "bulacan_scrape_status"
REQUEST_KEY = "bulacan_scrape_request"
_DB_PATH: Optional[str] = None
_LAST_PERSIST = 0.0


def _persist_status(force: bool = False) -> None:
    """Mirror runner state to user_settings so Vercel/UI can see the Local Worker's run."""
    global _LAST_PERSIST
    if not _DB_PATH:
        return
    now = time.time()
    if not force and now - _LAST_PERSIST < 3:
        return
    _LAST_PERSIST = now
    try:
        with _LOCK:
            payload = json.dumps(_STATE)
        set_user_setting(_DB_PATH, STATUS_KEY, payload)
    except Exception:
        pass


def _update_state(**kwargs: Any) -> None:
    with _LOCK:
        _STATE.update(kwargs)
        total = int(_STATE.get("total_units") or 0)
        done = int(_STATE.get("completed_units") or 0)
        if total > 0 and "pct" not in kwargs:
            _STATE["pct"] = min(100, int(round((done / total) * 100)))
        _STATE["updated_at"] = _now_iso()
        terminal = not _STATE.get("running")
    _persist_status(force=terminal)


def get_bulacan_scrape_status(db_path: Optional[str] = None) -> Dict[str, Any]:
    with _LOCK:
        local = dict(_STATE)
    if local.get("running") or not db_path:
        return local
    try:
        raw = get_user_setting(db_path, STATUS_KEY, "")
        stored = json.loads(raw) if raw else None
    except Exception:
        stored = None
    return stored if isinstance(stored, dict) else local


def queue_bulacan_scrape(
    db_path: str,
    action: str = "start",
    mode: str = "all",
    include_osm: bool = False,
    include_qc: bool = True,
    days: int = 14,
) -> Dict[str, Any]:
    """Hand a start/stop request to the Local Worker via Turso (used where threads/browsers are unavailable, e.g. Vercel)."""
    action = "stop" if action == "stop" else "start"
    request = {
        "action": action,
        "mode": mode,
        "include_osm": include_osm,
        "include_qc": include_qc,
        "days": days,
        "requested_at": _now_iso(),
    }
    set_user_setting(db_path, REQUEST_KEY, json.dumps(request))
    status = get_bulacan_scrape_status(db_path)
    if action == "stop":
        status = {**status, "state": "stopping", "detail": "Stop requested; waiting for Local Worker."}
    else:
        status = {**status, "running": False, "state": "queued", "step": "Queued", "detail": "Waiting for Local Worker on your PC."}
    set_user_setting(db_path, STATUS_KEY, json.dumps(status))
    return {"started": False, "queued": True, "status": status}


def consume_bulacan_scrape_request(db_path: str) -> Dict[str, Any]:
    """Local Worker: pick up a queued start/stop request and run it without blocking the worker loop."""
    try:
        raw = get_user_setting(db_path, REQUEST_KEY, "")
        request = json.loads(raw) if raw else None
    except Exception:
        request = None
    if not isinstance(request, dict) or not request.get("action"):
        return {"consumed": False}
    set_user_setting(db_path, REQUEST_KEY, "")
    if request["action"] == "stop":
        stop_bulacan_scrape()
        return {"consumed": True, "action": "stop"}
    res = start_bulacan_scrape(
        db_path,
        mode=str(request.get("mode") or "all"),
        include_osm=bool(request.get("include_osm", False)),
        include_qc=bool(request.get("include_qc", True)),
        days=int(request.get("days") or 14),
    )
    return {"consumed": True, "action": "start", **res}


def stop_bulacan_scrape() -> Dict[str, Any]:
    _STOP_EVENT.set()
    with _LOCK:
        if _STATE.get("running"):
            _STATE["detail"] = "Stopping after current step..."
            _STATE["updated_at"] = _now_iso()
        return dict(_STATE)


def _run_worker(
    db_path: str,
    mode: str,
    include_osm: bool,
    include_qc: bool,
    days: int,
    gmaps_queries: Optional[List[Tuple[str, str]]] = None,
) -> None:
    global _DB_PATH
    _DB_PATH = db_path
    from scripts.harvest_bulacan_companies import (
        SEED_COMPANIES,
        crawl_company_careers_jobs,
        enrich_company_from_website,
        get_daily_matrix_queries,
        harvest_google_maps_bulacan,
        harvest_osm_overpass,
    )
    from src.connectors.jobspy_adapter import JobSpyAdapter
    from src.connectors.ph_jobs import (
        BossjobConnector,
        FounditPHConnector,
        JobStreetCatalogConnector,
        KalibrrConnector,
        PhilJobNetConnector,
    )
    from src.connectors.talent_ph import TalentPHConnector

    active_gmaps_queries = gmaps_queries if gmaps_queries is not None else get_daily_matrix_queries()
    do_companies = mode in ("all", "companies")
    do_jobs = mode in ("all", "jobs")

    job_queries = ["software developer", "web developer", "android developer", "it support", "qa tester", "programmer"]
    job_locations = ["San Jose del Monte, Bulacan", "Bulacan, Philippines", "Fairview, Quezon City", "Valenzuela, Metro Manila"]
    if include_qc:
        job_locations.append("Quezon City, Philippines")

    total_units = 0
    if do_companies:
        total_units += len(active_gmaps_queries) + (1 if include_osm else 0) + len(SEED_COMPANIES) + 1
    if do_jobs:
        total_units += len(job_locations) * len(job_queries) + 6 + 5 + 1  # Talent + LinkedIn/Indeed + 5 PH catalogs + sync

    _update_state(
        running=True,
        state="running",
        mode=mode,
        pct=2,
        completed_units=0,
        total_units=max(1, total_units),
        step="Initializing Bulacan runner...",
        detail="Preparing isolated Near-Bulacan scrape & Google Maps company harvest",
        jobs_fetched=0,
        jobs_added=0,
        companies_processed=0,
        gmaps_discovered=0,
        osm_discovered=0,
        emails_crawled=0,
        synced_from_jobs=0,
        errors=[],
        started_at=_now_iso(),
    )

    done_units = 0
    errors: List[str] = []

    try:
        init_db(db_path)
        init_bulacan_outreach(db_path)

        # ---------------- PHASE 1: COMPANY & EMAIL HARVESTER (SEED + GOOGLE MAPS + OSM) ----------------
        if do_companies and not _STOP_EVENT.is_set():
            records = list(SEED_COMPANIES)

            # 1A. Google Maps Harvester (real local IT/software/BPO businesses in SJDM, Bulacan & 1-Ride)
            def _on_gmaps(idx: int, total_q: int, q_str: str, found_so_far: int):
                nonlocal done_units
                _update_state(
                    step=f"Google Maps ({idx + 1}/{total_q}): {q_str}",
                    detail=f"Extracting local business addresses, phones & websites ({found_so_far} found so far)",
                    gmaps_discovered=found_so_far,
                    completed_units=done_units + idx,
                )

            gmaps_rows = harvest_google_maps_bulacan(
                queries=active_gmaps_queries,
                max_per_query=8,
                on_progress=_on_gmaps,
                stop_event=_STOP_EVENT,
            )
            done_units += len(active_gmaps_queries)
            records.extend(gmaps_rows)
            _update_state(
                completed_units=done_units,
                total_units=max(done_units + 1, total_units + len(gmaps_rows)),
                gmaps_discovered=len(gmaps_rows),
                detail=f"Google Maps discovered {len(gmaps_rows)} local tech/IT businesses",
            )

            # 1B. Optional OpenStreetMap Overpass
            osm_count = 0
            if include_osm and not _STOP_EVENT.is_set():
                _update_state(step="Harvesting OpenStreetMap (SJDM / Bulacan / Fairview)...", detail="Querying Overpass API for additional local IT offices, hospitals & colleges")
                osm_rows = harvest_osm_overpass(timeout=15)
                osm_count = len(osm_rows)
                records.extend(osm_rows)
                done_units += 1
                _update_state(
                    completed_units=done_units,
                    total_units=max(done_units + 1, total_units + osm_count),
                    osm_discovered=osm_count,
                    detail=f"Found {osm_count} OSM entries + {len(gmaps_rows)} Google Maps businesses",
                )

            # 1C. Parallel Official Website Crawler for public HR/contact emails
            _update_state(step=f"Crawling public HR emails ({len(records)} companies)...", detail="Checking official websites, /contact & /careers pages in parallel")
            emails_found = 0
            processed = 0

            def _enrich_one(rec: Dict[str, str]):
                if _STOP_EVENT.is_set():
                    return None
                item = dict(rec)
                item.setdefault("source", "seed")
                got_email = False
                if item.get("website") and (not item.get("contact_email") or not item.get("facebook_url")):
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
                futures = [pool.submit(_enrich_one, r) for r in records]
                for fut in concurrent.futures.as_completed(futures):
                    if _STOP_EVENT.is_set():
                        break
                    res = fut.result()
                    if not res:
                        continue
                    item, got_email = res
                    upsert_outreach_company(db_path, item)
                    processed += 1
                    if got_email:
                        emails_found += 1
                    done_units += 1
                    _update_state(
                        completed_units=done_units,
                        companies_processed=processed,
                        emails_crawled=emails_found,
                        detail=f"Processed {processed}/{len(records)} companies ({emails_found} public emails crawled)",
                    )

        # ---------------- PHASE 2: NEAR-BULACAN JOB SCRAPER ----------------
        if do_jobs and not _STOP_EVENT.is_set():
            collected = []
            talent = TalentPHConnector()
            talent.db_path = db_path
            talent.window_days = days

            for loc in job_locations:
                if _STOP_EVENT.is_set():
                    break
                for q in job_queries:
                    if _STOP_EVENT.is_set():
                        break
                    _update_state(step=f"Talent.com PH: {q} @ {loc}", detail="Targeted local search")
                    try:
                        jobs = talent.fetch(query=q, location=loc) or []
                        for j in jobs:
                            tier = classify_bulacan_tier(j.location, j.title)
                            if tier and (include_qc or tier != "Quezon City"):
                                collected.append(j)
                    except Exception as exc:
                        errors.append(f"Talent({q} @ {loc}): {exc}")
                    done_units += 1
                    _update_state(completed_units=done_units, jobs_fetched=len(collected), errors=errors[:10])

            # LinkedIn & Indeed focused corridor queries (SJDM / Bulacan / Fairview)
            for board_name, site_key in (("LinkedIn", "linkedin"), ("Indeed", "indeed")):
                if _STOP_EVENT.is_set():
                    break
                adapter = JobSpyAdapter(board_name, site_key, tier=1)
                adapter.db_path = db_path
                adapter.window_days = days
                for loc in ("Bulacan, Philippines", "Fairview, Quezon City", "Quezon City, Philippines"):
                    if _STOP_EVENT.is_set():
                        break
                    _update_state(step=f"{board_name}: software/IT @ {loc}", detail=f"Targeted {board_name} corridor search")
                    try:
                        jobs = adapter.fetch(query="software developer OR it support OR web developer", location=loc) or []
                        for j in jobs:
                            tier = classify_bulacan_tier(j.location, j.title)
                            if tier and (include_qc or tier != "Quezon City"):
                                collected.append(j)
                    except Exception as exc:
                        errors.append(f"{board_name}({loc}): {exc}")
                    done_units += 1
                    _update_state(completed_units=done_units, jobs_fetched=len(collected), errors=errors[:10])

            # PH Catalog feeds filtered to Bulacan / 1-Ride / QC
            for conn in (JobStreetCatalogConnector(), BossjobConnector(), KalibrrConnector(), FounditPHConnector(), PhilJobNetConnector()):
                if _STOP_EVENT.is_set():
                    break
                conn.db_path = db_path
                conn.window_days = days
                _update_state(step=f"Scanning {conn.platform} for Bulacan & 1-Ride jobs...", detail=f"Filtering {conn.platform} feed to SJDM / Bulacan / Fairview / QC")
                try:
                    jobs = conn.fetch(query="", location="Philippines") or []
                    for j in jobs:
                        tier = classify_bulacan_tier(j.location, j.title)
                        if tier and (include_qc or tier != "Quezon City"):
                            collected.append(j)
                except Exception as exc:
                    errors.append(f"{conn.platform}: {exc}")
                done_units += 1
                _update_state(completed_units=done_units, jobs_fetched=len(collected), errors=errors[:10])

            if not _STOP_EVENT.is_set():
                _update_state(step="Scanning local company websites for direct careers posts...", detail="Checking /careers and /jobs pages of Bulacan companies")
                try:
                    co_rows = list_outreach_companies(db_path, limit=1000).get("companies") or []
                    if not include_qc:
                        co_rows = [c for c in co_rows if c.get("commute_tier") != "Quezon City"]
                    direct_jobs = crawl_company_careers_jobs(co_rows, max_workers=8, stop_event=_STOP_EVENT)
                    if direct_jobs:
                        collected.extend(direct_jobs)
                        _update_state(jobs_fetched=len(collected), detail=f"Found {len(direct_jobs)} direct company careers posts")
                except Exception as exc:
                    errors.append(f"Company Careers: {exc}")

            if collected and not _STOP_EVENT.is_set():
                res_ins = insert_jobs(db_path, collected)
                inserted = int(res_ins[0]) if isinstance(res_ins, tuple) else int(res_ins or 0)
                _update_state(jobs_added=inserted, detail=f"Inserted +{inserted} new Near-Bulacan jobs into main DB")

        # ---------------- PHASE 3: SYNC COMPANIES FROM JOBS DB ----------------
        if not _STOP_EVENT.is_set():
            _update_state(step="Syncing hiring companies from Jobs DB...", detail="Extracting Near-Bulacan & QC companies into outreach directory")
            synced = sync_companies_from_jobs(db_path, include_full_qc=True)
            done_units += 1
            _update_state(
                running=False,
                state="complete",
                pct=100,
                completed_units=done_units,
                total_units=max(done_units, total_units),
                synced_from_jobs=synced.get("synced", 0),
                step="Complete",
                detail="Bulacan scrape & company harvest finished.",
                errors=errors[:10],
            )
        else:
            _update_state(
                running=False,
                state="stopped",
                step="Stopped",
                detail="Stopped by user.",
                errors=errors[:10],
            )
    except Exception as exc:
        errors.append(str(exc))
        _update_state(
            running=False,
            state="error",
            step="Error",
            detail=f"Failed: {exc}",
            errors=errors[:10],
        )


def start_bulacan_scrape(
    db_path: str,
    mode: str = "all",
    include_osm: bool = True,
    include_qc: bool = True,
    days: int = 14,
    gmaps_queries: Optional[List[Tuple[str, str]]] = None,
) -> Dict[str, Any]:
    global _THREAD, _DB_PATH
    if mode not in ("all", "jobs", "companies"):
        mode = "all"
    with _LOCK:
        if _STATE.get("running"):
            return {"started": False, "already_running": True, "status": dict(_STATE)}
        _DB_PATH = db_path
        _STOP_EVENT.clear()
        _STATE["running"] = True
        _STATE["state"] = "running"
        _STATE["pct"] = 1
        _STATE["step"] = "Starting..."
        _STATE["updated_at"] = _now_iso()

    _THREAD = threading.Thread(
        target=_run_worker,
        args=(db_path, mode, include_osm, include_qc, days, gmaps_queries),
        daemon=True,
        name="bulacan-scrape-runner",
    )
    _THREAD.start()
    return {"started": True, "already_running": False, "status": get_bulacan_scrape_status()}


def maybe_run_daily_bulacan_matrix(db_path: str, force: bool = False) -> Dict[str, Any]:
    """Run today's rotating Bulacan Role/Industry Matrix + local job scrape once per Manila day."""
    if not force and ("unittest" in sys.modules or get_user_setting(db_path, "auto_sync_enabled", "1").strip().lower() in ("0", "false")):
        return {"skipped": True, "reason": "disabled_or_test"}
    from src.daily_schedule import day
    today = day()
    if not force and get_user_setting(db_path, "bulacan_daily_matrix_day", "") == today:
        return {"skipped": True, "reason": "already_ran_today", "day": today}
    if get_bulacan_scrape_status().get("running"):
        return {"skipped": True, "reason": "already_running"}

    set_user_setting(db_path, "bulacan_daily_matrix_day", today)
    res = start_bulacan_scrape(db_path, mode="all", include_osm=False, include_qc=True, days=14)
    return {"skipped": not res.get("started"), "day": today, "status": res.get("status")}


def sync_bulacan_with_main(
    db_path: str,
    action: str,
    *,
    remote_queue: bool = False,
    include_qc: bool = True,
    days: int = 14,
) -> Dict[str, Any]:
    """Keep Bulacan Mode scraping/harvesting in sync with the main /api/sync controls."""
    action = str(action or "").strip().lower()
    if action in {"pause", "stop"}:
        if remote_queue:
            st = get_bulacan_scrape_status(db_path)
            if not (st.get("running") or st.get("state") in {"running", "queued"}):
                return {"skipped": True, "reason": "not_active"}
            return queue_bulacan_scrape(db_path, "stop")
        return stop_bulacan_scrape()

    if action in {"fresh", "restart", "resume"}:
        st = get_bulacan_scrape_status(db_path)
        if action == "resume" and (st.get("running") or st.get("state") in {"running", "queued"}):
            return {"skipped": True, "reason": "already_active"}
        if remote_queue:
            return queue_bulacan_scrape(
                db_path,
                "start",
                mode="all",
                include_osm=False,
                include_qc=include_qc,
                days=days,
            )
        if "unittest" in sys.modules:
            return {"skipped": True, "reason": "unittest"}
        return start_bulacan_scrape(
            db_path,
            mode="all",
            include_osm=False,
            include_qc=include_qc,
            days=days,
        )

    return {"skipped": True, "reason": "unknown_action"}
