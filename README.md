# Portal Shell

A zero-dependency, niche-free PWA shell scaffold built in vanilla HTML, CSS,
and ES modules. It is the reusable front end for project-mode client portals:
one deployment per customer, configured by a **niche pack**, with no shared
builder infrastructure, no build framework, no CDN, and no third-party runtime
dependencies.

This project currently ships the shell plus one neutral `example` pack (an
`Updates` list/detail module). Backend pipeline endpoints are a separate
deliverable; the shell consumes `/v1/*` contracts and fails closed when they
are unavailable.

## Architecture

- **Niche-free shell:** `shell/` provides generic tabs, filters, list/detail
  slots, session handling, preferences, toasts, and a generated service worker.
  It contains no vertical vocabulary, prompts, source registries, customer
  data, or domain rules.
- **Pack-configured runtime:** `app.js` loads `pack.json`, imports only enabled
  module entries, and passes module definitions through the registry. A pack
  supplies brand, auth header names, enabled modules, and pipeline-facing
  declarations.
- **Vanilla modules:** pack modules use only the `ctx` contract and declared
  `/v1/*` endpoints. They do not import shell internals or use absolute origins.
- **Static deployment:** `tools/build_client.py` emits an allowlisted static
  bundle (`index.html`, CSS, ES modules, icons, `pack.json`, generated
  `manifest.webmanifest`, and a versioned `sw.js`) that is served from `/app/`
  in the customer's own deployment.

See `docs/architecture.md` for the full module map and lifecycle.

## Quick start

Requires Python 3.12+ for the build/preview tools and Node 20+ for the JS tests.
On Windows, use `py` in place of `python` if that is how Python is installed.

```bash
python tools/make_icons.py                                  # regenerate placeholder icons (optional)
python tools/build_client.py --pack packs/example --out dist/example
python tools/serve.py --dist dist/example --port 8099 --demo
```

Open `http://127.0.0.1:8099/app/`. `--demo` exposes a generic `/v1/items`
fixture from `tools/serve.py` for local preview only; it is never copied into
the built bundle. Without `--demo`, the preview server returns 404 for `/v1/*`
so missing backend routes are visible.

## Security boundaries

- **Fail-closed module registry:** module definitions are validated before use.
  Unknown or unallowed capabilities, slots, lifecycle hooks, duplicate or
  missing definitions, and undeclared or invalid `/v1/*` API paths are
  rejected; invalid modules are excluded with a reported error while the shell
  still boots.
- **Text-only DOM helpers:** untrusted values render through `textContent` and
  `ctx.el`; raw HTML props and markup assignments are ignored or disallowed.
  Link and image URLs are validated by `safeUrl` (http/https only, no embedded
  credentials), and string event handlers are never bound as code.
- **Allowlist packaging:** only shell files listed in
  `tools/packaging_rules.json` and enabled module entries explicitly listed in
  the pack manifest are copied into `dist/`. Paths under `packs/private/` are
  rejected, and build output is scanned for forbidden identifiers and external
  URLs before being written.
- **Same-origin transport and auth:** the transport accepts only relative
  `/v1/*` paths, stores persistent dev tokens only on loopback, and leaves
  server-side enforcement to the deployment backend. Authenticated `/v1/*`
  responses are network-only in the service worker.
- **Customer-owned deployments:** single-tenant deployments own their domain,
  auth, secrets, database, runtime, network, provider keys, and backups. No
  client routes through shared builder accounts or services.

## Tests and checks

```bash
python -m pip install -r requirements-dev.txt
python -m pytest -q
node --test "tests/js/*.test.mjs"
```

`python -m pytest` covers static shell contracts, build/packaging rules, the
private-pack denylist, and the preview server. The Node tests cover safe DOM
rendering/URL validation, module registry fail-closed behavior, transport/auth
handling, and shell lifecycle behavior (list/detail, scroll preservation,
stale-response guards, filters/preferences, tab cleanup, sign-in states, deep
links). No npm install or third-party JS dependency is required.

Optional lint checks (when Ruff is installed, included in
`requirements-dev.txt`):

```bash
python -m ruff check .
python -m ruff format --check .
```

See `docs/testing.md` for the coverage map and manual checks.

## Layout

| Path | Responsibility |
| --- | --- |
| `shell/index.html` | Niche-free chrome and shell slots |
| `shell/app.css` | Design tokens and shell layout (dark/light) |
| `shell/app.js` | Pack loading, module import, transport/session boot, SW registration |
| `shell/shell.js` | Shell lifecycle: tabs, list/detail, selection, scroll, stale guards, settings, status, toasts |
| `shell/registry.js` | Module validation and capability allowlist; fail-closed registry |
| `shell/safe.js` | Safe DOM primitives (`el` text-only) and URL allowlist |
| `shell/transport.js` | Same-origin `/v1/*` transport, ETag/304, JSON errors, loopback dev auth |
| `shell/prefs.js` | Namespaced failure-tolerant UI preference storage |
| `shell/sw.template.js` | Service-worker template; build injects cache version, precache list, brand |
| `shell/version.json` | Shell cache version component; bump on every shipped UI change |
| `shell/icons/` | Neutral placeholder PNG icons |
| `packs/example/` | Example niche pack: manifest + one generic module |
| `tools/build_client.py` | Allowlist packager, manifest/SW generator, private-identifier and zero-CDN scan |
| `tools/packaging_rules.json` | Shell allowlist, allowed capabilities, private roots, forbidden identifiers |
| `tools/serve.py` | Local preview server (dev-only) |
| `tests/` | Python and Node contract/behavior suites |

## Module contract

Each module is a default-exported object validated by `shell/registry.js`
before the shell uses it. Invalid or missing definitions are excluded with a
reported error; the shell still boots.

| Field | Purpose |
| --- | --- |
| `id` | Stable kebab/snake identifier matching the pack manifest entry |
| `label` | Provided by the pack manifest; shell uses `config.label` |
| `capabilities` | Subset of `nav`, `filters`, `list`, `detail`, `refresh`, and limited by the manifest entry |
| `api` | Relative `/v1/*` endpoints the module may call; `ctx.api` rejects undeclared paths |
| `state.namespace` | Preference namespace for the module's UI choices |
| `lifecycle` | Optional `onActivate`, `onDeactivate`, `reset` hooks |
| `tests` | Non-empty pointer to the owning tests |
| `slots.nav` | Required nav contribution (`order` optional) |
| `slots.list` | Required `load(ctx)` and `row(item, ctx)`, plus optional `title`/`emptyTitle`/`empty` |
| `slots.filters` | Optional `render(ctx)` contribution to the rail filter slot |
| `slots.detail` | Optional `load(item, ctx)` + `render(data, ctx)`, plus `emptyTitle`/`empty` |

`ctx` passed to module hooks provides `el`, `clear`, `safeUrl`, `chip`,
`toQuery`, `api`, `prefs`, `state`, `toast`, `say`, and `refresh` (plus
`cursor` during a list load). Modules return DOM nodes built through `ctx.el`;
untrusted values are text-only. They must not import shell internals or use
absolute origins.

## Pack manifest

`pack.json` is validated by `tools/build_client.py` before packaging and read
at runtime. It carries:

- `schemaVersion`, `id`, `version`
- `brand` — name, short name, title, description, theme/background colors,
  language/direction, categories, icons
- `auth` — loopback dev-token storage keys and header names
- `modules` — explicit allowlist with `enabled`, `label`, `entry`, and
  `capabilities`; disabled entries are not copied
- `sources`, `taxonomy`, `prompts`, `ranking`, `policy`, `notifications` —
  pack-level declarations consumed by the backend pipeline in a full build

Run `python tools/build_client.py --pack packs/<your-pack> --out dist/<client>`
to generate a client bundle: allowlisted shell files, only enabled module
entries, selected icons, generated `manifest.webmanifest`, and a versioned
`sw.js`. Build output is ignored by git and is not a source of truth.

## Private-pack boundary

Private packs are excluded structurally, not by convention:

- Only `shellFiles` in `tools/packaging_rules.json` and enabled module entries
  explicitly listed in the pack manifest are copied into `dist/`.
- Paths under `packs/private/` are rejected by the packager and ignored by git.
- The build scans output text for forbidden private identifiers and external
  URLs; a hit fails the build.
- Sample/demo data lives only in `tools/serve.py` and is never packaged.

Keep vertical-private prompts, sources, safety rules, and assets out of
`packs/example` and any client pack. If a private module later proves generically
useful, re-author a sanitized generic module.

## Current scope and next steps

- Supported slots: `nav`, `filters`, `list`, `detail`, `refresh`.
- No multi-tenant control plane, billing, or shared production services; each
  client bundle runs in the customer's own deployment and accounts.
- The backend pipeline/API implementation and a real first niche pack are the
  next build phases; the shell deliberately has no vertical assumptions.
