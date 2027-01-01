import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile, stat } from 'node:fs/promises'

const root = new URL('../', import.meta.url)

async function text(path) {
  return readFile(new URL(path, root), 'utf8')
}

async function json(path) {
  return JSON.parse(await text(path))
}

test('package.json describes one self-contained bundle', async () => {
  const pkg = await json('package.json')
  assert.equal(pkg.name, 'dsh-workspace-status')
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.main, 'index.js')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.publishConfig.access, 'public')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.equal(pkg.dsh.client.immediately, true)
  for (const id of [
    '@deepseek-ai/dsh-client-ui-sidebar',
    '@deepseek-ai/dsh-client-ui-workspace',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-client-ui-session-status',
  ]) {
    assert.ok(pkg.dsh.client.inject.includes(id), `${id} is injected`)
  }
  assert.match(pkg.dsh.compatibility.dsh, /^>=0\.4\.0-rc\.\d+ <0\.5\.0-0$/)
  assert.equal(pkg.dsh.compatibility.dsh, pkg.engines.dsh)
})

test('the published entries and export map exist', async () => {
  const pkg = await json('package.json')
  for (const [specifier, target] of Object.entries(pkg.exports)) {
    if (target.includes('*')) continue
    const info = await stat(new URL(target, root))
    assert.ok(info.isFile(), `${specifier} → ${target} resolves to a file`)
  }
  for (const entry of pkg.files) {
    if (entry.includes('*')) continue
    const info = await stat(new URL(entry, root))
    assert.ok(info.isFile() || info.isDirectory(), `${entry} exists`)
  }
})

test('the bundle patch inserts exactly this package', async () => {
  const patch = await text('cordis.patch.yml')
  assert.match(patch, /^- insert:/m)
  assert.match(patch, /^\s+- id: workspace-status$/m)
  assert.match(patch, /^\s+name: dsh-workspace-status$/m)
  assert.equal(patch.match(/- insert:/g).length, 1)
})

test('the host half is a well-formed Cordis plugin', async () => {
  const host = await import(new URL('index.js', root))
  assert.equal(host.name, 'workspace-status')
  assert.deepEqual(host.inject, ['connection', 'connection:authentication', 'webServer'])
  assert.equal(typeof host.apply, 'function')
})

test('the client half is the classic-script module envelope', async () => {
  const client = await text('client.js')
  assert.match(client, /window\.__ModuleLoader__\.load\(\{/)
  assert.match(client, /id: 'dsh-workspace-status'/)
  assert.match(client, /factory\(require\)/)
  assert.match(client, /inject: \['slots'\]/)
})

test('locale dictionaries cover the same keys', async () => {
  const en = await json('locale/en.json')
  const zh = await json('locale/zh.json')
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  assert.equal(typeof en.meta.title, 'string')
  assert.equal(typeof zh.meta.title, 'string')
  for (const key of [
    'activity.summary',
    'activity.waiting',
    'activity.running',
    'activity.done',
    'activity.unnamed',
    'activity.more',
    'activity.listSeparator',
    'pinned.title',
    'pinned.untitled',
    'pinned.unpin',
    'pinned.unpinAria',
    'pinned.sectionAria',
    'pinned.groupAria',
    'pinned.rail',
    'time.now',
    'time.minutes',
    'time.hours',
    'time.days',
    'notify.enable',
    'notify.disable',
    'notify.permissionNeeded',
    'notify.blocked',
    'notify.soundOn',
    'notify.soundOff',
    'notify.enabled.title',
    'notify.enabled.body',
    'notify.waitingReason.approval',
    'notify.waitingReason.planReview',
    'notify.waitingReason.question',
    'notify.waitingReason.default',
    'notify.waiting.title',
    'notify.waiting.body',
    'notify.finished.title',
    'notify.finished.body',
    'notify.failed.title',
    'notify.failed.body',
    'notify.dismiss',
    'star.suite',
    'summary',
    'versionTitle',
    'versionRailTitle',
    'versionCheck',
    'versionUpToDate',
    'activity.failed',
    'recent.failed',
  ]) {
    assert.equal(typeof en[key], 'string', `en.${key}`)
    assert.equal(typeof zh[key], 'string', `zh.${key}`)
  }

  // Verify exact parity with client.js built-in DICTIONARIES (excluding locale meta).
  let definition
  const clientSrc = await text('client.js')
  vm.runInNewContext(clientSrc, {
    window: { __ModuleLoader__: { load(v) { definition = v } } },
    localStorage: undefined,
    document: undefined,
    navigator: undefined,
    console,
  })
  const mod = definition.factory((name) => {
    if (name === 'react') return { createElement: () => null }
    if (name === 'react-dom') return { createPortal: (c) => c }
    throw new Error(`unexpected require: ${name}`)
  })
  const localeKeys = Object.keys(en).filter((k) => k !== 'meta').sort()
  assert.deepEqual(Object.keys(mod.__test.DICTIONARIES.en).sort(), localeKeys)
  assert.deepEqual(Object.keys(mod.__test.DICTIONARIES.zh).sort(), localeKeys)
})
