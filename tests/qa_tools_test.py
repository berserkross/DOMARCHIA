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
            "edition": "standard", "peer_sha256": "other",
            "sha256": "artifact", "suite_sha256": "test", "started_at": "a", "finished_at": "b",
            "world": "content-sandbox", "installation": {"status": "installed-behavior-probe"},
            "permission": {"status": "granted", "via": "chrome://extensions", "snapshot": "private"},
            "tabs": ["private"], "profile": "private", "extension_id": "private",
            "observations": dict.fromkeys(qa.OBSERVATIONS),
        }
        self.data["observations"]["probe"] = {
            "frame_sees_top": True, "source_reply": True, "top_sees_frame": True, "port_reply": True,
        }
        self.data["observations"]["migration"] = {
            "receiver": "noagent", "sha256": "a" * 64, "separate_storage": True,
            "rates": [1.25, 1, 1, 1, 1], "script_cancelled": True,
        }
        self.data["observations"]["dual"] = {"hosts": 1, "warning": True, "commands_hidden": True}
        self.data["observations"]["preview"] = dict.fromkeys(qa.PREVIEW, True)
        self.data["observations"]["edits"] = dict.fromkeys(qa.EDIT_CASES, True)
        self.data["observations"]["list"] = {"layout": {
            "width": 1344, "height": 696, "targetsOverflow": 0, "pathsOverflow": 0, "freeBelow": 28,
        }}
        self.data["observations"]["console"] = {
            "cases": dict.fromkeys(qa.CONSOLE_CASES, True), "wide": [1200, 750], "narrow": [780, 560],
        }

    def project(self, expected="standard", **changes):
        return qa.project({**self.data, **changes}, "chrome", "violentmonkey", ["example"],
                          "artifact", "test", expected, "other")

    def test_private_details_are_removed(self):
        self.assertNotIn("private", str(self.project()))
        for text in ("https://private.invalid", "C:\\Users\\example", "QA_PRIVATE_TITLE", "moz-extension://id"):
            self.data["observations"]["list"]["labels"] = [text]
            with self.subTest(text=text), self.assertRaises(ValueError):
                self.project()

    def test_identity_and_coverage(self):
        for setting in [
            {"sha256": "old"}, {"suite_sha256": "old"}, {"status": "failed"}, {"manager": "scriptcat"},
            {"edition": "noagent"}, {"peer_sha256": "old"},
            {"observations": {**self.data["observations"], "preview": {"cancel": True}}},
            {"observations": {**self.data["observations"], "edits": {"edit-scope": True}}},
            {"observations": {**self.data["observations"], "edits": dict.fromkeys(qa.EDIT_CASES, False)}},
            {"passed": []}, {"passed": ["example", "example"]}, {"world": "unknown"},
            {"observations": {"probe": {}}},
            *({"environment": {**self.data["environment"], key: value}} for key, value in (
                ("manager_version", "0"), ("fresh_profile", False), ("chrome", None)
            )),
        ]:
            with self.subTest(setting=setting), self.assertRaises(ValueError):
                self.project(**setting)

    def test_console_requires_all_cases_and_both_window_sizes(self):
        record = self.data["observations"]["console"]
        for changed in [
            {"narrow": [921, 560]}, {"wide": [920, 720]}, {"narrow": [780, 0]},
            {"wide": ["1200", 700]}, {"wide": [1200]}, {"unknown": "extra"},
            {"cases": {"ui-step": True}}, {"cases": {**record["cases"], "ui-step": False}},
            {"cases": {**record["cases"], "ui-step": 1}},
        ]:
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                self.project(observations={**self.data["observations"], "console": {**record, **changed}})

    def test_media_layout_rejects_nested_scroll_and_clipped_desktop_targets(self):
        layout = self.data["observations"]["list"]["layout"]
        for invalid in (
            None, {}, {"width": 1344}, {**layout, "width": 0}, {**layout, "height": True},
            {**layout, "targetsOverflow": 23}, {**layout, "pathsOverflow": 1}, {**layout, "freeBelow": -8},
        ):
            with self.subTest(layout=invalid), self.assertRaises(ValueError):
                self.data["observations"]["list"]["layout"] = invalid
                self.project()
        qa.check_media_layout({**layout, "height": 530, "freeBelow": -50})

    def test_no_agent_requires_delivery_and_silence(self):
        observed = self.data["observations"]
        self.data.update(edition="noagent", world="no-agent")
        observed["migration"]["receiver"] = "standard"
        observed["packets"] = [[], [], []]
        for key, count in (("blacklist", 1), ("requests", 3)):
            observed[key] = {"received": [["media:list", "media:rate"]] * count,
                             "before": [1, 1], "after": [1, 1], "replies": []}
        row = self.project("noagent")
        self.assertNotIn("probe", row["observations"])
        for key, value in (
            ("requests", {**observed["requests"], "received": []}),
            ("requests", {**observed["requests"], "replies": ["port"]}),
            ("blacklist", {**observed["blacklist"], "after": [1.25, 1.25]}),
            ("packets", [[], [], ["media:list"]]), ("dual", {"hosts": 2}),
            ("migration", {"receiver": "noagent"}),
        ):
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                self.project("noagent", observations={**observed, key: value})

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

    def test_edition_selection_is_separate_from_browser_selection(self):
        for args in (["--no-agent"], ["--chrome", "--no-agent"]):
            with patch.object(sys, "argv", ["qa", *args]):
                config = runpy.run_path(str(SCRIPTS / "qa-step4.py"))
            self.assertEqual(config["DIST"], self.tools["PEER"])
            self.assertEqual(config["PEER"], self.tools["DIST"])
            self.assertIn("noagent", config["OUT"].parts)
            self.assertIn("zero-packets", config["BEHAVIORS"])
            self.assertNotIn("world-probe", config["BEHAVIORS"])
            self.assertEqual(len(set(config["BEHAVIORS"])), len(config["BEHAVIORS"]))

    def test_install_only_accepts_complete_affirmative_labels(self):
        label = self.tools["install_label"]
        button = Mock()
        button.get_attribute.return_value = None
        for text in ("Install", "Reinstall", "Update Script", "  Install\nScript  ",
                     "INSTALL THIS SCRIPT", "安装", "重装", "更新脚本", "重新安装用户脚本"):
            with self.subTest(text=text):
                button.text = text
                self.assertTrue(label(button))
        for text in ("Close and do not check for updates", "Not now", "Uninstall",
                     "Update all scripts", "Check for updates", "Cancel installation",
                     "Do not install", "Allow", "Add", "Enable", "取消安装", "关闭且不再检查更新", ""):
            with self.subTest(text=text):
                button.text = text
                self.assertFalse(label(button))
        button.get_attribute.side_effect = {"value": "Update", "title": "Other"}.get
        self.assertEqual(label(button), "Update")
        button.text = "Close"
        self.assertFalse(label(button))

    def test_scriptcat_update_skips_close_even_when_its_tooltip_mentions_updates(self):
        click = self.tools["click_install_controls"]
        driver = Mock()
        driver.window_handles = ["scriptcat"]
        driver.current_url = "moz-extension://fresh/src/install.html"
        close, hidden, disabled, update = Mock(), Mock(), Mock(), Mock()
        close.text = "Close"
        close.get_attribute.side_effect = {"title": "Do not check for updates"}.get
        for control in (hidden, disabled, update):
            control.text = "Update Script"
            control.get_attribute.return_value = None
        hidden.is_displayed.return_value = False
        disabled.is_enabled.return_value = False
        driver.find_elements.side_effect = lambda by, _: (
            [close, hidden, disabled, update] if by == "css selector" else []
        )
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(click(driver), driver.current_url)
        for control in (close, hidden, disabled):
            control.click.assert_not_called()
        update.click.assert_called_once_with()
        driver.execute_script.assert_not_called()

    def test_scriptcat_closed_confirmation_reopens_its_storage_context(self):
        poll = self.tools["poll_installation"]
        driver = Mock()
        driver.window_handles = ["survivor"]
        driver.current_url = "moz-extension://fresh/src/options.html"
        confirm = Mock(return_value="moz-extension://fresh/src/install.html?url=local")
        storage = Mock(side_effect=[
            {"available": False},
            {"available": True, "data": {"scriptCode:1": "// ==UserScript== DOMARCHIA"}},
        ])
        result = {"manager": "scriptcat"}
        with patch.dict(poll.__globals__, {
            "click_install_controls": confirm, "extension_storage": storage, "POLL_INTERVAL": 0,
        }), contextlib.redirect_stdout(io.StringIO()):
            self.assertTrue(poll(driver, result))
        confirm.assert_called_once()
        driver.switch_to.window.assert_called_with("survivor")
        driver.get.assert_called_once_with("moz-extension://fresh/src/options.html")
        self.assertEqual(result["installation"]["status"], "stored")


if __name__ == "__main__":
    unittest.main()
