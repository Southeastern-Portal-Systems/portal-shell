"""Static contracts for the niche-free shell and its example pack."""

from __future__ import annotations

import json
import re
from pathlib import Path

from tools import build_client

PROJECT = Path(__file__).resolve().parents[1]
SHELL = PROJECT / "shell"
PACK = PROJECT / "packs" / "example"
RULES = build_client.load_rules(PROJECT / "tools" / "packaging_rules.json")


def test_required_shell_files_exist() -> None:
    for relative in RULES["shellFiles"]:
        assert (SHELL / relative).is_file(), relative
    assert (SHELL / RULES["swTemplate"]).is_file()
    assert (SHELL / RULES["versionFile"]).is_file()
    for name in ("icon-192.png", "icon-512.png", "maskable-512.png"):
        assert (SHELL / "icons" / name).is_file()
        assert (SHELL / "icons" / name).read_bytes().startswith(b"\x89PNG\r\n\x1a\n")


def test_index_html_has_the_shell_slots_and_no_external_resources() -> None:
    body = (SHELL / "index.html").read_text(encoding="utf-8")
    for required_id in (
        "brand-name",
        "tabs",
        "view-title",
        "view-count",
        "filters-slot",
        "list-slot",
        "detail-empty",
        "detail-empty-title",
        "detail-empty-body",
        "detail-body",
        "back-btn",
        "settings-dialog",
        "theme-select",
        "dev-panel",
        "dev-token",
        "dev-apply",
        "dev-clear",
        "toast-region",
    ):
        assert f'id="{required_id}"' in body, required_id
    assert 'rel="manifest" href="manifest.webmanifest"' in body
    assert '<script type="module" src="app.js"></script>' in body
    assert 'src="http' not in body
    assert 'href="http' not in body
    assert "innerHTML" not in body
    assert not re.search(r"\son[a-z]+\s*=", body, re.I), "inline event handlers are forbidden"
    assert "<style" not in body.lower()
    assert "style=" not in body.lower()


def test_shell_and_example_pack_stay_zero_cdn_text_only_and_private_free() -> None:
    files = [SHELL / name for name in RULES["shellFiles"] + [RULES["swTemplate"]]]
    files += [
        SHELL / "version.json",
        PACK / "pack.json",
        PACK / "modules" / "updates.js",
    ]
    forbidden = [term.lower() for term in RULES["forbiddenIdentifiers"]]
    for path in files:
        text = path.read_text(encoding="utf-8")
        lowered = text.lower()
        for term in forbidden:
            assert term not in lowered, f"{path.relative_to(PROJECT)} contains a private identifier"
        assert "http://" not in lowered, path.name
        assert "https://" not in lowered, path.name
        for marker in ('src="//', "src='//", 'href="//', "href='//"):
            assert marker not in lowered, path.name
        assert "@import" not in lowered, path.name

    js_files = [SHELL / name for name in RULES["shellFiles"] if name.endswith(".js")]
    js_files += [SHELL / RULES["swTemplate"], PACK / "modules" / "updates.js"]
    for path in js_files:
        text = path.read_text(encoding="utf-8")
        assert ".innerHTML" not in text, path.name
        assert ".outerHTML" not in text, path.name
        assert "insertAdjacentHTML" not in text, path.name
        assert "document.write" not in text, path.name
        assert "eval(" not in text, path.name
        assert "new Function" not in text, path.name


def test_service_worker_template_contract() -> None:
    body = (SHELL / RULES["swTemplate"]).read_text(encoding="utf-8")
    for placeholder in (
        "__CACHE_VERSION__",
        "__APP_NAME__",
        "__PACK_ID__",
        "__PRECACHE_PATHS__",
    ):
        assert placeholder in body
    assert 'cache: "reload"' in body
    assert "cache.addAll(PRECACHE)" in body
    assert "cache.addAll(PRECACHE_PATHS)" not in body
    assert "const PRECACHE = PRECACHE_PATHS.map" in body
    assert 'pathname.startsWith("/v1/")' in body
    assert 'pathname.startsWith("/healthz")' in body
    assert 'request.mode === "navigate" && url.pathname.startsWith("/app/")' in body
    assert "if (response.ok)" in body
    assert 'await cache.put("/app/", copy)' in body
    assert "notificationclick" in body
    assert "safeDeepLink" in body
    version = json.loads((SHELL / RULES["versionFile"]).read_text(encoding="utf-8"))
    assert re.match(r"^[a-z0-9][a-z0-9-]*$", version["shell"])


def test_example_pack_manifest_is_niche_free_and_valid() -> None:
    pack_raw = json.loads((PACK / "pack.json").read_text(encoding="utf-8"))
    validated = build_client.validate_pack(pack_raw, PACK, RULES)
    assert validated["id"] == "example"
    assert [module["id"] for module in validated["enabledModules"]] == ["updates"]
    assert set(pack_raw) >= {
        "brand",
        "auth",
        "modules",
        "sources",
        "taxonomy",
        "prompts",
        "ranking",
        "policy",
        "notifications",
    }
    assert sorted(
        path.relative_to(PACK).as_posix() for path in PACK.rglob("*") if path.is_file()
    ) == [
        "modules/updates.js",
        "pack.json",
    ]
