import io
import json
import os
import tempfile
import unittest
from datetime import datetime, timedelta
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from src.aggregator import Aggregator
from src.connectors.base import BaseConnector
from src.connectors.ph_jobs import OnlineJobsConnector, BossjobConnector, JobStreetConnector
from src.connectors.remote_feed import JobicyConnector, HimalayasConnector, FreelancerConnector
from src.database import init_db, get_jobs, get_user_setting, set_user_setting
from src.models import Job, MANILA, scrape_date_window
from src.sync_batches import PROGRESS_KEY
from tests.test_sync_batches import Clock


def response(data):
    return io.BytesIO(json.dumps(data).encode())


class PagedQuery(BaseConnector):
    platform = "Paged query test"
    tier = 1
    checkpointed_query = True
    query_group_size = 5

    def __init__(self, clock):
        self.clock = clock
        self.calls = []
        self.fail_once = False

    def fetch(self, query="", location=""):
        state = self.page_state(query)
        page = state.get("page", 0)
        self.calls.append((query, page))
        self.clock.value += 2
        if self.fail_once and query == "a" and page == 1:
            self.fail_once = False
            raise RuntimeError("temporary outage")
        self.finish_page(state, [f"{query}-{page}"], ["today"], page < 2)
        state["page"] = page + 1
        return [Job("Software Developer", f"Example {query}-{page}", "Philippines", self.platform, 1,
                    f"https://example.com/{query}-{page}", date_posted="today")]


class TestDurableQueryPages(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = os.path.join(temp.name, "coverage_test.db")
        init_db(self.db)
        self.clock = Clock()
        self.board = PagedQuery(self.clock)
        for name, value in [("time.monotonic", self.clock.monotonic), ("time.time", self.clock.time), ("QUERY_DELAY_SECONDS", 0)]:
            p = patch("src.sync_batches." + name, value)
            p.start()
            self.addCleanup(p.stop)

    def run_batch(self, budget=1, resume=False, queries=None):
        return Aggregator(self.db, [self.board]).run_sync(queries or ["a", "b"], budget_seconds=budget, cycle_id="coverage", resume=resume)

    def test_cursor_survives_instances_and_keyword_is_not_complete_at_first_page(self):
        first = self.run_batch()
        self.assertEqual(first["status"], "partial")
        self.assertEqual(first["progress"]["completed_searches"], 0)
        saved = json.loads(get_user_setting(self.db, PROGRESS_KEY))["boards"][self.board.platform]
        self.assertEqual(saved["query_states"]["a"]["page"], 1)
        self.assertNotIn("a", saved.get("completed_queries", {}))
        for _ in range(5):
            result = self.run_batch()
        self.assertEqual(self.board.calls, [("a", 0), ("b", 0), ("a", 1), ("b", 1), ("a", 2), ("b", 2)])
        self.assertFalse(result["progress"]["has_more"])
        self.assertEqual(len(get_jobs(self.db)), 6)

    def test_error_on_later_page_keeps_its_cursor_while_other_keyword_finishes(self):
        self.run_batch()
        self.run_batch()
        self.board.fail_once = True
        result = self.run_batch()
        self.assertEqual(result["status"], "partial")
        self.clock.value += 901
        result = self.run_batch(budget=100, resume=True)
        self.assertEqual(self.board.calls, [("a", 0), ("b", 0), ("a", 1), ("a", 1), ("b", 1), ("a", 2), ("b", 2)])
        self.assertFalse(result["progress"]["unfinished"])

    def test_ingestion_failure_cannot_commit_next_page(self):
        self.run_batch()
        self.run_batch()
        with patch("src.sync_batches.insert_jobs", side_effect=RuntimeError("database unavailable")):
            result = self.run_batch()
        self.assertEqual(result["status"], "error")
        saved = json.loads(get_user_setting(self.db, PROGRESS_KEY))["boards"][self.board.platform]
        self.assertEqual(saved["query_states"]["a"]["page"], 1)
        self.clock.value += 901
        self.run_batch(resume=True)
        self.assertEqual(self.board.calls[-2:], [("a", 1), ("a", 1)])

    def test_legacy_cursor_resumes_and_reaches_other_core_queries_within_budget(self):
        self.run_batch()
        saved = json.loads(get_user_setting(self.db, PROGRESS_KEY))
        saved["boards"][self.board.platform].update(cursor=0, retry=[])
        set_user_setting(self.db, PROGRESS_KEY, json.dumps(saved))
        result = self.run_batch(budget=3)
        self.assertEqual(self.board.calls, [("a", 0), ("b", 0), ("a", 1)])
        self.assertEqual(result["progress"]["completed_searches"], 0)

    def test_empty_core_page_and_rate_limit_keep_pending_page_for_next_worker(self):
        fetch = self.board.fetch

        def rate_limited(query="", location=""):
            if query == "a" and self.board.query_state.get("page") == 1:
                raise RuntimeError("HTTP 429")
            jobs = fetch(query, location)
            return [] if self.board.calls[-1] == ("a", 0) else jobs

        with patch.object(self.board, "fetch", side_effect=rate_limited):
            result = self.run_batch(budget=20)
        self.assertEqual(self.board.calls, [("a", 0), ("b", 0)])
        deferred, = result["progress"]["deferred_boards"]
        self.assertEqual(deferred["retry_at"], self.clock.time() + 900)
        self.run_batch(resume=True)
        self.assertEqual(len(self.board.calls), 2)
        self.clock.value += 901
        result = self.run_batch(budget=100, resume=True)
        self.assertIn(("a", 1), self.board.calls)
        self.assertEqual(result["progress"]["completed_searches"], 2)

    def test_supplemental_queries_alternate_with_saved_core_pages(self):
        queries = [str(index) for index in range(36)]
        self.run_batch(budget=75, queries=queries)
        self.assertEqual(self.board.calls[:34], [(query, 0) for query in queries[:34]])
        self.assertEqual(self.board.calls[34:38], [("0", 1), ("34", 0), ("1", 1), ("35", 0)])

    def test_query_yield_counts_only_new_rows_after_dedup(self):
        fetch = self.board.fetch

        def overlapping(query="", location=""):
            jobs = fetch(query, location)
            jobs[0].job_url = "https://example.com/shared"
            return jobs

        with patch.object(self.board, "fetch", side_effect=overlapping):
            self.run_batch()
            result = self.run_batch(budget=100)
        self.assertEqual(len(get_jobs(self.db)), 1)
        self.assertEqual(result["progress"]["boards"][self.board.platform]["yield_counts"], {
            "a": {"fetches": 3, "eligible": 3, "new": 1},
            "b": {"fetches": 3, "eligible": 3, "new": 0},
        })

    def test_limited_source_finishes_partial_without_an_automatic_retry_loop(self):
        self.board.coverage_limit = "Coverage limited: no verified public continuation"
        original = self.board.fetch
        def limited(query="", location=""):
            jobs = original(query, location)
            self.board.coverage_warning = self.board.coverage_limit
            return jobs
        with patch.object(self.board, "fetch", side_effect=limited):
            result = self.run_batch(budget=100)
        self.assertEqual(result["status"], "partial")
        self.assertFalse(result["progress"]["has_more"])
        self.assertFalse(result["progress"]["unfinished"])
        self.assertTrue(result["progress"]["coverage_issues"])
        before = len(self.board.calls)
        result = self.run_batch()
        self.assertEqual(result["status"], "partial")
        self.assertEqual(len(self.board.calls), before)


class TestSourcePageBoundaries(unittest.TestCase):
    def test_jobstreet_keeps_yesterday_midnight_when_source_timestamp_is_utc(self):
        from datetime import timezone
        start, _ = scrape_date_window()
        jobs = JobStreetConnector()._parse_items([{"id": "one", "title": "Software Developer",
                                                   "listingDate": start.astimezone(timezone.utc).isoformat()}])
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0].date_posted, start.date().isoformat())

    def test_unknown_or_invalid_dates_do_not_trigger_a_successful_old_page_cutoff(self):
        c = JobicyConnector()
        state = c.page_state()
        c.finish_page(state, ["unknown"], ["2026-00-00"], True, ordered=True)
        self.assertFalse(c.has_more)
        self.assertIn("unverified", c.coverage_warning)

    def test_jobicy_continues_beyond_fifty_and_stops_at_verified_old_page(self):
        c = JobicyConnector()
        start, _ = scrape_date_window()
        calls = []
        def fetch(request, **kwargs):
            params = parse_qs(urlsplit(request.full_url).query)
            calls.append(params)
            page = len(calls)
            date = "today" if page < 3 else (start-timedelta(days=1)).date().isoformat()
            rows = [{"id": f"{page}-{i}", "jobTitle": "Software Developer", "url": f"https://example.com/{page}-{i}", "pubDate": date} for i in range(50)]
            return response({"success": True, "jobs": rows, "nextCursor": f"cursor-{page}", "hasMore": True})
        with patch.object(c, "open_url", side_effect=fetch):
            total = 0
            for _ in range(3):
                total += len(c.fetch())
                self.assertEqual(c.last_error, "")
                c.feed_state = dict(c.next_feed_state)
        self.assertEqual(total, 100)
        self.assertEqual(calls[1]["cursor"], ["cursor-1"])
        self.assertNotIn("tag", calls[0], "Do not silently exclude configured roles using a fixed dev tag")
        self.assertFalse(c.has_more)

    def test_himalayas_uses_browse_cursor_not_curated_search_page(self):
        c = HimalayasConnector()
        now = int(datetime.now(MANILA).timestamp())
        data = {"jobs": [{"guid": "one", "title": "Software Developer", "applicationLink": "https://example.com/one", "pubDate": now}],
                "nextCursor": "opaque1", "totalCount": 50}
        with patch.object(c, "open_url", return_value=response(data)) as fetch:
            c.fetch()
        self.assertTrue(c.has_more)
        self.assertEqual(urlsplit(fetch.call_args.args[0].full_url).path, "/jobs/api")
        c.feed_state = dict(c.next_feed_state)
        data["jobs"][0]["guid"] = "two"
        data["nextCursor"] = "opaque2"
        with patch.object(c, "open_url", return_value=response(data)) as fetch:
            c.fetch()
        self.assertEqual(parse_qs(urlsplit(fetch.call_args.args[0].full_url).query)["cursor"], ["opaque1"])

    def test_onlinejobs_uses_real_offsets_and_does_not_stop_at_fifty_or_sixty(self):
        c = OnlineJobsConnector()
        start, _ = scrape_date_window()
        calls = []
        def fetch(request, **kwargs):
            offset = len(calls) * 30
            calls.append(request.full_url)
            date = "today" if offset < 60 else (start-timedelta(days=1)).date().isoformat()
            cards = ''.join(f'<div class="jobpost-cat-box"><h4>Software Developer</h4><p class="fs-13" data-temp="{date}"></p><a href="/jobseekers/job/{offset+i}">Job</a></div>' for i in range(30))
            html = cards + f'<a href="/jobseekers/jobsearch/{offset+30}?jobkeyword=developer">Next</a>'
            return io.BytesIO(html.encode())
        with patch.object(c, "open_url", side_effect=fetch):
            total = 0
            for _ in range(3):
                total += len(c.fetch())
                self.assertEqual(c.last_error, "")
                c.query_state = dict(c.next_query_state)
        self.assertEqual(total, 60)
        self.assertIn("/jobsearch/30?", calls[1])
        self.assertIn("/jobsearch/60?", calls[2])
        self.assertFalse(c.has_more)

    def test_source_cannot_silently_repeat_or_reverse_publication_pages(self):
        c = JobicyConnector()
        for rows, message in [([{ "id": "same", "pubDate": "today"}], "repeated"),
                              ([{ "id": "new", "pubDate": "today"}], "order changed")]:
            state = c.page_state()
            c.finish_page(state, ["same"], ["yesterday" if message == "order changed" else "today"], True, ordered=True)
            c.feed_state = dict(c.next_feed_state)
            with patch.object(c, "open_url", return_value=response({"success": True, "jobs": rows, "nextCursor": "next", "hasMore": True})):
                c.fetch()
            self.assertIn(message, c.last_error)
            c.feed_state = {}

    def test_freelancer_retains_date_bounds_on_later_offset(self):
        c = FreelancerConnector()
        start, end = scrape_date_window()
        c.query_state = {"window_start": start.date().isoformat(), "query": "react", "offset": 25}
        with patch.object(c, "open_url", return_value=response({"result": {"projects": [], "total_count": 25}})) as fetch:
            c.fetch("react")
        params = parse_qs(urlsplit(fetch.call_args.args[0].full_url).query)
        self.assertEqual(params["offset"], ["25"])
        self.assertEqual(params["from_time"], [str(int(start.timestamp()))])
        self.assertEqual(params["to_time"], [str(int(end.timestamp())-1)])

    def test_bossjob_old_first_page_does_not_hide_recent_second_page(self):
        c = BossjobConnector()
        for page, date in [(1, "2020-01-01"), (2, "today")]:
            item = {"id": page, "job_title": "Software Developer", "published_at": date, "job_url": f"/job/{page}", "job_country": "Philippines"}
            with patch.object(c, "open_url", return_value=response({"code": 0, "data": {"jobs": [item], "total_pages": 500}})):
                jobs = c.fetch("developer")
            self.assertEqual(len(jobs), page-1)
            c.query_state = dict(c.next_query_state)
        self.assertTrue(c.has_more)

    def test_bossjob_stops_after_two_consecutive_old_pages(self):
        c = BossjobConnector()
        for page in range(1, 11):
            item = {"id": f"old-{page}", "job_title": "Software Developer", "published_at": "2020-01-01", "job_url": f"/job/old-{page}", "job_country": "Philippines"}
            with patch.object(c, "open_url", return_value=response({"code": 0, "data": {"jobs": [item], "total_pages": 500}})):
                jobs = c.fetch("developer")
            self.assertEqual(jobs, [])
            self.assertEqual(c.has_more, page < 10)
            c.query_state = dict(c.next_query_state)
        self.assertEqual(c.query_state["old_streak"], 0)
        self.assertEqual(c.query_state["page"], 1)

    def test_jobspy_continues_when_first_raw_page_has_no_relevant_jobs(self):
        import pandas as pd
        from types import SimpleNamespace
        from src.connectors.jobspy_adapter import JobSpyAdapter
        c = JobSpyAdapter("Indeed", "indeed", 1)
        first = pd.DataFrame([{"job_url": f"https://example.com/{i}", "title": "Accountant", "date_posted": "today"} for i in range(35)])
        second = pd.DataFrame([{"job_url": "https://example.com/last", "title": "Software Developer", "date_posted": "today", "location": "Philippines"}])
        with patch.dict("sys.modules", {"jobspy": SimpleNamespace(scrape_jobs=lambda **kwargs: first)}):
            self.assertEqual(c.fetch("developer"), [])
        self.assertTrue(c.has_more)
        c.query_state = dict(c.next_query_state)
        with patch.dict("sys.modules", {"jobspy": SimpleNamespace(scrape_jobs=lambda **kwargs: second)}):
            self.assertEqual(len(c.fetch("developer")), 1)
        self.assertFalse(c.has_more)

    def test_onlinejobs_empty_search_page_with_cdn_cgi_is_not_flagged_as_challenge(self):
        c = OnlineJobsConnector()
        html = '<html><head><title>Online graduate software engineer in the Philippines at OnlineJobs.ph</title></head><body><form action="/jobseekers/jobsearch"><input name="jobkeyword"/></form><script src="/cdn-cgi/challenge-platform/h/g/scripts/jsd/main.js"></script></body></html>'
        c.check_challenge(html)

    def test_onlinejobs_resets_stale_offset_when_publication_order_shifts(self):
        c = OnlineJobsConnector()
        start, _ = scrape_date_window()
        today_iso = datetime.now(MANILA).date().isoformat()
        stale_date = (start - timedelta(days=2)).date().isoformat()
        c.query_state = {"window_start": start.date().isoformat(), "query": "developer", "offset": 60, "last_date": stale_date, "seen_pages": ["old"]}
        calls = []

        def fetch(request, **kwargs):
            calls.append(request.full_url)
            html = f'<div class="jobpost-cat-box"><h4>Junior Software Developer</h4><p class="fs-13" data-temp="{today_iso}"></p><a href="/jobseekers/job/999">Job</a></div>'
            return io.BytesIO(html.encode())

        with patch.object(c, "open_url", side_effect=fetch):
            jobs = c.fetch("developer")
        self.assertEqual(c.last_error, "")
        self.assertEqual(len(jobs), 1)
        self.assertEqual(len(calls), 2)
        self.assertIn("/jobsearch/60?", calls[0])
        self.assertNotIn("/jobsearch/60?", calls[1])

    def test_onlinejobs_page_zero_handles_featured_out_of_order_card(self):
        c = OnlineJobsConnector()
        c._window_days_override = 3
        today_iso = datetime.now(MANILA).date().isoformat()
        yesterday_iso = (datetime.now(MANILA) - timedelta(days=1)).date().isoformat()
        html = (
            f'<div class="jobpost-cat-box"><h4>Junior Web Developer</h4><p class="fs-13" data-temp="{yesterday_iso}"></p><a href="/jobseekers/job/1">Job 1</a></div>'
            f'<div class="jobpost-cat-box"><h4>Junior React Developer</h4><p class="fs-13" data-temp="{today_iso}"></p><a href="/jobseekers/job/2">Job 2</a></div>'
        )
        with patch.object(c, "open_url", return_value=io.BytesIO(html.encode())):
            jobs = c.fetch("developer")
        self.assertEqual(c.last_error, "")
        self.assertEqual(len(jobs), 2)
        self.assertIn("order shifted", c.coverage_warning)

    def test_kalibrr_second_run_on_same_day_resets_last_date_at_offset_zero(self):
        from src.connectors.ph_jobs import KalibrrConnector
        c = KalibrrConnector()
        start, _ = scrape_date_window()
        c.feed_state = {"window_start": start.date().isoformat(), "offset": 0, "last_date": (start - timedelta(days=5)).date().isoformat(), "seen_pages": ["old"]}
        payload = {"count": 1, "jobs": [{"id": "k1", "name": "Software Developer", "activation_date": "today", "company_code": "acme", "google_location": {"address_components": {"country": "Philippines"}}}]}
        with patch.object(c, "open_url", return_value=response(payload)):
            jobs = c.fetch()
        self.assertEqual(c.last_error, "")
        self.assertEqual(len(jobs), 1)
        self.assertNotIn("last_date", c.next_feed_state)

    def test_freelancer_empty_page_with_more_reported_retains_progress(self):
        c = FreelancerConnector()
        start, _ = scrape_date_window()
        c.query_state = {"window_start": start.date().isoformat(), "query": "react", "offset": 25}
        with patch.object(c, "open_url", return_value=response({"result": {"projects": [], "total_count": 50}})):
            jobs = c.fetch("react")
        self.assertEqual(jobs, [])
        self.assertEqual(c.last_error, "")
        self.assertIn("provider end", c.coverage_warning)
        self.assertFalse(c.has_more)

        c0 = FreelancerConnector()
        c0.query_state = {"window_start": start.date().isoformat(), "query": "react", "offset": 0}
        with patch.object(c0, "open_url", return_value=response({"result": {"projects": [], "total_count": 50}})):
            jobs0 = c0.fetch("react")
        self.assertEqual(jobs0, [])
        self.assertIn("empty continuation page", c0.last_error)
        self.assertFalse(c0.has_more)

    def test_freelancer_fetches_past_previous_offset_cap(self):
        c = FreelancerConnector()
        start, _ = scrape_date_window()
        c.query_state = {"window_start": start.date().isoformat(), "query": "react", "offset": 75}
        rows = [{"id": i, "title": "Accountant", "submitdate": int(start.timestamp())} for i in range(76, 101)]
        with patch.object(c, "open_url", return_value=response({"result": {"projects": rows, "total_count": 101}})):
            self.assertEqual(c.fetch("react"), [])
        self.assertTrue(c.has_more)
        self.assertEqual(c.next_query_state["offset"], 100)

    def test_jobspy_continues_past_two_full_pages_without_eligible_jobs(self):
        import pandas as pd
        from types import SimpleNamespace
        from src.connectors.jobspy_adapter import JobSpyAdapter
        c = JobSpyAdapter("LinkedIn", "linkedin", 1)
        irrelevant = pd.DataFrame([{"job_url": f"https://example.com/{i}", "title": "Accountant", "date_posted": "today"} for i in range(10)])
        with patch.dict("sys.modules", {"jobspy": SimpleNamespace(scrape_jobs=lambda **kwargs: irrelevant)}):
            c.fetch("developer")
            self.assertTrue(c.has_more)
            c.query_state = dict(c.next_query_state)
            irrelevant2 = pd.DataFrame([{"job_url": f"https://example.com/p2-{i}", "title": "Nurse", "date_posted": "today"} for i in range(10)])
        with patch.dict("sys.modules", {"jobspy": SimpleNamespace(scrape_jobs=lambda **kwargs: irrelevant2)}):
            c.fetch("developer")
            self.assertTrue(c.has_more)
            self.assertEqual(c.next_query_state["offset"], 20)

    def test_installed_jobspy_continues_past_old_page_caps(self):
        from datetime import datetime
        import jobspy
        import pandas as pd
        from src.connectors.jobspy_adapter import JobSpyAdapter
        from src.models import MANILA

        today = datetime.now(MANILA).date()
        for platform, site, size, old_cap in (
            ("LinkedIn", "linkedin", 10, 3),
            ("Indeed", "indeed", 35, 4),
            ("Glassdoor", "glassdoor", 35, 4),
        ):
            with self.subTest(platform=platform):
                rows = pd.DataFrame([
                    {"job_url": f"https://example.com/{i}", "title": "Junior Software Developer",
                     "location": "Philippines", "date_posted": today}
                    for i in range(size * old_cap + 1)
                ])

                def fetch(*, offset, results_wanted, **kwargs):
                    return rows.iloc[offset:offset + results_wanted]

                board = JobSpyAdapter(platform, site, 1)
                with patch.object(jobspy, "scrape_jobs", side_effect=fetch) as scrape, patch("src.connectors.jobspy_adapter.time.sleep"):
                    for _ in range(old_cap):
                        self.assertEqual(len(board.fetch("developer")), size)
                        self.assertTrue(board.has_more)
                        board.query_state = board.next_query_state
                    self.assertEqual(len(board.fetch("developer")), 1)
                    self.assertFalse(board.has_more)
                    self.assertEqual(board.coverage_warning, "")
                self.assertEqual([call.kwargs["offset"] for call in scrape.call_args_list],
                                 [index * size for index in range(old_cap + 1)])
