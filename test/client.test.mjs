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

/**
 * Render the slot entry with the three standard feeds.
 * `statuses` is an object keyed by session id; missing entries mean "unknown".
 * Pass `statuses: null` to model a DSH 0.3 assembly, where the single status
 * snapshot is gone and only the Session summaries plus `pending` remain.
 */
function render(component, {
  items = [], archived = [], pinned = [], sessions = {}, statuses = {}, pending = {}, current,
}) {
  const workspaces = { items, archivedSessionIds: archived, pinnedSessionIds: pinned }
  const sessionState = { byId: sessions, current }
  const props = {
    useWorkspaces: (selector) => selector(workspaces),
    useSessions: (selector) => selector(sessionState),
    useSessionPendingInteraction: (selector) => selector(new Map(Object.entries(pending))),
  }
  if (statuses !== null) {
    const statusMap = new Map(Object.entries(statuses))
    props.useSessionStatus = (selector) => selector(statusMap)
  }
  return component(props)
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

test('the module registers the footer entry and the quiet star-suite settings link', () => {
  const { definition, module, registrations } = mountClient()
  assert.equal(definition.id, 'dsh-workspace-status')
  assert.equal(typeof definition.factory, 'function')
  assert.equal(module.name, 'workspace-status')
  assert.equal(module.inject.length, 1)
  assert.equal(module.inject[0], 'slots')
  assert.equal(registrations.length, 2)
  const footer = registrations.find((entry) => entry.spec.name === 'sidebar.footer.action')
  assert.ok(footer, 'the footer entry is registered')
  assert.equal(footer.spec.id, 'workspace-status')
  assert.equal(typeof footer.spec.order, 'number')
  const star = registrations.find((entry) => entry.spec.name === 'settings.general.item')
  assert.ok(star, 'the quiet star link registers as a settings item')
  assert.equal(star.spec.id, 'workspace-status-star')
  assert.ok(!registrations.some((entry) => entry.spec.name === 'shell.overlay'), 'no timed star popup registers on the shell overlay')
})

test('renders nothing visible when the standard hooks are absent', () => {
  const { registrations } = mountClient()
  const tree = registrations[0].component({})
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
