# Contributing to Examined Human

Contributions are welcome. Read [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), and [development](DEVELOPMENT.md) before changing code.

- Use the existing read models for read-only SQL and LoggerService for confirmed writes. Preserve the official schema, backups, WAL safeguards, and staged Markdown workflows.
- Keep changes focused and include regression tests using the canonical test schema; use fictional records, never a personal database, SQLite journals, vault settings, or private notes.
- Run npm ci on a clean checkout, then npm run check and npm run build. Verify the release artifacts with node scripts/check-release.mjs and node scripts/verify-analytics-worker.mjs.
- Test desktop and mobile behavior where relevant: keyboard navigation, touch scrolling, theme compatibility, date boundaries, and refresh without losing the user's place.
- Explain behavior changes, limitations and any remaining checks in a contribution. Do not publish a release or overwrite a live vault as part of an ordinary development change.
- Preserve MIT licensing and upstream and dependency attribution. See [community review](docs/COMMUNITY-REVIEW.md) and [release procedure](docs/RELEASING.md).

Use the repository's issue tracker for reproducible bug reports and proposed changes. Do not attach private EH data; synthetic forms and a disposable sample database are sufficient.
