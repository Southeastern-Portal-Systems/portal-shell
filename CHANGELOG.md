# Changelog

All notable changes to this project are documented here.

## [0.1.0] - 2026-12-22

Initial public release.

### Added

- Zero-dependency vanilla ES-module portal shell: niche-free tabs, filters,
  list/detail slots, session bootstrap, preferences, toasts, settings, and
  service-worker registration.
- Fail-closed module registry with capability/slot/lifecycle/API validation and
  a text-only safe DOM layer (`textContent`/`ctx.el`, `safeUrl` allowlist).
- Same-origin `/v1/*` transport with path validation, ETag/304 support, JSON
  errors, and loopback-only persistent dev tokens.
- Allowlist client packager with generated manifest/service worker, private-pack
  root rejection, and forbidden-identifier/external-URL output scanning.
- Generic `packs/example` pack with an `Updates` list/filter/detail module and
  dev-only preview server with optional synthetic `/v1/items` fixture.
- Python and Node contract/behavior suites, ignored local working artifacts, and
  a CI workflow with Python lint, JS syntax checks, tests, and example build.

### Security

- Hardened client build output replacement: existing directories outside
  `dist/` are replaced only when empty or marked as portal-shell build output;
  existing files and unrelated directories are refused.
- Service-worker navigation caching now requires `/app/` navigation paths and
  successful responses, and keeps cache writes inside the response lifecycle.
- Preview server host binding is restricted to loopback addresses.

### Documentation

- Public README with architecture, security boundaries, verification steps, and
  synthetic demo screenshot.
- Architecture and testing docs, security policy, MIT license, and changelog.
