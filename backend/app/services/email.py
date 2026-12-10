"""Transactional email. Uses SMTP when configured; otherwise writes .eml files to storage/outbox (dev)."""
from __future__ import annotations

import logging
import smtplib
import ssl
import uuid
from email.message import EmailMessage

from app.core.config import get_settings

log = logging.getLogger("app.email")


def send_email(to: str, subject: str, text: str) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"] = s.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    if s.smtp_host:
        try:
            with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=15) as smtp:
                smtp.starttls(context=ssl.create_default_context())
                if s.smtp_user:
                    smtp.login(s.smtp_user, s.smtp_password or "")
                smtp.send_message(msg)
        except (OSError, smtplib.SMTPException):
            log.exception("Failed to send email to %s", to)
            raise
        return
    outbox = s.storage_dir / "outbox"
    outbox.mkdir(parents=True, exist_ok=True)
    (outbox / f"{uuid.uuid4().hex}.eml").write_bytes(bytes(msg))
    log.info("[dev email] to=%s subject=%s (written to %s)", to, subject, outbox)


def link(path: str) -> str:
    return get_settings().public_web_url.rstrip("/") + path
