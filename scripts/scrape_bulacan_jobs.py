"""Targeted Near-Bulacan / SJDM 1-Ride Corridor job scraper for Job Accelerator."""
import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.bulacan_outreach import classify_bulacan_tier, sync_companies_from_jobs
from src.connectors.jobspy_adapter import JobSpyAdapter
from src.connectors.ph_jobs import BossjobConnector, JobStreetCatalogConnector, KalibrrConnector
from src.connectors.talent_ph import TalentPHConnector
from src.database import init_db, insert_jobs

BULACAN_QUERIES = [
    "software developer",
    "web developer",
    "android developer",
    "junior developer",
    "programmer",
    "it support",
    "technical support",
    "qa tester",
    "system administrator",
    "mis staff",
]

BULACAN_LOCATIONS = [
    "Bulacan, Philippines",
    "San Jose del Monte, Bulacan",
    "Fairview, Quezon City",
    "Quezon City, Philippines",
]


def run_bulacan_scrape(db_path: str = "data/jobs.db", include_qc: bool = True, days: int = 14) -> dict:
    init_db(db_path)
    collected = []
    errors = []

    # 1. Talent.com PH & LinkedIn/Indeed targeted location queries
    targeted_connectors = [
        TalentPHConnector(),
        JobSpyAdapter("LinkedIn", "linkedin", tier=1),
        JobSpyAdapter("Indeed", "indeed", tier=1),
    ]
    for conn in targeted_connectors:
        conn.db_path = db_path
        conn.window_days = days
        for loc in BULACAN_LOCATIONS:
            for q in BULACAN_QUERIES[:6]:
                try:
                    jobs = conn.fetch(query=q, location=loc) or []
                    for j in jobs:
                        tier = classify_bulacan_tier(j.location, j.title)
                        if tier and (include_qc or tier != "Quezon City"):
                            collected.append(j)
                except Exception as exc:
                    errors.append(f"{conn.platform}({q} @ {loc}): {exc}")

    # 2. PH Catalog feeds (JobStreet, Bossjob, Kalibrr) filtered to Near-Bulacan corridor
    for conn in (JobStreetCatalogConnector(), BossjobConnector(), KalibrrConnector()):
        conn.db_path = db_path
        conn.window_days = days
        try:
            jobs = conn.fetch(query="", location="Philippines") or []
            for j in jobs:
                tier = classify_bulacan_tier(j.location, j.title)
                if tier and (include_qc or tier != "Quezon City"):
                    collected.append(j)
        except Exception as exc:
            errors.append(f"{conn.platform}: {exc}")

    res_ins = insert_jobs(db_path, collected) if collected else 0
    inserted = int(res_ins[0]) if isinstance(res_ins, tuple) else int(res_ins or 0)
    synced = sync_companies_from_jobs(db_path, include_full_qc=include_qc)
    return {
        "fetched_corridor_jobs": len(collected),
        "inserted_new_jobs": inserted,
        "companies_synced": synced.get("synced", 0),
        "errors": errors[:10],
    }


def main():
    parser = argparse.ArgumentParser(description="Scrape Near-Bulacan / SJDM 1-Ride tech jobs")
    parser.add_argument("--db", default=os.environ.get("JOB_ACCEL_DB", "data/jobs.db"))
    parser.add_argument("--days", type=int, default=14)
    parser.add_argument("--strict-bulacan", action="store_true", help="Exclude broader Quezon City")
    args = parser.parse_args()
    res = run_bulacan_scrape(db_path=args.db, include_qc=not args.strict_bulacan, days=args.days)
    print(res)


if __name__ == "__main__":
    main()
