# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## 0.5.4 — 2027-01-01

### Fixed

- **My Plugins → Latest release:** the Host version route now reads the installed
  `package.json` version on every request instead of the version captured when the
  Host module loaded, and a cached npm answer re-evaluates the status when that
  version changes. A version bump in a linked checkout — or a release published
  without reloading the plugin — no longer shows **Update available** for a copy
  that is already current.

## 0.5.3 — 2027-01-01

### Added

- **My Plugins Settings tab.** The Workspace Status settings card is also
  registered at `plugins.bundle.config` (key `dsh-workspace-status`), so
  **My Plugins → Workspace Status → Settings** shows the same live form and
  its overview renders a one-line summary. The native **Settings → General**
  card and the quiet star-suite link are unchanged.
- **Version card with Check again.** `plugins.bundle.settings` mounts a
  **Latest release** card in the plugin page's right-hand version rail, below
  the native Current version / Code source / Package name facts, via a
  `react-dom` portal into
  `[data-plugin-detail="dsh-workspace-status"] [data-package-info]` (the
  container is removed on unmount; nothing is duplicated in the main column).
  It reports up-to-date, update-available with a release link and linked-copy
  note, ahead, unpublished, unknown or unreachable, and refreshes with
  `?refresh=1`.
- **Host version route.** `GET /workspace-status/version` (owner-only,
  GET-only, 405 otherwise) asks the npm registry for the `latest` dist-tag via
  the standalone `lib/version-check.js` helper, falling back to
  `registry.npmmirror.com`, caching a successful answer for five minutes and
  bypassing the cache on refresh. `package.json` now publishes `lib`.
- **Localization and tests.** Added en/zh `summary` and `version*` strings to
  `client.js`, `locale/en.json` and `locale/zh.json`; added helper/route tests,
  client registration and rail/status/refresh UI tests, and updated the
  manifest and registration assertions.

## 0.5.2 — 2027-01-01

### Fixed

- **The sidebar rail no longer paints over the Workspaces header and rows on
  DeepSeek Harness 0.4.** The rail host (status bar, Waiting/Active/Recently
  done rails and Pinned) sits in the `.scrollArea` grid row above
  `_regionArea`. That row is now `max-content`, so it always takes the host's
  full height: `minmax(<2px spacer>, max-content)` only grows when the
  scroller has free vertical space, and in a populated sidebar (panel rows plus
  the Workspaces region already fill the viewport) it stayed at 2px, the host
  measured 0px and its content overflowed onto the list. An empty host keeps
  the native 2px gutter through its own `min-height`.
- **The rail host claims the sidebar grid cell only when its row patch is accepted.**
  `place()` re-reads the shipped four-track `grid-template-rows` on every run
  (releasing its own override first); when the template does not match (extra
  track, wider spacer) the host stays out of the DOM, the earlier patch is rolled
  back and the rail renders through the footer fallback with one console warning,
  instead of a row-3 host whose content would overflow onto the Workspaces list.
  A non-grid sidebar needs no cell: the host flows before the region.
- **Pinned conversations no longer leave an empty Workspaces group.** The tree
  lifts only the rows the Pinned section is actually showing, so a collapsed
  Pinned section or a collapsed pinned workspace group lifts nothing, and a
  workspace whose visible conversations are all pinned keeps its rows instead of
  opening to an empty group. `pinnedShownIds` and `liftablePinnedIds` in the
  client half compute the hide set from the pinned view state and the visible
  tree rows.

## 0.5.1 — 2026-12-29

### Fixed

- Support DeepSeek Harness 0.4.0-rc.1: `engines.dsh` now accepts
  `>=0.4.0-rc.1 <0.5.0-0`, and the client reads session status from the
  colon-form `uiSession:sessionStatus` service key.

## 0.5.0 — 2026-12-28

### Added

- **All-conversation notifications**: notifications now cover every conversation
  by default and can be scoped to **All**, **Pinned**, or **Off**, with
  per-event triggers for **Needs attention**, **Fails**, and **Finishes**.
  In-app notices render at the top of the sidebar portal even when nothing is
  pinned.
- **Always-available compact sidebar status bar**: a slim 28px bar above
  **Workspaces** displays live per-state counts (or `All clear` when idle)
  alongside one-click **All / Pinned** scope, bell, and sound controls.
- **Rail quick actions**: hover or focus any row in **Waiting for you**,
  **Active now**, or **Recently done** to **Pin / Unpin** directly; **Recently
  done** rows also offer one-click **Dismiss / Mark as read** via
  `uiSession.sessionStatus.mark(id, false)`.
- **Native Settings → General card**: a **Workspace Status** group card
  (`settings.general.group`) backed by a reactive preference store
  (`dsh-workspace-status/prefs/v1`, migrating legacy `notifications/v1`) to
  configure notification scope, triggers, chime, status bar visibility, which
  rails to show, the **Recently done** window (`15m` / `1h` / `4h` / `24h`),
  and workspace folder badges.
- **Multi-session workspace folder badges & tooltips**: workspaces with 2+
  active sessions display a tinted count micro-pill (`data-dsws-badge`) and a
  localized breakdown tooltip on the folder row; single-session workspaces keep
  the minimal dot/ring.
- **Failed completion state (`completionFailed`)**: unread failed turns on DSH
  0.3 render with `--dsw-alias-state-error-primary` across workspace folder
  marks (`waiting > running > error > done`), **Recently done**, **Pinned**
  rows/flags/status bar, and notification copy.

### Fixed

- **DSH 0.3 sidebar grid layout**: `attachPinnedHost` no longer freezes row 4
  (`.regionArea`) to a stale pixel height from `getComputedStyle`; it preserves
  `max-content` on DSH 0.3's scrolling grid (`minmax(0, 1fr)` on 0.2.2), uses
  `minmax(<spacer>, max-content)` for row 3, and restores `gridTemplateRows` on
  unmount.
- **Collapsed sidebar & cold-collapsed launches**: rail visibility now reads
  `SidebarRoot`'s `wide` prop and walks ancestors up to `.root` (`_collapsed`),
  and defers `data-scroll` / grid placement until expanded so launching
  collapsed no longer traps scroll or strands the host in the 4px gutter.
- **React Rules-of-Hooks safety on async hook arrival**: added
  `@deepseek-ai/dsh-client-ui-session-status` to `dsh.client.inject` and
  wrapped `WorkspaceStatus` in a hook-presence-keyed `WorkspaceStatusHost` so
  late root-hook providers never trigger a hook-order crash and slot abdication.
- **DSH 0.3 `side` sessions, external subagents & selection lineage**:
  excluded `origin: 'side'` from marks, rails, pinned, and branch rules;
  included `projectionsBySession[parentId].values.subagentCatalog` external
  subagents in running-agent detection; resolved `currentRowSessionId` by
  walking up `subagent`/`side` parents across all four surfaces.
- **Finish-time race, auto-expiry & live pinned timestamps**: recorded
  `watch.stoppedAt` on any `running: true → false` transition (even if
  `completionUnread` arrives on a later frame), kept render pure under
  StrictMode, added a one-shot expiry timer for the **Recently done** window,
  and added a 30s relative timestamp tick to `PinnedSection`.
- **Notifications, fork markers, live locale & settings polish**: fixed the
  bell toggle trapping users when OS permission stays `'default'`, avoided
  stale closures on concurrent sound toggles, guarded `branchCss` `::before`
  with `:not([class*="dropBefore"])`, synced fork tooltips on dynamically
  expanded groups and cleared them on unmount, added live
  `document.documentElement.lang` observation, synced `locale/*.json` parity,
  and dropped inline `borderBottom` from `StarSuiteSetting`.

## 0.4.4 — 2026-12-13

### Changed

- Release automation runs on Node 24 actions — `actions/checkout@v5` and
  `actions/setup-node@v5` — clearing the Node 20 deprecation on every workflow.
- The release workflow now accepts a manual dispatch that runs the full check
  set, reports whether the version is already on npm, and never publishes or
  purges.

## 0.4.3 — 2026-12-13

### Fixed

- **The Pinned section no longer traps the wheel on DSH 0.3.** That shell
  moved the whole sidebar column into one scroll area and mounts the rail host
  inside it. The section also opened its own capped scroller with
  `overscroll-behavior: contain`, so scrolling over the pinned rows stopped
  there and the Workspaces tree below could not be reached. When an ancestor
  already scrolls, the rails now flow inside that scroller (no second scroll
  region); on older layouts the capped scroller is unchanged.
- **Status works on DSH 0.3 again.** `useSessionStatus` was removed from the
  client; waiting and unread-completion marks silently disappeared, and with
  them the Waiting-for-you and Recently-done rails and pinned notifications.
  The plugin now folds the Session summary's `running`/`completed` bits and the
  new `useSessionPendingInteraction` map into the status shape its marks read.
- The grid-row adjustment that claims the sidebar spacer preserves the final
  track instead of forcing every row to `max-content`.

### Added

- Pinned rows name live work beside the title: **Running**, **N agents** (with
  the agent names in the tooltip), the waiting reason (**Approval**, **Plan
  review**, **Question**, **Waiting**) or **Finished**. Idle rows stay silent.
- Collapsed pinned workspace groups keep a compact status flag per live state,
  so an approval or a running agent is visible without expanding the group.
- The Pinned summary line now counts recently finished conversations as well as
  waiting and running ones.
- The selected conversation is highlighted from the Session feed's `current`
  id, not only from the legacy `retainedBy` hint.

## 0.4.2 — 2026-12-12

### Changed

- Widen the declared `dsh` compatibility range to `>=0.2.1-rc.2 <0.4.0-0` in
  `dsh.compatibility` and `engines`, so the plugin can load on DSH 0.3.0-rc.1.
  This relaxes the boot gate only; runtime behaviour on 0.3.0 is not claimed by
  this release.

## 0.4.1 — 2026-12-12

### Changed

- Declare the package author (`stijnus`) so the npm package metadata matches the
  plugin market listing.

## 0.4.0 — 2026-12-12

### Added

- **Waiting for you rail**: every conversation with a pending interaction —
  approval, plan review, question, or another wait — is listed at the top of
  the sidebar, oldest wait first, with its reason, Workspace and relative time.
  Pinned conversations are included so an approval is never missed.
- **Active now rail**: every conversation with a running turn or a running
  subagent is listed once above the browsing region, independent of which
  Workspace groups are collapsed and without pinning anything. Each row shows
  its live status mark, title, Workspace, running-agent count and relative
  activity time; clicking a row opens the conversation. The rail follows the
  status feed (no polling), remembers its collapse state, and hides itself when
  nothing is live.
- **Recently done rail**: turns that finished unread within the same one-hour
  notice window are listed under Active now, newest finish first, with the
  green done dot, title, Workspace and relative finish time. Opening a row
  clears it. A finish watched by this mount uses the observed stop time, so a
  long-running turn is not dated by its last prompt.

### Removed

- The **Later** / "mark for later" feature: the per-row bookmark control, the
  Later group, parking notes and the muted-notification behavior are gone. The
  pinned section is back to pinned conversations only, and pending work is
  surfaced by the new Waiting for you rail instead.

## [0.3.7] - 2026-12-05

### Added

- Park a conversation for later straight from the sidebar: every session row
  reveals a bookmark control on hover, and using it parks or unparks that
  conversation without pinning it first. The Pinned section now mounts for
  parked conversations on their own, so a deferred row stays reachable even
  when nothing is pinned.

## [0.3.6] - 2026-12-05

### Added

- Forked conversations are marked in the sidebar: a branch glyph, a 14px
  indent and a tooltip naming the parent, derived from the `parentId` the
  session feed already carries. The marker is additive CSS plus a `title`
  attribute on the row — row order, grouping and the shipped tree are
  untouched, so a fork still sits where its timestamp puts it.

## [0.3.5] - 2026-12-05

### Added

- A status bar under the Pinned header: one line summarising how many pinned
  conversations are waiting for you, running, or parked for later.
- "Work on later": park a conversation from its row with an optional one-line
  note, e.g. "waiting for reboot". Parked conversations leave their workspace
  group, collect under a **Later** heading in queue order, show their note, and
  can be unparked from that row.
- A parked conversation raises no in-app notice, chime or system banner while
  it stays parked, and unparking cannot replay the events it muted: the diff
  still advances while the row is quiet.

### Fixed

- The pinned group count referenced an invalid theme token
  (`--dsws-alias-label-tertiary`) and inherited its colour instead of the
  tertiary label colour.

## [0.3.4] - 2026-12-05

### Added

- When the shell no longer exposes the sidebar region the pinned section is
  portaled into, the section now renders inline in the sidebar footer and logs
  one console warning naming the fallback. A future layout change therefore
  looks wrong and stays reachable instead of looking like the feature was never
  installed.

## [0.3.3] - 2026-12-05

### Fixed

- The pinned section is visible again on DeepSeek Harness 0.2.2. The sidebar
  scroll area became a four-row CSS grid whose panel list and workspaces region
  claim explicit cells (2/2 and 4/2), so the injected section was auto-placed
  into the 4px gutter and rendered as an invisible sliver — pins looked like
  they did nothing and no notification could ever be raised. The host now
  claims the spacer row and widens it to its own height.

## [0.3.2] - 2026-10-28

### Changed

- Replaced the timed, one-time "star the suite" overlay prompt with a quiet,
  user-initiated star link in the plugin's own UI. It never interrupts or
  auto-opens; it links to the Stijnus DSH plugin suite on GitHub.

## [0.3.1] - 2026-10-28

### Added

- A one-time, dismissible "star the suite" prompt in the app overlay links to
  the five Stijnus plugin repositories. It shows at most once per browser and
  the whole suite shares the marker, so installing all five cannot stack five
  prompts.

## [0.3.0] - 2026-10-26

### Added

- Pinned-only notifications. The pinned section watches the live status of
  pinned conversations and notifies on transitions: a pinned conversation
  starts waiting for you (approval, plan review or question) or finishes
  unread. Running → idle with an unread completion fires once; repeated
  renders, kind changes and late unread states are deduplicated, and the
  first observation after a reload stays silent.
- Desktop/OS notifications when the window is in the background, plus in-app
  notices inside the pinned section so a focused window still surfaces the
  event. Clicking a row-shaped notice opens that pinned conversation; notices
  auto-dismiss after eight seconds or via the close button.
- A bell toggle in the pinned section header turns pinned notifications on or
  off and requests notification permission on first use; a speaker toggle
  enables an optional two-note chime. Both preferences persist in browser
  storage. The bell falls back to in-app notices when the OS blocks
  notifications, and enabling notifications shows a one-off test notice.
- Notifications are only emitted for transitions while the app is running;
  they are not external push and do not notify sessions outside the pin set.

## [0.2.0] - 2026-10-26

### Added

- Pinned conversations section above the Workspaces list. Pinned conversations
  are lifted out of the regular workspace groups and rendered per workspace
  with the shipped folder-header treatment, their live status dot, relative
  time, current-session highlight, group counts and a filled pin icon on every
  row. Clicking the pin unpins immediately.
- Section and group collapse state persisted in browser storage; the section
  caps its height and scrolls independently.
- The section is driven by the registry-global `pinnedSessionIds` Workspace
  feed, so pins survive restarts and stay in sync with the official browser;
  unpin uses `ctx.workspaces.unpinSession`, opening a row uses
  `ctx.uiWorkspace.openSession`.
- Pinned rows are hidden from the official grouped/flat tree with generated
  `display:none` rules; search-result rows are untouched.

### Changed

- Component now renders a React portal into a container inserted before the
  sidebar browsing region, in addition to the emitted row stylesheet. The
  official Workspace browser is still not replaced.
- The workspace-mark mount now always publishes the stylesheet and portal
  anchor, so pins added while mounted appear without a reload.

## [0.1.0] - 2026-10-25

### Added

- Workspace rows in the sidebar show a status mark aggregated from their
  sessions: amber dot while a session waits for the user (approval, plan
  review, answer), blue spinning ring while a session or subagent runs, green
  dot for a recently finished unread session (one-hour notice window).
- One mark per workspace with the shipped session-row precedence: waiting
  outranks running, which outranks the finished reminder.
- Hidden screen-reader description with per-state counts and workspace names.
- Archived sessions ignored; ungrouped sessions mark the Ungrouped bucket.
- Zero-fork implementation: an additive `sidebar.footer.action` entry that
  publishes row CSS keyed on `data-row-key="workspace:<id>"`, with no DOM
  writes, observers or host services.
- Declares `dsh.catalog` so plugin markets place it under UI with a real summary.
