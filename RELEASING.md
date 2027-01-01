# Releasing

> **Shared release pipeline (current).** `.github/workflows/release.yml` is a
> thin caller of the reusable workflow in
> [`Stijnus/dsh-plugin-workflows`](https://github.com/Stijnus/dsh-plugin-workflows).
> A `v*` tag validates the tag, installs, typechecks/builds/tests, publishes to
> npm with provenance, creates the GitHub Release with the exact npm tarball and
> SHA-256, records the publish time in `market-index.json` (this repository and
> the suite index) and purges jsDelivr. **The market-index update is automatic**
> — no manual edit or commit is needed after npm confirms the version.
> `workflow_dispatch` is a dry run; set `sync_index=true` to refresh the indexes
> for an already published version. Trusted-publishing setup and the release
> steps below remain valid unless they mention a separate `github-release.yml`
> or a manual market-index update.

Releases start by pushing a `v*` tag; the shared release workflow tests the
commit, publishes it to npm with a provenance attestation, creates the GitHub
Release with the verified npm tarball and checksum, and records the publish
time in the market indexes.

## Trusted publishing

Configured for this repository; the `0.1.0` and `0.3.0` releases were published
through it. If you ever need to recreate the npm-side setup, add this repository
as a trusted publisher on the package's npm settings page
(<https://www.npmjs.com/package/dsh-workspace-status/settings>, signed in with
2FA), or from a terminal with an authenticated npm login:

```sh
npm trust github dsh-workspace-status \
  --repo Stijnus/dsh-workspace-status \
  --file release.yml \
  --allow-publish
```

- Provider: GitHub Actions
- Repository: `Stijnus/dsh-workspace-status`
- Workflow filename: `release.yml`
- Allowed action: `npm publish`
- Environment: none

The workflow authenticates with OIDC, so no npm token is stored in GitHub.
Because it runs `npm publish --provenance`, every version published this way
carries a SLSA provenance attestation (`https://slsa.dev/provenance/v1`).

## Checklist

1. Update `CHANGELOG.md` and `package.json` (`version`).
2. Run `npm test` and `npm pack --dry-run`.
3. Commit, then tag and push: `git tag v<version> && git push origin v<version>`.
4. Wait for the release workflow to verify the published version.
5. The workflow records the version and exact npm `publishTimestamp` in this
   repository's `market-index.json` and the suite index, then purges the jsDelivr
   copies. No manual index or GitHub Release step is needed; raw GitHub has no
   purge API, so a client reading over `raw.githubusercontent.com` may still
   wait out its short cache.
6. The workflow creates the GitHub Release with generated notes, the npm
   tarball and its `.sha256`.
7. Install the registry build over the dev copy when done:
   `dsh plugin --profile desktop add dsh-workspace-status@<version>`.

## Parallel sessions

More than one agent session can work in this checkout at the same time. The
0.3.5/0.3.6 pair shows how that goes wrong: one session tagged `v0.3.5` from a
tree that did not yet contain the other session's work, and the fork-marker
commit was first labelled 0.3.5 before being renamed to 0.3.6.

Rules for a shared checkout:

1. **Never tag a version that already exists on npm.** Check
   `npm view dsh-workspace-status versions` before `git tag`.
2. **Tag only from a tree that contains every pending feature.** Fetch, run
   `npm test`, and confirm `git status` is clean first.
3. **Claim the version here before tagging.** Append a line to the ledger
   below and commit it; whoever commits the claim first owns that number.
4. **Finish the bookkeeping in the same pass**: the tag workflow's npm publish,
   then the canonical `market-index.json` here, the live index in
   `dsh-composer-predictions/market-index.json`, and the GitHub release.

### Release claims

| Version | What shipped | Claimed by |
|---|---|---|
| 0.3.5 | Pinned-section status bar, work-on-later parking, theme-token fix | `lead` session |
| 0.3.6 | Fork marker: branch glyph, indent, parent tooltip (includes 0.3.5) | parallel session; publish and bookkeeping completed by `lead` |
| 0.3.7 | Park from the sidebar without pinning | `lead` session |
| 0.4.0 | Waiting for you / Active now / Recently done rails; removed the Later feature | `lead` session |
| 0.4.1 | Declare the package author so npm metadata matches the market listing | `lead` session |
| 0.4.2 | Allow DSH 0.3.0-rc.1 in the engine range (boot-gate widening) | `lead` session |
| 0.4.3 | DSH 0.3: status from the Session summary feeds, scrollable pinned rails, richer pinned-row status | `lead` session |
| 0.4.4 | Release workflow on Node 24 actions and a manual dry-run path | `lead` session |
| 0.5.0 | All-conversation notifications, compact status bar, rail quick actions, folder badges, Settings card, and DSH 0.3.0-rc.5 fixes | `antigravity` session |
| 0.5.1 | DSH 0.4.0-rc.1 support: colon `uiSession:sessionStatus` key and widened `engines.dsh` | `lead` session |
| 0.5.2 | Sidebar rail row height, gated grid-row placement, and pinned rows keeping their workspace | `lead` session |
| 0.5.3 | My Plugins Settings tab and right-rail Latest release version card | lead session |
| 0.5.4 | Version card reads the installed version on every request so a bumped linked checkout is not shown as update-available | lead session |

**Next free version: 0.5.5.** Claim it here before tagging.

The checks above are enforced, not remembered: `.githooks/pre-push` refuses a
pushed `v*` tag while the version already exists on npm or while `RELEASING.md`
lacks a claim row for it, and its message points back to this section. The hook
is versioned, and `npm run prepare` — run automatically by `npm install` and
`npm ci` in this repository — sets `core.hooksPath` to `.githooks`, so every
clone and every parallel session gets it. From a copy that never ran an install,
set it once by hand: `git config core.hooksPath .githooks`.
