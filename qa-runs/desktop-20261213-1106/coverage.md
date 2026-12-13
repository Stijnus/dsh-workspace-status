# Surface inventory — DeepSeek Harness desktop

| # | Surface (window > sheet > control) | Entry path | States exercised | Status | Shot |
|---|---|---|---|---|---|
| 1 | Sidebar > Pinned header and summary | Sidebar, top of list | Expanded, 7 visible pins, "4 running / 1 recently finished" | PASS | 007 |
| 2 | Sidebar > Pinned workspace groups | Sidebar > Pinned | Expanded, per-workspace headers, counts and status flags | PASS | 007 |
| 3 | Sidebar > Pinned rows | Sidebar > Pinned > row | Running, Finished and N-agent labels; fill pin glyph | PASS | 007 |
| 4 | Sidebar > Pinned collapse and expand | Sidebar > Pinned > header | Collapsed then expanded; remembered state | PASS | 002, 003 |
| 5 | Sidebar > Active now rail | Sidebar, above Pinned | One running unpinned conversation, workspace label, time | PASS | 007 |
| 6 | Sidebar > Waiting for you rail | Sidebar, above Pinned | No pending interaction existed during the sweep | BLOCKED — no pending interaction without fabricating agent state | — |
| 7 | Sidebar > Recently done rail | Sidebar, above Pinned | Finished conversations were all pinned and the rail excludes pinned rows | BLOCKED — no unpinned unread finish was available | — |
| 8 | Sidebar > Workspace status marks | Sidebar > Workspaces > folder rows | Blue running ring and green finished dot on folder rows | PASS | 006 |
| 9 | Sidebar > scroll over pinned rows | Sidebar > Pinned > wheel | Whole sidebar scrolled; no nested scroll trap | PASS | 006 |
| 10 | Sidebar > duplicate pinned rows | Sidebar > Workspaces tree | Pinned row absent from its workspace group while listed in Pinned | PASS | 006 |
| 11 | Persistence across host restart | Relaunch DeepSeek Harness | Pins, section state and status labels returned after the 11:16 restart | PASS | 007 |
| 12 | Sidebar > Pinned > bell and speaker | Sidebar > Pinned > tools | Not clicked; an OS notification permission prompt was possible | BLOCKED — permission dialog out of scope | — |
| 13 | Settings > General > Star the suite | Settings > General | Not reached in this scoped plugin sweep | BLOCKED — out of scope | — |
| 14 | Sidebar > Pinned empty state | Sidebar > Pinned | Requires unpinning all 12 registry pins (user data) | BLOCKED — would change the user's pins | — |
| 15 | Sidebar > Pinned group collapse | Sidebar > Pinned > group header | Click landed on a row while the user was switching conversations; not isolated | BLOCKED — concurrent GUI use, not reproducible in the sweep window | — |
