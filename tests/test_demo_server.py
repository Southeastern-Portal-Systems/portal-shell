"""Local preview server behavior: static shell headers and demo fixture API."""

from __future__ import annotations

import http.client
import json
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

import pytest

from tools import build_client, serve


def _request(port: int, path: str) -> tuple[int, dict[str, str], bytes]:
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
    connection.request("GET", path)
    response = connection.getresponse()
    body = response.read()
    headers = {key.lower(): value for key, value in response.getheaders()}
    connection.close()
    return response.status, headers, body


def _start(dist: Path, demo: bool) -> tuple[ThreadingHTTPServer, int]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), serve.make_handler(dist, demo))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, server.server_address[1]


def test_preview_server_serves_shell_with_headers_and_demo_api(tmp_path: Path) -> None:
    dist = tmp_path / "out"
    build_client.build_pack(Path(__file__).resolve().parents[1] / "packs" / "example", dist)
    server, port = _start(dist, demo=True)
    try:
        status, headers, _ = _request(port, "/")
        assert status == 307
        assert headers["location"] == "/app/"

        status, headers, body = _request(port, "/app/")
        assert status == 200
        assert headers["content-type"].startswith("text/html")
        assert "default-src 'self'" in headers["content-security-policy"]
        assert headers["x-content-type-options"] == "nosniff"
        assert headers["referrer-policy"] == "no-referrer"
        assert headers["cache-control"] == "no-cache"
        assert b"manifest.webmanifest" in body

        status, headers, body = _request(port, "/app/sw.js")
        assert status == 200
        assert "javascript" in headers["content-type"]
        assert headers["cache-control"] == "no-cache"
        assert b"portal-shell-v2-example-1.0.0" in body

        status, headers, _ = _request(port, "/app/manifest.webmanifest")
        assert status == 200
        assert "manifest+json" in headers["content-type"]

        status, _, _ = _request(port, "/app/../pack.json")
        assert status == 404
        status, _, _ = _request(port, "/app/..%2fpack.json")
        assert status == 404
        status, _, _ = _request(port, "/app/missing.js")
        assert status == 404

        status, headers, body = _request(port, "/v1/whoami")
        assert status == 200
        assert "application/json" in headers["content-type"]
        assert json.loads(body)["display_name"] == "Preview user"

        status, _, body = _request(port, "/v1/items?sort=oldest&limit=2")
        assert status == 200
        payload = json.loads(body)
        assert [item["id"] for item in payload["items"]] == ["item-4", "item-3"]
        assert payload["next_cursor"] == "2"

        status, _, body = _request(port, "/v1/items?sort=oldest&limit=2&cursor=2")
        assert status == 200
        assert [item["id"] for item in json.loads(body)["items"]] == ["item-2", "item-1"]

        status, _, body = _request(port, "/v1/items/item-1")
        assert status == 200
        assert json.loads(body)["title"] == "Quarterly schedule published"

        status, _, _ = _request(port, "/v1/items/missing")
        assert status == 404
        status, _, _ = _request(port, "/v1/unknown")
        assert status == 404
    finally:
        server.shutdown()
        server.server_close()


def test_preview_server_rejects_non_loopback_host_bindings(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="loopback"):
        serve.main(["--dist", str(tmp_path), "--host", "0.0.0.0"])
    with pytest.raises(SystemExit, match="loopback"):
        serve.main(["--dist", str(tmp_path), "--host", "192.168.1.10"])


def test_preview_server_without_demo_does_not_invent_api_data(tmp_path: Path) -> None:
    dist = tmp_path / "out"
    build_client.build_pack(Path(__file__).resolve().parents[1] / "packs" / "example", dist)
    server, port = _start(dist, demo=False)
    try:
        status, _, _ = _request(port, "/v1/whoami")
        assert status == 404
        status, _, body = _request(port, "/app/")
        assert status == 200
        assert b"app.js" in body
    finally:
        server.shutdown()
        server.server_close()
