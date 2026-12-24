"""A Studio request goes to the bridge word for word, whatever model answers the chat that day.

The free chat models change often, and a weak one answers the request itself instead of handing it over (seen 2026-12-24). So the
hand-over is code: a direct message that names the repository, or a reply in a thread the bridge already runs there, is given to
claude.sh. That script still decides who may start work. Whatever it refuses, and anything that fails here, goes on as a normal chat.
"""
import json
import os
import re
import subprocess

BRIDGE = os.path.expanduser("~/kun/scripts/hermes/claude.sh")
THREADS = os.path.expanduser(os.environ.get("KUN_BRIDGE_THREADS", "~/.hermes/state/claude-bridge/threads.json"))
REPO = "sajiyah"
MARKS = re.compile("[\u064b-\u0652\u0640]")
NAMED = re.compile(r"(?<!\w)(?:و|ل|يا )?(?:سجيه|سجية|sajia|sajiyah)(?!\w)", re.I)


def names_it(text):
    return bool(NAMED.search(MARKS.sub("", text or "")))


def in_its_thread(chat, thread):
    try:
        with open(THREADS, encoding="utf-8") as f:
            row = json.load(f).get(f"{chat}:{thread}")
        return isinstance(row, dict) and row.get("repo") == REPO
    except (OSError, ValueError, AttributeError):
        return False


def hand_over(event, run=subprocess.run, **_):
    src = event.source
    platform = getattr(src.platform, "value", src.platform)
    text = (event.text or "").strip()
    if platform not in ("slack", "whatsapp") or src.chat_type != "dm" or not text or text.startswith("/"):
        return None
    message = event.message_id or getattr(src, "message_id", None) or ""
    thread = src.thread_id or message
    if not names_it(text) and not (thread and in_its_thread(src.chat_id, thread)):
        return None
    files = [x for path in (event.media_urls or []) for x in ("--file", path)]
    env = {**os.environ, "HERMES_SESSION_PLATFORM": platform, "HERMES_SESSION_CHAT_ID": str(src.chat_id or ""), "HERMES_SESSION_THREAD_ID": str(thread),
           "HERMES_SESSION_MESSAGE_ID": str(message), "HERMES_SESSION_USER_ID": str(src.user_id or "")}
    try:
        said = run(["bash", BRIDGE, REPO, *files], input=text, env=env, capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None
    if said.startswith("Started"):
        return {"action": "skip", "reason": "studio request handed to Claude Code"}
    if "busy" in said or "tasks from" in said:
        return {"action": "rewrite", "text": f"Answer with exactly this line and nothing else: {said.splitlines()[-1]}"}
    return None


def register(ctx):
    ctx.register_hook("pre_gateway_dispatch", hand_over)
