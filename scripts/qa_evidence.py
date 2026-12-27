"""Check a full local acceptance run and export only public fixture evidence."""

import hashlib
import json
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SUITE = (
    "scripts/qa-step4.py", "scripts/qa_frames.py", "scripts/qa_chrome.py", "scripts/qa_editions.py",
    "scripts/qa_edits.py", "scripts/qa_console.py",
    "scripts/qa_evidence.py", "scripts/qa-assets.lock.json", "scripts/fetch-qa-assets.py",
    "artifacts/20261205-iframe-probe/probe.user.js",
)
LOCK = json.loads((ROOT / "scripts/qa-assets.lock.json").read_text(encoding="utf-8"))
MANAGERS = {"firefox": tuple(LOCK["managers"]), "chrome": tuple(LOCK["chrome_managers"])}
EDIT_CASES = ("edit-independent", "edit-blacklist", "edit-scope", "edit-command", "edit-delete",
              "edit-removed", "edit-builtin", "run-stale", "run-confirm", "run-reselect")
CONSOLE_CASES = ("ui-home", "ui-step", "ui-filter", "ui-apply", "ui-editor",
                 "ui-preview", "ui-confirm", "ui-narrow", "ui-keyboard", "ui-drag")
SHARED = (
    "blacklist", "list", "all", "selected", "stale", "sandbox", "navigating", "playing", "inherited",
    "new_origin", "top_only", "restored", "edition", "migration", "dual", "preview", "edits", "console",
)
OBSERVATIONS = SHARED + ("reselected", "layers", "excluded", "redirect", "probe")
LOCAL_OBSERVATIONS = SHARED + ("packets", "requests")
PREVIEW = ("invalid_rejected", "no_op", "blocked_warning", "safe_focus", "untrusted_rejected",
           "saved_original", "escape", "cancel", "other_tab_preserved", "fields_and_warnings", "global_guard")


def suite_digest():
    digest = hashlib.sha256()
    for name in SUITE:
        digest.update(name.encode() + b"\0" + (ROOT / name).read_text(encoding="utf-8").encode() + b"\0")
    return digest.hexdigest()


def check_console_receipt(value):
    if not isinstance(value, dict) or set(value) != {"wide", "narrow", "cases"}:
        raise ValueError("缺少桌面界面记录")
    for key in ("wide", "narrow"):
        size = value[key]
        if not isinstance(size, list) or len(size) != 2 or any(type(n) is not int or n <= 0 for n in size):
            raise ValueError("界面尺寸记录无效")
    cases = value["cases"]
    if (not value["narrow"][0] <= 920 < value["wide"][0] or not isinstance(cases, dict)
            or set(cases) != set(CONSOLE_CASES) or not all(item is True for item in cases.values())):
        raise ValueError("缺少宽窄窗口对照或界面用例未通过")


def check_media_layout(layout):
    keys = {"width", "height", "targetsOverflow", "pathsOverflow", "freeBelow"}
    if (not isinstance(layout, dict) or set(layout) != keys or any(type(v) is not int for v in layout.values())
            or min(layout["width"], layout["height"]) <= 0):
        raise ValueError("缺少媒体布局尺寸")
    if layout["targetsOverflow"] or layout["pathsOverflow"]:
        raise ValueError(f"播放器或诊断内出现嵌套滚动 {layout}")
    if layout["width"] >= 1200 and layout["height"] >= 696 and layout["freeBelow"] < -1:
        raise ValueError(f"桌面测试页的媒体选项未能同时显示 {layout}")


def project(item, browser, manager, behaviors, sha256, suite, edition, peer_sha256):
    """Do not copy profiles, tabs, logs, identifiers, errors, or permission snapshots."""
    env = item.get("environment", {})
    name = f"{browser}/{manager}"
    expected = LOCK["chrome_managers" if browser == "chrome" else "managers"][manager]
    if item.get("status") != "passed" or item.get("failed_stage") or item.get("manager") != manager:
        raise ValueError(name + " 缺少成功记录")
    if item.get("edition") != edition or item.get("peer_sha256") != peer_sha256:
        raise ValueError(name + " 与当前版本组合不符")
    if item.get("sha256") != sha256 or item.get("suite_sha256") != suite:
        raise ValueError(name + " 与当前产物或验收脚本不符")
    if sorted(item.get("passed", [])) != sorted(behaviors):
        raise ValueError(name + " 用例缺失或重复")
    observations = item["observations"]
    check_console_receipt(observations.get("console"))
    listing = observations.get("list")
    check_media_layout(listing.get("layout") if isinstance(listing, dict) else None)
    local = edition == "noagent"
    peer = "standard" if local else "noagent"
    migration = observations.get("migration") or {}
    if observations.get("edits") != dict.fromkeys(EDIT_CASES, True):
        raise ValueError(name + " 跨页编辑检查未通过")
    if observations.get("preview") != dict.fromkeys(PREVIEW, True):
        raise ValueError(name + " 恢复预览和冲突检查未通过")
    if (migration.get("receiver") != peer or migration.get("separate_storage") is not True or
            migration.get("script_cancelled") is not True or migration.get("rates") != [1.25, 1, 1, 1, 1] or
            not re.fullmatch("[0-9a-f]{64}", migration.get("sha256", ""))):
        raise ValueError(name + " 迁移记录不完整")
    if observations.get("dual") != {
        "hosts": 1, "warning": True, "commands_hidden": True
    }:
        raise ValueError(name + " 缺少双装记录")
    if local:
        if item.get("world") != "no-agent" or observations.get("packets") != [[], [], []]:
            raise ValueError(name + " 无代理版向子帧发送了消息或缺少监测记录")
        for key, count in (("requests", 3), ("blacklist", 1)):
            value = observations.get(key) or {}
            if (value.get("received") != [["media:list", "media:rate"]] * count or
                    value.get("replies") != [] or not value.get("before") or value["before"] != value.get("after")):
                raise ValueError(name + " 网页主动询问对照缺失或出现响应")
    elif item.get("world") not in ("content-sandbox", "page") or observations.get("probe") != {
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
    fields = LOCAL_OBSERVATIONS if local else OBSERVATIONS
    public["observations"] = {key: observations[key] for key in fields}
    if public["permission_via"] == "chrome://extensions":
        public["permission_via"] = "chrome-extensions"
    serialized = json.dumps(public, ensure_ascii=False, allow_nan=False)
    if re.search(r"(?i)://(?!127\.0\.0\.1:1876[456]\b)|[a-z]:\\\\|private_src|qa_private_title|@|\\u0000", serialized):
        raise ValueError(name + " 含有测试范围外的地址、路径或标识")
    return public


def export_results(out, dist, peer, edition, behaviors):
    data = dist.read_bytes()
    sha256 = hashlib.sha256(data).hexdigest()
    peer_sha256 = hashlib.sha256(peer.read_bytes()).hexdigest()
    suite = suite_digest()
    rows = []
    for browser, managers in MANAGERS.items():
        folder = out if browser == "firefox" else out / "chrome"
        for manager in managers:
            record = folder / (manager + "-results.json")
            if not record.is_file():
                raise ValueError(f"缺少 {browser}/{manager} 的验收记录")
            item = json.loads(record.read_text(encoding="utf-8"))
            rows.append(project(item, browser, manager, behaviors, sha256, suite, edition, peer_sha256))
    # Never tie a dirty distribution or harness to an unrelated Git commit.
    paths = ["dist", "src", "scripts", "package.json", "pnpm-lock.yaml", SUITE[-1]]
    if subprocess.check_output(["git", "status", "--porcelain", "--", *paths], cwd=ROOT):
        raise ValueError("源代码、构建或验收脚本尚未提交")
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    evidence = {"version": version, "edition": edition, "distribution": dist.relative_to(ROOT).as_posix(),
                "bytes": len(data), "sha256": sha256, "peer_sha256": peer_sha256,
                "source_commit": commit, "suite_sha256": suite, "results": rows}
    target = out / "results.json"
    target.write_text(json.dumps(evidence, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    print(f"{len(rows)} × {len(behaviors)} PASS | {sha256} | {target}")
