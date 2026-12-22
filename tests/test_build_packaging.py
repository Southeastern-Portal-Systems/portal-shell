"""Build and packaging boundary tests: allowlist, manifest, SW, denylist."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import pytest

from tools import build_client

PROJECT = Path(__file__).resolve().parents[1]
SHELL = PROJECT / "shell"
PACK = PROJECT / "packs" / "example"
RULES = build_client.load_rules(PROJECT / "tools" / "packaging_rules.json")


def _copy_pack(tmp_path: Path, name: str = "pack") -> Path:
    target = tmp_path / name
    shutil.copytree(PACK, target)
    return target


def _mutate_pack(pack_dir: Path, mutate) -> None:
    manifest_path = pack_dir / "pack.json"
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    mutate(data)
    manifest_path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def test_build_example_pack_produces_allowlisted_bundle_and_generated_pwa_files(
    tmp_path: Path,
) -> None:
    out_dir = tmp_path / "out"
    summary = build_client.build_pack(PACK, out_dir)
    assert summary["cacheVersion"] == "portal-shell-v2-example-1.0.0"
    expected = {
        "app.css",
        "app.js",
        "index.html",
        "manifest.webmanifest",
        "pack.json",
        "prefs.js",
        "registry.js",
        "safe.js",
        "shell.js",
        "sw.js",
        "transport.js",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/maskable-512.png",
        "modules/updates.js",
    }
    assert set(summary["files"]) == expected
    for relative in RULES["shellFiles"]:
        assert relative in summary["files"]
    assert "sw.template.js" not in summary["files"]
    assert "version.json" not in summary["files"]

    original_pack = json.loads((PACK / "pack.json").read_text(encoding="utf-8"))
    manifest = json.loads((out_dir / "manifest.webmanifest").read_text(encoding="utf-8"))
    brand = original_pack["brand"]
    assert manifest["name"] == brand["name"]
    assert manifest["short_name"] == brand["shortName"]
    assert manifest["description"] == brand["description"]
    assert manifest["theme_color"] == brand["themeColor"]
    assert manifest["background_color"] == brand["backgroundColor"]
    assert manifest["start_url"] == "/app/"
    assert manifest["scope"] == "/app/"
    assert manifest["display"] == "standalone"
    assert manifest["icons"] == [
        {
            "src": icon["src"],
            "sizes": icon["sizes"],
            "type": "image/png",
            "purpose": icon["purpose"],
        }
        for icon in brand["icons"]
    ]
    assert manifest["shortcuts"][0]["url"] == "/app/?tab=updates"
    assert (out_dir / "pack.json").read_text(encoding="utf-8") == (PACK / "pack.json").read_text(
        encoding="utf-8"
    )

    sw_text = (out_dir / "sw.js").read_text(encoding="utf-8")
    assert 'const VERSION = "portal-shell-v2-example-1.0.0";' in sw_text
    assert 'const APP_NAME = "Example Portal";' in sw_text
    assert 'const PACK_ID = "example";' in sw_text
    assert '"/app/modules/updates.js"' in sw_text
    assert '"/app/pack.json"' in sw_text
    assert '"/app/manifest.webmanifest"' in sw_text
    assert 'cache: "reload"' in sw_text
    assert "__CACHE_VERSION__" not in sw_text
    assert "http://" not in sw_text and "https://" not in sw_text

    for path in out_dir.rglob("*"):
        if not path.is_file() or path.name == build_client.BUILD_MARKER:
            continue
        assert path.suffix == ".png" or path.suffix in {
            ".html",
            ".css",
            ".js",
            ".json",
            ".webmanifest",
        }
        if path.suffix == ".png":
            assert path.read_bytes().startswith(b"\x89PNG\r\n\x1a\n")
            continue
        text = path.read_text(encoding="utf-8").lower()
        for term in RULES["forbiddenIdentifiers"]:
            assert term.lower() not in text, path.name
        assert "http://" not in text and "https://" not in text, path.name


def test_build_omits_unreferenced_files_and_disabled_modules(tmp_path: Path) -> None:
    pack_dir = _copy_pack(tmp_path)
    (pack_dir / "notes.txt").write_text("not shipped\n", encoding="utf-8")
    (pack_dir / "modules" / "disabled.js").write_text("export default {};\n", encoding="utf-8")
    (pack_dir / "modules" / "unused.js").write_text("export default {};\n", encoding="utf-8")

    def add_disabled(data: dict) -> None:
        data["modules"].append(
            {
                "id": "disabled",
                "enabled": False,
                "label": "Disabled",
                "entry": "modules/disabled.js",
                "capabilities": ["nav", "list"],
            }
        )

    _mutate_pack(pack_dir, add_disabled)
    out_dir = tmp_path / "out"
    build_client.build_pack(pack_dir, out_dir)
    assert not (out_dir / "notes.txt").exists()
    assert not (out_dir / "modules" / "disabled.js").exists()
    assert not (out_dir / "modules" / "unused.js").exists()
    assert (out_dir / "modules" / "updates.js").is_file()
    shipped_pack = json.loads((out_dir / "pack.json").read_text(encoding="utf-8"))
    assert [module["id"] for module in shipped_pack["modules"] if module["enabled"]] == ["updates"]


def test_build_allows_pack_icon_override(tmp_path: Path) -> None:
    pack_dir = _copy_pack(tmp_path)
    icons_dir = pack_dir / "icons"
    icons_dir.mkdir()
    custom = (SHELL / "icons" / "icon-192.png").read_bytes()
    (icons_dir / "custom-192.png").write_bytes(custom)

    def use_custom_icon(data: dict) -> None:
        data["brand"]["icons"][0]["src"] = "icons/custom-192.png"

    _mutate_pack(pack_dir, use_custom_icon)
    out_dir = tmp_path / "out"
    summary = build_client.build_pack(pack_dir, out_dir)
    assert "icons/custom-192.png" in summary["files"]
    assert "icons/icon-192.png" not in summary["files"]
    assert (out_dir / "icons" / "custom-192.png").read_bytes() == custom


@pytest.mark.parametrize(
    ("case_id", "pattern"),
    [
        ("missing-brand-name", "brand.name"),
        ("bad-color", "brand.themeColor"),
        ("bad-lang", "brand.lang"),
        ("bad-icon-path", "brand.icons\\[0\\].src"),
        ("bad-icon-type", "image/png"),
        ("missing-auth", "auth.tokenKey"),
        ("bad-header", "auth.tokenHeader"),
        ("schema-version", "schemaVersion must be 1"),
        ("bad-version", "semver"),
        ("missing-sources", "pack.sources"),
        ("missing-taxonomy-version", "taxonomy.schemaVersion"),
        ("unknown-capability", "unknown capability"),
        ("entry-traversal", "modules/\\*\\.js path"),
        ("missing-entry", "does not exist under modules/"),
        ("enabled-not-bool", "enabled must be a boolean"),
        ("duplicate-module", "duplicate module id"),
        ("empty-modules", "modules\\[0\\].id"),
        ("missing-label", "modules\\[0\\].label"),
        ("empty-capabilities", "non-empty list"),
    ],
)
def test_invalid_pack_manifests_fail_closed(tmp_path: Path, case_id: str, pattern: str) -> None:
    pack_dir = _copy_pack(tmp_path, case_id)

    def mutate(data: dict) -> None:
        if case_id == "missing-brand-name":
            del data["brand"]["name"]
        elif case_id == "bad-color":
            data["brand"]["themeColor"] = "teal"
        elif case_id == "bad-lang":
            data["brand"]["lang"] = ""
        elif case_id == "bad-icon-path":
            data["brand"]["icons"][0]["src"] = "icons/../secret.png"
        elif case_id == "bad-icon-type":
            data["brand"]["icons"][0]["type"] = "image/svg+xml"
        elif case_id == "missing-auth":
            del data["auth"]["tokenKey"]
        elif case_id == "bad-header":
            data["auth"]["tokenHeader"] = "Bad Header!"
        elif case_id == "schema-version":
            data["schemaVersion"] = 2
        elif case_id == "bad-version":
            data["version"] = "next"
        elif case_id == "missing-sources":
            del data["sources"]
        elif case_id == "missing-taxonomy-version":
            del data["taxonomy"]["schemaVersion"]
        elif case_id == "unknown-capability":
            data["modules"][0]["capabilities"].append("admin")
        elif case_id == "entry-traversal":
            data["modules"][0]["entry"] = "../escape.js"
        elif case_id == "missing-entry":
            data["modules"][0]["entry"] = "modules/missing.js"
        elif case_id == "enabled-not-bool":
            data["modules"][0]["enabled"] = "yes"
        elif case_id == "duplicate-module":
            data["modules"].append(dict(data["modules"][0]))
        elif case_id == "empty-modules":
            data["modules"] = []
        elif case_id == "missing-label":
            del data["modules"][0]["label"]
        elif case_id == "empty-capabilities":
            data["modules"][0]["capabilities"] = []

    _mutate_pack(pack_dir, mutate)
    with pytest.raises(build_client.BuildError, match=pattern):
        build_client.build_pack(pack_dir, tmp_path / "out")


@pytest.mark.parametrize("placement", ["module", "brand"])
def test_forbidden_private_identifiers_fail_the_build(tmp_path: Path, placement: str) -> None:
    pack_dir = _copy_pack(tmp_path)
    term = RULES["forbiddenIdentifiers"][0]
    if placement == "module":
        module_path = pack_dir / "modules" / "updates.js"
        module_path.write_text(
            module_path.read_text(encoding="utf-8") + f"\n// {term}\n", encoding="utf-8"
        )
    else:
        _mutate_pack(pack_dir, lambda data: data["brand"].__setitem__("description", term))
    with pytest.raises(build_client.BuildError, match="private-pack identifier"):
        build_client.build_pack(pack_dir, tmp_path / "out")


def test_external_urls_in_shell_assets_fail_the_build(tmp_path: Path) -> None:
    pack_dir = _copy_pack(tmp_path)
    module_path = pack_dir / "modules" / "updates.js"
    module_path.write_text(
        module_path.read_text(encoding="utf-8")
        + '\nconst external = "https'
        + '://example.test/script.js";\n',
        encoding="utf-8",
    )
    with pytest.raises(build_client.BuildError, match="external URL"):
        build_client.build_pack(pack_dir, tmp_path / "out")


def test_private_pack_root_is_structurally_rejected(tmp_path: Path, capsys) -> None:
    assert build_client.is_private_pack_path(PROJECT / "packs" / "private" / "any", PROJECT, RULES)
    assert not build_client.is_private_pack_path(PACK, PROJECT, RULES)
    target = PROJECT / "packs" / "private" / "any"
    code = build_client.main(["--pack", str(target), "--out", str(tmp_path / "out")])
    captured = capsys.readouterr()
    assert code == 1
    assert "private packs cannot be packaged" in captured.err
    assert not (tmp_path / "out").exists()


def test_output_cannot_overwrite_shell_or_pack(tmp_path: Path) -> None:
    with pytest.raises(build_client.BuildError, match="separate from the shell and pack"):
        build_client.build_pack(PACK, PACK / "dist-tmp")
    with pytest.raises(build_client.BuildError, match="separate from the shell and pack"):
        build_client.build_pack(PACK, SHELL / "dist-tmp")
    assert not (PACK / "dist-tmp").exists()
    assert not (SHELL / "dist-tmp").exists()


def test_output_refuses_unrelated_existing_directory_or_file(tmp_path: Path) -> None:
    unrelated = tmp_path / "unrelated"
    unrelated.mkdir()
    sentinel = unrelated / "keep.txt"
    sentinel.write_text("do not delete\n", encoding="utf-8")

    with pytest.raises(build_client.BuildError, match="refusing to replace"):
        build_client.build_pack(PACK, unrelated)

    assert sentinel.read_text(encoding="utf-8") == "do not delete\n"

    existing_file = tmp_path / "not-a-dir"
    existing_file.write_text("keep me\n", encoding="utf-8")
    with pytest.raises(build_client.BuildError, match="not a directory"):
        build_client.build_pack(PACK, existing_file)
    assert existing_file.read_text(encoding="utf-8") == "keep me\n"


def test_output_replaces_empty_marked_and_project_dist_directories(tmp_path: Path) -> None:
    empty_dir = tmp_path / "empty"
    empty_dir.mkdir()
    summary = build_client.build_pack(PACK, empty_dir)
    assert summary["cacheVersion"] == "portal-shell-v2-example-1.0.0"
    assert (empty_dir / build_client.BUILD_MARKER).is_file()
    assert build_client.BUILD_MARKER not in summary["files"]

    stale = empty_dir / "stale.txt"
    stale.write_text("old output\n", encoding="utf-8")
    build_client.build_pack(PACK, empty_dir)
    assert not stale.exists()

    dist_root = tmp_path / "project"
    client_dir = dist_root / "dist" / "example"
    client_dir.mkdir(parents=True)
    (client_dir / "stale.txt").write_text("old output\n", encoding="utf-8")
    build_client._prepare_out_dir(client_dir, project_root=dist_root)
    assert not (client_dir / "stale.txt").exists()
    assert (client_dir / build_client.BUILD_MARKER).is_file()
