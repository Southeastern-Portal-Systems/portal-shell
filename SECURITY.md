# Security Policy

## Supported versions

Security fixes target the current `main` branch and the latest public release (`v0.1.0`).

## Reporting a vulnerability

Please do **not** open a public issue containing exploit details, real credentials, private
pack content, or customer data.

Use GitHub's private vulnerability reporting / security advisory feature for this
repository when available. If it is not available, open a minimal public issue asking for
a private reporting channel without technical details, payloads, or sensitive paths.

A useful report includes:

- A concise description of the issue and affected component.
- The impact and the preconditions required to trigger it.
- A minimal reproduction using synthetic packs or temporary directories.
- Any relevant version/commit identifier and environment details.

Never attach real `.env` files, API keys, customer data, or private pack files. Replace
sensitive values with clearly synthetic placeholders.

## In scope

- Allowlist or private-pack boundary bypasses in `tools/build_client.py`, including
  forbidden-identifier/external-URL scan bypasses, path traversal, and unsafe output
  directory handling.
- Safe-rendering or URL-validation bypasses in `shell/safe.js` or module `ctx` helpers,
  including raw HTML insertion, unsafe link/image URLs, or event-handler injection.
- Module registry fail-open behavior, undeclared `/v1/*` API access, or shell-internal
  imports from pack modules.
- Transport or auth-storage issues: absolute/cross-origin requests, non-`/v1/*` paths,
  persistent dev tokens outside loopback, or leaked credentials.
- Service-worker caching of authenticated `/v1/*` responses, cross-origin requests, or
  non-`/app/` navigation responses, and unsafe push deep links.
- Preview server (`tools/serve.py`) path traversal, missing security headers/CSP, or
  binding beyond loopback.
- Secret leakage into build output, logs, or committed documentation.

## Out of scope

- Deployment backend authentication, authorization, persistence, or infrastructure
  security outside the shell's `/v1/*` client contract.
- Misconfiguration of a customer-owned deployment, reverse proxy, TLS termination, or
  deliberately modified bind/host settings.
- Private packs themselves or vulnerabilities that require access to private pack content.
- Reports that rely on real customer data or secrets rather than a synthetic reproduction.

## Safe testing

Use temporary directories, the generic `packs/example` pack, or synthetic fixture packs.
Do not point tests or preview builds at private packs, live customer data, or production
endpoints. Keep any proof-of-concept mutations inside a temporary directory and clean up
afterward.
