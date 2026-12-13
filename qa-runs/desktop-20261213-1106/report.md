# QA sweep — DeepSeek Harness

**Version** 0.3.0-rc.1 (0.3.0-rc.1) · dsh-workspace-status 0.4.3
**Sweep** 2026-12-13 11:06–11:20 Europe/Brussels · **Driver** screencapture + AppleScript AX + CGEvent scroll
**App path** /Applications/DeepSeek Harness.app · **Evidence** `screens/` + `manifest.jsonl`

## Environment

macOS 27.3 (26C60), 3840×2486 Retina display, desktop profile at
`~/.dsh/profiles/desktop`. The installed plugin is the registry build
`dsh-workspace-status@0.4.3`; the repo checkout is at `10dc384` and is clean apart
from this run's `qa-runs/` directory. The host was restarted at 11:16 while
the sweep was running, so the rendered client is the freshly loaded 0.4.3 build
on DSH 0.3.0-rc.1. Screen Recording is granted; System Events UI scripting works;
the CUA accessibility bridge is denied and was not used. The sweep reused the
live profile, so pins and the section's saved state are the user's own.

## Coverage

| Surface | States exercised | Result |
|---|---|---|
| Pinned header and summary | Expanded; 7 visible pins; running and recently-finished counts | PASS |
| Pinned workspace groups | Expanded; per-workspace headers, counts and flags | PASS |
| Pinned rows | Running / Finished / N-agent labels; unpin glyph | PASS |
| Pinned collapse and expand | Collapsed then expanded; remembered state | PASS |
| Active now rail | One running unpinned conversation with workspace and time | PASS |
| Waiting for you rail | No pending interaction available | BLOCKED |
| Recently done rail | Finished rows were all pinned and excluded by design | BLOCKED |
| Workspace status marks | Running ring and finished dot on folder rows | PASS |
| Sidebar scrolling over pinned rows | Whole sidebar scrolled; no nested trap | PASS |
| Duplicate pinned rows | Pinned row absent from its workspace group | PASS |
| Persistence across host restart | Pins, section state and status labels returned | PASS |
| Notification bell and speaker | Not clicked; OS permission prompt risk | BLOCKED |
| Settings > General star link | Out of the scoped plugin sweep | BLOCKED |
| Pinned empty state | Requires unpinning all 12 registry pins | BLOCKED |
| Pinned group collapse | Click landed on a row while the user switched conversations | BLOCKED |

## Summary

| Severity | Count |
|---|---|
| Blocker | 0 |
| High | 0 |
| Medium | 0 |
| Low | 0 |
| Polish | 0 |

Top priority: No defects found; the 0.4.3 status derivation, pinned section and sidebar scrolling behave correctly on DSH 0.3.0-rc.1. The remaining risk is the untested waiting and recently-done rails, which need a live pending or unread-finish state.

## Findings

No defects found in the exercised surfaces. The pinned section rendered its
workspace groups, live status words and collapse state correctly after the host
restart, the Active now rail rendered a running unpinned conversation, workspace
marks appeared on folder rows, and scrolling over the pinned rows moved the whole
sidebar instead of being trapped in a nested scroller.

Out of scope observation: the same window showed a persistent `403 (Forbidden)`
request loop against `/api/workspace-studio/branch` and an "Optimized prompt
failed: cannot get property `connection.authentication` without inject" notice.
Both come from the `dsh-workspace-studio` / `dsh-prompt-rewrite` plugins, not
from dsh-workspace-status, and were not assessed in this sweep.

## Blocked / Not tested

- **Waiting for you rail** — no conversation had a pending approval, plan review
  or question during the sweep. Unblock: open a disposable session and reach a
  pending interaction, then capture the rail.
- **Recently done rail** — the only finished conversations were pinned, and the
  plugin intentionally excludes pinned rows from that rail. Unblock: let an
  unpinned conversation finish unread, then capture the rail.
- **Notification bell and speaker** — clicking the bell can raise the macOS
  notification permission sheet, which the sweep must not accept. Unblock: grant
  or deny permission beforehand, then test the toggle and the in-app notice.
- **Settings > General > Star the suite** — not reached in this plugin-focused
  pass.
- **Empty pinned state** — would require unpinning all 12 registry pins; the
  sweep left user pins untouched.
- **Pinned group collapse** — the attempted click landed on a row while the user
  was switching conversations in the same window, so the group-header toggle was
  not isolated. Unblock: retry on an idle window.

## Suggested priorities

1. Exercise the waiting and recently-done rails with a disposable pending /
   unread session; they were the only core surfaces this sweep could not reach.
2. Test the bell and speaker on a machine where the notification permission sheet
   may be granted beforehand, including the in-app notice and its dismissal.
3. Re-run the pinned group collapse on an idle window; the earlier attempt was
   disturbed by concurrent use.
4. Verify the empty pinned state after pinning nothing, to check the section's
   disappearance and the footer fallback.
