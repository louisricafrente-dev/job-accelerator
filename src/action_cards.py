"""Mobile Action Cards backend for Job Accelerator & JA Action Cards Android app."""
import re
import sqlite3
import uuid
from typing import Any, Dict, List, Optional

from src.database import get_db_connection, update_job_status

SCHEMA = """CREATE TABLE IF NOT EXISTS mobile_action_cards (
    id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL DEFAULT 'ai_push',
    source_ref_id TEXT DEFAULT '',
    title TEXT NOT NULL,
    company TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL DEFAULT 'TASK',
    instructions TEXT NOT NULL DEFAULT '',
    action_url TEXT NOT NULL DEFAULT '',
    contact_name TEXT NOT NULL DEFAULT '',
    contact_email TEXT NOT NULL DEFAULT '',
    contact_phone TEXT NOT NULL DEFAULT '',
    scheduled_at TEXT DEFAULT '',
    deadline_text TEXT DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    status TEXT NOT NULL DEFAULT 'pending',
    completed_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_action_cards_status ON mobile_action_cards(status, scheduled_at, updated_at DESC);
"""

_EMAIL_RE = re.compile(r"([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})")
_PHONE_RE = re.compile(r"(\+?63[\s\-]?9\d{2}[\s\-]?\d{3}[\s\-]?\d{4}|09\d{2}[\s\-]?\d{3}[\s\-]?\d{4}|\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,4}[\s\-]?\d{4})")
_URL_RE = re.compile(r"https?://[^\s<>\"')\]]+")


def init_action_cards(db_path: str) -> None:
    conn = get_db_connection(db_path)
    try:
        for stmt in SCHEMA.split(";"):
            if stmt.strip():
                conn.execute(stmt)
        conn.commit()
    finally:
        conn.close()


def parse_contact_from_text(sender: str = "", text: str = "") -> Dict[str, str]:
    """Extract contact name, email, and phone from sender header or body text."""
    contact_name = ""
    contact_email = ""
    contact_phone = ""

    if sender:
        m_email = _EMAIL_RE.search(sender)
        if m_email:
            contact_email = m_email.group(1).strip()
            prefix = sender.split("<")[0].strip().strip('"').strip("'")
            if prefix and "@" not in prefix:
                contact_name = prefix

    if not contact_email and text:
        m_body_email = _EMAIL_RE.search(text)
        if m_body_email:
            contact_email = m_body_email.group(1).strip()

    if text:
        m_phone = _PHONE_RE.search(text)
        if m_phone:
            contact_phone = re.sub(r"\s+", " ", m_phone.group(1)).strip()

    return {
        "contact_name": contact_name,
        "contact_email": contact_email,
        "contact_phone": contact_phone,
    }


def _row_to_card(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(row.get("id") or ""),
        "source_type": str(row.get("source_type") or "ai_push"),
        "source_ref_id": str(row.get("source_ref_id") or ""),
        "title": str(row.get("title") or ""),
        "company": str(row.get("company") or ""),
        "category": str(row.get("category") or "TASK"),
        "instructions": str(row.get("instructions") or ""),
        "action_url": str(row.get("action_url") or ""),
        "contact_name": str(row.get("contact_name") or ""),
        "contact_email": str(row.get("contact_email") or ""),
        "contact_phone": str(row.get("contact_phone") or ""),
        "scheduled_at": str(row.get("scheduled_at") or ""),
        "deadline_text": str(row.get("deadline_text") or ""),
        "priority": str(row.get("priority") or "normal"),
        "status": str(row.get("status") or "pending"),
        "completed_at": str(row.get("completed_at") or ""),
        "created_at": str(row.get("created_at") or ""),
        "updated_at": str(row.get("updated_at") or ""),
    }


def list_unified_cards(
    db_path: str,
    status_filter: str = "pending",
    source_filter: str = "all",
    include_checked_skip: bool = False,
    limit: int = 100,
) -> Dict[str, Any]:
    init_action_cards(db_path)
    conn = get_db_connection(db_path)
    conn.row_factory = sqlite3.Row
    try:
        stored_rows = [
            _row_to_card(dict(r))
            for r in conn.execute(
                "SELECT * FROM mobile_action_cards ORDER BY updated_at DESC, created_at DESC"
            ).fetchall()
        ]

        overrides_by_id = {c["id"]: c for c in stored_rows}
        all_cards: List[Dict[str, Any]] = []

        # 1. Explicit AI-pushed & manual cards
        for c in stored_rows:
            if c["source_type"] in ("ai_push", "manual"):
                all_cards.append(c)

        # 2. Gmail Action Items (action_required = 1)
        try:
            gmail_rows = conn.execute(
                """SELECT id, thread_id, subject, sender, received_at, body_text, category,
                          is_read, job_id, action_link, action_deadline
                   FROM gmail_messages
                   WHERE action_required = 1
                   ORDER BY received_at DESC LIMIT 80"""
            ).fetchall()
        except Exception:
            gmail_rows = []

        for g in gmail_rows:
            gd = dict(g)
            cid = f"gmail_{gd['id']}"
            override = overrides_by_id.get(cid)
            contact = parse_contact_from_text(gd.get("sender") or "", gd.get("body_text") or "")
            status = override["status"] if override else ("done" if gd.get("is_read") else "pending")
            all_cards.append({
                "id": cid,
                "source_type": "gmail_action",
                "source_ref_id": str(gd["id"]),
                "title": gd.get("subject") or "Email Action Required",
                "company": contact["contact_name"] or (gd.get("sender") or "").split("<")[0].strip() or "Recruiter",
                "category": gd.get("category") or "REQUIREMENT",
                "instructions": (gd.get("body_text") or "")[:360].strip(),
                "action_url": gd.get("action_link") or f"https://mail.google.com/mail/u/0/#all/{gd.get('thread_id') or gd['id']}",
                "contact_name": contact["contact_name"],
                "contact_email": contact["contact_email"],
                "contact_phone": contact["contact_phone"],
                "scheduled_at": override["scheduled_at"] if override else "",
                "deadline_text": (override["deadline_text"] if override and override["deadline_text"] else gd.get("action_deadline") or ""),
                "priority": "high" if gd.get("category") in ("INTERVIEW", "ASSESSMENT", "OFFER") else "normal",
                "status": status,
                "completed_at": override["completed_at"] if override else "",
                "created_at": str(gd.get("received_at") or ""),
                "updated_at": override["updated_at"] if override else str(gd.get("received_at") or ""),
            })

        # 3. Job Accelerator needs_human jobs
        try:
            job_rows = conn.execute(
                """SELECT id, title, company, platform, job_url, notes, follow_up_date, updated_at
                   FROM jobs
                   WHERE status IN ('saved', 'new') AND application_handling = 'needs_human'
                   ORDER BY updated_at DESC, id DESC LIMIT 120"""
            ).fetchall()
        except Exception:
            job_rows = []

        for j in job_rows:
            jd = dict(j)
            notes = jd.get("notes") or ""
            if not include_checked_skip and "[TAG: CHECKED_SKIP]" in notes:
                continue
            cid = f"job_{jd['id']}"
            override = overrides_by_id.get(cid)
            contact = parse_contact_from_text("", notes)
            status = override["status"] if override else "pending"
            all_cards.append({
                "id": cid,
                "source_type": "needs_human",
                "source_ref_id": str(jd["id"]),
                "title": jd.get("title") or "Manual Application Needed",
                "company": jd.get("company") or jd.get("platform") or "Employer",
                "category": "NEEDS_HUMAN",
                "instructions": notes.strip() or f"Requires human action on {jd.get('platform') or 'portal'}.",
                "action_url": jd.get("job_url") or "",
                "contact_name": contact["contact_name"],
                "contact_email": contact["contact_email"],
                "contact_phone": contact["contact_phone"],
                "scheduled_at": (override["scheduled_at"] if override and override["scheduled_at"] else jd.get("follow_up_date") or ""),
                "deadline_text": override["deadline_text"] if override else "",
                "priority": "normal",
                "status": status,
                "completed_at": override["completed_at"] if override else "",
                "created_at": str(jd.get("updated_at") or ""),
                "updated_at": override["updated_at"] if override else str(jd.get("updated_at") or ""),
            })

        counts = {
            "pending": sum(1 for c in all_cards if c["status"] == "pending"),
            "ai_push": sum(1 for c in all_cards if c["status"] == "pending" and c["source_type"] in ("ai_push", "manual")),
            "gmail_action": sum(1 for c in all_cards if c["status"] == "pending" and c["source_type"] == "gmail_action"),
            "needs_human": sum(1 for c in all_cards if c["status"] == "pending" and c["source_type"] == "needs_human"),
            "done": sum(1 for c in all_cards if c["status"] == "done"),
        }

        filtered = all_cards
        if status_filter in ("pending", "done"):
            filtered = [c for c in filtered if c["status"] == status_filter]
        if source_filter and source_filter != "all":
            if source_filter == "ai_push":
                filtered = [c for c in filtered if c["source_type"] in ("ai_push", "manual")]
            else:
                filtered = [c for c in filtered if c["source_type"] == source_filter]

        filtered.sort(
            key=lambda c: (
                0 if c["status"] == "pending" else 1,
                0 if c["scheduled_at"] else 1,
                0 if c["priority"] == "high" else 1,
                c["scheduled_at"] or "9999-99-99",
            )
        )
        return {"cards": filtered[:limit], "counts": counts}
    finally:
        conn.close()


def upsert_card(db_path: str, data: Dict[str, Any]) -> Dict[str, Any]:
    init_action_cards(db_path)
    card_id = str(data.get("id") or f"card_{uuid.uuid4().hex[:12]}")
    title = str(data.get("title") or "").strip()
    if not title:
        raise ValueError("title is required")
    source_type = str(data.get("source_type") or "ai_push").strip()
    if source_type not in ("ai_push", "manual", "gmail_action", "needs_human"):
        source_type = "ai_push"

    conn = get_db_connection(db_path)
    try:
        conn.execute(
            """INSERT INTO mobile_action_cards (
                id, source_type, source_ref_id, title, company, category,
                instructions, action_url, contact_name, contact_email, contact_phone,
                scheduled_at, deadline_text, priority, status, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(id) DO UPDATE SET
                title=excluded.title,
                company=excluded.company,
                category=excluded.category,
                instructions=excluded.instructions,
                action_url=excluded.action_url,
                contact_name=excluded.contact_name,
                contact_email=excluded.contact_email,
                contact_phone=excluded.contact_phone,
                scheduled_at=excluded.scheduled_at,
                deadline_text=excluded.deadline_text,
                priority=excluded.priority,
                status=excluded.status,
                updated_at=CURRENT_TIMESTAMP""",
            (
                card_id,
                source_type,
                str(data.get("source_ref_id") or ""),
                title,
                str(data.get("company") or "").strip(),
                str(data.get("category") or "TASK").strip().upper(),
                str(data.get("instructions") or "").strip(),
                str(data.get("action_url") or "").strip(),
                str(data.get("contact_name") or "").strip(),
                str(data.get("contact_email") or "").strip(),
                str(data.get("contact_phone") or "").strip(),
                str(data.get("scheduled_at") or "").strip(),
                str(data.get("deadline_text") or "").strip(),
                "high" if str(data.get("priority") or "").lower() == "high" else "normal",
                "done" if str(data.get("status") or "").lower() == "done" else "pending",
            ),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM mobile_action_cards WHERE id = ?", (card_id,)).fetchone()
        return _row_to_card(dict(zip([d[0] for d in conn.execute("SELECT * FROM mobile_action_cards LIMIT 0").description], row))) if row else {"id": card_id, "title": title}
    finally:
        conn.close()


def mark_card_done(
    db_path: str,
    card_id: str,
    done: bool = True,
    resolution_note: str = "",
    mark_job_applied: bool = False,
) -> Dict[str, Any]:
    init_action_cards(db_path)
    new_status = "done" if done else "pending"
    conn = get_db_connection(db_path)
    try:
        if card_id.startswith("gmail_"):
            msg_id = card_id[len("gmail_"):]
            conn.execute("UPDATE gmail_messages SET is_read = ? WHERE id = ?", (1 if done else 0, msg_id))
            conn.execute(
                """INSERT INTO mobile_action_cards (id, source_type, source_ref_id, title, status, completed_at, updated_at)
                   VALUES (?, 'gmail_action', ?, ?, ?, CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP)
                   ON CONFLICT(id) DO UPDATE SET
                       status=excluded.status,
                       completed_at=CASE WHEN excluded.status = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END,
                       updated_at=CURRENT_TIMESTAMP""",
                (card_id, msg_id, f"Gmail {msg_id}", new_status, new_status),
            )
            conn.commit()
            return {"success": True, "id": card_id, "status": new_status}

        if card_id.startswith("job_"):
            job_id_str = card_id[len("job_"):]
            conn.execute(
                """INSERT INTO mobile_action_cards (id, source_type, source_ref_id, title, status, completed_at, updated_at)
                   VALUES (?, 'needs_human', ?, ?, ?, CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END, CURRENT_TIMESTAMP)
                   ON CONFLICT(id) DO UPDATE SET
                       status=excluded.status,
                       completed_at=CASE WHEN excluded.status = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END,
                       updated_at=CURRENT_TIMESTAMP""",
                (card_id, job_id_str, f"Job {job_id_str}", new_status, new_status),
            )
            conn.commit()
            if mark_job_applied and done and job_id_str.isdigit():
                note_text = resolution_note or "Marked as done & applied via JA Action Cards mobile app."
                update_job_status(db_path, int(job_id_str), status="applied", application_handling="applied_human", notes=note_text)
            return {"success": True, "id": card_id, "status": new_status}

        cur = conn.execute(
            """UPDATE mobile_action_cards
               SET status = ?,
                   completed_at = CASE WHEN ? = 'done' THEN CURRENT_TIMESTAMP ELSE NULL END,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (new_status, new_status, card_id),
        )
        conn.commit()
        if cur.rowcount == 0:
            return {"success": False, "id": card_id, "error": "Card not found"}
        return {"success": True, "id": card_id, "status": new_status}
    finally:
        conn.close()


def schedule_card(db_path: str, card_id: str, scheduled_at: str, deadline_text: str = "") -> Dict[str, Any]:
    init_action_cards(db_path)
    conn = get_db_connection(db_path)
    try:
        if card_id.startswith("gmail_") or card_id.startswith("job_"):
            source_type = "gmail_action" if card_id.startswith("gmail_") else "needs_human"
            ref_id = card_id.split("_", 1)[1]
            conn.execute(
                """INSERT INTO mobile_action_cards (id, source_type, source_ref_id, title, scheduled_at, deadline_text, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                   ON CONFLICT(id) DO UPDATE SET
                       scheduled_at=excluded.scheduled_at,
                       deadline_text=CASE WHEN excluded.deadline_text <> '' THEN excluded.deadline_text ELSE mobile_action_cards.deadline_text END,
                       updated_at=CURRENT_TIMESTAMP""",
                (card_id, source_type, ref_id, card_id, scheduled_at, deadline_text),
            )
            conn.commit()
            return {"success": True, "id": card_id, "scheduled_at": scheduled_at}

        cur = conn.execute(
            """UPDATE mobile_action_cards
               SET scheduled_at = ?,
                   deadline_text = CASE WHEN ? <> '' THEN ? ELSE deadline_text END,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (scheduled_at, deadline_text, deadline_text, card_id),
        )
        conn.commit()
        return {"success": cur.rowcount > 0, "id": card_id, "scheduled_at": scheduled_at}
    finally:
        conn.close()


def delete_card(db_path: str, card_id: str) -> bool:
    init_action_cards(db_path)
    conn = get_db_connection(db_path)
    try:
        cur = conn.execute("DELETE FROM mobile_action_cards WHERE id = ?", (card_id,))
        conn.commit()
        return cur.rowcount > 0
    finally:
        conn.close()
