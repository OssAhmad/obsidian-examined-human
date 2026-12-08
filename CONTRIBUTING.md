# Contributing to Examined Human

Contributions are welcome. Read [AGENTS.md](AGENTS.md), [architecture](docs/ARCHITECTURE.md), and [development](DEVELOPMENT.md) before changing code.

- Use the existing read models for read-only SQL and LoggerService for confirmed writes. Preserve the official schema, backups, WAL safeguards, and the distinction between confirmed Command Center writes and draft Markdown staging.
- Keep changes focused and include regression tests using the canonical test schema; use fictional records, never a personal database, SQLite journals, vault settings, or private notes.
- Run `npm ci` on a clean checkout, then `npm run check` and `npm run build`. For release verification, see [the release checklist](docs/RELEASING.md).
- Test desktop and mobile behavior where relevant: keyboard navigation, touch scrolling, theme compatibility, date boundaries, and refresh without losing the user's place.
- Explain behavior changes, limitations and any remaining checks in a contribution. Do not publish a release or overwrite a live vault as part of an ordinary development change.
- Preserve MIT licensing and upstream and dependency attribution. See [community review](docs/COMMUNITY-REVIEW.md) and [release procedure](docs/RELEASING.md).

Use the issue tracker for reproducible bug reports or proposals. The [project Kanban](<Examined Human Plugin Kanban.md>) tracks existing EH cards; cite a matching card ID in your contribution. Do not attach private EH data; synthetic forms and a disposable sample database are sufficient.
