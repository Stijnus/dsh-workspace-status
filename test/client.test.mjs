import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

/** A minimal React stand-in: the component only uses createElement/useRef/useMemo. */
function makeReact() {
  const Fragment = Symbol('Fragment')
  return {
    Fragment,
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useRef(initial) {
      return { current: initial }
    },
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {},
    useMemo(factory) {
      return factory()
    },
  }
}

/** Load the classic-script envelope under a sandbox and hand back its module. */
function loadClient(seed = {}) {
  let definition
  const window = {
    __ModuleLoader__: {
      load(value) {
        definition = value
      },
    },
  }
  const store = new Map(Object.entries(seed))
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: (key) => { store.delete(key) },
  }
  vm.runInNewContext(source, { window, localStorage, document: undefined, navigator: undefined, console })
  assert.ok(definition, 'the client half registers through window.__ModuleLoader__.load')
  const react = makeReact()
  const module = definition.factory((name) => {
    if (name === 'react') return react
    if (name === 'react-dom') return { createPortal: (children) => children }
    throw new Error(`unexpected require: ${name}`)
  })
  return { definition, module, react, store }
}

/** Load and apply the client half against a fake slots service. */
function mountClient(seed = {}) {
  const { definition, module, react, store } = loadClient(seed)
  const registrations = []
  const ctx = {
    slots: {
      inject(_name, callback) {
        callback()
      },
      register(spec, component) {
        registrations.push({ spec, component })
        return () => {}
      },
    },
  }
  module.apply(ctx)
  return { definition, module, react, registrations, store }
}

function workspace(workspaceId, title, sessionIds) {
  return { workspaceId, title, path: `/${workspaceId}`, sessionIds }
}

/** Unwrap the keyed WorkspaceStatusHost wrapper when invoking the slot component directly. */
function invokeSlot(component, props) {
  const first = component(props)
  if (first !== null && typeof first === 'object' && typeof first.type === 'function') {
    return first.type(first.props)
  }
  return first
}

/**
 * Render the slot entry with the three standard feeds.
 * `statuses` is an object keyed by session id; missing entries mean "unknown".
 * Pass `statuses: null` to model a DSH 0.3 assembly, where the single status
 * snapshot is gone and only the Session summaries plus `pending` remain.
 */
function render(component, {
  items = [], archived = [], pinned = [], sessions = {}, statuses = {}, pending = {}, current, projections, wide,
}) {
  const workspaces = { items, archivedSessionIds: archived, pinnedSessionIds: pinned }
  const sessionState = { byId: sessions, current, projectionsBySession: projections }
  const props = {
    wide,
    useWorkspaces: (selector) => selector(workspaces),
    useSessions: (selector) => selector(sessionState),
    useSessionPendingInteraction: (selector) => selector(new Map(Object.entries(pending))),
  }
  if (statuses !== null) {
    const statusMap = new Map(Object.entries(statuses))
    props.useSessionStatus = (selector) => selector(statusMap)
  }
  return invokeSlot(component, props)
}

function nodes(tree, out = []) {
  if (tree === null || tree === undefined) return out
  if (Array.isArray(tree)) {
    for (const child of tree) nodes(child, out)
    return out
  }
  if (typeof tree !== 'object') return out
  out.push(tree)
  for (const child of tree.children ?? []) nodes(child, out)
  return out
}

function styleText(tree) {
  const style = nodes(tree).find((node) => node.type === 'style')
  assert.ok(style, 'the entry publishes a stylesheet')
  assert.equal(style.props['data-plugin-css'], 'dsh-workspace-status/sidebar.css')
  return style.children.join('')
}

function srText(tree) {
  const span = nodes(tree).find((node) => node.type === 'span' && node.props.className === 'dsws-sr')
  return span === undefined ? null : span.children.join('')
}

const NOW = Date.now()

test('the module registers the footer entry, the settings card, the star link, and the plugin-page slots', () => {
  const { definition, module, registrations } = mountClient()
  assert.equal(definition.id, 'dsh-workspace-status')
  assert.equal(typeof definition.factory, 'function')
  assert.equal(module.name, 'workspace-status')
  assert.equal(module.inject.length, 1)
  assert.equal(module.inject[0], 'slots')
  assert.equal(registrations.length, 5)
  const footer = registrations.find((entry) => entry.spec.name === 'sidebar.footer.action')
  assert.ok(footer, 'the footer entry is registered')
  assert.equal(footer.spec.id, 'workspace-status')
  assert.equal(typeof footer.spec.order, 'number')
  const settingsGroup = registrations.find((entry) => entry.spec.name === 'settings.general.group')
  assert.ok(settingsGroup, 'the Workspace Status settings card registers in Settings -> General')
  assert.equal(settingsGroup.spec.id, 'workspace-status')
  const star = registrations.find((entry) => entry.spec.name === 'settings.general.item')
  assert.ok(star, 'the quiet star link registers as a settings item')
  assert.equal(star.spec.id, 'workspace-status-star')
  const bundleConfig = registrations.find((entry) => entry.spec.name === 'plugins.bundle.config')
  assert.ok(bundleConfig, 'the settings form registers on the My Plugins page')
  assert.equal(bundleConfig.spec.key, 'dsh-workspace-status')
  const version = registrations.find((entry) => entry.spec.name === 'plugins.bundle.settings')
  assert.ok(version, 'the version card registers on the My Plugins page')
  assert.equal(version.spec.id, 'workspace-status-version')
  assert.ok(!registrations.some((entry) => entry.spec.name === 'shell.overlay'), 'no timed star popup registers on the shell overlay')
})

test('renders nothing visible when the standard hooks are absent', () => {
  const { registrations } = mountClient()
  const tree = invokeSlot(registrations[0].component, {})
  assert.ok(!styleText(tree).includes('::after'))
  assert.equal(srText(tree), null)
})

test('the session summary is the fallback when the status feed is unknown', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: { s1: { running: true, updatedAt: NOW } },
    statuses: {},
  })
  assert.ok(styleText(tree).includes('[data-row-key="workspace:api"]::after'))
})

test('an idle workspace publishes nothing', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: { s1: { running: false, updatedAt: NOW } },
    statuses: { s1: { running: false, completionUnread: false } },
  })
  const css = styleText(tree)
  assert.ok(!css.includes('::after'))
  assert.equal(srText(tree), null)
})

test('a running session marks its workspace with the running ring', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1']), workspace('web', 'Web', ['s2'])],
    sessions: {
      s1: { running: true, updatedAt: NOW },
      s2: { running: false, updatedAt: NOW },
    },
    statuses: {
      s1: { running: true, completionUnread: false },
      s2: { running: false, completionUnread: false },
    },
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="workspace:api"]::after'))
  assert.ok(css.includes('dsws-spin'))
  assert.ok(css.includes('--dsw-static-deepseek-450'))
  assert.ok(!css.includes('workspace:web'))
  assert.match(srText(tree), /1 running/)
  assert.match(srText(tree), /API/)
})

test('waiting for the user outranks running and uses the warning color', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: { s1: { running: true, updatedAt: NOW } },
    statuses: { s1: { running: true, pendingInteraction: { kind: 'approval' } } },
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="workspace:api"]::after'))
  assert.ok(css.includes('--dsw-alias-state-warn-primary'))
  // The shared `@keyframes dsws-spin` is always present; the running RULE is not.
  assert.ok(!css.includes('[data-row-key="workspace:api"]::after{content:"";flex:none;box-sizing:border-box;width:10px'))
  assert.match(srText(tree), /1 waiting for you/)
})

test('a running subagent keeps its parent workspace busy', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: {
      s1: { running: false, updatedAt: NOW },
      s9: { running: true, updatedAt: 0, origin: 'subagent', parentId: 's1' },
    },
    statuses: {
      s1: { running: false, completionUnread: false },
      s9: { running: true },
    },
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="workspace:api"]::after'))
  assert.ok(css.includes('dsws-spin'))
})

test('archived sessions never mark a workspace', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    archived: ['s1'],
    sessions: { s1: { running: true, updatedAt: NOW } },
    statuses: { s1: { running: true } },
  })
  const css = styleText(tree)
  assert.ok(!css.includes('::after'))
  assert.equal(srText(tree), null)
})

test('a recently finished unread session marks the workspace green', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: { s1: { running: false, updatedAt: NOW - 60_000 } },
    statuses: { s1: { running: false, completionUnread: true } },
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="workspace:api"]::after'))
  assert.ok(css.includes('--dsw-alias-state-success-primary'))
  assert.match(srText(tree), /1 recently finished/)
})

test('a stale unread completion does not mark the workspace', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: { s1: { running: false, updatedAt: NOW - 2 * 60 * 60 * 1000 } },
    statuses: { s1: { running: false, completionUnread: true } },
  })
  const css = styleText(tree)
  assert.ok(!css.includes('::after'))
  assert.equal(srText(tree), null)
})

test('sessions outside every workspace mark the ungrouped bucket', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('api', 'API', ['s1'])],
    sessions: {
      s1: { running: false, updatedAt: NOW },
      s2: { running: true, updatedAt: NOW },
    },
    statuses: {
      s1: { running: false, completionUnread: false },
      s2: { running: true },
    },
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="workspace:"]::after'))
  assert.match(srText(tree), /Ungrouped/)
})

test('each state groups its workspaces into one selector list', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [
      workspace('api', 'API', ['s1']),
      workspace('web', 'Web', ['s2']),
      workspace('docs', 'Docs', ['s3']),
    ],
    sessions: {
      s1: { running: false, updatedAt: NOW },
      s2: { running: true, updatedAt: NOW },
      s3: { running: true, updatedAt: NOW },
    },
    statuses: {
      s1: { running: false, pendingInteraction: { kind: 'question' } },
      s2: { running: true },
      s3: { running: true },
    },
  })
  const css = styleText(tree)
  // Keys are sorted, so the shared running rule lists docs before web.
  assert.ok(css.includes('[data-row-key="workspace:docs"]::after,[data-row-key="workspace:web"]::after'))
  assert.match(srText(tree), /1 waiting for you/)
  assert.match(srText(tree), /2 running/)
  assert.match(srText(tree), /API/)
  assert.match(srText(tree), /Web/)
})

test('group keys are escaped for the CSS attribute string', () => {
  const { module } = loadClient()
  const { quote } = module.__test
  assert.equal(quote('plain'), 'plain')
  assert.equal(quote('a"b'), 'a\\"b')
  assert.equal(quote('a\\b'), 'a\\\\b')
  assert.equal(quote('a\nb'), 'a\\a b')
})

test('the finished window is one hour', () => {
  const { module } = loadClient()
  assert.equal(module.__test.FINISHED_WINDOW_MS, 60 * 60 * 1000)
})

test('the hidden description is bounded to four workspace names', () => {
  const { registrations } = mountClient()
  const items = ['a', 'b', 'c', 'd', 'e'].map((id) => workspace(id, id.toUpperCase(), [`s-${id}`]))
  const sessions = {}
  const statuses = {}
  for (const id of ['a', 'b', 'c', 'd', 'e']) {
    sessions[`s-${id}`] = { running: true, updatedAt: NOW }
    statuses[`s-${id}`] = { running: true }
  }
  const tree = render(registrations[0].component, { items, sessions, statuses })
  const text = srText(tree)
  assert.match(text, /5 running/)
  assert.match(text, /and 1 more/)
})

const PIN_NOW = Date.now()

function pinnedItems() {
  return [
    workspace('w-api', 'api', ['s1', 's2', 'u']),
    workspace('w-web', 'web', ['s3']),
  ]
}

function pinnedSessions() {
  return {
    s1: { id: 's1', displayTitle: 'API one', updatedAt: PIN_NOW, running: false },
    s2: { id: 's2', displayTitle: 'API two', updatedAt: PIN_NOW - 60_000, running: false },
    s3: { id: 's3', displayTitle: 'Web one', updatedAt: PIN_NOW - 3 * 60 * 60 * 1000, running: false },
    u: { id: 'u', displayTitle: 'Ungrouped one', updatedAt: PIN_NOW, running: false },
  }
}

test('pinned sessions group per workspace in workspace order', () => {
  const { module } = loadClient()
  const { buildPinnedView } = module.__test
  const statuses = new Map([['s1', { running: true }]])
  const view = buildPinnedView(['s3', 's2', 's1'], pinnedItems(), pinnedSessions(), statuses, [], PIN_NOW)
  assert.equal(view.groups.map((group) => group.key).join(','), 'w-api,w-web')
  assert.equal(view.groups[0].sessions.map((session) => session.id).join(','), 's2,s1')
  assert.equal(view.groups[1].sessions.map((session) => session.id).join(','), 's3')
  assert.equal(view.total, 3)
  assert.equal(view.ids.join(','), 's2,s1,s3')
  assert.equal(view.groups[0].sessions[1].mark, 'ongoing')
  assert.equal(view.groups[0].sessions[1].title, 'API one')
})

test('the pinned view skips archived, blank and subagent rows and ends ungrouped', () => {
  const { module } = loadClient()
  const { buildPinnedView } = module.__test
  const items = [workspace('w1', 'one', ['a', 'b', 'c', 'd'])]
  const sessions = {
    a: { id: 'a', displayTitle: 'A', updatedAt: PIN_NOW, running: false },
    b: { id: 'b', displayTitle: 'B', updatedAt: PIN_NOW, running: false },
    c: { id: 'c', displayTitle: '', updatedAt: PIN_NOW, running: false, blank: true },
    d: { id: 'd', displayTitle: 'D', updatedAt: 0, running: false, origin: 'subagent', parentId: 'a' },
    u: { id: 'u', displayTitle: 'U', updatedAt: PIN_NOW, running: false },
  }
  const view = buildPinnedView(['a', 'b', 'c', 'd', 'u'], items, sessions, undefined, ['b'], PIN_NOW)
  assert.equal(view.groups.map((group) => group.key).join(','), 'w1,')
  assert.equal(view.groups[0].sessions.map((session) => session.id).join(','), 'a')
  assert.equal(view.groups[1].sessions.map((session) => session.id).join(','), 'u')
  assert.equal(view.total, 2)
  // Blank and subagent rows have no ordinary row to lift; missing summaries are skipped too.
  assert.equal(buildPinnedView(['nope'], items, sessions, undefined, [], PIN_NOW).ids.length, 0)
})

test('session marks follow the shipped wait > run > finish precedence', () => {
  const { module } = loadClient()
  const { sessionMark } = module.__test
  const sessions = { s1: { running: false } }
  const statuses = new Map([
    ['s1', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['s2', { running: true }],
    ['s3', { running: false, completionUnread: true }],
    ['s4', { running: false, completionUnread: false }],
  ])
  assert.equal(sessionMark('s1', sessions.s1, statuses, new Map(), sessions), 'warning')
  assert.equal(sessionMark('s2', {}, statuses, new Map(), sessions), 'ongoing')
  assert.equal(sessionMark('s3', {}, statuses, new Map(), sessions), 'done')
  assert.equal(sessionMark('s4', {}, statuses, new Map(), sessions), undefined)
  assert.equal(sessionMark('s5', { running: true }, undefined, new Map(), sessions), 'ongoing')
})

test('the hide rules lift only the rows the pinned section actually shows', () => {
  const { module } = loadClient()
  const { hideCss } = module.__test
  assert.equal(hideCss([]), '')
  const css = hideCss(['a', 'b"c'])
  assert.ok(css.includes('[data-row-key="session:a"]'))
  assert.ok(css.includes('display:none!important'))
  assert.ok(css.includes('[data-row-key="session:b\\"c"]'))
})

test('pinned rows stay in the Workspaces tree while the Pinned section is collapsed', () => {
  const { module } = loadClient()
  const { pinnedShownIds, liftablePinnedIds } = module.__test
  const shown = (...args) => Array.from(pinnedShownIds(...args))
  const lift = (...args) => Array.from(liftablePinnedIds(...args))
  const model = {
    ids: ['s1'],
    total: 1,
    groups: [{ key: 'w1', title: 'One', count: 1, sessions: [{ id: 's1' }] }],
  }
  const items = [workspace('w1', 'One', ['s1', 's2'])]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Pinned', updatedAt: NOW, running: false },
    s2: { id: 's2', displayTitle: 'Other', updatedAt: NOW, running: false },
  }
  assert.deepEqual(shown(model, { sectionCollapsed: false, groups: {} }), ['s1'])
  assert.deepEqual(shown(model, { sectionCollapsed: true, groups: {} }), [])
  assert.deepEqual(shown(model, { sectionCollapsed: false, groups: { w1: true } }), [])
  // Section open: the pinned row leaves the tree while its group keeps another row.
  assert.deepEqual(lift(['s1'], items, sessions, [], undefined), ['s1'])
  // Section collapsed: nothing is lifted, so the tree shows its rows again.
  assert.deepEqual(lift(shown(model, { sectionCollapsed: true, groups: {} }), items, sessions, [], undefined), [])
  // A collapsed workspace group inside Pinned returns that group's rows to the tree too.
  assert.deepEqual(lift(shown(model, { sectionCollapsed: false, groups: { w1: true } }), items, sessions, [], undefined), [])
})

test('an all-pinned workspace keeps its rows in the Workspaces tree', () => {
  const { module } = loadClient()
  const { liftablePinnedIds } = module.__test
  const lift = (...args) => Array.from(liftablePinnedIds(...args))
  const only = [workspace('w1', 'Only', ['s1'])]
  const single = { s1: { id: 's1', displayTitle: 'Only', updatedAt: NOW, running: false } }
  assert.deepEqual(
    lift(['s1'], only, single, [], undefined),
    [],
    'hiding the only row would empty the workspace',
  )
  const pair = [workspace('w1', 'Pair', ['s1', 's2'])]
  const both = {
    s1: { id: 's1', displayTitle: 'Pinned', updatedAt: NOW, running: false },
    s2: { id: 's2', displayTitle: 'Archived', updatedAt: NOW, running: false },
  }
  assert.deepEqual(lift(['s1'], pair, both, ['s2'], undefined), [], 'an archived sibling is not a visible row')
  assert.deepEqual(lift(['s1'], pair, both, [], undefined), ['s1'], 'a visible sibling keeps the group non-empty')
  const origins = [workspace('w1', 'Origins', ['s1', 's2', 's3'])]
  const rows = {
    s1: { id: 's1', displayTitle: 'Pinned', updatedAt: NOW, running: false },
    s2: { id: 's2', displayTitle: 'Worker', updatedAt: NOW, running: false, origin: 'subagent' },
    s3: { id: 's3', displayTitle: '', updatedAt: NOW, running: false, blank: true },
  }
  assert.deepEqual(lift(['s1'], origins, rows, [], undefined), [], 'subagent and unselected blank rows are not rows there')
  assert.deepEqual(lift(['s1'], origins, rows, [], 's3'), ['s1'], 'the selected blank row is a visible row')
  const pinned = { id: 'u1', displayTitle: 'Pinned', updatedAt: NOW, running: false }
  assert.deepEqual(lift(['u1'], [], { u1: pinned }, [], undefined), [], 'ungrouped keeps its only row')
  assert.deepEqual(
    lift(['u1'], [], { u1: pinned, u2: { id: 'u2', displayTitle: 'Other', updatedAt: NOW, running: false } }, [], undefined),
    ['u1'],
  )
})

test('relative labels match the sidebar vocabulary', () => {
  const { module } = loadClient()
  const { relativeTime } = module.__test
  assert.equal(relativeTime(PIN_NOW, PIN_NOW), 'now')
  assert.equal(relativeTime(PIN_NOW - 5 * 60_000, PIN_NOW), '5min')
  assert.equal(relativeTime(PIN_NOW - 2 * 60 * 60_000, PIN_NOW), '2h')
  assert.equal(relativeTime(PIN_NOW - 3 * 24 * 60 * 60_000, PIN_NOW), '3d')
  assert.equal(relativeTime(0, PIN_NOW), '')
})

test('without a mounted host the pinned row stays visible in the official list', () => {
  // The hide rules are only emitted once the portal container is attached;
  // if DOM insertion ever fails, sessions must remain reachable in the tree.
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'api', ['s1', 's2'])],
    pinned: ['s1'],
    sessions: {
      s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: false },
      s2: { id: 's2', displayTitle: 'Two', updatedAt: PIN_NOW, running: false },
    },
    statuses: {},
  })
  const css = styleText(tree)
  assert.ok(!css.includes('[data-row-key="session:s1"]'))
  assert.ok(!css.includes('[data-row-key="session:s2"]'))
})

test('without a mounted host the pinned section renders inline instead of vanishing', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'api', ['s1'])],
    pinned: ['s1'],
    sessions: { s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: false } },
    statuses: {},
  })
  const fallback = nodes(tree).find((node) => node.props && node.props['data-fallback'] === 'true')
  assert.ok(fallback, 'the section falls back into the footer slot')
  assert.match(fallback.props.className, /dsws-pinned-fallback/)
  assert.ok(styleText(tree).includes('.dsws-pinned-fallback'), 'the fallback styling ships with the sheet')

  const idle = render(registrations[0].component, {
    items: [workspace('w-api', 'api', ['s1'])],
    pinned: [],
    sessions: { s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: false } },
    statuses: {},
  })
  assert.ok(
    !nodes(idle).some((node) => node.props && node.props['data-fallback'] === 'true'),
    'no fallback without pinned conversations',
  )
})

test('the rail host hides only on the rail and keeps a 2px spacer row when empty', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, { items: [], pinned: [], sessions: {}, statuses: {} })
  const css = styleText(tree)
  assert.ok(css.includes('.dsws-pinned[data-rail="true"]{display:none}'), 'collapsed rail still hides the host')
  assert.ok(
    css.includes('.dsws-pinned:empty{min-height:2px;margin-bottom:0}'),
    'an empty host still owns the native 2px spacer row now that row 3 is max-content',
  )
  assert.ok(
    !css.includes('.dsws-pinned[data-rail="true"],.dsws-pinned:empty{display:none}'),
    'the empty host must not be display:none or the spacer row collapses to 0',
  )
})

test('attachPinnedHost gates the grid cell on the template patch and falls back when refused', () => {
  let definition
  const makeEl = (tag, classes = [], parent = null) => {
    const attrs = new Map()
    const el = {
      tagName: tag,
      className: classes.join(' '),
      classList: [...classes],
      parentElement: parent,
      children: [],
      style: {
        gridTemplateRows: '',
        removeProperty(name) {
          if (name === 'grid-column') delete this.gridColumn
          else if (name === 'grid-row') delete this.gridRow
        },
      },
      get nextElementSibling() {
        if (!this.parentElement) return null
        const idx = this.parentElement.children.indexOf(this)
        return idx >= 0 && idx + 1 < this.parentElement.children.length
          ? this.parentElement.children[idx + 1]
          : null
      },
      insertBefore(child, before) {
        if (child.parentElement) {
          const oldIdx = child.parentElement.children.indexOf(child)
          if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1)
        }
        child.parentElement = this
        const idx = this.children.indexOf(before)
        if (idx >= 0) this.children.splice(idx, 0, child)
        else this.children.push(child)
      },
      remove() {
        if (!this.parentElement) return
        const idx = this.parentElement.children.indexOf(this)
        if (idx >= 0) this.parentElement.children.splice(idx, 1)
        this.parentElement = null
      },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
      setAttribute(name, value) { attrs.set(name, String(value)) },
      removeAttribute(name) { attrs.delete(name) },
    }
    if (parent) parent.children.push(el)
    return el
  }
  const body = makeEl('BODY')
  const root = makeEl('DIV', ['kB3qhq_root'], body)
  const scrollRegion = makeEl('DIV', ['kB3qhq_scrollRegion'], root)
  const scrollArea = makeEl('DIV', ['kB3qhq_scrollArea'], scrollRegion)
  const regionArea = makeEl('DIV', ['kB3qhq_regionArea'], scrollArea)
  const controls = { display: 'grid', rows: '8px 104px 12px 36px' }
  const document = {
    body,
    documentElement: { lang: 'en' },
    querySelector(sel) { return sel.includes('_regionArea') ? regionArea : null },
    createElement(tag) { return makeEl(tag.toUpperCase()) },
  }
  const window = {
    __ModuleLoader__: { load(v) { definition = v } },
    getComputedStyle(el) {
      if (el === scrollArea) {
        return { display: controls.display, overflowY: 'auto', gridTemplateRows: controls.rows }
      }
      return { display: 'flex', overflowY: 'visible' }
    },
  }
  const warnings = []
  const quiet = { warn: (...args) => { warnings.push(args.join(' ')) }, log() {}, error() {} }
  class FakeObserver {
    observe() {}
    disconnect() {}
  }
  vm.runInNewContext(source, { window, document, MutationObserver: FakeObserver, localStorage: undefined, navigator: undefined, console: quiet })
  const mod = definition.factory((name) => {
    if (name === 'react') return makeReact()
    if (name === 'react-dom') return { createPortal: (c) => c }
    throw new Error(`unexpected require: ${name}`)
  })

  const placements = []
  const handle = mod.__test.attachPinnedHost({}, true, (placed, host) => placements.push([placed, host !== undefined]))
  assert.ok(handle)
  // Row 3 resolves to 12px, so the patch is refused: the host must not claim the 2px row.
  assert.equal(handle.placed, false)
  assert.equal(handle.host.parentElement, null, 'the host stays out of the sidebar grid')
  assert.equal(handle.host.style.gridColumn, undefined, 'no grid cell is claimed without the patch')
  assert.equal(handle.host.style.gridRow, undefined)
  assert.equal(scrollArea.style.gridTemplateRows, '', 'the refused patch leaves the shell grid alone')
  assert.equal(regionArea.parentElement, scrollArea, 'the region is untouched')
  assert.equal(warnings.length, 1, 'one warning names the unsupported layout')
  assert.match(warnings[0], /not the supported layout/)

  // A shell re-render with the supported four-track grid lets the host take its row.
  controls.rows = '8px 104px 2px 36px'
  handle.sync(true)
  assert.equal(handle.placed, true)
  assert.equal(handle.host.parentElement, scrollArea)
  assert.equal(handle.host.nextElementSibling, regionArea)
  assert.equal(handle.host.style.gridColumn, '2')
  assert.equal(handle.host.style.gridRow, '3')
  assert.equal(scrollArea.style.gridTemplateRows, '8px max-content max-content max-content')
  assert.deepEqual(placements.at(-1), [true, true])
  assert.equal(warnings.length, 1, 'the warning is printed once')

  // A later five-track grid is detected on re-validation: the host leaves the grid again.
  controls.rows = '8px 104px 2px 36px 12px'
  handle.sync(true)
  assert.equal(handle.placed, false)
  assert.equal(handle.host.parentElement, null)
  assert.equal(handle.host.style.gridColumn, undefined)
  assert.equal(handle.host.style.gridRow, undefined)
  assert.equal(scrollArea.style.gridTemplateRows, '', 'the old patch is rolled back')
  assert.deepEqual(placements.at(-1), [false, true])
  assert.equal(warnings.length, 1)

  handle.dispose()
  assert.equal(handle.host.parentElement, null)
  assert.equal(scrollArea.style.gridTemplateRows, '')
})

test('attachPinnedHost flows before the region on a non-grid sidebar scroller', () => {
  let definition
  const makeEl = (tag, classes = [], parent = null) => {
    const attrs = new Map()
    const el = {
      tagName: tag,
      className: classes.join(' '),
      classList: [...classes],
      parentElement: parent,
      children: [],
      style: {
        gridTemplateRows: '',
        removeProperty(name) {
          if (name === 'grid-column') delete this.gridColumn
          else if (name === 'grid-row') delete this.gridRow
        },
      },
      get nextElementSibling() {
        if (!this.parentElement) return null
        const idx = this.parentElement.children.indexOf(this)
        return idx >= 0 && idx + 1 < this.parentElement.children.length
          ? this.parentElement.children[idx + 1]
          : null
      },
      insertBefore(child, before) {
        if (child.parentElement) {
          const oldIdx = child.parentElement.children.indexOf(child)
          if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1)
        }
        child.parentElement = this
        const idx = this.children.indexOf(before)
        if (idx >= 0) this.children.splice(idx, 0, child)
        else this.children.push(child)
      },
      remove() {
        if (!this.parentElement) return
        const idx = this.parentElement.children.indexOf(this)
        if (idx >= 0) this.parentElement.children.splice(idx, 1)
        this.parentElement = null
      },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
      setAttribute(name, value) { attrs.set(name, String(value)) },
      removeAttribute(name) { attrs.delete(name) },
    }
    if (parent) parent.children.push(el)
    return el
  }
  const body = makeEl('BODY')
  const root = makeEl('DIV', ['kB3qhq_root'], body)
  const scrollRegion = makeEl('DIV', ['kB3qhq_scrollRegion'], root)
  const scrollArea = makeEl('DIV', ['kB3qhq_scrollArea'], scrollRegion)
  const regionArea = makeEl('DIV', ['kB3qhq_regionArea'], scrollArea)
  const document = {
    body,
    documentElement: { lang: 'en' },
    querySelector(sel) { return sel.includes('_regionArea') ? regionArea : null },
    createElement(tag) { return makeEl(tag.toUpperCase()) },
  }
  const window = {
    __ModuleLoader__: { load(v) { definition = v } },
    getComputedStyle(el) {
      if (el === scrollArea) return { display: 'flex', overflowY: 'auto', gridTemplateRows: '' }
      return { display: 'flex', overflowY: 'visible' }
    },
  }
  const quiet = { warn() {}, log() {}, error() {} }
  class FakeObserver {
    observe() {}
    disconnect() {}
  }
  vm.runInNewContext(source, { window, document, MutationObserver: FakeObserver, localStorage: undefined, navigator: undefined, console: quiet })
  const mod = definition.factory((name) => {
    if (name === 'react') return makeReact()
    if (name === 'react-dom') return { createPortal: (c) => c }
    throw new Error(`unexpected require: ${name}`)
  })
  const handle = mod.__test.attachPinnedHost({}, true, () => {})
  assert.ok(handle)
  assert.equal(handle.placed, true, 'a flex scroller needs no grid cell')
  assert.equal(handle.host.parentElement, scrollArea)
  assert.equal(handle.host.nextElementSibling, regionArea)
  assert.equal(handle.host.style.gridColumn, undefined)
  assert.equal(handle.host.style.gridRow, undefined)
  assert.equal(scrollArea.style.gridTemplateRows, '')
  handle.dispose()
})

function fakeRow(key) {
  const attrs = new Map([['data-row-key', key]])
  return {
    attrs,
    getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
    setAttribute: (name, value) => {
      attrs.set(name, String(value))
    },
    removeAttribute: (name) => {
      attrs.delete(name)
    },
  }
}

test('forked rows carry a branch glyph, an indent and the parent tooltip', () => {
  const { module } = loadClient()
  const { branchRows, branchCss } = module.__test
  const rows = branchRows({
    p1: { displayTitle: 'Parent work' },
    c1: { displayTitle: 'Child (1)', parentId: 'p1' },
    c2: { displayTitle: 'Orphan (1)', parentId: 'archived-away' },
    c3: { displayTitle: 'Loop (1)', parentId: 'c3' },
    plain: { displayTitle: 'Plain' },
  })
  assert.deepEqual([...rows.keys()].sort(), ['c1', 'c2'])
  assert.match(rows.get('c1').tip, /Parent work/)
  assert.match(rows.get('c2').tip, /earlier conversation/)

  assert.equal(branchCss(new Map()), '')
  const css = branchCss(rows)
  assert.ok(css.includes('[data-row-key="session:c1"]'))
  assert.ok(css.includes('padding-inline-start'))
  assert.ok(css.includes('dsws-branch-icon'))
  assert.ok(!css.includes('session:c3'), 'a self-parented row is not a branch')
})

test('the branch tooltip lands on the row and is cleared when the fork ends', () => {
  const { module } = loadClient()
  const { branchRows, syncBranchTitles } = module.__test
  const child = fakeRow('session:c1')
  const plain = fakeRow('session:p9')
  const doc = { querySelectorAll: () => [child, plain] }

  syncBranchTitles(doc, branchRows({ p1: { displayTitle: 'Parent' }, c1: { parentId: 'p1' } }))
  assert.match(child.getAttribute('title'), /Parent/)
  assert.equal(plain.getAttribute('title'), null)

  syncBranchTitles(doc, new Map())
  assert.equal(child.getAttribute('title'), null)
})

test('the published stylesheet marks a forked conversation from the feed', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'api', ['p1', 'c1'])],
    sessions: {
      p1: { displayTitle: 'Parent', updatedAt: PIN_NOW },
      c1: { displayTitle: 'Child (1)', parentId: 'p1', updatedAt: PIN_NOW },
    },
    statuses: {},
  })
  const css = styleText(tree)
  assert.ok(css.includes('[data-row-key="session:c1"]'))
  assert.ok(css.includes('--dsws-branch-icon'))
  assert.ok(!css.includes('[data-row-key="session:p1"]::before'), 'the parent itself is not marked')
})

test('an archived pinned session is neither shown nor hidden', () => {
  const { registrations } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'api', ['s1'])],
    archived: ['s1'],
    pinned: ['s1'],
    sessions: { s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: false } },
    statuses: {},
  })
  const css = styleText(tree)
  assert.ok(!css.includes('data-row-key="session:s1"'))
})

test('notification diff is silent on first sight and fires on waiting transitions', () => {
  const { module } = loadClient()
  const { notificationEvents, notificationContent } = module.__test
  const base = { id: 's1', title: 'Book flights', workspace: 'travel', pendingKind: 'approval', running: true, completionUnread: false }
  const first = notificationEvents(new Map(), [base])
  assert.equal(first.events.length, 0)
  const same = notificationEvents(first.next, [base])
  assert.equal(same.events.length, 0)
  const changed = notificationEvents(first.next, [{ ...base, pendingKind: 'question' }])
  assert.equal(changed.events.length, 1)
  assert.equal(changed.events[0].type, 'waiting')
  const cleared = notificationEvents(changed.next, [{ ...base, pendingKind: null, running: false }])
  assert.equal(cleared.events.length, 0)
  const again = notificationEvents(cleared.next, [{ ...base, pendingKind: 'approval', running: true }])
  assert.equal(again.events.length, 1)
  const content = notificationContent(again.events[0])
  assert.match(content.title, /Book flights/)
  assert.match(content.body, /approval/i)
  assert.match(content.body, /travel/)
})

test('finished notifications fire once when a running pinned session stops unread', () => {
  const { module } = loadClient()
  const { notificationEvents } = module.__test
  const running = { id: 's1', title: 'Book flights', workspace: 'travel', pendingKind: null, running: true, completionUnread: false }
  const seen = notificationEvents(new Map(), [running])
  assert.equal(seen.events.length, 0)
  const finished = notificationEvents(seen.next, [{ ...running, running: false, completionUnread: true }])
  assert.equal(finished.events.length, 1)
  assert.equal(finished.events[0].type, 'finished')
  const repeat = notificationEvents(finished.next, [{ ...running, running: false, completionUnread: true }])
  assert.equal(repeat.events.length, 0)
  const late = { id: 's2', title: 'Late', workspace: 'travel', pendingKind: null, running: false, completionUnread: false }
  const lateSeen = notificationEvents(new Map(), [late])
  const lateFinished = notificationEvents(lateSeen.next, [{ ...late, completionUnread: true }])
  assert.equal(lateFinished.events.length, 1)
  assert.equal(lateFinished.events[0].session.id, 's2')
})

test('notification state is pruned when a session stops being pinned', () => {
  const { module } = loadClient()
  const { notificationEvents } = module.__test
  const session = { id: 's1', title: 'One', workspace: 'w', pendingKind: null, running: false, completionUnread: false }
  const first = notificationEvents(new Map(), [session])
  assert.ok(first.next.has('s1'))
  const removed = notificationEvents(first.next, [])
  assert.equal(removed.events.length, 0)
  assert.equal(removed.next.size, 0)
})

test('pinned entries carry the notification facts and workspace title', () => {
  const { module } = loadClient()
  const { buildPinnedView } = module.__test
  const statuses = new Map([['s1', { running: true, pendingInteraction: { kind: 'approval' } }]])
  const view = buildPinnedView(['s1'], pinneededItems(), pinneededSessions(), statuses, [], PIN_NOW)
  const entry = view.groups[0].sessions[0]
  assert.equal(entry.pendingKind, 'approval')
  assert.equal(entry.running, true)
  assert.equal(entry.workspace, 'api')
})

function pinneededItems() {
  return [workspace('w-api', 'api', ['s1'])]
}

function pinneededSessions() {
  return { s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: true } }
}

const ACTIVE_NOW = Date.now()

test('the active view lists running conversations across workspaces', () => {
  const { module } = loadClient()
  const { buildActiveView } = module.__test
  const items = [
    workspace('w-api', 'API', ['s1', 's2', 'idle']),
    workspace('w-web', 'Web', ['s3']),
  ]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Fixing auth', updatedAt: ACTIVE_NOW - 60_000, running: true },
    s2: { id: 's2', displayTitle: 'Deploying', updatedAt: ACTIVE_NOW, running: true },
    s3: { id: 's3', displayTitle: 'Approve plan', updatedAt: ACTIVE_NOW - 5_000, running: true },
    idle: { id: 'idle', displayTitle: 'Idle', updatedAt: ACTIVE_NOW, running: false },
    gone: { id: 'gone', displayTitle: 'Archived', updatedAt: ACTIVE_NOW, running: true },
  }
  const statuses = new Map([
    ['s1', { running: true }],
    ['s2', { running: true }],
    // Waiting work belongs to the pending rail, not this one.
    ['s3', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['idle', { running: false }],
    ['gone', { running: true }],
  ])
  const view = buildActiveView(items, sessions, statuses, ['gone'])
  assert.equal(view.total, 2)
  // Newest activity first.
  assert.equal(view.entries.map((entry) => entry.id).join(','), 's2,s1')
  assert.equal(view.entries[0].mark, 'ongoing')
  assert.equal(view.entries[0].workspace, 'API')
  assert.equal(view.entries[0].waiting, undefined)
})

test('a running subagent keeps its parent conversation in the active view', () => {
  const { module } = loadClient()
  const { buildActiveView } = module.__test
  const items = [workspace('w-api', 'API', ['p'])]
  const sessions = {
    p: { id: 'p', displayTitle: 'Parent', updatedAt: ACTIVE_NOW, running: false },
    c: { id: 'c', displayTitle: 'Researcher', updatedAt: 0, running: true, origin: 'subagent', parentId: 'p' },
    d: { id: 'd', displayTitle: 'Tester', updatedAt: 0, running: false, origin: 'subagent', parentId: 'p' },
  }
  const statuses = new Map([['c', { running: true }]])
  const view = buildActiveView(items, sessions, statuses, [])
  assert.equal(view.total, 1, 'the subagent row is not a conversation row of its own')
  assert.equal(view.entries[0].id, 'p')
  assert.equal(view.entries[0].running, true)
  assert.equal(view.entries[0].agents.length, 1)
  assert.equal(view.entries[0].agents[0].title, 'Researcher')
})

test('an ungrouped running conversation still appears in the active view', () => {
  const { module } = loadClient()
  const { buildActiveView } = module.__test
  const view = buildActiveView([], {
    u: { id: 'u', displayTitle: 'Loose', updatedAt: ACTIVE_NOW, running: true },
  }, new Map([['u', { running: true }]]), [])
  assert.equal(view.total, 1)
  assert.equal(view.entries[0].id, 'u')
  assert.equal(view.entries[0].workspace, '')
  assert.equal(view.entries[0].mark, 'ongoing')
})

test('the active view ignores an idle conversation and a stale blank row', () => {
  const { module } = loadClient()
  const { buildActiveView } = module.__test
  const view = buildActiveView([workspace('w', 'W', ['a', 'b'])], {
    a: { id: 'a', displayTitle: 'Idle', updatedAt: ACTIVE_NOW, running: false },
    b: { id: 'b', displayTitle: '', updatedAt: ACTIVE_NOW, running: false, blank: true },
  }, new Map([['a', { running: false }], ['b', { running: false }]]), [])
  assert.equal(view.total, 0)
})

test('the active rail skips conversations already lifted into pinned', () => {
  const { module } = loadClient()
  const { buildActiveView } = module.__test
  const items = [workspace('w-api', 'API', ['s1', 's3'])]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Pinned live', updatedAt: ACTIVE_NOW, running: true },
    s3: { id: 's3', displayTitle: 'Plain live', updatedAt: ACTIVE_NOW, running: true },
  }
  const statuses = new Map([
    ['s1', { running: true }],
    ['s3', { running: true }],
  ])
  const view = buildActiveView(items, sessions, statuses, [], ['s1'])
  assert.equal(view.total, 1, 'the pinned row is already on screen')
  assert.equal(view.entries[0].id, 's3')
})

test('the pending view collects approvals, plan reviews and questions oldest first', () => {
  const { module } = loadClient()
  const { buildPendingView } = module.__test
  const items = [
    workspace('w-api', 'API', ['a', 'b', 'c', 'run']),
    workspace('w-web', 'Web', ['q']),
  ]
  const sessions = {
    a: { id: 'a', displayTitle: 'Approve deploy', updatedAt: ACTIVE_NOW - 30 * 60_000, running: true },
    b: { id: 'b', displayTitle: 'Review plan', updatedAt: ACTIVE_NOW - 20 * 60_000, running: false },
    c: { id: 'c', displayTitle: 'Answer question', updatedAt: ACTIVE_NOW - 10 * 60_000, running: false },
    q: { id: 'q', displayTitle: 'Pick a folder', updatedAt: ACTIVE_NOW - 5 * 60_000, running: false },
    run: { id: 'run', displayTitle: 'Just running', updatedAt: ACTIVE_NOW, running: true },
    gone: { id: 'gone', displayTitle: 'Archived waiting', updatedAt: ACTIVE_NOW, running: false },
  }
  const statuses = new Map([
    ['a', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['b', { running: false, pendingInteraction: { kind: 'plan-review' } }],
    ['c', { running: false, pendingInteraction: { kind: 'question' } }],
    ['q', { running: false, pendingInteraction: {} }],
    ['run', { running: true }],
    ['gone', { running: false, pendingInteraction: { kind: 'approval' } }],
  ])
  const view = buildPendingView(items, sessions, statuses, ['gone'])
  assert.equal(view.total, 4)
  assert.equal(view.entries.map((entry) => entry.id).join(','), 'a,b,c,q')
  assert.equal(view.entries[0].mark, 'warning')
  assert.equal(view.entries[0].workspace, 'API')
  assert.equal(view.entries[0].pendingKind, 'approval')
  assert.equal(view.entries[3].pendingKind, 'default', 'an interaction without a kind still waits')
  // A pinned approval still needs an answer, so it stays in this rail.
  const pinnedView = buildPendingView(items, sessions, statuses, ['gone'])
  assert.ok(pinnedView.entries.some((entry) => entry.id === 'a'))
})

test('the pending rail renders the reason and opens the conversation', () => {
  const { module } = mountClient()
  const { buildPendingView, RailSection } = module.__test
  const model = buildPendingView(
    [workspace('w-api', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Deploy', updatedAt: ACTIVE_NOW - 60_000, running: true } },
    new Map([['s1', { running: true, pendingInteraction: { kind: 'approval' } }]]),
    [],
  )
  const opened = []
  const tree = RailSection({ kind: 'pending', model, openSession: (id) => opened.push(id) })
  const row = nodes(tree).find((node) => String(node.props?.className ?? '').includes('dsws-rail-row'))
  assert.ok(row, 'the waiting conversation gets a row')
  assert.ok(nodes(row).some((node) => node.props?.['data-state'] === 'warning'), 'the row carries the amber dot')
  const meta = nodes(row).find((node) => String(node.props?.className ?? '').includes('dsws-rail-meta'))
  assert.match(meta.children.join(''), /Waiting for approval/)
  assert.match(meta.children.join(''), /API/)
  const header = nodes(tree).find((node) => node.props?.className === 'dsws-rail-header')
  assert.equal(header.props['aria-label'], 'Conversations waiting for you')
  row.props.onClick()
  assert.deepEqual(opened, ['s1'])
})

test('the active section renders a row per live conversation and opens it', () => {
  const { module } = mountClient()
  const { buildActiveView, RailSection } = module.__test
  const model = buildActiveView(
    [workspace('w-api', 'API', ['s1', 's2'])],
    {
      s1: { id: 's1', displayTitle: 'Fixing auth', updatedAt: ACTIVE_NOW, running: true },
      s2: { id: 's2', displayTitle: 'Deploying docs', updatedAt: ACTIVE_NOW - 60_000, running: true },
    },
    new Map([
      ['s1', { running: true }],
      ['s2', { running: true }],
    ]),
    [],
  )
  const opened = []
  const tree = RailSection({ kind: 'active', model, openSession: (id) => opened.push(id) })
  const rows = nodes(tree).filter((node) => String(node.props?.className ?? '').includes('dsws-rail-row'))
  assert.equal(rows.length, 2)
  assert.match(rows[0].props.title, /Fixing auth/)
  assert.equal(rows[0].props.role, 'button')
  const meta = nodes(rows[0]).find((node) => String(node.props?.className ?? '').includes('dsws-rail-meta'))
  assert.match(meta.children.join(''), /API/)
  rows[1].props.onClick()
  assert.deepEqual(opened, ['s2'])
})

test('the active rail remembers its collapsed state and keeps its count', () => {
  const { module } = mountClient({
    'dsh-workspace-status/active-view/v1': JSON.stringify({ collapsed: true }),
  })
  const { buildActiveView, RailSection } = module.__test
  const model = buildActiveView(
    [workspace('w-api', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Still working', updatedAt: ACTIVE_NOW, running: true } },
    new Map([['s1', { running: true }]]),
    [],
  )
  const tree = RailSection({ kind: 'active', model, openSession() {} })
  const rows = nodes(tree).filter((node) => String(node.props?.className ?? '').includes('dsws-rail-row'))
  assert.equal(rows.length, 0, 'collapsed rows are hidden')
  const header = nodes(tree).find((node) => node.props?.className === 'dsws-rail-header')
  assert.equal(header.props['aria-expanded'], 'false')
  assert.ok(nodes(tree).some((node) => node.props?.className === 'dsws-rail-count'))
})

test('a running conversation mounts the active rail without any pins', () => {
  const { registrations, module } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'API', ['s1'])],
    pinned: [],
    sessions: { s1: { id: 's1', displayTitle: 'Live', updatedAt: ACTIVE_NOW, running: true } },
    statuses: { s1: { running: true } },
  })
  const section = nodes(tree).find((node) => node.type === module.__test.RailSection
    && node.props.kind === 'active')
  assert.ok(section, 'the active rail mounts on its own')
  assert.equal(section.props.model.total, 1)
  const fallback = nodes(tree).find((node) => node.props?.['data-fallback'] === 'true')
  assert.ok(fallback, 'the rail falls back inline when no portal host exists')
  assert.ok(styleText(tree).includes('.dsws-rail-section'), 'the rail styling ships with the sheet')
})

const RECENT_NOW = Date.now()

test('the recent view lists unread finishes inside the window, newest first', () => {
  const { module } = loadClient()
  const { buildRecentView } = module.__test
  const items = [workspace('w-api', 'API', ['a', 'b', 'c', 'd', 'e'])]
  const sessions = {
    a: { id: 'a', displayTitle: 'Fresh', updatedAt: RECENT_NOW - 60_000, running: false },
    b: { id: 'b', displayTitle: 'Older', updatedAt: RECENT_NOW - 10 * 60_000, running: false },
    c: { id: 'c', displayTitle: 'Stale', updatedAt: RECENT_NOW - 2 * 60 * 60_000, running: false },
    d: { id: 'd', displayTitle: 'Running', updatedAt: RECENT_NOW, running: true },
    e: { id: 'e', displayTitle: 'Read', updatedAt: RECENT_NOW, running: false },
  }
  const statuses = new Map([
    ['a', { completionUnread: true, running: false }],
    ['b', { completionUnread: true, running: false }],
    ['c', { completionUnread: true, running: false }],
    ['d', { completionUnread: true, running: true }],
    ['e', { completionUnread: false, running: false }],
  ])
  const view = buildRecentView(
    items, sessions, statuses, [], [],
    { running: new Set(), stoppedAt: new Map() }, RECENT_NOW,
  )
  assert.equal(view.total, 2)
  assert.equal(view.entries.map((entry) => entry.id).join(','), 'a,b')
})

test('the recent view skips pinned, archived and waiting rows', () => {
  const { module } = loadClient()
  const { buildRecentView } = module.__test
  const items = [workspace('w-api', 'API', ['s1', 's3', 's4', 's5'])]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Pinned', updatedAt: RECENT_NOW, running: false },
    s3: { id: 's3', displayTitle: 'Archived', updatedAt: RECENT_NOW, running: false },
    s4: { id: 's4', displayTitle: 'Waiting', updatedAt: RECENT_NOW, running: true },
    s5: { id: 's5', displayTitle: 'Plain', updatedAt: RECENT_NOW, running: false },
  }
  const statuses = new Map([
    ['s1', { completionUnread: true, running: false }],
    ['s3', { completionUnread: true, running: false }],
    ['s4', { completionUnread: true, running: true, pendingInteraction: { kind: 'approval' } }],
    ['s5', { completionUnread: true, running: false }],
  ])
  const view = buildRecentView(
    items, sessions, statuses, ['s3'], ['s1'],
    { running: new Set(), stoppedAt: new Map() }, RECENT_NOW,
  )
  assert.equal(view.total, 1)
  assert.equal(view.entries[0].id, 's5')
})

test('a finished parent with a running subagent stays in the active rail', () => {
  const { module } = loadClient()
  const { buildRecentView } = module.__test
  const items = [workspace('w-api', 'API', ['p'])]
  const sessions = {
    p: { id: 'p', displayTitle: 'Parent', updatedAt: RECENT_NOW, running: false },
    c: { id: 'c', displayTitle: 'Child', updatedAt: 0, running: true, origin: 'subagent', parentId: 'p' },
  }
  const statuses = new Map([
    ['p', { completionUnread: true, running: false }],
    ['c', { running: true }],
  ])
  const view = buildRecentView(
    items, sessions, statuses, [], [],
    { running: new Set(), stoppedAt: new Map() }, RECENT_NOW,
  )
  assert.equal(view.total, 0, 'running child work is not a finished conversation')
})

test('a watched finish outlives an old prompt time and stamps the observed stop', () => {
  const { module } = loadClient()
  const { buildRecentView } = module.__test
  const items = [workspace('w-api', 'API', ['s1'])]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Long run', updatedAt: RECENT_NOW - 3 * 60 * 60_000, running: false },
  }
  const statuses = new Map([['s1', { completionUnread: true, running: false }]])
  const watch = { running: new Set(), stoppedAt: new Map([['s1', RECENT_NOW - 60_000]]) }
  const view = buildRecentView(items, sessions, statuses, [], [], watch, RECENT_NOW)
  assert.equal(view.total, 1)
  assert.equal(view.entries[0].finishedAt, RECENT_NOW - 60_000)
})

test('the recent rail renders a finished row with the green dot and opens it', () => {
  const { module } = mountClient()
  const { buildRecentView, RailSection } = module.__test
  const model = buildRecentView(
    [workspace('w-api', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Deploy', updatedAt: RECENT_NOW - 60_000, running: false } },
    new Map([['s1', { completionUnread: true, running: false }]]),
    [], [],
    { running: new Set(), stoppedAt: new Map() },
    RECENT_NOW,
  )
  const opened = []
  const tree = RailSection({ kind: 'recent', model, openSession: (id) => opened.push(id) })
  const row = nodes(tree).find((node) => String(node.props?.className ?? '').includes('dsws-rail-row'))
  assert.ok(row, 'the finished conversation gets a row')
  assert.ok(nodes(row).some((node) => node.props?.['data-state'] === 'done'), 'the row carries the done dot')
  const meta = nodes(row).find((node) => String(node.props?.className ?? '').includes('dsws-rail-meta'))
  assert.match(meta.children.join(''), /Finished/)
  assert.match(meta.children.join(''), /API/)
  row.props.onClick()
  assert.deepEqual(opened, ['s1'])
})

test('the recently-done rail remembers its own collapsed state', () => {
  const { module } = mountClient({
    'dsh-workspace-status/recent-view/v1': JSON.stringify({ collapsed: true }),
  })
  const { buildRecentView, RailSection } = module.__test
  const model = buildRecentView(
    [workspace('w-api', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Done', updatedAt: RECENT_NOW - 60_000, running: false } },
    new Map([['s1', { completionUnread: true, running: false }]]),
    [], [],
    { running: new Set(), stoppedAt: new Map() },
    RECENT_NOW,
  )
  const tree = RailSection({ kind: 'recent', model, openSession() {} })
  assert.equal(nodes(tree).filter((node) => String(node.props?.className ?? '').includes('dsws-rail-row')).length, 0)
  const header = nodes(tree).find((node) => node.props?.className === 'dsws-rail-header')
  assert.equal(header.props['aria-expanded'], 'false')
  assert.equal(header.props['aria-label'], 'Recently finished conversations')
})

test('the rails render pending, then active, then recently done, then pinned', () => {
  const { registrations, module } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w-api', 'API', ['p0', 's1', 's2', 'p1'])],
    pinned: ['p1'],
    sessions: {
      p0: { id: 'p0', displayTitle: 'Approve', updatedAt: RECENT_NOW - 60_000, running: true },
      s1: { id: 's1', displayTitle: 'Live', updatedAt: RECENT_NOW, running: true },
      s2: { id: 's2', displayTitle: 'Done', updatedAt: RECENT_NOW - 60_000, running: false },
      p1: { id: 'p1', displayTitle: 'Pinned', updatedAt: RECENT_NOW, running: false },
    },
    statuses: {
      p0: { running: true, pendingInteraction: { kind: 'approval' } },
      s1: { running: true },
      s2: { completionUnread: true, running: false },
    },
  })
  const all = nodes(tree)
  const indexOf = (kind) => all.findIndex((node) => node.type === module.__test.RailSection
    && node.props.kind === kind)
  const pendingIndex = indexOf('pending')
  const activeIndex = indexOf('active')
  const recentIndex = indexOf('recent')
  const pinnedIndex = all.findIndex((node) => node.type === module.__test.PinnedSection)
  assert.ok(pendingIndex >= 0, 'the pending rail renders')
  assert.ok(activeIndex >= 0, 'the active rail renders')
  assert.ok(recentIndex >= 0, 'the recently-done rail renders')
  assert.ok(pinnedIndex >= 0, 'the pinned section renders')
  assert.ok(pendingIndex < activeIndex, 'pending attention sits above active work')
  assert.ok(activeIndex < recentIndex, 'active work sits above recently done')
  assert.ok(recentIndex < pinnedIndex, 'recently done sits above the pinned set')
})

test('the DSH 0.3 feeds rebuild the status map the marks expect', () => {
  const { module } = loadClient()
  const { deriveStatusMap } = module.__test
  const sessions = {
    run: { id: 'run', running: true, completed: false },
    wait: { id: 'wait', running: true, completed: false },
    done: { id: 'done', running: false, completed: true },
    idle: { id: 'idle', running: false },
  }
  const pending = new Map([['wait', { key: 'wait:approval', kind: 'approval', sessionId: 'wait' }]])
  const statuses = deriveStatusMap(sessions, pending)
  assert.equal(statuses.get('run').running, true)
  assert.equal(statuses.get('run').completionUnread, false)
  assert.equal(statuses.get('run').pendingInteraction, undefined)
  assert.equal(statuses.get('wait').pendingInteraction.kind, 'approval')
  assert.equal(statuses.get('done').completionUnread, true)
  assert.equal(statuses.has('idle'), true)
  assert.equal(deriveStatusMap(undefined, undefined).size, 0)
  // An interaction without a kind is still an interaction.
  assert.equal(
    deriveStatusMap({ s1: { running: false } }, new Map([['s1', { key: 'k', sessionId: 's1' }]]))
      .get('s1').pendingInteraction.kind,
    'default',
  )
})

test('a sidebar that already scrolls makes the rails flow instead of nesting a scroller', () => {
  const { module } = loadClient()
  const { scrollsWithAncestor } = module.__test
  const styles = {
    scrollArea: { overflowY: 'auto' },
    plain: { overflowY: 'visible' },
    hidden: { overflowY: 'hidden' },
  }
  const stylesheet = (element) => styles[element.name]
  const label = (name, parent = null) => ({ name, parentElement: parent })
  const scrollArea = label('scrollArea')
  const pinned = label('pinned', scrollArea)
  assert.equal(scrollsWithAncestor(pinned, stylesheet), true)
  const plain = label('plain', label('hidden'))
  assert.equal(scrollsWithAncestor(label('host', plain), stylesheet), false)
  assert.equal(scrollsWithAncestor(null, stylesheet), false)
})

test('pinned rows name live work, the reason it waits and running agents', () => {
  const { module } = loadClient()
  const { buildPinnedView, pinnedStateText, pinnedStateTitle, groupStateCounts } = module.__test
  const items = [workspace('w1', 'api', ['run', 'wait', 'done', 'idle'])]
  const sessions = {
    run: { id: 'run', displayTitle: 'Runner', updatedAt: PIN_NOW, running: true },
    wait: { id: 'wait', displayTitle: 'Waiting', updatedAt: PIN_NOW, running: true },
    done: { id: 'done', displayTitle: 'Done', updatedAt: PIN_NOW, running: false },
    idle: { id: 'idle', displayTitle: 'Idle', updatedAt: PIN_NOW, running: false },
    child: {
      id: 'child', displayTitle: 'Helper', updatedAt: 0, running: true,
      origin: 'subagent', parentId: 'run',
    },
  }
  const statuses = new Map([
    ['run', { running: true }],
    ['wait', { running: true, pendingInteraction: { kind: 'question' } }],
    ['done', { running: false, completionUnread: true }],
    ['idle', { running: false }],
  ])
  const view = buildPinnedView(['run', 'wait', 'done', 'idle'], items, sessions, statuses, [], PIN_NOW)
  const [run, wait, done, idle] = view.groups[0].sessions
  assert.equal(run.agents.length, 1)
  assert.equal(run.agents[0].title, 'Helper')
  assert.equal(pinnedStateText(run), '1 agent')
  assert.equal(pinnedStateTitle(run), '1 agent · Agents: Helper')
  assert.equal(pinnedStateText(wait), 'Question')
  assert.equal(pinnedStateText(done), 'Finished')
  assert.equal(pinnedStateText(idle), '')
  const counts = groupStateCounts(view.groups[0])
  assert.equal(counts.waiting, 1)
  assert.equal(counts.running, 1)
  assert.equal(counts.done, 1)
})

test('the selected conversation is highlighted without the legacy retainedBy hint', () => {
  const { module } = loadClient()
  const { buildPinnedView } = module.__test
  const view = buildPinnedView(
    ['s1', 's2'],
    [workspace('w1', 'api', ['s1', 's2'])],
    {
      s1: { id: 's1', displayTitle: 'One', updatedAt: PIN_NOW, running: false },
      s2: { id: 's2', displayTitle: 'Two', updatedAt: PIN_NOW, running: false },
    },
    undefined, [], PIN_NOW, 's2',
  )
  assert.equal(view.groups[0].sessions[0].current, false)
  assert.equal(view.groups[0].sessions[1].current, true)
  assert.equal(view.groups[0].containsCurrent, true)
})

test('without the status snapshot the pinned section still shows live states', () => {
  const { registrations, module } = mountClient()
  const tree = render(registrations[0].component, {
    items: [workspace('w1', 'api', ['run', 'wait', 'done'])],
    pinned: ['run', 'wait', 'done'],
    sessions: {
      run: { id: 'run', displayTitle: 'Runner', updatedAt: PIN_NOW, running: true },
      wait: { id: 'wait', displayTitle: 'Waiting', updatedAt: PIN_NOW, running: true },
      done: { id: 'done', displayTitle: 'Done', updatedAt: PIN_NOW, running: false, completed: true },
    },
    statuses: null,
    pending: { wait: { kind: 'plan-review' } },
    current: 'run',
  })
  const model = nodes(tree).find((node) => node.type === module.__test.PinnedSection).props.model
  const byId = model.groups[0].sessions
  assert.equal(byId[0].mark, 'ongoing')
  assert.equal(byId[0].current, true)
  assert.equal(byId[1].mark, 'warning')
  assert.equal(byId[1].pendingKind, 'plan-review')
  assert.equal(byId[2].mark, 'done')
  // The workspace row aggregates the same derived facts.
  assert.match(srText(tree), /1 waiting for you/)
  assert.match(srText(tree), /1 running/)
  assert.match(srText(tree), /1 recently finished/)
  // The rail host can flow inside a shell that already scrolls.
  assert.ok(styleText(tree).includes('[data-scroll="outer"]'))
})

test('the pinned section prints status text and group flags for live work', () => {
  const { module } = loadClient()
  const { PinnedSection, buildPinnedView } = module.__test
  const items = [workspace('w1', 'api', ['run', 'wait'])]
  const sessions = {
    run: { id: 'run', displayTitle: 'Runner', updatedAt: PIN_NOW, running: true },
    wait: { id: 'wait', displayTitle: 'Waiting', updatedAt: PIN_NOW, running: true },
  }
  const statuses = new Map([
    ['run', { running: true }],
    ['wait', { running: true, pendingInteraction: { kind: 'approval' } }],
  ])
  const model = buildPinnedView(['run', 'wait'], items, sessions, statuses, [], PIN_NOW)
  const tree = PinnedSection({ model, openSession() {}, unpinSession() {} })
  const labels = nodes(tree)
    .filter((node) => node.props?.className === 'dsws-pinned-status')
    .map((node) => node.children.join(''))
  assert.deepEqual(labels, ['Running', 'Approval'])
  const flags = nodes(tree)
    .filter((node) => node.props?.className === 'dsws-pinned-group-flag')
    .map((node) => node.props['data-tone'])
  assert.deepEqual(flags.sort(), ['ongoing', 'warning'])
  const segments = nodes(tree)
    .filter((node) => node.props?.className === 'dsws-statusbar-seg')
    .map((node) => node.children.join(''))
  assert.ok(segments.some((text) => /1 waiting for you/.test(text)))
  assert.ok(segments.some((text) => /1 running/.test(text)))
  // Collapsing the group keeps the flags: they are the only live signal then.
  const header = nodes(tree).find((node) => node.props?.className === 'dsws-pinned-group-head')
  assert.equal(header.props['aria-expanded'], 'true')
  assert.match(header.props['aria-label'], /1 waiting for you/)
  assert.match(header.props['aria-label'], /1 running/)
  const rowTitles = nodes(tree)
    .filter((node) => node.props?.className === 'dsws-pinned-row')
    .map((node) => node.props.title)
  assert.ok(rowTitles.some((title) => /Runner · Running/.test(title)))
  assert.ok(rowTitles.some((title) => /Waiting · Approval/.test(title)))
})

test('WorkspaceStatusHost re-keys WorkspaceStatus when standard hooks arrive asynchronously', () => {
  const { registrations, module } = mountClient()
  const hostComponent = registrations[0].component
  const first = hostComponent({
    useWorkspaces: (sel) => sel({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
    useSessions: (sel) => sel({ byId: {} }),
  })
  const second = hostComponent({
    useWorkspaces: (sel) => sel({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }),
    useSessions: (sel) => sel({ byId: {} }),
    useSessionStatus: (sel) => sel(new Map()),
  })
  assert.equal(first.type, module.__test.WorkspaceStatus)
  assert.equal(second.type, module.__test.WorkspaceStatus)
  assert.equal(first.props.key, '1100')
  assert.equal(second.props.key, '1110')
  assert.notEqual(first.props.key, second.props.key, 'changing hook presence must remount cleanly instead of violating Rules of Hooks')
})

test('computeGridTemplateRows gives the rail host a full-height row of its own', () => {
  const { module } = loadClient()
  const { computeGridTemplateRows } = module.__test
  // DSH 0.3/0.4 scrolling .scrollArea: row 3 takes the host's full content height, row 4 stays max-content.
  assert.equal(
    computeGridTemplateRows('8px 104px 2px 36px', true),
    '8px max-content max-content max-content',
  )
  // DSH 0.2.2 non-scrolling grid: row 4 stays minmax(0, 1fr).
  assert.equal(
    computeGridTemplateRows('8px 104px 4px 520px', false),
    '8px max-content max-content minmax(0, 1fr)',
  )
  // A growable minmax() row collapsed to its 2px base when the scroller had no free
  // space, which painted the rail over the Workspaces list; the override must not use it.
  assert.ok(!computeGridTemplateRows('8px 104px 2px 36px', true).includes('minmax(2px'))
  // Already wide row 3 or non-4-track grids are left untouched.
  assert.equal(computeGridTemplateRows('8px 104px 120px 520px', true), null)
  assert.equal(computeGridTemplateRows('8px 104px', true), null)
  assert.equal(computeGridTemplateRows('8px 104px 36px', true), null, '3-track grid is refused')
  assert.equal(computeGridTemplateRows('8px 104px 2px 36px 12px', true), null, '5-track grid is refused')
})

test('isSidebarCollapsed uses wide prop and falls back to ancestor _collapsed class', () => {
  const { module } = loadClient()
  const { isSidebarCollapsed } = module.__test
  const rootCollapsed = { classList: ['kB3qhq_root', 'kB3qhq_collapsed'], parentElement: null }
  const scrollRegion = { classList: ['kB3qhq_scrollRegion'], parentElement: rootCollapsed }
  const scrollArea = { classList: ['kB3qhq_scrollArea'], parentElement: scrollRegion }
  const regionArea = { classList: ['kB3qhq_regionArea'], parentElement: scrollArea }

  assert.equal(isSidebarCollapsed(regionArea, false), true)
  assert.equal(isSidebarCollapsed(regionArea, true), false)
  // Without explicit wide prop, detects _collapsed two ancestors up on .root.
  assert.equal(isSidebarCollapsed(regionArea, undefined), true)
  rootCollapsed.classList = ['kB3qhq_root']
  assert.equal(isSidebarCollapsed(regionArea, undefined), false)
})

test('attachPinnedHost handles cold-collapsed launch, expand re-layout, and clean dispose', () => {
  let definition
  const makeEl = (tag, classes = [], parent = null) => {
    const attrs = new Map()
    const el = {
      tagName: tag,
      className: classes.join(' '),
      classList: [...classes],
      parentElement: parent,
      children: [],
      style: {
        gridTemplateRows: '',
        removeProperty(name) {
          if (name === 'grid-column') delete this.gridColumn
          else if (name === 'grid-row') delete this.gridRow
        },
      },
      get nextElementSibling() {
        if (!this.parentElement) return null
        const idx = this.parentElement.children.indexOf(this)
        return idx >= 0 && idx + 1 < this.parentElement.children.length
          ? this.parentElement.children[idx + 1]
          : null
      },
      insertBefore(child, before) {
        if (child.parentElement) {
          const oldIdx = child.parentElement.children.indexOf(child)
          if (oldIdx >= 0) child.parentElement.children.splice(oldIdx, 1)
        }
        child.parentElement = this
        const idx = this.children.indexOf(before)
        if (idx >= 0) this.children.splice(idx, 0, child)
        else this.children.push(child)
      },
      remove() {
        if (!this.parentElement) return
        const idx = this.parentElement.children.indexOf(this)
        if (idx >= 0) this.parentElement.children.splice(idx, 1)
        this.parentElement = null
      },
      getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
      setAttribute(name, value) { attrs.set(name, String(value)) },
      removeAttribute(name) { attrs.delete(name) },
    }
    if (parent) parent.children.push(el)
    return el
  }

  let collapsedNow = true
  const body = makeEl('BODY')
  const root = makeEl('DIV', ['kB3qhq_root', 'kB3qhq_collapsed'], body)
  const scrollRegion = makeEl('DIV', ['kB3qhq_scrollRegion'], root)
  const scrollArea = makeEl('DIV', ['kB3qhq_scrollArea'], scrollRegion)
  const regionArea = makeEl('DIV', ['kB3qhq_regionArea'], scrollArea)

  const document = {
    body,
    documentElement: { lang: 'en' },
    querySelector(sel) { return sel.includes('_regionArea') ? regionArea : null },
    createElement(tag) { return makeEl(tag.toUpperCase()) },
  }
  const window = {
    __ModuleLoader__: { load(v) { definition = v } },
    getComputedStyle(el) {
      if (el === scrollArea) {
        return collapsedNow
          ? { display: 'flex', overflowY: 'visible', gridTemplateRows: '' }
          : { display: 'grid', overflowY: 'auto', gridTemplateRows: '8px 104px 2px 36px' }
      }
      return { display: 'flex', overflowY: 'visible' }
    },
  }
  class FakeObserver {
    observe() {}
    disconnect() {}
  }
  vm.runInNewContext(source, { window, document, MutationObserver: FakeObserver, localStorage: undefined, navigator: undefined, console })
  const mod = definition.factory((name) => {
    if (name === 'react') return makeReact()
    if (name === 'react-dom') return { createPortal: (c) => c }
    throw new Error(`unexpected require: ${name}`)
  })

  // Launch collapsed: host is hidden in rail mode, scrollArea not mutated yet.
  const handle = mod.__test.attachPinnedHost({}, false)
  assert.ok(handle)
  assert.equal(handle.host.getAttribute('data-rail'), 'true')
  assert.equal(handle.host.getAttribute('data-scroll'), null)
  assert.equal(scrollArea.style.gridTemplateRows, '')

  // Expand sidebar: host reveals, detects outer scroller, claims its own full-height row 3, keeps row 4 fluid.
  collapsedNow = false
  root.classList = ['kB3qhq_root']
  handle.sync(true)
  assert.equal(handle.host.getAttribute('data-rail'), 'false')
  assert.equal(handle.host.getAttribute('data-scroll'), 'outer')
  assert.equal(handle.host.style.gridColumn, '2')
  assert.equal(handle.host.style.gridRow, '3')
  assert.equal(scrollArea.style.gridTemplateRows, '8px max-content max-content max-content')

  // Collapse again: host hides cleanly.
  collapsedNow = true
  root.classList = ['kB3qhq_root', 'kB3qhq_collapsed']
  handle.sync(false)
  assert.equal(handle.host.getAttribute('data-rail'), 'true')

  // Dispose: restores scrollArea's inline gridTemplateRows and removes host.
  handle.dispose()
  assert.equal(scrollArea.style.gridTemplateRows, '')
  assert.equal(handle.host.parentElement, null)
})

test('side conversations are excluded from marks, rails, pinned and branch markers', () => {
  const { module } = loadClient()
  const { deriveActivity, buildPinnedView, buildPendingView, buildActiveView, buildRecentView, branchRows } = module.__test
  const items = [workspace('w1', 'API', ['s1'])]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Main', updatedAt: NOW, running: false },
    side1: { id: 'side1', displayTitle: 'Side chat', updatedAt: NOW, running: true, origin: 'side', parentId: 's1' },
    sub1: { id: 'sub1', displayTitle: 'Worker', updatedAt: 0, running: false, origin: 'subagent', parentId: 's1' },
    fork1: { id: 'fork1', displayTitle: 'Fork', updatedAt: NOW, running: false, parentId: 's1' },
  }
  const statuses = new Map([
    ['s1', { running: false, completionUnread: false }],
    ['side1', { running: true, pendingInteraction: { kind: 'approval' }, completionUnread: true }],
  ])
  const watch = { running: new Set(), stoppedAt: new Map() }

  const act = deriveActivity(items, sessions, statuses, [], NOW, watch)
  assert.equal(act.marked, 0, 'side session does not mark Ungrouped')
  assert.equal(buildPinnedView(['side1'], items, sessions, statuses, [], NOW).total, 0)
  assert.equal(buildPendingView(items, sessions, statuses, []).total, 0)
  assert.equal(buildActiveView(items, sessions, statuses, [], []).total, 0)
  assert.equal(buildRecentView(items, sessions, new Map([['side1', { running: false, completionUnread: true }]]), [], [], watch, NOW).total, 0)

  const branches = branchRows(sessions)
  assert.deepEqual([...branches.keys()], ['fork1'], 'only real forks/rewinds get branch rules, not subagents or side chats')
})

test('external subagents in subagentCatalog keep their parent marked running', () => {
  const { module } = loadClient()
  const { deriveActivity, buildActiveView, buildPinnedView } = module.__test
  const items = [workspace('w1', 'API', ['p1'])]
  const sessions = {
    p1: { id: 'p1', displayTitle: 'Parent', updatedAt: NOW, running: false },
  }
  const projections = {
    p1: {
      values: {
        subagentCatalog: [
          { id: 'ext-1', mode: 'external', label: 'External Coder', createdAt: NOW },
        ],
      },
    },
  }
  const statuses = new Map([
    ['p1', { running: false, completionUnread: false }],
    ['ext-1', { running: true }],
  ])
  const watch = { running: new Set(), stoppedAt: new Map() }

  const act = deriveActivity(items, sessions, statuses, [], NOW, watch, projections)
  assert.deepEqual([...act.running], ['w1'])

  const active = buildActiveView(items, sessions, statuses, [], [], undefined, projections)
  assert.equal(active.total, 1)
  assert.equal(active.entries[0].agents.length, 1)
  assert.equal(active.entries[0].agents[0].title, 'External Coder')

  const pinned = buildPinnedView(['p1'], items, sessions, statuses, [], NOW, undefined, projections)
  assert.equal(pinned.groups[0].sessions[0].mark, 'ongoing')
  assert.equal(pinned.groups[0].sessions[0].agents[0].title, 'External Coder')
})

test('currentRowSessionId walks up subagent and side lineage for selection highlights', () => {
  const { module } = loadClient()
  const { currentRowSessionId, buildPinnedView, buildPendingView, buildActiveView, buildRecentView } = module.__test
  const items = [workspace('w1', 'API', ['p1'])]
  const sessions = {
    p1: { id: 'p1', displayTitle: 'Parent', updatedAt: NOW, running: true, retainedBy: {} },
    sub1: { id: 'sub1', displayTitle: 'Child', updatedAt: 0, running: true, origin: 'subagent', parentId: 'p1', retainedBy: { mainView: 1 } },
  }
  assert.equal(currentRowSessionId(sessions), 'p1')
  const statuses = new Map([['p1', { running: true, pendingInteraction: { kind: 'approval' } }]])
  assert.equal(buildPinnedView(['p1'], items, sessions, statuses, [], NOW).groups[0].sessions[0].current, true)
  assert.equal(buildPendingView(items, sessions, statuses, []).entries[0].current, true)
  assert.equal(buildActiveView(items, sessions, new Map([['p1', { running: true }]]), [], []).entries[0].current, true)
  const settledSessions = {
    p1: { ...sessions.p1, running: false },
    sub1: { ...sessions.sub1, running: false },
  }
  assert.equal(
    buildRecentView(items, settledSessions, new Map([['p1', { running: false, completionUnread: true }]]), [], [], { running: new Set(), stoppedAt: new Map() }, NOW).entries[0].current,
    true,
  )
})

test('split-frame finish preserves observed stop time when completionUnread arrives after running stops', () => {
  const { module } = loadClient()
  const { deriveActivity, buildRecentView, FINISHED_WINDOW_MS } = module.__test
  const items = [workspace('w1', 'API', ['long1'])]
  const oldPromptTime = NOW - 3 * 60 * 60 * 1000
  const sessions = {
    long1: { id: 'long1', displayTitle: 'Long run', updatedAt: oldPromptTime, running: true },
  }
  const watch = { running: new Set(), stoppedAt: new Map() }

  // Frame 1: running
  deriveActivity(items, sessions, new Map([['long1', { running: true, completionUnread: false }]]), [], NOW - 5000, watch)
  assert.ok(watch.running.has('long1'))

  // Frame 2: running flips false BEFORE completionUnread arrives
  const stoppedTime = NOW - 1000
  const mid = deriveActivity(items, { long1: { ...sessions.long1, running: false } }, new Map([['long1', { running: false, completionUnread: false }]]), [], stoppedTime, watch)
  assert.equal(mid.marked, 0)
  assert.equal(watch.stoppedAt.get('long1'), stoppedTime)

  // Frame 3: completionUnread arrives 1s later
  const doneStatuses = new Map([['long1', { running: false, completionUnread: true }]])
  const after = deriveActivity(items, { long1: { ...sessions.long1, running: false } }, doneStatuses, [], NOW, watch)
  assert.deepEqual([...after.done], ['w1'])
  assert.equal(after.nextExpiryAt, stoppedTime + FINISHED_WINDOW_MS)

  const recent = buildRecentView(items, { long1: { ...sessions.long1, running: false } }, doneStatuses, [], [], watch, NOW)
  assert.equal(recent.total, 1)
  assert.equal(recent.entries[0].finishedAt, stoppedTime)
  assert.equal(recent.nextExpiryAt, stoppedTime + FINISHED_WINDOW_MS)
})

test('completionFailed renders distinct error mark, label, workspace dot and notification copy', () => {
  const { module } = loadClient()
  const { deriveActivity, rowCss, describe, buildRecentView, buildPinnedView, pinnedStateText, groupStateCounts, notificationContent } = module.__test
  const items = [workspace('w1', 'API', ['f1', 'd1'])]
  const sessions = {
    f1: { id: 'f1', displayTitle: 'Broken deploy', updatedAt: NOW - 60_000, running: false },
    d1: { id: 'd1', displayTitle: 'Good deploy', updatedAt: NOW - 60_000, running: false },
  }
  const statuses = new Map([
    ['f1', { running: false, completionUnread: true, completionFailed: true }],
    ['d1', { running: false, completionUnread: true, completionFailed: false }],
  ])
  const watch = { running: new Set(), stoppedAt: new Map() }

  // Error outranks normal done on the same workspace folder.
  const act = deriveActivity(items, sessions, statuses, [], NOW, watch)
  assert.deepEqual([...act.error], ['w1'])
  assert.deepEqual([...act.done], [])
  assert.equal(act.totals.error, 1)
  assert.equal(act.totals.done, 1)
  assert.ok(rowCss(act).includes('--dsw-alias-state-error-primary'))
  assert.match(describe(act), /1 failed/)

  const recent = buildRecentView(items, sessions, statuses, [], [], watch, NOW)
  const failedRecent = recent.entries.find((e) => e.id === 'f1')
  assert.equal(failedRecent.mark, 'error')
  assert.equal(failedRecent.failed, true)

  const pinned = buildPinnedView(['f1'], items, sessions, statuses, [], NOW)
  const entry = pinned.groups[0].sessions[0]
  assert.equal(entry.mark, 'error')
  assert.equal(entry.completionFailed, true)
  assert.equal(pinnedStateText(entry), 'Failed')
  assert.equal(groupStateCounts(pinned.groups[0]).error, 1)

  const notif = notificationContent({ type: 'finished', session: entry })
  assert.match(notif.title, /Broken deploy failed/)
  assert.match(notif.body, /Ended with an error/)
  assert.match(notif.tag, /:failed$/)
})

test('branchCss guards ::before against dropBefore drag-and-drop markers', () => {
  const { module } = loadClient()
  const { branchRows, branchCss } = module.__test
  const css = branchCss(branchRows({ p1: { displayTitle: 'P' }, c1: { displayTitle: 'C', parentId: 'p1' } }))
  assert.ok(css.includes('[data-row-key="session:c1"]:not([class*="dropBefore"])::before'))
})

test('notificationEvents duck-types cross-realm Map inputs and StarSuiteSetting drops inline borderBottom', () => {
  const { module } = loadClient()
  const { notificationEvents, StarSuiteSetting } = module.__test
  const foreignMap = { get: (id) => (id === 's1' ? { pendingKind: null, running: true, completionUnread: false } : undefined) }
  const res = notificationEvents(foreignMap, [
    { id: 's1', title: 'Job', workspace: 'API', pendingKind: null, running: false, completionUnread: true },
  ])
  assert.equal(res.events.length, 1)
  assert.equal(res.events[0].type, 'finished')

  const starTree = StarSuiteSetting()
  assert.equal(starTree.props.style.borderBottom, undefined, 'GeneralSection owns card row dividers')
})

test('PinnedSection bell toggle can turn notifications off even if permission stays default', async () => {
  let definition
  let resolvePermission
  const NotificationStub = function NotificationStub() {}
  NotificationStub.permission = 'default'
  NotificationStub.requestPermission = () => new Promise((resolve) => { resolvePermission = resolve })

  const store = new Map()
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)) },
    removeItem: (k) => { store.delete(k) },
  }
  const timers = new Map()
  let nextTimerId = 1
  const fakeSetTimeout = (fn) => {
    const id = nextTimerId++
    timers.set(id, fn)
    return id
  }
  const fakeClearTimeout = (id) => {
    timers.delete(id)
  }
  const window = { __ModuleLoader__: { load(v) { definition = v } } }
  vm.runInNewContext(source, {
    window,
    localStorage,
    Notification: NotificationStub,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    document: undefined,
    navigator: undefined,
    console,
  })

  // Stateful hook harness for a single component instance across re-renders.
  const stateSlots = []
  const refSlots = []
  let sIdx = 0
  let rIdx = 0
  const statefulReact = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity) }
    },
    useState(initial) {
      const idx = sIdx++
      if (stateSlots.length <= idx) stateSlots.push(typeof initial === 'function' ? initial() : initial)
      const setter = (next) => {
        stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next
      }
      return [stateSlots[idx], setter]
    },
    useRef(initial) {
      const idx = rIdx++
      if (refSlots.length <= idx) refSlots.push({ current: initial })
      return refSlots[idx]
    },
    useEffect() {},
    useMemo(fn) { return fn() },
  }

  const mod = definition.factory((name) => {
    if (name === 'react') return statefulReact
    if (name === 'react-dom') return { createPortal: (c) => c }
    throw new Error(`unexpected require: ${name}`)
  })

  const model = mod.__test.buildPinnedView(
    ['s1'],
    [workspace('w1', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'One', updatedAt: NOW, running: false } },
    new Map(),
    [],
    NOW,
  )
  const renderPinned = () => {
    sIdx = 0
    rIdx = 0
    return mod.__test.PinnedSection({ model, openSession() {}, unpinSession() {} })
  }

  // First click prompts for permission; concurrently toggle sound ON before prompt resolves.
  const tree1 = renderPinned()
  const tools1 = nodes(tree1).filter((n) => n.props?.className === 'dsws-pinned-tool')
  assert.equal(tools1[0].props['aria-pressed'], 'true')
  tools1[0].props.onClick()
  tools1[1].props.onClick()
  // User dismisses OS prompt -> permission stays 'default'.
  resolvePermission('default')
  await Promise.resolve()
  await Promise.resolve()

  const tree2 = renderPinned()
  const tools2 = nodes(tree2).filter((n) => n.props?.className === 'dsws-pinned-tool')
  assert.equal(tools2[0].props['aria-pressed'], 'true')
  assert.equal(tools2[1].props['aria-pressed'], 'true', 'concurrent sound toggle survives permission resolution')

  // Second click turns notifications OFF instead of trapping the user in permission === 'default'.
  tools2[0].props.onClick()
  const tree3 = renderPinned()
  const tools3 = nodes(tree3).filter((n) => n.props?.className === 'dsws-pinned-tool')
  assert.equal(tools3[0].props['aria-pressed'], 'false')
  assert.equal(JSON.parse(store.get('dsh-workspace-status/notifications/v1')).enabled, false)
  assert.equal(JSON.parse(store.get('dsh-workspace-status/notifications/v1')).sound, true)
})

test('preferences store migrates legacy notification prefs and persists updates', () => {
  const { module, store } = loadClient({
    'dsh-workspace-status/notifications/v1': JSON.stringify({ enabled: false, sound: true }),
  })
  const { readPrefs, writePrefs } = module.__test
  const migrated = readPrefs()
  assert.equal(migrated.notifyScope, 'off')
  assert.equal(migrated.notifySound, true)
  assert.equal(migrated.showStatusBar, true)
  assert.equal(migrated.recentWindowMs, 60 * 60 * 1000)

  const updated = writePrefs({ notifyScope: 'all', recentWindowMs: 4 * 60 * 60 * 1000, showFolderBadges: false })
  assert.equal(updated.notifyScope, 'all')
  assert.equal(updated.recentWindowMs, 4 * 60 * 60 * 1000)
  assert.equal(updated.showFolderBadges, false)
  assert.equal(JSON.parse(store.get('dsh-workspace-status/prefs/v1')).notifyScope, 'all')
  assert.equal(JSON.parse(store.get('dsh-workspace-status/notifications/v1')).enabled, true)
})

test('all-conversation notifications filter cleanly by scope and event triggers', () => {
  const { module } = loadClient()
  const { buildNotificationSessions, notificationEvents, filterNotificationEvents } = module.__test
  const items = [workspace('w1', 'API', ['pinned1', 'unpinned1', 'unpinned2'])]
  const sessions = {
    pinned1: { id: 'pinned1', displayTitle: 'Pinned', updatedAt: NOW, running: true },
    unpinned1: { id: 'unpinned1', displayTitle: 'Unpinned approval', updatedAt: NOW, running: true },
    unpinned2: { id: 'unpinned2', displayTitle: 'Unpinned fail', updatedAt: NOW, running: true },
  }
  const initialStatuses = new Map([
    ['pinned1', { running: true, completionUnread: false }],
    ['unpinned1', { running: true, completionUnread: false }],
    ['unpinned2', { running: true, completionUnread: false }],
  ])
  const before = buildNotificationSessions(items, sessions, initialStatuses, [], ['pinned1'])
  const seed = notificationEvents(new Map(), before)
  assert.equal(seed.events.length, 0)

  const nextStatuses = new Map([
    ['pinned1', { running: false, completionUnread: true, completionFailed: false }],
    ['unpinned1', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['unpinned2', { running: false, completionUnread: true, completionFailed: true }],
  ])
  const after = buildNotificationSessions(items, sessions, nextStatuses, [], ['pinned1'])
  const diff = notificationEvents(seed.next, after)
  assert.equal(diff.events.length, 3)

  // Scope = all: all 3 fire.
  assert.equal(filterNotificationEvents(diff.events, { notifyScope: 'all' }).length, 3)
  // Scope = pinned: only pinned1 fires.
  const pinnedOnly = filterNotificationEvents(diff.events, { notifyScope: 'pinned' })
  assert.deepEqual([...pinnedOnly.map((e) => e.session.id)], ['pinned1'])
  // Scope = off: none fire.
  assert.equal(filterNotificationEvents(diff.events, { notifyScope: 'off' }).length, 0)
  // Granular trigger filters: disable finished & failed, keep waiting.
  const waitingOnly = filterNotificationEvents(diff.events, {
    notifyScope: 'all',
    notifyWaiting: true,
    notifyFailed: false,
    notifyFinished: false,
  })
  assert.deepEqual([...waitingOnly.map((e) => e.session.id)], ['unpinned1'])
})

test('StatusBar renders All clear when idle, live count pills when busy, and scope/bell/sound controls', () => {
  const { module } = loadClient()
  const { StatusBar, DEFAULT_PREFS } = module.__test

  const idleTree = StatusBar({
    totals: { waiting: 0, running: 0, error: 0, done: 0 },
    prefs: { ...DEFAULT_PREFS, notifyScope: 'all', notifySound: false },
    permission: 'granted',
    onToggleNotifications() {},
    onCycleScope() {},
    onToggleSound() {},
  })
  assert.ok(nodes(idleTree).some((n) => n.props?.className === 'dsws-topbar-idle'))
  const scopeBtn = nodes(idleTree).find((n) => n.props?.className === 'dsws-topbar-scope')
  assert.equal(scopeBtn.children.join(''), 'All')

  let cycled = 0
  const busyTree = StatusBar({
    totals: { waiting: 1, running: 2, error: 1, done: 3 },
    prefs: { ...DEFAULT_PREFS, notifyScope: 'pinned', notifySound: true },
    permission: 'granted',
    onToggleNotifications() {},
    onCycleScope() { cycled += 1 },
    onToggleSound() {},
  })
  const pills = nodes(busyTree).filter((n) => n.props?.className === 'dsws-topbar-pill')
  assert.equal(pills.length, 4)
  const pinnedScopeBtn = nodes(busyTree).find((n) => n.props?.className === 'dsws-topbar-scope')
  assert.equal(pinnedScopeBtn.children.join(''), 'Pinned')
  pinnedScopeBtn.props.onClick()
  assert.equal(cycled, 1)
})

test('RailSection exposes pin/unpin and mark-read quick actions on rows', async () => {
  const { module } = loadClient()
  const { buildRecentView, RailSection } = module.__test
  const model = buildRecentView(
    [workspace('w1', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Done task', updatedAt: NOW - 60_000, running: false } },
    new Map([['s1', { running: false, completionUnread: true }]]),
    [], [],
    { running: new Set(), stoppedAt: new Map() },
    NOW,
  )
  const pinnedCalls = []
  const readCalls = []
  const tree = RailSection({
    kind: 'recent',
    model,
    openSession() {},
    pinSession: (id) => pinnedCalls.push(id),
    unpinSession() {},
    markRead: (id) => readCalls.push(id),
    pinnedIds: [],
  })
  const actions = nodes(tree).filter((n) => n.props?.className === 'dsws-rail-action')
  assert.equal(actions.length, 2, 'Recently done row has both mark-read and pin buttons')
  actions[0].props.onClick({ stopPropagation() {} })
  actions[1].props.onClick({ stopPropagation() {} })
  await Promise.resolve()
  assert.deepEqual(readCalls, ['s1'])
  assert.deepEqual(pinnedCalls, ['s1'])

  // Dismissed id is excluded from buildRecentView immediately.
  const afterDismiss = buildRecentView(
    [workspace('w1', 'API', ['s1'])],
    { s1: { id: 's1', displayTitle: 'Done task', updatedAt: NOW - 60_000, running: false } },
    new Map([['s1', { running: false, completionUnread: true }]]),
    [], [],
    { running: new Set(), stoppedAt: new Map() },
    NOW,
    undefined,
    undefined,
    60 * 60 * 1000,
    new Set(['s1']),
  )
  assert.equal(afterDismiss.total, 0)
})

test('configurable recentWindowMs extends or shortens the finished notice window', () => {
  const { module } = loadClient()
  const { deriveActivity, buildRecentView } = module.__test
  const items = [workspace('w1', 'API', ['s1'])]
  const twoHoursAgo = NOW - 2 * 60 * 60 * 1000
  const sessions = { s1: { id: 's1', displayTitle: 'Older finish', updatedAt: twoHoursAgo, running: false } }
  const statuses = new Map([['s1', { running: false, completionUnread: true }]])

  // Under default 1h window -> expired.
  assert.equal(deriveActivity(items, sessions, statuses, [], NOW, { running: new Set(), stoppedAt: new Map() }, undefined, 60 * 60 * 1000).marked, 0)
  // Under 4h window -> included!
  const act4h = deriveActivity(items, sessions, statuses, [], NOW, { running: new Set(), stoppedAt: new Map() }, undefined, 4 * 60 * 60 * 1000)
  assert.deepEqual([...act4h.done], ['w1'])
  const recent4h = buildRecentView(items, sessions, statuses, [], [], { running: new Set(), stoppedAt: new Map() }, NOW, undefined, undefined, 4 * 60 * 60 * 1000)
  assert.equal(recent4h.total, 1)
})

test('multi-session workspace folder badges and breakdown tooltips sync and clean up', () => {
  const { module } = loadClient()
  const { deriveActivity, rowCss, syncWorkspaceBadges } = module.__test
  const items = [
    workspace('w1', 'API', ['s1', 's2']),
    workspace('w2', 'Web', ['s3']),
  ]
  const sessions = {
    s1: { id: 's1', displayTitle: 'Wait', updatedAt: NOW, running: true },
    s2: { id: 's2', displayTitle: 'Run', updatedAt: NOW, running: true },
    s3: { id: 's3', displayTitle: 'Single', updatedAt: NOW, running: true },
  }
  const statuses = new Map([
    ['s1', { running: true, pendingInteraction: { kind: 'approval' } }],
    ['s2', { running: true }],
    ['s3', { running: true }],
  ])
  const act = deriveActivity(items, sessions, statuses, [], NOW, { running: new Set(), stoppedAt: new Map() })
  assert.equal(act.groupSummaries.get('w1').badge, '2')
  assert.match(act.groupSummaries.get('w1').tip, /1 waiting for you/)
  assert.match(act.groupSummaries.get('w1').tip, /1 running/)
  assert.equal(act.groupSummaries.get('w2').badge, '', 'single-session workspace keeps minimal dot/ring')
  assert.ok(rowCss(act, true).includes('[data-row-key="workspace:w1"][data-dsws-badge]::after'))
  assert.ok(!rowCss(act, false).includes('[data-dsws-badge]'))

  const row1 = fakeRow('workspace:w1')
  const row2 = fakeRow('workspace:w2')
  const doc = { querySelectorAll: () => [row1, row2] }
  syncWorkspaceBadges(doc, act.groupSummaries, true)
  assert.equal(row1.getAttribute('data-dsws-badge'), '2')
  assert.match(row1.getAttribute('title'), /1 waiting for you/)
  assert.equal(row2.getAttribute('data-dsws-badge'), null)
  assert.match(row2.getAttribute('title'), /1 running/)

  // Disabling cleans up all attributes.
  syncWorkspaceBadges(doc, act.groupSummaries, false)
  assert.equal(row1.getAttribute('data-dsws-badge'), null)
  assert.equal(row1.getAttribute('title'), null)
  assert.equal(row2.getAttribute('title'), null)
})

test('WorkspaceStatusSettings renders all preference controls and updates the shared store', () => {
  const { module, store } = loadClient()
  const { WorkspaceStatusSettings, readPrefs } = module.__test
  const tree = WorkspaceStatusSettings()
  const segBtns = nodes(tree).filter((n) => n.props?.className === 'dsws-settings-segbtn')
  const chips = nodes(tree).filter((n) => n.props?.className === 'dsws-settings-chip')
  const switches = nodes(tree)
    .filter((n) => typeof n.type === 'function')
    .map((n) => n.type(n.props))
    .filter((el) => el?.props?.className === 'dsws-settings-switch')
  // 3 notifyScope buttons + 4 recentWindow buttons = 7 segmented buttons.
  assert.equal(segBtns.length, 7)
  // 3 notify event chips + 4 rail chips = 7 chips.
  assert.equal(chips.length, 7)
  // sound + statusBar + folderBadges = 3 switches.
  assert.equal(switches.length, 3)

  // Click 'Pinned' scope button -> updates persisted prefs.
  const pinnedScopeBtn = segBtns.find((b) => b.children.join('') === 'Pinned')
  pinnedScopeBtn.props.onClick()
  assert.equal(readPrefs().notifyScope, 'pinned')
  assert.equal(JSON.parse(store.get('dsh-workspace-status/prefs/v1')).notifyScope, 'pinned')

  // Click '4h' recent window button -> updates persisted prefs.
  const fourHourBtn = segBtns.find((b) => b.children.join('') === '4h')
  fourHourBtn.props.onClick()
  assert.equal(readPrefs().recentWindowMs, 4 * 60 * 60 * 1000)

  // Toggle sidebar status bar switch OFF.
  switches[1].props.onClick()
  assert.equal(readPrefs().showStatusBar, false)
})
