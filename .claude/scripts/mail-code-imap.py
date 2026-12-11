"""mail-code-imap.py — read-only: print ONE newest `code: N` or `link: URL` from a mailbox over IMAP/TLS.

Called by mail-code.sh --imap. Stdlib only; run with `python3 -I`.
Env in: IMAP_USER, IMAP_PASS (never argv, never printed), IMAP_HOST (optional), MC_FROM, MC_TO, MC_MINUTES.
Exit: 0 done (printed or nothing matched), 3 login/connect failure (message has no secrets).
"""
import email
import html
import imaplib
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from email.header import decode_header, make_header
from email.utils import parsedate_to_datetime

FOLDERS = ("INBOX", "Junk", "Junk Email", "Spam")
LINK = re.compile(r"https?://[^\s<>\"')]+", re.I)
LINK_HINT = re.compile(r"verif|confirm|activat|validat|token|signup|register|magic|auth", re.I)
CODE_CTX = re.compile(r"(?:code|otp|pin|verification|one[- ]time|رمز)[^\d]{0,40}(\d{4,8})\b|\b(\d{4,8})\b[^\d]{0,40}(?:is your|code)", re.I)
# TikTok for Business sends 6 capital letters/digits ("...on the verification page. ABC1DE").
ALNUM_CODE = re.compile(r"(?i:verification page|verification code is|your code is)[.:]?\s+([A-Z0-9]{6})\b")
ADDR_HEADERS = ("To", "Delivered-To", "X-Original-To", "Envelope-To", "X-Delivered-To", "Cc")


def host():
    h = os.environ.get("IMAP_HOST", "").strip()
    if h:
        return h
    try:
        p = os.path.join(os.environ.get("HOME", ""), ".claude/state/entity.json")
        with open(p, encoding="utf-8") as f:
            h = (json.load(f).get("org", {}).get("mail", {}) or {}).get("imapHost", "")
    except Exception:
        h = ""
    return h or "mail.privateemail.com"


def dec(v):
    try:
        return str(make_header(decode_header(v or "")))
    except Exception:
        return v or ""


def text_of(msg):
    parts = []
    for p in msg.walk():
        if p.get_content_maintype() != "text":
            continue
        try:
            raw = p.get_payload(decode=True) or b""
            t = raw.decode(p.get_content_charset() or "utf-8", "replace")
        except Exception:
            continue
        if p.get_content_subtype() == "html":
            t = re.sub(r"<(script|style).*?</\1>", " ", t, flags=re.S | re.I)
            hrefs = " ".join(re.findall(r'href=["\']([^"\']+)', t, re.I))
            t = re.sub(r"<[^>]+>", " ", t) + " " + hrefs
        parts.append(t)
    return "\n".join(parts)


def main():
    user, pw = os.environ.get("IMAP_USER", ""), os.environ.get("IMAP_PASS", "")
    want_from = os.environ.get("MC_FROM", "").lower()
    want_to = os.environ.get("MC_TO", "").lower()
    minutes = int(os.environ.get("MC_MINUTES", "15") or 15)
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=minutes)
    try:
        M = imaplib.IMAP4_SSL(host(), 993, timeout=30)
        M.login(user, pw)
    except Exception as e:
        sys.stderr.write("imap: connect/login failed (%s)\n" % type(e).__name__)
        return 3
    hits = []
    since = (cutoff - timedelta(days=1)).strftime("%d-%b-%Y")
    for folder in FOLDERS:
        try:
            if M.select('"%s"' % folder, readonly=True)[0] != "OK":
                continue
            typ, data = M.search(None, "SINCE", since)
            ids = data[0].split()[-60:] if typ == "OK" and data and data[0] else []
        except Exception:
            continue
        for i in reversed(ids):
            try:
                typ, d = M.fetch(i, "(BODY.PEEK[])")
                if typ != "OK" or not d or not isinstance(d[0], tuple):
                    continue
                msg = email.message_from_bytes(d[0][1])
                when = parsedate_to_datetime(msg.get("Date")) if msg.get("Date") else None
                if when is not None:
                    if when.tzinfo is None:
                        when = when.replace(tzinfo=timezone.utc)
                    if when < cutoff:
                        continue
                sender, subject = dec(msg.get("From")), dec(msg.get("Subject"))
                if want_from and want_from not in (sender + " " + subject).lower():
                    continue
                if want_to:
                    addrs = " ".join(dec(h) for k in ADDR_HEADERS for h in msg.get_all(k, [])).lower()
                    if want_to not in addrs:
                        continue
                text = subject + "\n" + text_of(msg)
                m = CODE_CTX.search(text) or ALNUM_CODE.search(text)
                key = when or datetime.min.replace(tzinfo=timezone.utc)
                if m:
                    hits.append((key, "code", next(g for g in m.groups() if g)))
                    continue
                links = [html.unescape(u).rstrip(".,;") for u in LINK.findall(text) if LINK_HINT.search(u)]
                if links:
                    hits.append((key, "link", links[0]))
            except Exception:
                continue
    try:
        M.logout()
    except Exception:
        pass
    if hits:
        hits.sort(key=lambda h: h[0])
        print("%s: %s" % (hits[-1][1], hits[-1][2]))
    return 0


sys.exit(main())
