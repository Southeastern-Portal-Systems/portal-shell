"""Local preview server for a built client bundle.

This is a development tool, never part of the packaged deployment. It serves
the built bundle under /app/ with shell security headers and, when --demo is
passed, a tiny generic /v1/items fixture so the shell can be exercised without
a backend.

    py tools/serve.py --dist dist/example --port 8099 --demo
"""

from __future__ import annotations

import argparse
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

SECURITY_HEADERS = {
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data:; connect-src 'self'; manifest-src 'self'; "
        "worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Opener-Policy": "same-origin",
}

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
}

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}

DEMO_ITEMS = [
    {
        "id": "item-1",
        "title": "Quarterly schedule published",
        "category": "Schedule",
        "published_at": "2026-12-14T09:00:00Z",
        "summary": "The next planning cycle dates are available for review.",
        "body": "Review the dates and note any conflicts before the comment window closes.",
    },
    {
        "id": "item-2",
        "title": "Application window opens soon",
        "category": "Deadline",
        "published_at": "2026-12-13T15:30:00Z",
        "summary": "A short application window opens next week for interested groups.",
        "body": "Prepare your materials in advance; submissions close at the end of the window.",
    },
    {
        "id": "item-3",
        "title": "Resource guide updated",
        "category": "Guide",
        "published_at": "2026-12-12T12:00:00Z",
        "summary": "The reference guide now includes updated contacts and links.",
        "body": "The guide is maintained by the deployment operator and refreshed monthly.",
    },
    {
        "id": "item-4",
        "title": "Maintenance window completed",
        "category": "Notice",
        "published_at": "2026-12-11T18:00:00Z",
        "summary": "Scheduled maintenance finished early with no outstanding issues.",
        "body": "No action is required. The next maintenance window will be announced here.",
    },
]


def _json_bytes(payload: object) -> bytes:
    return json.dumps(payload).encode("utf-8")


def make_handler(dist_dir: Path, demo: bool) -> type[BaseHTTPRequestHandler]:
    dist_root = dist_dir.resolve()

    class Handler(BaseHTTPRequestHandler):
        server_version = "PortalShellPreview/1.0"

        def log_message(self, format: str, *args: object) -> None:  # noqa: A002
            # Keep preview logs quiet; no request query values are printed.
            return

        def _send(
            self, status: int, body: bytes, content_type: str, extra: dict[str, str] | None = None
        ) -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for key, value in SECURITY_HEADERS.items():
                self.send_header(key, value)
            if extra:
                for key, value in extra.items():
                    self.send_header(key, value)
            self.end_headers()
            self.wfile.write(body)

        def _json(self, status: int, payload: object) -> None:
            self._send(status, _json_bytes(payload), "application/json")

        def _redirect(self, location: str) -> None:
            self.send_response(307)
            self.send_header("Location", location)
            self.send_header("Content-Length", "0")
            for key, value in SECURITY_HEADERS.items():
                self.send_header(key, value)
            self.end_headers()

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            if parsed.path == "/":
                self._redirect("/app/")
                return
            if parsed.path == "/app":
                self._redirect("/app/")
                return
            if parsed.path.startswith("/v1/"):
                self._api(parsed.path, parsed.query)
                return
            if parsed.path == "/app/":
                self._file("index.html")
                return
            if parsed.path.startswith("/app/"):
                self._file(unquote(parsed.path[len("/app/") :]))
                return
            self._json(404, {"detail": "Not found"})

        def _file(self, relative: str) -> None:
            candidate = (dist_root / relative).resolve()
            if dist_root not in candidate.parents and candidate != dist_root:
                self._json(404, {"detail": "Not found"})
                return
            if not candidate.is_file():
                self._json(404, {"detail": "Not found"})
                return
            content_type = CONTENT_TYPES.get(candidate.suffix.lower())
            if content_type is None:
                content_type = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
            cache = (
                "no-cache"
                if candidate.suffix in {".html", ".js", ".webmanifest"}
                else "public, max-age=3600"
            )
            self._send(200, candidate.read_bytes(), content_type, {"Cache-Control": cache})

        def _api(self, path: str, raw_query: str) -> None:
            if not demo:
                self._json(404, {"detail": "Demo API disabled"})
                return
            if path == "/v1/whoami":
                self._json(
                    200, {"display_name": "Preview user", "detail": "Local preview", "dev": True}
                )
                return
            if path == "/v1/items":
                params = parse_qs(raw_query)
                sort = params.get("sort", ["newest"])[0]
                try:
                    limit = int(params.get("limit", ["50"])[0])
                except ValueError:
                    limit = 50
                limit = max(1, min(limit, 50))
                try:
                    offset = int(params.get("cursor", ["0"])[0] or "0")
                except ValueError:
                    offset = 0
                offset = max(0, offset)
                items = sorted(
                    DEMO_ITEMS,
                    key=lambda item: item["published_at"],
                    reverse=sort != "oldest",
                )
                page = items[offset : offset + limit]
                next_cursor = str(offset + limit) if offset + limit < len(items) else None
                self._json(200, {"items": page, "next_cursor": next_cursor})
                return
            if path.startswith("/v1/items/"):
                item_id = unquote(path[len("/v1/items/") :])
                for item in DEMO_ITEMS:
                    if item["id"] == item_id:
                        self._json(200, item)
                        return
                self._json(404, {"detail": "Item not found"})
                return
            self._json(404, {"detail": "Not found"})

    return Handler


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Serve a built portal shell bundle")
    parser.add_argument(
        "--dist", required=True, help="built client directory (contains index.html)"
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument(
        "--demo", action="store_true", help="provide a generic /v1/items demo fixture"
    )
    args = parser.parse_args(argv)
    if args.host not in LOOPBACK_HOSTS:
        raise SystemExit(f"--host must be a loopback address ({', '.join(sorted(LOOPBACK_HOSTS))})")
    dist_dir = Path(args.dist).resolve()
    if not (dist_dir / "index.html").is_file():
        raise SystemExit(f"dist directory has no index.html: {dist_dir}")
    server = ThreadingHTTPServer((args.host, args.port), make_handler(dist_dir, args.demo))
    print(f"serving {dist_dir} at http://{args.host}:{args.port}/app/ (demo={args.demo})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
