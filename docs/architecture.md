# Architecture

How the vanilla portal shell is put together and where the boundaries are.

## Runtime shape

Zero-dependency ES modules, static CSS, and a generated service worker,
served from `/app/` in the client deployment.

```text
index.html + app.css
      |
      v
  app.js  --fetch--> ./pack.json
      |                  |
      |                  +--> brand/auth/module allowlist
      +--dynamic import--> ./modules/<enabled>.js
      |
      v
 registry.js (validate + capability limits, fail closed)
      |
      v
 shell.js <-- transport.js <-- same-origin /v1/* + auth headers
      |
      +--> shell slots: tabs, filters, list, detail, status/toasts, settings
      +--> pack module ctx: safe DOM, api, prefs, state, lifecycle hooks
```

The shell is niche-free: it knows about lists, detail panes, sessions, and
generic module slots, never about a vertical's vocabulary or data rules. The
pack supplies brand, auth header names, enabled modules, and module entries.

## Module map

| Path | Responsibility | Owning tests |
| --- | --- | --- |
| `shell/index.html` | Niche-free chrome and slot IDs; no inline scripts/handlers/styles | `tests/test_shell_static.py` |
| `shell/app.css` | Graphite/teal tokens, dark/light themes, responsive rail/detail layout | `tests/test_shell_static.py` |
| `shell/app.js` | Pack loader, guarded module importer, SW registration, boot entry | `tests/test_shell_static.py` |
| `shell/shell.js` | Tabs, session bootstrap, filters/list/detail lifecycle, scroll preservation, stale-response guards, settings/dev panel, install prompt, status/toasts | `tests/js/shell.test.mjs` |
| `shell/registry.js` | Module contract validation, allowed capability subset, duplicate/missing fail-closed, nav order | `tests/js/registry.test.mjs` |
| `shell/safe.js` | Text-only `el`, safe attribute/URL validation, clear/setText | `tests/js/safe.test.mjs` |
| `shell/transport.js` | Relative `/v1/*` validation, same-origin fetch, auth headers, ETag/304, JSON errors, loopback dev-auth store | `tests/js/transport.test.mjs` |
| `shell/prefs.js` | Namespaced UI preferences with blocked-storage fallback | `tests/js/shell.test.mjs` |
| `shell/sw.template.js` | Precache with `cache: "reload"`, network-only `/v1/*`, guarded `/app/` navigation caching, push deep-link validation | `tests/test_shell_static.py`, `tests/test_build_packaging.py` |
| `shell/version.json` | Shell cache version component | `tests/test_shell_static.py` |
| `packs/example/pack.json` | Example pack manifest: brand, auth, enabled module, pack declarations | `tests/test_shell_static.py`, `tests/test_build_packaging.py` |
| `packs/example/modules/updates.js` | Example niche-free list/filter/detail module | `tests/js/registry.test.mjs`, `tests/js/shell.test.mjs` |
| `tools/build_client.py` | Manifest validation, allowlist copy, manifest/SW generation, private/zero-CDN scan | `tests/test_build_packaging.py` |
| `tools/packaging_rules.json` | Shell allowlist, capabilities, private roots, forbidden identifiers | `tests/test_build_packaging.py`, `tests/test_shell_static.py` |
| `tools/serve.py` | Dev-only preview server with security headers and optional demo `/v1/items` fixture | `tests/test_demo_server.py` |
| `tools/make_icons.py` | Stdlib placeholder icon generator | `tests/test_shell_static.py` (PNG checks) |

## Shell lifecycle

1. `app.js` fetches `pack.json`, imports only enabled, path-safe module entries,
   and passes definitions to `buildRegistry`.
2. `createShell` renders module tabs and bootstraps `/v1/whoami` through the
   transport. A 401 shows the sign-in state (dev token panel only on loopback);
   other errors show an offline/session error.
3. Activating a module renders its filters slot, preserves list scroll, clears
   selection, runs lifecycle hooks, and loads the list once if signed in.
4. List loads use a per-module request id so stale responses cannot overwrite a
   newer filter/refresh result. Selecting an item preserves list scroll and
   loads/detail-renders through the module's detail slot with its own request
   guard.
5. Losing the session resets every module slice, calls `reset` hooks, clears
   detail selection, and returns the list to the sign-in state.
6. `?tab=<module>&item=<id>` opens a module/item for notification deep links.
7. `safeUrl` only allows `http:`/`https:` URLs without credentials; `el` inserts
   text only and ignores raw HTML props.

## Pack manifest and build boundary

`pack.json` declares `schemaVersion`, `id`, `version`, `brand`, `auth`,
`modules`, and the pipeline-facing sections (`sources`, `taxonomy`, `prompts`,
`ranking`, `policy`, `notifications`). `tools/build_client.py` validates these
before copying anything. Build output is:

- allowlisted `shellFiles` only (no tools, tests, docs, templates, version file)
- only enabled module entries (path-safe under `modules/`)
- manifest icons, preferring a pack-local `icons/*.png` override
- `pack.json` verbatim
- generated `manifest.webmanifest` from `brand`
- generated `sw.js` with cache version
  `<shellVersion>-<packId>-<packVersion>`, complete precache list, brand fallback
  name, and pack id

The build fails on private pack roots (`packs/private/`), forbidden private
identifiers, external URLs, missing/invalid manifest fields, traversal paths,
missing module entries, and unsafe output locations. Existing output directories
outside `dist/` are replaced only when empty or marked as portal-shell build
output; unrelated directories and files are refused. `dist/` is local output and
never committed.

## Not yet built

- Backend pipeline/API implementation and MySQL/Postgres schema.
- Additional module slots (settings/strips/actions) once a real second niche
  needs them, each added with a fake-module test.
- A real non-example niche pack and client handoff rehearsal.
