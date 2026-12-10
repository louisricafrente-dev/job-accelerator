import re
import json
import urllib.request
import urllib.parse
from datetime import datetime, timedelta
from typing import List
from src.connectors.base import BaseConnector, NewPlatformConnectorMixin, logger
from src.models import Job, MANILA, normalize_date
from src.classifier import classify_experience_level, classify_role, is_relevant_opportunity, is_work_authorized_location

import time
import random

HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

class KalibrrConnector(BaseConnector):
    platform = "Kalibrr"
    tier = 1
    revision = 4
    is_feed = True
    checkpointed_feed = True
    PAGE_SIZE = 50

    def fetch(self, query="", location="Philippines"):
        from bs4 import BeautifulSoup
        self.last_error = ""
        self.last_fetch_mode = "newest-first date window"
        self.has_more = False
        self.coverage_warning = ""
        state = dict(getattr(self, "feed_state", {}))
        start, _ = self.date_window()
        window_start = start.date().isoformat()
        if state.get("window_start") != window_start or not state.get("offset", 0):
            state = {"window_start": window_start}
        self.next_feed_state = state
        offset = state.get("offset", 0)
        try:
            params = urllib.parse.urlencode({"limit": self.PAGE_SIZE, "offset": offset,
                                             "sort_field": "activation_date", "sort_direction": "desc"})
            req = urllib.request.Request(f"https://www.kalibrr.com/api/job_board/search?{params}", headers=HEADERS)
            with self.open_url(req, timeout=12) as response:
                data = json.loads(response.read().decode("utf-8"))
            items, total = data.get("jobs"), data.get("count")
            if not isinstance(items, list) or type(total) is not int or total < 0:
                raise RuntimeError("Invalid Kalibrr catalogue response")
            ids = [str(item.get("id") or item.get("code") or "") for item in items]
            fingerprint = ",".join(ids)
            if any(not ident for ident in ids):
                raise RuntimeError("Kalibrr returned a listing without a job ID")
            if offset and items and fingerprint == state.get("previous_page"):
                raise RuntimeError("Kalibrr repeated a catalogue page; progress retained")
            raw_dates = [item.get("activation_date") or item.get("published") or item.get("created_at") for item in items]
            dates = [normalize_date(raw_date) for raw_date in raw_dates]
            self.finish_page(state, ids, dates, offset + len(items) < total, ordered=True)
            if self.has_more and len(items) < self.PAGE_SIZE:
                raise RuntimeError("Kalibrr catalogue page is truncated; progress retained")
            jobs = []
            self.last_raw_count = len(items)
            for item, ident, date, raw_date in zip(items, ids, dates, raw_dates):
                if not self.accepts_date(raw_date):
                    continue
                title = item.get("name", "")
                desc = BeautifulSoup(" ".join(filter(None, [item.get("description"), item.get("qualifications")])), "html.parser").get_text(" ", strip=True)
                address = (item.get("google_location") or {}).get("address_components") or {}
                loc = ", ".join(filter(None, [address.get("city"), address.get("country")])) or "Location unverified"
                if item.get("is_work_from_home"):
                    loc += " (Remote)"
                if not is_relevant_opportunity(title, desc, location=loc, platform=self.platform):
                    continue
                company = item.get("company_info") or item.get("company") or {}
                code = company.get("code") or item.get("company_code")
                if not code:
                    raise RuntimeError("Kalibrr returned a listing without a company code")
                salary = ""
                if item.get("salary_shown") and item.get("base_salary"):
                    salary = f"{item.get('salary_currency', '')} {item['base_salary']}"
                    if item.get("maximum_salary"):
                        salary += f" - {item['maximum_salary']}"
                    salary += f" / {item.get('salary_interval', '')}"
                raw_level = str(item.get("work_experience") or item.get("experience_level") or "")
                jobs.append(Job(title=title, company=item.get("company_name") or company.get("name", ""),
                                location=loc, platform=self.platform, tier=self.tier,
                                job_url=f"https://www.kalibrr.com/c/{code}/jobs/{ident}", salary=salary,
                                role_category=classify_role(title, desc),
                                experience_level=classify_experience_level(title, desc, salary=salary, raw_level=raw_level),
                                description=desc, date_posted=raw_date or date))
            state.update(offset=offset + len(items) if self.has_more else 0,
                         previous_page=fingerprint if self.has_more else "", total=total,
                         pages_saved=offset // self.PAGE_SIZE + 1)
            if not self.has_more:
                state.pop("last_date", None)
                state.pop("seen_pages", None)
                state["last_completed"] = time.time()
            self.next_feed_state = state
            return jobs
        except Exception as exc:
            self.last_error = str(exc) or type(exc).__name__
            logger.error("[%s] fetch failed: %s", self.platform, self.last_error)
            return []

class BossjobConnector(BaseConnector):
    platform = "Bossjob"
    tier = 2
    revision = 7
    checkpointed_query = True
    MAX_ACTIVE_RECRUITMENT_AGE_DAYS = 180

    def _is_actively_recruiting(self, item: dict) -> bool:
        """Accept older Bossjob listings only when verified active recruitment signals hold."""
        if str(item.get("status_key") or "").strip().lower() != "active":
            return False
        if str(item.get("recruiter_status_key") or "").strip().lower() != "active":
            return False
        if item.get("company_is_onhold"):
            return False
        today = datetime.now(MANILA).date()
        min_pub_iso = (today - timedelta(days=self.MAX_ACTIVE_RECRUITMENT_AGE_DAYS)).isoformat()
        pub_date = normalize_date(item.get("published_at"))
        if not pub_date or pub_date < min_pub_iso:
            return False
        exp_date = normalize_date(item.get("expired_at"))
        if not exp_date or exp_date <= today.isoformat():
            return False
        if not self.accepts_date(item.get("recruiter_last_active_at")):
            return False
        reply_label = str(item.get("recruiter_reply_label") or item.get("reply_label") or "").strip().lower()
        if not reply_label or "0 times" in reply_label or not any(tok in reply_label for tok in ("reply", "replied")):
            return False
        try:
            score = int(item.get("activity_score") or 0)
        except (ValueError, TypeError):
            score = 0
        return score >= 15

    def fetch(self, query: str = "developer", location: str = "Philippines") -> List[Job]:
        self.last_error = ""
        jobs: List[Job] = []
        state = self.page_state(query)
        page = state.get("page", 1)
        try:
            params = urllib.parse.urlencode({"query": query, "size": 30, "country_id": 167,
                                             "sort": 1, "page": page, "source": "web"})
            url = f"https://bossjob.ph/bossjob-api-server/jobs/search?{params}"
            req = urllib.request.Request(url, headers={**HEADERS, "Accept": "application/json", "Role-Id": "1"})
            with self.open_url(req, timeout=12) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                if data.get("code") != 0:
                    raise RuntimeError("Bossjob search failed: " + str(data.get("message", "Unknown error")))
                payload = data.get("data", {})
                items = payload.get("jobs", [])
                for item in items:
                    status_key = str(item.get("status_key") or "active").strip().lower()
                    if (status_key and status_key != "active") or item.get("company_is_onhold"):
                        continue
                    title = item.get("job_title", "")
                    raw_desc = " ".join(
                        str(part).strip()
                        for part in (item.get("job_description"), item.get("job_requirements"), item.get("description"))
                        if str(part or "").strip()
                    )
                    if not is_relevant_opportunity(title, raw_desc):
                        continue
                    raw_pub = item.get("published_at")
                    pub_date = normalize_date(raw_pub)
                    fresh_pub = self.accepts_date(raw_pub)
                    active_recruiting = False if fresh_pub else self._is_actively_recruiting(item)
                    if not (fresh_pub or active_recruiting):
                        continue
                    company = item.get("company_name", "")
                    job_country = str(item.get("job_country") or "").strip()
                    comp_country = str(item.get("company_country") or "").strip()
                    if job_country.lower() not in ("", "philippines", "international"):
                        continue
                    if comp_country.lower() in ("china", "hong kong", "taiwan") and job_country.lower() != "philippines":
                        continue
                    if re.search(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uac00-\ud7af]", f"{title} {company}"):
                        continue
                    link = urllib.parse.urljoin("https://bossjob.ph", ("/en" + item["job_url"]) if item.get("job_url", "").startswith("/job/") else item.get("job_url", ""))
                    if not item.get("job_url"):
                        continue
                    salary = "" if item.get("is_salary_hidden") else item.get("salary_range_value", "")
                    job_location = ", ".join(filter(None, [item.get("job_location"), job_country])) or "Philippines"
                    if item.get("is_remote_worldwide") and "remote" not in job_location.lower():
                        job_location = f"{job_location} (Remote)" if job_country.lower() == "philippines" else "Remote Worldwide"
                    if not is_work_authorized_location(job_location, title, self.platform, raw_desc):
                        continue
                    effective_date = (
                        (item.get("recruiter_last_active_at") or raw_pub or pub_date)
                        if active_recruiting
                        else (raw_pub or pub_date)
                    )
                    raw_level = str(item.get("xp_lvl") or item.get("work_experience") or item.get("experience_level") or "")
                    jobs.append(Job(
                        title=title,
                        company=company,
                        location=job_location,
                        platform=self.platform,
                        tier=self.tier,
                        job_url=link,
                        salary=salary,
                        role_category=classify_role(title, raw_desc),
                        experience_level=classify_experience_level(title, raw_desc, salary=salary, raw_level=raw_level),
                        description=raw_desc,
                        date_posted=effective_date
                    ))
                # Refreshed ranking mixes old and new publication dates across the first 10 pages;
                # stop at page >= 10 once consecutive pages are entirely older than window_start.
                raw_dates = [
                    (item.get("recruiter_last_active_at") or item.get("published_at"))
                    if (not self.accepts_date(item.get("published_at")) and self._is_actively_recruiting(item))
                    else item.get("published_at")
                    for item in items
                ]
                norm_dates = [normalize_date(d) for d in raw_dates]
                page_all_old = bool(items) and all(d and d < state["window_start"] for d in norm_dates)
                old_streak = (state.get("old_streak", 0) + 1) if page_all_old else 0
                if page >= 10 and page_all_old:
                    old_streak = max(old_streak, 2)
                total_pages = payload.get("total_pages")
                more = isinstance(total_pages, int) and total_pages > page and not (page >= 10 and old_streak >= 2)
                self.finish_page(state, [str(item.get("id") or item.get("job_url") or "") for item in items],
                                 raw_dates, more)
                state["page"] = page + 1 if self.has_more else 1
                state["old_streak"] = old_streak if self.has_more else 0
                if not isinstance(total_pages, int):
                    self.coverage_warning = "Coverage limited: Bossjob did not report its page count"
        except Exception as e:
            self.last_error = str(e) or type(e).__name__
            logger.error(f"[{self.platform}] fetch failed: {e}")
        return jobs

class JobStreetConnector(BaseConnector):
    platform = "JobStreet"
    tier = 1
    is_feed = False
    revision = 7
    query_group_size = 5
    MAX_PAGES = 3
    query_delay_seconds = (3.0, 5.0)
    SEARCH_HEADERS = {
        "Accept": "application/json, text/plain, */*",
        "Accept-Language": "en-PH,en-US;q=0.9,en;q=0.8",
        "Referer": "https://ph.jobstreet.com/jobs?sortmode=ListedDate",
    }

    def _parse_items(self, items):
        jobs = []
        detail_fetches = 0
        can_fetch_details = bool(
            self.db_path
            and not hasattr(self.get_url, "_mock_name")
            and not hasattr(type(self).get_url, "_mock_name")
        )
        for item in items:
            job_id = str(item.get("id", "")).strip()
            if not job_id:
                continue
            href = f"https://ph.jobstreet.com/job/{job_id}"
            title = (item.get("title") or "").strip()
            bullets = item.get("bulletPoints") or []
            desc = " ".join(filter(None, [item.get("teaser", ""), " ".join(str(b) for b in bullets)]))
            if not title or not self.accepts_opportunity(title, desc):
                continue
            raw_date = item.get("listingDate") or ""
            date_val = normalize_date(raw_date)
            if not self.accepts_date(raw_date):
                continue
            comp = (item.get("advertiser") or {}).get("description") or "Company Confidential"
            locs = item.get("locations") or []
            loc = (locs[0].get("label") if locs and isinstance(locs[0], dict) else "") or "Philippines"
            arr = (item.get("workArrangements") or {}).get("displayText") or ""
            if arr and arr.lower() not in loc.lower():
                loc = f"{loc} ({arr})"
            sal = (item.get("salaryLabel") or "").strip()
            exp_lvl = classify_experience_level(title, desc, salary=sal, platform=self.platform, allow_skill_fallback=False)
            if exp_lvl == "Unspecified" and len(desc) < 300 and can_fetch_details and detail_fetches < 15:
                detail_fetches += 1
                try:
                    from bs4 import BeautifulSoup
                    d_resp = self.get_url(href, impersonate="chrome120", timeout=8)
                    if d_resp.status_code == 200 and d_resp.text:
                        ad = BeautifulSoup(d_resp.text, "html.parser").select_one("[data-automation='jobAdDetails']")
                        if ad:
                            full_ad = ad.get_text("\n", strip=True)
                            if len(full_ad) > len(desc):
                                desc = full_ad
                                if not self.accepts_opportunity(title, desc):
                                    continue
                                exp_lvl = classify_experience_level(
                                    title, desc, salary=sal, platform=self.platform, allow_skill_fallback=False
                                )
                except Exception:
                    pass
            if exp_lvl == "Unspecified":
                exp_lvl = classify_experience_level(title, desc, salary=sal, platform=self.platform, allow_skill_fallback=True)
            jobs.append(Job(
                title=title,
                company=comp,
                location=loc,
                platform=self.platform,
                tier=self.tier,
                job_url=href,
                salary=sal,
                role_category=self.job_role(title, desc),
                experience_level=exp_lvl,
                description=desc,
                date_posted=raw_date or date_val
            ))
        return jobs

    def fetch(self, query: str = "", location: str = "philippines", *, group_size=1) -> List[Job]:
        self.last_error = ""
        self.last_search_complete = False
        self.last_raw_count = 0
        jobs: List[Job] = []
        try:
            kw = query.strip() or "software developer"
            seen_urls = set()
            for page in range(1, self.MAX_PAGES + 1):
                params = urllib.parse.urlencode({
                    "siteKey": "PH-Main",
                    "keywords": kw,
                    "page": page,
                    "pageSize": 50,
                    "sortmode": "ListedDate",
                    "daterange": self.window_days,
                })
                url = f"https://ph.jobstreet.com/api/jobsearch/v5/search?{params}"
                resp = self.get_url(url, impersonate="chrome131", headers=self.SEARCH_HEADERS, timeout=12)
                if resp.status_code == 200:
                    payload = json.loads(resp.text)
                    if not isinstance(payload.get("data"), list):
                        raise RuntimeError("JobStreet returned an invalid search response")
                    items = payload.get("data", [])
                    self.last_raw_count += len(items)
                    page_urls = set()
                    for item in items:
                        job_id = str(item.get("id", "")).strip()
                        href = f"https://ph.jobstreet.com/job/{job_id}"
                        if not job_id or href in seen_urls:
                            continue
                        seen_urls.add(href)
                        page_urls.add(href)
                        jobs.extend(self._parse_items([item]))
                    total_count = payload.get("totalCount")
                    if len(items) < 50 or (isinstance(total_count, int) and len(seen_urls) >= total_count):
                        self.last_search_complete = True
                        break
                    if not page_urls:
                        break
                    if group_size > 1 and isinstance(total_count, int) and total_count > self.MAX_PAGES * 50:
                        break
                else:
                    raise RuntimeError(f"JobStreet HTTP {resp.status_code}")
        except Exception as e:
            self.last_error = str(e) or type(e).__name__
            logger.error(f"[{self.platform}] fetch failed: {e}")
        if not self.last_error and not self.last_search_complete:
            self.coverage_warning = "Coverage limited: legacy JobStreet keyword search ended before provider exhaustion; use the paginated catalogue"
        return jobs


class JobStreetCatalogConnector(JobStreetConnector):
    is_feed = True
    revision = 9
    checkpointed_feed = True
    PAGE_SIZE = 100
    search_query = ""

    def _fetch_ssr_page(self, page: int):
        ssr_url = f"https://ph.jobstreet.com/jobs?sortmode=ListedDate&page={page}"
        if self.search_query:
            ssr_url += "&" + urllib.parse.urlencode({"keywords": self.search_query})
        resp = self.get_url(
            ssr_url,
            impersonate="chrome131",
            headers={"Accept": "text/html,application/xhtml+xml", "Accept-Language": "en-PH,en-US;q=0.9,en;q=0.8"},
            timeout=15,
        )
        m = re.search(r"window\.SEEK_REDUX_DATA\s*=\s*(\{.*?\});\s*</script>", resp.text, re.S)
        if not m:
            raise RuntimeError("JobStreet SSR page missing SEEK_REDUX_DATA")
        data = json.loads(m.group(1))
        res = data.get("results", {}).get("results", {})
        return {"data": res.get("jobs") or [], "totalCount": res.get("totalCount", 0)}

    def fetch(self, query="", location="philippines"):
        self.last_fetch_mode = "catalogue"
        self.last_error = ""
        self.has_more = False
        state = dict(getattr(self, "feed_state", {}))
        self.next_feed_state = state
        page = state.get("page", 1)
        now = time.time()
        start, _ = self.date_window()
        window_start = start.date().isoformat()
        if state.get("days") != self.window_days or state.get("window_start") != window_start or state.get("query", "") != self.search_query:
            page = 1
            state.update(page=1, previous_page="")
        state["days"] = self.window_days
        state["query"] = self.search_query
        state["window_start"] = window_start
        if page == 1:
            state.update(cycle_started=now, full=False)
        try:
            params = urllib.parse.urlencode({"siteKey": "PH-Main", "keywords": self.search_query, "page": page,
                                             "pageSize": self.PAGE_SIZE, "sortmode": "ListedDate", "daterange": state["days"]})
            try:
                response = self.get_url(f"https://ph.jobstreet.com/api/jobsearch/v5/search?{params}", impersonate="chrome131", headers=self.SEARCH_HEADERS, timeout=12)
                if response.status_code != 200:
                    raise RuntimeError(f"JobStreet HTTP {response.status_code}")
                payload = json.loads(response.text)
            except Exception as api_exc:
                if "403" not in str(api_exc):
                    raise
                payload = self._fetch_ssr_page(page)
            items, total = payload.get("data"), payload.get("totalCount")
            if not isinstance(items, list) or type(total) is not int or total < 0:
                raise RuntimeError("Invalid JobStreet catalogue response")
            self.last_raw_count = len(items)
            ids = [str(item.get("id", "")) for item in items]
            fingerprint = ",".join(ids)
            if page > 1 and items and fingerprint == state.get("previous_page"):
                raise RuntimeError("JobStreet repeated a catalogue page; progress retained")
            self.has_more = page * self.PAGE_SIZE < total
            if self.has_more and len(items) < self.PAGE_SIZE:
                raise RuntimeError("JobStreet catalogue page is truncated; progress retained")
            jobs = self._parse_items(items)
            state.update(page=page + 1, previous_page=fingerprint, total=total, pages_saved=page)
            if not self.has_more:
                state.update(page=1, last_completed=state["cycle_started"], previous_page="")
                if state["full"]:
                    state["full_at"] = state["cycle_started"]
            self.next_feed_state = state
            return jobs
        except Exception as exc:
            self.last_error = str(exc) or type(exc).__name__
            return []


class OnlineJobsConnector(BaseConnector):
    platform = "OnlineJobs.ph"
    tier = 1
    revision = 3
    checkpointed_query = True

    def fetch(self, query: str = "developer", location: str = "philippines") -> List[Job]:
        from bs4 import BeautifulSoup
        self.last_error = ""
        jobs = []
        state = self.page_state(query)
        window_start = state.get("window_start")
        offset = state.get("offset", 0)
        if not offset:
            state.pop("last_date", None)
            state.pop("seen_pages", None)
        try:
            params = urllib.parse.urlencode({"jobkeyword": query.strip(), "fullTime": "on",
                                             "partTime": "on", "freelance": "on"})
            for attempt in range(2):
                path = f"/jobseekers/jobsearch/{offset}" if offset else "/jobseekers/jobsearch"
                with self.open_url(urllib.request.Request(f"https://www.onlinejobs.ph{path}?{params}", headers=HEADERS), timeout=12) as resp:
                    soup = BeautifulSoup(resp.read().decode("utf-8"), "html.parser")
                cards = soup.select(".jobpost-cat-box")
                if not cards and not soup.select("form[action*='jobsearch'], input[name='jobkeyword']"):
                    raise RuntimeError("OnlineJobs returned an unrecognized search page")
                links, dates = [], []
                for card in cards:
                    a = card.find("a", href=lambda href: href and "/jobseekers/job/" in href)
                    links.append(urllib.parse.urljoin("https://www.onlinejobs.ph", a["href"]) if a else "")
                    date = card.select_one("p.fs-13")
                    dates.append(date.get("data-temp") or date.get_text(strip=True).replace("Posted on ", "") if date else "")
                next_offset = offset + len(cards)
                has_next = any(f"/jobsearch/{next_offset}?" in a.get("href", "") or
                               a.get("href", "").rstrip("/").endswith(f"/jobsearch/{next_offset}")
                               for a in soup.select("a[href]"))
                try:
                    self.finish_page(state, links, dates, has_next, ordered=True)
                    break
                except ValueError as exc:
                    msg = str(exc).lower()
                    if offset > 0 and attempt == 0 and ("order changed" in msg or "repeated a page" in msg):
                        offset = 0
                        state.clear()
                        state.update({"window_start": window_start, "query": query, "offset": 0})
                        self.next_query_state = state
                        continue
                    if offset == 0 and "order changed" in msg:
                        self.finish_page(state, links, dates, has_next, ordered=False)
                        self.coverage_warning = "OnlineJobs.ph page order shifted; scanned without strict date-order cutoff"
                        break
                    raise
            state["offset"] = next_offset if self.has_more else 0
            if not self.has_more:
                state.pop("last_date", None)
                state.pop("seen_pages", None)
            for card, link, raw_date in zip(cards, links, dates):
                if not self.accepts_date(raw_date):
                    continue
                h4 = card.select_one("h4")
                if not h4:
                    continue
                for badge in h4.select(".badge"):
                    badge.extract()
                title = h4.get_text(strip=True)
                desc = card.select_one(".desc")
                description = desc.get_text() if desc else ""
                if not title or not self.accepts_opportunity(title, description):
                    continue
                company = "Direct Client (OnlineJobs.ph)"
                for prefix in ("Company:", "About Us:", "Client:"):
                    if prefix in description:
                        value = description.split(prefix, 1)[1].strip().split("\n")[0].split(".")[0].strip()
                        if 2 < len(value) < 40:
                            company = value
                            break
                salary = card.select_one("dd.col")
                sal_text = salary.get_text(strip=True) if salary else ""
                jobs.append(Job(title=title, company=company, location="Philippines (Remote / Direct Client)",
                                platform=self.platform, tier=self.tier, job_url=link,
                                salary=sal_text,
                                role_category=self.job_role(title),
                                experience_level=classify_experience_level(title, description, salary=sal_text),
                                description=description, date_posted=raw_date))
        except Exception as exc:
            self.last_error = str(exc) or type(exc).__name__
            logger.error("[%s] fetch failed: %s", self.platform, self.last_error)
        return jobs


class FounditPHConnector(NewPlatformConnectorMixin, BaseConnector):
    platform = "Foundit.ph"
    tier = 1
    is_feed = False
    checkpointed_query = True
    query_group_size = 5
    revision = 1
    PAGE_SIZE = 30
    _session = None
    _session_primed = False

    @classmethod
    def _get_session(cls):
        from curl_cffi import requests as cffi_requests
        if cls._session is None:
            cls._session = cffi_requests.Session(impersonate="chrome120")
        if not cls._session_primed:
            try:
                cls._session.get("https://www.foundit.com.ph/srp/results?query=developer", timeout=12)
                cls._session_primed = True
            except Exception:
                pass
        return cls._session

    def fetch(self, query: str = "software developer", location: str = "Philippines") -> List[Job]:
        self.last_error = ""
        self.coverage_warning = ""
        jobs: List[Job] = []
        state = self.page_state(query)
        start = int(state.get("start", 0) or 0)
        encoded_query = urllib.parse.quote(query)
        url = f"https://www.foundit.com.ph/middleware/jobsearch?sort=1&limit={self.PAGE_SIZE}&start={start}&query={encoded_query}"
        referer = f"https://www.foundit.com.ph/srp/results?query={encoded_query}"
        try:
            sess = self._get_session()
            resp = sess.get(
                url,
                headers={"Accept": "application/json, text/plain, */*", "Referer": referer},
                timeout=15,
            )
            if resp.status_code not in (200, 403, 429):
                self._session_primed = False
                sess = self._get_session()
                resp = sess.get(
                    url,
                    headers={"Accept": "application/json, text/plain, */*", "Referer": referer},
                    timeout=15,
                )
            if resp.status_code != 200:
                self.last_error = f"Foundit.ph HTTP {resp.status_code}"
                return jobs
            payload = resp.json()
            items = payload.get("jobSearchResponse", {}).get("data", []) or []
            raw_ids: List[str] = []
            raw_dates: List[str] = []
            parsed_rows = []
            for item in items:
                if not isinstance(item, dict) or ("title" not in item and "jobId" not in item):
                    continue
                jid = str(item.get("jobId") or item.get("id") or "")
                ts = item.get("createdAt") or item.get("freshness") or item.get("postedAt")
                pub_date = ""
                raw_ts = ""
                if ts is not None:
                    try:
                        ts_int = int(ts)
                        if ts_int > 10_000_000_000:
                            ts_int = ts_int // 1000
                        raw_ts = ts_int
                        pub_date = normalize_date(ts_int)
                    except (ValueError, TypeError):
                        raw_ts = str(ts)
                        pub_date = normalize_date(raw_ts)
                raw_ids.append(jid or str(len(raw_ids)))
                raw_dates.append(pub_date)
                parsed_rows.append((item, jid, raw_ts if raw_ts != "" else pub_date, pub_date))

            more_available = len(items) >= self.PAGE_SIZE
            self.finish_page(state, raw_ids, raw_dates, more_available, ordered=False)
            state["start"] = start + self.PAGE_SIZE if self.has_more else 0

            for item, jid, raw_pub, pub_date in parsed_rows:
                if not self.accepts_date(raw_pub):
                    continue
                title = str(item.get("title") or "").strip()
                exp_str = str(item.get("exp") or "").strip()
                min_exp = (item.get("minimumExperience") or {}).get("years") if isinstance(item.get("minimumExperience"), dict) else None
                exp_tag = ""
                if exp_str:
                    exp_tag = f"{exp_str} experience"
                elif min_exp is not None and isinstance(min_exp, int):
                    exp_tag = f"0-{max(1, min_exp)} years experience" if min_exp <= 2 else f"{min_exp}+ years experience"
                raw_desc = str(item.get("description") or item.get("skills") or "")
                desc = f"{exp_tag} | {raw_desc}".strip(" |") if exp_tag else raw_desc
                if not title or not self.accepts_opportunity(title, desc):
                    continue
                comp = str(item.get("companyName") or "Foundit PH Employer").strip()
                locs = item.get("locations") or "Philippines"
                loc_str = ", ".join(locs) if isinstance(locs, list) else str(locs)
                if "philippines" not in loc_str.lower():
                    loc_str = f"{loc_str}, Philippines" if loc_str else "Philippines"
                if not is_work_authorized_location(loc_str, title, self.platform, desc):
                    continue
                jd_url = str(item.get("seoJdUrl") or item.get("jdUrl") or "")
                if jd_url and not jd_url.startswith("http"):
                    link = f"https://www.foundit.com.ph{jd_url if jd_url.startswith('/') else '/' + jd_url}"
                elif jid:
                    link = f"https://www.foundit.com.ph/job/{jid}"
                else:
                    continue
                jobs.append(Job(
                    title=title,
                    company=comp,
                    location=loc_str,
                    platform=self.platform,
                    tier=self.tier,
                    job_url=link,
                    salary="",
                    role_category=self.job_role(title, desc),
                    experience_level=classify_experience_level(title, desc, raw_level=exp_str),
                    description=desc,
                    date_posted=raw_pub or pub_date,
                ))
        except Exception as exc:
            self.last_error = str(exc) or type(exc).__name__
            logger.warning("[%s] fetch notice: %s", self.platform, self.last_error)
        return jobs


class VirtualStaffPHConnector(NewPlatformConnectorMixin, BaseConnector):
    platform = "VirtualStaff.ph"
    tier = 1
    is_feed = True
    revision = 3
    min_window_days = 7
    PAGE_SIZE = 60
    _cached_jobs = None
    _last_fetch = 0
    _cached_window = None

    def fetch(self, query: str = "", location: str = "Philippines") -> List[Job]:
        self.last_error = ""
        self.coverage_warning = ""
        import time

        now = time.time()
        window_key = (self.window_days, self._effective_since())
        if (
            VirtualStaffPHConnector._cached_jobs is None
            or (now - VirtualStaffPHConnector._last_fetch > 180)
            or VirtualStaffPHConnector._cached_window != window_key
        ):
            jobs: List[Job] = []
            try:
                from curl_cffi import requests as cffi_requests
                resp = cffi_requests.post(
                    "https://www.virtualstaff.ph/api/external/job-list",
                    json={"limit": self.PAGE_SIZE, "skip": 0, "query": {}},
                    headers={
                        "Content-Type": "application/json",
                        "Referer": "https://www.virtualstaff.ph/jobs",
                        "Origin": "https://www.virtualstaff.ph",
                    },
                    impersonate="chrome120",
                    timeout=15,
                )
                if resp.status_code != 200:
                    self.last_error = f"VirtualStaff.ph HTTP {resp.status_code}"
                    return []
                payload = resp.json()
                result = payload.get("result", {}) if isinstance(payload, dict) else {}
                items = result.get("data", []) or []

                for item in items:
                    if not isinstance(item, dict):
                        continue
                    jid = str(item.get("_id") or "")
                    raw_dt = str(item.get("created_time") or item.get("updated_time") or "")
                    pub_date = normalize_date(raw_dt)
                    if not jid or not self.accepts_date(raw_dt or pub_date):
                        continue
                    title = str(item.get("job_title") or item.get("job_name") or "").strip()
                    exp_raw = str(item.get("experience") or "").strip().lower()
                    exp_tag = "entry level" if exp_raw == "entry" else (f"{exp_raw} level" if exp_raw else "")
                    q_parts = []
                    for q_obj in (item.get("questionnaire") or []):
                        if isinstance(q_obj, dict):
                            ans = q_obj.get("answer")
                            if isinstance(ans, list):
                                q_parts.extend(str(a) for a in ans)
                            elif ans:
                                q_parts.append(str(ans))
                    skills = [
                        str(s.get("skill") if isinstance(s, dict) else s)
                        for s in (item.get("skills") or item.get("experience_level") or [])
                    ]
                    desc = " | ".join(filter(None, [
                        exp_tag,
                        str(item.get("job_desc_short") or item.get("job_desc") or ""),
                        ", ".join(skills),
                        " ; ".join(q_parts),
                    ]))
                    if not title or not self.accepts_opportunity(title, desc):
                        continue
                    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:60]
                    link = f"https://www.virtualstaff.ph/jobs-in-philippines/{jid}/{slug}" if slug else f"https://www.virtualstaff.ph/jobs-in-philippines/{jid}"
                    php_sal = item.get("monthly_salary_php")
                    usd_sal = item.get("monthly_salary_usd")
                    sal_amt = item.get("salary_amount")
                    sal_per = item.get("salary_period") or "hr"
                    salary = ""
                    if php_sal and usd_sal:
                        salary = f"PHP {int(float(php_sal)):,}/mo (${int(float(usd_sal)):,}/mo)"
                    elif sal_amt:
                        salary = f"${sal_amt}/{sal_per}"
                    jobs.append(Job(
                        title=title,
                        company="Direct Client (VirtualStaff.ph)",
                        location="Philippines (Remote)",
                        platform=self.platform,
                        tier=self.tier,
                        job_url=link,
                        salary=salary,
                        role_category=self.job_role(title, desc),
                        experience_level=classify_experience_level(title, desc, salary=salary, raw_level=exp_raw),
                        description=desc,
                        date_posted=raw_dt or pub_date,
                    ))
                VirtualStaffPHConnector._cached_jobs = jobs
                VirtualStaffPHConnector._last_fetch = now
                VirtualStaffPHConnector._cached_window = window_key
            except Exception as exc:
                self.last_error = str(exc) or type(exc).__name__
                logger.warning("[%s] fetch notice: %s", self.platform, self.last_error)

        cached = VirtualStaffPHConnector._cached_jobs or []
        if not query:
            return cached
        q_lower = query.strip().lower()
        return [
            j for j in cached
            if q_lower in j.title.lower() or q_lower in (j.description or "").lower()
        ]


class PhilJobNetConnector(NewPlatformConnectorMixin, BaseConnector):
    platform = "PhilJobNet"
    tier = 2
    is_feed = True
    revision = 2
    min_window_days = 7
    SEARCH_TERMS = ["developer", "software", "programmer", "quality assurance", "virtual assistant", "information technology", "web", "system", "network", "data", "technical support", "computer"]
    _cached_jobs = None
    _last_fetch = 0
    _cached_window = None

    def fetch(self, query: str = "", location: str = "Philippines") -> List[Job]:
        self.last_error = ""
        import time
        from datetime import datetime
        from bs4 import BeautifulSoup
        from curl_cffi import requests as cffi_requests

        now = time.time()
        window_key = (self.window_days, self._effective_since())
        if (
            PhilJobNetConnector._cached_jobs is None
            or (now - PhilJobNetConnector._last_fetch > 180)
            or PhilJobNetConnector._cached_window != window_key
        ):
            all_jobs: List[Job] = []
            seen_urls = set()
            try:
                sess = cffi_requests.Session(impersonate="chrome120")
                base_url = "https://philjobnet.gov.ph/job-vacancies/"
                r0 = sess.get(base_url, timeout=15)
                if r0.status_code != 200:
                    raise RuntimeError(f"PhilJobNet HTTP {r0.status_code}")
                pages_html = [r0.text]
                if r0.status_code == 200:
                    soup0 = BeautifulSoup(r0.text, "html.parser")
                    hidden = {
                        inp["name"]: inp.get("value", "")
                        for inp in soup0.select("form input[type='hidden']")
                        if inp.get("name")
                    }
                    for term in self.SEARCH_TERMS:
                        form_data = dict(hidden)
                        form_data["ctl00$BodyContentPlaceHolder$searchterm"] = term
                        form_data["ctl00$BodyContentPlaceHolder$Button1"] = "Search Job"
                        try:
                            rs = sess.post(base_url, data=form_data, timeout=15)
                            if rs.status_code == 200:
                                pages_html.append(rs.text)
                        except Exception:
                            continue

                for html_doc in pages_html:
                    soup = BeautifulSoup(html_doc, "html.parser")
                    for card in soup.select(".jobcard"):
                        parent_a = card.find_parent("a", href=True)
                        href = parent_a["href"] if parent_a else ""
                        if not href:
                            continue
                        link = urllib.parse.urljoin("https://philjobnet.gov.ph", href)
                        if link in seen_urls:
                            continue
                        title_el = card.select_one(".jobtitle")
                        title = title_el.get_text(" ", strip=True) if title_el else ""
                        if not title:
                            continue
                        card_text = card.get_text(" ", strip=True)
                        m_date = re.search(r"Posted on\s+(\d{1,2}/\d{1,2}/\d{4})", card_text, re.I)
                        pub_date = ""
                        if m_date:
                            try:
                                pub_date = datetime.strptime(m_date.group(1), "%m/%d/%Y").strftime("%Y-%m-%d")
                            except ValueError:
                                pub_date = ""
                        if not self.accepts_date(pub_date):
                            continue
                        if not self.accepts_opportunity(title, card_text):
                            continue
                        comp_el = card.select_one(".companytitle")
                        comp = comp_el.get_text(" ", strip=True) if comp_el else "PhilJobNet Employer"
                        sal_el = card.select_one(".salary")
                        sal = sal_el.get_text(" ", strip=True).replace("₱", "PHP ") if sal_el else ""
                        loc_icon = card.select_one(".bi-geo-alt")
                        loc_str = loc_icon.parent.get_text(" ", strip=True) if (loc_icon and loc_icon.parent) else "Philippines"
                        if "philippines" not in loc_str.lower():
                            loc_str = f"{loc_str}, Philippines"
                        seen_urls.add(link)
                        all_jobs.append(Job(
                            title=title,
                            company=comp,
                            location=loc_str,
                            platform=self.platform,
                            tier=self.tier,
                            job_url=link,
                            salary=sal,
                            role_category=self.job_role(title, card_text),
                            experience_level=classify_experience_level(title, card_text),
                            description=card_text,
                            date_posted=pub_date,
                        ))
                PhilJobNetConnector._cached_jobs = all_jobs
                PhilJobNetConnector._last_fetch = now if (all_jobs or not self.last_error) else 0
                PhilJobNetConnector._cached_window = window_key
            except Exception as exc:
                self.last_error = str(exc) or type(exc).__name__
                logger.warning("[%s] fetch notice: %s", self.platform, self.last_error)

        cached = PhilJobNetConnector._cached_jobs or []
        if not query:
            return cached
        q_lower = query.strip().lower()
        return [
            j for j in cached
            if q_lower in j.title.lower() or q_lower in (j.description or "").lower()
        ]


class JobgetherPHConnector(NewPlatformConnectorMixin, BaseConnector):
    platform = "Jobgether"
    tier = 1
    is_feed = True
    revision = 3
    min_window_days = 3
    URLS = [
        "https://jobgether.com/remote-jobs/philippines",
        "https://jobgether.com/remote-jobs/philippines?page=2",
        "https://jobgether.com/remote-jobs/philippines?page=3",
        "https://jobgether.com/remote-jobs/philippines?page=4",
        "https://jobgether.com/remote-jobs/philippines?page=5",
        "https://jobgether.com/search-offers?keyword=software%20developer",
        "https://jobgether.com/search-offers?keyword=web%20developer",
        "https://jobgether.com/search-offers?keyword=mobile%20developer",
        "https://jobgether.com/search-offers?keyword=qa%20engineer",
        "https://jobgether.com/search-offers?keyword=data%20analyst",
        "https://jobgether.com/search-offers?keyword=technical%20support",
        "https://jobgether.com/search-offers?keyword=virtual%20assistant",
    ]
    _cached_jobs = None
    _last_fetch = 0
    _cached_window = None

    def fetch(self, query: str = "", location: str = "Philippines") -> List[Job]:
        self.last_error = ""
        import time
        from bs4 import BeautifulSoup

        now = time.time()
        window_key = (self.window_days, self._effective_since())
        if (
            JobgetherPHConnector._cached_jobs is None
            or (now - JobgetherPHConnector._last_fetch > 180)
            or JobgetherPHConnector._cached_window != window_key
        ):
            all_jobs: List[Job] = []
            seen_urls = set()
            successful_pages = 0
            warnings: List[str] = []
            for page_url in self.URLS:
                try:
                    resp = self.get_url(page_url, impersonate="chrome120", timeout=15)
                    if resp.status_code != 200:
                        warnings.append(f"HTTP {resp.status_code}")
                        continue
                    successful_pages += 1
                    soup = BeautifulSoup(resp.text, "html.parser")
                    is_ph_landing = "remote-jobs/philippines" in page_url
                    for a in soup.find_all("a", href=True):
                        href = a["href"]
                        if "/offer/" not in href:
                            continue
                        link = urllib.parse.urljoin("https://jobgether.com", href)
                        if link in seen_urls:
                            continue
                        title = (a.get("title") or a.get_text(" ", strip=True) or "").strip()
                        if not title or title.lower() == "apply":
                            continue
                        card = a.find_parent("div", class_=lambda c: c and ("shadow" in c or "group" in c)) or a.parent.parent
                        card_text = card.get_text(" | ", strip=True) if card else title

                        pub_date = ""
                        raw_pub = ""
                        m_oid = re.search(r"/offer/([0-9a-f]{8})[0-9a-f]{16}-", href)
                        if m_oid:
                            try:
                                oid_ts = int(m_oid.group(1), 16)
                                pub_date = normalize_date(oid_ts)
                                if pub_date:
                                    raw_pub = oid_ts
                            except ValueError:
                                pub_date = ""
                        if not pub_date and card:
                            for sp in card.find_all("span"):
                                st = sp.get_text(strip=True)
                                if st and (st.lower() in ("today", "yesterday") or "ago" in st.lower()):
                                    pub_date = normalize_date(st)
                                    if pub_date:
                                        raw_pub = st
                                        break
                        if not self.accepts_date(raw_pub or pub_date):
                            continue
                        if not self.accepts_opportunity(title, card_text):
                            continue

                        comp = "Jobgether Partner"
                        if card:
                            img = card.find("img", alt=True)
                            if img and img.get("alt"):
                                comp = img["alt"].strip()

                        loc_str = "Philippines (Remote)" if is_ph_landing else "Remote (Worldwide)"
                        if not is_ph_landing and card:
                            m_loc = re.search(r"Remote from\s*\|\s*([^|]+)", card_text, re.I)
                            if m_loc:
                                loc_region = m_loc.group(1).strip()
                                loc_str = f"Remote ({loc_region})"
                        if not is_work_authorized_location(loc_str, title, self.platform, card_text):
                            continue

                        seen_urls.add(link)
                        all_jobs.append(Job(
                            title=title,
                            company=comp,
                            location=loc_str,
                            platform=self.platform,
                            tier=self.tier,
                            job_url=link,
                            salary="",
                            role_category=self.job_role(title, card_text),
                            experience_level=classify_experience_level(title, card_text),
                            description=card_text,
                            date_posted=raw_pub or pub_date,
                        ))
                except Exception as exc:
                    msg = str(exc) or type(exc).__name__
                    warnings.append(msg)
                    logger.warning("[%s] fetch notice for %s: %s", self.platform, page_url, msg)

            if successful_pages == 0 and warnings:
                self.last_error = warnings[-1]
            elif warnings:
                self.coverage_warning = "Coverage limited: " + "; ".join(dict.fromkeys(warnings[:3]))
            JobgetherPHConnector._cached_jobs = all_jobs
            JobgetherPHConnector._last_fetch = now if successful_pages > 0 else 0
            JobgetherPHConnector._cached_window = window_key

        cached = JobgetherPHConnector._cached_jobs or []
        if not query:
            return cached
        q_lower = query.strip().lower()
        return [
            j for j in cached
            if q_lower in j.title.lower() or q_lower in (j.description or "").lower()
        ]
