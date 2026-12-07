import json
import os
import tempfile
import unittest

from src.bulacan_outreach import (
    OUTREACH_STATUSES,
    VALID_OUTREACH_STATUSES,
    classify_bulacan_tier,
    extract_first_public_email,
    generate_cold_email_draft,
    init_bulacan_outreach,
    list_outreach_companies,
    sync_companies_from_jobs,
    update_outreach_company,
    upsert_outreach_company,
)
from src.database import get_jobs, get_stats, init_db, insert_jobs
from src.models import Job


class TestBulacanModeAndOutreach(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        self.tmp.close()
        self.db_path = self.tmp.name
        init_db(self.db_path)
        init_bulacan_outreach(self.db_path)

    def tearDown(self):
        try:
            os.unlink(self.db_path)
        except OSError:
            pass

    def test_location_tier_classification(self):
        self.assertEqual(classify_bulacan_tier("San Jose del Monte, Bulacan"), "SJDM / Bulacan")
        self.assertEqual(classify_bulacan_tier("Marilao, Bulacan"), "SJDM / Bulacan")
        self.assertEqual(classify_bulacan_tier("Altaraza, SJDM"), "SJDM / Bulacan")
        self.assertEqual(classify_bulacan_tier("Fairview, Quezon City"), "1-Ride Corridor")
        self.assertEqual(classify_bulacan_tier("UP-Ayala TechnoHub, Commonwealth"), "1-Ride Corridor")
        self.assertEqual(classify_bulacan_tier("Valenzuela City"), "1-Ride Corridor")
        self.assertEqual(classify_bulacan_tier("Cubao, Quezon City"), "Quezon City")
        self.assertEqual(classify_bulacan_tier("Makati City, Metro Manila"), "")
        self.assertEqual(classify_bulacan_tier("Cebu City"), "")

    def test_bulacan_mode_filters_without_losing_data(self):
        jobs = [
            Job(title="Junior Developer", company="SJDM Tech", location="San Jose del Monte, Bulacan",
                platform="Indeed", tier=1, job_url="https://example.com/1", role_category="Web/Software Dev",
                experience_level="Junior / Entry", description="Send resume to hr@sjdmtech.ph", date_posted="2026-12-03"),
            Job(title="IT Support", company="Fairview Hub", location="Fairview, Quezon City",
                platform="JobStreet", tier=1, job_url="https://example.com/2", role_category="IT / Cloud / Infrastructure",
                experience_level="Junior / Entry", description="Fairview IT role", date_posted="2026-12-03"),
            Job(title="Software Engineer", company="Cubao Dev", location="Cubao, Quezon City",
                platform="LinkedIn", tier=1, job_url="https://example.com/3", role_category="Web/Software Dev",
                experience_level="Junior / Entry", description="Cubao office", date_posted="2026-12-03"),
            Job(title="Backend Dev", company="BGC Corp", location="Taguig, BGC",
                platform="LinkedIn", tier=1, job_url="https://example.com/4", role_category="Web/Software Dev",
                experience_level="Junior / Entry", description="BGC office", date_posted="2026-12-03"),
        ]
        insert_jobs(self.db_path, jobs)

        # Normal mode keeps all 4 jobs intact
        all_jobs = get_jobs(self.db_path, status="new")
        self.assertEqual(len(all_jobs), 4)
        self.assertEqual(get_stats(self.db_path)["new"], 4)
        self.assertEqual(get_stats(self.db_path, bulacan_mode=True, bulacan_include_qc=False)["new"], 2)
        self.assertEqual(get_stats(self.db_path, bulacan_mode=True, bulacan_include_qc=True)["new"], 3)

        # Bulacan Mode (1-Ride default) returns SJDM + Fairview only
        bulacan_1ride = get_jobs(self.db_path, status="new", bulacan_mode=True, bulacan_include_qc=False)
        self.assertEqual({j["company"] for j in bulacan_1ride}, {"SJDM Tech", "Fairview Hub"})

        # Bulacan Mode (+ Full QC) returns SJDM + Fairview + Cubao
        bulacan_qc = get_jobs(self.db_path, status="new", bulacan_mode=True, bulacan_include_qc=True)
        self.assertEqual({j["company"] for j in bulacan_qc}, {"SJDM Tech", "Fairview Hub", "Cubao Dev"})

        # Syncing companies from jobs extracts email and dedupes cleanly
        res = sync_companies_from_jobs(self.db_path, include_full_qc=True)
        self.assertEqual(res["synced"], 3)
        listed = list_outreach_companies(self.db_path)
        self.assertEqual(listed["total"], 3)
        sjdm_co = next(c for c in listed["companies"] if c["name"] == "SJDM Tech")
        self.assertEqual(sjdm_co["contact_email"], "hr@sjdmtech.ph")
        self.assertEqual(sjdm_co["commute_tier"], "SJDM / Bulacan")

    def test_outreach_upsert_merge_and_cold_email_draft(self):
        c1 = upsert_outreach_company(self.db_path, {
            "name": "QualiMed SJDM",
            "category": "Hospital / Healthcare",
            "location": "Altaraza, San Jose del Monte, Bulacan",
            "website": "https://www.qualimed.com.ph",
        })
        update_outreach_company(self.db_path, c1["id"], {"outreach_status": "emailed"})
        # Re-upserting with email enriches without wiping emailed status
        c2 = upsert_outreach_company(self.db_path, {
            "name": "QualiMed SJDM",
            "contact_email": "careers@qualimed.com.ph",
        })
        self.assertEqual(c2["id"], c1["id"])
        self.assertEqual(c2["contact_email"], "careers@qualimed.com.ph")
        self.assertEqual(c2["outreach_status"], "emailed")

        draft = generate_cold_email_draft(c2)
        self.assertEqual(draft["to"], "careers@qualimed.com.ph")
        self.assertIn("Louis Michael Ricafrente", draft["body"])
        self.assertIn("HeroApps", draft["body"])

    def test_outreach_status_funnel_matches_pipeline(self):
        # Company outreach must expose the same hiring stages as the job Pipeline.
        for stage in ("screening", "tech_exam", "interview", "offer", "rejected"):
            self.assertIn(stage, VALID_OUTREACH_STATUSES)
        for stage in ("new", "drafted", "emailed", "follow_up", "replied",
                      "not_interested", "bounced"):
            self.assertIn(stage, VALID_OUTREACH_STATUSES)

        company = upsert_outreach_company(self.db_path, {
            "name": "Pipeline Parity Co",
            "location": "Marilao, Bulacan",
        })
        for status in OUTREACH_STATUSES:
            updated = update_outreach_company(self.db_path, company["id"], {"outreach_status": status})
            self.assertEqual(updated["outreach_status"], status)

        # follow_up refreshes the contact date like emailed does
        followed = update_outreach_company(self.db_path, company["id"], {"outreach_status": "follow_up"})
        self.assertTrue(followed["last_contacted_at"])

        with self.assertRaises(ValueError):
            update_outreach_company(self.db_path, company["id"], {"outreach_status": "bogus"})

        listed = list_outreach_companies(self.db_path)
        self.assertEqual(listed["statuses"], list(OUTREACH_STATUSES))

    def test_email_extractor_prefers_hr_and_ignores_junk(self):
        text = "Contact info@company.ph or careers@company.ph, ignore sentry@sentry.io and logo@2x.png"
        self.assertEqual(extract_first_public_email(text), "careers@company.ph")

    def test_queue_and_consume_bulacan_request_is_nonblocking(self):
        from unittest import mock
        from src import bulacan_runner

        res = bulacan_runner.queue_bulacan_scrape(self.db_path, "start", include_qc=False, days=7)
        self.assertTrue(res["queued"])
        self.assertEqual(bulacan_runner.get_bulacan_scrape_status(self.db_path)["state"], "queued")

        with mock.patch.object(bulacan_runner, "start_bulacan_scrape", return_value={"started": True}) as start:
            out = bulacan_runner.consume_bulacan_scrape_request(self.db_path)
        self.assertTrue(out["consumed"])
        start.assert_called_once()
        self.assertFalse(start.call_args.kwargs["include_qc"])
        self.assertFalse(bulacan_runner.consume_bulacan_scrape_request(self.db_path)["consumed"])

        bulacan_runner.queue_bulacan_scrape(self.db_path, "stop")
        with mock.patch.object(bulacan_runner, "stop_bulacan_scrape") as stop:
            bulacan_runner.consume_bulacan_scrape_request(self.db_path)
        stop.assert_called_once()

    def test_daily_bulacan_matrix_rotates_across_days(self):
        from scripts.harvest_bulacan_companies import get_daily_matrix_queries
        b0 = get_daily_matrix_queries("2026-12-01")
        b1 = get_daily_matrix_queries("2026-12-02")
        b2 = get_daily_matrix_queries("2026-12-03")
        b3 = get_daily_matrix_queries("2026-12-04")
        self.assertTrue(len(b0) >= 6 and len(b1) >= 6 and len(b2) >= 6 and len(b3) >= 6)
        self.assertNotEqual(b0, b1)
        self.assertNotEqual(b1, b2)
        self.assertNotEqual(b2, b3)

    def test_sync_bulacan_with_main_lifecycle(self):
        from src import bulacan_runner

        res = bulacan_runner.sync_bulacan_with_main(self.db_path, "restart", remote_queue=True)
        self.assertTrue(res["queued"])
        self.assertEqual(bulacan_runner.get_bulacan_scrape_status(self.db_path)["state"], "queued")

        res_resume = bulacan_runner.sync_bulacan_with_main(self.db_path, "resume", remote_queue=True)
        self.assertTrue(res_resume["skipped"])
        self.assertEqual(res_resume["reason"], "already_active")

        res_stop = bulacan_runner.sync_bulacan_with_main(self.db_path, "stop", remote_queue=True)
        self.assertTrue(res_stop["queued"])
        self.assertEqual(bulacan_runner.get_bulacan_scrape_status(self.db_path)["state"], "stopping")

        res_stop_idle = bulacan_runner.sync_bulacan_with_main(self.db_path, "stop", remote_queue=True)
        self.assertTrue(res_stop_idle["skipped"])
        self.assertEqual(res_stop_idle["reason"], "not_active")

    def test_api_sync_triggers_bulacan_alongside_main_sync(self):
        import json
        from unittest import mock
        from src import bulacan_runner, server
        from src.auth import create_session_token
        from tests.test_regressions import wsgi_request

        app = server.create_app(db_path=self.db_path)
        cookie = "job_accel_session=" + create_session_token("admin", "review")

        with mock.patch("src.aggregator.Aggregator.start_background_sync", return_value=True), \
             mock.patch("src.local_worker.stop_local_sync", return_value={"status": "stopped"}), \
             mock.patch("src.cloud_sync.stop_run"), \
             mock.patch("src.bulacan_runner.sync_bulacan_with_main") as sync_bulacan:
            res = wsgi_request(app, "POST", "/api/sync", {"action": "restart", "background": True}, cookie=cookie)
            self.assertEqual(res["status"], 200, res)
            sync_bulacan.assert_called_with(self.db_path, "restart", remote_queue=False, include_qc=True)

            res_stop = wsgi_request(app, "POST", "/api/sync", {"action": "stop"}, cookie=cookie)
            self.assertEqual(res_stop["status"], 200, res_stop)
            sync_bulacan.assert_called_with(self.db_path, "stop", remote_queue=False, include_qc=True)

    def test_extract_careers_jobs_from_jsonld_and_html(self):
        from scripts.harvest_bulacan_companies import extract_careers_jobs_from_html
        from src.database import get_jobs, insert_jobs

        company = {"name": "NexBridge Technologies Inc.", "location": "Malolos, Bulacan"}

        jsonld_html = """
        <html><head>
          <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"JobPosting","title":"Junior Software Developer","url":"/careers/jr-dev","datePosted":"2026-12-06","description":"Build web apps."}
          </script>
        </head><body><h1>Careers</h1></body></html>
        """
        jobs_ld = extract_careers_jobs_from_html(jsonld_html, "https://nexbridgetech.com/careers/", company)
        self.assertEqual(len(jobs_ld), 1)
        self.assertEqual(jobs_ld[0].title, "Junior Software Developer")
        self.assertEqual(jobs_ld[0].platform, "Company Careers")
        self.assertEqual(jobs_ld[0].job_url, "https://nexbridgetech.com/careers/jr-dev")

        html_page = """
        <html><body>
          <nav><a href="/about">About Us</a><a href="/careers">Careers</a></nav>
          <main>
            <h1>Open Positions</h1>
            <a href="/careers/android-dev">Android Developer</a>
            <a href="/careers/qa-engineer">QA Test Engineer</a>
            <a href="/contact">Apply Now</a>
          </main>
        </body></html>
        """
        jobs_html = extract_careers_jobs_from_html(html_page, "https://nexbridgetech.com/careers/", company)
        titles = [j.title for j in jobs_html]
        self.assertEqual(titles, ["Android Developer", "QA Test Engineer"])

        non_hiring_html = """
        <html><body>
          <h1>Self-Image Photo Studio</h1>
          <p>Book your graduation and family portrait session today.</p>
          <a href="/packages">View Packages</a>
          <a href="/contact">Contact Us</a>
        </body></html>
        """
        self.assertEqual(
            extract_careers_jobs_from_html(non_hiring_html, "https://selfshootstudiobalagtas.com/", {"name": "Self-Image", "location": "Balagtas, Bulacan"}),
            [],
        )

        insert_jobs(self.db_path, jobs_html)
        listed = get_jobs(self.db_path, status="new", bulacan_mode=True, limit=50)
        self.assertTrue(any(j["platform"] == "Company Careers" and j["title"] == "Android Developer" for j in listed))


if __name__ == "__main__":
    unittest.main()
