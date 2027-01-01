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

    /** npm package name, version route and repository for the My Plugins card. */
    const PACKAGE_NAME = 'dsh-workspace-status'
    const VERSION_ENDPOINT = '/workspace-status/version'
    const VERSION_RAIL_SELECTOR = `[data-plugin-detail="${PACKAGE_NAME}"] [data-package-info]`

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

    /** Browser-local preference store for pinned-conversation notifications (legacy key, kept in sync). */
    const NOTIFY_STORE_KEY = 'dsh-workspace-status/notifications/v1'

    /** Browser-local unified preference store (notifications, rails, status bar, recent window). */
    const PREFS_STORE_KEY = 'dsh-workspace-status/prefs/v1'

    /** Selectable Recently-done notice windows (milliseconds). */
    const RECENT_WINDOW_OPTIONS = [
      { ms: 15 * 60 * 1000, key: 'settings.window.15m' },
      { ms: 60 * 60 * 1000, key: 'settings.window.1h' },
      { ms: 4 * 60 * 60 * 1000, key: 'settings.window.4h' },
      { ms: 24 * 60 * 60 * 1000, key: 'settings.window.24h' },
    ]

    /** Default user preferences. */
    const DEFAULT_PREFS = Object.freeze({
      notifyScope: 'all',
      notifyWaiting: true,
      notifyFailed: true,
      notifyFinished: true,
      notifySound: false,
      showStatusBar: true,
      showPendingRail: true,
      showActiveRail: true,
      showRecentRail: true,
      showPinnedSection: true,
      showFolderBadges: true,
      recentWindowMs: FINISHED_WINDOW_MS,
    })

    /** Allowed notification scopes. */
    const VALID_NOTIFY_SCOPES = new Set(['all', 'pinned', 'off'])

    /** Allowed recent-window durations (ms). */
    const VALID_RECENT_WINDOWS = new Set(RECENT_WINDOW_OPTIONS.map((option) => option.ms))

    /** Normalize an untrusted preferences object against DEFAULT_PREFS. */
    function normalizePrefs(raw) {
      if (raw === null || typeof raw !== 'object') return { ...DEFAULT_PREFS }
      const notifyScope = VALID_NOTIFY_SCOPES.has(raw.notifyScope) ? raw.notifyScope : DEFAULT_PREFS.notifyScope
      const recentWindowMs = VALID_RECENT_WINDOWS.has(raw.recentWindowMs)
        ? raw.recentWindowMs
        : DEFAULT_PREFS.recentWindowMs
      return {
        notifyScope,
        notifyWaiting: raw.notifyWaiting !== false,
        notifyFailed: raw.notifyFailed !== false,
        notifyFinished: raw.notifyFinished !== false,
        notifySound: raw.notifySound === true,
        showStatusBar: raw.showStatusBar !== false,
        showPendingRail: raw.showPendingRail !== false,
        showActiveRail: raw.showActiveRail !== false,
        showRecentRail: raw.showRecentRail !== false,
        showPinnedSection: raw.showPinnedSection !== false,
        showFolderBadges: raw.showFolderBadges !== false,
        recentWindowMs,
      }
    }

    /** Read unified preferences, migrating the legacy notification store on first run. */
    function readPrefs() {
      if (typeof localStorage === 'undefined') return { ...DEFAULT_PREFS }
      try {
        const raw = localStorage.getItem(PREFS_STORE_KEY)
        if (typeof raw === 'string' && raw !== '') {
          return normalizePrefs(JSON.parse(raw))
        }
      } catch {
        // Fall through to legacy migration / defaults.
      }
      try {
        const legacyRaw = localStorage.getItem(NOTIFY_STORE_KEY)
        if (typeof legacyRaw === 'string' && legacyRaw !== '') {
          const legacy = JSON.parse(legacyRaw)
          if (legacy !== null && typeof legacy === 'object') {
            return normalizePrefs({
              notifyScope: legacy.enabled === false ? 'off' : 'all',
              notifySound: legacy.sound === true,
            })
          }
        }
      } catch {
        // Ignore malformed legacy storage.
      }
      return { ...DEFAULT_PREFS }
    }

    /** In-memory subscribers so sidebar and Settings stay live-synced. */
    const prefListeners = new Set()
    let cachedPrefs

    function getPrefs() {
      if (cachedPrefs === undefined) cachedPrefs = readPrefs()
      return cachedPrefs
    }

    /** Persist preferences, mirror legacy notification keys, and notify listeners. */
    function writePrefs(nextOrUpdater) {
      const current = getPrefs()
      const next = normalizePrefs(
        typeof nextOrUpdater === 'function' ? nextOrUpdater(current) : { ...current, ...nextOrUpdater },
      )
      cachedPrefs = next
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(PREFS_STORE_KEY, JSON.stringify(next))
          localStorage.setItem(NOTIFY_STORE_KEY, JSON.stringify({
            enabled: next.notifyScope !== 'off',
            sound: next.notifySound,
          }))
        } catch {
          // Storage may be unavailable; in-memory preferences still apply.
        }
      }
      for (const listener of prefListeners) {
        try { listener(next) } catch {}
      }
      return next
    }

    /** Subscribe to live preference updates from any component (sidebar or Settings). */
    function usePrefs() {
      const [prefs, setPrefs] = React.useState(getPrefs)
      React.useEffect(() => {
        const onUpdate = (next) => setPrefs(next)
        prefListeners.add(onUpdate)
        const onStorage = (event) => {
          if (event?.key !== PREFS_STORE_KEY && event?.key !== NOTIFY_STORE_KEY) return
          cachedPrefs = readPrefs()
          setPrefs(cachedPrefs)
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
          window.addEventListener('storage', onStorage)
        }
        return () => {
          prefListeners.delete(onUpdate)
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
            window.removeEventListener('storage', onStorage)
          }
        }
      }, [])
      return [prefs, writePrefs]
    }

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
        'activity.failed': '{n} failed',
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
        'recent.failed': 'Failed',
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
        'notify.failed.title': '{title} failed',
        'notify.failed.body': 'Ended with an error · {workspace}',
        'notify.dismiss': 'Dismiss',
        'notify.scope.all': 'All',
        'notify.scope.pinned': 'Pinned',
        'notify.scope.off': 'Off',
        'notify.scopeTooltip.all': 'Notifications: all conversations (click to switch to pinned only)',
        'notify.scopeTooltip.pinned': 'Notifications: pinned conversations only (click to switch to all)',
        'notify.enableAll': 'Enable notifications for all conversations',
        'notify.enabled.allTitle': 'Notifications on',
        'notify.enabled.allBody': 'Conversations will notify you when they need you, fail or finish.',
        'statusbar.allClear': 'All clear',
        'statusbar.aria': 'Workspace status overview',
        'rail.pin': 'Pin conversation',
        'rail.pinAria': 'Pin {title}',
        'rail.markRead': 'Dismiss',
        'rail.markReadAria': 'Mark {title} as read',
        'settings.groupTitle': 'Workspace Status',
        'settings.notifyScope.title': 'Notifications',
        'settings.notifyScope.desc': 'Choose which conversations can raise in-app notices and desktop banners.',
        'settings.notifyEvents.title': 'Notify when a conversation',
        'settings.notifyEvents.desc': 'Pick which status transitions trigger alerts.',
        'settings.notifyEvents.waiting': 'Needs attention',
        'settings.notifyEvents.failed': 'Fails',
        'settings.notifyEvents.finished': 'Finishes',
        'settings.notifySound.title': 'Notification sound',
        'settings.notifySound.desc': 'Play a short two-note chime when a notification fires.',
        'settings.statusBar.title': 'Sidebar status bar',
        'settings.statusBar.desc': 'Keep a compact status summary and notification controls above Workspaces.',
        'settings.rails.title': 'Sidebar rails',
        'settings.rails.desc': 'Choose which quick-access sections appear above the workspace tree.',
        'settings.recentWindow.title': 'Recently done window',
        'settings.recentWindow.desc': 'How long unread finished or failed conversations stay highlighted.',
        'settings.window.15m': '15m',
        'settings.window.1h': '1h',
        'settings.window.4h': '4h',
        'settings.window.24h': '24h',
        'settings.folderBadges.title': 'Workspace folder badges',
        'settings.folderBadges.desc': 'Show multi-session counts and status tooltips on workspace folder rows.',
        'star.suite': 'Star the suite',
        'summary': 'Sidebar status marks, rails, notifications, and version status.',
        'versionTitle': 'Version information',
        'versionRailTitle': 'Latest release',
        'versionCheck': 'Check again',
        'versionChecking': 'Checking…',
        'versionUpToDate': 'Up to date',
        'versionAvailable': 'Update available: {version}',
        'versionAhead': 'Ahead of npm',
        'versionAheadDetail': 'This local copy ({current}) is newer than the latest release ({latest}).',
        'versionUnpublished': 'Not published on npm',
        'versionUnpublishedDetail': 'There is no release to compare with this build.',
        'versionUnreachable': 'Couldn’t check for updates',
        'versionUnreachableDetail': 'The npm registry could not be reached. Try again later.',
        'versionUnknown': 'Couldn’t compare versions',
        'versionUnknownDetail': 'Installed {current}, latest {latest}.',
        'versionLastChecked': 'Last checked at {time}',
        'versionCurrent': 'Current version',
        'versionLatest': 'Latest version',
        'versionRelease': 'View release',
        'versionLinkedNote': 'This copy is linked from a local folder. Update its git checkout to pick up a new release.',
      },
      zh: {
        'activity.summary': '工作区状态：{clauses} — {names}',
        'activity.waiting': '{n} 个等待你处理',
        'activity.running': '{n} 个运行中',
        'activity.failed': '{n} 个失败',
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
        'recent.failed': '已失败',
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
        'notify.failed.title': '{title} 失败',
        'notify.failed.body': '执行出错且尚未打开 · {workspace}',
        'notify.dismiss': '关闭',
        'notify.scope.all': '全部',
        'notify.scope.pinned': '已置顶',
        'notify.scope.off': '关闭',
        'notify.scopeTooltip.all': '通知范围：全部会话（点击切换为仅已置顶）',
        'notify.scopeTooltip.pinned': '通知范围：仅已置顶会话（点击切换为全部）',
        'notify.enableAll': '开启全部会话通知',
        'notify.enabled.allTitle': '已开启通知',
        'notify.enabled.allBody': '会话在需要你处理、失败或完成时会通知你。',
        'statusbar.allClear': '暂无活动',
        'statusbar.aria': '工作区状态概览',
        'rail.pin': '置顶会话',
        'rail.pinAria': '置顶 {title}',
        'rail.markRead': '标为已读',
        'rail.markReadAria': '将 {title} 标为已读',
        'settings.groupTitle': '工作区状态',
        'settings.notifyScope.title': '通知范围',
        'settings.notifyScope.desc': '选择哪些会话可以触发应用内提示和系统通知。',
        'settings.notifyEvents.title': '通知触发条件',
        'settings.notifyEvents.desc': '选择哪些状态变化会发送提醒。',
        'settings.notifyEvents.waiting': '等待处理',
        'settings.notifyEvents.failed': '执行失败',
        'settings.notifyEvents.finished': '完成回复',
        'settings.notifySound.title': '通知提示音',
        'settings.notifySound.desc': '触发通知时播放简短的双音提示。',
        'settings.statusBar.title': '侧边栏状态栏',
        'settings.statusBar.desc': '在工作区上方始终显示紧凑的状态概览和通知开关。',
        'settings.rails.title': '侧边栏快捷区',
        'settings.rails.desc': '选择在工作区树上方显示哪些快捷分区。',
        'settings.recentWindow.title': '「最近完成」时长',
        'settings.recentWindow.desc': '未读的已完成或失败会话保持高亮的时间窗口。',
        'settings.window.15m': '15 分钟',
        'settings.window.1h': '1 小时',
        'settings.window.4h': '4 小时',
        'settings.window.24h': '24 小时',
        'settings.folderBadges.title': '工作区文件夹计数徽标',
        'settings.folderBadges.desc': '当工作区有多个活跃会话时，在文件夹行显示计数与悬停摘要。',
        'star.suite': '为插件套件点星',
        'summary': '侧边栏状态标记、快捷区、通知与版本状态。',
        'versionTitle': '版本信息',
        'versionRailTitle': '最新发布',
        'versionCheck': '重新检查',
        'versionChecking': '正在检查…',
        'versionUpToDate': '已是最新版本',
        'versionAvailable': '有新版本：{version}',
        'versionAhead': '领先于 npm 版本',
        'versionAheadDetail': '本地副本（{current}）比最新发布版本（{latest}）更新。',
        'versionUnpublished': '尚未发布到 npm',
        'versionUnpublishedDetail': '没有可与此构建比较的发布版本。',
        'versionUnreachable': '无法检查更新',
        'versionUnreachableDetail': '无法连接 npm registry，请稍后重试。',
        'versionUnknown': '无法比较版本',
        'versionUnknownDetail': '已安装 {current}，最新 {latest}。',
        'versionLastChecked': '上次检查于 {time}',
        'versionCurrent': '当前版本',
        'versionLatest': '最新版本',
        'versionRelease': '查看发布',
        'versionLinkedNote': '此副本从本地文件夹链接。请更新其 git 检出以获取新版本。',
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

    /**
     * Re-render when the host toggles `document.documentElement.lang` in Settings.
     * @returns the resolved language token (`'en'` or `'zh'`).
     */
    function useDocumentLanguage() {
      const [language, setLanguage] = React.useState(currentLanguage)
      React.useEffect(() => {
        if (typeof document === 'undefined' || document.documentElement === null) return undefined
        const sync = () => {
          const next = currentLanguage()
          setLanguage((previous) => (previous === next ? previous : next))
        }
        sync()
        if (typeof MutationObserver !== 'function') return undefined
        const observer = new MutationObserver(sync)
        observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
        return () => {
          observer.disconnect()
        }
      }, [])
      return language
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

    /** Checkmark glyph for marking a Recently-done row read / dismissing it. */
    const CHECK_PATH = 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'

    /** Render the checkmark glyph. */
    function checkIcon(size = 13) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false',
      }, h('path', { d: CHECK_PATH, fill: 'currentColor' }))
    }

    /**
     * One Workspace's tally before the states are split.
     * @typedef {{ key: string, title: string, waiting: number, running: number, error: number, done: number }} GroupTally
     */

    /**
     * Whether a Session's own timestamp is recent enough to still deserve a
     * finished mark. A missing or zero timestamp cannot be corroborated, so it
     * never earns one (subagent rows carry a zero timestamp).
     * @param updatedAt - the Session summary's epoch-millisecond timestamp.
     * @param now - render-time clock.
     * @param windowMs - configurable notice window (defaults to FINISHED_WINDOW_MS).
     * @returns true while the timestamp reads within the notice window.
     */
    function isFresh(updatedAt, now, windowMs = FINISHED_WINDOW_MS) {
      if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return false
      return now - updatedAt <= windowMs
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

    /** Whether a Session origin is hidden from the sidebar tree (subagent or side conversation). */
    function isHiddenOrigin(row) {
      return row?.origin === 'subagent' || row?.origin === 'side'
    }

    /**
     * Resolve the top-level sidebar conversation representing the main view's
     * active Session, matching DSH's `currentRowSessionId`. When a subagent or
     * side conversation is open in the main view, walk up `parentId` to its
     * visible ancestor row.
     * @param byId - Session summaries keyed by id.
     * @param explicitCurrentId - explicit current Session id, when provided.
     * @returns the visible conversation id, or undefined.
     */
    function currentRowSessionId(byId, explicitCurrentId) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      let session = typeof explicitCurrentId === 'string' && explicitCurrentId !== ''
        ? sessions[explicitCurrentId]
        : undefined
      if (session === undefined) {
        for (const id of Object.keys(sessions)) {
          const candidate = sessions[id]
          if ((candidate?.retainedBy?.mainView ?? 0) > 0) {
            session = candidate
            break
          }
        }
      }
      if (session === undefined) {
        return typeof explicitCurrentId === 'string' && explicitCurrentId !== '' ? explicitCurrentId : undefined
      }
      const seen = new Set()
      let current = session
      let currentKey = typeof current.id === 'string' && current.id !== '' ? current.id : explicitCurrentId
      while (isHiddenOrigin(current) && typeof current.parentId === 'string' && current.parentId !== '' && !seen.has(currentKey)) {
        seen.add(currentKey)
        const parent = sessions[current.parentId]
        if (parent === null || parent === undefined) break
        current = parent
        currentKey = typeof current.id === 'string' && current.id !== '' ? current.id : current.parentId
      }
      return currentKey
    }

    /** Direct subagent children per parent Session id, merging `byId` and DSH 0.3 `subagentCatalog` projections. */
    function childMap(sessions, projectionsBySession) {
      const children = new Map()
      const seen = new Map()
      const add = (parentId, childId) => {
        let bucket = seen.get(parentId)
        if (bucket === undefined) {
          bucket = new Set()
          seen.set(parentId, bucket)
        }
        if (bucket.has(childId)) return
        bucket.add(childId)
        const list = children.get(parentId)
        if (list === undefined) children.set(parentId, [childId])
        else list.push(childId)
      }
      for (const sessionId of Object.keys(sessions)) {
        const row = sessions[sessionId]
        if (row?.origin !== 'subagent' || typeof row.parentId !== 'string') continue
        add(row.parentId, sessionId)
      }
      if (projectionsBySession !== null && typeof projectionsBySession === 'object') {
        for (const [parentId, projection] of Object.entries(projectionsBySession)) {
          const catalog = projection?.values?.subagentCatalog
          if (!Array.isArray(catalog)) continue
          for (const child of catalog) {
            if (child === null || typeof child !== 'object' || typeof child.id !== 'string' || child.id === '') continue
            add(parentId, child.id)
          }
        }
      }
      return children
    }

    /** Look up one subagent's catalog label/name when it is absent from `byId` (e.g. external subagents). */
    function catalogTitle(parentId, childId, projectionsBySession) {
      const catalog = projectionsBySession?.[parentId]?.values?.subagentCatalog
      if (!Array.isArray(catalog)) return ''
      for (const entry of catalog) {
        if (entry?.id !== childId) continue
        if (typeof entry.label === 'string' && entry.label !== '') return entry.label
        if (typeof entry.name === 'string' && entry.name !== '') return entry.name
      }
      return ''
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

    /**
     * The subagents of one Session that are running right now.
     *
     * The shipped row treats a running child as the parent's live activity, so
     * every surface that shows the parent lists the children that keep it busy.
     * A child the status feed does not know falls back to its own summary bit;
     * external subagents absent from `byId` still resolve through `statuses`
     * and the parent's `subagentCatalog` projection.
     *
     * @param sessionId - parent Session to inspect.
     * @param children - direct subagent children per parent id.
     * @param sessions - all Session summaries.
     * @param statuses - Session UI status map, when available.
     * @param projectionsBySession - optional DSH 0.3 session projections map.
     * @returns the running children as `{id, title}` in feed order.
     */
    function runningAgents(sessionId, children, sessions, statuses, projectionsBySession) {
      const agents = []
      for (const childId of children.get(sessionId) ?? []) {
        const child = sessions[childId]
        const status = statuses?.get?.(childId)
        if ((child === null || child === undefined) && status === undefined) continue
        const running = status?.running === undefined
          ? child?.running === true
          : status.running === true
        if (!running) continue
        let title
        if (child !== null && child !== undefined) {
          title = sessionTitle(child, 'active.agent')
        } else {
          const fromCatalog = catalogTitle(sessionId, childId, projectionsBySession)
          title = fromCatalog !== '' ? fromCatalog : message('active.agent')
        }
        agents.push({ id: childId, title })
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
      const completionFailed = completionUnread && status?.completionFailed === true
      const mark = pendingKind !== null
        ? 'warning'
        : running
          ? 'ongoing'
          : completionFailed
            ? 'error'
            : completionUnread
              ? 'done'
              : undefined
      return { pendingKind, running, completionUnread, completionFailed, mark }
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
          completionFailed: row.completed === true && row.failed === true,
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
    function deriveActivity(items, byId, statuses, archivedSessionIds, now, watch, projectionsBySession, windowMs = FINISHED_WINDOW_MS) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined
      const recentWindow = typeof windowMs === 'number' && Number.isFinite(windowMs) && windowMs > 0
        ? windowMs
        : FINISHED_WINDOW_MS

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

      const children = childMap(sessions, projectionsBySession)

      /** @type {Map<string, GroupTally>} */
      const groups = new Map()
      const tally = (key) => {
        let group = groups.get(key)
        if (group === undefined) {
          group = { key, title: titles.get(key) ?? '', waiting: 0, running: 0, error: 0, done: 0 }
          groups.set(key, group)
        }
        return group
      }

      let nextExpiryAt

      for (const sessionId of Object.keys(sessions).sort()) {
        const row = sessions[sessionId]
        if (row === null || row === undefined) continue
        if (isHiddenOrigin(row)) continue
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
        } else if (watch.running.delete(sessionId)) {
          // Record the observed stop time on any running → idle transition, even
          // when `completionUnread` arrives in a separate remote event a tick later.
          watch.stoppedAt.set(sessionId, now)
        }

        const observedStop = watch.stoppedAt.get(sessionId)
        const stopFresh = observedStop !== undefined && now - observedStop <= recentWindow
        const updateFresh = isFresh(row.updatedAt, now, recentWindow)
        const recent = updateFresh || stopFresh
        const key = workspaceOf.has(sessionId) ? workspaceOf.get(sessionId) : ''

        if (waiting) {
          tally(key).waiting += 1
        } else if (running) {
          tally(key).running += 1
        } else if (status?.completionUnread === true && recent) {
          if (status?.completionFailed === true) tally(key).error += 1
          else tally(key).done += 1
          const latestStamp = Math.max(
            updateFresh ? row.updatedAt : 0,
            stopFresh ? observedStop : 0,
          )
          if (latestStamp > 0) {
            const expiresAt = latestStamp + recentWindow
            if (nextExpiryAt === undefined || expiresAt < nextExpiryAt) nextExpiryAt = expiresAt
          }
        }
      }

      // Prune observations that can no longer produce a mark.
      for (const sessionId of watch.running) {
        if (sessions[sessionId] === undefined) watch.running.delete(sessionId)
      }
      for (const [sessionId, stoppedAt] of watch.stoppedAt) {
        if (sessions[sessionId] === undefined || now - stoppedAt > recentWindow) {
          watch.stoppedAt.delete(sessionId)
        }
      }

      const waitingKeys = []
      const runningKeys = []
      const errorKeys = []
      const doneKeys = []
      const names = new Map()
      const groupSummaries = new Map()
      const totals = { waiting: 0, running: 0, error: 0, done: 0 }
      let marked = 0
      for (const group of groups.values()) {
        const total = group.waiting + group.running + group.error + group.done
        if (total === 0) continue
        let tone
        if (group.waiting > 0) {
          waitingKeys.push(group.key)
          tone = 'warning'
        } else if (group.running > 0) {
          runningKeys.push(group.key)
          tone = 'ongoing'
        } else if (group.error > 0) {
          errorKeys.push(group.key)
          tone = 'error'
        } else {
          doneKeys.push(group.key)
          tone = 'done'
        }
        totals.waiting += group.waiting
        totals.running += group.running
        totals.error += group.error
        totals.done += group.done
        marked += total
        names.set(group.key, group.title)
        groupSummaries.set(group.key, {
          total,
          tone,
          waiting: group.waiting,
          running: group.running,
          error: group.error,
          done: group.done,
          badge: total > 1 ? String(total) : '',
          tip: workspaceBreakdownTip(group),
        })
      }
      waitingKeys.sort()
      runningKeys.sort()
      errorKeys.sort()
      doneKeys.sort()

      return {
        waiting: waitingKeys,
        running: runningKeys,
        error: errorKeys,
        done: doneKeys,
        totals,
        marked,
        names,
        groupSummaries,
        nextExpiryAt,
      }
    }

    /** Localized hover breakdown for one Workspace folder row (e.g. "1 waiting for you, 2 running"). */
    function workspaceBreakdownTip(group) {
      const separator = message('activity.listSeparator')
      const clauses = []
      if (group.waiting > 0) clauses.push(message('activity.waiting', { n: group.waiting }))
      if (group.running > 0) clauses.push(message('activity.running', { n: group.running }))
      if (group.error > 0) clauses.push(message('activity.failed', { n: group.error }))
      if (group.done > 0) clauses.push(message('activity.done', { n: group.done }))
      return clauses.join(separator)
    }

    /**
     * Sync multi-session count badges and status breakdown tooltips onto
     * shipped Workspace folder rows (`[data-row-key^="workspace:"]`).
     * Passing `enabled === false` or an empty map cleans up our attributes.
     */
    function syncWorkspaceBadges(doc, groupSummaries, enabled) {
      if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return
      let rows
      try {
        rows = doc.querySelectorAll('[data-row-key^="workspace:"]')
      } catch {
        return
      }
      const active = enabled !== false && groupSummaries !== null && typeof groupSummaries?.get === 'function'
      for (const row of rows) {
        const key = row.getAttribute('data-row-key') ?? ''
        if (!key.startsWith('workspace:')) continue
        const wsKey = key.slice('workspace:'.length)
        const info = active ? groupSummaries.get(wsKey) : undefined
        if (info === undefined) {
          if (row.getAttribute('data-dsws-badge') !== null) row.removeAttribute('data-dsws-badge')
          if (row.getAttribute('data-dsws-ws-tip') !== null) {
            row.removeAttribute('data-dsws-ws-tip')
            row.removeAttribute('title')
          }
          continue
        }
        if (info.badge !== '') {
          if (row.getAttribute('data-dsws-badge') !== info.badge) row.setAttribute('data-dsws-badge', info.badge)
        } else if (row.getAttribute('data-dsws-badge') !== null) {
          row.removeAttribute('data-dsws-badge')
        }
        if (info.tip !== '' && row.getAttribute('data-dsws-ws-tip') !== info.tip) {
          row.setAttribute('data-dsws-ws-tip', info.tip)
          row.setAttribute('title', info.tip)
        }
      }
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
    function rowCss(activity, showFolderBadges = true) {
      const parts = []

      if (activity.waiting.length > 0) {
        const waiting = selectors(activity.waiting, '::after')
        parts.push(
          `${waiting}{content:"";flex:none;box-sizing:border-box;width:6px;height:6px;`,
          'margin-inline-start:2px;border-radius:50%;',
          'background:var(--dsw-alias-state-warn-primary);',
          'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent)}',
        )
        if (showFolderBadges) {
          const badged = selectors(activity.waiting, '[data-dsws-badge]::after')
          parts.push(
            `${badged}{content:attr(data-dsws-badge);width:auto;min-width:16px;height:16px;padding:0 5px;`,
            'display:inline-flex;align-items:center;justify-content:center;border-radius:999px;',
            'font-size:10px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums;',
            'color:var(--dsw-alias-state-warn-primary);',
            'background:color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent);box-shadow:none}',
          )
        }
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
        if (showFolderBadges) {
          const badged = selectors(activity.running, '[data-dsws-badge]::after')
          parts.push(
            `${badged}{content:attr(data-dsws-badge);width:auto;min-width:16px;height:16px;padding:0 5px;`,
            'display:inline-flex;align-items:center;justify-content:center;border-radius:999px;',
            'font-size:10px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums;',
            'color:var(--dsw-static-deepseek-450);',
            'background:color-mix(in srgb, var(--dsw-static-deepseek-450) 16%, transparent);',
            '-webkit-mask-image:none;mask-image:none;animation:none;opacity:1}',
          )
        }
      }

      if (Array.isArray(activity.error) && activity.error.length > 0) {
        const failed = selectors(activity.error, '::after')
        parts.push(
          `${failed}{content:"";flex:none;box-sizing:border-box;width:6px;height:6px;`,
          'margin-inline-start:2px;border-radius:50%;',
          'background:var(--dsw-alias-state-error-primary);',
          'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)}',
        )
        if (showFolderBadges) {
          const badged = selectors(activity.error, '[data-dsws-badge]::after')
          parts.push(
            `${badged}{content:attr(data-dsws-badge);width:auto;min-width:16px;height:16px;padding:0 5px;`,
            'display:inline-flex;align-items:center;justify-content:center;border-radius:999px;',
            'font-size:10px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums;',
            'color:var(--dsw-alias-state-error-primary);',
            'background:color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent);box-shadow:none}',
          )
        }
      }

      if (activity.done.length > 0) {
        const done = selectors(activity.done, '::after')
        parts.push(
          `${done}{content:"";flex:none;box-sizing:border-box;width:6px;height:6px;`,
          'margin-inline-start:2px;border-radius:50%;',
          'background:var(--dsw-alias-state-success-primary);',
          'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent)}',
        )
        if (showFolderBadges) {
          const badged = selectors(activity.done, '[data-dsws-badge]::after')
          parts.push(
            `${badged}{content:attr(data-dsws-badge);width:auto;min-width:16px;height:16px;padding:0 5px;`,
            'display:inline-flex;align-items:center;justify-content:center;border-radius:999px;',
            'font-size:10px;line-height:16px;font-weight:600;font-variant-numeric:tabular-nums;',
            'color:var(--dsw-alias-state-success-primary);',
            'background:color-mix(in srgb, var(--dsw-alias-state-success-primary) 15%, transparent);box-shadow:none}',
          )
        }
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
      if ((activity.totals.error ?? 0) > 0) {
        clauses.push(message('activity.failed', { n: activity.totals.error }))
      }
      if (activity.totals.done > 0) {
        clauses.push(message('activity.done', { n: activity.totals.done }))
      }
      const orderedKeys = [
        ...activity.waiting,
        ...activity.running,
        ...(Array.isArray(activity.error) ? activity.error : []),
        ...activity.done,
      ]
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
      if (entry.mark === 'error') return message('recent.failed')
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
     * running, failed or finished, so a collapsed group can still report live work.
     * @param group - one pinned workspace group.
     * @returns the four counts.
     */
    function groupStateCounts(group) {
      let waiting = 0
      let running = 0
      let error = 0
      let done = 0
      for (const session of Array.isArray(group?.sessions) ? group.sessions : []) {
        if (session.mark === 'warning') waiting += 1
        else if (session.mark === 'ongoing') running += 1
        else if (session.mark === 'error') error += 1
        else if (session.mark === 'done') done += 1
      }
      return { waiting, running, error, done }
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
    function buildPinnedView(pinnedSessionIds, items, byId, statuses, archivedSessionIds, now, currentId, projectionsBySession) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined
      const children = childMap(sessions, projectionsBySession)
      const resolvedCurrent = currentRowSessionId(sessions, currentId)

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
        if (isHiddenOrigin(row) || row.blank === true) continue
        if (archived.has(id)) continue
        const key = ownerOf.has(id) ? ownerOf.get(id) : ''
        const title = typeof row.displayTitle === 'string' && row.displayTitle !== ''
          ? row.displayTitle
          : typeof row.title === 'string' && row.title !== ''
            ? row.title
            : message('pinned.untitled')
        const facts = sessionFacts(id, row, statusMap, children, sessions)
        const updatedAt = typeof row.updatedAt === 'number' && Number.isFinite(row.updatedAt) ? row.updatedAt : 0
        const entry = {
          id,
          title,
          workspace: titles.get(key) ?? '',
          updatedAt,
          time: relativeTime(updatedAt, now),
          mark: facts.mark,
          pendingKind: facts.pendingKind,
          running: facts.running,
          completionUnread: facts.completionUnread,
          completionFailed: facts.completionFailed,
          agents: runningAgents(id, children, sessions, statusMap, projectionsBySession),
          current: id === resolvedCurrent || (row.retainedBy?.mainView ?? 0) > 0,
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
    function railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds, projectionsBySession) {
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
        children: childMap(sessions, projectionsBySession),
        projectionsBySession,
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
      if (isHiddenOrigin(row)) return false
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
    function buildActiveView(items, byId, statuses, archivedSessionIds, pinnedSessionIds, currentId, projectionsBySession) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds, projectionsBySession)
      const resolvedCurrent = currentRowSessionId(scope.sessions, currentId)
      const entries = []
      for (const sessionId of Object.keys(scope.sessions)) {
        if (!railEligible(scope, sessionId)) continue
        const row = scope.sessions[sessionId]
        const status = scope.statusMap?.get?.(sessionId)
        if (pendingKindOf(status) !== null) continue
        const running = status?.running === true
          || (status?.running === undefined && row.running === true)

        const agents = runningAgents(
          sessionId,
          scope.children,
          scope.sessions,
          scope.statusMap,
          scope.projectionsBySession,
        )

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
          current: sessionId === resolvedCurrent || (row.retainedBy?.mainView ?? 0) > 0,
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
     * @param currentId - optional selected Session id.
     * @returns pending entries, oldest first, and their ids.
     */
    function buildPendingView(items, byId, statuses, archivedSessionIds, currentId) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, [])
      const resolvedCurrent = currentRowSessionId(scope.sessions, currentId)
      const entries = []
      for (const sessionId of Object.keys(scope.sessions)) {
        const row = scope.sessions[sessionId]
        if (row === null || row === undefined) continue
        if (isHiddenOrigin(row)) continue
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
          current: sessionId === resolvedCurrent || (row.retainedBy?.mainView ?? 0) > 0,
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
     * @param currentId - optional selected Session id.
     * @param projectionsBySession - optional DSH 0.3 session projections map.
     * @returns finished entries, newest finish first, their ids, and earliest expiry.
     */
    function buildRecentView(items, byId, statuses, archivedSessionIds, pinnedSessionIds, watch, now, currentId, projectionsBySession, windowMs = FINISHED_WINDOW_MS, dismissedIds) {
      const scope = railScope(items, byId, statuses, archivedSessionIds, pinnedSessionIds, projectionsBySession)
      const resolvedCurrent = currentRowSessionId(scope.sessions, currentId)
      const stoppedAt = watch !== null && typeof watch === 'object' ? watch.stoppedAt : undefined
      const recentWindow = typeof windowMs === 'number' && Number.isFinite(windowMs) && windowMs > 0
        ? windowMs
        : FINISHED_WINDOW_MS
      const dismissed = dismissedIds !== null && typeof dismissedIds?.has === 'function' ? dismissedIds : undefined
      const entries = []
      let nextExpiryAt
      for (const sessionId of Object.keys(scope.sessions)) {
        if (!railEligible(scope, sessionId)) continue
        if (dismissed?.has(sessionId)) continue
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
        const updateFresh = isFresh(updatedAt, now, recentWindow)
        const stopFresh = stopped > 0 && now - stopped <= recentWindow
        if (!updateFresh && !stopFresh) continue
        const finishedAt = stopFresh ? stopped : updatedAt
        if (finishedAt <= 0) continue

        const latestStamp = Math.max(updateFresh ? updatedAt : 0, stopFresh ? stopped : 0)
        if (latestStamp > 0) {
          const expiresAt = latestStamp + recentWindow
          if (nextExpiryAt === undefined || expiresAt < nextExpiryAt) nextExpiryAt = expiresAt
        }

        const failed = status?.completionFailed === true
        const workspaceKey = scope.ownerOf.has(sessionId) ? scope.ownerOf.get(sessionId) : ''
        entries.push({
          id: sessionId,
          title: sessionTitle(row, 'active.untitled'),
          workspace: scope.titles.get(workspaceKey) ?? '',
          key: workspaceKey,
          mark: failed ? 'error' : 'done',
          failed,
          stamp: finishedAt,
          finishedAt,
          updatedAt,
          current: sessionId === resolvedCurrent || (row.retainedBy?.mainView ?? 0) > 0,
        })
      }

      // The most recent finish leads; a stop watched by this mount outranks the
      // last-update fallback because it is the better finish time.
      entries.sort((left, right) => {
        if (right.finishedAt !== left.finishedAt) return right.finishedAt - left.finishedAt
        if (right.updatedAt !== left.updatedAt) return right.updatedAt - left.updatedAt
        return left.id < right.id ? -1 : left.id > right.id ? 1 : 0
      })
      return { entries, ids: entries.map((entry) => entry.id), total: entries.length, nextExpiryAt }
    }

    /**
     * Build the flat list of all non-archived, non-hidden conversations for
     * notification diffing. Advancing the diff over every conversation ensures
     * switching notification scope (`off` → `pinned` → `all`) never replays
     * stale events that happened before the change.
     */
    function buildNotificationSessions(items, byId, statuses, archivedSessionIds, pinnedSessionIds, currentId, projectionsBySession) {
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const pinned = new Set(Array.isArray(pinnedSessionIds) ? pinnedSessionIds : [])
      const statusMap = statuses !== null && typeof statuses?.get === 'function' ? statuses : undefined
      const children = childMap(sessions, projectionsBySession)
      const resolvedCurrent = currentRowSessionId(sessions, currentId)

      const ownerOf = new Map()
      const titles = new Map()
      for (const workspace of Array.isArray(items) ? items : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const key = typeof workspace.workspaceId === 'string' ? workspace.workspaceId : ''
        titles.set(key, typeof workspace.title === 'string' ? workspace.title : '')
        for (const sessionId of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          ownerOf.set(sessionId, key)
        }
      }

      const list = []
      for (const id of Object.keys(sessions)) {
        const row = sessions[id]
        if (row === null || row === undefined) continue
        if (isHiddenOrigin(row) || row.blank === true) continue
        if (archived.has(id)) continue
        const key = ownerOf.has(id) ? ownerOf.get(id) : ''
        const facts = sessionFacts(id, row, statusMap, children, sessions)
        list.push({
          id,
          title: sessionTitle(row, 'pinned.untitled'),
          workspace: titles.get(key) ?? '',
          pinned: pinned.has(id),
          pendingKind: facts.pendingKind,
          running: facts.running,
          completionUnread: facts.completionUnread,
          completionFailed: facts.completionFailed,
          current: id === resolvedCurrent || (row.retainedBy?.mainView ?? 0) > 0,
        })
      }
      return list
    }

    /**
     * Filter notification events by scope (`all` | `pinned` | `off`) and
     * per-event preferences (`notifyWaiting`, `notifyFailed`, `notifyFinished`).
     */
    function filterNotificationEvents(events, prefs) {
      if (!Array.isArray(events) || events.length === 0) return []
      const scope = prefs?.notifyScope ?? 'all'
      if (scope === 'off') return []
      return events.filter((event) => {
        if (scope === 'pinned' && event.session?.pinned !== true) return false
        if (event.type === 'waiting') return prefs?.notifyWaiting !== false
        if (event.type === 'finished') {
          return event.session?.completionFailed === true
            ? prefs?.notifyFailed !== false
            : prefs?.notifyFinished !== false
        }
        return false
      })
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
     * The pinned rows the Pinned section currently renders: none while the
     * section is collapsed, and none inside a collapsed workspace group.
     *
     * The tree hides only rows this list carries: a collapsed Pinned section
     * must not hide conversations it is not showing anywhere.
     * @param model - pinned view model from {@link buildPinnedView}.
     * @param view - remembered pinned view state ({ sectionCollapsed, groups }).
     * @returns ids of the rows the section shows right now.
     */
    function pinnedShownIds(model, view) {
      if (model === null || typeof model !== 'object') return []
      if (view !== null && typeof view === 'object' && view.sectionCollapsed === true) return []
      const groups = Array.isArray(model.groups) ? model.groups : []
      const collapsed = view !== null && typeof view === 'object' && view.groups !== null && typeof view.groups === 'object'
        ? view.groups
        : {}
      const ids = []
      for (const group of groups) {
        if (group === null || typeof group !== 'object') continue
        if (collapsed[group.key] === true) continue
        for (const session of Array.isArray(group.sessions) ? group.sessions : []) {
          if (typeof session?.id === 'string' && session.id !== '') ids.push(session.id)
        }
      }
      return ids
    }

    /**
     * Which shown pinned rows may leave the Workspaces tree.
     *
     * A row is lifted out of the tree only while its group keeps at least one
     * other visible row. Opening a workspace whose conversations are all pinned
     * must still list them instead of showing an empty group; the ungrouped
     * bucket follows the same rule. Archived, blank, subagent and side
     * sessions are not rows there, so they never keep a group non-empty.
     * @param pinnedIds - ids the Pinned section is showing right now.
     * @param items - Workspace rows with their sessionIds.
     * @param byId - Session summaries.
     * @param archivedSessionIds - registry archive set (the default tree hides them).
     * @param currentId - explicit current session id from the feed, when any.
     * @returns the ids the tree may hide.
     */
    function liftablePinnedIds(pinnedIds, items, byId, archivedSessionIds, currentId) {
      if (!Array.isArray(pinnedIds) || pinnedIds.length === 0) return []
      const sessions = byId !== null && typeof byId === 'object' ? byId : {}
      const archived = new Set(Array.isArray(archivedSessionIds) ? archivedSessionIds : [])
      const current = currentRowSessionId(sessions, currentId)
      const visible = (id) => {
        const row = sessions[id]
        if (row === null || row === undefined || typeof row !== 'object') return false
        if (isHiddenOrigin(row)) return false
        if (row.blank === true && id !== current) return false
        if (archived.has(id)) return false
        return true
      }
      const shown = new Set()
      for (const id of pinnedIds) if (typeof id === 'string' && id !== '') shown.add(id)
      const groups = []
      const accounted = new Set()
      for (const workspace of Array.isArray(items) ? items : []) {
        if (workspace === null || typeof workspace !== 'object') continue
        const ids = (Array.isArray(workspace.sessionIds) ? workspace.sessionIds : [])
          .map((id) => String(id))
          .filter((id) => visible(id))
        for (const id of ids) accounted.add(id)
        groups.push(ids)
      }
      groups.push(Object.keys(sessions).filter((id) => !accounted.has(id) && visible(id)))
      const keep = new Set()
      for (const group of groups) {
        if (group.length === 0) continue
        if (group.every((id) => shown.has(id))) for (const id of group) keep.add(id)
      }
      return pinnedIds.filter((id) => typeof id === 'string' && shown.has(id) && !keep.has(id))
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
        if (isHiddenOrigin(row)) continue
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
          `${row}:not([class*="dropBefore"])::before{content:"";flex:none;width:12px;height:12px;margin-right:1px;`,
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
      '.dsws-rail-actions{display:none;align-items:center;gap:1px;flex:none;margin-left:4px}',
      '.dsws-rail-row:hover .dsws-rail-actions,.dsws-rail-row:focus-within .dsws-rail-actions{display:inline-flex}',
      '.dsws-rail-row:hover .dsws-rail-time,.dsws-rail-row:focus-within .dsws-rail-time{display:none}',
      '.dsws-rail-action{width:22px;height:22px;display:inline-flex;align-items:center;justify-content:center;',
      'padding:0;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-tertiary);',
      'cursor:pointer;flex:none}',
      '.dsws-rail-action:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dsws-rail-action[data-pinned="true"]{color:var(--dsw-alias-state-business-primary)}',
      '.dsws-rail-action:disabled{opacity:.45;cursor:default}',
      '.dsws-topbar{display:flex;align-items:center;gap:6px;box-sizing:border-box;min-height:28px;',
      'margin:0 2px 2px;padding:0 6px 0 8px;border-radius:var(--dsw-radius-md);',
      'color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:17px;user-select:none}',
      '.dsws-topbar-summary{flex:1;min-width:0;display:flex;align-items:center;gap:7px;overflow:hidden}',
      '.dsws-topbar-idle{display:inline-flex;align-items:center;gap:5px;color:var(--dsw-alias-label-tertiary);',
      'font-size:11px;line-height:16px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dsws-topbar-idledot{flex:none;width:5px;height:5px;border-radius:50%;background:var(--dsw-alias-label-tertiary);opacity:.55}',
      '.dsws-topbar-pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:16px;',
      'font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap;color:var(--dsw-alias-label-secondary)}',
      '.dsws-topbar-pilldot{flex:none;width:6px;height:6px;border-radius:50%}',
      '.dsws-topbar-pilldot[data-tone="wait"]{background:var(--dsw-alias-state-warn-primary)}',
      '.dsws-topbar-pilldot[data-tone="run"]{width:9px;height:9px;background-color:var(--dsw-static-deepseek-450);',
      `-webkit-mask-image:${RING};mask-image:${RING};-webkit-mask-size:100% 100%;mask-size:100% 100%;`,
      '-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;animation:dsws-spin 1.5s linear infinite}',
      '.dsws-topbar-pilldot[data-tone="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.dsws-topbar-pilldot[data-tone="done"]{background:var(--dsw-alias-state-success-primary)}',
      '.dsws-topbar-tools{display:inline-flex;align-items:center;gap:1px;flex:none}',
      '.dsws-topbar-scope{height:20px;padding:0 6px;border:0;border-radius:999px;',
      'background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary);',
      'font:inherit;font-size:10px;line-height:20px;font-weight:500;cursor:pointer;flex:none}',
      '.dsws-topbar-scope:hover{color:var(--dsw-alias-label-primary)}',
      '.dsws-topbar-scope[data-scope="all"]{color:var(--dsw-alias-state-business-primary)}',
      '.dsws-topbar-scope:focus-visible,.dsws-rail-action:focus-visible{',
      'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));',
      'outline-offset:-2px}',
      '@media (prefers-reduced-motion:reduce){.dsws-rail-glyph[data-kind="active"]::before,.dsws-topbar-pilldot[data-tone="run"]{animation:none;opacity:.7}}',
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
      /* Collapsed to the icon rail the host is hidden outright. Expanded with
         nothing to show it still owns the native 2px spacer row: row 3 is
         max-content, so an empty box contributes only this min-height and
         drops its 6px bottom margin. */
      '.dsws-pinned[data-rail="true"]{display:none}',
      '.dsws-pinned:empty{min-height:2px;margin-bottom:0}',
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
      '.dsws-pinned-notice[data-kind="failed"] .dsws-pinned-notice-icon{color:var(--dsw-alias-state-error-primary)}',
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
      '.dsws-pinned-group-flag[data-tone="error"]::before{background:var(--dsw-alias-state-error-primary)}',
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
      '.dsws-pinned-dot[data-state="error"]{width:6px;height:6px;background:var(--dsw-alias-state-error-primary);',
      'box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-state-error-primary) 16%, transparent)}',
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
      '.dsws-pinned-status[data-state="error"]{color:var(--dsw-alias-state-error-primary)}',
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
      '.dsws-statusbar-dot[data-tone="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.dsws-statusbar-dot[data-tone="done"]{background:var(--dsw-alias-state-success-primary)}',
      '@media (prefers-reduced-motion:reduce){',
      '.dsws-pinned-dot[data-state="ongoing"]{animation:none;opacity:.7}',
      '.dsws-pinned-chevron,.dsws-pinned-arrow{transition:none}}',
    ].join('')

    /**
     * Native-styled Settings card CSS for `WorkspaceStatusSettings` inside
     * Settings → General (`settings.general.group`).
     */
    const SETTINGS_CSS = [
      '.dsws-settings-list{display:flex;flex-direction:column}',
      '.dsws-settings-row{display:flex;align-items:center;justify-content:space-between;gap:20px;',
      'padding:14px 0;border-bottom:0.5px solid var(--dsw-alias-border-l2)}',
      '.dsws-settings-row:last-child{border-bottom:none}',
      '.dsws-settings-text{flex:1;min-width:0}',
      '.dsws-settings-title{font-size:14px;line-height:20px;font-weight:400;color:var(--dsw-alias-label-primary)}',
      '.dsws-settings-desc{margin-top:3px;font-size:12px;line-height:17px;color:var(--dsw-alias-label-secondary)}',
      '.dsws-settings-seg{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:var(--dsw-radius-md);',
      'background:var(--dsw-alias-interactive-bg-hover);flex:none}',
      '.dsws-settings-segbtn{height:26px;padding:0 10px;border:0;border-radius:var(--dsw-radius-sm);background:transparent;',
      'color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:26px;cursor:pointer;white-space:nowrap}',
      '.dsws-settings-segbtn:hover{color:var(--dsw-alias-label-primary)}',
      '.dsws-settings-segbtn[data-active="true"]{background:var(--dsw-specific-sidebar-fill,var(--dsw-alias-settings-card-fill,#fff));',
      'color:var(--dsw-alias-label-primary);font-weight:500;box-shadow:0 1px 2px rgba(0,0,0,.08)}',
      '.dsws-settings-chips{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:6px;flex:none;max-width:58%}',
      '.dsws-settings-chip{height:26px;padding:0 10px;border:0.5px solid var(--dsw-alias-border-l2);border-radius:999px;',
      'background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:24px;cursor:pointer}',
      '.dsws-settings-chip:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}',
      '.dsws-settings-chip[data-on="true"]{border-color:var(--dsw-alias-state-business-primary);',
      'background:color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);',
      'color:var(--dsw-alias-state-business-primary);font-weight:500}',
      '.dsws-settings-chip:disabled{opacity:.45;cursor:default}',
      '.dsws-settings-switch{position:relative;flex:none;width:36px;height:20px;padding:0;border:0;border-radius:999px;',
      'background:var(--dsw-alias-border-l2);cursor:pointer;transition:background-color .15s ease}',
      '.dsws-settings-switch[aria-checked="true"]{background:var(--dsw-alias-state-business-primary)}',
      '.dsws-settings-switchthumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;',
      'background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.18);transition:transform .15s ease}',
      '.dsws-settings-switch[aria-checked="true"] .dsws-settings-switchthumb{transform:translateX(16px)}',
      '.dsws-settings-segbtn:focus-visible,.dsws-settings-chip:focus-visible,.dsws-settings-switch:focus-visible{',
      'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));',
      'outline-offset:1px}',
    ].join('')

    /** CSS for the version card on the plugin page's right-hand rail. */
    const VERSION_CSS = [
      '.dsws-version{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:720px;margin-top:24px;padding-top:20px;border-top:.5px solid var(--dsw-alias-border-l2)}',
      '.dsws-version__head{display:flex;align-items:center;justify-content:space-between;gap:12px}',
      '.dsws-version__title{margin:0;font-size:13px;font-weight:600;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dsws-version__check{display:inline-flex;align-items:center;gap:6px;flex:0 0 auto;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;line-height:18px;cursor:pointer}',
      '.dsws-version__check:disabled{opacity:.5;cursor:default}',
      '.dsws-version__check:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dsws-version__panel{display:flex;align-items:center;gap:12px;padding:12px 14px;border:.5px solid var(--dsw-alias-border-l2);border-radius:12px;background:var(--dsw-alias-bg-layer-2)}',
      '.dsws-version__glyph{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:28px;height:28px;border-radius:50%;background:color-mix(in srgb,var(--dsw-alias-state-success-primary) 14%,transparent);color:var(--dsw-alias-state-success-primary)}',
      '.dsws-version__glyph[data-tone="info"]{background:color-mix(in srgb,var(--dsw-alias-brand-primary) 14%,transparent);color:var(--dsw-alias-brand-primary)}',
      '.dsws-version__glyph[data-tone="warn"]{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-primary)}',
      '.dsws-version__glyph[data-tone="error"]{background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 14%,transparent);color:var(--dsw-alias-state-error-primary)}',
      '.dsws-version__text{display:grid;gap:2px;min-width:0}',
      '.dsws-version__status{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
      '.dsws-version__sub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsws-version__facts{display:flex;flex-wrap:wrap;gap:12px 40px;margin:0}',
      '.dsws-version__fact{display:grid;gap:2px}',
      '.dsws-version__fact dt{font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary)}',
      '.dsws-version__fact dd{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.dsws-version__footer{display:grid;gap:6px}',
      '.dsws-version__link{justify-self:start;font-size:12px;line-height:18px;color:var(--dsw-alias-brand-primary);text-decoration:none}',
      '.dsws-version__note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
      '.dsws-version__spinner{box-sizing:border-box;width:14px;height:14px;border:2px solid var(--dsw-alias-state-idle-primary,var(--dsw-alias-border-l2));border-top-color:var(--dsw-alias-label-primary);border-radius:50%;animation:dsws-version-spin .8s linear infinite}',
      '@keyframes dsws-version-spin{to{transform:rotate(360deg)}}',
      '@media (hover:hover){.dsws-version__check:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2)}.dsws-version__link:hover{text-decoration:underline}}',
      '@media (prefers-reduced-motion:reduce){.dsws-version__spinner{animation:none}}',
      '.dsws-version--rail{max-width:none;margin-top:0;padding-top:0;border-top:0;gap:10px}',
    ].join('')

    function pad2(value) {
      return String(value).padStart(2, '0')
    }

    /** Local wall-clock time of a check, as 24-hour HH:MM. */
    function formatCheckedAt(milliseconds) {
      const date = new Date(milliseconds)
      return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
    }

    /** Inline refresh glyph; built when rendered so the module factory never calls h at load time. */
    function RefreshGlyph() {
      return h('svg', { viewBox: '0 0 16 16', width: 13, height: 13, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M13 8a5 5 0 1 1-1.5-3.6' }),
        h('path', { d: 'M13.4 2.8v3h-3' }),
      )
    }

    const VERSION_GLYPH_PATHS = {
      ok: [['path', { key: 'check', d: 'M3.2 8.4l3 3 6.6-6.8' }]],
      info: [
        ['path', { key: 'shaft', d: 'M8 2.6v8.2' }],
        ['path', { key: 'head', d: 'M4.8 7.6L8 10.8l3.2-3.2' }],
        ['path', { key: 'base', d: 'M3 13.4h10' }],
      ],
      warn: [
        ['path', { key: 'triangle', d: 'M8 2.4l6 10.4H2z' }],
        ['path', { key: 'mark', d: 'M8 6.2v3.4' }],
        ['circle', { key: 'dot', cx: 8, cy: 11.6, r: 0.6, fill: 'currentColor', stroke: 'none' }],
      ],
      error: [
        ['circle', { key: 'circle', cx: 8, cy: 8, r: 5.6 }],
        ['path', { key: 'x1', d: 'M5.8 5.8l4.4 4.4' }],
        ['path', { key: 'x2', d: 'M10.2 5.8l-4.4 4.4' }],
      ],
    }

    function VersionGlyph({ tone }) {
      const paths = VERSION_GLYPH_PATHS[tone] ?? VERSION_GLYPH_PATHS.warn
      return h('span', { className: 'dsws-version__glyph', 'data-tone': tone, 'aria-hidden': 'true' },
        h('svg', { viewBox: '0 0 16 16', width: 14, height: 14, fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' },
          ...paths.map(([type, props]) => h(type, props))),
      )
    }

    /**
     * Version information on the bundle's Plugins page. The Host asks npm for
     * the latest release; this card compares it with the running package and
     * lets the user ask again. A linked local copy is never replaced here.
     */
    function VersionInformation({ variant }) {
      useDocumentLanguage()
      const rail = variant === 'rail'
      const [result, setResult] = React.useState(null)
      const [failed, setFailed] = React.useState(false)
      const [busy, setBusy] = React.useState(true)
      const sequence = React.useRef(0)

      async function load(refresh) {
        const current = ++sequence.current
        setBusy(true)
        setFailed(false)
        try {
          const response = await fetch(VERSION_ENDPOINT + (refresh ? '?refresh=1' : ''), { headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error(`HTTP ${response.status}`)
          const value = await response.json()
          if (current !== sequence.current) return
          setResult(value)
        } catch {
          if (current !== sequence.current) return
          setFailed(true)
        } finally {
          if (current === sequence.current) setBusy(false)
        }
      }

      React.useEffect(() => {
        void load(false)
        return () => { sequence.current += 1 }
      }, [])

      let tone = 'ok'
      let title = message('versionChecking')
      let sub = null
      const checkedAt = result !== null && typeof result === 'object' && Number.isFinite(result.checkedAt)
        ? formatCheckedAt(result.checkedAt)
        : null
      if (failed) {
        tone = 'error'
        title = message('versionUnreachable')
        sub = message('versionUnreachableDetail')
      } else if (result !== null && typeof result === 'object') {
        if (result.status === 'update-available') {
          tone = 'info'
          title = message('versionAvailable', { version: result.latest })
          sub = checkedAt === null ? null : message('versionLastChecked', { time: checkedAt })
        } else if (result.status === 'ahead') {
          tone = 'info'
          title = message('versionAhead')
          sub = message('versionAheadDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unpublished') {
          tone = 'warn'
          title = message('versionUnpublished')
          sub = message('versionUnpublishedDetail')
        } else if (result.status === 'unknown') {
          tone = 'warn'
          title = message('versionUnknown')
          sub = message('versionUnknownDetail', { current: result.current, latest: result.latest })
        } else if (result.status === 'unreachable') {
          tone = 'error'
          title = message('versionUnreachable')
          sub = message('versionUnreachableDetail')
        } else {
          title = message('versionUpToDate')
          sub = checkedAt === null ? null : message('versionLastChecked', { time: checkedAt })
        }
      }

      const facts = result !== null && typeof result === 'object'
        && (rail ? typeof result.latest === 'string' : typeof result.current === 'string')
        ? h('dl', { className: 'dsws-version__facts' },
          rail ? null : h('div', { className: 'dsws-version__fact' }, h('dt', null, message('versionCurrent')), h('dd', null, result.current)),
          typeof result.latest === 'string'
            ? h('div', { className: 'dsws-version__fact' }, h('dt', null, message('versionLatest')), h('dd', null, result.latest))
            : null,
          )
        : null
      const footer = result !== null && typeof result === 'object' && result.status === 'update-available'
        ? h('div', { className: 'dsws-version__footer' },
          typeof result.releaseUrl === 'string'
            ? h('a', { className: 'dsws-version__link', href: result.releaseUrl, target: '_blank', rel: 'noopener noreferrer' }, message('versionRelease'))
            : null,
          h('p', { className: 'dsws-version__note' }, message('versionLinkedNote')),
          )
        : null

      return h('div', {
        className: rail ? 'dsws-version dsws-version--rail' : 'dsws-version',
        'data-plugin-version-check': busy && result === null ? 'checking' : failed ? 'error' : (result?.status ?? 'unknown'),
      },
        h('style', null, VERSION_CSS),
        h('div', { className: 'dsws-version__head' },
          h('h4', { className: 'dsws-version__title' }, message(rail ? 'versionRailTitle' : 'versionTitle')),
          h('button', { type: 'button', className: 'dsws-version__check', disabled: busy, onClick: () => { void load(true) } },
            h(RefreshGlyph),
            h('span', null, busy ? message('versionChecking') : message('versionCheck')),
          ),
        ),
        h('div', { className: 'dsws-version__panel', role: 'status', 'aria-live': 'polite' },
          busy && result === null
            ? h('span', { className: 'dsws-version__spinner', 'aria-hidden': 'true' })
            : h(VersionGlyph, { tone }),
          h('div', { className: 'dsws-version__text' },
            h('span', { className: 'dsws-version__status' }, title),
            sub === null ? null : h('span', { className: 'dsws-version__sub' }, sub),
          ),
        ),
        facts,
        footer,
      )
    }

    /**
     * The plugin page owns the right-hand version rail but declares no slot inside
     * it. Mount the status card as the rail's last child, after the native version
     * facts, so it stays beside the settings instead of scrolling below the form.
     */
    function VersionRail() {
      const [mount, setMount] = React.useState(null)
      React.useEffect(() => {
        if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return undefined
        const aside = document.querySelector(VERSION_RAIL_SELECTOR)
        if (aside === null || typeof aside.append !== 'function') return undefined
        const container = document.createElement('div')
        container.className = 'dsws-version-rail'
        container.setAttribute('data-plugin-version-rail', '')
        aside.append(container)
        setMount(container)
        return () => { container.remove() }
      }, [])
      if (mount === null) return null
      return ReactDOM.createPortal(h(VersionInformation, { variant: 'rail' }), mount)
    }

    /**
     * Diff the status of conversations against the previous render.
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
        const prior = previous !== null && typeof previous?.get === 'function'
          ? previous.get(session.id)
          : undefined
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
      if (event.session.completionFailed === true) {
        return {
          title: message('notify.failed.title', { title: event.session.title }),
          body: message('notify.failed.body', { workspace }),
          tag: `dsws:${event.session.id}:failed`,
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
        const schedule = () => {
          try {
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
        if (audioContext.state === 'suspended') {
          Promise.resolve(audioContext.resume()).then(schedule).catch(() => {})
        } else {
          schedule()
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
     * Whether the sidebar is collapsed into its narrow icon rail.
     *
     * Prefers the `wide` owner prop that `SidebarRoot` hands to
     * `sidebar.footer.action`. Falls back to walking ancestors from `region`
     * up to `document.body`, because in DSH 0.3 the `_collapsed` class lives
     * on `SidebarRoot`'s `.root` element — two levels above `.scrollArea`.
     *
     * @param region - the `.regionArea` element inside the sidebar.
     * @param wide - optional `wide` owner prop from `SidebarRoot`.
     * @returns true when the sidebar is collapsed to its icon rail.
     */
    function isSidebarCollapsed(region, wide) {
      if (typeof wide === 'boolean') return !wide
      const body = typeof document === 'undefined' ? null : document.body
      let current = region?.parentElement ?? null
      while (current !== null && current !== undefined && current !== body) {
        if (typeof current.getAttribute === 'function'
          && current.getAttribute('data-sidebar-collapsed') === 'true') {
          return true
        }
        const tokens = current.classList
        if (tokens !== null && tokens !== undefined) {
          for (const token of Array.from(tokens)) {
            if (typeof token === 'string' && token.endsWith('_collapsed')) return true
          }
        }
        current = current.parentElement
      }
      return false
    }

    /**
     * Find the nearest sidebar root ancestor (`*_root`) so class mutations on
     * collapse/expand can be observed alongside `.scrollArea` child mutations.
     */
    function findSidebarRoot(region) {
      const body = typeof document === 'undefined' ? null : document.body
      let current = region?.parentElement ?? null
      while (current !== null && current !== undefined && current !== body) {
        const tokens = current.classList
        if (tokens !== null && tokens !== undefined) {
          for (const token of Array.from(tokens)) {
            if (typeof token === 'string' && token.endsWith('_root')) return current
          }
        }
        current = current.parentElement
      }
      return region?.parentElement?.parentElement ?? null
    }

    /**
     * Compute the 4-track `grid-template-rows` override that gives the portal
     * host its own full-height row 3 above `.regionArea` (row 4), without
     * freezing row 4 to a stale pixel height from `getComputedStyle`.
     *
     * Row 3 is `max-content`, never `minmax(<spacer>, max-content)`: a
     * growable track only reaches its content height when the grid has
     * positive free space to distribute, and in a populated sidebar the panel
     * rows plus the Workspaces region already fill the `.scrollArea` scroller.
     * With no free space the row stayed at its 2px base, the host measured 0px
     * (its 6px bottom margin did not fit a 2px track) and the rail content
     * painted over the Workspaces header and rows. `max-content` always takes
     * the host's full height and lets the scroller scroll, which is the shipped
     * layout's own overflow. The empty host keeps the native 2px gutter through
     * its own `min-height` (`.dsws-pinned:empty`), so row 3 still reads as a
     * spacer when no status bar, rail or pinned section is rendered.
     *
     * On DSH 0.3/0.4, `.scrollArea` scrolls (`flows === 'outer'`) and row 4 is
     * `max-content` (with `WorkspaceBrowser` capping itself to `100cqh`). On
     * DSH 0.2.2, `.scrollArea` is a fixed non-scrolling grid whose row 4 is
     * `minmax(0, 1fr)`.
     *
     * @param computedRows - resolved `getComputedStyle(area).gridTemplateRows`.
     * @param flowsOuter - whether an ancestor already owns sidebar scrolling.
     * @returns the CSS `grid-template-rows` value, or null when no patch applies.
     */
    function computeGridTemplateRows(computedRows, flowsOuter) {
      const tracks = String(computedRows ?? '').split(' ').filter(Boolean)
      if (tracks.length !== 4 || !(parseFloat(tracks[2]) < 6)) return null
      const row4 = flowsOuter ? 'max-content' : 'minmax(0, 1fr)'
      return `${tracks[0]} max-content max-content ${row4}`
    }

    /** Warn once when the sidebar grid no longer matches the supported layout. */
    let gridTemplateWarned = false
    function warnGridTemplate(rows) {
      if (gridTemplateWarned) return
      gridTemplateWarned = true
      if (typeof console === 'undefined' || typeof console.warn !== 'function') return
      console.warn('dsh-workspace-status: sidebar grid rows are not the supported layout (' + String(rows) + '); the sidebar rail falls back to the footer slot')
    }

    /**
     * Insert the portal container before the browser region and keep it there.
     *
     * The container is a sibling of the region inside the sidebar column, so it
     * sits between the panel rows and the Workspaces header without entering
     * the browser's own React tree. A MutationObserver restores the insertion
     * if a shell re-render removes it and mirrors the sidebar's collapsed
     * state so the rails disappear with the wide layout.
     *
     * The host may claim grid row 3 only when the shipped four-track template is
     * the one measured: the row patch and the cell placement are applied
     * together or not at all. A refused template leaves the host out of the DOM
     * and reports `placed === false`, so the caller renders the rails in the
     * footer fallback instead of a host that would overflow onto the list.
     * @param marker - the mount's own DOM node, used only to prove React mounted us.
     * @param initialWide - optional `wide` owner prop from `SidebarRoot`.
     * @param onPlacement - called with whether the host currently owns the rail row, and the host.
     * @returns the container, current placement, `sync(wide)` updater, and disposer, or null outside a browser DOM.
     */
    function attachPinnedHost(marker, initialWide, onPlacement) {
      if (typeof document === 'undefined' || marker === null) return null
      const region = document.querySelector(REGION_SELECTOR)
      if (region === null || region.parentElement === null) return null

      const host = document.createElement('div')
      host.className = 'dsws-pinned'
      host.setAttribute(SECTION_ATTR, '')

      let wideHint = initialWide
      let measuredParent = null
      let lastCollapsed = null
      let patchedArea = null
      let observedParent = null
      let observedRoot = null
      let placed = false

      const reportPlaced = (next) => {
        if (next === placed) return
        placed = next
        if (typeof onPlacement !== 'function') return
        try {
          onPlacement(next, host)
        } catch {
          // A caller's listener must never break placement.
        }
      }

      const restoreArea = () => {
        if (patchedArea === null) return
        try {
          patchedArea.element.style.gridTemplateRows = patchedArea.previous
        } catch {
          // Element may no longer be mutable; ignore during teardown.
        }
        patchedArea = null
      }

      const observer = typeof MutationObserver === 'function'
        ? new MutationObserver(() => { place() })
        : null

      const rebindObservers = (parent, root) => {
        if (observer === null) return
        if (observedParent === parent && observedRoot === root) return
        observer.disconnect()
        observedParent = parent
        observedRoot = root
        observer.observe(parent, { childList: true, attributes: true, attributeFilter: ['class'] })
        if (root !== null && root !== parent) {
          observer.observe(root, { attributes: true, attributeFilter: ['class', 'data-sidebar-collapsed'] })
        }
      }

      const place = () => {
        const current = document.querySelector(REGION_SELECTOR)
        if (current === null || current.parentElement === null) {
          reportPlaced(false)
          return
        }
        const area = current.parentElement
        const root = findSidebarRoot(current)
        rebindObservers(area, root)

        const collapsed = isSidebarCollapsed(current, wideHint)
        if (host.getAttribute('data-rail') !== String(collapsed)) {
          host.setAttribute('data-rail', String(collapsed))
        }

        // While collapsed, `.scrollArea` switches to `display: flex; overflow: visible`
        // and only the hidden host belongs there; skip scroll/grid measurement until
        // expanded so a cold-collapsed launch never caches `data-scroll="self"` or skips
        // grid placement on expand.
        if (collapsed) {
          lastCollapsed = true
          if (host.parentElement !== area || host.nextElementSibling !== current) {
            area.insertBefore(host, current)
          }
          reportPlaced(true)
          return
        }

        const parentChanged = measuredParent !== area
        if (parentChanged || lastCollapsed !== false) {
          measuredParent = area
          lastCollapsed = false
          const flows = scrollsWithAncestor(current) ? 'outer' : 'self'
          if (host.getAttribute('data-scroll') !== flows) host.setAttribute('data-scroll', flows)
        }

        const placeHost = () => {
          if (host.parentElement !== area || host.nextElementSibling !== current) {
            area.insertBefore(host, current)
          }
        }

        const laid = typeof window === 'undefined' ? undefined : window.getComputedStyle(area)
        if (laid !== undefined && laid.display === 'grid') {
          // Read the shipped template, never our own override: release the previous
          // patch first so a changed shell grid cannot hide behind the inline value.
          restoreArea()
          const nativeRows = window.getComputedStyle(area).gridTemplateRows
          const flowsOuter = host.getAttribute('data-scroll') === 'outer'
          const nextRows = computeGridTemplateRows(nativeRows, flowsOuter)
          if (nextRows === null) {
            // Without the matching template a row-3 host overflows onto the Workspaces
            // list (its max-content content cannot grow the 2px track); keep it out of
            // the DOM and let the caller render the rail in the footer fallback instead.
            host.remove()
            host.style.removeProperty('grid-column')
            host.style.removeProperty('grid-row')
            warnGridTemplate(nativeRows)
            reportPlaced(false)
            return
          }
          placeHost()
          host.style.gridColumn = '2'
          host.style.gridRow = '3'
          patchedArea = { element: area, previous: area.style.gridTemplateRows ?? '', applied: nextRows }
          area.style.gridTemplateRows = nextRows
          reportPlaced(true)
          return
        }

        // A non-grid scroller needs no cell: the host flows before the region.
        restoreArea()
        host.style.removeProperty('grid-column')
        host.style.removeProperty('grid-row')
        placeHost()
        reportPlaced(true)
      }

      place()
      return {
        host,
        get placed() {
          return placed
        },
        sync(nextWide) {
          wideHint = nextWide
          place()
        },
        dispose() {
          if (observer !== null) observer.disconnect()
          restoreArea()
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
    function RailSection({ kind, model, openSession, pinSession, unpinSession, markRead, pinnedIds }) {
      const [view, setView] = React.useState(() => readRailView(kind))
      const [clock, setClock] = React.useState(() => Date.now())
      const [busy, setBusy] = React.useState(() => ({}))
      const expanded = view.collapsed !== true
      const isPending = kind === 'pending'
      const isRecent = kind === 'recent'
      const title = message(isRecent ? 'recent.title' : isPending ? 'pending.title' : 'active.title')
      const aria = message(isRecent ? 'recent.sectionAria' : isPending ? 'pending.sectionAria' : 'active.sectionAria')
      const pinnedSet = pinnedIds instanceof Set
        ? pinnedIds
        : new Set(Array.isArray(pinnedIds) ? pinnedIds : [])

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

      const runAction = (key, fn) => {
        if (busy[key] === true || typeof fn !== 'function') return
        setBusy((previous) => ({ ...previous, [key]: true }))
        Promise.resolve()
          .then(() => fn())
          .catch(() => {})
          .finally(() => {
            setBusy((previous) => {
              const next = { ...previous }
              delete next[key]
              return next
            })
          })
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
          else if (isRecent) meta.push(message(entry.failed === true ? 'recent.failed' : 'recent.finished'))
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
          const isPinned = pinnedSet.has(entry.id)
          const actionButtons = []
          if (isRecent && typeof markRead === 'function') {
            const readKey = `read:${entry.id}`
            actionButtons.push(h(
              'button',
              {
                key: 'read',
                type: 'button',
                className: 'dsws-rail-action',
                title: message('rail.markRead'),
                'aria-label': message('rail.markReadAria', { title: entry.title }),
                disabled: busy[readKey] === true,
                onClick: (event) => {
                  event.stopPropagation()
                  runAction(readKey, () => markRead(entry.id))
                },
              },
              checkIcon(13),
            ))
          }
          const canTogglePin = isPinned ? typeof unpinSession === 'function' : typeof pinSession === 'function'
          if (canTogglePin) {
            const pinKey = `pin:${entry.id}`
            actionButtons.push(h(
              'button',
              {
                key: 'pin',
                type: 'button',
                className: 'dsws-rail-action',
                'data-pinned': isPinned ? 'true' : 'false',
                title: isPinned ? message('pinned.unpin') : message('rail.pin'),
                'aria-label': isPinned
                  ? message('pinned.unpinAria', { title: entry.title })
                  : message('rail.pinAria', { title: entry.title }),
                disabled: busy[pinKey] === true,
                onClick: (event) => {
                  event.stopPropagation()
                  runAction(pinKey, () => (isPinned ? unpinSession(entry.id) : pinSession(entry.id)))
                },
              },
              pinIcon(13),
            ))
          }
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
            time === ''
              ? null
              : h('span', {
                className: actionButtons.length > 0 ? 'dsws-pinned-time dsws-rail-time' : 'dsws-pinned-time',
              }, time),
            actionButtons.length === 0
              ? null
              : h('span', { className: 'dsws-rail-actions' }, actionButtons),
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

    /** In-app notice stack rendered at the top of the portal host (works with or without pins). */
    function NoticeList({ notices, onDismiss, onOpen }) {
      if (!Array.isArray(notices) || notices.length === 0) return null
      return h(
        'div',
        {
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
                ? () => { onDismiss(notice.id); onOpen(notice.sessionId) }
                : undefined,
              onKeyDown: clickable
                ? (event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  onDismiss(notice.id)
                  onOpen(notice.sessionId)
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
                  'data-state': notice.kind === 'waiting'
                    ? 'warning'
                    : notice.kind === 'failed'
                      ? 'error'
                      : 'done',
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
              onClick: (event) => { event.stopPropagation(); onDismiss(notice.id) },
            }, '\u00d7'),
          )
        }),
      )
    }

    /**
     * Compact always-available sidebar status bar above the rails:
     * shows live activity counts (or "All clear" when idle) plus always-reachable
     * notification scope, bell, and sound controls even when nothing is pinned.
     */
    function StatusBar({ totals, prefs, permission, onToggleNotifications, onCycleScope, onToggleSound }) {
      const pills = []
      if ((totals?.waiting ?? 0) > 0) {
        pills.push(['wait', totals.waiting, message('activity.waiting', { n: totals.waiting })])
      }
      if ((totals?.running ?? 0) > 0) {
        pills.push(['run', totals.running, message('activity.running', { n: totals.running })])
      }
      if ((totals?.error ?? 0) > 0) {
        pills.push(['error', totals.error, message('activity.failed', { n: totals.error })])
      }
      if ((totals?.done ?? 0) > 0) {
        pills.push(['done', totals.done, message('activity.done', { n: totals.done })])
      }

      const notificationsOn = prefs.notifyScope !== 'off'
      const bellTitle = permission === 'denied' && notificationsOn
        ? message('notify.blocked')
        : permission === 'default' && notificationsOn
          ? message('notify.permissionNeeded')
          : notificationsOn
            ? message('notify.disable')
            : message('notify.enableAll')
      const scopeLabel = prefs.notifyScope === 'pinned'
        ? message('notify.scope.pinned')
        : message('notify.scope.all')
      const scopeTitle = prefs.notifyScope === 'pinned'
        ? message('notify.scopeTooltip.pinned')
        : message('notify.scopeTooltip.all')

      return h(
        'div',
        { className: 'dsws-topbar', role: 'region', 'aria-label': message('statusbar.aria') },
        h(
          'div',
          { className: 'dsws-topbar-summary' },
          pills.length === 0
            ? h(
              'span',
              { className: 'dsws-topbar-idle' },
              h('span', { className: 'dsws-topbar-idledot', 'aria-hidden': 'true' }),
              message('statusbar.allClear'),
            )
            : pills.map(([tone, count, tip]) => h(
              'span',
              { key: tone, className: 'dsws-topbar-pill', title: tip },
              h('span', { className: 'dsws-topbar-pilldot', 'data-tone': tone, 'aria-hidden': 'true' }),
              String(count),
            )),
        ),
        h(
          'span',
          { className: 'dsws-topbar-tools' },
          notificationsOn
            ? h('button', {
              type: 'button',
              className: 'dsws-topbar-scope',
              'data-scope': prefs.notifyScope,
              title: scopeTitle,
              'aria-label': scopeTitle,
              onClick: onCycleScope,
            }, scopeLabel)
            : null,
          h('button', {
            type: 'button',
            className: 'dsws-pinned-tool',
            title: bellTitle,
            'aria-label': bellTitle,
            'aria-pressed': String(notificationsOn),
            'data-on': notificationsOn ? 'true' : 'false',
            'data-blocked': permission === 'denied' ? 'true' : 'false',
            onClick: onToggleNotifications,
          }, bellIcon()),
          h('button', {
            type: 'button',
            className: 'dsws-pinned-tool',
            title: prefs.notifySound ? message('notify.soundOn') : message('notify.soundOff'),
            'aria-label': prefs.notifySound ? message('notify.soundOn') : message('notify.soundOff'),
            'aria-pressed': String(prefs.notifySound),
            'data-on': prefs.notifySound ? 'true' : 'false',
            onClick: onToggleSound,
          }, volumeIcon()),
        ),
      )
    }

    /** Read the live Notification permission, tolerating runtimes without Notification. */
    function readNotificationPermission() {
      const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
      return api === undefined ? 'unsupported' : api.permission
    }

    /**
     * The pinned section. Rendered through the portal; walks the pin set from
     * the Workspace feed, groups it per Workspace, and unpins through the
     * Workspace service so the official tree and this section update together.
     *
     * When `managedNotifications` is passed by {@link WorkspaceStatus}, the
     * parent owns all-conversation notification diffing and the shared notice
     * list; `showTools` controls whether inline bell/speaker buttons still
     * render in this header (used when the top status bar is hidden).
     */
    function PinnedSection({
      model,
      openSession,
      unpinSession,
      managedNotifications,
      showTools = true,
      view: controlledView,
      setView: controlledSetView,
    }) {
      const [ownView, setOwnView] = React.useState(readViewState)
      const view = controlledView !== undefined ? controlledView : ownView
      const setView = controlledSetView !== undefined ? controlledSetView : setOwnView
      const [clock, setClock] = React.useState(() => Date.now())
      const [pending, setPending] = React.useState(() => ({}))
      const [notifyPrefs, setNotifyPrefs] = React.useState(readNotificationPrefs)
      const [permission, setPermission] = React.useState(readNotificationPermission)
      const askedPermissionRef = React.useRef(false)
      const notifyStateRef = React.useRef(new Map())
      const [notices, setNotices] = React.useState([])
      const noticeTimers = React.useRef(new Map())
      const sectionOpen = view.sectionCollapsed !== true
      const isManaged = managedNotifications !== null && typeof managedNotifications === 'object'

      React.useEffect(() => {
        if (!sectionOpen || model.total === 0) return undefined
        if (typeof setInterval !== 'function') return undefined
        const timer = setInterval(() => setClock(Date.now()), 30_000)
        return () => {
          clearInterval(timer)
        }
      }, [sectionOpen, model.total])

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
        setNotices((previous) => {
          const evicted = previous.slice(0, Math.max(0, previous.length - 2))
          for (const old of evicted) {
            const oldTimer = noticeTimers.current.get(old.id)
            if (oldTimer !== undefined) {
              clearTimeout(oldTimer)
              noticeTimers.current.delete(old.id)
            }
          }
          return [...previous.slice(-2), { ...notice, id }]
        })
        if (typeof setTimeout === 'function') {
          const timer = setTimeout(() => {
            noticeTimers.current.delete(id)
            setNotices((previous) => previous.filter((entry) => entry.id !== id))
          }, 8000)
          noticeTimers.current.set(id, timer)
        }
      }

      React.useEffect(() => () => {
        for (const timer of noticeTimers.current.values()) clearTimeout(timer)
        noticeTimers.current.clear()
      }, [])

      // The permission can change outside the renderer (OS settings); re-read
      // it when the section mounts so the bell state matches reality.
      React.useEffect(() => {
        if (isManaged) return
        setPermission(readNotificationPermission())
      }, [isManaged])

      // Standalone fallback delivery (used when PinnedSection is mounted directly
      // without WorkspaceStatus managing all-conversation notifications).
      React.useEffect(() => {
        if (isManaged) return
        const pinnedSessions = model.groups.flatMap((group) => group.sessions)
        const { events, next } = notificationEvents(notifyStateRef.current, pinnedSessions)
        notifyStateRef.current = next
        if (events.length === 0) return
        if (!notifyPrefs.enabled) return
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const livePermission = readNotificationPermission()
        if (livePermission !== permission) setPermission(livePermission)
        const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function'
          ? document.hasFocus()
          : true
        let delivered = false
        for (const event of events) {
          const session = event.session
          if (session.current === true && focused) continue
          const content = notificationContent(event)
          const noticeKind = event.type === 'waiting'
            ? 'waiting'
            : session.completionFailed === true
              ? 'failed'
              : 'finished'
          pushNotice({
            sessionId: session.id,
            kind: noticeKind,
            title: content.title,
            body: content.body,
          })
          delivered = true
          if (!focused && api !== undefined && livePermission === 'granted') {
            try {
              const notification = new api(content.title, {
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
      }, [isManaged, model, notifyPrefs.enabled, notifyPrefs.sound, permission, openSession])

      const sendTestNotification = (osAllowed = readNotificationPermission() === 'granted') => {
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const title = message('notify.enabled.title')
        const body = message('notify.enabled.body')
        pushNotice({ kind: 'test', title, body })
        if (api !== undefined && osAllowed) {
          try {
            new api(title, { body, tag: 'dsws:enabled' })
          } catch {
            // Permission may be denied between the check and the constructor.
          }
        }
      }

      const toggleNotifications = () => {
        if (isManaged) {
          managedNotifications.onToggleNotifications()
          return
        }
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const livePermission = readNotificationPermission()
        if (livePermission !== permission) setPermission(livePermission)

        const shouldPrompt = api !== undefined
          && livePermission === 'default'
          && (!notifyPrefs.enabled || !askedPermissionRef.current)
        if (shouldPrompt) {
          askedPermissionRef.current = true
          Promise.resolve(api.requestPermission())
            .then((result) => {
              setPermission(result)
              setNotifyPrefs((previous) => writeNotificationPrefs({ ...previous, enabled: true }))
              sendTestNotification(result === 'granted')
            })
            .catch(() => {
              setNotifyPrefs((previous) => writeNotificationPrefs({ ...previous, enabled: true }))
              sendTestNotification(false)
            })
          return
        }
        const nextEnabled = !notifyPrefs.enabled
        setNotifyPrefs((previous) => writeNotificationPrefs({ ...previous, enabled: nextEnabled }))
        if (nextEnabled) sendTestNotification(livePermission === 'granted')
      }

      const toggleSound = () => {
        if (isManaged) {
          managedNotifications.onToggleSound()
          return
        }
        const sound = !notifyPrefs.sound
        setNotifyPrefs((previous) => writeNotificationPrefs({ ...previous, sound }))
        if (sound) playChime()
      }

      const activePermission = isManaged ? managedNotifications.permission : permission
      const notificationsOn = isManaged ? managedNotifications.enabled : notifyPrefs.enabled
      const soundOn = isManaged ? managedNotifications.sound : notifyPrefs.sound
      const bellTitle = activePermission === 'denied' && notificationsOn
        ? message('notify.blocked')
        : activePermission === 'default' && notificationsOn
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

      const visibleGroups = model.groups
      const waitingNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'warning').length,
        0,
      )
      const runningNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'ongoing').length,
        0,
      )
      const failedNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'error').length,
        0,
      )
      const finishedNow = visibleGroups.reduce(
        (total, group) => total + group.sessions.filter((session) => session.mark === 'done').length,
        0,
      )

      const rows = []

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
        showTools
          ? h(
            'span',
            { className: 'dsws-pinned-tools' },
            h('button', {
              type: 'button',
              className: 'dsws-pinned-tool',
              title: bellTitle,
              'aria-label': bellTitle,
              'aria-pressed': String(notificationsOn),
              'data-on': notificationsOn ? 'true' : 'false',
              'data-blocked': activePermission === 'denied' ? 'true' : 'false',
              onClick: toggleNotifications,
            }, bellIcon()),
            h('button', {
              type: 'button',
              className: 'dsws-pinned-tool',
              title: soundOn ? message('notify.soundOn') : message('notify.soundOff'),
              'aria-label': soundOn ? message('notify.soundOn') : message('notify.soundOff'),
              'aria-pressed': String(soundOn),
              'data-on': soundOn ? 'true' : 'false',
              onClick: toggleSound,
            }, volumeIcon()),
          )
          : null,
      ))

      if (!isManaged && notices.length > 0) {
        rows.push(h(NoticeList, { key: 'notices', notices, onDismiss: dismissNotice, onOpen: open }))
      }

      const statusSegments = []
      if (waitingNow > 0) statusSegments.push(['wait', message('activity.waiting', { n: waitingNow })])
      if (runningNow > 0) statusSegments.push(['run', message('activity.running', { n: runningNow })])
      if (failedNow > 0) statusSegments.push(['error', message('activity.failed', { n: failedNow })])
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
          if ((counts.error ?? 0) > 0) flags.push(['error', counts.error, 'activity.failed'])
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
              const timeLabel = typeof session.updatedAt === 'number' && session.updatedAt > 0
                ? relativeTime(session.updatedAt, clock)
                : session.time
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
                timeLabel === '' ? null : h('span', { className: 'dsws-pinned-time' }, timeLabel),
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
     * The slot entry body: publishes the stylesheet, the hidden activity
     * description, the portal anchor, and the sidebar rails + pinned section.
     *
     * Wrapped by {@link WorkspaceStatusHost} keyed on the presence of standard
     * hooks so asynchronous provider activation (e.g. `ui-session-status`)
     * never changes the hook call sequence within one React component instance.
     *
     * @param props - standard selector hooks, `wide` column flag, and injected actions.
     * @returns the style/anchor tree and, once attached, the portal.
     */
    function WorkspaceStatus({
      wide,
      useWorkspaces,
      useSessions,
      useSessionStatus,
      useSessionPendingInteraction,
      externalPinSession,
      externalUnpinSession,
      externalOpenSession,
      externalMarkRead,
      watchRef: externalWatchRef,
      notifyStateRef: externalNotifyStateRef,
    }) {
      const language = useDocumentLanguage()
      const [prefs, updatePrefs] = usePrefs()
      const items = useStandard(useWorkspaces, (state) => state?.items, EMPTY_WORKSPACES)
      const archived = useStandard(useWorkspaces, (state) => state?.archivedSessionIds, EMPTY_WORKSPACES)
      const pinned = useStandard(useWorkspaces, (state) => state?.pinnedSessionIds, EMPTY_WORKSPACES)
      const byId = useStandard(useSessions, (state) => state?.byId, EMPTY_SESSIONS)
      const projectionsBySession = useStandard(useSessions, (state) => state?.projectionsBySession, undefined)
      const explicitCurrentId = useStandard(useSessions, (state) => state?.current, undefined)
      /*
       * DSH 0.2 and DSH 0.3 (`@deepseek-ai/dsh-client-ui-session-status`)
       * provide `useSessionStatus`. Fall back to deriving a status map from
       * `byId` + `useSessionPendingInteraction` only when `useSessionStatus`
       * is absent.
       */
      const liveStatuses = useStandard(useSessionStatus, (state) => state, undefined)
      const pendingInteractions = useStandard(useSessionPendingInteraction, (state) => state, undefined)
      const derivedStatuses = React.useMemo(
        () => deriveStatusMap(byId, pendingInteractions),
        [byId, pendingInteractions],
      )
      const statuses = liveStatuses === null || liveStatuses === undefined
        ? derivedStatuses
        : liveStatuses

      const localWatchRef = React.useRef(undefined)
      const watchRef = externalWatchRef ?? localWatchRef
      if (watchRef.current === undefined) {
        watchRef.current = { running: new Set(), stoppedAt: new Map() }
      }

      const localNotifyStateRef = React.useRef(undefined)
      const notifyStateRef = externalNotifyStateRef ?? localNotifyStateRef
      if (notifyStateRef.current === undefined) {
        notifyStateRef.current = new Map()
      }

      const [permission, setPermission] = React.useState(readNotificationPermission)
      const askedPermissionRef = React.useRef(false)
      const [notices, setNotices] = React.useState([])
      const noticeTimers = React.useRef(new Map())
      const [dismissedRecent, setDismissedRecent] = React.useState(() => new Set())
      const [expiryTick, setExpiryTick] = React.useState(0)
      const now = Date.now()
      const recentWindowMs = prefs.recentWindowMs ?? FINISHED_WINDOW_MS

      const openSession = typeof externalOpenSession === 'function' ? externalOpenSession : noop
      const pinSession = typeof externalPinSession === 'function' ? externalPinSession : noopAsync
      const unpinSession = typeof externalUnpinSession === 'function' ? externalUnpinSession : noopAsync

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
        setNotices((previous) => {
          const evicted = previous.slice(0, Math.max(0, previous.length - 2))
          for (const old of evicted) {
            const oldTimer = noticeTimers.current.get(old.id)
            if (oldTimer !== undefined) {
              clearTimeout(oldTimer)
              noticeTimers.current.delete(old.id)
            }
          }
          return [...previous.slice(-2), { ...notice, id }]
        })
        if (typeof setTimeout === 'function') {
          const timer = setTimeout(() => {
            noticeTimers.current.delete(id)
            setNotices((previous) => previous.filter((entry) => entry.id !== id))
          }, 8000)
          noticeTimers.current.set(id, timer)
        }
      }

      React.useEffect(() => () => {
        for (const timer of noticeTimers.current.values()) clearTimeout(timer)
        noticeTimers.current.clear()
      }, [])

      React.useEffect(() => {
        setPermission(readNotificationPermission())
      }, [])

      const sendTestNotification = (scope = prefs.notifyScope, osAllowed = readNotificationPermission() === 'granted') => {
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const title = message(scope === 'all' ? 'notify.enabled.allTitle' : 'notify.enabled.title')
        const body = message(scope === 'all' ? 'notify.enabled.allBody' : 'notify.enabled.body')
        pushNotice({ kind: 'test', title, body })
        if (api !== undefined && osAllowed) {
          try {
            new api(title, { body, tag: 'dsws:enabled' })
          } catch {
            // Permission may be denied between the check and the constructor.
          }
        }
      }

      const toggleNotifications = () => {
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const livePermission = readNotificationPermission()
        if (livePermission !== permission) setPermission(livePermission)
        const currentlyOn = prefs.notifyScope !== 'off'
        const shouldPrompt = api !== undefined
          && livePermission === 'default'
          && (!currentlyOn || !askedPermissionRef.current)
        if (shouldPrompt) {
          askedPermissionRef.current = true
          Promise.resolve(api.requestPermission())
            .then((result) => {
              setPermission(result)
              const next = updatePrefs((prev) => ({
                ...prev,
                notifyScope: prev.notifyScope === 'off' ? 'all' : prev.notifyScope,
              }))
              sendTestNotification(next.notifyScope, result === 'granted')
            })
            .catch(() => {
              const next = updatePrefs((prev) => ({
                ...prev,
                notifyScope: prev.notifyScope === 'off' ? 'all' : prev.notifyScope,
              }))
              sendTestNotification(next.notifyScope, false)
            })
          return
        }
        const nextScope = currentlyOn ? 'off' : 'all'
        updatePrefs({ notifyScope: nextScope })
        if (nextScope !== 'off') sendTestNotification(nextScope, livePermission === 'granted')
      }

      const cycleScope = () => {
        updatePrefs((prev) => ({
          ...prev,
          notifyScope: prev.notifyScope === 'pinned' ? 'all' : 'pinned',
        }))
      }

      const toggleSound = () => {
        const next = updatePrefs((prev) => ({ ...prev, notifySound: !prev.notifySound }))
        if (next.notifySound) playChime()
      }

      const markRead = (sessionId) => {
        setDismissedRecent((previous) => {
          const next = new Set(previous)
          next.add(sessionId)
          return next
        })
        if (typeof externalMarkRead === 'function') {
          return Promise.resolve().then(() => externalMarkRead(sessionId)).catch(() => {})
        }
        return Promise.resolve()
      }

      const { activity, nextWatch } = React.useMemo(() => {
        // Compute against a shallow copy so render stays pure under StrictMode
        // and concurrent aborted renders; commit the next watch in an effect.
        const working = {
          running: new Set(watchRef.current.running),
          stoppedAt: new Map(watchRef.current.stoppedAt),
        }
        const derived = deriveActivity(items, byId, statuses, archived, now, working, projectionsBySession, recentWindowMs)
        return { activity: derived, nextWatch: working }
      }, [items, byId, statuses, archived, projectionsBySession, recentWindowMs, expiryTick, language])

      React.useEffect(() => {
        watchRef.current = nextWatch
      }, [watchRef, nextWatch])

      // Clear local dismissal if a dismissed session starts running again or is no longer unread.
      React.useEffect(() => {
        if (dismissedRecent.size === 0) return
        let changed = false
        const next = new Set(dismissedRecent)
        for (const id of dismissedRecent) {
          const status = statuses?.get?.(id)
          if (status?.running === true || status?.completionUnread !== true) {
            next.delete(id)
            changed = true
          }
        }
        if (changed) setDismissedRecent(next)
      }, [statuses, dismissedRecent])

      const branches = React.useMemo(() => branchRows(byId), [byId, language])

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

      // Sync fork tooltips and multi-session workspace folder badges onto the
      // shipped rows; observe the workspace region so expanding a collapsed
      // group or clicking "Show more" populates newly mounted rows too.
      React.useEffect(() => {
        if (typeof document === 'undefined') return undefined
        let raf = 0
        const apply = () => {
          raf = 0
          syncBranchTitles(document, branches)
          syncWorkspaceBadges(document, activity.groupSummaries, prefs.showFolderBadges)
        }
        const schedule = () => {
          if (raf !== 0) return
          if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
            raf = window.requestAnimationFrame(apply)
          } else {
            apply()
          }
        }
        apply()
        schedule()
        let observer = null
        if ((branches.size > 0 || (prefs.showFolderBadges && activity.marked > 0))
          && typeof MutationObserver === 'function') {
          const target = document.querySelector(REGION_SELECTOR) ?? document.body
          if (target !== null && target !== undefined) {
            observer = new MutationObserver(schedule)
            observer.observe(target, { childList: true, subtree: true })
          }
        }
        return () => {
          if (raf !== 0 && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
            window.cancelAnimationFrame(raf)
          }
          if (observer !== null) observer.disconnect()
        }
      }, [branches, activity.groupSummaries, activity.marked, prefs.showFolderBadges])

      // Clear any branch tooltip & folder badge attributes we added on unmount.
      React.useEffect(() => () => {
        if (typeof document !== 'undefined') {
          syncBranchTitles(document, new Map())
          syncWorkspaceBadges(document, new Map(), false)
        }
      }, [])

      const currentId = React.useMemo(
        () => currentRowSessionId(byId, explicitCurrentId),
        [byId, explicitCurrentId],
      )

      const notificationSessions = React.useMemo(
        () => buildNotificationSessions(items, byId, statuses, archived, pinned, currentId, projectionsBySession),
        [items, byId, statuses, archived, pinned, currentId, projectionsBySession, language],
      )

      // Deliver status-transition notifications across all or pinned conversations
      // per user preferences. The diff map always advances over every conversation
      // so enabling or widening scope never replays old events.
      React.useEffect(() => {
        const { events, next } = notificationEvents(notifyStateRef.current, notificationSessions)
        notifyStateRef.current = next
        const matched = filterNotificationEvents(events, prefs)
        if (matched.length === 0) return
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        const livePermission = readNotificationPermission()
        if (livePermission !== permission) setPermission(livePermission)
        const focused = typeof document !== 'undefined' && typeof document.hasFocus === 'function'
          ? document.hasFocus()
          : true
        let delivered = false
        for (const event of matched) {
          const session = event.session
          if (session.current === true && focused) continue
          const content = notificationContent(event)
          const noticeKind = event.type === 'waiting'
            ? 'waiting'
            : session.completionFailed === true
              ? 'failed'
              : 'finished'
          pushNotice({
            sessionId: session.id,
            kind: noticeKind,
            title: content.title,
            body: content.body,
          })
          delivered = true
          if (!focused && api !== undefined && livePermission === 'granted') {
            try {
              const notification = new api(content.title, {
                body: content.body,
                tag: content.tag,
              })
              notification.onclick = () => {
                try { window.focus() } catch {}
                openSession(session.id)
                try { notification.close() } catch {}
              }
            } catch {
              // A denied or unsupported constructor must not break the sidebar.
            }
          }
        }
        if (delivered && prefs.notifySound) playChime()
      }, [
        notificationSessions,
        prefs.notifyScope,
        prefs.notifyWaiting,
        prefs.notifyFailed,
        prefs.notifyFinished,
        prefs.notifySound,
        permission,
        openSession,
      ])

      const pinnedModel = React.useMemo(
        () => buildPinnedView(pinned, items, byId, statuses, archived, now, currentId, projectionsBySession),
        [pinned, items, byId, statuses, archived, currentId, projectionsBySession, language],
      )
      const liftedPinIds = prefs.showPinnedSection ? pinnedModel.ids : []
      const pendingModel = React.useMemo(
        () => buildPendingView(items, byId, statuses, archived, currentId),
        [items, byId, statuses, archived, currentId, language],
      )
      const activeModel = React.useMemo(
        () => buildActiveView(items, byId, statuses, archived, liftedPinIds, currentId, projectionsBySession),
        [items, byId, statuses, archived, liftedPinIds, currentId, projectionsBySession, language],
      )
      const recentModel = React.useMemo(
        () => buildRecentView(
          items, byId, statuses, archived, liftedPinIds, nextWatch, now, currentId, projectionsBySession, recentWindowMs, dismissedRecent,
        ),
        [items, byId, statuses, archived, liftedPinIds, nextWatch, currentId, projectionsBySession, recentWindowMs, dismissedRecent, expiryTick, language],
      )

      // Schedule a single one-shot timer for the earliest expiry across
      // folder finished marks and the Recently done rail, so stale finishes
      // drop out cleanly even while no feed events arrive.
      const nextExpiryAt = activity.nextExpiryAt === undefined
        ? recentModel.nextExpiryAt
        : recentModel.nextExpiryAt === undefined
          ? activity.nextExpiryAt
          : Math.min(activity.nextExpiryAt, recentModel.nextExpiryAt)

      React.useEffect(() => {
        if (nextExpiryAt === undefined || typeof setTimeout !== 'function') return undefined
        const delay = Math.max(0, nextExpiryAt - Date.now()) + 50
        const timer = setTimeout(() => setExpiryTick((count) => count + 1), delay)
        return () => {
          clearTimeout(timer)
        }
      }, [nextExpiryAt])

      const markerRef = React.useRef(null)
      const attachedRef = React.useRef(null)
      const wideRef = React.useRef(wide)
      wideRef.current = wide
      const [portalHost, setPortalHost] = React.useState(undefined)
      const [pinnedView, setPinnedView] = React.useState(readViewState)
      React.useEffect(() => {
        // The shell may commit the sidebar region after this slot's subtree, so
        // keep looking for a few frames instead of giving up on the first pass.
        let disposed = false
        const onPlacement = (nextPlaced, nextHost) => {
          if (disposed) return
          setPortalHost(nextPlaced ? nextHost : undefined)
        }
        const accept = (handle) => {
          attachedRef.current = handle
          setPortalHost(handle.placed ? handle.host : undefined)
        }
        let attached = attachPinnedHost(markerRef.current, wideRef.current, onPlacement)
        let frame = 0
        let raf = 0
        const retry = () => {
          attached = attachPinnedHost(markerRef.current, wideRef.current, onPlacement)
          if (attached !== null) {
            accept(attached)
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
        if (attached !== null) {
          accept(attached)
        } else if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
          raf = window.requestAnimationFrame(retry)
        }
        return () => {
          disposed = true
          if (raf !== 0) window.cancelAnimationFrame(raf)
          if (attached !== null) attached.dispose()
          attachedRef.current = null
        }
      }, [])

      React.useEffect(() => {
        if (attachedRef.current !== null) attachedRef.current.sync(wide)
      }, [wide])

      // The tree lifts only rows the Pinned section is actually showing, and never
      // empties a Workspace: an all-pinned workspace keeps its rows below.
      const hiddenPinIds = portalHost === undefined || !prefs.showPinnedSection
        ? []
        : liftablePinnedIds(pinnedShownIds(pinnedModel, pinnedView), items, byId, archived, currentId)
      const cssText = BASE_CSS + RAIL_CSS + PINNED_CSS + rowCss(activity, prefs.showFolderBadges) + branchCss(branches)
        + hideCss(hiddenPinIds)
      const children = [h('style', { key: 'style', 'data-plugin-css': STYLE_ID }, cssText)]

      if (activity.marked > 0) {
        children.push(h('span', { key: 'activity', className: SR_CLASS }, describe(activity)))
      }
      children.push(h('span', {
        key: 'anchor', ref: markerRef, className: 'dsws-anchor', 'aria-hidden': 'true',
      }))

      const managedNotifications = {
        enabled: prefs.notifyScope !== 'off',
        sound: prefs.notifySound,
        permission,
        onToggleNotifications: toggleNotifications,
        onToggleSound: toggleSound,
      }

      const rail = []
      if (portalHost !== undefined && prefs.showStatusBar) {
        rail.push(h(StatusBar, {
          key: 'topbar',
          totals: activity.totals,
          prefs,
          permission,
          onToggleNotifications: toggleNotifications,
          onCycleScope: cycleScope,
          onToggleSound: toggleSound,
        }))
      }
      if (notices.length > 0) {
        rail.push(h(NoticeList, {
          key: 'notices',
          notices,
          onDismiss: dismissNotice,
          onOpen: openSession,
        }))
      }
      if (prefs.showPendingRail && pendingModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'pending',
          kind: 'pending',
          model: pendingModel,
          openSession,
          pinSession,
          unpinSession,
          pinnedIds: pinned,
        }))
      }
      if (prefs.showActiveRail && activeModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'active',
          kind: 'active',
          model: activeModel,
          openSession,
          pinSession,
          unpinSession,
          pinnedIds: pinned,
        }))
      }
      if (prefs.showRecentRail && recentModel.total > 0) {
        rail.push(h(RailSection, {
          key: 'recent',
          kind: 'recent',
          model: recentModel,
          openSession,
          pinSession,
          unpinSession,
          markRead,
          pinnedIds: pinned,
        }))
      }
      if (prefs.showPinnedSection && pinnedModel.total > 0) {
        rail.push(h(PinnedSection, {
          key: 'pinned',
          model: pinnedModel,
          openSession,
          unpinSession,
          managedNotifications,
          showTools: !(portalHost !== undefined && prefs.showStatusBar),
          view: pinnedView,
          setView: setPinnedView,
        }))
      }
      if (rail.length > 0) {
        // One portal carries the status bar, notices, and all rails in order:
        // pending attention, active work, recent finishes, then pinned.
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


    /**
     * Stable slot entry wrapper: owns `watchRef` and `notifyStateRef` across
     * hook-provider arrivals and keys {@link WorkspaceStatus} on which standard
     * hook props are present, guaranteeing React's hook order never changes
     * within an instance if a root provider activates or reloads asynchronously.
     */
    function WorkspaceStatusHost(props) {
      const watchRef = React.useRef(undefined)
      if (watchRef.current === undefined) {
        watchRef.current = { running: new Set(), stoppedAt: new Map() }
      }
      const notifyStateRef = React.useRef(undefined)
      if (notifyStateRef.current === undefined) {
        notifyStateRef.current = new Map()
      }
      const hookKey = [
        typeof props?.useWorkspaces === 'function' ? '1' : '0',
        typeof props?.useSessions === 'function' ? '1' : '0',
        typeof props?.useSessionStatus === 'function' ? '1' : '0',
        typeof props?.useSessionPendingInteraction === 'function' ? '1' : '0',
      ].join('')
      return h(WorkspaceStatus, { ...props, key: hookKey, watchRef, notifyStateRef })
    }

    /** Native-styled switch control for the Settings card. */
    function SettingsSwitch({ checked, label, onChange }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          className: 'dsws-settings-switch',
          'aria-checked': String(checked === true),
          'aria-label': label,
          onClick: () => onChange(!checked),
        },
        h('span', { className: 'dsws-settings-switchthumb', 'aria-hidden': 'true' }),
      )
    }

    /**
     * Settings → General card for Workspace Status (`settings.general.group`).
     * Shares the reactive preference store with the sidebar, so every toggle
     * takes effect immediately without a reload.
     */
    function WorkspaceStatusSettings() {
      useDocumentLanguage()
      const [prefs, updatePrefs] = usePrefs()
      const [permission, setPermission] = React.useState(readNotificationPermission)

      const setNotifyScope = (scope) => {
        updatePrefs({ notifyScope: scope })
        const api = typeof Notification === 'undefined' ? NOTIFICATION_API : Notification
        if (scope !== 'off' && api !== undefined && api.permission === 'default') {
          Promise.resolve(api.requestPermission())
            .then((result) => setPermission(result))
            .catch(() => {})
        }
      }

      const notifyActive = prefs.notifyScope !== 'off'
      const scopeDesc = permission === 'denied' && notifyActive
        ? `${message('settings.notifyScope.desc')} (${message('notify.blocked')})`
        : message('settings.notifyScope.desc')

      return h(
        'div',
        { className: 'dsws-settings-list' },
        h('style', { 'data-plugin-css': 'dsh-workspace-status/settings.css' }, SETTINGS_CSS),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.notifyScope.title')),
            h('div', { className: 'dsws-settings-desc' }, scopeDesc),
          ),
          h(
            'div',
            { className: 'dsws-settings-seg', role: 'radiogroup', 'aria-label': message('settings.notifyScope.title') },
            ['all', 'pinned', 'off'].map((scope) => h(
              'button',
              {
                key: scope,
                type: 'button',
                role: 'radio',
                className: 'dsws-settings-segbtn',
                'aria-checked': String(prefs.notifyScope === scope),
                'data-active': prefs.notifyScope === scope ? 'true' : 'false',
                onClick: () => setNotifyScope(scope),
              },
              message(`notify.scope.${scope}`),
            )),
          ),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.notifyEvents.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.notifyEvents.desc')),
          ),
          h(
            'div',
            { className: 'dsws-settings-chips' },
            [
              ['notifyWaiting', 'settings.notifyEvents.waiting'],
              ['notifyFailed', 'settings.notifyEvents.failed'],
              ['notifyFinished', 'settings.notifyEvents.finished'],
            ].map(([field, labelKey]) => h(
              'button',
              {
                key: field,
                type: 'button',
                className: 'dsws-settings-chip',
                disabled: !notifyActive,
                'aria-pressed': String(prefs[field] === true),
                'data-on': prefs[field] === true ? 'true' : 'false',
                onClick: () => updatePrefs((prev) => ({ ...prev, [field]: !prev[field] })),
              },
              message(labelKey),
            )),
          ),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.notifySound.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.notifySound.desc')),
          ),
          h(SettingsSwitch, {
            checked: prefs.notifySound,
            label: message('settings.notifySound.title'),
            onChange: (next) => {
              updatePrefs({ notifySound: next })
              if (next) playChime()
            },
          }),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.statusBar.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.statusBar.desc')),
          ),
          h(SettingsSwitch, {
            checked: prefs.showStatusBar,
            label: message('settings.statusBar.title'),
            onChange: (next) => updatePrefs({ showStatusBar: next }),
          }),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.rails.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.rails.desc')),
          ),
          h(
            'div',
            { className: 'dsws-settings-chips' },
            [
              ['showPendingRail', 'pending.title'],
              ['showActiveRail', 'active.title'],
              ['showRecentRail', 'recent.title'],
              ['showPinnedSection', 'pinned.title'],
            ].map(([field, labelKey]) => h(
              'button',
              {
                key: field,
                type: 'button',
                className: 'dsws-settings-chip',
                'aria-pressed': String(prefs[field] === true),
                'data-on': prefs[field] === true ? 'true' : 'false',
                onClick: () => updatePrefs((prev) => ({ ...prev, [field]: !prev[field] })),
              },
              message(labelKey),
            )),
          ),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.recentWindow.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.recentWindow.desc')),
          ),
          h(
            'div',
            { className: 'dsws-settings-seg', role: 'radiogroup', 'aria-label': message('settings.recentWindow.title') },
            RECENT_WINDOW_OPTIONS.map((option) => h(
              'button',
              {
                key: option.key,
                type: 'button',
                role: 'radio',
                className: 'dsws-settings-segbtn',
                'aria-checked': String(prefs.recentWindowMs === option.ms),
                'data-active': prefs.recentWindowMs === option.ms ? 'true' : 'false',
                onClick: () => updatePrefs({ recentWindowMs: option.ms }),
              },
              message(option.key),
            )),
          ),
        ),
        h(
          'div',
          { className: 'dsws-settings-row' },
          h(
            'div',
            { className: 'dsws-settings-text' },
            h('div', { className: 'dsws-settings-title' }, message('settings.folderBadges.title')),
            h('div', { className: 'dsws-settings-desc' }, message('settings.folderBadges.desc')),
          ),
          h(SettingsSwitch, {
            checked: prefs.showFolderBadges,
            label: message('settings.folderBadges.title'),
            onChange: (next) => updatePrefs({ showFolderBadges: next }),
          }),
        ),
      )
    }

    /**
     * The Workspace Status form in My Plugins -> Settings. It reuses the same
     * Settings -> General card component; `view: 'summary'` renders one line.
     */
    function WorkspaceStatusBundleConfig({ view }) {
      if (view === 'summary') return h('span', null, message('summary'))
      return h(WorkspaceStatusSettings)
    }

    /** Quiet, user-initiated suite star link: Settings → General only. */
    function StarSuiteSetting() {
      useDocumentLanguage()
      return h(
        'div',
        { style: { padding: '16px 0' } },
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

    return {
      name: 'workspace-status',
      inject: ['slots'],
      apply(ctx) {
        // Services are read lazily: the Workspace, ui-workspace and
        // uiSession.sessionStatus client halves may activate after this entry
        // registers, and pin/unpin/open/mark-read must resolve once they exist.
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
                const uiWorkspace = service('uiWorkspace')
                if (typeof uiWorkspace?.pinSession === 'function') return uiWorkspace.pinSession(sessionId)
                const workspaces = service('workspaces')
                return workspaces === undefined ? noopAsync() : workspaces.pinSession(sessionId)
              },
              externalUnpinSession: (sessionId) => {
                const uiWorkspace = service('uiWorkspace')
                if (typeof uiWorkspace?.unpinSession === 'function') return uiWorkspace.unpinSession(sessionId)
                const workspaces = service('workspaces')
                return workspaces === undefined ? noopAsync() : workspaces.unpinSession(sessionId)
              },
              externalOpenSession: (sessionId) => {
                const uiWorkspace = service('uiWorkspace')
                if (uiWorkspace !== undefined) uiWorkspace.openSession(sessionId)
              },
              externalMarkRead: (sessionId) => {
                const statusService = service('uiSession:sessionStatus') ?? service('uiSession')?.sessionStatus
                if (typeof statusService?.mark === 'function') return statusService.mark(sessionId, false)
                return noopAsync()
              },
            }),
          },
          WorkspaceStatusHost,
        ))

        ctx.slots.inject('settings.general.group', () => ctx.slots.register(
          { name: 'settings.general.group', id: 'workspace-status', order: 55, label: () => message('settings.groupTitle') },
          WorkspaceStatusSettings,
        ))

        ctx.slots.inject('settings.general.item', () => ctx.slots.register(
          { name: 'settings.general.item', id: 'workspace-status-star', order: 60, label: () => message('star.suite') },
          StarSuiteSetting,
        ))

        // The same settings card on My Plugins -> Workspace Status -> Settings.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register(
          { name: 'plugins.bundle.config', key: PACKAGE_NAME },
          WorkspaceStatusBundleConfig,
        ))

        // Version check beside the settings for this locally linked bundle.
        ctx.slots.inject('plugins.bundle.settings', () => ctx.slots.register(
          { name: 'plugins.bundle.settings', id: 'workspace-status-version', order: 60, label: () => message('versionTitle') },
          (props) => props?.subject?.pkg?.name === PACKAGE_NAME ? h(VersionRail) : null,
        ))
      },
      /** Exposed for the package's own tests; the Loader ignores it. */
      __test: {
        DICTIONARIES,
        DEFAULT_PREFS,
        RECENT_WINDOW_OPTIONS,
        readPrefs,
        writePrefs,
        normalizePrefs,
        deriveActivity,
        workspaceBreakdownTip,
        syncWorkspaceBadges,
        rowCss,
        describe,
        quote,
        relativeTime,
        currentRowSessionId,
        isHiddenOrigin,
        buildPinnedView,
        buildPendingView,
        buildActiveView,
        buildRecentView,
        buildNotificationSessions,
        filterNotificationEvents,
        hideCss,
        pinnedShownIds,
        liftablePinnedIds,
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
        isSidebarCollapsed,
        computeGridTemplateRows,
        attachPinnedHost,
        notificationEvents,
        notificationContent,
        WorkspaceStatus,
        WorkspaceStatusHost,
        StatusBar,
        NoticeList,
        RailSection,
        PinnedSection,
        WorkspaceStatusSettings,
        StarSuiteSetting,
        WorkspaceStatusBundleConfig,
        VersionInformation,
        VersionRail,
        formatCheckedAt,
        FINISHED_WINDOW_MS,
      },
    }
  },
})
