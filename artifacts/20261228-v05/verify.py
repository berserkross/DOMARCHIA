"""Check the v0.5.0 checkout against its public receipts without launching browsers."""
import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import qa_evidence as qa

SOURCE = "1aa5c2e84bfa0e51db65ac53180eaa6893008d90"
# SHA-256 of the sorted BEHAVIORS names, separated by LF, for each edition.
CASES = {
    "standard": "c7379209b1e03dc9c8f97abbb0504e396c31542431a7707e9535bb5b0d84f491",
    "noagent": "2b809607973eee07bd50b128fb15c740500b3bbdbd0a6d6cca222849bf9f4b6c",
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
    suite = qa.suite_digest()
    probe = hashlib.sha256((HERE / "upgrade.py").read_text(encoding="utf-8").encode()).hexdigest()
    versions, environments, totals = {}, {}, {}
    for edition in CASES:
        local = edition == "noagent"
        result = "noagent-results.json" if local else "results.json"
        data = read(HERE / result)
        old = read(HERE.parent / "20261228-v04" / result)
        filename = "dist/domarchia-noagent.user.js" if local else "dist/domarchia.user.js"
        raw = (ROOT / filename).read_bytes()
        assert data["version"] == "0.5.0" and old["version"] == "0.4.0"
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
            assert env["fresh_profile"] is True
            managers = qa.LOCK["managers" if browser == "firefox" else "chrome_managers"]
            assert env["manager_version"] == managers[manager]["version"]
            environments[(edition, browser, manager)] = env
            assert row["sha256"] == data["sha256"] and row["status"] == "passed" and not row["failed_stage"]
            assert hashlib.sha256("\n".join(sorted(row["passed"])).encode()).hexdigest() == CASES[edition]
            obs = row["observations"]
            assert all(obs["preview"][name] is True for name in qa.PREVIEW)
            assert obs["all"]["rates"] == ([2, 2, 2, 1, 1] if local else [2] * 5)
            assert obs["top_only"]["rates"] == [2, 1, 1, 1, 1] and obs["restored"] == obs["all"]["rates"]
            if local:
                assert obs["packets"] == [[], [], []]
                for field, count in (("requests", 3), ("blacklist", 1)):
                    trial = obs[field]
                    assert trial["received"] == [["media:list", "media:rate"]] * count
                    assert trial["replies"] == [] and trial["before"] == trial["after"]
            steady = obs["playing"]["steady"]
            assert steady["elapsed"] >= 7.9 and 1.9 <= steady["advanced"] / steady["elapsed"] <= 2.1
        totals[edition] = sum(len(row["passed"]) for row in rows)
    assert versions["standard"][1:] == versions["noagent"][1:][::-1]

    updates = read(HERE / "upgrades.json")
    assert updates["source_commit"] == SOURCE and updates["method"] == "manual-local-update"
    assert (updates["old_version"], updates["new_version"]) == ("0.4.0", "0.5.0")
    remaining = environments.copy()
    for row in updates["results"]:
        edition = row["edition"]
        assert row["environment"] == remaining.pop((edition, *key(row)))
        assert row["probe_sha256"] == probe and row["suite_sha256"] == suite
        assert (row["from_sha256"], row["to_sha256"]) == versions[edition][:2]
        assert row["before"] == row["after"] == [1.25, 1, 1, 1, 1]
        assert all(row[k] is True for k in ("one_panel", "same_config", "preview_no_change", "script_not_run"))
    assert not remaining
    recovery = read(HERE / "recovery.json")
    assert recovery["source_commit"] == SOURCE and recovery["method"] == "open-panel-undo"
    probe = hashlib.sha256((HERE / "recovery.py").read_text(encoding="utf-8").encode()).hexdigest()
    remaining = environments.copy()
    for row in recovery["results"]:
        edition = row["edition"]
        assert row["environment"] == remaining.pop((edition, *key(row)))
        assert row["probe_sha256"] == probe and row["suite_sha256"] == suite
        assert row["sha256"] == versions[edition][1]
        assert row["manual"] == row["restore"] == dict(
            panel_during_block=False, observed_seconds=2, old_panel_live=True,
            recovered_on_reload=True, narrow_rule_preserved=True,
        )
    assert not remaining
    print("v0.5.0 receipts OK", totals, "manual updates", len(updates["results"]),
          "open-panel recoveries", 2 * len(recovery["results"]))


if __name__ == "__main__":
    verify()
