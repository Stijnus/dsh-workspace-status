import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const PACKAGE_NAME = 'dsh-workspace-status'
const VERSION_PATH = '/workspace-status/version'
const SUBJECT = { kind: 'bundle', pkg: { name: PACKAGE_NAME } }
const RAIL_SELECTOR = `[data-plugin-detail="${PACKAGE_NAME}"] [data-package-info]`

const CHECKED_AT = Date.UTC(2027, 0, 1, 14, 2)
const UP_TO_DATE = {
  name: PACKAGE_NAME,
  current: '0.5.2',
  latest: '0.5.2',
  status: 'up-to-date',
  registry: 'https://registry.npmjs.org',
  npmUrl: 'https://www.npmjs.com/package/dsh-workspace-status',
  releaseUrl: 'https://github.com/Stijnus/dsh-workspace-status/releases/latest',
  checkedAt: CHECKED_AT,
}
const UPDATE = {
  ...UP_TO_DATE,
  latest: '0.5.3',
  status: 'update-available',
  releaseUrl: 'https://github.com/Stijnus/dsh-workspace-status/releases/tag/v0.5.3',
}

/** Load client.js with a tiny hook runtime, a fake rail, and slot capture. */
async function mount({ version = UP_TO_DATE, versionFail = false } = {}) {
  let definition
  const registrations = new Map()
  const requests = []
  const portals = []
  const created = []
  const effects = []
  const cleanups = []
  const state = []
  const refs = []
  const effectStates = []
  let index = 0
  let refIndex = 0
  let effectIndex = 0

  const react = {
    Fragment: 'fragment',
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (initial) => {
      const at = index++
      if (!(at in state)) state[at] = typeof initial === 'function' ? initial() : initial
      return [state[at], (value) => {
        state[at] = typeof value === 'function' ? value(state[at]) : value
      }]
    },
    useReducer: (reducer, initial) => {
      const at = index++
      if (!(at in state)) state[at] = initial
      return [state[at], (value) => { state[at] = reducer(state[at], value) }]
    },
    useMemo: (factory) => factory(),
    useEffect: (fn, deps) => {
      const at = effectIndex++
      const previous = effectStates[at]
      const same = previous !== undefined && deps !== undefined && previous.deps !== undefined
        && previous.deps.length === deps.length
        && deps.every((dep, position) => Object.is(dep, previous.deps[position]))
      if (same) return
      effectStates[at] = { deps }
      effects.push(fn)
    },
    useRef: () => {
      const at = refIndex++
      if (!(at in refs)) refs[at] = { current: null }
      return refs[at]
    },
  }

  const aside = {
    children: [],
    append(node) { node.parent = this; this.children.push(node) },
  }
  const document = {
    documentElement: { lang: 'en' },
    querySelector: (selector) => selector === RAIL_SELECTOR ? aside : null,
    createElement: (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        className: '',
        attrs: {},
        setAttribute(name, value) { this.attrs[name] = value },
        append(child) { (this.children ??= []).push(child) },
        remove() {
          const at = this.parent?.children.indexOf(this) ?? -1
          if (at >= 0) this.parent.children.splice(at, 1)
        },
      }
      created.push(node)
      return node
    },
  }
  const reactDom = {
    createPortal: (children, container) => {
      const portal = { type: 'portal', props: {}, children, container }
      portals.push(portal)
      return portal
    },
  }

  const fetch = async (path) => {
    requests.push(path)
    if (path.startsWith(VERSION_PATH)) {
      if (versionFail) throw new Error('offline')
      return Response.json(version)
    }
    throw new Error(`Unexpected request to ${path}`)
  }

  const store = new Map()
  const localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: (key) => { store.delete(key) },
  }
  const window = {
    localStorage,
    __ModuleLoader__: { load: (value) => { definition = value } },
    addEventListener() {},
    removeEventListener() {},
  }
  vm.runInNewContext(source, {
    window,
    localStorage,
    document,
    fetch,
    Response,
    AbortController,
    ReadableStream,
    TextDecoder,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    setTimeout: () => 0,
    clearTimeout() {},
    console,
  })
  const module = definition.factory((id) => {
    if (id === 'react') return react
    if (id === 'react-dom') return reactDom
    return {}
  })
  module.apply({
    slots: {
      inject: (_name, fn) => fn(),
      register: (spec, component) => {
        registrations.set(spec.name, { spec, component })
        return () => {}
      },
    },
  })

  function expand(node) {
    if (node === null || node === undefined || typeof node !== 'object') return node
    if (Array.isArray(node)) return node.map(expand)
    if (typeof node.type === 'function') return expand(node.type(node.props))
    return {
      ...node,
      children: node.children === undefined
        ? node.children
        : Array.isArray(node.children) ? node.children.map(expand) : expand(node.children),
    }
  }
  function render(name, props) {
    index = 0
    refIndex = 0
    effectIndex = 0
    effects.length = 0
    const { component } = registrations.get(name)
    const element = component(props)
    if (element === null || element === undefined) return null
    return expand(element)
  }
  function runEffects() {
    for (const fn of [...effects]) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
    }
  }
  function runCleanups() {
    for (const cleanup of cleanups.splice(0).reverse()) cleanup()
  }
  return { registrations, requests, portals, created, aside, render, runEffects, runCleanups }
}

async function flush() {
  await new Promise((resolve) => setImmediate(resolve))
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') {
    if (node.type === 'style') return ''
    return textOf(node.children)
  }
  return ''
}

function findNode(node, predicate) {
  if (node === null || node === undefined || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findNode(child, predicate)
      if (hit !== null) return hit
    }
    return null
  }
  if (predicate(node)) return node
  return findNode(node.children, predicate)
}

/** Render the bundle-settings slot, attach the rail card, and settle its first check. */
async function mountRail(view, versionPromise = Promise.resolve()) {
  assert.equal(view.render('plugins.bundle.settings', { subject: SUBJECT }), null)
  view.runEffects()
  assert.equal(view.aside.children.length, 1, 'one rail container is appended')
  const container = view.aside.children[0]
  assert.equal(container.className, 'dsws-version-rail')
  assert.equal(container.attrs['data-plugin-version-rail'], '')
  const loading = view.render('plugins.bundle.settings', { subject: SUBJECT })
  assert.match(textOf(loading), /Latest release/)
  assert.match(textOf(loading), /Checking…/)
  view.runEffects()
  await flush()
  await versionPromise
  const tree = view.render('plugins.bundle.settings', { subject: SUBJECT })
  return { container, tree }
}

test('the bundle config slot renders the existing settings form and a summary', async () => {
  const view = await mount()
  assert.equal(view.registrations.get('plugins.bundle.config').spec.key, PACKAGE_NAME)
  assert.equal(view.registrations.get('plugins.bundle.settings').spec.id, 'workspace-status-version')

  const summary = view.render('plugins.bundle.config', { view: 'summary' })
  assert.equal(textOf(summary), 'Sidebar status marks, rails, notifications, and version status.')

  view.render('plugins.bundle.config', { view: 'page' })
  view.runEffects()
  await flush()
  const text = textOf(view.render('plugins.bundle.config', { view: 'page' }))
  assert.match(text, /Notifications/)
  assert.match(text, /Notification sound/)
  assert.match(text, /Sidebar status bar/)
  assert.match(text, /Sidebar rails/)
  assert.match(text, /Recently done window/)
  assert.match(text, /Workspace folder badges/)
  assert.doesNotMatch(text, /Latest release/, 'the version card stays in the right rail')
  assert.doesNotMatch(text, /Check again/, 'no version controls are duplicated in the main column')
})

test('version information mounts in the right rail below the native version facts', async () => {
  const view = await mount()
  const { container, tree } = await mountRail(view)
  assert.equal(view.portals.at(-1).container, container)
  const text = textOf(tree)
  assert.match(text, /Latest release/)
  assert.doesNotMatch(text, /Version information/)
  assert.match(text, /Up to date/)
  assert.match(text, /Latest version/)
  assert.match(text, /0\.5\.2/)
  assert.doesNotMatch(text, /Current version/)
  assert.match(text, /Last checked at \d{2}:\d{2}/)
  assert.equal(view.requests.filter((path) => path.startsWith(VERSION_PATH)).length, 1)
  assert.equal(view.requests.at(-1), VERSION_PATH)

  const button = findNode(tree, (node) => node.type === 'button' && node.props?.className === 'dsws-version__check')
  assert.ok(button, 'Check again button is rendered')
  button.props.onClick()
  await flush()
  await flush()
  view.render('plugins.bundle.settings', { subject: SUBJECT })
  const checks = view.requests.filter((path) => path.startsWith(VERSION_PATH))
  assert.equal(checks.length, 2)
  assert.equal(checks[1], `${VERSION_PATH}?refresh=1`)

  view.runCleanups()
  assert.equal(view.aside.children.length, 0, 'the portal container is removed on unmount')
})

test('the rail card offers the release link when a newer version exists', async () => {
  const view = await mount({ version: UPDATE })
  const { tree } = await mountRail(view)
  const text = textOf(tree)
  assert.match(text, /Update available: 0\.5\.3/)
  assert.match(text, /This copy is linked from a local folder/)
  const link = findNode(tree, (node) => node.type === 'a' && node.props?.className === 'dsws-version__link')
  assert.ok(link, 'release link is rendered')
  assert.equal(link.props.href, UPDATE.releaseUrl)
  assert.match(textOf(link), /View release/)
})

test('the rail card reports an unreachable registry with a retryable button', async () => {
  const view = await mount({ versionFail: true })
  const { tree } = await mountRail(view)
  assert.match(textOf(tree), /Couldn.t check for updates/)
  const button = findNode(tree, (node) => node.type === 'button' && node.props?.className === 'dsws-version__check')
  assert.equal(button.props.disabled, false)
})

test('the rail card reports ahead, unpublished and unknown states', async () => {
  const cases = [
    [{ ...UP_TO_DATE, current: '0.5.3', latest: '0.5.2', status: 'ahead' }, /Ahead of npm/, /Latest version/],
    [{ ...UP_TO_DATE, latest: null, status: 'unpublished' }, /Not published on npm/, null],
    [{ ...UP_TO_DATE, latest: '0.5.1', status: 'unknown' }, /Couldn.t compare versions/, /Latest version/],
  ]
  for (const [version, titlePattern, factPattern] of cases) {
    const view = await mount({ version })
    const { tree } = await mountRail(view)
    const text = textOf(tree)
    assert.match(text, titlePattern)
    if (factPattern !== null) assert.match(text, factPattern)
    else assert.doesNotMatch(text, /Latest version/)
  }
})

test('the rail card renders only for its own bundle and does not touch the rail otherwise', async () => {
  const view = await mount()
  const other = view.render('plugins.bundle.settings', { subject: { kind: 'bundle', pkg: { name: 'other-plugin' } } })
  assert.equal(other, null)
  assert.equal(view.aside.children.length, 0)
  assert.equal(view.created.length, 0)
})
