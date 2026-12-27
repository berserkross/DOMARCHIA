"""Offline checks for the QA tools. No browser, network or saved profiles."""

import contextlib
import io
import runpy
import sys
import unittest
from pathlib import Path, PurePath
from unittest.mock import Mock, call, patch

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import qa_evidence as qa


class AcceptanceTools(unittest.TestCase):
    def setUp(self):
        self.data = {
            "manager": "violentmonkey", "environment": {
                "chrome": "1", "chromedriver": "1", "headless": True, "fresh_profile": True,
                "manager_version": qa.LOCK["chrome_managers"]["violentmonkey"]["version"],
            },
            "status": "passed", "failed_stage": None, "passed": ["example"],
            "sha256": "artifact", "suite_sha256": "test", "started_at": "a", "finished_at": "b",
            "world": "content-sandbox", "installation": {"status": "installed-behavior-probe"},
            "permission": {"status": "granted", "via": "chrome://extensions", "snapshot": "private"},
            "tabs": ["private"], "profile": "private", "extension_id": "private",
            "observations": dict.fromkeys(qa.OBSERVATIONS),
        }
        self.data["observations"]["probe"] = {
            "frame_sees_top": True, "source_reply": True, "top_sees_frame": True, "port_reply": True,
        }

    def project(self, **changes):
        return qa.project({**self.data, **changes}, "chrome", "violentmonkey", ["example"], "artifact", "test")

    def test_private_details_are_removed(self):
        self.assertNotIn("private", str(self.project()))
        for text in ("https://private.invalid", "C:\\Users\\example", "QA_PRIVATE_TITLE", "moz-extension://id"):
            self.data["observations"]["list"] = [text]
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.project()

    def test_identity_and_coverage(self):
        for setting in [
            {"sha256": "old"}, {"suite_sha256": "old"}, {"status": "failed"}, {"manager": "scriptcat"},
            {"passed": []}, {"passed": ["example", "example"]}, {"world": "unknown"},
            {"observations": {"probe": {}}},
            *({"environment": {**self.data["environment"], key: value}} for key, value in (
                ("manager_version", "0"), ("fresh_profile", False), ("chrome", None)
            )),
        ]:
            with self.subTest(setting=setting), self.assertRaises(ValueError):
                self.project(**setting)

    def test_failed_archive_verification_is_fatal_and_offline(self):
        main = runpy.run_path(str(SCRIPTS / "fetch-qa-assets.py"))["main"]
        with patch.dict(main.__globals__, {"ensure": lambda *_: False, "TARGET": PurePath("offline")}), \
                contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(SystemExit, "firefox.zip, gecko.zip"):
                main(["--verify", "firefox", "geckodriver"])
            with self.assertRaisesRegex(SystemExit, "typo"):
                main(["--verify", "typo"])


class DriverTools(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tools = runpy.run_path(str(SCRIPTS / "qa-step4.py"))

    def test_probe_restores_the_session_timeout_even_on_error(self):
        for fails in [False, True]:
            driver = Mock()
            driver.timeouts.script = 30
            if fails:
                driver.execute_async_script.side_effect = RuntimeError("probe interrupted")
                with self.assertRaises(RuntimeError):
                    self.tools["extension_probe"](driver, "test")
            else:
                self.tools["extension_probe"](driver, "test")
            self.assertEqual(driver.set_script_timeout.call_args_list, [call(3), call(30)])

    def test_retry_only_the_unintercepted_local_script_once(self):
        raw = self.tools["SERVER_URL"] + "/domarchia.user.js"
        for urls, expected in [([raw], True), ([raw, "moz-extension://id/ask.html"], False),
                               (["https://example.org/domarchia.user.js"], False)]:
            driver = Mock()
            driver.window_handles = list(range(len(urls)))
            driver.switch_to.window.side_effect = lambda index: setattr(driver, "current_url", urls[index])
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(self.tools["retry_local_install"](driver), expected)
            self.assertEqual(driver.find_element.return_value.click.call_count, int(expected))


if __name__ == "__main__":
    unittest.main()
