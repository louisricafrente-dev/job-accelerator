"""One scrape and one separate digest per Manila calendar day."""
import json
import time
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from src.database import acquire_sync_lease, release_sync_lease, get_user_setting, set_user_setting


def day():
    return datetime.now(ZoneInfo("Asia/Manila")).date().isoformat()


def scraper_schedule(db_path, now=None):
    if get_user_setting(db_path, "auto_sync_enabled", "1").strip().lower() in ("0", "false"):
        return {"paused": True}
    timestamp = time.time() if now is None else now
    manila = datetime.fromtimestamp(timestamp, ZoneInfo("Asia/Manila"))
    # Matches the three-hour Manila schedule in scraper-cron.yml.
    next_check = manila.replace(minute=0, second=0, microsecond=0) + timedelta(hours=3 - manila.hour % 3)
    return {"paused": False, "next_check_at": int(next_check.timestamp())}


def has_unfinished(db_path, *, include_deferred_feeds=True):
    for key in ("sync_status", "local_sync_request", "cloud_sync_run"):
        try:
            value = json.loads(get_user_setting(db_path, key, "{}") or "{}")
        except Exception:
            continue
        if not isinstance(value, dict):
            continue
        result = value.get("last_result") or value.get("result") or {}
        if not isinstance(result, dict):
            result = {}
        progress = value.get("progress") or result.get("progress") or {}
        if isinstance(progress, dict) and progress:
            if not progress.get("has_more"):
                ts = (value.get("last_successful_fetch") or value.get("last_sync_time")
                      or result.get("timestamp") or value.get("updated_at") or value.get("completed_at") or 0)
                try:
                    ts_val = float(ts)
                except (TypeError, ValueError):
                    ts_val = 0
                if ts_val > 0:
                    sync_day = datetime.fromtimestamp(ts_val, ZoneInfo("Asia/Manila")).date().isoformat()
                    if sync_day != day():
                        return False
                try:
                    sbp = json.loads(get_user_setting(db_path, "sync_batch_progress", "{}") or "{}")
                    cycle_started = float(sbp.get("cycle_started_at") or 0)
                    if cycle_started > 0:
                        cycle_day = datetime.fromtimestamp(cycle_started, ZoneInfo("Asia/Manila")).date().isoformat()
                        if cycle_day != day():
                            return False
                except Exception:
                    pass
            if not include_deferred_feeds and "total_searches" in progress:
                return bool(progress.get("has_more") or progress.get("completed_searches", 0) < progress["total_searches"])
            return bool(progress.get("has_more") or progress.get("unfinished"))
    return False


def start_daily(db_path, start):
    today = day()
    if get_user_setting(db_path, "daily_scrape_day", "") == today:
        return {"status": "already_scheduled", "day": today}
    lease = f"{int(time.time()) + 120}|{uuid.uuid4().hex}"
    if not acquire_sync_lease(db_path, lease, int(time.time()), key="daily_scrape_start"):
        return {"status": "already_scheduling"}
    try:
        if get_user_setting(db_path, "daily_scrape_day", "") == today:
            return {"status": "already_scheduled", "day": today}
        result = start(automatic=True, resume=has_unfinished(db_path))
        if result.get("status") not in {"error", "failed"}:
            set_user_setting(db_path, "daily_scrape_day", today)
        return result
    finally:
        release_sync_lease(db_path, lease, key="daily_scrape_start")


def send_digest(db_path, send):
    today = day()
    if get_user_setting(db_path, "daily_digest_day", "") == today:
        return {"success": True, "status": "already_sent", "day": today}
    lease = f"{int(time.time()) + 120}|{uuid.uuid4().hex}"
    if not acquire_sync_lease(db_path, lease, int(time.time()), key="daily_digest_send"):
        return {"success": False, "status": "already_sending"}
    try:
        if get_user_setting(db_path, "daily_digest_day", "") == today:
            return {"success": True, "status": "already_sent", "day": today}
        result = send(db_path)
        if result.get("success"):
            set_user_setting(db_path, "daily_digest_day", today)
        return result
    finally:
        release_sync_lease(db_path, lease, key="daily_digest_send")
