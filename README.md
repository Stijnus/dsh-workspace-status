# dsh-workspace-status

[English](./README.md) · [中文](./README.zh-CN.md)

[![npm](https://img.shields.io/npm/v/dsh-workspace-status)](https://www.npmjs.com/package/dsh-workspace-status)
[![npm provenance](https://img.shields.io/badge/npm%20provenance-SLSA%20v1-brightgreen)](https://www.npmjs.com/package/dsh-workspace-status)
[![test](https://github.com/Stijnus/dsh-workspace-status/actions/workflows/test.yml/badge.svg)](https://github.com/Stijnus/dsh-workspace-status/actions/workflows/test.yml)
[![license](https://img.shields.io/npm/l/dsh-workspace-status)](LICENSE)
[![topic](https://img.shields.io/badge/topic-dsh--plugin-blue)](https://github.com/topics/dsh-plugin)

Sidebar upgrades for **DeepSeek Harness**: status marks and multi-session
badges on every workspace row, a compact always-available status bar, rails for
what is waiting, running or newly finished (with quick actions), a pinned
section, configurable notifications across **all** conversations (or pinned
only), and a native **Settings → General** card. It decorates the shipped
sidebar rather than replacing it; search, menus, drag order and directory
picking stay native. Its one hard dependency is two internal DOM details, so a
future rename degrades to "no mark / no section", not a broken sidebar.
The same settings form is also available on **My Plugins → Workspace Status →
Settings**, beside a **Latest release** card in the right-hand rail with a
**Check again** button that compares the running version with npm.

**Current release: [latest on npm](https://www.npmjs.com/package/dsh-workspace-status)** · [Install or update](#install) · [中文说明](#中文说明)

- **Status marks & folder badges** — amber dot for waiting, spinning blue ring
  for a running turn or subagent, red dot for an unread failure, green dot for
  an unopened finish; workspaces with 2+ active sessions show a tinted count
  pill and hover breakdown tooltip.
- **Compact sidebar status bar** — always-available summary (`All clear` or
  live per-state counts) with one-click **All / Pinned** notification scope,
  bell and sound controls above **Workspaces**.
- **Three rails with quick actions** — **Waiting for you** (oldest wait first),
  **Active now** (newest activity first), and **Recently done** (unread
  finishes/failures within a configurable `15m` / `1h` / `4h` / `24h` window),
  with hover **Pin / Unpin** and **Dismiss / Mark as read** buttons.
- **Pinned conversations** — pins lifted into a per-workspace section with live
  dots, status words, live relative times and one-click unpin.
- **All-conversation notifications** — desktop banners in the background,
  in-app notices at the top of the sidebar, optional chime, configurable scope
  (**All** / **Pinned** / **Off**) and per-event triggers (**Needs attention**,
  **Fails**, **Finishes**).
- **Settings → General card** — native **Workspace Status** card to configure
  every surface and notification preference live without reloading.
- **My Plugins settings & version check** — the same settings form on the
  plugin page's **Settings** tab, plus a **Latest release** card in the right
  rail that reports up-to-date, update-available (with a release link), ahead,
  unpublished or unreachable states.
- **Fork markers** — branch glyph, indent and parent-name tooltip.

## Demo

![Workspace status marks, pinned section, and pinned-only notifications](https://raw.githubusercontent.com/Stijnus/dsh-workspace-status/main/docs/demo.gif?v=0.4.1)

<sub>Captured UI states, animated · status marks, the pinned section, and pinned-only notifications.</sub>

[Install and compatibility](#install) · [Usage](#usage) · [Verify](#verify) · [How it works](#how-it-works) · [Changelog](CHANGELOG.md)

## Quick start

```sh
dsh plugin --profile web add dsh-workspace-status
```

Restart the Harness (or refresh the Web UI). Workspace rows gain a colored status
mark; pin a conversation to see the Pinned section and its bell and speaker
controls.

<sub>More from this suite: [Moodboard](https://github.com/Stijnus/dsh-moodboard) · [Composer Predictions](https://github.com/Stijnus/dsh-composer-predictions) · [Workspace Studio](https://github.com/Stijnus/dsh-workspace-studio) · [Prompt Rewrite](https://github.com/Stijnus/dsh-prompt-rewrite) · [Snippets](https://github.com/Stijnus/dsh-composer-snippets) · [Skills Studio](https://github.com/Stijnus/dsh-skills-studio) · [Rev Eng](https://github.com/Stijnus/dsh-rev-eng)</sub>

<sub>⭐ If this saves you a step, a star helps the next DSH user find it.</sub>

## Status marks

Harness draws a status dot on every conversation row but nothing on the folder
row above it. Collapse a group and the folder cannot tell you that a session
inside is stuck on an approval or still running.

| Mark | Meaning | Color |
|---|---|---|
| solid dot | a session is waiting for you — approval, plan review, or an answer | amber (`--dsw-alias-state-warn-primary`) |
| stroked ring, spinning | a session is running, including a running subagent | blue (`--dsw-static-deepseek-450`) |
| solid dot | a session finished with an error and was not opened since | red (`--dsw-alias-state-error-primary`) |
| solid dot | a session finished recently and was not opened since | green (`--dsw-alias-state-success-primary`) |
| tinted count pill (`2`, `3`, …) | 2+ active sessions inside the workspace (hover shows full breakdown) | highest-precedence state color |

The mark is the folder row's trailing pseudo-element, beside the row actions; it
never displaces the title and shows for expanded and collapsed groups alike. A
hidden sentence describes the same state to screen-reader users (for example,
"Workspace activity: 1 waiting for you, 2 running — api, web"), listing up to
four workspace names and then "and N more".

![Four sidebar rows: api waiting (amber dot), web running (blue ring), docs recently finished (green dot), sandbox idle (no mark)](https://raw.githubusercontent.com/Stijnus/dsh-workspace-status/main/docs/preview-mock.png?v=0.4.1)

<sub>Design preview: the plugin's stylesheet over a local reproduction of the sidebar row DOM and theme tokens, not a live screenshot. The shipped app draws the same marks on real rows.</sub>

### Rules for workspace marks

- **Precedence matches the shipped session row:** waiting beats running, which
  beats the finished reminder. One mark per workspace; the hidden description
  still reports every count.
- **Subagents count as their parent's activity.** A running child keeps the parent
  workspace marked after the parent settles; subagent rows never mark.
- **Archived sessions are ignored**, like the default browser view.
- **The finished mark is a notice, not a flag.** It lapses one hour after the
  session's last update, or one hour after the plugin watched it stop if later.
- **Ungrouped sessions** mark the "Ungrouped" bucket row; when idle there is no
  mark and no hidden sentence. Reduced motion stops the ring and dims it.

## Waiting for you

The top rail answers "what needs me right now" without opening a group: every
conversation with a pending interaction — approval, plan review, question or
another wait — once, **oldest wait first**, with its reason, workspace and
relative time. A turn blocked on an approval stays here, not in Active now.
Clicking a row opens the conversation, which leaves once the host clears the
interaction; pinned conversations are also listed in Pinned. The rail follows
the feed rather than polling, caps its height, scrolls on its own, remembers
its collapsed state and disappears when nothing is pending.

## Active now

The rail below **Waiting for you** lists every conversation with a running turn
or subagent, once across all workspaces, newest activity first. Waiting rows stay
in **Waiting for you** and pinned rows in **Pinned**. A row shows the live mark,
title, workspace, running-agent count when subagents are live and relative time;
hovering names the agents. Clicking opens the conversation, expanded or not. It
follows the feed (no polling), caps its height, remembers its collapsed state,
and drops a row to **Recently done** when its turn stops.

## Recently done

The catch-up rail sits under **Active now**. It lists conversations whose turn
finished unread within the same one-hour notice window, newest finish first. A row
carries the green finished dot, the title, its workspace, the **Finished** label
and the relative finish time; opening it clears the row. A finish this mount
watched uses the observed stop time, so a long turn is not dated by its last
prompt; an earlier finish falls back to the update time. Running conversations
stay in **Active now**, waiting ones in **Waiting for you**, pinned ones in
**Pinned**. The rail collapses with a remembered state, caps its height and
disappears when nothing is unread.

## Pinned conversations

Pinning is the shipped Harness action (row hover button or the row **…** menu).
A pinned row is lifted into a **Pinned** section between the panel rows and the
**Workspaces** header, grouped per workspace with the same 34px folder row, blue
active-folder color and a small count. Each row shows its live status dot, a
status word — **Running**, **N agents**, **Approval**, **Plan review**,
**Question** or **Finished** — the relative time, current-session highlight and
a filled **pin icon**; clicking the pin unpins immediately, with no restart. A
collapsed workspace group keeps a compact flag per live state, so an approval or
a running agent is visible without expanding it. A summary line counts pins
waiting for you, running or recently finished; the header and groups collapse
with remembered state. On DSH 0.3 the section flows inside the sidebar's own
scroll area, so pinned rows and the Workspaces tree below scroll together; older
layouts cap the section and let it scroll on its own.

The pin set is the registry-global `pinnedSessionIds` feed, persisted by the Host
in the profile workspace registry, so the same pins return after relaunch. Search
is untouched: pinned conversations still appear in results, while the regular
tree hides only the rows the Pinned section is showing right now with generated
`display:none` rules. A collapsed Pinned section or a collapsed pinned group
lifts nothing, and a workspace whose conversations are all pinned keeps its rows
so it never reads as an empty group under **Workspaces**.

## Notifications

The compact **status bar** above **Workspaces** (and **Settings → General →
Workspace Status**) gives you always-available notification controls — even when
nothing is pinned. Both preferences persist in browser storage, defaulting to
**All conversations on, sound off**. Only transitions fire: a conversation
**starts waiting for you** (approval, plan review or question — naming the
reason and workspace), **fails unread**, or **finishes unread**.

- **Scope**: switch between **All** (every conversation), **Pinned** (pinned
  conversations only), or **Off** with one click on the status bar or in
  Settings.
- **Event triggers**: toggle **Needs attention**, **Fails**, and **Finishes**
  independently in Settings.
- **No replay**: the first observation after mount is silent, and the diff
  advances across every conversation even while narrowed or off, so enabling or
  widening scope never replays old events.
- **Delivery**: a **desktop/OS notification** when the window is in the
  background and permission is granted (clicking focuses the app and opens the
  conversation), plus an **in-app notice** at the top of the sidebar portal
  (latest three kept, auto-dismissing after 8 seconds or via **×**). The
  conversation you are already viewing is skipped while focused.

Notifications are client-side: no email, IM or web push.

## Settings

Open **Settings → General** and scroll to the **Workspace Status** card to
configure everything live without reloading:

- **Notifications**: `All` / `Pinned` / `Off`
- **Notify when a conversation**: `Needs attention` / `Fails` / `Finishes`
- **Notification sound**: optional two-note chime
- **Sidebar status bar**: show or hide the compact top bar above **Workspaces**
- **Sidebar rails**: independently show or hide **Waiting for you**, **Active
  now**, **Recently done**, and **Pinned**
- **Recently done window**: `15m` / `1h` / `4h` / `24h`
- **Workspace folder badges**: toggle multi-session count pills and breakdown
  tooltips on workspace rows

The same form is reused on **My Plugins → Workspace Status → Settings** (its
summary line describes the status marks, rails, notifications and version
status). On that page the right-hand version rail, below the native **Current
version / Code source / Package name** facts, mounts a **Latest release** card
with **Check again**. The card asks `GET /workspace-status/version`; the Host
queries the npm registry once and caches a successful answer for five minutes,
while **Check again** sends `?refresh=1` to bypass the cache. It reports **Up to
date**, **Update available: x.y.z** with a **View release** link and a note that
linked local copies update from their git checkout, **Ahead of npm**, **Not
published on npm**, or **Couldn’t check for updates**.

## Install

Requires Harness `>=0.4.0-rc.1 <0.5.0-0` on the Web and Desktop clients. Node
`>=22.18.0` is needed for the build-free package and its tests. There are no
plugin config keys and no model-visible tools or prompt changes; pins are the
shipped Workspace registry pin set. The host half registers one read-only route,
`GET /workspace-status/version`, for the version card.

```sh
dsh plugin --profile <profile> add dsh-workspace-status
```

Use the profile that runs your client — `desktop` for the macOS/Windows app,
`web` for `dsh web`. For a local checkout, pass its absolute path instead:
`dsh plugin --profile desktop add /absolute/path/to/dsh-workspace-status`.

`dsh plugin add` links the checkout and appends this package to
`dsh.profile.bundles` because it declares `dsh.bundle`; sidebar → **Plugins** →
**Add plugin** does the same. The host half contributes only the version route,
but the profile composition changes, so restart the profile's Host (quit and reopen, or restart
`dsh web`), then reload the page if the client half does not appear.

Or add the package's market index under **Plugins → Discover → Index sources**:

```
https://raw.githubusercontent.com/Stijnus/dsh-workspace-status/main/market-index.json
```

Without the CLI, copy the package into the profile's `node_modules`, append it to
`dsh.profile.bundles` and insert the `cordis.patch.yml` row into the patch layer.
To remove it, run `dsh plugin --profile <profile> remove dsh-workspace-status`
and restart the Host; the mount, stylesheet and inserted section go with it, and
pins remain the shipped registry state.

## Usage

1. Start a session inside a workspace and collapse its group — the folder row
   keeps a spinning blue ring while the turn runs, an amber dot when it needs an
   approval, and a green dot after it finishes unread.
2. Trigger an approval, plan review or question in another workspace — the
   conversation appears under **Waiting for you**, oldest wait first. A running
   turn appears under **Active now**; an unopened finish under **Recently done**.
3. Pin a conversation from its hover button or **…** menu — it moves into
   **Pinned** above **Workspaces**, grouped by workspace. Click the pin icon to
   unpin it again.
4. Click the bell to turn pinned notifications on or off, and the speaker to add a
   two-note chime. The first click also asks for the OS permission and shows a
   test notice.

## 中文说明

**为 DeepSeek Harness 侧边栏增加工作区状态标记、汇总区与置顶会话。**
工作区行显示彩色状态：等待你处理（琥珀点）、正在运行（蓝色圆环）、刚刚完成（绿点），
展开或收起分组都能看到。侧边栏顶部把「等待你处理」「当前活动」「最近完成」的
会话各列一次，不需要展开任何分组；置顶会话集中在按工作区分组的置顶区，
通知开启时只对置顶会话提醒。

安装：`dsh plugin --profile web add dsh-workspace-status`，然后重启 Harness
（或刷新 Web 界面）。通知开关与折叠状态保存在浏览器本地，默认通知开、提示音关；
通知是客户端行为，不做邮件 / IM / Web Push 外部推送。

完整说明、验证步骤与限制见 [README.zh-CN.md](./README.zh-CN.md)。

## How it works

- **Host half** — `index.js` registers `GET /workspace-status/version` through
  `webServer` (owner-only and GET-only; `?refresh=1` bypasses the five-minute
  cache) and serves the npm `latest` lookup. Everything else is client-side.
- **Mount** — the client registers at `sidebar.footer.action` (order 950) and
  injects `slots`. It publishes a stylesheet, the hidden activity description and
  a portal anchor, and adds no control at the foot. It also registers the quiet
  **Star the suite** link in Settings → General, the same settings form at
  `plugins.bundle.config` (key `dsh-workspace-status`), and the rail version card
  at `plugins.bundle.settings`.
- **Data** — the marks read the feeds the browser already uses: `useWorkspaces`
  (`items`, `archivedSessionIds`, `pinnedSessionIds`) and `useSessions` (`byId`,
  `current`). DSH 0.2 supplied status through `useSessionStatus`; DSH 0.3
  removed it, so the plugin folds each Session summary's `running`/`completed`
  bits plus `useSessionPendingInteraction` into the same status shape.
- **Marks** — activity is aggregated per workspace with the shipped precedence;
  a running subagent counts as its parent's activity, archived sessions are
  skipped and sessions outside any workspace land in the ungrouped bucket. The
  mark is a CSS rule targeting `[data-row-key="workspace:<id>"]::after`.
- **Rails and Pinned** — one React portal renders **Waiting for you**, **Active
  now**, **Recently done** and **Pinned**, in that order, before the sidebar's
  `_regionArea`, between the panel rows and the **Workspaces** header. The host
  takes its own `max-content` grid row above the region (row 3 of the 0.3/0.4
  `.scrollArea` grid) so it never depends on free vertical space, and a
  MutationObserver restores the insertion after shell re-renders. Relative labels
  tick every 30 seconds while a rail is open.
- **Pinned rows** — rows the Pinned section is showing are hidden from the regular
  tree with generated `[data-row-key="session:<id>"]{display:none!important}`
  rules unless hiding them would empty a workspace group; search-result rows carry
  no `data-row-key`, so they stay visible. Unpin calls
  `ctx.workspaces.unpinSession(id)`, opening calls
  `ctx.uiWorkspace.openSession(id)`, and the pin set comes from the snapshot.
- **Fork markers** — one generated rule for the indent and glyph, plus a `title`
  attribute written and cleared on the shipped row. No row is reordered.
- **Preferences and delivery** — collapse memories and notification preferences
  live in browser `localStorage`; no plugin settings are written. Delivery uses
  the renderer's `Notification` API and Web Audio for the chime.
- **Fallback and removal** — if the sidebar region never appears, the rails render
  inline in the footer with one console warning. Unmounting removes the mount,
  stylesheet, container and settings row; no profile or session data changes.

### Internal dependencies

Two details belong to `@deepseek-ai/dsh-client-ui-workspace` / `ui-sidebar`
rather than a public slot contract:

- `data-row-key="workspace:<id>"` / `session:<id>` for row targeting;
- the `…_regionArea` class token for the portal insertion point.

A future Harness release could rename either; the failure modes are deliberately
**"no mark / no section"**, not "broken sidebar". The plugin never replaces the
browser, and its DOM writes are limited to one inserted container, the hide rules
and the fork tooltip attribute. `react-dom` is a shared client platform module,
used only for the portal.

## Configuration

No `config:` keys are read. Installing adds the bundle row, whose patch row is
just an id and a name:

```yaml
- id: workspace-status
  name: dsh-workspace-status
```

Preferences live in the UI and in browser storage:

| Preference | Stored under | Default |
|---|---|---|
| Notifications, rails, status bar, recent window, folder badges | `dsh-workspace-status/prefs/v1` | All conversations, chime off, all surfaces on, `1h` window |
| Legacy notification mirror | `dsh-workspace-status/notifications/v1` | mirrored automatically |
| Pinned section and groups | `dsh-workspace-status/pinned-view/v1` | expanded |
| Waiting for you / Active now / Recently done | `dsh-workspace-status/{pending,active,recent}-view/v1` | expanded |

Clearing the site's storage resets every preference and collapse memory. Nothing
is synced between browsers.

The version card calls the npm registry (`registry.npmjs.org`, falling back to
`registry.npmmirror.com`) for the `latest` dist-tag of `dsh-workspace-status` and
caches a successful answer for five minutes; errors are not cached.

## Privacy and limits

- The sidebar features are client-side: no settings file, no model-visible tools
  and no prompt changes. The host half serves only the owner-only version route.
- It reads conversation titles, timestamps and status flags from feeds the
  sidebar already renders. It does not read message content. The only network
  request is the version check's npm registry `latest` lookup when the version
  card loads or **Check again** is clicked.
- Notification bodies (title, reason, workspace) are rendered by the OS for a
  desktop notification and by the app for an in-app notice.
- Notifications are local: no email, IM or web push, no history replay, and they
  fire only while the app runs and only for pinned conversations. With
  notifications off there are no desktop or in-app notices; the bell and speaker
  exist only while something is pinned.
- The finished mark is a one-hour notice, not a permanent unread flag. A dot that
  outlives its news would be worse than no dot.
- Preferences and collapse state are per browser profile and can be lost when
  site data is cleared or storage is unavailable; the in-memory state still
  works for the session.
- The plugin depends on two internal selectors, so a future rename degrades to
  missing marks or a footer fallback, not a broken sidebar.
- A workspace whose sessions are all pinned can look empty under **Workspaces**;
  its rows are in **Pinned**, and its header stays so *New session* is reachable.

## Troubleshooting

| Symptom | Check |
|---|---|
| No marks, no rails, no Pinned section | The client bundle probably did not load. Check the browser console for a failed `dsh-workspace-status` bundle, restart the Host and reload. Nothing else in the sidebar changes. |
| The rails and Pinned section appear inside the sidebar footer | The console warning `sidebar region not found; the sidebar rail falls back to the footer slot` means the shell layout moved. The feature still works inline; report the Harness version. |
| The bell tooltip says notifications are blocked | The OS or browser denied permission. Allow notifications for the app, then click the bell again; in-app notices keep working. |
| No desktop notification while the window is focused | By design: a focused window gets the in-app notice instead. Desktop notifications are raised only in the background with permission granted. |
| A conversation finished but nothing notified | Only pinned conversations notify, and only on transitions after mount. Pin it first; the conversation you are viewing is skipped while focused. |
| A green dot seems stuck | It lapses one hour after the session's last update, or its observed stop; opening the conversation clears the unread state sooner. |
| The version card says “Couldn’t check for updates” | The Host route or the npm registry was unreachable. Click **Check again**, or check the console for `/workspace-status/version`. |
| The version card says “Not published on npm” | The package has no npm `latest` dist-tag yet; a linked checkout still works. |

## Verify

Workspace marks:

1. Start a session in a workspace and collapse that group — a blue ring appears
   at the end of the folder row.
2. Trigger an approval (or a plan review / question) in another workspace — that
   folder row shows an amber dot even while expanded.
3. Let a session finish without opening it — a green dot appears and lapses an
   hour later. Expanding the group leaves the mark on the folder row.

Rails:

1. Run a turn and collapse its group — the conversation appears under **Active
   now** with the running ring and its workspace.
2. Trigger an approval, plan review or question in another workspace — the
   conversation appears under **Waiting for you**, oldest first.
3. Let a turn finish unopened — it moves to **Recently done**; opening it removes
   the row. Collapse each rail and reload: each state is remembered.

Pinned section:

1. Pin any conversation — the Pinned section appears above **Workspaces** without
   a restart, grouped under that workspace, with a filled pin icon on the row.
   Click a pinned row to open it; click the pin icon to unpin it.
2. Pin a conversation from a second workspace — a second group header appears
   with its own count. Collapse the header or a group and reload: the state
   persists.
3. Restart the Harness — the same pins are listed again from the registry.
4. On DSH 0.3, scroll with the pointer over the Pinned rows — the Workspaces tree
   below follows in the same sidebar scroller, and each pinned row names its live
   state (**Running**, **N agents**, a waiting reason, or **Finished**).

Pinned notifications:

1. Click the bell. On first use it requests permission and shows a test notice;
   the bell is highlighted while enabled.
2. Pin a running conversation, then let it finish unopened — an in-app notice
   appears; with the window in the background a desktop notification is raised
   too. Clicking either opens the conversation.
3. Trigger an approval, plan review or question in a pinned conversation — the
   notice names the reason and workspace and dismisses with **×** or after eight
   seconds. Reload: the bell, speaker and preferences persist.

Version card:

1. Open **My Plugins → Workspace Status → Settings** — the same settings form
   appears in the main column (and a one-line summary on the plugin overview),
   with the **Latest release** card in the right-hand rail below the native
   **Current version / Code source / Package name** facts. No version card is
   duplicated in the main column.
2. Click **Check again** — the button briefly reads **Checking…** and “Last
   checked at HH:MM” updates; a newer npm release shows **Update available**
   with a **View release** link to the GitHub tag.

## Development

```sh
npm test
```

The suite loads the classic-script client envelope in a sandbox, drives the slot
component with fake standard hooks, and asserts the emitted stylesheet and hidden
description across waiting/running/finished, subagent, archived, ungrouped,
expiry, pinned grouping, hide rules, pin precedence and selector escaping. It also
covers the three rails, fork markers, notification transitions, the footer
fallback, the settings link, the My Plugins settings tab and the rail version
card (mount, portal cleanup, all status labels and `?refresh=1`). The version
helper and `GET /workspace-status/version` route have their own tests with a
stubbed npm registry, owner access and 405 handling. A manifest test checks the
bundle patch, export map, locale parity and the loader envelope.

There is no build step: `index.js` and `client.js` are the published artifacts.

## Uninstall

Remove the bundle and restart the Host:

```sh
dsh plugin --profile <profile> remove dsh-workspace-status
```

The mount, stylesheet and inserted section go with it. Pins remain the shipped
registry state and can be unpinned through the normal pin action; browser
preferences and collapse state stay in local storage until you clear them.

## Changelog

See [CHANGELOG.md](https://github.com/Stijnus/dsh-workspace-status/blob/main/CHANGELOG.md).

## Contributing

Issues and pull requests are welcome. For bug reports, include your Harness
version, plugin version, whether the rails fell back to the footer, and steps to
reproduce; omit conversation content.

## More DSH plugins by Stijnus

Install any of these the same way: `dsh plugin add <name>`.

| Plugin | What it does |
| --- | --- |
| [`dsh-composer-predictions`](https://github.com/Stijnus/dsh-composer-predictions) | Tab autocomplete in the composer: next-message ghost text, inline draft continuation, candidate cycling. |
| [`dsh-composer-snippets`](https://github.com/Stijnus/dsh-composer-snippets) | Reusable prompt, command and example snippets, inserted from the `/` menu or a trigger word. |
| [`dsh-prompt-rewrite`](https://github.com/Stijnus/dsh-prompt-rewrite) | Rewrites the composer draft into a structured prompt, with a preview before it replaces anything. |
| [`dsh-workspace-studio`](https://github.com/Stijnus/dsh-workspace-studio) | Collapsible sidebar sections, a background AI organizer, and conversation moves between workspaces. |
| [`dsh-workspace-status`](https://github.com/Stijnus/dsh-workspace-status) | Status marks on workspace rows, a pinned-conversation section, and pinned-only notifications. |
| [`dsh-skills-studio`](https://github.com/Stijnus/dsh-skills-studio) | A Skills page in Settings: inspect what the registry serves, install, edit and validate `SKILL.md` files. |
| [`dsh-rev-eng`](https://github.com/Stijnus/dsh-rev-eng) | The REA and BAMA agent skill packs for reverse engineering apps and building native Mac apps. |
| [`dsh-moodboard`](https://github.com/Stijnus/dsh-moodboard) | Visual reference boards and pinned style guides the agent reads before it generates or restyles UI. |
| [`dsh-ds-kanban`](https://github.com/Stijnus/dsh-ds-kanban) | A live Kanban board over the sessions, goals and subagents Harness already tracks. |
| [`dsh-local-router`](https://github.com/Stijnus/dsh-local-router) | Local-first provider routing: cloud by default, a local model only when a rule matches. |

## License

MIT
