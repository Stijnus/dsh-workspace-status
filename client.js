/**
 * Browser half of workspace-status.
 *
 * Five surfaces, one plugin:
 *
 * 1. **Workspace-row status marks.** The sidebar draws a status dot on every
 *    Session row but nothing on the Workspace (folder) row above it, so a
 *    collapsed group hides whether a session inside is waiting, running, or
 *    just finished. Workspace rows declare no slot, so the mark is published as
 *    a stylesheet aimed at the row the browser already renders
 *    (`data-row-key="workspace:<id>"`), drawn as its trailing pseudo-element.
 *
 * 2. **Waiting-for-you rail.** Every conversation with a pending interaction —
 *    an approval, a plan review, a question, or any other wait — is listed at
 *    the top, longest wait first, with its reason, Workspace and relative time.
 *    Pinned conversations are included here too: attention outranks access.
 *
 * 3. **Active now rail.** Every conversation with a running turn or a running
 *    subagent is flattened into one section above the browsing region,
 *    regardless of which Workspace groups are collapsed and without pinning
 *    anything. A row names the conversation, its Workspace, its running agents
 *    and how long it has been live; clicking it opens that conversation.
 *
 * 4. **Recently done rail.** Turns that finished unread inside the one-hour
 *    notice window are listed under Active now, newest finish first, with the
 *    green done dot, title, Workspace and relative finish time. Opening a row
 *    clears it. A finish this mount watched carries the observed stop time, so
 *    a long-running turn is not dated by its last prompt.
 *
 * 5. **Pinned section.** Conversations pinned through the shipped pin action
 *    are lifted out of the regular workspace groups into a dedicated section
 *    above the browsing region, grouped per Workspace with the same header
 *    treatment. The section is rendered through a portal into a container
 *    inserted before the sidebar's region area; the pinned rows are hidden from
 *    the official list with generated `display:none` rules. Pin state is the
 *    registry-global `pinnedSessionIds` feed, so it persists across restarts and
 *    unpinning updates both surfaces immediately.
 *
 * The waiting, active, recently-done and pinned sections share one portal
 * container, drawn in that order; none of them touches the native tree's
 * grouping.
 *
 * The footer entry stays the mount: it publishes the stylesheet, the hidden
 * description of workspace activity, and the portal host.
 *
 * Data comes from the same public feeds the browser itself reads:
 * `useWorkspaces` (items, archive set, pin set) and `useSessions` (summaries,
 * including subagent rows and the current id). DSH 0.2 exposed status through
 * `useSessionStatus`; DSH 0.3 removed that snapshot, so the client folds the
 * summary's running/completed bits and `useSessionPendingInteraction` into the
 * same shape. Pin, unpin and open are the shipped client services
 * (`ctx.workspaces`, `ctx.uiWorkspace`).
 */

window.__ModuleLoader__.load({
  id: 'dsh-workspace-status',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement

    /** Quiet, user-initiated suite star link. */
    const STAR_SUITE_URL = 'https://github.com/Stijnus?tab=repositories&q=dsh'

    /** Additive seat beside Settings at the sidebar foot. */
    const SLOT = 'sidebar.footer.action'
    /** Stable list id; reusing it would shadow this entry rather than add one. */
    const ENTRY_ID = 'workspace-status'
    /** The stylesheet this mount owns; unmounting the entry removes it. */
    const STYLE_ID = 'dsh-workspace-status/sidebar.css'
    /** Last among the shipped footer actions. */
    const ENTRY_ORDER = 950

    /**
     * How long a finished-but-unread Session keeps its Workspace marked.
     *
     * The browser's finished reminder persists until the Session is opened.
     * A folder row owns no timestamp that could age it out, so it would keep a
     * green dot on a workspace whose work stopped days ago. This mark is a
     * notice: it lapses once the Session's last update stops reading in
     * minutes. A Session watched stopping keeps the mark for the same window
     * even when its last prompt is older than that.
     */
    const FINISHED_WINDOW_MS = 60 * 60 * 1000

    /** How many workspace names the hidden description lists. */
    const MAX_NAMES = 4

    /** The visually hidden description's class. */
    const SR_CLASS = 'dsws-sr'

    /** Attribute marking the portal container inserted above the browser. */
    const SECTION_ATTR = 'data-dsws-pinned'

    /** Browser-local collapse memory for the pinned section. */
    const VIEW_STORE_KEY = 'dsh-workspace-status/pinned-view/v1'

    /** Browser-local collapse memory for each rail, keyed by kind. */
    const RAIL_VIEW_KEYS = {
      pending: 'dsh-workspace-status/pending-view/v1',
      active: 'dsh-workspace-status/active-view/v1',
      recent: 'dsh-workspace-status/recent-view/v1',
    }

    /** Browser-local preference store for pinned-conversation notifications. */
    const NOTIFY_STORE_KEY = 'dsh-workspace-status/notifications/v1'

    /** The renderer's Notification constructor, when the platform has one. */
    const NOTIFICATION_API = typeof Notification === 'undefined' ? undefined : Notification

    /** The insertion anchor: SidebarRoot's region area owns the browsing slot. */
    const REGION_SELECTOR = '[class*="_regionArea"]'

    /**
     * The hidden description's own rule. The visible marks carry no markup of
     * their own, so this sheet only has to keep the description and the portal
     * anchor out of the layout.
     */
    const BASE_CSS = [
      `.${SR_CLASS}{position:absolute;width:1px;height:1px;margin:-1px;padding:0;`,
      'overflow:hidden;clip:rect(0 0 0 0);clip-path:inset(50%);white-space:nowrap;border:0}',
      '.dsws-anchor{display:none!important}',
      // A single branch glyph shared by every forked row; the mask keeps it
      // theme-coloured through the row's own CSS variable.
      ':root{--dsws-branch-icon:url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' ',
      'viewBox=\'0 0 16 16\' fill=\'none\' stroke=\'%23000\' stroke-width=\'1.5\' stroke-linecap=\'round\' ',
      'stroke-linejoin=\'round\'%3E%3Cpath d=\'M3.5 2.5v6a3 3 0 0 0 3 3h6\'/%3E%3Cpath d=\'M10 8.5l3 3-3 3\'/%3E%3C/svg%3E")}',
    ].join('')

    /**
     * Every user-facing string lives here rather than in a locale service: the
     * plugin keeps working without the locale face, and the `locale/*.json`
     * files mirror these dictionaries for tooling.
     */
    const DICTIONARIES = {
      en: {
        'activity.summary': 'Workspace activity: {clauses} — {names}',
        'activity.waiting': '{n} waiting for you',
        'activity.running': '{n} running',
        'activity.done': '{n} recently finished',
        'activity.unnamed': 'Ungrouped',
        'activity.more': 'and {n} more',
        'activity.listSeparator': ', ',
        'active.title': 'Active now',
        'active.sectionAria': 'Active conversations',
        'active.untitled': 'New conversation',
        'active.agent': 'agent',
        'active.agents': '{n} agents',
        'active.agentsOne': '{n} agent',
        'active.agentNames': 'Agents: {names}',
        'pending.title': 'Waiting for you',
        'pending.sectionAria': 'Conversations waiting for you',
        'recent.title': 'Recently done',
        'recent.sectionAria': 'Recently finished conversations',
        'recent.finished': 'Finished',
        'branch.from': 'Branched from {title}',
        'branch.fromUnknown': 'Branched from an earlier conversation',
        'pinned.title': 'Pinned',
        'pinned.untitled': 'Untitled',
        'pinned.unpin': 'Unpin',
        'pinned.unpinAria': 'Unpin {title}',
        'pinned.sectionAria': 'Pinned conversations',
        'pinned.groupAria': 'Pinned in {workspace}',
        'pinned.rail': 'Pinned conversations',
        'pinned.state.running': 'Running',
        'pinned.state.waiting': 'Waiting',
        'pinned.state.approval': 'Approval',
        'pinned.state.planReview': 'Plan review',
        'pinned.state.question': 'Question',
        'time.now': 'now',
        'time.minutes': '{n}min',
        'time.hours': '{n}h',
        'time.days': '{n}d',
        'notify.enable': 'Enable notifications for pinned conversations',
        'notify.disable': 'Turn notifications off',
        'notify.permissionNeeded': 'Click to allow notifications',
        'notify.blocked': 'Notifications are blocked by the system',
        'notify.soundOn': 'Turn notification sound off',
        'notify.soundOff': 'Turn notification sound on',
        'notify.enabled.title': 'Pinned notifications on',
        'notify.enabled.body': 'Pinned conversations will notify you when they need you or finish.',
        'notify.waitingReason.approval': 'Waiting for approval',
        'notify.waitingReason.planReview': 'Plan awaiting review',
        'notify.waitingReason.question': 'Waiting for an answer',
        'notify.waitingReason.default': 'Waiting for you',
        'notify.waiting.title': '{title} needs you',
        'notify.waiting.body': '{reason} · {workspace}',
        'notify.finished.title': '{title} finished',
        'notify.finished.body': 'Finished and not opened yet · {workspace}',
        'notify.dismiss': 'Dismiss',
        'star.suite': 'Star the suite',
      },
      zh: {
        'activity.summary': '工作区状态：{clauses} — {names}',
        'activity.waiting': '{n} 个等待你处理',
        'activity.running': '{n} 个运行中',
        'activity.done': '{n} 个刚刚完成',
        'activity.unnamed': '未分组',
        'activity.more': '等 {n} 个',
        'activity.listSeparator': '、',
        'active.title': '当前活动',
        'active.sectionAria': '正在进行的会话',
        'active.untitled': '新会话',
        'active.agent': '代理',
        'active.agents': '{n} 个代理',
        'active.agentsOne': '{n} 个代理',
        'active.agentNames': '代理：{names}',
        'pending.title': '等待你处理',
        'pending.sectionAria': '等待你处理的会话',
        'recent.title': '最近完成',
        'recent.sectionAria': '最近完成的会话',
        'recent.finished': '已完成',
        'branch.from': '分支自 {title}',
        'branch.fromUnknown': '分支自更早的会话',
        'pinned.title': '已置顶',
        'pinned.untitled': '未命名',
        'pinned.unpin': '取消置顶',
        'pinned.unpinAria': '取消置顶 {title}',
        'pinned.sectionAria': '已置顶会话',
        'pinned.groupAria': '{workspace} 中的已置顶会话',
        'pinned.rail': '已置顶会话',
        'pinned.state.running': '运行中',
        'pinned.state.waiting': '等待中',
        'pinned.state.approval': '等待审批',
        'pinned.state.planReview': '计划待审',
        'pinned.state.question': '等待回答',
        'time.now': '刚刚',
        'time.minutes': '{n} 分钟',
        'time.hours': '{n} 小时',
        'time.days': '{n} 天',
        'notify.enable': '开启已置顶会话通知',
        'notify.disable': '关闭通知',
        'notify.permissionNeeded': '点击以允许通知',
        'notify.blocked': '系统已阻止通知',
        'notify.soundOn': '关闭提示音',
        'notify.soundOff': '开启提示音',
        'notify.enabled.title': '已开启置顶通知',
        'notify.enabled.body': '已置顶会话在需要你或完成时会通知你。',
        'notify.waitingReason.approval': '等待审批',
        'notify.waitingReason.planReview': '计划待审',
        'notify.waitingReason.question': '等待回答',
        'notify.waitingReason.default': '等待你处理',
        'notify.waiting.title': '{title} 需要你',
        'notify.waiting.body': '{reason} · {workspace}',
        'notify.finished.title': '{title} 已完成',
        'notify.finished.body': '已完成且尚未打开 · {workspace}',
        'notify.dismiss': '关闭',
        'star.suite': '为插件套件点星',
      },
    }

    /**
     * Resolve the host's language without assuming the locale service exists.
     * @returns 'zh' for Chinese hosts, otherwise 'en'.
     */
    function currentLanguage() {
      const candidates = []
      if (typeof document !== 'undefined') {
        const lang = document?.documentElement?.lang
        if (typeof lang === 'string' && lang !== '') candidates.push(lang)
      }
      if (typeof navigator !== 'undefined' && typeof navigator.language === 'string') {
        candidates.push(navigator.language)
      }
      for (const value of candidates) {
        if (/^zh/i.test(value)) return 'zh'
      }
      return 'en'
    }

    /** Interpolate `{name}` placeholders in one template. */
    function format(template, params) {
      return template.replace(/\{(\w+)\}/g, (match, name) => (
        params !== undefined && Object.prototype.hasOwnProperty.call(params, name)
          ? String(params[name])
          : match
      ))
    }

    /** One localized message, falling back to English and then the key. */
    function message(key, params) {
      const language = currentLanguage()
      const dictionary = DICTIONARIES[language] ?? DICTIONARIES.en
      const template = dictionary[key] ?? DICTIONARIES.en[key] ?? key
      return format(template, params)
    }

    /**
     * Escape one value for a double-quoted CSS attribute selector.
     *
     * A control character has no literal form inside a CSS string: an unescaped
     * newline ends the string token and the whole rule is dropped as invalid.
     * Each one is written as a hex escape with a trailing space, which stops a
     * following hex digit being absorbed. Host ids are UUIDs, so this is a
     * correctness guard, not a path expected in practice.
     * @param value - raw id or key.
     * @returns the value escaped for use inside quotes.
     */
    function quote(value) {
      let escaped = ''
      for (const char of String(value)) {
        const code = char.codePointAt(0) ?? 0
        if (char === '\\' || char === '"') escaped += `\\${char}`
        else if (code < 0x20 || code === 0x7f) escaped += `\\${code.toString(16)} `
        else escaped += char
      }
      return escaped
    }

    /**
     * The running mark, carried as an alpha mask rather than a border.
     *
     * A CSS border ring cannot read as a circle at this size: its corners are
     * mitred, so the gap between the two ends looks like a clipped square. The
     * mask keeps a round stroke with round caps and a faint track, matching the
     * geometry of the product's own running indicator.
     */
    const RING = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Ccircle cx='5' cy='5' r='4' fill='none' stroke='%23000' stroke-width='1.5' stroke-linecap='round' stroke-opacity='.25'/%3E%3Ccircle cx='5' cy='5' r='4' fill='none' stroke='%23000' stroke-width='1.5' stroke-linecap='round' stroke-dasharray='5 20'/%3E%3C/svg%3E\")"

    /** The sidebar's own right-pointing disclosure triangle, drawn inline. */
    const CHEVRON_PATH = 'M3.4 2.05 9.4 8l-6 5.95V2.05z'

    /** Closed-folder glyph in the shell's 16px slot. */
    const FOLDER_PATH = 'M1.6 3.9c0-.66.54-1.2 1.2-1.2h3.02c.32 0 .62.13.85.36l.7.7c.22.23.53.36.85.36h4.58c.66 0 1.2.54 1.2 1.2v7.03c0 .66-.54 1.2-1.2 1.2H2.8c-.66 0-1.2-.54-1.2-1.2V3.9z'

    /** Material push-pin path on a 24px grid. */
    const PIN_PATH = 'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z'

    /** Render the disclosure triangle, rotated by the caller's CSS class. */
    function chevronIcon() {
      return h('svg', {
        width: 12, height: 12, viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: CHEVRON_PATH, fill: 'currentColor' }))
    }

    /** Render the closed-folder glyph. */
    function folderIcon() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: FOLDER_PATH, fill: 'currentColor' }))
    }

    /** Render the push-pin glyph used by the section header and row buttons. */
    function pinIcon(size = 14) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: PIN_PATH, fill: 'currentColor' }))
    }

    /** Material bell glyph for the notification toggle. */
    const BELL_PATH = 'M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.63-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.64 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z'

    /** Material volume glyph for the optional chime toggle. */
    const VOLUME_PATH = 'M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z'

    /** Render the notification bell. */
    function bellIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: BELL_PATH, fill: 'currentColor' }))
    }

    /** Render the sound toggle glyph. */
    function volumeIcon() {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: VOLUME_PATH, fill: 'currentColor' }))
    }

    /**
     * One Workspace's tally before the states are split.
     * @typedef {{ key: string, title: string, waiting: number, running: number, done: number }} GroupTally
     */

    /**
     * Whether a Session's own timestamp is recent enough to still deserve a
     * finished mark. A missing or zero timestamp cannot be corroborated, so it
     * never earns one (subagent rows carry a zero timestamp).
     * @param updatedAt - the Session summary's epoch-millisecond timestamp.
     * @param now - render-time clock.
     * @returns true while the timestamp reads within the notice window.
     */
    function isFresh(updatedAt, now) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return false
      return now - updatedAt <= FINISHED_WINDOW_MS
    }

    /**
     * What this mount has watched happen, keyed by Session id.
     *
     * `running` holds every Session seen running since the mount; `stoppedAt`
     * holds the time a Session was watched stop while still carrying the unread
     * mark, and only for Sessions first seen running. Together they let the
     * finished mark expire on its own rather than wait for the browser to clear
     * it — and they cover a Session that ran for hours, whose `updatedAt` is
     * the time of its last prompt, not the time it stopped.
     * @typedef {{ running: Set<string>, stoppedAt: Map<string, number> }} Watch
     */

    /** Drop one Session from the watch (archived or gone). */
    function forget(watch, sessionId) {
      watch.running.delete(sessionId)
      watch.stoppedAt.delete(sessionId)
    }

    /** Whether any direct subagent child of one Session is currently running. */
    function runsChild(sessionId, children, sessions, statuses) {
      const kids = children.get(sessionId)
      if (kids === undefined) return false
      for (const childId of kids) {
        const status = statuses?.get?.(childId)
        // The status feed is authoritative where it knows the child; the
        // summary's own running flag is the fallback, matching the browser's
        // precedence.
        const running = status?.running === undefined
          ? sessions[childId]?.running === true
          : status.running === true
        if (running) return true
      }
      return false
    }

    /** Direct subagent children per parent Session id. */
    function childMap(sessions) {
      const children = new Map()
      for (const sessionId of Object.keys(sessions)) {
        const row = sessions[sessionId]
        if (row?.origin !== 'subagent' || typeof row.parentId !== 'string') continue
        const list = children.get(row.parentId)
        if (list === undefined) children.set(row.parentId, [sessionId])
        else list.push(sessionId)
      }
      return children
    }

    /**
     * The subagents of one Session that are running right now.
     *
     * The shipped row treats a running child as the parent's live activity, so
     * every surface that shows the parent lists the children that keep it busy.
     * A child the status feed does not know falls back to its own summary bit.
     *
     * @param sessionId - parent Session to inspect.
     * @param children - direct subagent children per parent id.
     * @param sessions - all Session summaries.
     * @param statuses - Session UI status map, when available.
     * @returns the running children as `{id, title}` in feed order.
     */
    function runningAgents(sessionId, children, sessions, statuses) {
      const agents = []
      for (const childId of children.get(sessionId) ?? []) {
        const child = sessions[childId]
        if (child === null || child === undefined) continue
        const status = statuses?.get?.(childId)
        const running = status?.running === undefined
          ? child.running === true
          : status.running === true
        if (running) agents.push({ id: childId, title: sessionTitle(child, 'active.agent') })
      }
      return agents
    }

    /**
     * The pending-interaction kind a Session reports, normalized for both the
     * status mark and the active rail. `null` means nothing is pending; an
     * interaction without a kind is still pending, so it reads as `default`.
     * @param status - one Session's UI status, when the feed knows it.
     * @returns the kind string, `default`, or null.
     */
    function pendingKindOf(status) {
      const interaction = status?.pendingInteraction
      if (interaction === undefined || interaction === null) return null
      return typeof interaction.kind === 'string' && interaction.kind !== '' ? interaction.kind : 'default'
    }

    /** Dictionary key for one pending-interaction kind. */
    function pendingReasonKey(kind) {
      if (kind === 'approval') return 'notify.waitingReason.approval'
      if (kind === 'plan-review') return 'notify.waitingReason.planReview'
      if (kind === 'question') return 'notify.waitingReason.question'
      return 'notify.waitingReason.default'
    }

    /** One Session's title, with the caller's fallback for an unnamed row. */
    function sessionTitle(row, fallbackKey) {
      if (row !== null && typeof row === 'object') {
        if (typeof row.displayTitle === 'string' && row.displayTitle !== '') return row.displayTitle
        if (typeof row.title === 'string' && row.title !== '') return row.title
      }
      return message(fallbackKey)
    }

    /**
     * One Session's live mark, matching the shipped row precedence.
     * @param sessionId - Session to classify.
     * @param row - its summary.
     * @param statuses - Session UI status map.
     * @param children - subagent children map.
     * @param sessions - all summaries (subagent fallback).
     * @returns `warning`, `ongoing`, `done`, or undefined for idle.
     */
    function sessionFacts(sessionId, row, statuses, children, sessions) {
      const status = statuses?.get?.(sessionId)
      const pendingKind = pendingKindOf(status)
      const running = status?.running === true
        || (status?.running === undefined && row?.running === true)
        || runsChild(sessionId, children, sessions, statuses)
      const completionUnread = status?.completionUnread === true
      const mark = pendingKind !== null ? 'warning' : running ? 'ongoing' : completionUnread ? 'done' : undefined
      return { pendingKind, running, completionUnread, mark }
    }

    /**
     * One Session's live mark, matching the shipped row precedence.
     * @param sessionId - Session to classify.
     * @param row - its summary.
     * @param statuses - Session UI status map.
     * @param children - subagent children map.
     * @param sessions - all summaries (subagent fallback).
     * @returns `warning`, `ongoing`, `done`, or undefined for idle.
     */
    function sessionMark(sessionId, row, statuses, children, sessions) {
      return sessionFacts(sessionId, row, statuses, children, sessions).mark
    }

    /**
     * Build the status map the marks expect from the feeds a newer sidebar
     * exposes.
     *
     * DSH 0.3 dropped the single `useSessionStatus` snapshot: the running bit
     * and the unread-completion bit now live on each Session summary, while
     * pending interactions arrive as their own per-Session map. This folds the
     * three feeds into the shape `sessionFacts` already reads, so waiting,
     * running, finished and subagent activity keep working unchanged.
     *
     * @param byId - Session summaries keyed by id.
     * @param pendingInteractions - pending interaction map by Session, when the
     *   assembly exposes `useSessionPendingInteraction`.
     * @returns a status map covering every known Session.
     */
    function deriveStatusMap(byId, pendingInteractions) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const pending = pendingInteractions !== null && typeof pendingInteractions?.get === 'function'
        ? pendingInteractions
        : undefined
      const map = new Map()
      for (const sessionId of Object.keys(sessions)) {
        const row = sessions[sessionId]
        if (row === null || typeof row !== 'object') continue
        const interaction = pending?.get?.(sessionId)
        const status = {
          running: row.running === true,
          completionUnread: row.completed === true,
        }
        if (interaction !== null && interaction !== undefined) {
          status.pendingInteraction = {
            kind: typeof interaction.kind === 'string' && interaction.kind !== ''
              ? interaction.kind
              : 'default',
          }
        }
        map.set(sessionId, status)
      }
      return map
    }

    /**
     * Which Workspace groups own a waiting, running, or just-finished Session.
     *
     * Precedence matches the shipped Session row: waiting for the user outranks
     * running, which outranks the finished reminder. Each Session therefore
     * lands in exactly one tally, so the counts in the hidden description add
     * up to the number of marked Sessions. Archived Sessions are skipped, the
     * same way the default browser view hides them. A running subagent keeps
     * its parent's Workspace busy even when the parent turn already settled;
     * subagent rows are not workspace members, so they never create a mark of
     * their own.
     *
     * @param items - Workspace rows from the Workspace snapshot.
     * @param byId - Session summaries keyed by id.
     * @param statuses - Session UI status map (running / pendingInteraction / completionUnread).
     * @param archivedSessionIds - registry-global archive set.
     * @param now - render-time clock, epoch milliseconds.
     * @param watch - this mount's running/stopped observations.
     * @returns marked group keys by state, counts, and display titles.
     */
    function deriveActivity(items, byId, statuses, archivedSessionIds, now, watch) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined

      /** Session id → owning Workspace key (ungrouped bucket is `''`). */
      const workspaceOf = new Map()
      /** Workspace key → display title. */
      const titles = new Map()
      for (const workspace of Array.isArray(items) ? items : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const key = typeof workspace.workspaceId === 'string' ? workspace.workspaceId : ''
        titles.set(key, typeof workspace.title === 'string' ? workspace.title : '')
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          workspaceOf.set(sessionId, key)
        }
      }

      const children = childMap(sessions)

      /** @type {Map<string, GroupTally>} */
      const groups = new Map()
      const tally = (key) => {
        let group = groups.get(key)
        if (group === undefined) {
          group = { key, title: titles.get(key) ?? '', waiting: 0, running: 0, done: 0 }
          groups.set(key, group)
        }
        return group
      }

      for (const sessionId of Object.keys(sessions).sort()) {
        const row = sessions[sessionId]
        if (row === null || row === undefined) continue
        if (row.origin === 'subagent') continue
        if (archived.has(sessionId)) {
          forget(watch, sessionId)
          continue
        }

        const status = statusMap?.get?.(sessionId)
        const running = status?.running === true
          || (status?.running === undefined && row.running === true)
          || runsChild(sessionId, children, sessions, statusMap)
        const waiting = status?.pendingInteraction !== undefined && status?.pendingInteraction !== null

        if (running) {
          watch.running.add(sessionId)
          watch.stoppedAt.delete(sessionId)
        } else if (watch.running.delete(sessionId) && status?.completionUnread === true) {
          watch.stoppedAt.set(sessionId, now)
        }

        const recent = isFresh(row.updatedAt, now)
          || (watch.stoppedAt.get(sessionId) !== undefined
            && now - watch.stoppedAt.get(sessionId) <= FINISHED_WINDOW_MS)
        const key = workspaceOf.has(sessionId) ? workspaceOf.get(sessionId) : ''

        if (waiting) {
          tally(key).waiting += 1
        } else if (running) {
          tally(key).running += 1
        } else if (status?.completionUnread === true && recent) {
          tally(key).done += 1
        }
      }

      // Prune observations that can no longer produce a mark.
      for (const sessionId of watch.running) {
        if (sessions[sessionId] === undefined) watch.running.delete(sessionId)
      }
      for (const [sessionId, stoppedAt] of watch.stoppedAt) {
        if (sessions[sessionId] === undefined || now - stoppedAt > FINISHED_WINDOW_MS) {
          watch.stoppedAt.delete(sessionId)
        }
      }

      const waitingKeys = []
      const runningKeys = []
      const doneKeys = []
      const names = new Map()
      const totals = { waiting: 0, running: 0, done: 0 }
      let marked = 0
      for (const group of groups.values()) {
        const total = group.waiting + group.running + group.done
        if (total === 0) continue
        if (group.waiting > 0) waitingKeys.push(group.key)
        else if (group.running > 0) runningKeys.push(group.key)
        else doneKeys.push(group.key)
        totals.waiting += group.waiting
        totals.running += group.running
        totals.done += group.done
        marked += total
        names.set(group.key, group.title)
      }
      waitingKeys.sort()
      runningKeys.sort()
      doneKeys.sort()

      return { waiting: waitingKeys, running: runningKeys, done: doneKeys, totals, marked, names }
    }

    /**
     * The selectors for one state's rows, each carrying its own pseudo-element.
     *
     * Every rule repeats the whole selector list. A comma-joined list applies
     * the trailing `::after` to its last member only, so sharing one prefix
     * would leave every row but one undecorated once two Workspaces share a
     * state.
     */
    function selectors(keys, suffix) {
      return keys.map((key) => `[data-row-key="workspace:${quote(key)}"]${suffix}`).join(',')
    }

    /**
     * The stylesheet that draws each marked row's trailing mark.
     *
     * The mark is the row's `::after`, a flex child at the empty right-hand end
     * beside the row actions, so it never displaces the title and needs no
     * positioning. Waiting is a solid amber dot, running is the product's blue
     * as a stroked ring, finished is the product's green dot. Colors come from
     * the same theme tokens the Session rows use, so both levels agree and both
     * themes are covered.
     * @param activity - derived activity for the current render.
     * @returns CSS text (no base rules).
     */
    function rowCss(activity) {
      const parts = []

      if (activity.waiting.length > 0) {
        const waiting = selectors(activity.waiting, '::after')
        parts.push(
          `${waiting}{content:"";flex:none;box-sizing:border-box;width:6px;height:6px;`,
          'margin-inline-start:2px;border-radius:50%;',
          'background:var(--dsw-alias-state-warn-primary);',
          'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)}',
        )
      }

      if (activity.running.length > 0) {
        const running = selectors(activity.running, '::after')
        parts.push(
          `${running}{content:"";flex:none;box-sizing:border-box;width:10px;height:10px;`,
          'margin-inline-start:2px;background-color:var(--dsw-static-deepseek-450);',
          `-webkit-mask-image:${RING};mask-image:${RING};`,
          '-webkit-mask-size:100% 100%;mask-size:100% 100%;',
          '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;',
          'animation:dsws-spin 1.5s linear infinite}',
          `@media (prefers-reduced-motion:reduce){${running}{animation:none;opacity:.7}}`,
        )
      }

      if (activity.done.length > 0) {
        const done = selectors(activity.done, '::after')
        parts.push(
          `${done}{content:"";flex:none;box-sizing:border-box;width:6px;height:6px;`,
          'margin-inline-start:2px;border-radius:50%;',
          'background:var(--dsw-alias-state-success-primary);',
          'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}',
        )
      }

      return parts.join('')
    }

    /**
     * The hidden description of the same state.
     *
     * Pseudo-elements are not reliably announced, so the aggregate travels as
     * text: counts by state followed by the Workspace names, bounded so a large
     * fleet does not turn into a paragraph.
     * @param activity - derived activity for the current render.
     * @returns one localized sentence.
     */
    function describe(activity) {
      const separator = message('activity.listSeparator')
      const clauses = []
      if (activity.totals.waiting > 0) {
        clauses.push(message('activity.waiting', { n: activity.totals.waiting }))
      }
      if (activity.totals.running > 0) {
        clauses.push(message('activity.running', { n: activity.totals.running }))
      }
      if (activity.totals.done > 0) {
        clauses.push(message('activity.done', { n: activity.totals.done }))
      }
      const orderedKeys = [...activity.waiting, ...activity.running, ...activity.done]
      const names = orderedKeys.map((key) => {
        const title = activity.names.get(key)
        return title !== undefined && title !== '' ? title : message('activity.unnamed')
      })
      const listed = names.slice(0, MAX_NAMES)
      const rest = names.length - listed.length
      if (rest > 0) listed.push(message('activity.more', { n: rest }))
      return message('activity.summary', {
        clauses: clauses.join(separator),
        names: listed.join(separator),
      })
    }

    /** A short relative label matching the row timestamps the sidebar shows. */
    function relativeTime(updatedAt, now) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return ''
      const elapsed = Math.max(0, now - updatedAt)
      const minute = 60 * 1000
      const hour = 60 * minute
      const day = 24 * hour
      if (elapsed < minute) return message('time.now')
      if (elapsed < hour) return message('time.minutes', { n: Math.floor(elapsed / minute) })
      if (elapsed < day) return message('time.hours', { n: Math.floor(elapsed / hour) })
      return message('time.days', { n: Math.floor(elapsed / day) })
    }

    /**
     * The compact status word a pinned row shows beside its title. Idle rows
     * stay silent; waiting names the reason, running names a live subagent
     * count when there is one, and a finished reminder reads "Finished".
     * @param entry - one pinned session entry from {@link buildPinnedView}.
     * @returns the label, or an empty string for an idle conversation.
     */
    function pinnedStateText(entry) {
      if (entry === null || typeof entry !== 'object') return ''
      if (entry.mark === 'warning') {
        if (entry.pendingKind === 'approval') return message('pinned.state.approval')
        if (entry.pendingKind === 'plan-review') return message('pinned.state.planReview')
        if (entry.pendingKind === 'question') return message('pinned.state.question')
        return message('pinned.state.waiting')
      }
      if (entry.mark === 'ongoing') {
        const count = Array.isArray(entry.agents) ? entry.agents.length : 0
        if (count > 0) return message(count === 1 ? 'active.agentsOne' : 'active.agents', { n: count })
        return message('pinned.state.running')
      }
      if (entry.mark === 'done') return message('recent.finished')
      return ''
    }

    /**
     * The full status sentence for a pinned row's tooltip, naming the running
     * subagents when there are any.
     * @param entry - one pinned session entry.
     * @returns the status plus agent names, or an empty string when idle.
     */
    function pinnedStateTitle(entry) {
      const label = pinnedStateText(entry)
      const agents = Array.isArray(entry?.agents) ? entry.agents : []
      if (agents.length === 0) return label
      const names = agents.map((agent) => agent.title).join(message('activity.listSeparator'))
      return `${label} · ${message('active.agentNames', { names })}`
    }

    /**
     * How many pinned conversations in one workspace group are waiting,
     * running or finished, so a collapsed group can still report live work.
     * @param group - one pinned workspace group.
     * @returns the three counts.
     */
    function groupStateCounts(group) {
      let waiting = 0
      let running = 0
      let done = 0
      for (const session of Array.isArray(group?.sessions) ? group.sessions : []) {
        if (session.mark === 'warning') waiting += 1
        else if (session.mark === 'ongoing') running += 1
        else if (session.mark === 'done') done += 1
      }
      return { waiting, running, done }
    }

    /**
     * Group the registry-global pin set per Workspace for the pinned section.
     *
     * Order follows the pinned feed (most recently pinned first) inside each
     * group, while groups themselves follow the sidebar's Workspace order and
     * end with the ungrouped bucket. Archived, blank and subagent sessions are
     * skipped: they have no ordinary row to lift anyway.
     *
     * @param pinnedSessionIds - ordered registry pin set.
     * @param items - Workspace rows.
     * @param byId - Session summaries.
     * @param statuses - Session UI status map.
     * @param archivedSessionIds - registry archive set.
     * @param now - render clock for the relative label.
     * @param currentId - the selected Session id, when the feed exposes it.
     * @returns groups, visible ids (for the hide rules), and the total.
     */
    function buildPinnedView(pinnedSessionIds, items, byId, statuses, archivedSessionIds, now, currentId) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined
      const children = childMap(sessions)

      const ownerOf = new Map()
      const titles = new Map()
      const workspaceOrder = []
      for (const workspace of Array.isArray(items) ? items : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const key = typeof workspace.workspaceId === 'string' ? workspace.workspaceId : ''
        workspaceOrder.push(key)
        titles.set(key, typeof workspace.title === 'string' ? workspace.title : '')
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          ownerOf.set(sessionId, key)
        }
      }

      const byGroup = new Map()
      const seen = new Set()
      for (const rawId of Array.isArray(pinnedSessionIds) ? pinnedSessionIds : []) {
        const id = typeof rawId === 'string' ? rawId : String(rawId)
        if (seen.has(id)) continue
        seen.add(id)
        const row = sessions[id]
        if (row === null || row === undefined) continue
        if (row.origin === 'subagent' || row.blank === true) continue
        if (archived.has(id)) continue
        const key = ownerOf.has(id) ? ownerOf.get(id) : ''
        const title = typeof row.displayTitle === 'string' && row.displayTitle !== ''
          ? row.displayTitle
          : typeof row.title === 'string' && row.title !== ''
            ? row.title
            : message('pinned.untitled')
        const facts = sessionFacts(id, row, statusMap, children, sessions)
        const entry = {
          id,
          title,
          workspace: titles.get(key) ?? '',
          time: relativeTime(row.updatedAt, now),
          mark: facts.mark,
          pendingKind: facts.pendingKind,
          running: facts.running,
          completionUnread: facts.completionUnread,
          agents: runningAgents(id, children, sessions, statusMap),
          current: id === currentId || (row.retainedBy?.mainView ?? 0) > 0,
        }
        const list = byGroup.get(key)
        if (list === undefined) byGroup.set(key, [entry])
        else list.push(entry)
      }

      const orderedKeys = workspaceOrder.filter((key) => byGroup.has(key))
      if (byGroup.has('')) orderedKeys.push('')

      const groups = []
      const ids = []
      for (const key of orderedKeys) {
        const listed = byGroup.get(key)
        if (listed === undefined) continue
        for (const entry of listed) ids.push(entry.id)
        groups.push({
          key,
          title: titles.get(key) ?? '',
          count: listed.length,
          containsCurrent: listed.some((entry) => entry.current),
          sessions: listed,
        })
      }
      return { groups, ids, total: ids.length }
    }

    /**
     * The shared scope every rail reads: Workspace ownership and titles, the
     * status map, subagent children, and the sessions already visible in the
     * pinned section.
     */
    function railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined
      const titles = new Map()
      const ownerOf = new Map()
      for (const workspace of Array.isArray(items) ? items : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const key = typeof workspace.workspaceId === 'string' ? workspace.workspaceId : ''
        titles.set(key, typeof workspace.title === 'string' ? workspace.title : '')
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          ownerOf.set(sessionId, key)
        }
      }
      const lifted = new Set(Array.isArray(pinnedSessionIds) ? pinnedSessionIds : [])
      return {
        sessions,
        statusMap,
        children: childMap(sessions),
        titles,
        ownerOf,
        archived: new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : []),
        lifted,
      }
    }

    /**
     * Whether a Session can appear in a rail at all: a real conversation that
     * is not archived and not already lifted into Pinned.
     */
    function railEligible(scope, sessionId) {
      const row = scope.sessions[sessionId]
      if (row === null || row === undefined) return false
      if (row.origin === 'subagent') return false
      if (scope.archived.has(sessionId)) return false
      if (scope.lifted.has(sessionId)) return false
      return true
    }

    /**
     * Conversations that are live right now, across every Workspace.
     *
     * The sidebar only shows a status dot on the row of an expanded Workspace,
     * so a collapsed group — or a long list scrolled past — hides that an agent
     * is still working or that an approval is pending. This projection flattens
     * those conversations into one rail that does not depend on any group being
     * open: waiting first, then running, newest activity first inside a state.
     *
     * A parent whose own turn settled but whose subagent is still running stays
     * listed; subagent rows themselves are not Workspace members and never get
     * a row of their own. Archived Sessions are skipped like everywhere else,
     * and a blank Conversation that starts running is titled for the rail
     * rather than dropped.
     *
     * Conversations already lifted into the pinned section are skipped: those
     * rows are visible directly below the rail with their own live mark, so
     * repeating them here would show one conversation twice. Conversations
     * waiting on you belong to the pending rail, not this one.
     *
     * @param items - Workspace rows from the Workspace snapshot.
     * @param byId - Session summaries keyed by id.
     * @param statuses - Session UI status map (running / pendingInteraction).
     * @param archivedSessionIds - registry-global archive set.
     * @param pinnedSessionIds - registry-global pin set, already on screen.
     * @returns live entries, their ids, and their count.
     */
    function buildActiveView(items, byId, statuses, archivedSessionIds, pinnedSessionIds) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds)
      const entries = []
      for (const sessionId of Object.keys(scope.sessions)) {
        if (!railEligible(scope, sessionId)) continue
        const row = scope.sessions[sessionId]
        const status = scope.statusMap?.get?.(sessionId)
        if (pendingKindOf(status) !== null) continue
        const running = status?.running === true
          || (status?.running === undefined && row.running === true)

        const agents = []
        for (const childId of scope.children.get(sessionId) ?? []) {
          const child = scope.sessions[childId]
          if (child === null || child === undefined) continue
          const childStatus = scope.statusMap?.get?.(childId)
          const childRunning = childStatus?.running === undefined
            ? child.running === true
            : childStatus.running === true
          if (childRunning) agents.push({ id: childId, title: sessionTitle(child, 'active.agent') })
        }

        // A settled parent turn with a running subagent is still live work, so
        // the conversation stays in the rail until the last child stops.
        if (!running && agents.length === 0) continue

        const workspaceKey = scope.ownerOf.has(sessionId) ? scope.ownerOf.get(sessionId) : ''
        const updatedAt = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)
          ? row.updatedAt
          : 0
        entries.push({
          id: sessionId,
          title: sessionTitle(row, 'active.untitled'),
          workspace: scope.titles.get(workspaceKey) ?? '',
          key: workspaceKey,
          running: true,
          mark: 'ongoing',
          agents,
          stamp: updatedAt,
          updatedAt,
          current: (row.retainedBy?.mainView ?? 0) > 0,
        })
      }

      // The most recently active conversation leads; then the id keeps the
      // order stable across renders.
      entries.sort((left, right) => {
        if (right.updatedAt !== left.updatedAt) return right.updatedAt - left.updatedAt
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      })

      return { entries, ids: entries.map((entry) => entry.id), total: entries.length }
    }

    /**
     * Conversations waiting on you: an approval, a plan review, a question, or
     * any other pending interaction the host reports. This is the most urgent
     * rail, so it shows in every workspace regardless of which groups are open
     * and regardless of pinning — a pinned approval still needs your answer.
     *
     * Waiting longest leads: the oldest activity stamp comes first, with the
     * host's pending kind shown as the reason. A running turn that is blocked
     * on the interaction belongs here, not to the active rail.
     *
     * @param items - Workspace rows from the Workspace snapshot.
     * @param byId - Session summaries keyed by id.
     * @param statuses - Session UI status map (running / pendingInteraction).
     * @param archivedSessionIds - registry-global archive set.
     * @returns pending entries, oldest first, and their ids.
     */
    function buildPendingView(items, byId, statuses, archivedSessionIds) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, [])
      const entries = []
      for (const sessionId of Object.keys(scope.sessions)) {
        const row = scope.sessions[sessionId]
        if (row === null || row === undefined) continue
        if (row.origin === 'subagent') continue
        if (scope.archived.has(sessionId)) continue
        const status = scope.statusMap?.get?.(sessionId)
        const pendingKind = pendingKindOf(status)
        if (pendingKind === null) continue
        const updatedAt = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)
          ? row.updatedAt
          : 0
        const workspaceKey = scope.ownerOf.has(sessionId) ? scope.ownerOf.get(sessionId) : ''
        entries.push({
          id: sessionId,
          title: sessionTitle(row, 'active.untitled'),
          workspace: scope.titles.get(workspaceKey) ?? '',
          key: workspaceKey,
          pendingKind,
          mark: 'warning',
          stamp: updatedAt,
          updatedAt,
          current: (row.retainedBy?.mainView ?? 0) > 0,
        })
      }

      // Waiting longest leads; a Session without a usable stamp sinks rather
      // than jumping the queue.
      const rank = (entry) => (entry.updatedAt > 0 ? entry.updatedAt : Number.MAX_SAFE_INTEGER)
      entries.sort((left, right) => {
        if (rank(left) !== rank(right)) return rank(left) - rank(right)
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      })
      return { entries, ids: entries.map((entry) => entry.id), total: entries.length }
    }

    /**
     * Conversations finished recently and not opened since, across every
     * Workspace. This is the catch-up rail: a turn that ends while you are
     * elsewhere would otherwise leave only a green dot on a folder row, and the
     * conversation itself would be buried in a collapsed group.
     *
     * The window matches the finished mark: one hour. A Session watched
     * finishing is stamped with the stop time this mount observed; one that
     * finished while the app was closed falls back to its last update time.
     * Running and waiting conversations belong to their own rails, and rows
     * already lifted into Pinned stay there.
     *
     * @param items - Workspace rows from the Workspace snapshot.
     * @param byId - Session summaries keyed by id.
     * @param statuses - Session UI status map (running / pendingInteraction / completionUnread).
     * @param archivedSessionIds - registry-global archive set.
     * @param pinnedSessionIds - registry-global pin set, already on screen.
     * @param watch - this mount's running/stopped observations.
     * @param now - render-time clock, epoch milliseconds.
     * @returns finished entries, newest finish first, and their ids.
     */
    function buildRecentView(items, byId, statuses, archivedSessionIds, pinnedSessionIds, watch, now) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds)
      const stoppedAt = watch !== null && typeof watch === 'object' ? watch.stoppedAt : undefined
      const entries = []
      for (const sessionId of Object.keys(scope.sessions)) {
        if (!railEligible(scope, sessionId)) continue
        const row = scope.sessions[sessionId]
        const status = scope.statusMap?.get?.(sessionId)
        if (status?.completionUnread !== true) continue
        if (pendingKindOf(status) !== null) continue
        const running = status?.running === true
          || (status?.running === undefined && row.running === true)
        // A settled parent with a running subagent is still live work and
        // belongs to the Active rail, not the catch-up rail.
        if (running || runsChild(sessionId, scope.children, scope.sessions, scope.statusMap)) continue

        const observed = typeof stoppedAt?.get === 'function' ? stoppedAt.get(sessionId) : undefined
        const stopped = typeof observed === 'number' && Number.isFinite(observed) ? observed : 0
        const updatedAt = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt)
          ? row.updatedAt
          : 0
        const fresh = isFresh(updatedAt, now)
          || (stopped > 0 && now - stopped <= FINISHED_WINDOW_MS)
        if (!fresh) continue
        const finishedAt = stopped > 0 ? stopped : updatedAt
        if (finishedAt <= 0) continue

        const workspaceKey = scope.ownerOf.has(sessionId) ? scope.ownerOf.get(sessionId) : ''
        entries.push({
          id: sessionId,
          title: sessionTitle(row, 'active.untitled'),
          workspace: scope.titles.get(workspaceKey) ?? '',
          key: workspaceKey,
          mark: 'done',
          stamp: finishedAt,
          finishedAt,
          updatedAt,
          current: (row.retainedBy?.mainView ?? 0) > 0,
        })
      }

      // The most recent finish leads; a stop watched by this mount outranks the
      // last-update fallback because it is the better finish time.
      entries.sort((left, right) => {
        if (right.finishedAt !== left.finishedAt) return right.finishedAt - left.finishedAt
        if (right.updatedAt !== left.updatedAt) return right.updatedAt - left.updatedAt
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      })
      return { entries, ids: entries.map((entry) => entry.id), total: entries.length }
    }

    /**
     * Hide the pinned rows inside the official browser list.
     *
     * Search-result rows carry no `data-row-key`, so their occurrence stays
     * visible; only the grouped/flat tree rows are lifted into the pinned
     * section.
     * @param ids - Session ids currently rendered in the pinned section.
     * @returns CSS text, empty when nothing is pinned.
     */
    function hideCss(ids) {
      if (!Array.isArray(ids) || ids.length === 0) return ''
      const rows = ids.map((id) => `[data-row-key="session:${quote(id)}"]`).join(',')
      return `${rows}{display:none!important}`
    }

    /**
     * Sessions that continue another conversation, keyed by session id.
     *
     * The shell keeps forks flat: the stored session records its parent and the
     * sidebar summary carries it as `parentId`, but no shipped row reads the
     * relation — the only hint is the "(n)" the fork action appends to the
     * title. The marker gives such a row a branch glyph, an indent, and the
     * parent's name in its tooltip.
     *
     * A self-parented row (a corrupt or hand-edited header) is ignored, and a
     * parent that is no longer listed still marks the child, with a generic
     * tooltip: the branch is real even when the parent was archived away.
     * @param byId - session summaries from the sidebar feed.
     * @returns one entry per forked session: its parent id and tooltip text.
     */
    function branchRows(byId) {
      const rows = new Map()
      if (byId === null || typeof byId !== 'object') return rows
      for (const [id, row] of Object.entries(byId)) {
        const parentId = row !== null && typeof row === 'object' && typeof row.parentId === 'string'
          ? row.parentId
          : ''
        if (parentId === '' || parentId === id) continue
        const parent = byId[parentId]
        const parentTitle = parent !== null && typeof parent === 'object'
          ? typeof parent.displayTitle === 'string' && parent.displayTitle !== ''
            ? parent.displayTitle
            : typeof parent.title === 'string' && parent.title !== ''
              ? parent.title
              : ''
          : ''
        rows.set(id, {
          parentId,
          tip: parentTitle === ''
            ? message('branch.fromUnknown')
            : message('branch.from', { title: parentTitle }),
        })
      }
      return rows
    }

    /**
     * Indent and glyph for the forked rows, one rule per row.
     *
     * The indent repeats the shell's own padding formula plus a step, so a row
     * that already carries a workspace indent keeps it. The glyph is a masked
     * background rather than a text node: it inherits the theme colour and
     * cannot be selected or read out.
     * @param branches - map from branchRows().
     * @returns CSS text, or an empty string when nothing is forked.
     */
    function branchCss(branches) {
      // Duck-typed rather than `instanceof Map`: the bundle is loaded in a
      // separate realm, where a Map built by the shell is not this realm's Map.
      if (branches === null || branches === undefined || typeof branches.keys !== 'function') return ''
      if (typeof branches.size !== 'number' || branches.size === 0) return ''
      const rules = []
      for (const id of branches.keys()) {
        const row = `[data-row-key="session:${quote(id)}"]`
        rules.push(`${row}{padding-inline-start:calc(var(--dsh-sidebar-row-padding) - var(--dsh-sidebar-paint-inset) + var(--dsh-workspace-indent,0px) + 14px)}`)
        rules.push(
          `${row}::before{content:"";flex:none;width:12px;height:12px;margin-right:1px;`,
          'background-color:var(--dsw-alias-label-tertiary);',
          '-webkit-mask:var(--dsws-branch-icon) center / 12px 12px no-repeat;',
          'mask:var(--dsws-branch-icon) center / 12px 12px no-repeat}',
        )
      }
      return rules.join('')
    }

    /**
     * Write the branch tooltip onto the shipped rows.
     *
     * CSS can indent and draw the glyph, but the parent's name only reaches a
     * row through its `title` attribute, which the shell does not set on
     * session rows. The marker attribute remembers that the tooltip is ours, so
     * it is removed again once the session stops being a fork.
     * @param doc - document that owns the sidebar.
     * @param branches - map from branchRows().
     */
    function syncBranchTitles(doc, branches) {
      if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return
      if (branches === null || branches === undefined || typeof branches.get !== 'function') return
      let rows
      try {
        rows = doc.querySelectorAll('[data-row-key^="session:"]')
      } catch {
        return
      }
      for (const row of rows) {
        const key = row.getAttribute('data-row-key') ?? ''
        if (!key.startsWith('session:')) continue
        const branch = branches.get(key.slice('session:'.length))
        if (branch === undefined) {
          if (row.getAttribute('data-dsws-branch-tip') !== null) {
            row.removeAttribute('data-dsws-branch-tip')
            row.removeAttribute('title')
          }
          continue
        }
        if (row.getAttribute('data-dsws-branch-tip') !== branch.tip) {
          row.setAttribute('data-dsws-branch-tip', branch.tip)
          row.setAttribute('title', branch.tip)
        }
      }
    }

    /**
     * Stylesheet shared by both rails. It reuses the shipped row geometry (32px
     * rows, the same radii and theme tokens) and the pinned section's status
     * dot, so the rails read as one sidebar surface. Only the header glyph
     * differs: a spinning ring for live work, a green dot for a finish.
     */
    const RAIL_CSS = [
      '.dsws-rail-section{flex:none;box-sizing:border-box;max-height:min(25vh,200px);overflow-y:auto;',
      'overflow-x:hidden;margin:0;padding:0 2px 2px;overscroll-behavior:contain;',
      '--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);',
      '--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}',
      '.dsws-rail-section[data-kind="recent"]{max-height:min(20vh,160px)}',
      '.dsws-rail-headerrow{display:flex;align-items:center;gap:2px;margin:0;padding:0 2px 0 0}',
      '.dsws-rail-header{display:flex;align-items:center;gap:6px;box-sizing:border-box;width:100%;height:30px;',
      'margin:0;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:none;',
      'color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:18px;font-weight:500;',
      'cursor:pointer;text-align:left;user-select:none}',
      '.dsws-rail-header:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-rail-header:focus-visible,.dsws-rail-row:focus-visible{',
      'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));',
      'outline-offset:-2px}',
      '.dsws-rail-glyph{flex:none;width:14px;height:14px;display:inline-flex;align-items:center;justify-content:center}',
      '.dsws-rail-glyph[data-kind="active"]::before{content:"";width:10px;height:10px;',
      'background-color:var(--dsw-static-deepseek-450);',
      `-webkit-mask-image:${RING};mask-image:${RING};-webkit-mask-size:100% 100%;mask-size:100% 100%;`,
      '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;animation:dsws-spin 1.5s linear infinite}',
      '.dsws-rail-glyph[data-kind="pending"]::before{content:"";width:6px;height:6px;border-radius:50%;',
      'background:var(--dsw-alias-state-warn-primary);',
      'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)}',
      '.dsws-rail-glyph[data-kind="recent"]::before{content:"";width:6px;height:6px;border-radius:50%;',
      'background:var(--dsw-alias-state-success-primary);',
      'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}',
      '.dsws-rail-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-rail-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;',
      'font-variant-numeric:tabular-nums;font-weight:400}',
      '.dsws-rail-chevron{flex:none;width:12px;height:12px;display:inline-flex;align-items:center;',
      'justify-content:center;color:var(--dsw-alias-label-tertiary);transform:rotate(0deg);',
      'transition:transform .15s ease}',
      '.dsws-rail-chevron[data-open="true"]{transform:rotate(90deg)}',
      '.dsws-rail-row{display:flex;align-items:center;gap:4px;box-sizing:border-box;width:100%;',
      'min-height:32px;margin:0;padding:3px 6px 3px 8px;border:0;border-radius:var(--dsw-radius-md);background:none;',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:20px;cursor:pointer;',
      'text-align:left;user-select:none}',
      '.dsws-rail-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-rail-row[data-current="true"]{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-rail-text{flex:1;min-width:0;display:flex;flex-direction:column}',
      '.dsws-rail-title{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-rail-meta{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:15px;',
      'overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '@media (prefers-reduced-motion:reduce){.dsws-rail-glyph[data-kind="active"]::before{animation:none;opacity:.7}}',
    ].join('')

    /**
     * Static stylesheet for the pinned section. Geometry mirrors the shipped
     * sidebar: 34px workspace rows, 32px session rows, the same radii, gaps and
     * theme tokens, and a muted section header above them.
     */
    const PINNED_CSS = [
      '@keyframes dsws-spin{to{transform:rotate(360deg)}}',
      '.dsws-pinned{flex:none;box-sizing:border-box;display:flex;flex-direction:column;gap:2px;',
      'margin:0 0 6px;padding:0;min-height:0}',
      '.dsws-pinned[data-rail="true"],.dsws-pinned:empty{display:none}',
      '.dsws-pinned-inner{flex:none;box-sizing:border-box;max-height:min(40vh,320px);overflow-y:auto;',
      'overflow-x:hidden;margin:0;padding:0 2px 2px;overscroll-behavior:contain;',
      '--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);',
      '--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2)}',
      '.dsws-pinned-fallback{max-height:min(30vh,220px);overflow-y:auto;margin:0 0 4px;padding-top:4px;',
      'border-top:0.5px solid var(--dsw-alias-border-l2)}',
      '.dsws-pinned-fallback .dsws-rail-section,.dsws-pinned-fallback .dsws-pinned-inner{',
      'max-height:none;overflow:visible}',
      /* The sidebar already scrolls (DSH 0.3): flow inside it instead of
         opening a second capped scroller that can swallow the wheel. */
      '.dsws-pinned[data-scroll="outer"] .dsws-pinned-inner,',
      '.dsws-pinned[data-scroll="outer"] .dsws-rail-section{max-height:none;overflow:visible;',
      'overscroll-behavior:auto}',
      '.dsws-pinned-headerrow{display:flex;align-items:center;gap:2px;margin:0;padding:0 2px 0 0}',
      '.dsws-pinned-header{display:flex;align-items:center;gap:6px;box-sizing:border-box;flex:1;min-width:0;height:30px;',
      'margin:0;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:none;',
      'color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:18px;font-weight:500;',
      'cursor:pointer;text-align:left;user-select:none}',
      '.dsws-pinned-header:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-pinned-header:focus-visible,.dsws-pinned-group-head:focus-visible,',
      '.dsws-pinned-row:focus-visible,.dsws-pinned-unpin:focus-visible,.dsws-pinned-tool:focus-visible{',
      'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));',
      'outline-offset:-2px}',
      '.dsws-pinned-glyph{width:16px;height:16px;flex:none;display:inline-flex;align-items:center;justify-content:center}',
      '.dsws-pinned-label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-pinned-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;',
      'font-variant-numeric:tabular-nums;font-weight:400}',
      '.dsws-pinned-chevron{flex:none;width:12px;height:12px;display:inline-flex;align-items:center;',
      'justify-content:center;color:var(--dsw-alias-label-tertiary);transform:rotate(0deg);',
      'transition:transform .15s ease}',
      '.dsws-pinned-chevron[data-open="true"]{transform:rotate(90deg)}',
      '.dsws-pinned-tools{display:flex;align-items:center;gap:1px;flex:none;padding-right:2px}',
      '.dsws-pinned-tool{width:24px;height:24px;display:inline-flex;align-items:center;justify-content:center;',
      'padding:0;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-tertiary);',
      'cursor:pointer;flex:none}',
      '.dsws-pinned-tool:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dsws-pinned-tool[data-on="true"]{color:var(--dsw-alias-label-secondary)}',
      '.dsws-pinned-tool[data-blocked="true"]{opacity:.55}',
      '.dsws-pinned-notices{display:flex;flex-direction:column;gap:2px;margin:2px 4px 4px}',
      '.dsws-pinned-notice{display:flex;align-items:flex-start;gap:6px;box-sizing:border-box;width:100%;',
      'padding:6px 8px;border:0;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-interactive-bg-hover);',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:16px;text-align:left;cursor:pointer}',
      '.dsws-pinned-notice:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-pinned-notice-icon{flex:none;width:14px;height:14px;display:inline-flex;align-items:center;',
      'justify-content:center;margin-top:1px}',
      '.dsws-pinned-notice[data-kind="waiting"] .dsws-pinned-notice-icon{color:var(--dsw-alias-state-warn-primary)}',
      '.dsws-pinned-notice[data-kind="finished"] .dsws-pinned-notice-icon{color:var(--dsw-alias-state-success-primary)}',
      '.dsws-pinned-notice[data-kind="test"] .dsws-pinned-notice-icon{color:var(--dsw-alias-state-business-primary)}',
      '.dsws-pinned-notice-text{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}',
      '.dsws-pinned-notice-title{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-pinned-notice-body{color:var(--dsw-alias-label-secondary);font-size:11px;line-height:15px;',
      'overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}',
      '.dsws-pinned-notice-close{flex:none;width:18px;height:18px;display:inline-flex;align-items:center;',
      'justify-content:center;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:none;',
      'color:var(--dsw-alias-label-tertiary);cursor:pointer;font-size:14px;line-height:18px}',
      '.dsws-pinned-notice-close:hover{color:var(--dsw-alias-label-primary)}',
      '.dsws-pinned-group{margin-top:1px}',
      '.dsws-pinned-group-head{display:flex;align-items:center;gap:6px;box-sizing:border-box;width:100%;height:34px;',
      'margin:0;padding:0 8px;border:0;border-radius:var(--dsw-radius-md);background:none;',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:20px;cursor:pointer;',
      'text-align:left;user-select:none}',
      '.dsws-pinned-group-head:hover,.dsws-pinned-group-head:focus-visible{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-pinned-fileglyph{width:16px;height:20px;flex:none;display:inline-flex;align-items:center;',
      'justify-content:center;color:var(--dsw-alias-label-tertiary)}',
      '.dsws-pinned-fileglyph[data-active="true"]{color:var(--dsw-alias-state-business-primary)}',
      '.dsws-pinned-arrow{display:none;width:16px;height:20px;flex:none;align-items:center;justify-content:center;color:var(--dsw-alias-label-tertiary);',
      'transform:rotate(0deg);transition:transform .15s ease}',
      '.dsws-pinned-group[data-expanded="true"] .dsws-pinned-arrow{transform:rotate(90deg)}',
      '.dsws-pinned-group-head:hover .dsws-pinned-fileglyph,.dsws-pinned-group-head:focus-visible .dsws-pinned-fileglyph{display:none}',
      '.dsws-pinned-group-head:hover .dsws-pinned-arrow,.dsws-pinned-group-head:focus-visible .dsws-pinned-arrow{display:inline-flex}',
      '.dsws-pinned-group-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-pinned-group-count{flex:none;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;',
      'font-variant-numeric:tabular-nums}',
      '.dsws-pinned-group-flags{display:inline-flex;align-items:center;gap:5px;flex:none;margin-left:6px}',
      '.dsws-pinned-group-flag{display:inline-flex;align-items:center;gap:2px;font-size:10px;line-height:14px;',
      'font-weight:600;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}',
      '.dsws-pinned-group-flag::before{content:"";flex:none;width:5px;height:5px;border-radius:50%;',
      'background:var(--dsw-alias-label-tertiary)}',
      '.dsws-pinned-group-flag[data-tone="warning"]::before{background:var(--dsw-alias-state-warn-primary)}',
      '.dsws-pinned-group-flag[data-tone="ongoing"]::before{background:var(--dsw-static-deepseek-450)}',
      '.dsws-pinned-group-flag[data-tone="done"]::before{background:var(--dsw-alias-state-success-primary)}',
      '.dsws-pinned-row{display:flex;align-items:center;box-sizing:border-box;width:100%;height:32px;',
      'margin:0;padding:0 6px 0 28px;border:0;border-radius:var(--dsw-radius-md);background:none;',
      'color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:20px;cursor:pointer;',
      'text-align:left;user-select:none}',
      '.dsws-pinned-row:hover{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-pinned-row[data-current="true"]{background:var(--dsw-alias-interactive-bg-hover)}',
      '.dsws-pinned-dotslot{width:16px;height:20px;flex:none;display:inline-flex;align-items:center;',
      'justify-content:center;margin-right:4px}',
      '.dsws-pinned-dot{flex:none;border-radius:50%;box-sizing:border-box}',
      '.dsws-pinned-dot[data-state="warning"]{width:6px;height:6px;background:var(--dsw-alias-state-warn-primary);',
      'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)}',
      '.dsws-pinned-dot[data-state="done"]{width:6px;height:6px;background:var(--dsw-alias-state-success-primary);',
      'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}',
      '.dsws-pinned-dot[data-state="ongoing"]{width:10px;height:10px;background-color:var(--dsw-static-deepseek-450);',
      `-webkit-mask-image:${RING};mask-image:${RING};-webkit-mask-size:100% 100%;mask-size:100% 100%;`,
      '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;animation:dsws-spin 1.5s linear infinite}',
      '.dsws-pinned-row-title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-pinned-status{flex:none;margin-left:8px;font-size:11px;line-height:15px;font-weight:500;',
      'letter-spacing:normal;white-space:nowrap}',
      '.dsws-pinned-status[data-state="warning"]{color:var(--dsw-alias-state-warn-primary)}',
      '.dsws-pinned-status[data-state="ongoing"]{color:var(--dsw-static-deepseek-450)}',
      '.dsws-pinned-status[data-state="done"]{color:var(--dsw-alias-state-success-primary)}',
      '.dsws-pinned-time{flex:none;margin-left:6px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px}',
      '.dsws-pinned-unpin{flex:none;width:22px;height:22px;margin-left:2px;display:inline-flex;',
      'align-items:center;justify-content:center;padding:0;border:0;border-radius:var(--dsw-radius-sm);',
      'background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer}',
      '.dsws-pinned-unpin:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dsws-pinned-unpin:disabled{opacity:.45;cursor:default}',
      '.dsws-pinned-statusbar{display:flex;flex-wrap:wrap;align-items:center;gap:10px;',
      'padding:0 8px 6px;color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px}',
      '.dsws-statusbar-seg{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}',
      '.dsws-statusbar-dot{flex:none;width:6px;height:6px;border-radius:50%;',
      'background:var(--dsw-alias-label-tertiary)}',
      '.dsws-statusbar-dot[data-tone="wait"]{background:var(--dsw-alias-state-warn-primary)}',
      '.dsws-statusbar-dot[data-tone="run"]{background:var(--dsw-static-deepseek-450)}',
      '.dsws-statusbar-dot[data-tone="done"]{background:var(--dsw-alias-state-success-primary)}',
      '@media (prefers-reduced-motion:reduce){',
      '.dsws-pinned-dot[data-state="ongoing"]{animation:none;opacity:.7}',
      '.dsws-pinned-chevron,.dsws-pinned-arrow{transition:none}}',
    ].join('')

    /**
     * Diff the status of the pinned conversations against the previous render.
     *
     * Only transitions produce events: the first observation of a session is
     * silent (so reloading the app with a conversation already waiting does not
     * replay old news), repeated renders of the same waiting kind stay quiet,
     * and a kind change (approval → question) is a new event. Finished fires
     * once when a running session stops with its unread completion mark set.
     *
     * @param previous - previous per-session status map.
     * @param sessions - pinned sessions from the current model.
     * @returns the events to deliver plus the map for the next render.
     */
    function notificationEvents(previous, sessions) {
      const next = new Map()
      const events = []
      for (const session of Array.isArray(sessions) ? sessions : []) {
        const pendingKind = typeof session.pendingKind === 'string' ? session.pendingKind : null
        const running = session.running === true
        const completionUnread = session.completionUnread === true
        const state = { pendingKind, running, completionUnread }
        const prior = previous instanceof Map ? previous.get(session.id) : undefined
        if (prior === undefined) {
          next.set(session.id, state)
          continue
        }
        if (pendingKind !== null && pendingKind !== prior.pendingKind) {
          events.push({ type: 'waiting', session })
        }
        if (completionUnread && !running && (prior.running === true || prior.completionUnread !== true)) {
          events.push({ type: 'finished', session })
        }
        next.set(session.id, state)
      }
      return { events, next }
    }

    /** The OS-notification title/body/tag for one diff event. */
    function notificationContent(event) {
      const workspace = typeof event.session.workspace === 'string' && event.session.workspace !== ''
        ? event.session.workspace
        : message('activity.unnamed')
      if (event.type === 'waiting') {
        const reasonKey = pendingReasonKey(event.session.pendingKind)
        return {
          title: message('notify.waiting.title', { title: event.session.title }),
          body: message('notify.waiting.body', { reason: message(reasonKey), workspace }),
          tag: `dsws:${event.session.id}:waiting:${event.session.pendingKind ?? 'default'}`,
        }
      }
      return {
        title: message('notify.finished.title', { title: event.session.title }),
        body: message('notify.finished.body', { workspace }),
        tag: `dsws:${event.session.id}:finished`,
      }
    }

    /** Read the notification preferences without assuming storage access. */
    function readNotificationPrefs() {
      const fallback = { enabled: true, sound: false }
      if (typeof localStorage === 'undefined') return fallback
      try {
        const raw = localStorage.getItem(NOTIFY_STORE_KEY)
        if (typeof raw !== 'string' || raw === '') return fallback
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return fallback
        return {
          enabled: parsed.enabled !== false,
          sound: parsed.sound === true,
        }
      } catch {
        return fallback
      }
    }

    /** Persist notification preferences and return the value for a state update. */
    function writeNotificationPrefs(prefs) {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(NOTIFY_STORE_KEY, JSON.stringify(prefs))
        } catch {
          // Storage may be unavailable; the in-memory preference still applies.
        }
      }
      return prefs
    }

    /** Lazily created audio context for the optional chime. */
    let audioContext

    /**
     * Play the short two-note chime. Failures are contained: a locked or
     * unsupported audio context must never interfere with the notification.
     */
    function playChime() {
      try {
        const Ctx = typeof window === 'undefined'
          ? undefined
          : window.AudioContext ?? window.webkitAudioContext
        if (typeof Ctx !== 'function') return
        audioContext = audioContext ?? new Ctx()
        if (audioContext.state === 'suspended') audioContext.resume().catch(() => {})
        const start = audioContext.currentTime
        for (const [index, frequency] of [880, 1174.66].entries()) {
          const oscillator = audioContext.createOscillator()
          const gain = audioContext.createGain()
          const at = start + index * 0.08
          oscillator.type = 'sine'
          oscillator.frequency.value = frequency
          gain.gain.setValueAtTime(0.0001, at)
          gain.gain.exponentialRampToValueAtTime(0.06, at + 0.012)
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.13)
          oscillator.connect(gain)
          gain.connect(audioContext.destination)
          oscillator.start(at)
          oscillator.stop(at + 0.14)
        }
      } catch {
        // Audio is optional; never surface a failure.
      }
    }

    /** Read the browser-local collapse memory without assuming storage access. */
    function readViewState() {
      const fallback = { sectionCollapsed: false, groups: {} }
      if (typeof localStorage === 'undefined') return fallback
      try {
        const raw = localStorage.getItem(VIEW_STORE_KEY)
        if (typeof raw !== 'string' || raw === '') return fallback
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return fallback
        const groups = parsed.groups !== null && typeof parsed.groups === 'object' ? parsed.groups : {}
        return { sectionCollapsed: parsed.sectionCollapsed === true, groups }
      } catch {
        return fallback
      }
    }

    /** Persist the collapse memory and return the new value for a state update. */
    function writeViewState(state) {
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(VIEW_STORE_KEY, JSON.stringify(state))
        } catch {
          // Storage may be unavailable or full; collapsing still works in memory.
        }
      }
      return state
    }

    /** Read one rail's collapse memory without assuming storage access. */
    function readRailView(kind) {
      const fallback = { collapsed: false }
      const key = RAIL_VIEW_KEYS[kind]
      if (typeof localStorage === 'undefined' || typeof key !== 'string') return fallback
      try {
        const raw = localStorage.getItem(key)
        if (typeof raw !== 'string' || raw === '') return fallback
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return fallback
        return { collapsed: parsed.collapsed === true }
      } catch {
        return fallback
      }
    }

    /** Persist one rail's collapse memory and return the next state. */
    function writeRailView(kind, state) {
      const key = RAIL_VIEW_KEYS[kind]
      if (typeof localStorage !== 'undefined' && typeof key === 'string') {
        try {
          localStorage.setItem(key, JSON.stringify(state))
        } catch {
          // Storage may be unavailable or full; collapsing still works in memory.
        }
      }
      return state
    }

    /**
     * Whether an ancestor already owns the sidebar's scrolling.
     *
     * DSH 0.3 moved the whole sidebar column into one scroll area
     * (`overflow-y: auto`) and inserts the rail host inside it. Opening a
     * second capped scroller there is what swallows the wheel: the inner list
     * scrolls, `overscroll-behavior: contain` refuses to hand the rest to the
     * sidebar, and everything below the pinned section becomes unreachable.
     * When an ancestor scrolls, the rails must flow inside it instead.
     *
     * @param node - element whose ancestors to inspect.
     * @param getStyle - computed-style reader, injectable for tests.
     * @returns true when a scrolling ancestor sits before the document body.
     */
    function scrollsWithAncestor(node, getStyle) {
      if (node === null || node === undefined || typeof node !== 'object') return false
      const read = typeof getStyle === 'function'
        ? getStyle
        : (element) => window.getComputedStyle(element)
      const body = typeof document === 'undefined' ? null : document.body
      let current = node.parentElement
      while (current !== null && current !== undefined && current !== body) {
        let style
        try {
          style = read(current)
        } catch {
          return false
        }
        const overflow = String(style?.overflowY ?? '').toLowerCase()
        if (overflow === 'auto' || overflow === 'scroll') return true
        current = current.parentElement
      }
      return false
    }

    /**
     * Insert the portal container before the browser region and keep it there.
     *
     * The container is a sibling of the region inside the sidebar column, so it
     * sits between the panel rows and the Workspaces header without entering
     * the browser's own React tree. A MutationObserver restores the insertion
     * if a shell re-render removes it and mirrors the sidebar's collapsed
     * state so the rails disappear with the wide layout.
     * @param marker - the mount's own DOM node, used only to prove React mounted us.
     * @returns the container plus its disposer, or null outside a browser DOM.
     */
    function attachPinnedHost(marker) {
      if (typeof document === 'undefined' || marker === null) return null
      const region = document.querySelector(REGION_SELECTOR)
      if (region === null || region.parentElement === null) return null
      const parent = region.parentElement

      const host = document.createElement('div')
      host.className = 'dsws-pinned'
      host.setAttribute(SECTION_ATTR, '')

      let scrollParent = null
      const place = () => {
        const current = document.querySelector(REGION_SELECTOR)
        if (current === null || current.parentElement === null) return
        if (host.parentElement !== current.parentElement || host.nextElementSibling !== current) {
          current.parentElement.insertBefore(host, current)
        }
        // DSH 0.3 keeps the region and the rail host inside the sidebar's own
        // scroll area. Flowing with that scroller keeps every row reachable;
        // only a rail outside one keeps its own capped list (see the CSS).
        // Re-measure only when the host lands in a different parent: the walk
        // reads computed styles, and the observer fires on every list change.
        if (scrollParent !== host.parentElement) {
          scrollParent = host.parentElement
          const flows = scrollsWithAncestor(host) ? 'outer' : 'self'
          if (host.getAttribute('data-scroll') !== flows) host.setAttribute('data-scroll', flows)
        }
        // DSH 0.2.2 lays the sidebar scroll area out as a grid with fixed rows,
        // and the panel list (2/2) plus the workspaces region (4/2) claim their
        // cells explicitly. A bare sibling is auto-placed into the 4px gutter
        // and disappears, so claim the spacer row and let it size to content.
        const area = current.parentElement
        const laid = typeof window === 'undefined' ? undefined : window.getComputedStyle(area)
        if (laid !== undefined && laid.display === 'grid') {
          host.style.gridColumn = '2'
          host.style.gridRow = '3'
          const tracks = (laid.gridTemplateRows ?? '').split(' ').filter(Boolean)
          if (tracks.length === 4 && parseFloat(tracks[2]) < 6) {
            // Grow only the spacer row the host claims; a later shell may give
            // the region row a bounded track and that must survive.
            area.style.gridTemplateRows = `${tracks[0]} max-content max-content ${tracks[3]}`
          }
        }
        const collapsed = Array.from(current.parentElement.classList ?? [])
          .some((token) => token.endsWith('_collapsed'))
        if (host.getAttribute('data-rail') !== String(collapsed)) {
          host.setAttribute('data-rail', String(collapsed))
        }
      }

      place()
      const observer = new MutationObserver(place)
      observer.observe(parent, { childList: true, attributes: true, attributeFilter: ['class'] })
      return {
        host,
        dispose() {
          observer.disconnect()
          host.remove()
        },
      }
    }

    /**
     * One rail above the browsing region: "Active now" lists live work, and
     * "Recently done" lists finishes that have not been opened yet. Both render
     * through the same portal, share the row geometry of the shipped sidebar,
     * and remember their own collapsed state.
     *
     * The rows re-compute their relative label on a 30-second tick while the
     * rail is open, so "42min" keeps counting between feed updates; the tick
     * stops with the section and costs one timer, not a poll.
     */
    function RailSection({ kind, model, openSession }) {
      const [view, setView] = React.useState(() => readRailView(kind))
      const [clock, setClock] = React.useState(() => Date.now())
      const expanded = view.collapsed !== true
      const isPending = kind === 'pending'
      const isRecent = kind === 'recent'
      const title = message(isRecent ? 'recent.title' : isPending ? 'pending.title' : 'active.title')
      const aria = message(isRecent ? 'recent.sectionAria' : isPending ? 'pending.sectionAria' : 'active.sectionAria')

      React.useEffect(() => {
        if (!expanded || model.total === 0) return undefined
        if (typeof setInterval !== 'function') return undefined
        const timer = setInterval(() => setClock(Date.now()), 30_000)
        return () => {
          clearInterval(timer)
        }
      }, [expanded, model.total])

      const toggle = () => {
        setView((previous) => writeRailView(kind, {
          ...previous,
          collapsed: !(previous.collapsed === true),
        }))
      }

      const rows = [h(
        'div',
        { key: 'header', className: 'dsws-rail-headerrow' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsws-rail-header',
            'aria-expanded': String(expanded),
            'aria-label': aria,
            onClick: toggle,
          },
          h('span', { className: 'dsws-rail-glyph', 'data-kind': kind, 'aria-hidden': 'true' }),
          h('span', { className: 'dsws-rail-label' }, title),
          h('span', { className: 'dsws-rail-count' }, String(model.total)),
          h('span', {
            className: 'dsws-rail-chevron',
            'data-open': expanded ? 'true' : 'false',
          }, chevronIcon()),
        ),
      )]

      if (expanded) {
        for (const entry of model.entries) {
          const workspace = entry.workspace !== '' ? entry.workspace : message('activity.unnamed')
          const meta = []
          if (isPending) meta.push(message(pendingReasonKey(entry.pendingKind)))
          else if (isRecent) meta.push(message('recent.finished'))
          meta.push(workspace)
          if (!isPending && !isRecent && entry.agents.length > 0) {
            meta.push(entry.agents.length === 1
              ? message('active.agentsOne', { n: entry.agents.length })
              : message('active.agents', { n: entry.agents.length }))
          }
          const agents = !isPending && !isRecent && entry.agents.length > 0
            ? ` · ${message('active.agentNames', {
              names: entry.agents.map((agent) => agent.title).join(message('activity.listSeparator')),
            })}`
            : ''
          const time = relativeTime(entry.stamp ?? entry.updatedAt, clock)
          rows.push(h(
            'div',
            {
              key: entry.id,
              className: 'dsws-rail-row',
              role: 'button',
              tabIndex: 0,
              title: `${entry.title} · ${workspace}${agents}`,
              'data-current': entry.current ? 'true' : 'false',
              'aria-current': entry.current ? 'true' : undefined,
              onClick: () => openSession(entry.id),
              onKeyDown: (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                openSession(entry.id)
              },
            },
            h(
              'span',
              { className: 'dsws-pinned-dotslot' },
              h('span', { className: 'dsws-pinned-dot', 'data-state': entry.mark }),
            ),
            h(
              'span',
              { className: 'dsws-rail-text' },
              h('span', { className: 'dsws-rail-title' }, entry.title),
              h('span', { className: 'dsws-rail-meta' }, meta.join(' · ')),
            ),
            time === '' ? null : h('span', { className: 'dsws-pinned-time' }, time),
          ))
        }
      }

      return h('div', {
        className: 'dsws-rail-section',
        'data-kind': kind,
        role: 'region',
        'aria-label': aria,
      }, rows)
    }

    /**
     * The pinned section. Rendered through the portal; walks the pin set from
     * the Workspace feed, groups it per Workspace, and unpins through the
     * Workspace service so the official tree and this section update together.
     */
    function PinnedSection({ model, openSession, unpinSession }) {
      const [view, setView] = React.useState(readViewState)
      const [pending, setPending] = React.useState(() => ({}))
      const [notifyPrefs, setNotifyPrefs] = React.useState(readNotificationPrefs)
      const [permission, setPermission] = React.useState(
        () => NOTIFICATION_API === undefined ? 'unsupported' : NOTIFICATION_API.permission,
      )
      const notifyStateRef = React.useRef(new Map())
      const [notices, setNotices] = React.useState([])
      const noticeTimers = React.useRef(new Map())

      const dismissNotice = (id) => {
        const timer = noticeTimers.current.get(id)
        if (timer !== undefined) {
          clearTimeout(timer)
          noticeTimers.current.delete(id)
        }
        setNotices((previous) => previous.filter((notice) => notice.id !== id))
      }

      const pushNotice = (notice) => {
        const id = `${notice.sessionId ?? 'notice'}:${Date.now()}:${Math.random().toString(36).slice(2, 6)}`
        setNotices((previous) => [...previous.slice(-2), { ...notice, id }])
        const timer = setTimeout(() => {
          noticeTimers.current.delete(id)
          setNotices((previous) => previous.filter((entry) => entry.id !== id))
        }, 8000)
        noticeTimers.current.set(id, timer)
      }

      React.useEffect(() => () => {
        for (const timer of noticeTimers.current.values()) clearTimeout(timer)
        noticeTimers.current.clear()
      }, [])

      // The permission can change outside the renderer (OS settings); re-read
      // it when the section mounts so the bell state matches reality.
      React.useEffect(() => {
        if (NOTIFICATION_API === undefined) return
        setPermission(NOTIFICATION_API.permission)
      }, [])

      // Deliver transitions for pinned conversations only. The previous map
      // advances even while notifications are off, so turning them on cannot
      // replay history.
      React.useEffect(() => {
        const pinnedSessions = model.groups.flatMap((group) => group.sessions)
        const { events, next } = notificationEvents(notifyStateRef.current, pinnedSessions)
        notifyStateRef.current = next
        if (events.length === 0) return
        if (!notifyPrefs.enabled) return
        const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function'
          ? document.hasFocus()
          : true
        let delivered = false
        for (const event of events) {
          const session = event.session
          if (session.current === true && focused) continue
          const content = notificationContent(event)
          // In-app notice always (it is the fallback when the OS refuses or
          // the window is focused); the OS notification only when the window
          // is in the background and the platform granted permission.
          pushNotice({
            sessionId: session.id,
            kind: event.type,
            title: content.title,
            body: content.body,
          })
          delivered = true
          if (!focused && permission === 'granted') {
            try {
              const notification = new NOTIFICATION_API(content.title, {
                body: content.body,
                tag: content.tag,
              })
              notification.onclick = () => {
                try { window.focus() } catch {}
                openSession(session.id)
                try { notification.close() } catch {}
              }
            } catch {
              // A denied or unsupported constructor must not break the section.
            }
          }
        }
        if (delivered && notifyPrefs.sound) playChime()
      }, [model, notifyPrefs.enabled, notifyPrefs.sound, permission, openSession])

      const sendTestNotification = (osAllowed = permission === 'granted') => {
        const title = message('notify.enabled.title')
        const body = message('notify.enabled.body')
        pushNotice({ kind: 'test', title, body })
        if (NOTIFICATION_API !== undefined && osAllowed) {
          try {
            new NOTIFICATION_API(title, { body, tag: 'dsws:enabled' })
          } catch {
            // Permission may be denied between the check and the constructor.
          }
        }
      }

      const toggleNotifications = () => {
        if (NOTIFICATION_API !== undefined && permission === 'default') {
          // First use: ask for the OS permission, then keep notifications on
          // and show the one-off test notice. A denial still leaves the
          // in-app notices available.
          Promise.resolve(NOTIFICATION_API.requestPermission())
            .then((result) => {
              setPermission(result)
              setNotifyPrefs(writeNotificationPrefs({ ...notifyPrefs, enabled: true }))
              sendTestNotification(result === 'granted')
            })
            .catch(() => {
              setNotifyPrefs(writeNotificationPrefs({ ...notifyPrefs, enabled: true }))
              sendTestNotification(false)
            })
          return
        }
        const enabled = !notifyPrefs.enabled
        setNotifyPrefs(writeNotificationPrefs({ ...notifyPrefs, enabled }))
        if (enabled) sendTestNotification()
      }

      const toggleSound = () => {
        const sound = !notifyPrefs.sound
        setNotifyPrefs(writeNotificationPrefs({ ...notifyPrefs, sound }))
        if (sound) playChime()
      }

      const notificationsOn = notifyPrefs.enabled
      const bellTitle = permission === 'denied' && notificationsOn
        ? message('notify.blocked')
        : permission === 'default' && notificationsOn
          ? message('notify.permissionNeeded')
          : notificationsOn
            ? message('notify.disable')
            : message('notify.enable')

      const toggleSection = () => {
        setView((previous) => writeViewState({
          ...previous,
          sectionCollapsed: !previous.sectionCollapsed,
        }))
      }

      const toggleGroup = (key) => {
        setView((previous) => {
          const groups = { ...previous.groups }
          if (groups[key] === true) delete groups[key]
          else groups[key] = true
          return writeViewState({ ...previous, groups })
        })
      }

      const unpin = (sessionId) => {
        if (pending[sessionId] === true) return
        setPending((previous) => ({ ...previous, [sessionId]: true }))
        Promise.resolve()
          .then(() => unpinSession(sessionId))
          .catch(() => {})
          .finally(() => {
            setPending((previous) => {
              const next = { ...previous }
              delete next[sessionId]
              return next
            })
          })
      }

      const open = (sessionId) => {
        openSession(sessionId)
      }

      const sectionOpen = view.sectionCollapsed !== true
      const rows = []

      const visibleGroups = model.groups
      const waitingNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'warning').length,
        0,
      )
      const runningNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'ongoing').length,
        0,
      )
      const finishedNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'done').length,
        0,
      )

      rows.push(h(
        'div',
        { key: 'header', className: 'dsws-pinned-headerrow' },
        h(
          'button',
          {
            type: 'button',
            className: 'dsws-pinned-header',
            'aria-expanded': String(sectionOpen),
            'aria-label': message('pinned.sectionAria'),
            onClick: toggleSection,
          },
          h('span', { className: 'dsws-pinned-glyph' }, pinIcon(14)),
          h('span', { className: 'dsws-pinned-label' }, message('pinned.title')),
          h('span', { className: 'dsws-pinned-count' }, String(model.total)),
          h('span', {
            className: 'dsws-pinned-chevron',
            'data-open': sectionOpen ? 'true' : 'false',
          }, chevronIcon()),
        ),
        h(
          'span',
          { className: 'dsws-pinned-tools' },
          h('button', {
            type: 'button',
            className: 'dsws-pinned-tool',
            title: bellTitle,
            'aria-label': bellTitle,
            'aria-pressed': String(notificationsOn),
            'data-on': notificationsOn ? 'true' : 'false',
            'data-blocked': permission === 'denied' ? 'true' : 'false',
            onClick: toggleNotifications,
          }, bellIcon()),
          h('button', {
            type: 'button',
            className: 'dsws-pinned-tool',
            title: notifyPrefs.sound ? message('notify.soundOn') : message('notify.soundOff'),
            'aria-label': notifyPrefs.sound ? message('notify.soundOn') : message('notify.soundOff'),
            'aria-pressed': String(notifyPrefs.sound),
            'data-on': notifyPrefs.sound ? 'true' : 'false',
            onClick: toggleSound,
          }, volumeIcon()),
        ),
      ))

      if (notices.length > 0) {
        rows.push(h(
          'div',
          {
            key: 'notices',
            className: 'dsws-pinned-notices',
            role: 'status',
            'aria-live': 'polite',
          },
          notices.map((notice) => {
            const clickable = typeof notice.sessionId === 'string'
            return h(
              'div',
              {
                key: notice.id,
                className: 'dsws-pinned-notice',
                'data-kind': notice.kind,
                role: clickable ? 'button' : undefined,
                tabIndex: clickable ? 0 : undefined,
                onClick: clickable
                  ? () => { dismissNotice(notice.id); open(notice.sessionId) }
                  : undefined,
                onKeyDown: clickable
                  ? (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    dismissNotice(notice.id)
                    open(notice.sessionId)
                  }
                  : undefined,
              },
              h(
                'span',
                { className: 'dsws-pinned-notice-icon' },
                notice.kind === 'test'
                  ? bellIcon()
                  : h('span', {
                    className: 'dsws-pinned-dot',
                    'data-state': notice.kind === 'waiting' ? 'warning' : 'done',
                  }),
              ),
              h(
                'span',
                { className: 'dsws-pinned-notice-text' },
                h('span', { className: 'dsws-pinned-notice-title' }, notice.title),
                h('span', { className: 'dsws-pinned-notice-body' }, notice.body),
              ),
              h('button', {
                type: 'button',
                className: 'dsws-pinned-notice-close',
                'aria-label': message('notify.dismiss'),
                onClick: (event) => { event.stopPropagation(); dismissNotice(notice.id) },
              }, '\u00d7'),
            )
          }),
        ))
      }

      const statusSegments = []
      if (waitingNow > 0) statusSegments.push(['wait', message('activity.waiting', { n: waitingNow })])
      if (runningNow > 0) statusSegments.push(['run', message('activity.running', { n: runningNow })])
      if (finishedNow > 0) statusSegments.push(['done', message('activity.done', { n: finishedNow })])
      if (statusSegments.length > 0) {
        rows.push(h(
          'div',
          { key: 'statusbar', className: 'dsws-pinned-statusbar', role: 'status', 'aria-live': 'polite' },
          statusSegments.map(([tone, label]) => h(
            'span',
            { key: tone, className: 'dsws-statusbar-seg' },
            h('span', { className: 'dsws-statusbar-dot', 'data-tone': tone }),
            label,
          )),
        ))
      }

      if (sectionOpen) {
        for (const group of visibleGroups) {
          const expanded = view.groups[group.key] !== true
          const title = group.title !== '' ? group.title : message('activity.unnamed')
          const counts = groupStateCounts(group)
          const flags = []
          if (counts.waiting > 0) flags.push(['warning', counts.waiting, 'activity.waiting'])
          if (counts.running > 0) flags.push(['ongoing', counts.running, 'activity.running'])
          if (counts.done > 0) flags.push(['done', counts.done, 'activity.done'])
          const stateAria = flags.map(([, count, key]) => message(key, { n: count }))
          const groupRows = []
          groupRows.push(h(
            'button',
            {
              key: 'head',
              type: 'button',
              className: 'dsws-pinned-group-head',
              'aria-expanded': String(expanded),
              'aria-label': [
                message('pinned.groupAria', { workspace: title }),
                ...stateAria,
              ].filter((part) => part !== '').join(', '),
              onClick: () => toggleGroup(group.key),
            },
            h('span', { className: 'dsws-pinned-fileglyph', 'data-active': group.containsCurrent ? 'true' : 'false' }, folderIcon()),
            h('span', { className: 'dsws-pinned-arrow' }, chevronIcon()),
            h('span', { className: 'dsws-pinned-group-title' }, title),
            flags.length === 0
              ? null
              : h(
                'span',
                { className: 'dsws-pinned-group-flags' },
                flags.map(([tone, count, key]) => h(
                  'span',
                  {
                    key: tone,
                    className: 'dsws-pinned-group-flag',
                    'data-tone': tone,
                    title: message(key, { n: count }),
                  },
                  String(count),
                )),
              ),
            h('span', { className: 'dsws-pinned-group-count' }, String(group.count)),
          ))
          if (expanded) {
            for (const session of group.sessions) {
              const stateText = pinnedStateText(session)
              groupRows.push(h(
                'div',
                {
                  key: session.id,
                  className: 'dsws-pinned-row',
                  role: 'treeitem',
                  tabIndex: 0,
                  'data-current': session.current ? 'true' : 'false',
                  'aria-current': session.current ? 'true' : undefined,
                  title: [session.title, pinnedStateTitle(session)].filter((part) => part !== '').join(' · '),
                  onClick: () => open(session.id),
                  onKeyDown: (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    open(session.id)
                  },
                },
                h(
                  'span',
                  { className: 'dsws-pinned-dotslot' },
                  session.mark === undefined
                    ? null
                    : h('span', { className: 'dsws-pinned-dot', 'data-state': session.mark }),
                ),
                h('span', { className: 'dsws-pinned-row-title' }, session.title),
                stateText === ''
                  ? null
                  : h('span', {
                    className: 'dsws-pinned-status',
                    'data-state': session.mark,
                  }, stateText),
                session.time === '' ? null : h('span', { className: 'dsws-pinned-time' }, session.time),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsws-pinned-unpin',
                    title: message('pinned.unpin'),
                    'aria-label': message('pinned.unpinAria', { title: session.title }),
                    disabled: pending[session.id] === true,
                    onClick: (event) => {
                      event.stopPropagation()
                      unpin(session.id)
                    },
                  },
                  pinIcon(14),
                ),
              ))
            }
          }
          rows.push(h(
            'div',
            {
              key: group.key === '' ? 'ungrouped' : group.key,
              className: 'dsws-pinned-group',
              'data-expanded': expanded ? 'true' : 'false',
              role: 'group',
            },
            groupRows,
          ))
        }
      }

      return h('div', {
        className: 'dsws-pinned-inner',
        role: 'region',
        'aria-label': message('pinned.title'),
      }, rows)
    }

    /**
     * Read one standard selector hook, tolerating an assembly without it.
     * @param hook - the standard hook, possibly absent.
     * @param selector - projection over the hook's snapshot.
     * @param fallback - snapshot used when the hook is absent.
     * @returns the selected value.
     */
    function useStandard(hook, selector, fallback) {
      return typeof hook === 'function' ? hook(selector) : selector(fallback)
    }

    /** No-op for an absent navigation service. */
    function noop() {}

    /** No-op pin resolver for an assembly without the Workspace service. */
    function noopAsync() {
      return Promise.resolve()
    }

    const EMPTY_WORKSPACES = { items: [], archivedSessionIds: [], pinnedSessionIds: [] }
    const EMPTY_SESSIONS = { byId: {} }

    /**
     * The slot entry: publishes the stylesheet, the hidden activity
     * description, the portal anchor, and the pinned section portal.
     * @param props - standard selector hooks plus the injected management actions.
     * @returns the style/anchor tree and, once attached, the portal.
     */
    function WorkspaceStatus({
      useWorkspaces,
      useSessions,
      useSessionStatus,
      useSessionPendingInteraction,
      externalPinSession,
      externalUnpinSession,
      externalOpenSession,
    }) {
      const items = useStandard(useWorkspaces, (state) => state?.items, EMPTY_WORKSPACES)
      const archived = useStandard(useWorkspaces, (state) => state?.archivedSessionIds, EMPTY_WORKSPACES)
      const pinned = useStandard(useWorkspaces, (state) => state?.pinnedSessionIds, EMPTY_WORKSPACES)
      const byId = useStandard(useSessions, (state) => state?.byId, EMPTY_SESSIONS)
      const currentId = useStandard(useSessions, (state) => state?.current, undefined)
      /*
       * DSH 0.2 published one status snapshot; DSH 0.3 replaced it with the
       * Session summary bits plus a pending-interaction map. Prefer the old
       * snapshot when it exists, otherwise fold the new feeds into its shape.
       */
      const legacyStatuses = useStandard(useSessionStatus, (state) => state, undefined)
      const pendingInteractions = useStandard(useSessionPendingInteraction, (state) => state, undefined)
      const derivedStatuses = React.useMemo(
        () => deriveStatusMap(byId, pendingInteractions),
        [byId, pendingInteractions],
      )
      const statuses = legacyStatuses === null || legacyStatuses === undefined
        ? derivedStatuses
        : legacyStatuses

      const watchRef = React.useRef(undefined)
      if (watchRef.current === undefined) {
        watchRef.current = { running: new Set(), stoppedAt: new Map() }
      }

      const activity = React.useMemo(
        // The window is measured at render time, the same way the browser reads
        // its own clock: no timer, because any feed change re-renders anyway.
        // Advancing the watch is idempotent, so a repeated render costs nothing.
        () => deriveActivity(items, byId, statuses, archived, Date.now(), watchRef.current),
        [items, byId, statuses, archived, watchRef],
      )

      const branches = React.useMemo(() => branchRows(byId), [byId])

      // The park/Later feature is gone; drop its old browser-local marks so a
      // deferred note does not linger in storage with no UI to clear it.
      React.useEffect(() => {
        if (typeof localStorage === 'undefined') return
        try {
          localStorage.removeItem('dsh-workspace-status/later/v1')
        } catch {
          // Storage may be unavailable; there is nothing to clean up then.
        }
      }, [])

      // The glyph and indent are CSS; the parent's name has to be written onto
      // the shipped row, once at render and once after the list commits.
      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined
        const apply = () => {
          syncBranchTitles(document, branches)
        }
        apply()
        if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return undefined
        const raf = window.requestAnimationFrame(apply)
        return () => {
          window.cancelAnimationFrame(raf)
        }
      }, [branches])

      const pinnedModel = React.useMemo(
        () => buildPinnedView(pinned, items, byId, statuses, archived, Date.now(), currentId),
        [pinned, items, byId, statuses, archived, currentId],
      )
      const pendingModel = React.useMemo(
        () => buildPendingView(items, byId, statuses, archived),
        [items, byId, statuses, archived],
      )
      const activeModel = React.useMemo(
        () => buildActiveView(items, byId, statuses, archived, pinned),
        [items, byId, statuses, archived, pinned],
      )
      const recentModel = React.useMemo(
        () => buildRecentView(
          items, byId, statuses, archived, pinned, watchRef.current, Date.now(),
        ),
        [items, byId, statuses, archived, pinned],
      )

      const markerRef = React.useRef(null)
      const [portalHost, setPortalHost] = React.useState(undefined)
      React.useEffect(() => {
        // The shell may commit the sidebar region after this slot's subtree, so
        // keep looking for a few frames instead of giving up on the first pass.
        let attached = attachPinnedHost(markerRef.current)
        let frame = 0
        let raf = 0
        const retry = () => {
          attached = attachPinnedHost(markerRef.current)
          if (attached !== null) {
            setPortalHost(attached.host)
            return
          }
          if (++frame < 120) {
            raf = window.requestAnimationFrame(retry)
            return
          }
          // Give the fallback a voice: without a host the section still renders
          // inline, and this line is what a bug report can be searched for.
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('dsh-workspace-status: sidebar region not found; the sidebar rail falls back to the footer slot')
          }
        }
        if (attached !== null) setPortalHost(attached.host)
        else if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') raf = window.requestAnimationFrame(retry)
        return () => {
          if (raf !== 0) window.cancelAnimationFrame(raf)
          if (attached !== null) attached.dispose()
        }
      }, [])





      const cssText = BASE_CSS + RAIL_CSS + PINNED_CSS + rowCss(activity) + branchCss(branches)
        + (portalHost === undefined ? '' : hideCss(pinnedModel.ids))
      const children = [h('style', { key: 'style', 'data-plugin-css': STYLE_ID }, cssText)]

      if (activity.marked > 0) {
        children.push(h('span', { key: 'activity', className: SR_CLASS }, describe(activity)))
      }
      children.push(h('span', {
        key: 'anchor', ref: markerRef, className: 'dsws-anchor', 'aria-hidden': 'true',
      }))

      const rail = []
      const openSession = typeof externalOpenSession === 'function' ? externalOpenSession : noop
      if (pendingModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'pending',
          kind: 'pending',
          model: pendingModel,
          openSession,
        }))
      }
      if (activeModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'active',
          kind: 'active',
          model: activeModel,
          openSession,
        }))
      }
      if (recentModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'recent',
          kind: 'recent',
          model: recentModel,
          openSession,
        }))
      }
      if (pinnedModel.total > 0) {
        rail.push(h(PinnedSection, {
          key: 'pinned',
          model: pinnedModel,
          openSession,
          unpinSession: typeof externalUnpinSession === 'function' ? externalUnpinSession : noopAsync,
        }))
      }
      if (rail.length > 0) {
        // One portal carries all rails in order: pending attention, active
        // work, recent finishes, then the pinned set. They never fight over the
        // same host container.
        const section = h(React.Fragment, null, rail)
        if (portalHost !== undefined) {
          children.push(ReactDOM.createPortal(section, portalHost, ENTRY_ID))
        } else {
          // The sidebar region is absent or never appeared. Keep the rail
          // reachable in the footer slot instead of dropping it silently: a
          // future shell layout change must look odd, not disappear.
          children.push(h('div', {
            key: 'rail-fallback',
            className: 'dsws-pinned dsws-pinned-fallback',
            'data-fallback': 'true',
          }, section))
        }
      }

      return h(React.Fragment, null, children)
    }


    return {
      name: 'workspace-status',
      inject: ['slots'],
      apply(ctx) {
        // Services are read lazily: the Workspace and ui-workspace client
        // halves may activate after this entry registers, and pin/open must
        // still resolve once they exist.
        const service = (name) => {
          try {
            return ctx.get(name)
          } catch {
            return undefined
          }
        }
        ctx.slots.inject(SLOT, () => ctx.slots.register(
          {
            name: SLOT,
            id: ENTRY_ID,
            order: ENTRY_ORDER,
            inject: () => ({
              externalPinSession: (sessionId) => {
                const workspaces = service('workspaces')
                return workspaces === undefined ? noopAsync() : workspaces.pinSession(sessionId)
              },
              externalUnpinSession: (sessionId) => {
                const workspaces = service('workspaces')
                return workspaces === undefined ? noopAsync() : workspaces.unpinSession(sessionId)
              },
              externalOpenSession: (sessionId) => {
                const uiWorkspace = service('uiWorkspace')
                if (uiWorkspace !== undefined) uiWorkspace.openSession(sessionId)
              },
            }),
          },
          WorkspaceStatus,
        ))
    /** Quiet, user-initiated suite star link: Settings → General only. */
    function StarSuiteSetting() {
      return h(
        'div',
        { style: { padding: '16px 0', borderBottom: '0.5px solid var(--dsw-alias-border-l2)' } },
        h(
          'a',
          {
            href: STAR_SUITE_URL,
            target: '_blank',
            rel: 'noopener noreferrer',
            style: { fontSize: '14px', lineHeight: '20px', color: 'var(--dsw-alias-link)', textDecoration: 'none' },
          },
          '\u2605 ' + message('star.suite'),
        ),
      )
    }

        ctx.slots.inject('settings.general.item', () => ctx.slots.register(
          { name: 'settings.general.item', id: 'workspace-status-star', order: 60, label: () => message('star.suite') },
          StarSuiteSetting,
        ))
      },
      /** Exposed for the package's own tests; the Loader ignores it. */
      __test: {
        deriveActivity,
        rowCss,
        describe,
        quote,
        relativeTime,
        buildPinnedView,
        buildPendingView,
        buildActiveView,
        buildRecentView,
        hideCss,
        branchRows,
        branchCss,
        syncBranchTitles,
        sessionMark,
        sessionFacts,
        deriveStatusMap,
        runningAgents,
        pinnedStateText,
        pinnedStateTitle,
        groupStateCounts,
        scrollsWithAncestor,
        notificationEvents,
        notificationContent,
        WorkspaceStatus,
        RailSection,
        PinnedSection,
        FINISHED_WINDOW_MS,
      },
    }
  },
})
