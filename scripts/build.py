import json
import os
import shutil
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
COMMON_DIRS = ["icons", "popup", "rules", "src"]


def validate_manifest(manifest_path: Path, build_dir: Path) -> None:
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    required_paths = []
    for icon_path in data.get("icons", {}).values():
        required_paths.append(icon_path)
    default_popup = data.get("action", {}).get("default_popup")
    if default_popup:
        required_paths.append(default_popup)
    for icon_path in data.get("action", {}).get("default_icon", {}).values():
        required_paths.append(icon_path)
    bg = data.get("background", {})
    if "service_worker" in bg:
        required_paths.append(bg["service_worker"])
    for script in bg.get("scripts", []):
        required_paths.append(script)
    for cs in data.get("content_scripts", []):
        for js in cs.get("js", []):
            required_paths.append(js)
    for war in data.get("web_accessible_resources", []):
        for res in war.get("resources", []):
            required_paths.append(res)
    for rr in data.get("declarative_net_request", {}).get("rule_resources", []):
        path = rr.get("path")
        if path:
            required_paths.append(path)

    for rel in required_paths:
        target = build_dir / rel
        if not target.exists():
            raise FileNotFoundError(f"Missing referenced file in {manifest_path.name}: {rel}")


def copy_common_files(target_dir: Path) -> None:
    if target_dir.exists():
        shutil.rmtree(target_dir)
    target_dir.mkdir(parents=True, exist_ok=True)
    for d in COMMON_DIRS:
        shutil.copytree(ROOT / d, target_dir / d)


def zip_dir(src_dir: Path, out_file: Path) -> None:
    if out_file.exists():
        out_file.unlink()
    with zipfile.ZipFile(out_file, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(src_dir.rglob("*")):
            if file_path.is_file():
                rel = file_path.relative_to(src_dir).as_posix()
                zf.write(file_path, rel)


def main() -> None:
    DIST.mkdir(parents=True, exist_ok=True)

    # 1. Chromium build (Chrome, Edge, Brave, Opera, Vivaldi, Kiwi, Lemur, Quetta)
    chromium_dir = DIST / "chromium"
    copy_common_files(chromium_dir)
    shutil.copy2(ROOT / "manifest.json", chromium_dir / "manifest.json")
    validate_manifest(chromium_dir / "manifest.json", chromium_dir)
    zip_dir(chromium_dir, DIST / "popshield-chromium.zip")

    # 2. Firefox build (Firefox Desktop & Firefox for Android)
    firefox_dir = DIST / "firefox"
    copy_common_files(firefox_dir)
    shutil.copy2(ROOT / "manifest.firefox.json", firefox_dir / "manifest.json")
    validate_manifest(firefox_dir / "manifest.json", firefox_dir)
    zip_dir(firefox_dir, DIST / "popshield-firefox.zip")
    zip_dir(firefox_dir, DIST / "popshield-firefox.xpi")

    print("Builds created:")
    print(f" - {DIST / 'popshield-chromium.zip'}")
    print(f" - {DIST / 'popshield-firefox.zip'}")
    print(f" - {DIST / 'popshield-firefox.xpi'}")


if __name__ == "__main__":
    main()
