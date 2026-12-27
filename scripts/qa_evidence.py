"""Check a full local acceptance run and export only public fixture evidence."""

import hashlib
import json
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SUITE = (
    "scripts/qa-step4.py", "scripts/qa_frames.py", "scripts/qa_chrome.py",
    "scripts/qa_evidence.py", "scripts/qa-assets.lock.json", "scripts/fetch-qa-assets.py",
    "artifacts/20261205-iframe-probe/probe.user.js",
)
LOCK = json.loads((ROOT / "scripts/qa-assets.lock.json").read_text(encoding="utf-8"))
MANAGERS = {"firefox": tuple(LOCK["managers"]), "chrome": tuple(LOCK["chrome_managers"])}
OBSERVATIONS = (
    "blacklist", "list", "all", "selected", "stale", "reselected", "sandbox", "navigating",
    "playing", "layers", "inherited", "new_origin", "excluded", "redirect", "top_only", "restored", "probe",
)


def suite_digest():
    digest = hashlib.sha256()
    for name in SUITE:
        digest.update(name.encode() + b"\0" + (ROOT / name).read_text(encoding="utf-8").encode() + b"\0")
    return digest.hexdigest()


def project(item, browser, manager, behaviors, sha256, suite):
    """Do not copy profiles, tabs, logs, identifiers, errors, or permission snapshots."""
    env = item.get("environment", {})
    name = f"{browser}/{manager}"
    expected = LOCK["chrome_managers" if browser == "chrome" else "managers"][manager]
    if item.get("status") != "passed" or item.get("failed_stage") or item.get("manager") != manager:
        raise ValueError(name + " 缺少成功记录")
    if item.get("sha256") != sha256 or item.get("suite_sha256") != suite:
        raise ValueError(name + " 与当前产物或验收脚本不符")
    if sorted(item.get("passed", [])) != sorted(behaviors):
        raise ValueError(name + " 用例缺失或重复")
    if item.get("world") not in ("content-sandbox", "page") or item["observations"].get("probe") != {
        "frame_sees_top": True, "source_reply": True, "top_sees_frame": True, "port_reply": True
    }:
        raise ValueError(name + " 执行环境探针未通过")
    if not env.get(browser) or env.get("manager_version") != expected["version"] or env.get("fresh_profile") is not True:
        raise ValueError(name + " 浏览器、管理器版本或隔离配置不符")
    env_fields = ("manager_version", "headless", "fresh_profile")
    if browser == "firefox":
        if (env["firefox"], env["build_id"], env["geckodriver"]) != (
            LOCK["firefox"]["version"], LOCK["firefox"]["build_id"], LOCK["geckodriver"]["version"]
        ):
            raise ValueError(name + " 未使用锁定的 Firefox 或驱动")
        env_fields += ("firefox", "build_id", "geckodriver")
    else:
        env_fields += ("chrome", "chromedriver")
    public = {key: item[key] for key in ("manager", "sha256", "started_at", "finished_at", "status",
                                          "failed_stage", "world", "passed")}
    public["environment"] = {key: env[key] for key in env_fields}
    public["installation"] = item["installation"]["status"]
    public["install_retry"] = item.get("install_retry") is True
    public["permissions"] = item["permission"].get("status")
    public["permission_via"] = item["permission"].get("via")
    public["observations"] = {key: item["observations"][key] for key in OBSERVATIONS}
    if public["permission_via"] == "chrome://extensions":
        public["permission_via"] = "chrome-extensions"
    serialized = json.dumps(public, ensure_ascii=False, allow_nan=False)
    if re.search(r"(?i)://(?!127\.0\.0\.1:1876[456]\b)|[a-z]:\\\\|private_src|qa_private_title|@|\\u0000", serialized):
        raise ValueError(name + " 含有测试范围外的地址、路径或标识")
    return public


def export_results(out, dist, behaviors):
    data = dist.read_bytes()
    sha256 = hashlib.sha256(data).hexdigest()
    suite = suite_digest()
    rows = []
    for browser, managers in MANAGERS.items():
        folder = out if browser == "firefox" else out / "chrome"
        for manager in managers:
            record = folder / (manager + "-results.json")
            if not record.is_file():
                raise ValueError(f"缺少 {browser}/{manager} 的验收记录")
            item = json.loads(record.read_text(encoding="utf-8"))
            rows.append(project(item, browser, manager, behaviors, sha256, suite))
    # Never tie a dirty distribution or harness to an unrelated Git commit.
    paths = ["dist/domarchia.user.js", "src", "scripts", "package.json", "pnpm-lock.yaml", SUITE[-1]]
    if subprocess.check_output(["git", "status", "--porcelain", "--", *paths], cwd=ROOT):
        raise ValueError("源代码、构建或验收脚本尚未提交")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    evidence = {"version": version, "distribution": paths[0], "bytes": len(data), "sha256": sha256,
                "source_commit": commit, "suite_sha256": suite, "results": rows}
    target = out / "results.json"
    target.write_text(json.dumps(evidence, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"{len(rows)} × {len(behaviors)} PASS | {sha256} | {target}")
