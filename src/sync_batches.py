"""Cloud sync with durable per-board cursors and incremental ingestion."""
from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import hashlib
import json
import random
import re
import time
import uuid

from datetime import datetime
from src.connectors.base import BaseConnector
from src.database import acquire_sync_lease, release_sync_lease, get_user_setting, set_sync_checkpoint, set_user_setting, insert_jobs
from src.models import MANILA, resolve_scrape_since
from src.video_editor import collectable_job

PROGRESS_KEY = "sync_batch_progress"
QUERY_DELAY_SECONDS = 2
REFRESH_SECONDS = 6 * 3600
ERROR_COOLDOWN_SECONDS = 15 * 60
BLOCK_COOLDOWN_SECONDS = 6 * 3600
FORBIDDEN_RECHECK_SECONDS = 30 * 60
RATE_LIMIT_COOLDOWN_SECONDS = 15 * 60
CYCLE_SECONDS = 2 * 3600
OWNERSHIP_CHECK_SECONDS = 15
CORE_QUERY_COUNT = 34


def is_rate_limited(error):
    return "429" in error or "rate limit" in error.lower()


def is_forbidden(error):
    error = error.lower()
    return ("403" in error or "forbidden" in error) and not any(
        marker in error for marker in ("captcha", "challenge", "requires verification")
    )


def run_batch(aggregator, queries, budget_seconds=150, workers=12, cycle_id=None, resume=False, restart=False):
    queries = list(dict.fromkeys(q.strip() for q in queries if q.strip()))
    if not queries:
        return {"status": "error", "error": "No search keywords", "added": 0}
    if not aggregator._sync_lock.acquire(blocking=False):
        return {"status": "already_syncing", "is_syncing": True}
    guard = getattr(aggregator, "execution_guard", None)
    lease_expiry = int(guard["lease_until"]) if guard else int(time.time()) + 600
    lease = f"{lease_expiry}|{uuid.uuid4().hex}"
    acquired = False
    aggregator.is_syncing = True
    try:
        acquired = acquire_sync_lease(aggregator.db_path, lease, int(time.time()))
        if not acquired:
            return {"status": "already_syncing", "is_syncing": True}
        query_set = set(queries)
        signature = hashlib.sha256(json.dumps(queries).encode()).hexdigest()
        raw = get_user_setting(aggregator.db_path, PROGRESS_KEY, "")
        checkpoint = json.loads(raw) if raw else {}
        # A takeover must not replay Restart after this cycle has saved its checkpoint.
        restart = restart and (cycle_id is None or checkpoint.get("cycle_id") != cycle_id)
        saved_status = json.loads(get_user_setting(aggregator.db_path, "sync_status", "{}") or "{}")
        aggregator.last_sync_time = saved_status.get("last_successful_fetch", 0)
        now_ts = time.time()
        current_executor = guard.get("executor") if isinstance(guard, dict) else None
        previous_executor = checkpoint.get("last_executor")
        executor_switched_to_local = (current_executor == "local" and previous_executor != "local")

        def board_total(connector):
            if getattr(connector, "is_feed", False):
                return 1
            limit = getattr(connector, "max_queries", None)
            return min(len(queries), int(limit)) if isinstance(limit, int) and limit > 0 else len(queries)

        new_cycle = restart or (cycle_id is not None and checkpoint.get("cycle_id") != cycle_id)
        refresh_completed = cycle_id is None or checkpoint.get("cycle_id") != cycle_id
        cycle_expired = refresh_completed and checkpoint.get("cycle_started_at", 0) > 0 and checkpoint.get("cycle_started_at", 0) < now_ts - REFRESH_SECONDS
        if checkpoint.get("signature") != signature or new_cycle:
            previous = checkpoint.get("boards", {})
            old_cycle_fresh = checkpoint.get("cycle_started_at", 0) > now_ts - REFRESH_SECONDS
            window_since_ts = resolve_scrape_since(aggregator.db_path, now=now_ts)
            current_window_start = datetime.fromtimestamp(window_since_ts, MANILA).date().isoformat() if window_since_ts else ""
            checkpoint = {
                "signature": signature,
                "boards": {},
                "next_board": 0,
                "cycle_started_at": now_ts,
                "window_since_ts": window_since_ts,
            }
            for connector in aggregator.connectors:
                old = previous.get(connector.platform, {})
                total = board_total(connector)
                board_queries = queries[:total]
                board_query_set = set(board_queries)
                old_blocked_error = any(
                    code in old.get("last_error", "").lower()
                    for code in ("429", "403", "404", "410", "captcha", "rate limit", "forbidden", "cloudflare challenge", "requires verification")
                )
                clear_cloud_block = executor_switched_to_local and (
                    old.get("blocked_until", 0) > 0
                    or old.get("access_failures", 0) > 0
                    or old.get("rate_limit_failures", 0) > 0
                    or old_blocked_error
                )
                reuse_feed = (
                    not restart
                    and not clear_cloud_block
                    and getattr(connector, "is_feed", False)
                    and old.get("next_at", 0) > time.time()
                    and not old.get("last_error")
                )
                completed_queries = {
                    query: fetched_at for query, fetched_at in old.get("completed_queries", {}).items()
                    if query in board_query_set and fetched_at > time.time() - REFRESH_SECONDS
                } if (not restart and not getattr(connector, "is_feed", False)) else {}
                query_states = {} if (restart or not old_cycle_fresh) else {
                    q: s for q, s in old.get("query_states", {}).items()
                    if q in board_query_set and (not isinstance(s, dict) or not s.get("window_start") or s.get("window_start") == current_window_start)
                }
                reuse_queries = bool(completed_queries or query_states)
                pending_queries = [index for index, query in enumerate(board_queries) if query not in completed_queries]
                blocked_until = 0 if clear_cloud_block else old.get("blocked_until", 0)
                checkpoint["boards"][connector.platform] = {
                    "feed_state": {} if (restart or (not old_cycle_fresh and not reuse_feed)) else old.get("feed_state", {}),
                    "query_states": query_states,
                    "coverage_warning": old.get("coverage_warning", "") if reuse_feed or completed_queries else "",
                    "individual_queries": [] if restart else [q for q in old.get("individual_queries", []) if q in board_query_set],
                    "completed_queries": completed_queries,
                    "cursor": old.get("cursor", 0) if reuse_feed else len(board_queries) if reuse_queries else 0,
                    "retry": old.get("retry", []) if reuse_feed else pending_queries if reuse_queries else [],
                    "next_at": old.get("next_at", 0) if reuse_feed else max(
                        blocked_until,
                        min(completed_queries.values()) + REFRESH_SECONDS if completed_queries and not pending_queries else 0,
                    ),
                    "blocked_until": blocked_until,
                    "access_failures": 0 if clear_cloud_block else old.get("access_failures", 0),
                    "rate_limit_failures": 0 if clear_cloud_block else old.get("rate_limit_failures", 0),
                    "last_error": "" if clear_cloud_block else old.get("last_error", ""),
                    "revision": old.get("revision", 1),
                    "initial_backfill_done": False if restart else bool(old.get("initial_backfill_done", False)),
                }
        else:
            if cycle_expired or "window_since_ts" not in checkpoint:
                checkpoint["cycle_started_at"] = now_ts
                checkpoint["window_since_ts"] = resolve_scrape_since(aggregator.db_path, now=now_ts)
            elif "cycle_started_at" not in checkpoint:
                checkpoint["cycle_started_at"] = now_ts
        window_since_ts = checkpoint.get("window_since_ts")
        if current_executor:
            checkpoint["last_executor"] = current_executor
        if cycle_id is not None:
            checkpoint["cycle_id"] = cycle_id
        valid_platforms = {c.platform for c in aggregator.connectors}
        checkpoint["boards"] = {p: s for p, s in checkpoint.get("boards", {}).items() if p in valid_platforms}
        boards = checkpoint["boards"]
        now = time.time()

        def is_complete(connector, state):
            total = board_total(connector)
            return state["cursor"] >= total and not [i for i in state["retry"] if i < total]

        def next_index(connector, state, started):
            total = board_total(connector)
            cursor = state["cursor"]
            retries = [i for i in state["retry"] if i < total and (connector.platform, i) not in started]
            if getattr(connector, "checkpointed_query", False) is not True:
                index = cursor if cursor < total else next(iter(retries), None)
                return None if (connector.platform, index) in started else index

            pages = state.get("query_states", {})
            unpaged = next((i for i in retries if queries[i] not in pages), cursor)
            if unpaged < min(total, CORE_QUERY_COUNT):
                return unpaged
            continuation = next((i for i in retries if queries[i] in pages), None)
            if continuation is not None and (state.get("continue_page") or unpaged >= total):
                return continuation
            return unpaged if unpaged < total else None

        for connector in aggregator.connectors:
            if isinstance(connector, BaseConnector):
                connector.window_since = window_since_ts
                if getattr(connector, "source", None) is not None and isinstance(connector.source, BaseConnector):
                    connector.source.window_since = window_since_ts
            state = boards.setdefault(connector.platform, {"cursor": 0, "retry": [], "next_at": 0})
            connector.daily_sync = bool(getattr(aggregator, "daily_run", False))
            if connector.platform == "Upwork" and connector.daily_sync:
                from src.daily_schedule import day
                if state.get("daily_day") != day():
                    state.update(cursor=0, retry=[], next_at=0, deferred=False, daily_day=day(), yield_counts={})
            revision = getattr(connector, "revision", 1)
            if state.get("revision", 1) != revision:
                state.update(cursor=0, retry=[], completed_queries={}, individual_queries=[], feed_state={}, query_states={}, coverage_warning="", next_at=state.get("blocked_until", 0))
                if any(code in state.get("last_error", "") for code in ("404", "429")):
                    state.update(blocked_until=0, next_at=0, last_error="", deferred=False)
                state["revision"] = revision
                state["initial_backfill_done"] = False
                state.pop("yield_counts", None)
                state.pop("continue_page", None)
            connector.initial_backfill_done = bool(state.get("initial_backfill_done", False))
            blocked_error = any(code in state.get("last_error", "").lower() for code in ("429", "403", "404", "410", "captcha", "rate limit", "forbidden", "cloudflare challenge", "requires verification"))
            if executor_switched_to_local and (
                state.get("blocked_until", 0) > 0
                or state.get("access_failures", 0) > 0
                or state.get("rate_limit_failures", 0) > 0
                or blocked_error
            ):
                state.update(blocked_until=0, access_failures=0, rate_limit_failures=0, last_error="", deferred=False)
                if not is_complete(connector, state):
                    state["next_at"] = 0
                blocked_error = False
            if resume and not blocked_error:
                state.update(deferred=False, blocked_until=0, next_at=0)
            elif state.get("blocked_until", 0) > now and state.get("last_error"):
                state["deferred"] = True
            else:
                state["deferred"] = False
            if refresh_completed and is_complete(connector, state) and state.get("next_at", 0) <= now:
                state.update(cursor=0, retry=[], completed_queries={}, feed_state={}, query_states={}, coverage_warning="")
                state.pop("yield_counts", None)
                state.pop("continue_page", None)
            if getattr(connector, "checkpointed_query", False) is True:
                # Older checkpoints kept the active paginated keyword at the cursor.
                cursor = state["cursor"]
                if cursor < board_total(connector) and queries[cursor] in state.get("query_states", {}):
                    state["retry"].append(cursor)
                    state["cursor"] += 1
            if connector.platform == "LinkedIn" and state.get("query_states") and aggregator.db_path:
                from src.proxy_manager import request_routes
                max_off = getattr(connector, "MAX_DIRECT_LINKEDIN_OFFSET", 30)
                if request_routes(aggregator.db_path, platform=connector.platform) == [None]:
                    for q, qs in list(state["query_states"].items()):
                        if qs.get("offset", 0) >= max_off:
                            state["query_states"].pop(q, None)
                            state.setdefault("completed_queries", {})[q] = now
                            if q in queries:
                                idx = queries.index(q)
                                if idx in state["retry"]:
                                    state["retry"].remove(idx)
            if connector.platform == "Bossjob" and state.get("query_states"):
                for q, qs in list(state["query_states"].items()):
                    if qs.get("page", 1) > 10 and qs.get("last_date", "") and qs.get("last_date", "") < qs.get("window_start", "9999"):
                        state["query_states"].pop(q, None)
                        state.setdefault("completed_queries", {})[q] = now
                        if q in queries:
                            idx = queries.index(q)
                            if idx in state["retry"]:
                                state["retry"].remove(idx)
        result = {"status": "ok", "added": 0, "skipped": 0, "total_fetched": 0, "platforms": {}, "is_syncing": True}
        telemetry = {connector.platform: {
            "status": ("deferred" if boards[connector.platform].get("deferred") else "complete" if is_complete(connector, boards[connector.platform])
                       else "cooldown" if boards[connector.platform].get("next_at", 0) > now else "ready"),
            "count": 0, "tier": connector.tier, "error": boards[connector.platform].get("last_error", ""),
            "coverage_warning": boards[connector.platform].get("coverage_warning", ""),
            "route": boards[connector.platform].get("route", ""), "connection_retries": boards[connector.platform].get("connection_retries", 0)
        } for connector in aggregator.connectors}

        def progress():
            query_boards = [c for c in aggregator.connectors if not getattr(c, "is_feed", False)]
            completed = sum(
                min(board_total(c), max(0, boards[c.platform]["cursor"] - len([i for i in boards[c.platform]["retry"] if i < board_total(c)])))
                for c in query_boards
            )
            total = sum(board_total(c) for c in query_boards)
            unfinished = [c for c in aggregator.connectors if not is_complete(c, boards[c.platform])]
            remaining = [boards[c.platform] for c in unfinished if not boards[c.platform].get("deferred")]
            deferred = [{"platform": c.platform, "error": boards[c.platform].get("last_error", ""),
                         "retry_at": boards[c.platform].get("blocked_until", 0)} for c in unfinished if boards[c.platform].get("deferred")]
            return {"next_run_at": min((state.get("next_at", 0) for state in remaining), default=0), "keywords": len(queries), "completed_searches": completed, "total_searches": total,
                    "can_continue": any(state.get("next_at", 0) <= time.time() + max(QUERY_DELAY_SECONDS + 0.1, 30) for state in remaining),
                    "has_more": bool(remaining), "unfinished": bool(unfinished), "deferred_boards": deferred,
                    "coverage_issues": [{"platform": c.platform, "reason": boards[c.platform]["coverage_warning"]}
                                        for c in aggregator.connectors if boards[c.platform].get("coverage_warning")],
                    "boards": {c.platform: {key: ({k: v for k, v in value.items() if k != "seen_pages"}
                                                  if key == "feed_state" else value) for key, value in boards[c.platform].items()
                                             if key not in ("completed_queries", "individual_queries", "query_states", "continue_page")} for c in aggregator.connectors}}

        next_execution_check = 0

        def check_execution():
            nonlocal next_execution_check
            guard = getattr(aggregator, "execution_guard", None)
            if guard and time.monotonic() >= next_execution_check:
                from src.execution_inbox import owned
                from src.database import ExecutionLeaseLost
                if not owned(aggregator.db_path, guard, key=guard["key"]):
                    raise ExecutionLeaseLost("Execution ownership changed; discard stale results")
                next_execution_check = time.monotonic() + OWNERSHIP_CHECK_SECONDS

        def persist():
            check_execution()
            result["progress"] = progress()
            result["telemetry"] = telemetry
            result["logs"] = list(aggregator.sync_logs)
            aggregator.last_sync_result = result
            aggregator.platform_telemetry = telemetry
            set_sync_checkpoint(aggregator.db_path, json.dumps(checkpoint), json.dumps({
                "cycle_id": checkpoint.get("cycle_id"),
                "is_syncing": result["is_syncing"], "last_sync_time": aggregator.last_sync_time,
                "last_successful_fetch": aggregator.last_sync_time,
                "total_boards": len(aggregator.connectors), "last_result": {**result, "status": "running"} if result["is_syncing"] else result,
                "telemetry": telemetry, "logs": result["logs"], "progress": result["progress"]}), **({"execution_guard": aggregator.execution_guard} if getattr(aggregator, "execution_guard", None) else {}))

        def fetch(connector, indices):
            started_at = time.monotonic()
            connector.last_error = ""
            connector.last_route = "CACHE"
            connector.connection_retries = 0
            connector.retry_after = 0
            connector.last_raw_count = None
            limit = getattr(connector, "coverage_limit", "")
            connector.coverage_warning = limit if isinstance(limit, str) else ""
            try:
                connector.last_fetch_mode = "individual"
                connector.last_group_incomplete = False
                if getattr(connector, "is_feed", False):
                    connector.last_fetch_mode = "feed"
                    if getattr(connector, "checkpointed_feed", False) is True:
                        connector.feed_state = dict(boards[connector.platform].get("feed_state", {}))
                    jobs = connector.fetch()
                elif len(indices) > 1:
                    raw_tail = getattr(connector, "tail_group_size", 1)
                    if isinstance(raw_tail, int) and raw_tail > 1 and min(indices) >= CORE_QUERY_COUNT and hasattr(connector, "fetch_tail_group"):
                        jobs = connector.fetch_tail_group([queries[index] for index in indices])
                    else:
                        method = connector.fetch_group_step if getattr(connector, "supports_group_steps", False) is True else connector.fetch_group
                        jobs = method([queries[index] for index in indices])
                else:
                    if getattr(connector, "checkpointed_query", False) is True:
                        connector.query_state = dict(boards[connector.platform].get("query_states", {}).get(queries[indices[0]], {}))
                    jobs = connector.fetch(query=queries[indices[0]])
                error = getattr(connector, "last_error", "")
                return jobs, error if isinstance(error, str) else "", time.monotonic() - started_at
            except Exception as exc:
                return [], str(exc) or type(exc).__name__, time.monotonic() - started_at

        persist()
        deadline = time.monotonic() + max(0, budget_seconds)
        pending = {}
        active = set()
        started = set()
        ingestion_failed = False
        sync_cache = {}
        connectors = aggregator.connectors
        with ThreadPoolExecutor(max_workers=workers) as executor:
            while True:
                check_execution()
                now = time.time()
                can_start = time.monotonic() < deadline
                if can_start and connectors:
                    start = checkpoint.get("next_board", 0) % len(connectors)
                    for offset in range(len(connectors)):
                        if len(pending) >= workers or time.monotonic() >= deadline:
                            break
                        position = (start + offset) % len(connectors)
                        connector = connectors[position]
                        state = boards[connector.platform]
                        total = board_total(connector)
                        if connector.platform in active or state.get("deferred") or state.get("next_at", 0) > now:
                            continue
                        index = next_index(connector, state, started)
                        if index is None:
                            continue
                        raw_tail = getattr(connector, "tail_group_size", 1)
                        tail_group = raw_tail if isinstance(raw_tail, int) and not isinstance(raw_tail, bool) else 1
                        is_tail_group = (
                            not getattr(connector, "is_feed", False)
                            and tail_group > 1
                            and index >= CORE_QUERY_COUNT
                            and queries[index] not in state.get("query_states", {})
                        )
                        if is_tail_group:
                            pool = (
                                list(range(index, min(total, index + tail_group)))
                                if index == state["cursor"]
                                else [r for r in state["retry"] if CORE_QUERY_COUNT <= r < total and queries[r] not in state.get("query_states", {})]
                            )
                            candidates = []
                            for idx in pool:
                                if len(candidates) >= tail_group:
                                    break
                                q = queries[idx]
                                safe_q = bool(re.fullmatch(r"[\w .+#/-]+", q)) and not re.search(r"\b(?:AND|OR|NOT)\b", q)
                                if not safe_q:
                                    if not candidates:
                                        candidates = [idx]
                                    break
                                expr = " OR ".join(f"({queries[c]})" for c in candidates + [idx])
                                if len(expr) > 240:
                                    if not candidates:
                                        candidates = [idx]
                                    break
                                candidates.append(idx)
                            if not candidates:
                                candidates = [index]
                        else:
                            group_size = 1 if getattr(connector, "is_feed", False) else connector.query_group_size
                            if getattr(connector, "checkpointed_query", False) is True:
                                group_size = 1
                            if queries[index] in state.get("individual_queries", []) and not getattr(connector, "is_feed", False):
                                group_size = 1
                            if group_size == 1:
                                candidates = [index]
                            elif index == state["cursor"]:
                                candidates = list(range(index, min(total, index + group_size)))
                            else:
                                candidates = [i for i in state["retry"] if i < total][:group_size]
                        indices = [i for i in candidates if (connector.platform, i) not in started]
                        if len(indices) > 1 and any(queries[i] in state.get("individual_queries", []) for i in indices):
                            indices = indices[:1]
                        started.update((connector.platform, i) for i in indices)
                        active.add(connector.platform)
                        telemetry[connector.platform]["status"] = "fetching"
                        pending[executor.submit(fetch, connector, indices)] = (connector, indices)
                        checkpoint["next_board"] = (position + 1) % len(connectors)
                if not pending:
                    soon = []
                    for connector in connectors:
                        state = boards[connector.platform]
                        index = next_index(connector, state, started)
                        if not state.get("deferred") and index is not None:
                            soon.append(state.get("next_at", 0) - time.time())
                    if can_start and soon and min(soon) <= QUERY_DELAY_SECONDS + 0.1:
                        time.sleep(min(0.25, max(0.01, min(soon))))
                        continue
                    break
                done, _ = wait(pending, timeout=0.25, return_when=FIRST_COMPLETED)
                # Include boards that finished while earlier results were being saved.
                done.update(future for future in pending if future.done())
                completed = []
                combined_jobs = []
                for future in [future for future in pending if future in done]:
                    connector, indices = pending.pop(future)
                    jobs, error, fetch_seconds = future.result()
                    if isinstance(connector, BaseConnector):
                        relevant = [job for job in jobs if collectable_job(
                            job,
                            window_days=connector.window_days,
                            window_since=connector._effective_since(),
                        )]
                    else:
                        relevant = [job for job in jobs if collectable_job(job, window_days=connector.window_days)]
                    completed.append((connector, indices, jobs, error, fetch_seconds, relevant))
                    combined_jobs.extend(relevant)
                save_started_at = time.monotonic()
                save_error = ""
                inserted_positions = []
                if completed:
                    try:
                        check_execution()
                        added, skipped = insert_jobs(
                            aggregator.db_path, combined_jobs, sync_cache=sync_cache,
                            inserted_positions=inserted_positions,
                            **({"execution_guard": aggregator.execution_guard} if getattr(aggregator, "execution_guard", None) else {}),
                        ) if combined_jobs else (0, 0)
                        result["added"] += added
                        result["skipped"] += skipped
                    except Exception as exc:
                        ingestion_failed = True
                        save_error = f"Database ingestion failed: {exc}"
                        result["error"] = save_error
                        # A partial write can leave the in-memory dedup catalog ahead of storage.
                        sync_cache.clear()
                save_seconds = time.monotonic() - save_started_at
                inserted = set(inserted_positions)
                position = 0
                for connector, indices, jobs, error, fetch_seconds, relevant in completed:
                    active.remove(connector.platform)
                    state = boards[connector.platform]
                    state["route"] = getattr(connector, "last_route", "")
                    state["connection_retries"] = getattr(connector, "connection_retries", 0)
                    result["total_fetched"] += len(jobs)
                    result["platforms"][connector.platform] = result["platforms"].get(connector.platform, 0) + len(jobs)
                    if save_error:
                        state["next_at"] = time.time() + ERROR_COOLDOWN_SECONDS
                        state["last_error"] = save_error
                        telemetry[connector.platform] = {"status": "error", "count": len(jobs), "tier": connector.tier, "error": save_error}
                        continue
                    if jobs or not error:
                        # A grouped result can only be attributed to the search that returned it.
                        search = "" if getattr(connector, "is_feed", False) else " OR ".join(queries[i] for i in indices)
                        counts = state.setdefault("yield_counts", {}).setdefault(search, {"fetches": 0, "eligible": 0, "new": 0})
                        counts["fetches"] += 1
                        counts["eligible"] += len(relevant)
                        counts["new"] += sum(i in inserted for i in range(position, position + len(relevant)))
                    position += len(relevant)
                    group_pending = not error and getattr(connector, "last_group_incomplete", False) is True
                    paged = (getattr(connector, "checkpointed_feed", False) is True or
                             getattr(connector, "checkpointed_query", False) is True)
                    more_pages = not error and paged and connector.has_more
                    query_paged = getattr(connector, "checkpointed_query", False) is True and len(indices) == 1
                    if not more_pages or query_paged:
                        for index in indices:
                            if index == state["cursor"]:
                                state["cursor"] += 1
                    if error:
                        state["deferred"] = True
                        state["last_error"] = error
                        for index in indices:
                            if index not in state["retry"]:
                                state["retry"].append(index)
                        blocked = any(code in error.lower() for code in ("429", "403", "404", "410", "captcha", "rate limit", "forbidden", "cloudflare challenge", "requires verification"))
                        if is_rate_limited(error):
                            failures = min(state.get("rate_limit_failures", 0), 2)
                            state["rate_limit_failures"] = failures + 1
                            cooldown_secs = RATE_LIMIT_COOLDOWN_SECONDS * 2 ** failures
                        elif is_forbidden(error):
                            failures = min(state.get("access_failures", 0), 4)
                            state["access_failures"] = failures + 1
                            cooldown_secs = min(BLOCK_COOLDOWN_SECONDS, FORBIDDEN_RECHECK_SECONDS * 2 ** failures)
                        else:
                            cooldown_secs = BLOCK_COOLDOWN_SECONDS if blocked else ERROR_COOLDOWN_SECONDS
                        state["next_at"] = time.time() + max(cooldown_secs, getattr(connector, "retry_after", 0))
                        state["blocked_until"] = state["next_at"]
                        result["status"] = "partial"
                    else:
                        state["last_error"] = ""
                        state["blocked_until"] = 0
                        state.pop("access_failures", None)
                        state.pop("rate_limit_failures", None)
                        state["deferred"] = False
                        warning = getattr(connector, "coverage_warning", "")
                        if warning:
                            state["coverage_warning"] = warning
                        aggregator.last_sync_time = time.time()
                        if getattr(connector, "checkpointed_feed", False) is True:
                            state["feed_state"] = dict(connector.next_feed_state)
                            if more_pages:
                                state["cursor"] = 0
                                started.difference_update((connector.platform, index) for index in indices)
                        if query_paged:
                            cursors = state.setdefault("query_states", {})
                            index = indices[0]
                            state["continue_page"] = queries[index] not in cursors
                            if index in state["retry"]:
                                state["retry"].remove(index)
                            if more_pages:
                                cursors[queries[index]] = dict(connector.next_query_state)
                                state["retry"].append(index)
                            else:
                                cursors.pop(queries[index], None)
                            if more_pages:
                                started.difference_update((connector.platform, index) for index in indices)
                        if not getattr(connector, "is_feed", False) and not group_pending and not more_pages:
                            for index in indices:
                                state.setdefault("completed_queries", {})[queries[index]] = time.time()
                        for index in indices:
                            if group_pending:
                                if index not in state["retry"]:
                                    state["retry"].append(index)
                                if queries[index] not in state.setdefault("individual_queries", []):
                                    state["individual_queries"].append(queries[index])
                                started.discard((connector.platform, index))
                            elif index in state["retry"] and not more_pages:
                                state["retry"].remove(index)
                        board_delay = getattr(connector, "query_delay_seconds", None)
                        if isinstance(board_delay, (tuple, list)) and len(board_delay) == 2:
                            step_delay = random.uniform(float(board_delay[0]), float(board_delay[1]))
                        elif isinstance(board_delay, (int, float)) and board_delay > 0:
                            step_delay = float(board_delay)
                        else:
                            step_delay = QUERY_DELAY_SECONDS
                        state["next_at"] = time.time() + (REFRESH_SECONDS if is_complete(connector, state) else step_delay)
                        if is_complete(connector, state):
                            state["initial_backfill_done"] = True
                    coverage_warning = state.get("coverage_warning", "")
                    telemetry[connector.platform] = {"status": "error" if error else "active", "count": len(jobs), "tier": connector.tier, "error": error,
                                                     "coverage_warning": coverage_warning,
                                                     "raw_count": getattr(connector, "last_raw_count", None),
                                                     "fetch_seconds": round(fetch_seconds, 3), "save_seconds": round(save_seconds, 3),
                                                     "keywords_searched": len(indices), "search_mode": connector.last_fetch_mode,
                                                     "route": getattr(connector, "last_route", ""), "connection_retries": getattr(connector, "connection_retries", 0)}
                    if getattr(connector, "checkpointed_feed", False) is True:
                        feed = state.get("feed_state", {})
                        label = f"source page {feed.get('pages_saved', 0)}, {getattr(connector, 'last_raw_count', 0)} raw listings"
                        if feed.get("total"):
                            label += f" ({feed['total']} reported by provider)"
                        if feed.get("days"):
                            label += f" in {feed['days']}-day window"
                    else:
                        label = f"{len(indices)} keyword(s), search {indices[0] + 1}-{indices[-1] + 1} ({connector.last_fetch_mode})"
                    aggregator.log_event(f"[{connector.platform}] Saved {label}: {len(relevant)} relevant jobs (fetch {fetch_seconds:.2f}s, save {save_seconds:.2f}s; {getattr(connector, 'last_route', 'DIRECT')}; {getattr(connector, 'connection_retries', 0)} connection retries)" + (f"; {error or coverage_warning}" if error or coverage_warning else ""))
                if done:
                    persist()
        if ingestion_failed:
            result["status"] = "error"
        elif any(not is_complete(c, boards[c.platform]) or boards[c.platform].get("coverage_warning") for c in connectors):
            result["status"] = "partial"
        result["is_syncing"] = False
        result["timestamp"] = time.time()
        aggregator.last_sync_result = result
        aggregator.platform_telemetry = telemetry
        persist()
        first_pass_complete = all(
            boards[c.platform]["cursor"] >= board_total(c)
            for c in connectors if not boards[c.platform].get("deferred")
        )
        if (not ingestion_failed
                and (not result["progress"]["has_more"] or first_pass_complete)
                and any(not boards[c.platform].get("last_error") and boards[c.platform]["cursor"] >= board_total(c) for c in connectors)):
            set_user_setting(aggregator.db_path, "last_completed_scrape_at", str(checkpoint.get("cycle_started_at") or time.time()))
        if result["added"] > 0 and not ingestion_failed:
            try:
                from src.bulacan_outreach import sync_companies_from_jobs
                sync_companies_from_jobs(aggregator.db_path, include_full_qc=True, limit=150)
            except Exception:
                pass
        return result
    finally:
        aggregator.is_syncing = False
        if acquired:
            release_sync_lease(aggregator.db_path, lease)
        aggregator._sync_lock.release()
