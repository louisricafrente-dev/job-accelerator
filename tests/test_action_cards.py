import os
import tempfile
import unittest

from src.database import init_db, insert_jobs, get_db_connection
from src.models import Job
from src.gmail_hub import init_hub
from src.action_cards import (
    init_action_cards,
    upsert_card,
    list_unified_cards,
    mark_card_done,
    schedule_card,
    delete_card,
)


class TestActionCards(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.NamedTemporaryFile(suffix="_test.db", delete=False)
        self.db_path = self.tmp.name
        self.tmp.close()
        init_db(self.db_path)
        init_hub(self.db_path)
        init_action_cards(self.db_path)

    def tearDown(self):
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def test_ai_push_schedule_and_done(self):
        card = upsert_card(self.db_path, {
            "id": "card_test1",
            "source_type": "ai_push",
            "title": "Submit 60s Intro Video",
            "company": "Hyre",
            "category": "REQUIREMENT",
            "instructions": "Record 60s video and upload to portal.",
            "action_url": "https://example.com/hyre",
            "contact_name": "Jane Recruiter",
            "contact_email": "jane@hyre.com",
            "contact_phone": "+63 917 123 4567",
            "priority": "high",
        })
        self.assertEqual(card["id"], "card_test1")

        sched = schedule_card(self.db_path, "card_test1", "2026-11-24T09:00", "Tomorrow 9 AM")
        self.assertTrue(sched["success"])

        res = list_unified_cards(self.db_path, status_filter="pending")
        self.assertEqual(res["counts"]["pending"], 1)
        self.assertEqual(res["counts"]["ai_push"], 1)
        self.assertEqual(res["cards"][0]["scheduled_at"], "2026-11-24T09:00")

        done_res = mark_card_done(self.db_path, "card_test1", done=True)
        self.assertTrue(done_res["success"])

        res_pending = list_unified_cards(self.db_path, status_filter="pending")
        self.assertEqual(res_pending["counts"]["pending"], 0)
        self.assertEqual(res_pending["counts"]["done"], 1)

        self.assertTrue(delete_card(self.db_path, "card_test1"))

    def test_gmail_and_needs_human_aggregation(self):
        conn = get_db_connection(self.db_path)
        conn.execute(
            """INSERT INTO gmail_messages (id, thread_id, subject, sender, received_at, body_text, category, action_required, is_read, match_reason, pipeline_result, action_link, action_deadline)
               VALUES ('m1', 't1', 'Interview Invite', 'HR Team <hr@acme.ph>', 1700000000, 'Call +63 905 111 2222', 'INTERVIEW', 1, 0, 'matched', 'Updated', 'https://calendly.com/acme', 'Tomorrow 2 PM')"""
        )
        conn.commit()
        conn.close()

        from src.database import update_job_status
        insert_jobs(self.db_path, [
            Job(
                title="Android Developer",
                company="Beta Corp",
                location="Philippines",
                platform="Workday",
                tier=1,
                job_url="https://beta.wd1.myworkdayjobs.com/123",
                role_category="Mobile",
                experience_level="Junior / Entry",
                status="saved",
            )
        ])
        conn2 = get_db_connection(self.db_path)
        jid = conn2.execute("SELECT id FROM jobs LIMIT 1").fetchone()[0]
        conn2.close()
        update_job_status(self.db_path, jid, status="saved", application_handling="needs_human", notes="Needs phone OTP verification")

        res = list_unified_cards(self.db_path, status_filter="pending")
        self.assertEqual(res["counts"]["gmail_action"], 1)
        self.assertEqual(res["counts"]["needs_human"], 1)
        self.assertEqual(res["counts"]["pending"], 2)

        mark_card_done(self.db_path, "gmail_m1", done=True)
        res_after = list_unified_cards(self.db_path, status_filter="pending")
        self.assertEqual(res_after["counts"]["gmail_action"], 0)
        self.assertEqual(res_after["counts"]["done"], 1)


if __name__ == "__main__":
    unittest.main()
