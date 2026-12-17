"""Verify the shipped ZIP, not just its build directory."""
from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path, PurePosixPath
import stat
from zipfile import ZipFile


def verify(file, variant, version):
    with ZipFile(file) as package:
        members = set()
        for item in package.infolist():
            name = item.filename.removeprefix("./")
            if not name and item.is_dir():
                continue
            path = PurePosixPath(name)
            if (not name or path.is_absolute() or "\\" in name or ":" in name
                    or any(p in {"", ".", ".."} for p in name.rstrip("/").split("/"))
                    or stat.S_ISLNK(item.external_attr >> 16)):
                raise ValueError(f"{file}: unsafe entry {item.filename}")
            if not item.is_dir():
                if name in members:
                    raise ValueError(f"{file}: duplicate file {name}")
                members.add(name)
        if package.testzip():
            raise ValueError(f"{file}: CRC check failed")
        def read(name):
            try:
                return package.read(name)
            except KeyError:
                return package.read("./"+name)
        manifest = json.loads(read("manifest.json"))
        if manifest["version"] != version or manifest["manifest_version"] != 3:
            raise ValueError(f"{file}: incorrect manifest version")
        if sorted(manifest.get("permissions",())) != ["alarms","storage"]:
            raise ValueError(f"{file}: unexpected permissions")
        if manifest.get("optional_permissions") or manifest.get("optional_host_permissions") or manifest.get("host_permissions") != ["https://api.github.com/*"]:
            raise ValueError(f"{file}: unexpected host or optional permissions")
        expected_title = "PixelPast" + (" Developer" if variant=="developer" else "")
        if manifest["name"] != expected_title:
            raise ValueError(f"{file}: wrong variant")
        required = {"manifest.json","LICENSE","labels.js","popup.js","options.js",manifest["action"]["default_popup"],manifest["options_page"],manifest["background"]["service_worker"],*manifest["icons"].values()}
        for entry in manifest["content_scripts"]:
            required.update(entry.get("js",()))
            required.update(entry.get("css",()))
        if not required<=members:
            raise ValueError(f"{file}: missing {sorted(required-members)}")
        if any(not (p.startswith("resources/") or p in required) for p in members):
            raise ValueError(f"{file}: file is not part of the release")
        inspector = b"installInspector" in read("main.js")
        if inspector != (variant=="developer"):
            raise ValueError(f"{file}: unexpected inspector configuration")
    with file.open('rb') as binary:
        digest=sha256()
        for block in iter(lambda: binary.read(1 << 20),b""):
            digest.update(block)
    print(f"{digest.hexdigest()}  {file.name} ({len(members)} files)")


if __name__ == "__main__":
    parser=ArgumentParser()
    parser.add_argument("release",type=Path)
    parser.add_argument("developer",type=Path)
    args=parser.parse_args()
    version=json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    verify(args.release,"release",version)
    verify(args.developer,"developer",version)
