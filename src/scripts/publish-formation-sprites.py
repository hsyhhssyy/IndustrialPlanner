"""从锁定的阵列专题发布 64px 独立图页和运行时清单。"""
import argparse
import json
import fcntl
import re
import os
import posixpath
import runpy
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urljoin

ROOT = Path(__file__).resolve().parents[2]
source = runpy.run_path(str(Path(__file__).with_name("building-assets-site-source.py")))
config = json.loads((ROOT / "resources/formation-topic-source.json").read_text())


def require(condition, message):
    if not condition:
        raise ValueError(message)


def dimensions(data):
    require(data[:4] == b"RIFF" and data[8:16] == b"WEBPVP8L" and data[20] == 47,
            "Expected lossless WebP page")
    bits = int.from_bytes(data[21:25], "little")
    return [1 + (bits & 16383), 1 + ((bits >> 14) & 16383)]


class Topic:
    def __init__(self, site, stage):
        self.site = site.rstrip("/") + "/"
        self.stage = stage
        self.manifest = json.loads(self.anchor())
        require(self.manifest["profile"] == config["profile"] and self.manifest["schemaVersion"] == 4,
                "Unexpected topic protocol")
        self.entries = {item["path"]: item for item in self.manifest["files"]}
        require(len(self.entries) == len(self.manifest["files"]), "Duplicate indexed path")
        self.base = urljoin(self.site, posixpath.dirname(config["manifest"]) + "/")

    def anchor(self):
        data = source["fetch"](config["manifest"], self.site)
        require(source["digest"](data) == config["sha256"], "Topic manifest hash mismatch")
        return data

    def read(self, path):
        source["validate_path"](path)
        entry = self.entries[path]
        data = source["fetch"](path, self.base)
        source["verify"](data, entry)
        return data

    def metadata(self, path):
        return json.loads(self.read(path))

    def picture(self, path, expected_size=None, optional=False):
        require(path.startswith("sizes/64/") and path.endswith(".webp"), path)
        data = self.read(path)
        actual = dimensions(data)
        require(expected_size is None or actual == expected_size, f"Unexpected page size: {path}")
        folder = "animations/formations" if optional else "formations"
        target = folder + "/" + self.entries[path]["sha256"] + ".webp"
        (self.stage / folder).mkdir(parents=True, exist_ok=True)
        (self.stage / target).write_bytes(data)
        return target

    def clip(self, animation_path, phase):
        animation = self.metadata(animation_path)
        parent = posixpath.dirname(animation_path)
        sheet = self.metadata(posixpath.join(parent, animation["spritesheetMetadata"]))
        for meta in [animation, sheet]:
            source["validate_texture_profile"](meta["textureProfile"], animation_path)
        pages = []
        for index, page in enumerate(sheet["pages"]):
            path = posixpath.join(parent, page["image"])
            entry = self.entries[path]
            require(page["index"] == index and page["sha256"] == entry["sha256"]
                    and page["bytes"] == entry["bytes"], path)
            pages.append(self.picture(path, [page["width"], page["height"]], phase["clip"] == "idle"))
        frames = []
        for index, (frame, timing) in enumerate(zip(sheet["frames"], animation["frames"], strict=True)):
            page = frame["page"]
            require(frame["index"] == timing["index"] == index and 0 <= page < len(pages)
                    and frame["durationMs"] == timing["durationMs"] > 0, animation_path)
            rect = source["validate_physical_rect"](frame["physicalRect"], sheet["pages"][page], animation_path)
            require(all(int(v) == v for v in rect) and rect[2:] == [384, 384], animation_path)
            frames.append([page, *map(int, rect), timing["durationMs"]])
        require(len(frames) == phase["frameCount"] and sum(f[-1] for f in frames) == phase["durationMs"],
                animation_path)
        return {"pages": pages, "frames": frames}

    def profile(self, p, geometry):
        formation = p["formation"]
        seq = self.metadata(p["sequence"])
        spatial = self.metadata(p["spatial"])
        package = self.metadata(p["package"])
        source["validate_texture_profile"](package["textureProfile"], formation)
        require(package["canvasCells"] == geometry["canvasCells"] == [6, 6]
                and [spatial["footprintRectCells"][k] for k in ("left", "top", "width", "height")]
                == geometry["regionRectCells"] and p["transitionComposition"] == "full-body", formation)
        states = seq["stateMachine"]["states"]
        require(states["transition"]["next"] == "idle" and states["idle"]["playback"] == "loop", formation)
        phases = {phase["clip"]: phase for phase in seq["phases"]}
        result = {"levels": p["levels"], "fullAtLevel": p["fullAtLevel"],
                  "placementsByLevel": geometry["deviceMarkers"]["placementsByFormationLevel"][formation],
                  "resumeIdleMs": states["transition"]["resumeAtSeconds"] * 1000,
                  "static": self.picture(p["body"], [384, 384]),
                  "fullBody": None, "fullFrameOverlay": None}
        for field in ["levelBacking", "deviceMarker"]:
            result[field] = self.picture(p[field])
        if p["fullAtLevel"] is not None:
            for field in ["fullBody", "fullFrameOverlay"]:
                result[field] = self.picture(p[field], [384, 384])
        for name in ["idle", "transition"]:
            result[name] = self.clip(p[name], phases[name])
        return result

    def build(self):
        g = self.metadata(self.manifest["geometry"])
        profiles = {p["formation"]: self.profile(p, g) for p in self.manifest["profiles"]
                    if p["size"] == 64 and p["formation"] in config["formations"]}
        require(set(profiles) == set(config["formations"]), "Incomplete formation selection")
        shared_frames = {p["fullFrameOverlay"] for p in profiles.values() if p["fullFrameOverlay"] is not None}
        for formation in config["sharedFullFrameFallbacks"]:
            profile = profiles[formation]
            if profile["fullAtLevel"] is None:
                # 实测四个来源满阶必有角花。专题缺少明阵样式时复用晦阵和衡阵采用的同一原始角花。
                require(len(shared_frames) == 1, "No unique shared full frame graphic")
                profile["fullAtLevel"] = profile["levels"]
                profile["fullFrameOverlay"] = next(iter(shared_frames))
        manifest = {"schemaVersion": 1, "canvasCells": g["canvasCells"], "regionRectCells": g["regionRectCells"],
                    "levelBackingRectCells": g["levelBacking"]["rectCells"],
                    "levelText": {k: g["levelText"][k] for k in ("centerCells", "fontSizeCells", "maxWidthCells",
                                                               "fontFamily", "color")}, "profiles": profiles}
        (self.stage / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")) + "\n")
        self.anchor()


def managed_pages(manifest):
    refs = set()
    require(manifest["schemaVersion"] == 1, "Unsupported runtime formation manifest")
    for p in manifest["profiles"].values():
        for key in ("static", "fullBody", "fullFrameOverlay", "deviceMarker", "levelBacking"):
            if p[key] is not None:
                refs.add(p[key])
        for clip in ("idle", "transition"):
            refs.update(p[clip]["pages"])
    for ref in refs:
        require(re.fullmatch(r"(?:animations/)?formations/[0-9a-f]{64}\.webp", ref), ref)
    return refs


def safe_target(destination, ref):
    target = destination / ref
    require(target.resolve() == destination.resolve() / ref, f"Unexpected symlink: {target}")
    return target


def collect_retired(destination, previous, active):
    for ref in previous - active:
        image = safe_target(destination, ref)
        if image.exists() and source["digest"](image.read_bytes()) == image.stem:
            image.unlink()


def apply_target(stage, destination, state):
    manifest_path = safe_target(destination, "formations/manifest.json")
    previous = managed_pages(json.loads(manifest_path.read_bytes())) if manifest_path.exists() else set()
    active = managed_pages(json.loads((stage / "manifest.json").read_bytes()))
    receipt = state / ("formation-previous-" + source["digest"](str(destination.resolve()).encode()) + ".json")
    if receipt.exists():
        # 上次已切换清单但清理被中断，沿用当时的旧清单继续核对。
        retired = managed_pages(json.loads(receipt.read_bytes()))
        collect_retired(destination, retired, previous)
        receipt.unlink()
    for ref in sorted(active):
        image = stage / ref
        target = safe_target(destination, ref)
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            require(source["digest"](target.read_bytes()) == image.stem, str(target))
        else:
            os.replace(image, target)
    if manifest_path.exists():
        temp_receipt = receipt.with_suffix(".tmp")
        temp_receipt.write_bytes(manifest_path.read_bytes())
        os.replace(temp_receipt, receipt)
    # 所有图页按内容寻址；最后一次原子替换切换整份清单。
    os.replace(stage / "manifest.json", manifest_path)
    collect_retired(destination, previous, active)
    receipt.unlink(missing_ok=True)
    print(f"Published {destination}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site-root", required=True)
    args = parser.parse_args()
    targets = json.loads(subprocess.check_output([
        "node", "--input-type=module", "-e",
        "import {resolveBuildingAssetPublishTargets as targets} from './src/scripts/building-asset-publish-config.mjs';"
        "console.log(JSON.stringify(targets('public/3d-top-view')))"
    ], cwd=ROOT))
    temp_root = ROOT / ".temp/.trash"
    temp_root.mkdir(parents=True, exist_ok=True)
    # 锁目录本身，避免删除锁文件与另一个发布进程争用。
    state_fd = os.open(temp_root, os.O_RDONLY)
    try:
        fcntl.flock(state_fd, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(prefix="formation-publish-", dir=temp_root) as directory:
            original = Path(directory) / "original"
            original.mkdir()
            Topic(args.site_root, original).build()
            staged = []
            for target in targets:
                resolution = target["resolution"]
                stage = original
                if resolution != 0.5:
                    stage = Path(directory) / str(resolution)
                    subprocess.run(["node", "src/scripts/resize-formation-sprites.mjs", original,
                                    stage, str(resolution)], check=True, cwd=ROOT)
                staged.append((stage, Path(target["outputDirectory"])))
            for stage, destination in staged:
                apply_target(stage, destination, temp_root)
    finally:
        os.close(state_fd)


if __name__ == "__main__":
    main()
