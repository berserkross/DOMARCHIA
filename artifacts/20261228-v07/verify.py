"""Check the v0.7.0 checkout against its public receipts without launching browsers."""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import qa_evidence as qa

SOURCE = "aebc2f7bc0e94a6f10a8e8ff88962aa436a889d4"
# SHA-256 of the sorted BEHAVIORS names, separated by LF, for each edition.
CASES = {
    "standard": "c1e6ad0a8dc6a1e8a5dacbf590a8f8d23c85f92b20761b2ce53f22ec064a33d7",
    "noagent": "46e84e81e7856ccb6dabd005fed55a460a56e463ffad641a8c0edd5734c51788",
}


SCREENSHOTS = {
    "console.png": "48af151d48f55703a4f41e17c7a6f65d10ef1319221c3dfc1083a8bca842c066",
    "manage.png": "2ba5e5fe9b04754197af9397fa18a93fa0a5486ed6bf356e08273140220baac0",
    "media-before.png": "757aeb2917a4b303dc67e72a384356483126b47fccd62d7e8bc4e764129d1349",
    "review.png": "f54c28d803ba096c0a1dbb0c4e3014749104fb6c9536309ad555e2093a33a529",
    "narrow.png": "95e24caafbd87d33ae1301ad73621938ba1cd1cb5d066ce96f0a003a64cc0cbe",
    "noagent.png": "0064ef483eb73b7b34b4173bd3b2745c4a0da8ca61ef00a76a9f70453307fe8f",
    "media.png": "f5a26742cc8b28ee66c3d3c5eabb2037a86ff224b37a9e8f0b67456b7951f3fd",
}


def read(path):
    return json.loads(path.read_bytes())


def key(row):
    env = row["environment"]
    browser, = [b for b in qa.MANAGERS if env.get(b)]
    return browser, row["manager"]


def verify():
    if not __debug__:
        raise SystemExit("Run without -O to enable checks")
    expected = {(browser, m) for browser, managers in qa.MANAGERS.items() for m in managers}
    for filename, digest in SCREENSHOTS.items():
        assert hashlib.sha256((HERE / filename).read_bytes()).hexdigest() == digest, filename
    suite = qa.suite_digest()
    probe = hashlib.sha256((HERE / "upgrade.py").read_text(encoding="utf-8").encode()).hexdigest()
    versions, environments, totals = {}, {}, {}
    for edition in CASES:
        local = edition == "noagent"
        result = "noagent-results.json" if local else "results.json"
        data = read(HERE / result)
        old = read(HERE.parent / "20261228-v06" / result)
        filename = "dist/domarchia-noagent.user.js" if local else "dist/domarchia.user.js"
        raw = (ROOT / filename).read_bytes()
        assert data["version"] == "0.7.0" and old["version"] == "0.6.0"
        assert data["edition"] == old["edition"] == edition
        assert data["distribution"] == old["distribution"] == filename
        assert data["source_commit"] == SOURCE and data["suite_sha256"] == suite
        assert len(raw) == data["bytes"] and hashlib.sha256(raw).hexdigest() == data["sha256"], filename
        versions[edition] = old["sha256"], data["sha256"], data["peer_sha256"]
        rows = data["results"]
        assert len(rows) == len(expected) and {key(r) for r in rows} == expected
        for row in rows:
            browser, manager = key(row)
            env = row["environment"]
            assert env["fresh_profile"] is True and env[browser]
            assert row["world"] in (("no-agent",) if local else ("content-sandbox", "page"))
            assert row["started_at"] < row["finished_at"] and type(row["install_retry"]) is bool
            if browser == "firefox":
                assert env["firefox"] == qa.LOCK["firefox"]["version"]
                assert env["build_id"] == qa.LOCK["firefox"]["build_id"]
                assert env["geckodriver"] == qa.LOCK["geckodriver"]["version"]
            else:
                assert env["chrome"].split(".")[0] == env["chromedriver"].split(".")[0]
                assert row["permissions"] == "granted" and row["permission_via"] == "chrome-extensions"
            managers = qa.LOCK["managers" if browser == "firefox" else "chrome_managers"]
            assert env["manager_version"] == managers[manager]["version"]
            environments[(edition, browser, manager)] = env
            assert row["sha256"] == data["sha256"] and row["status"] == "passed" and not row["failed_stage"]
            assert hashlib.sha256("\n".join(sorted(row["passed"])).encode()).hexdigest() == CASES[edition]
            obs = row["observations"]
            qa.check_console_receipt(obs["console"])
            qa.check_media_layout(obs["list"]["layout"])
            assert set(obs["console"]["cases"]) <= set(row["passed"])
            assert set(obs["edits"]) == set(qa.EDIT_CASES)
            assert all(obs["edits"][name] is True for name in qa.EDIT_CASES)
            assert set(obs["preview"]) == set(qa.PREVIEW)
            assert all(obs["preview"][name] is True for name in qa.PREVIEW)
            assert obs["all"]["rates"] == ([2, 2, 2, 1, 1] if local else [2] * 5)
            assert obs["top_only"]["rates"] == [2, 1, 1, 1, 1] and obs["restored"] == obs["all"]["rates"]
            if local:
                assert obs["packets"] == [[], [], []]
                for field, count in (("requests", 3), ("blacklist", 1)):
                    trial = obs[field]
                    assert trial["received"] == [["media:list", "media:rate"]] * count
                    assert trial["replies"] == [] and trial["before"] == trial["after"]
            else:
                assert set(obs["probe"]) == {"frame_sees_top", "source_reply", "top_sees_frame", "port_reply"}
                assert all(v is True for v in obs["probe"].values())
                assert obs["blacklist"]["after_page_request"] == [["media:rate"], 1.25]
            assert obs["migration"]["receiver"] == ("standard" if local else "noagent")
            assert obs["migration"]["separate_storage"] is True and obs["migration"]["script_cancelled"] is True
            assert obs["migration"]["rates"] == [1.25, 1, 1, 1, 1]
            assert obs["dual"] == dict(hosts=1, warning=True, commands_hidden=True)
            steady = obs["playing"]["steady"]
            assert steady["rate"] == 2 and not steady["paused"]
            assert steady["elapsed"] >= 7.9 and 1.9 <= steady["advanced"] / steady["elapsed"] <= 2.1
        totals[edition] = sum(len(row["passed"]) for row in rows)
    assert versions["standard"][1:] == versions["noagent"][1:][::-1]

    updates = read(HERE / "upgrades.json")
    assert updates["source_commit"] == SOURCE and updates["method"] == "manual-local-update"
    assert (updates["old_version"], updates["new_version"]) == ("0.6.0", "0.7.0")
    remaining = environments.copy()
    for row in updates["results"]:
        edition = row["edition"]
        assert row["environment"] == remaining.pop((edition, *key(row)))
        assert row["started_at"] < row["finished_at"]
        assert len(row["attempts"]) == 2 and all(type(n) is int and n in (1, 2) for n in row["attempts"])
        assert row["probe_sha256"] == probe and row["suite_sha256"] == suite
        assert (row["from_sha256"], row["to_sha256"]) == versions[edition][:2]
        assert row["before"] == row["after"] == [1.25, 1, 1, 1, 1]
        assert all(row[k] is True for k in ("one_panel", "same_config", "preview_no_change", "script_not_run"))
        assert row["old_tab"] in ("old-interface", "new-interface", "settings-absent", "closed", "no-panel")
        assert row["recovery"]["manual"] == row["recovery"]["restore"] == dict(
            panel_during_block=False, observed_seconds=2, old_panel_live=True,
            recovered_on_reload=True, narrow_rule_preserved=True,
        )
    assert not remaining
    print("v0.7.0 receipts OK", totals, "manual updates", len(updates["results"]),
          "open-panel recoveries", 2 * len(updates["results"]))


if __name__ == "__main__":
    verify()
