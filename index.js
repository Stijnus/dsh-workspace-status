/**
 * Host half of workspace-status.
 *
 * The Client module owns the indicator: it reads Workspace and Session state
 * through the slot's standard hooks and publishes the row rules from its own
 * component, so the Host has no service to provide and no resource to register.
 * This empty `apply` exists only to give the Loader a host-side row, exactly
 * like any other bundle that is purely a browser feature.
 */

import { readFileSync } from 'node:fs'
import { createVersionProbe } from './lib/version-check.js'

/** Loader entry name; matches the patch row in `cordis.patch.yml`. */
export const name = 'workspace-status'

/** Same-origin endpoint the Client half asks for the latest npm release. */
const VERSION_ENDPOINT = '/workspace-status/version'
const PACKAGE_NAME = 'dsh-workspace-status'
const REPOSITORY_URL = 'https://github.com/Stijnus/dsh-workspace-status'
const packageJson = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

/** Read the installed manifest on each request so a linked bump shows at once. */
function currentVersion() {
  try {
    const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
    if (typeof version === 'string' && version !== '') return version
  } catch {
    // A missing or unreadable manifest leaves the loaded version.
  }
  return packageJson.version
}

// `connection.admit()` resolves its credential verifier through the
// `connection:authentication` sub-service, so a Host that splits the two
// requires the caller to inject both names (colon form since DSH 0.4).
export const inject = ['connection', 'connection:authentication', 'webServer']

/** Register the version check route beside the purely browser feature. */
export function apply(ctx) {
  const versionProbe = createVersionProbe({
    name: PACKAGE_NAME,
    current: currentVersion,
    repository: REPOSITORY_URL,
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: VERSION_ENDPOINT,
    handler: (request, response) => serveVersion(ctx, versionProbe, request, response),
  }))
}

/**
 * Report the latest npm release beside the running version for a linked copy.
 * The probe caches a successful answer for five minutes; `?refresh=1` (Check
 * again) asks the registry again. Registry failures become a status value so
 * the Plugins page can show a retryable message instead of an HTTP error.
 */
async function serveVersion(ctx, probe, request, response) {
  const rejection = ownerRejection(ctx, request)
  if (rejection) return respond(response, rejection.status, { reason: rejection.error })
  if (request.method !== 'GET') return respond(response, 405, { reason: 'method-not-allowed' })
  const url = new URL(request.url ?? VERSION_ENDPOINT, 'http://localhost')
  try {
    return respond(response, 200, await probe(url.searchParams.get('refresh') === '1'))
  } catch {
    return respond(response, 200, {
      name: PACKAGE_NAME,
      current: currentVersion(),
      latest: null,
      status: 'unreachable',
      registry: null,
      npmUrl: `https://www.npmjs.com/package/${PACKAGE_NAME}`,
      releaseUrl: `${REPOSITORY_URL}/releases/latest`,
      checkedAt: Date.now(),
    })
  }
}

function ownerRejection(ctx, request) {
  const admission = ctx.connection.admit(request)
  if ('rejection' in admission) {
    return { status: admission.rejection, error: admission.rejection === 401 ? 'unauthorized' : 'forbidden' }
  }
  // The version route is for the owner's Plugins page only.
  if (admission.peer.principal.kind !== 'owner') return { status: 403, error: 'forbidden' }
  return null
}

function respond(response, status, payload) {
  if (response.writableEnded || response.headersSent === true) return
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  response.end(JSON.stringify(payload))
}
