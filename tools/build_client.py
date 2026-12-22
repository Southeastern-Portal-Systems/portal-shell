"""Build a single-tenant client bundle from the shell plus one niche pack.

This tool is deliberately stdlib-only so a fresh customer checkout can run the
handshake without installing a build framework. It copies only the allowlisted
shell files and the pack's enabled module entries, generates the PWA manifest
and service worker from brand config, and refuses bundles that contain private
pack identifiers or external CDN/script URLs.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SHELL = PROJECT_ROOT / "shell"
DEFAULT_RULES = PROJECT_ROOT / "tools" / "packaging_rules.json"

ID_RE = re.compile(r"^[a-z][a-z0-9-]*$")
STATE_ID_RE = re.compile(r"^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$")
VERSION_RE = re.compile(r"^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
HEADER_RE = re.compile(r"^[A-Za-z0-9-]+$")
STORAGE_KEY_RE = re.compile(r"^[A-Za-z0-9._-]+$")
ICON_RE = re.compile(r"^icons/[a-z0-9][a-z0-9._-]*\.png$")
MODULE_ENTRY_RE = re.compile(r"^modules/[a-z0-9][a-z0-9._/-]*\.js$")
TEXT_SUFFIXES = {".html", ".css", ".js", ".json", ".webmanifest"}
BUILD_MARKER = ".portal-shell-build"


class BuildError(Exception):
    """Raised when a pack or generated bundle violates the packaging rules."""


def load_rules(path: Path = DEFAULT_RULES) -> dict[str, Any]:
    try:
        rules = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise BuildError(f"cannot read packaging rules: {error}") from error
    if not isinstance(rules, dict):
        raise BuildError("packaging rules must be a JSON object")
    return rules


def _require_str(mapping: dict[str, Any], key: str, label: str) -> str:
    value = mapping.get(key)
    if not isinstance(value, str) or not value.strip():
        raise BuildError(f"{label}.{key} must be a non-empty string")
    return value.strip()


def _require_type(value: Any, expected: type, label: str) -> Any:
    if not isinstance(value, expected):
        raise BuildError(f"{label} has the wrong type")
    return value


def validate_brand(brand: Any) -> dict[str, Any]:
    _require_type(brand, dict, "brand")
    name = _require_str(brand, "name", "brand")
    short_name = _require_str(brand, "shortName", "brand")
    title = _require_str(brand, "title", "brand")
    description = _require_str(brand, "description", "brand")
    for key in ("themeColor", "backgroundColor"):
        value = _require_str(brand, key, "brand")
        if not COLOR_RE.match(value):
            raise BuildError(f"brand.{key} must be a #rrggbb color")
    lang = _require_str(brand, "lang", "brand")
    direction = _require_str(brand, "dir", "brand")
    if direction not in ("ltr", "rtl", "auto"):
        raise BuildError("brand.dir must be ltr, rtl, or auto")
    categories = brand.get("categories", [])
    _require_type(categories, list, "brand.categories")
    for category in categories:
        if not isinstance(category, str) or not category.strip():
            raise BuildError("brand.categories entries must be strings")
    icons = brand.get("icons")
    if not isinstance(icons, list) or not icons:
        raise BuildError("brand.icons must be a non-empty list")
    normalized_icons = []
    for index, icon in enumerate(icons):
        label = f"brand.icons[{index}]"
        _require_type(icon, dict, label)
        src = _require_str(icon, "src", label)
        if not ICON_RE.match(src) or ".." in src:
            raise BuildError(f"{label}.src must be a flat icons/*.png path")
        sizes = _require_str(icon, "sizes", label)
        if not re.match(r"^\d+x\d+$", sizes):
            raise BuildError(f"{label}.sizes must look like 192x192")
        if icon.get("type") != "image/png":
            raise BuildError(f"{label}.type must be image/png")
        purpose = icon.get("purpose", "any")
        if purpose not in ("any", "maskable", "monochrome"):
            raise BuildError(f"{label}.purpose is not supported")
        normalized_icons.append(
            {"src": src, "sizes": sizes, "type": "image/png", "purpose": purpose}
        )
    if not any(icon["purpose"] == "any" for icon in normalized_icons):
        raise BuildError("brand.icons needs at least one purpose=any icon")
    return {
        "name": name,
        "shortName": short_name,
        "title": title,
        "description": description,
        "themeColor": brand["themeColor"],
        "backgroundColor": brand["backgroundColor"],
        "themeDefault": brand.get("themeDefault", "dark"),
        "lang": lang,
        "dir": direction,
        "categories": [category.strip() for category in categories],
        "icons": normalized_icons,
    }


def validate_auth(auth: Any) -> dict[str, str]:
    _require_type(auth, dict, "auth")
    result = {}
    for key, pattern, label in (
        ("tokenKey", STORAGE_KEY_RE, "storage key"),
        ("profileKey", STORAGE_KEY_RE, "storage key"),
        ("tokenHeader", HEADER_RE, "header name"),
        ("profileHeader", HEADER_RE, "header name"),
    ):
        value = _require_str(auth, key, "auth")
        if not pattern.match(value):
            raise BuildError(f"auth.{key} is not a valid {label}")
        result[key] = value
    return result


def validate_modules(
    modules: Any, pack_dir: Path, allowed_capabilities: list[str]
) -> list[dict[str, Any]]:
    _require_type(modules, list, "modules")
    if not modules:
        raise BuildError("modules[0].id requires at least one module entry")
    seen: set[str] = set()
    enabled: list[dict[str, Any]] = []
    for index, entry in enumerate(modules):
        label = f"modules[{index}]"
        _require_type(entry, dict, label)
        module_id = _require_str(entry, "id", label)
        if not STATE_ID_RE.match(module_id):
            raise BuildError(f"{label}.id is invalid")
        if module_id in seen:
            raise BuildError(f"duplicate module id: {module_id}")
        seen.add(module_id)
        is_enabled = entry.get("enabled")
        if not isinstance(is_enabled, bool):
            raise BuildError(f"{label}.enabled must be a boolean")
        if not is_enabled:
            continue
        module_label = _require_str(entry, "label", label)
        if len(module_label) > 60:
            raise BuildError(f"{label}.label is too long")
        capabilities = entry.get("capabilities")
        if not isinstance(capabilities, list) or not capabilities:
            raise BuildError(f"{label}.capabilities must be a non-empty list")
        for capability in capabilities:
            if capability not in allowed_capabilities:
                raise BuildError(f"{label} uses unknown capability: {capability}")
        module_entry = _require_str(entry, "entry", label)
        if (
            not MODULE_ENTRY_RE.match(module_entry)
            or ".." in module_entry
            or module_entry.startswith("/")
        ):
            raise BuildError(f"{label}.entry must be a modules/*.js path")
        source = (pack_dir / module_entry).resolve()
        modules_root = (pack_dir / "modules").resolve()
        if modules_root not in source.parents or not source.is_file():
            raise BuildError(f"{label}.entry does not exist under modules/: {module_entry}")
        enabled.append(
            {
                "id": module_id,
                "label": module_label,
                "entry": module_entry,
                "source": source,
                "capabilities": list(capabilities),
            }
        )
    return enabled


def validate_pack(pack: Any, pack_dir: Path, rules: dict[str, Any]) -> dict[str, Any]:
    _require_type(pack, dict, "pack manifest")
    if pack.get("schemaVersion") != 1:
        raise BuildError("schemaVersion must be 1")
    pack_id = _require_str(pack, "id", "pack")
    if not ID_RE.match(pack_id):
        raise BuildError("pack.id must be kebab-case")
    version = _require_str(pack, "version", "pack")
    if not VERSION_RE.match(version):
        raise BuildError("pack.version must be semver-like")
    brand = validate_brand(pack.get("brand"))
    auth = validate_auth(pack.get("auth"))
    enabled_modules = validate_modules(
        pack.get("modules"), pack_dir, list(rules["allowedCapabilities"])
    )
    for key, expected in (
        ("sources", list),
        ("taxonomy", dict),
        ("prompts", list),
        ("ranking", dict),
        ("policy", dict),
        ("notifications", dict),
    ):
        _require_type(pack.get(key), expected, f"pack.{key}")
    if "schemaVersion" not in pack["taxonomy"]:
        raise BuildError("taxonomy.schemaVersion is required")
    return {
        "schemaVersion": 1,
        "id": pack_id,
        "version": version,
        "brand": brand,
        "auth": auth,
        "modules": [entry for entry in pack["modules"] if entry.get("enabled") is True],
        "enabledModules": enabled_modules,
        "raw": pack,
    }


def is_private_pack_path(pack_dir: Path, project_root: Path, rules: dict[str, Any]) -> bool:
    resolved = Path(pack_dir).resolve()
    root = Path(project_root).resolve()
    for relative in rules.get("privatePackRoots", []):
        private_root = (root / relative).resolve()
        if resolved == private_root or private_root in resolved.parents:
            return True
    return False


def _forbidden_hits(text: str, rules: dict[str, Any]) -> list[str]:
    lowered = text.lower()
    return [term for term in rules.get("forbiddenIdentifiers", []) if term.lower() in lowered]


def _check_text(label: str, text: str, rules: dict[str, Any]) -> None:
    hits = _forbidden_hits(text, rules)
    if hits:
        raise BuildError(f"{label} contains a private-pack identifier")
    lowered = text.lower()
    if "http://" in lowered or "https://" in lowered:
        raise BuildError(f"{label} contains an external URL; shell assets must stay self-hosted")
    for marker in ('src="//', "src='//", 'href="//', "href='//"):
        if marker in lowered:
            raise BuildError(f"{label} contains a protocol-relative external URL")


def _read_json(path: Path, label: str) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise BuildError(f"{label} is not valid JSON: {error}") from error


def _output_files(out_dir: Path) -> list[str]:
    return sorted(
        path.relative_to(out_dir).as_posix()
        for path in out_dir.rglob("*")
        if path.is_file() and path.relative_to(out_dir).as_posix() != BUILD_MARKER
    )


def _prepare_out_dir(out_dir: Path, project_root: Path = PROJECT_ROOT) -> None:
    if out_dir.exists():
        if not out_dir.is_dir():
            raise BuildError("output path exists and is not a directory")
        dist_root = (Path(project_root) / "dist").resolve()
        dedicated = dist_root in out_dir.parents
        empty = not any(out_dir.iterdir())
        marked = (out_dir / BUILD_MARKER).is_file()
        if not (dedicated or empty or marked):
            raise BuildError(
                "refusing to replace an existing directory outside dist/ that is neither "
                "empty nor marked as portal-shell build output"
            )
        shutil.rmtree(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / BUILD_MARKER).write_text("portal-shell build output\n", encoding="utf-8")


def build_pack(
    pack_dir: Path,
    out_dir: Path,
    *,
    shell_dir: Path = DEFAULT_SHELL,
    rules_path: Path = DEFAULT_RULES,
) -> dict[str, Any]:
    pack_dir = Path(pack_dir).resolve()
    out_dir = Path(out_dir).resolve()
    shell_dir = Path(shell_dir).resolve()
    rules = load_rules(Path(rules_path))

    if out_dir == PROJECT_ROOT.resolve() or out_dir in PROJECT_ROOT.resolve().parents:
        raise BuildError("output directory cannot replace the project root")
    for protected in (shell_dir, pack_dir):
        if out_dir == protected or out_dir in protected.parents or protected in out_dir.parents:
            raise BuildError("output directory must be separate from the shell and pack")
    _prepare_out_dir(out_dir)

    pack_path = pack_dir / "pack.json"
    if not pack_path.is_file():
        raise BuildError("pack.json is missing")
    pack_raw = _read_json(pack_path, "pack.json")
    pack = validate_pack(pack_raw, pack_dir, rules)

    shell_copied: list[str] = []
    for relative in rules["shellFiles"]:
        source = shell_dir / relative
        if not source.is_file():
            raise BuildError(f"allowlisted shell file is missing: {relative}")
        text = source.read_text(encoding="utf-8")
        _check_text(f"shell/{relative}", text, rules)
        target = out_dir / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        shell_copied.append(relative)

    pack_text = pack_path.read_text(encoding="utf-8")
    _check_text("pack.json", pack_text, rules)
    manifest_icons = []
    for icon in pack["brand"]["icons"]:
        src = icon["src"]
        pack_icon = pack_dir / src
        shell_icon = shell_dir / src
        source = pack_icon if pack_icon.is_file() else shell_icon
        if not source.is_file():
            raise BuildError(f"icon file is missing: {src}")
        target = out_dir / src
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        manifest_icons.append(dict(icon))

    module_paths: list[str] = []
    module_summaries: list[dict[str, str]] = []
    for module in pack["enabledModules"]:
        source = module["source"]
        text = source.read_text(encoding="utf-8")
        _check_text(module["entry"], text, rules)
        target = out_dir / module["entry"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        module_paths.append(module["entry"])
        module_summaries.append({"id": module["id"], "label": module["label"]})

    (out_dir / "pack.json").write_text(pack_text, encoding="utf-8")

    brand = pack["brand"]
    manifest = {
        "id": "/app/",
        "name": brand["name"],
        "short_name": brand["shortName"],
        "description": brand["description"],
        "start_url": "/app/",
        "scope": "/app/",
        "display": "standalone",
        "display_override": ["standalone", "minimal-ui"],
        "orientation": "any",
        "background_color": brand["backgroundColor"],
        "theme_color": brand["themeColor"],
        "categories": brand["categories"],
        "lang": brand["lang"],
        "dir": brand["dir"],
        "icons": manifest_icons,
        "shortcuts": [
            {
                "name": module["label"],
                "short_name": module["label"],
                "url": f"/app/?tab={module['id']}",
                "description": f"Open {module['label']}",
            }
            for module in pack["enabledModules"]
        ],
    }
    manifest_text = json.dumps(manifest, indent=2) + "\n"
    _check_text("manifest.webmanifest", manifest_text, rules)
    (out_dir / "manifest.webmanifest").write_text(manifest_text, encoding="utf-8")

    version_data = _read_json(shell_dir / rules["versionFile"], "shell version file")
    shell_version = version_data.get("shell") if isinstance(version_data, dict) else None
    if not isinstance(shell_version, str) or not re.match(r"^[a-z0-9][a-z0-9-]*$", shell_version):
        raise BuildError("shell version file must declare a safe cache version")
    cache_version = f"{shell_version}-{pack['id']}-{pack['version']}"

    output_files = _output_files(out_dir)
    precache_paths = ["/app/"] + [
        f"/app/{relative}" for relative in output_files if not relative.endswith("sw.js")
    ]
    sw_template = (shell_dir / rules["swTemplate"]).read_text(encoding="utf-8")
    sw_text = (
        sw_template.replace('"__CACHE_VERSION__"', json.dumps(cache_version))
        .replace('"__APP_NAME__"', json.dumps(brand["name"]))
        .replace('"__PACK_ID__"', json.dumps(pack["id"]))
        .replace("__PRECACHE_PATHS__", json.dumps(precache_paths))
    )
    if re.search(r"__[A-Z][A-Z_]+__", sw_text):
        raise BuildError("service worker template has an unresolved placeholder")
    _check_text("sw.js", sw_text, rules)
    (out_dir / "sw.js").write_text(sw_text, encoding="utf-8")

    scanned: list[str] = []
    for path in sorted(out_dir.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(out_dir).as_posix()
        if relative == BUILD_MARKER:
            continue
        if path.suffix in TEXT_SUFFIXES or path.name.endswith(".webmanifest"):
            _check_text(relative, path.read_text(encoding="utf-8"), rules)
            scanned.append(relative)

    final_files = _output_files(out_dir)
    return {
        "out_dir": str(out_dir),
        "cacheVersion": cache_version,
        "files": final_files,
        "shellFiles": shell_copied,
        "modules": module_summaries,
        "manifest": manifest,
        "scanned": scanned,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build a portal shell client bundle")
    parser.add_argument("--pack", required=True, help="path to packs/<niche>")
    parser.add_argument("--out", required=True, help="output directory")
    parser.add_argument("--shell", default=str(DEFAULT_SHELL), help="shell source directory")
    parser.add_argument("--rules", default=str(DEFAULT_RULES), help="packaging rules JSON")
    args = parser.parse_args(argv)
    pack_dir = Path(args.pack).resolve()
    try:
        if is_private_pack_path(pack_dir, PROJECT_ROOT, load_rules(Path(args.rules))):
            raise BuildError("private packs cannot be packaged by build_client")
        summary = build_pack(
            pack_dir,
            Path(args.out),
            shell_dir=Path(args.shell),
            rules_path=Path(args.rules),
        )
    except BuildError as error:
        print(f"build failed: {error}", file=sys.stderr)
        return 1
    modules = ", ".join(module["id"] for module in summary["modules"]) or "none"
    print(
        f"built {summary['out_dir']} "
        f"({len(summary['files'])} files, cache {summary['cacheVersion']}, modules: {modules})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
