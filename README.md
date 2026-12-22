# Portal Shell

**Zero-dependency, niche-free portal shell for single-tenant client portals.**

A PWA shell scaffold built in vanilla HTML, CSS, and ES modules. It is the reusable
front end for project-mode client portals: one deployment per customer, configured by a
**niche pack**, with no shared builder infrastructure, no build framework, no CDN, and no
third-party runtime dependencies.

This project currently ships the shell plus one neutral `example` pack (an `Updates`
list/detail module). Backend pipeline endpoints are a separate deliverable; the shell
consumes `/v1/*` contracts and fails closed when they are unavailable.

**For prospective clients:** this repository is a working proof of concept you can inspect
and run locally. It shows the front end, security posture, and packaging model of a custom
single-tenant client portal before a production build adds your branding, backend, and
data.

**At a glance:** Zero runtime dependencies · Vanilla HTML/CSS/ES modules · Python 3.12+
stdlib tooling · 37 Python + 22 Node tests · strict CSP · MIT license

**Status:** Public proof-of-concept release (`v0.1.0`). The shell, packaging boundary,
example pack, and test suites are complete. A production portal adds the customer-owned
backend/API, tailored content pack, and deployment.

![Portal Shell example detail view using the generic Updates pack and synthetic demo data](docs/images/shell-detail.png)

*The shell rendered from the generic `packs/example` Updates module through the local
`--demo` fixture. Synthetic demo data only; no customer data or private pack assets are
included.*

## What this gives a client portal

- **Branded, installable PWA:** your name, colors, icons, and copy, with an app manifest,
  generated service worker, and standalone install support.
- **Focused workflow:** responsive list/filter/detail views, saved UI preferences, dark and
  light themes, deep-linkable items, and clear sign-in/offline/error states.
- **Security defaults built in:** strict content security policy, text-only DOM rendering,
  validated links and images, and same-origin-only `/v1/*` API calls.
- **Customer-owned deployment:** no CDN, no third-party runtime dependencies, no shared
  builder accounts, and no vendor lock-in; the client owns the domain, backend, data, and
  secrets.
- **Pack-based extensibility:** add or tailor business modules against a small documented
  contract without coupling the shell to any one industry.

## What it demonstrates

- **Zero-dependency frontend:** vanilla ES modules, static CSS, and a generated service
  worker with strict CSP and no build framework, CDN, or third-party embeds.
- **Fail-closed module contract:** module definitions are validated before use; unknown
  capabilities, slots, lifecycle hooks, duplicate/missing definitions, and undeclared
  `/v1/*` paths are rejected while the shell still boots.
- **Text-only safe rendering:** untrusted values render through `textContent`/`ctx.el`;
  raw HTML props and markup assignments are ignored or disallowed, and link/image URLs
  are validated by `safeUrl`.
- **Structural private-pack boundary:** only allowlisted shell files and explicitly enabled
  module entries are packaged; private pack roots are rejected and output is scanned for
  forbidden identifiers and external URLs.
- **Customer-owned deployment shape:** single-tenant bundles served from `/app/` in the
  customer's own deployment, with no shared builder control plane or accounts.
- **Synthetic-only verification:** Python `pytest` and Node built-in test runner suites use
  temporary bundles, a fake DOM, and the dev-only preview fixture; no live backend,
  database, or real customer data is required.

## Verify in 60 seconds

Requires Python 3.12+ for the build/preview tools and Node 20+ for the JS tests. On Windows,
use `py` in place of `python` if that is how Python is installed.

```bash
python -m pip install -r requirements-dev.txt
python -m pytest -q
node --test "tests/js/*.test.mjs"
python tools/build_client.py --pack packs/example --out dist/example
python tools/serve.py --dist dist/example --port 8099 --demo
```

Expected: `37 passed`, `22` passing Node tests, and a build line ending with
`cache portal-shell-v2-example-1.0.0, modules: updates`. Then open
`http://127.0.0.1:8099/app/` to preview the shell. No `npm install` is required.

`--demo` exposes a generic `/v1/items` fixture from `tools/serve.py` for local preview
only; it is never copied into the built bundle. Without `--demo`, the preview server
returns 404 for `/v1/*` so missing backend routes are visible. The preview server only
binds to loopback addresses.

## Architecture

- **Niche-free shell:** `shell/` provides generic tabs, filters, list/detail slots, session
  handling, preferences, toasts, and a generated service worker. It contains no vertical
  vocabulary, prompts, source registries, customer data, or domain rules.
- **Pack-configured runtime:** `app.js` loads `pack.json`, imports only enabled module
  entries, and passes module definitions through the registry. A pack supplies brand, auth
  header names, enabled modules, and pipeline-facing declarations.
- **Vanilla modules:** pack modules use only the `ctx` contract and declared `/v1/*`
  endpoints. They do not import shell internals or use absolute origins.
- **Static deployment:** `tools/build_client.py` emits an allowlisted static bundle
  (`index.html`, CSS, ES modules, icons, `pack.json`, generated `manifest.webmanifest`, and
  a versioned `sw.js`) that is served from `/app/` in the customer's own deployment.

See `docs/architecture.md` for the full module map and lifecycle.

## Security boundaries

- **Fail-closed module registry:** module definitions are validated before use. Unknown or
  unallowed capabilities, slots, lifecycle hooks, duplicate or missing definitions, and
  undeclared or invalid `/v1/*` API paths are rejected; invalid modules are excluded with a
  reported error while the shell still boots.
- **Text-only DOM helpers:** untrusted values render through `textContent` and `ctx.el`;
  raw HTML props and markup assignments are ignored or disallowed. Link and image URLs are
  validated by `safeUrl` (http/https only, no embedded credentials), and string event
  handlers are never bound as code.
- **Allowlist packaging:** only shell files listed in `tools/packaging_rules.json` and
  enabled module entries explicitly listed in the pack manifest are copied into `dist/`.
  Paths under `packs/private/` are rejected, and build output is scanned for forbidden
  identifiers and external URLs before being written. Existing output directories outside
  `dist/` are replaced only when empty or marked as portal-shell build output; unrelated
  directories and files are refused.
- **Same-origin transport and auth:** the transport accepts only relative `/v1/*` paths,
  stores persistent dev tokens only on loopback, and leaves server-side enforcement to the
  deployment backend. Authenticated `/v1/*` responses are network-only in the service
  worker; only successful `/app/` navigation responses update the app-shell cache.
- **Customer-owned deployments:** single-tenant deployments own their domain, auth,
  secrets, database, runtime, network, provider keys, and backups. No client routes through
  shared builder accounts or services.

Security reports: see `SECURITY.md`.

## Tests and checks

```bash
python -m pip install -r requirements-dev.txt
python -m pytest -q
node --test "tests/js/*.test.mjs"
python -m ruff check .
python -m ruff format --check .
```

The Python suite covers static shell contracts, build/packaging rules, the private-pack
denylist, output-directory safety, and the preview server. The Node tests cover safe DOM
rendering/URL validation, module registry fail-closed behavior, transport/auth handling,
and shell lifecycle behavior (list/detail, scroll preservation, stale-response guards,
filters/preferences, tab cleanup, sign-in states, deep links). No npm install or
third-party JS dependency is required.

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
| `tools/serve.py` | Local loopback preview server (dev-only) |
| `tests/` | Python and Node contract/behavior suites |
| `docs/` | Architecture, testing map, and synthetic demo image |
| `SECURITY.md`, `CHANGELOG.md`, `LICENSE` | Security policy, release notes, MIT license |

## Module contract

Each module is a default-exported object validated by `shell/registry.js` before the shell
uses it. Invalid or missing definitions are excluded with a reported error; the shell still
boots.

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

`ctx` passed to module hooks provides `el`, `clear`, `safeUrl`, `chip`, `toQuery`, `api`,
`prefs`, `state`, `toast`, `say`, and `refresh` (plus `cursor` during a list load). Modules
return DOM nodes built through `ctx.el`; untrusted values are text-only. They must not
import shell internals or use absolute origins.

## Pack manifest

`pack.json` is validated by `tools/build_client.py` before packaging and read at runtime.
It carries:

- `schemaVersion`, `id`, `version`
- `brand` — name, short name, title, description, theme/background colors, language/direction,
  categories, icons
- `auth` — loopback dev-token storage keys and header names
- `modules` — explicit allowlist with `enabled`, `label`, `entry`, and `capabilities`;
  disabled entries are not copied
- `sources`, `taxonomy`, `prompts`, `ranking`, `policy`, `notifications` — pack-level
  declarations consumed by the backend pipeline in a full build

Run `python tools/build_client.py --pack packs/<your-pack> --out dist/<client>` to generate
a client bundle: allowlisted shell files, only enabled module entries, selected icons,
generated `manifest.webmanifest`, and a versioned `sw.js`. Build output is ignored by git
and is not a source of truth.

## Private-pack boundary

Private packs are excluded structurally, not by convention:

- Only `shellFiles` in `tools/packaging_rules.json` and enabled module entries explicitly
  listed in the pack manifest are copied into `dist/`.
- Paths under `packs/private/` are rejected by the packager and ignored by git.
- The build scans output text for forbidden private identifiers and external URLs; a hit
  fails the build.
- Sample/demo data lives only in `tools/serve.py` and is never packaged.

Keep vertical-private prompts, sources, safety rules, and assets out of `packs/example` and
any client pack. If a private module later proves generically useful, re-author a sanitized
generic module.

## Proof-of-concept scope and production path

This repository is the reusable front end proof of concept. It deliberately ships without
a live backend, real customer data, or a vertical-specific pack so it can be inspected and
run safely on a laptop.

**Included in this proof of concept**

- The niche-free shell, fail-closed module registry, safe DOM layer, same-origin transport,
  and generated service worker.
- The allowlist packager, private-pack boundary, output scanning, generic `packs/example`
  pack, and loopback preview server with a synthetic demo fixture.
- Python and Node test suites plus CI checks.

**Added in a production build**

- Customer-owned backend/API implementing the `/v1/*` contracts, authentication, database,
  and data ingestion, deployed with the client's own domain, accounts, secrets, and
  backups.
- Branding, icons, copy, and one or more tailored niche packs for the client's workflows.
- Deployment, monitoring, backups, onboarding, and handoff in the client's environment.

No multi-tenant control plane, billing, or shared production service is included; each
client bundle runs in the customer's own deployment and accounts. The shell deliberately
has no vertical assumptions.

## License

MIT © 2026 Southeastern Portal Systems, LLC. See `LICENSE`.
