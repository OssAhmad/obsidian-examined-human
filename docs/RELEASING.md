# Releasing

Before starting, read `docs/ARCHITECTURE.md` and [community review](COMMUNITY-REVIEW.md), confirm the working tree contains no database or `data.json`, and validate a representative database without printing private content.

1. Update the same semantic version (`x.y.z`) in `manifest.json`, `package.json`, `package-lock.json`, and `versions.json`.
2. Add release notes to `CHANGELOG.md`.
3. Run `npm run validate:database -- C:\path\to\representative\EH.db`.
4. On a clean checkout, run `npm ci`, `npm run release:check`, and `node scripts/verify-analytics-worker.mjs`.
5. Install `main.js`, `manifest.json`, and `styles.css` into a development vault and smoke-test settings, connection, scrolling, zoom, overlaps, details, colors, and warnings.
6. Commit and push the reviewed changes to the default branch.
7. Create and push a GitHub Release tag whose name exactly matches `manifest.json` (no `v` prefix). Pushing a matching tag (or running `.github/workflows/release-artifacts.yml` manually) runs the pinned CI build, attests build provenance for `main.js`, `manifest.json`, and `styles.css`, and uploads the exact verified artifact set.
8. Attach the attested `main.js`, `manifest.json`, and `styles.css` from the matching CI run to the GitHub Release (never build separately on a dirty working tree, and never attach `data.json` or a database). Verify the attached artifacts against the matching workflow and attestations with `gh attestation verify`.

For the owner's test vault, deploy only `main.js`, `manifest.json`, and `styles.css` from this checkout to `C:\Users\Azimi\ossaFiles\vaults\ossaWaxVault\.obsidian\plugins\examined-human`. Verify artifact hashes after copying and verify that the existing plugin `data.json` is unchanged. Python is a maintenance-tool dependency only; the plugin runtime has no Python dependency.

Examined Human already has a Community directory listing. New versions are distributed from matching GitHub Releases. Review the current official submission requirements and developer policies before publishing; a local build or release check is not a directory review or approval.
