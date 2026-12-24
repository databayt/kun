"""python3 scripts/hermes/plugins/studio-door/test_door.py"""
import importlib.util
import pathlib
import types
import unittest

spec = importlib.util.spec_from_file_location("door", pathlib.Path(__file__).with_name("__init__.py"))
door = importlib.util.module_from_spec(spec)
spec.loader.exec_module(door)


def event(text, platform="slack", kind="dm", thread=None):
    src = types.SimpleNamespace(platform=types.SimpleNamespace(value=platform), chat_id="D1", chat_type=kind, user_id="U1", thread_id=thread)
    return types.SimpleNamespace(text=text, source=src, message_id="1.2", media_urls=[])


class Door(unittest.TestCase):
    def go(self, ev, said="Started — working"):
        self.calls = []

        def run(cmd, **kw):
            self.calls.append((cmd, kw))
            return types.SimpleNamespace(stdout=said)
        return door.hand_over(ev, run=run)

    def test_hands_over_word_for_word(self):
        for t in ["سجية: جملة قصيرة", "سجيّة، قصة عن الخوف", "Sajia, a tip about fear", "ask sajiyah for a story"]:
            self.assertEqual(self.go(event(t))["action"], "skip")
            self.assertEqual(self.calls[0][1]["input"], t)
            self.assertEqual(self.calls[0][0][2], "sajiyah")
            self.assertEqual(self.calls[0][1]["env"]["HERMES_SESSION_USER_ID"], "U1")

    def test_leaves_the_rest_alone(self):
        for ev in [event("hello"), event("سجيتها طيبة"), event("/jobs sajia"), event("Sajia", kind="channel"), event("Sajia", platform="telegram")]:
            self.assertIsNone(self.go(ev))
            self.assertEqual(self.calls, [])

    def test_a_refusal_is_a_normal_chat_and_busy_is_said(self):
        self.assertIsNone(self.go(event("Sajia"), said="Only Abdout can start Claude Code from here."))
        self.assertEqual(self.go(event("Sajia"), said="Claude Code is busy with another task")["action"], "rewrite")


unittest.main()
