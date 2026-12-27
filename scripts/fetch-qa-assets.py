"""按 scripts/qa-assets.lock.json 下载或校验 Firefox 资产。Chrome 包由 qa_chrome.py 校验。

用法：
    python scripts/fetch-qa-assets.py                 # 下载全部（已存在且校验通过则跳过）
    python scripts/fetch-qa-assets.py firefox scriptcat
    python scripts/fetch-qa-assets.py --verify        # 只校验现有文件，不下载
"""
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent.parent
LOCK = json.loads((Path(__file__).with_name("qa-assets.lock.json")).read_text(encoding="utf-8"))
TARGET = ROOT / LOCK["target_dir"]
UA = {"User-Agent": "DOMARCHIA-local-qa"}


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fetch(url, target):
    print("downloading", target.name, flush=True)
    partial = target.with_suffix(target.suffix + ".partial")
    with urlopen(Request(url, headers=UA), timeout=120) as response, partial.open("wb") as handle:
        shutil.copyfileobj(response, handle)
    partial.replace(target)


def ensure(name, url, digest, verify_only=False):
    target = TARGET / name
    if target.exists() and sha256(target) == digest:
        print("ok      ", name, flush=True)
        return True
    if verify_only:
        print("MISMATCH", name, flush=True)
        return False
    fetch(url, target)
    actual = sha256(target)
    if actual != digest:
        target.unlink()
        raise SystemExit("%s 校验失败：期望 %s，实际 %s" % (name, digest, actual))
    print("ok      ", name, flush=True)
    return True


def amo_file(slug, version):
    api = "https://addons.mozilla.org/api/v5/addons/addon/%s/versions/%s/" % (slug, version)
    with urlopen(Request(api, headers=UA), timeout=60) as response:
        data = json.load(response)
    return data["file"]["url"]


def main(argv):
    verify_only = "--verify" in argv
    wanted = [part for part in argv if not part.startswith("--")]
    unknown = set(argv) - {"--verify", "firefox", "geckodriver", *LOCK["managers"]}
    if unknown:
        raise SystemExit("未知资产或参数 " + ", ".join(sorted(unknown)))
    if not verify_only:
        TARGET.mkdir(parents=True, exist_ok=True)
    failed = []

    if not wanted or "firefox" in wanted:
        spec = LOCK["firefox"]
        zip_path = TARGET / "firefox.zip"
        if not ensure("firefox.zip", spec["url"], spec["sha256"], verify_only):
            failed.append("firefox.zip")
        elif not verify_only:
            with zipfile.ZipFile(zip_path) as archive:
                archive.extractall(TARGET / spec["extract_to"])

    if not wanted or "geckodriver" in wanted:
        spec = LOCK["geckodriver"]
        zip_path = TARGET / "gecko.zip"
        if not ensure("gecko.zip", spec["url"], spec["sha256"], verify_only):
            failed.append("gecko.zip")
        elif not verify_only:
            with zipfile.ZipFile(zip_path) as archive:
                for member in spec["extract"]:
                    archive.extract(member, TARGET)

    for manager, spec in LOCK["managers"].items():
        if wanted and manager not in wanted:
            continue
        name = manager + ".xpi"
        target = TARGET / name
        if target.exists() and sha256(target) == spec["sha256"]:
            print("ok      ", name, flush=True)
            continue
        if verify_only:
            failed.append(name)
            continue
        if not ensure(name, amo_file(spec["slug"], spec["version"]), spec["sha256"]):
            failed.append(name)

    if failed:
        raise SystemExit("校验未通过：%s" % ", ".join(failed))
    print("done", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
