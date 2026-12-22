# Testing

Authoritative commands and coverage map for the portal shell. Python tooling
uses the standard library plus pytest; JS tests use the Node built-in test
runner with a tiny local DOM fake (no npm dependencies).

## Quick commands

| Goal | Command |
| --- | --- |
| Python suite | `py -m pytest -q` |
| JS suite | `node --test "tests/js/*.test.mjs"` |
| Syntax check one JS file | `node --check shell\app.js` |
| Lint (when ruff is available) | `py -m ruff check .` and `py -m ruff format --check .` |
| Build the example client | `py tools\build_client.py --pack packs\example --out dist\example` |
| Preview the built client | `py tools\serve.py --dist dist\example --port 8099 --demo` |

Expected current baseline (2026-12-22): **37 Python tests passed**, **22 Node
tests passed**. No database, network, or GUI dependency is required. CI runs the
Python lint checks, JS syntax checks, both suites, and the example client build.

## What each layer proves

| Touched | Run at minimum |
| --- | --- |
| `shell/*.js`, `shell/index.html`, `shell/app.css` | `py -m pytest -q`, `node --test "tests/js/*.test.mjs"`, `node --check` on changed JS |
| `shell/registry.js`, `shell/safe.js`, `shell/transport.js` | `tests/js/registry.test.mjs`, `tests/js/safe.test.mjs`, `tests/js/transport.test.mjs` |
| `shell/shell.js`, `shell/prefs.js`, module lifecycle | `tests/js/shell.test.mjs` |
| `packs/example/**`, `tools/build_client.py`, `tools/packaging_rules.json` | `tests/test_shell_static.py`, `tests/test_build_packaging.py` |
| `tools/serve.py` | `tests/test_demo_server.py` |
| `shell/sw.template.js`, `shell/version.json` | `tests/test_shell_static.py`, build test |
| Docs only | link/format check; no suites required |

## Behavioral coverage highlights

- **Safe rendering:** hostile text/markup stays text; raw HTML props are
  ignored; `javascript:`/`data:`/credential URLs and relative URLs are rejected;
  string event handlers are never bound as code.
- **Module registry:** disabled modules are excluded; missing/duplicate
  definitions fail closed; unknown capabilities/slots/lifecycle hooks and
  undeclared/invalid `/v1/*` paths are rejected; valid modules still register
  alongside errors.
- **Transport/auth:** path validation rejects absolute, protocol-relative,
  traversal, whitespace/control, fragment, and non-`/v1/` paths before fetch;
  loopback persistence vs session-only remote storage; blocked storage
  tolerates reads/writes; ETag/304, 204, JSON body, error detail list/string,
  invalid JSON.
- **Shell lifecycle:** brand/session/boot/list/detail; selecting an item keeps
  list scroll position; filter change persists preference and refreshes;
  stale list responses are ignored; tab switching clears selection and calls
  lifecycle hooks; session loss resets modules and shows sign-in; detail load
  error card; empty pack state; mobile back button and deep-link selection.
- **Packaging:** exact allowlist output; generated manifest/SW fields; disabled
  and unreferenced files are never copied; pack icon override; invalid manifest
  mutations fail; forbidden private identifiers and external URLs fail; private
  pack root rejected; output cannot overwrite shell/pack; unrelated existing
  directories and files are refused while empty, marked, and `dist/` output
  directories are replaced.
- **Preview server:** security headers/CSP, no-cache HTML/JS/manifest, static
  traversal rejected, demo fixture sorting/pagination/detail/404, non-demo mode
  returns 404 for `/v1/*`, and non-loopback `--host` values are rejected.

## Manual checks

1. Build and run the preview server with `--demo`; open
   `http://127.0.0.1:8099/app/` in a browser.
2. Click a list row, confirm the detail view appears without the list jumping;
   switch sort and confirm the refresh; switch theme in Settings.
3. Use DevTools Application → Service Workers/Manifest on loopback to confirm
   the generated version is `portal-shell-v2-example-1.0.0` and the manifest
   matches `packs/example/pack.json`.
4. Installed-PWA behavior (install prompt, offline reload, push notification
   click) still needs a real browser/device pass; Node tests only cover the
   template/build contract.

## Limitations

- No live backend is included; the demo fixture is dev-only and never packaged.
- The JS tests use a minimal fake DOM (`tests/js/fake_dom.mjs`) rather than a
  full browser; layout/CSS behavior still needs a headless/real browser pass
  when visual changes ship.
- If `ruff` is not installed in the host Python, run it from an environment that
  has it or create the project virtualenv and install `requirements-dev.txt`.
