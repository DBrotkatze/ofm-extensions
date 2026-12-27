import {
  PACKAGE_ID, VERSION, PROVIDER_IDS, PROVIDER_DETAILS, providerDescriptors, descriptorOf,
  listModels, readUsage, prepareRequest, responseEvents, clone, fail, record, safeId, safeModelId, scopedAccount,
} from './protocol.mjs'
import { bytes, digestHex, hmacBytes, hex, base64 } from './bytes.mjs'

const auth = (target, name, secret, prefix = '') => ({ target, name, secret, ...(prefix ? { prefix } : {}) })
const json = { accept: 'application/json' }
const lobsterClientVersion = '2026.9.4'
const bearer = key => [auth('header', 'authorization', key, 'Bearer ')]

export const CREDENTIAL_BINDINGS = Object.freeze({
  'hub-astudio': {
    chat: [auth('header', 'authorization', 'apiKey', 'Bearer ')],
    models: [auth('header', 'authorization', 'accessToken', 'Bearer ')],
    usage: [auth('header', 'cookie', 'sessionCookie')],
  },
  'hub-accio': {
    chat: [{ target: 'body', name: 'token', path: ['token'], secret: 'accessToken' }],
    models: [{ target: 'body', name: 'token', path: ['token'], secret: 'accessToken' }],
    usage: [auth('query', 'accessToken', 'accessToken')],
  },
  'hub-lobsterai': { chat: bearer('accessToken'), models: bearer('accessToken'), usage: bearer('accessToken') },
  'hub-magicrew': {
    chat: [auth('header', 'authorization', 'apiKey', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
    models: [auth('header', 'authorization', 'token', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
    usage: [auth('header', 'authorization', 'token', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
  },
  'hub-magicrew-intl': {
    chat: [auth('header', 'authorization', 'apiKey', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
    models: [auth('header', 'authorization', 'token', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
    usage: [auth('header', 'authorization', 'token', 'Bearer '), auth('header', 'organization-code', 'organizationCode')],
  },
  'hub-autoclaw': {
    chat: [auth('header', 'X-Authorization', 'accessToken', 'Bearer ')],
    models: [auth('header', 'X-Authorization', 'accessToken', 'Bearer ')],
    usage: [auth('header', 'Authorization', 'accessToken', 'Bearer ')],
  },
  'hub-autoclaw-cn': {
    chat: [auth('header', 'X-Authorization', 'accessToken', 'Bearer ')],
    models: [auth('header', 'X-Authorization', 'accessToken', 'Bearer ')],
    usage: [auth('header', 'Authorization', 'accessToken', 'Bearer ')],
  },
  'hub-loomy': {
    chat: [auth('header', 'authorization', 'accessToken', 'Bearer ')],
    models: [auth('header', 'token', 'accessToken')],
    usage: [auth('header', 'token', 'accessToken')],
  },
  'hub-monkeycode': {
    chat: [auth('header', 'x-api-key', 'apiKey')],
    models: [],
    usage: [auth('header', 'cookie', 'sessionCookie')],
  },
  'hub-monkeycode-intl': {
    chat: [auth('header', 'x-api-key', 'apiKey')],
    models: [],
    usage: [auth('header', 'cookie', 'sessionCookie')],
  },
  'hub-qiniu': {
    chat: [auth('header', 'authorization', 'apiKey', 'Bearer ')],
    models: [],
    usage: [auth('header', 'authorization', 'accessKey')],
  },
})

const profilesFor = () => {
  const out = {}
  for (const providerId of PROVIDER_IDS) {
    const detail = PROVIDER_DETAILS[providerId]
    const [chatOrigin, chatPath] = providerId === 'hub-astudio' ? [null, null] : endpointParts(detail.endpoints.chat)
    out[`${providerId}.chat`] = {
      providerId, origin: chatOrigin, path: chatPath, method: 'POST',
      staticHeaders: providerId === 'hub-lobsterai' ? {
        'content-type': 'application/json',
        'X-LobsterAI-Client-Capabilities': 'chat,vision,tools', 'X-LobsterAI-Client-Version': lobsterClientVersion,
        'User-Agent': `LobsterAI/${lobsterClientVersion}`,
      } : { 'content-type': 'application/json' },
      headers: {
        accept: {},
        ...(providerId === 'hub-accio' ? { utdid: {}, version: {}, appkey: {} } : {}),
        ...(providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn'
          ? { 'x-version': {}, 'x-auth-appid': {}, 'x-auth-timestamp': {}, 'x-auth-sign': {}, 'x-product': {}, 'x-request-model': {} }
          : {}),
        ...(providerId.startsWith('hub-monkeycode') ? { 'anthropic-version': {} } : {}),
      },
      credentialBindings: clone(CREDENTIAL_BINDINGS[providerId].chat),
      responseProtocol: detail.responseProtocol,
      ...(providerId === 'hub-accio' ? { queryKeys: ['sg_k'] } : {}),
      ...(providerId === 'hub-monkeycode' || providerId === 'hub-monkeycode-intl' ? { signerId: 'providers-hub.monkeycode' } : {}),
      ...(providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn' ? { signingMode: 'provider-prepared' } : {}),
    }
    if (!detail.endpoints.models.startsWith('static:')) {
      const [origin, path] = endpointParts(detail.endpoints.models)
      out[`${providerId}.models`] = {
        providerId, origin, path, method: providerId === 'hub-accio' ? 'POST' : 'GET',
        staticHeaders: providerId.startsWith('hub-magicrew') ? {
          accept: 'application/json', 'content-type': 'application/json', origin: providerId === 'hub-magicrew' ? 'https://www.letsmagic.cn' : 'https://www.magicrew.ai',
        } : providerId === 'hub-lobsterai' ? {
          ...json, 'X-LobsterAI-Client-Capabilities': 'chat,vision,tools', 'X-LobsterAI-Client-Version': lobsterClientVersion,
          'User-Agent': `LobsterAI/${lobsterClientVersion}`,
        } : json,
        credentialBindings: clone(CREDENTIAL_BINDINGS[providerId].models),
        ...(providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn' ? { signerId: 'providers-hub.autoclaw' } : {}),
      }
    }
    const [usageOrigin, usagePath] = endpointParts(detail.endpoints.usage)
    out[`${providerId}.usage`] = {
      providerId, origin: usageOrigin, path: usagePath.split('?')[0], method: 'GET',
      staticHeaders: providerId === 'hub-lobsterai' ? {
        ...json, 'X-LobsterAI-Client-Capabilities': 'chat,vision,tools', 'X-LobsterAI-Client-Version': lobsterClientVersion,
        'User-Agent': `LobsterAI/${lobsterClientVersion}`,
      } : json,
      credentialBindings: clone(CREDENTIAL_BINDINGS[providerId].usage),
      ...(providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn' ? { queryKeys: ['biz_app_id'] } : {}),
      ...(providerId === 'hub-loomy' ? { queryKeys: ['pageNo', 'pageSize', 'recordType'] } : {}),
      ...(providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn' ? { signerId: 'providers-hub.autoclaw-wallet' } : {}),
      ...(providerId === 'hub-qiniu' ? { signerId: 'providers-hub.qiniu-usage', queryKeys: ['start', 'end', 'g'] } : {}),
      ...(providerId.startsWith('hub-monkeycode') ? { credentialOptional: true } : {}),
    }
  }
  // AStudio inference base_url is supplied by the authenticated account's model config,
  // not a fixed gateway origin. The prepare step admits only HTTPS *.xf-yun.com hosts.
  out['hub-astudio.chat'] = {
    providerId: 'hub-astudio', origin: 'https://maas-api.cn-huabei-1.xf-yun.com', path: '/model-gateway/v1/chat/completions',
    originPattern: 'https://*.xf-yun.com',
    method: 'POST', staticHeaders: { 'content-type': 'application/json' },
    headers: { accept: {} },
    credentialBindings: [], responseProtocol: 'openai-chat', signerId: 'providers-hub.astudio-key',
  }
  out['hub-astudio.configs'] = {
    providerId: 'hub-astudio', origin: 'https://agent.xfyun.cn', path: '/xingchen-studio/bot/models/configs', method: 'GET',
    staticHeaders: { accept: 'application/json' },
    credentialBindings: [{ target: 'header', name: 'cookie', secret: 'sessionCookie' }],
  }
  // The regional AutoClaw signer uses the provider's public app id/key and timestamp.
  for (const providerId of ['hub-autoclaw', 'hub-autoclaw-cn']) {
    for (const operation of ['chat', 'models', 'usage']) {
      const profile = out[`${providerId}.${operation}`]
      if (profile) profile.signerId = 'providers-hub.autoclaw'
    }
  }
  // Qiniu quota requires a canonical-request HMAC, not a bearer API-key header.
  out['hub-qiniu.usage'].credentialBindings = []
  return out
}

function endpointParts(value) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password) fail('HUB_ENDPOINT_INVALID')
  return [url.origin, url.pathname]
}
export const REQUEST_PROFILES = Object.freeze(profilesFor())

function secretOf(credential, key) {
  const value = credential?.secrets?.[key] ?? credential?.[key]
  if (typeof value !== 'string' || value.length === 0 || /[\u0000-\u001f\u007f]/.test(value)) fail('HUB_CREDENTIAL_INVALID')
  return value
}
function readInput(providerId, input) {
  if (!record(input)) fail('HUB_AUTH_INPUT_INVALID')
  const schema = descriptorOf(providerId).authMethods[0].inputSchema
  const properties = schema.properties
  if (Object.keys(input).some(key => !Object.hasOwn(properties, key))) fail('HUB_AUTH_INPUT_INVALID')
  for (const key of schema.required ?? []) secretOf({ [key]: input[key] }, key)
  const result = {}
  for (const [key, value] of Object.entries(input)) {
    if (typeof value !== 'string' || value.length > 65536 || /[\u0000-\u001f\u007f]/.test(value)) fail('HUB_AUTH_INPUT_INVALID')
    result[key] = value.trim()
  }
  if (providerId === 'hub-accio' && result.region !== undefined && !['cn', 'global'].includes(result.region)) fail('HUB_AUTH_INPUT_INVALID')
  if ((providerId === 'hub-qiniu') && ((result.accessKey && !result.secretKey) || (!result.accessKey && result.secretKey))) fail('HUB_QINIU_USAGE_CREDENTIAL_PAIR_REQUIRED')
  return result
}
function accountScope(input, context, providerId) {
  return scopedAccount(providerId, input ?? {}, context ?? {})
}
function requireTransport(ports) {
  if (!record(ports) || typeof ports.requestJson !== 'function') fail('HUB_REQUEST_JSON_PORT_REQUIRED')
  if (typeof ports.withCredential !== 'function') fail('HUB_PRIVATE_CREDENTIAL_PORT_REQUIRED')
}
function planFor(providerId, operation, context) {
  const profile = REQUEST_PROFILES[`${providerId}.${operation}`]
  if (!profile) return null
  let path = profile.path
  let body
  if (providerId === 'hub-accio' && (operation === 'models' || operation === 'usage')) body = operation === 'models' ? {} : undefined
  if (providerId === 'hub-autoclaw' || providerId === 'hub-autoclaw-cn') {
    if (operation === 'usage') path += '?biz_app_id=autoclaw'
  }
  if (providerId === 'hub-loomy' && operation === 'usage') path += '?pageNo=1&pageSize=1&recordType=all'
  if (providerId === 'hub-qiniu' && operation === 'usage') {
    const now = context?.now ?? Date.now()
    const shifted = new Date(now + 8 * 3600000)
    const start = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - 8 * 3600000
    const end = Math.min(now, start + 86400000)
    path += `?start=${encodeURIComponent(new Date(start + 8 * 3600000).toISOString().replace('Z', '+08:00'))}`
      + `&end=${encodeURIComponent(new Date(end + 8 * 3600000).toISOString().replace('Z', '+08:00'))}&g=day`
  }
  return {
    requestId: context?.requestId ?? `providers-hub-${providerId}-${operation}`,
    transport: 'http', url: profile.origin + path, method: profile.method,
    ...(body === undefined ? {} : { body }),
    ...(!profile.credentialBindings.length && !profile.signerId ? {} : { credentialRef: clone(context?.credentialRef) }),
  }
}
function validateServiceInput(input, context, providerId) {
  const accountRef = accountScope(input, context, providerId)
  if (context?.signal?.aborted) fail('HUB_CANCELLED')
  if (!context?.credentialRef || typeof context.credentialRef.id !== 'string' || !Number.isSafeInteger(context.credentialRef.revision)) fail('HUB_CREDENTIAL_REFERENCE_REQUIRED')
  return accountRef
}
function unwrapResult(answer) {
  if (answer && typeof answer === 'object' && Number.isInteger(answer.status)) {
    if (answer.status >= 400) fail('HUB_UPSTREAM_REJECTED')
    return Object.hasOwn(answer, 'body') ? answer.body : answer
  }
  return answer
}
function timestampPrompt(body) {
  const textOfContent = value => typeof value === 'string' ? value : Array.isArray(value) ? value.map(item => typeof item?.text === 'string' ? item.text : '').find(Boolean) : ''
  if (typeof body?.system === 'string' && body.system) return body.system
  const instructions = Array.isArray(body?.instructions) ? body.instructions.map(textOfContent).filter(Boolean) : []
  if (instructions.length) return instructions.join('\n')
  for (const message of body?.messages ?? []) if (message?.role === 'system') return textOfContent(message.content)
  for (const message of body?.input ?? []) if (message?.role === 'developer' || message?.role === 'system') return textOfContent(message.content)
  return ''
}
function qiniuHeader(accessKey, secretKey, draft) {
  const url = new URL(draft.url)
  let canonical = `${draft.method} ${url.pathname}${url.search}\nHost: ${url.host}`
  const contentType = draft.headers?.['content-type'] ?? ''
  if (contentType) canonical += `\nContent-Type: ${contentType}`
  canonical += '\n\n'
  if (draft.body && contentType && contentType !== 'application/octet-stream') canonical += typeof draft.body === 'string' ? draft.body : new TextDecoder().decode(bytes(draft.body))
  const signature = base64(hmacBytes('sha1', secretKey, canonical)).replace(/[+/]/g, ch => ch === '+' ? '-' : '_')
  return `Qiniu ${accessKey}:${signature}`
}

const AStudioAllowedOrigins = new Set([
  'https://astronstudio-api-volces-prod.xf-yun.com',
  'https://maas-api.cn-huabei-1.xf-yun.com',
])
function aStudioBaseUrl(value) {
  let url
  try { url = new URL(value) } catch { fail('HUB_ASTUDIO_MODEL_ENDPOINT_REQUIRED') }
  if (url.protocol !== 'https:' || !/(^|\.)xf-yun\.com$/i.test(url.hostname) || url.username || url.password || url.search || url.hash) fail('HUB_ASTUDIO_ENDPOINT_DENIED')
  if (!AStudioAllowedOrigins.has(url.origin)) fail('HUB_ASTUDIO_ENDPOINT_DENIED')
  return `${url.origin}${url.pathname.replace(/\/chat\/completions\/?$/, '').replace(/\/$/, '')}`
}
function aStudioConfigsFromBody(body) {
  const raw = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : []
  const out = []
  for (const row of raw) {
    const model = typeof row?.model === 'string' ? row.model.trim() : ''
    const baseUrl = typeof row?.base_url === 'string' ? row.base_url.trim() : ''
    const apiKey = typeof row?.api_key === 'string' ? row.api_key.trim() : typeof row?.apiKey === 'string' ? row.apiKey.trim() : ''
    if (!model || !baseUrl || !apiKey) continue
    try { out.push({ model, baseUrl: aStudioBaseUrl(baseUrl), apiKey }) } catch {}
  }
  return out
}
function usageSnapshot(accountRef, usage, providerId) {
  const metric = (keys) => {
    for (const key of keys) {
      const value = usage?.[key]
      if (Number.isSafeInteger(value) && value >= 0) return value
    }
    return null
  }
  const values = providerId === 'hub-accio'
    ? { input_tokens: metric(['prompt_token_count', 'promptTokenCount']), output_tokens: metric(['candidates_token_count', 'candidatesTokenCount']), total_tokens: metric(['total_token_count', 'totalTokenCount']), reasoning_tokens: metric(['thoughts_token_count', 'thoughtsTokenCount']) }
    : providerId.startsWith('hub-monkeycode')
      ? { input_tokens: metric(['input_tokens']), output_tokens: metric(['output_tokens']), cache_read_tokens: metric(['cache_read_input_tokens']), cache_write_tokens: metric(['cache_creation_input_tokens']) }
      : { input_tokens: metric(['prompt_tokens', 'input_tokens']), output_tokens: metric(['completion_tokens', 'output_tokens']), total_tokens: metric(['total_tokens']), cache_read_tokens: usage?.prompt_tokens_details?.cached_tokens ?? null, reasoning_tokens: usage?.completion_tokens_details?.reasoning_tokens ?? null }
  const windows = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'reasoning_tokens', 'total_tokens']
    .filter(id => id !== 'total_tokens' || values[id] !== null)
    .map(id => {
      const used = values[id] ?? null
      return { id, state: used === null ? 'unknown' : 'known', unit: 'tokens', used, limit: null, remaining: null, resetsAt: null }
    })
  return {
    accountRef: clone(accountRef), fetchedAt: Date.now(), state: windows.some(row => row.state === 'known') ? 'known' : 'unknown',
    windows, plan: null, credits: null, calls: null,
  }
}
function errorCodeOf(error, fallback) {
  return typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{1,90}$/.test(error.code) ? error.code : fallback
}
async function* streamEventChunks(response) {
  if (response?.body?.[Symbol.asyncIterator]) {
    for await (const chunk of response.body) yield chunk
    return
  }
  if (response?.body?.getReader) {
    const reader = response.body.getReader()
    try { for (;;) { const step = await reader.read(); if (step.done) break; yield step.value } }
    finally { reader.releaseLock?.() }
    return
  }
  fail('HUB_STREAM_REQUIRED')
}
function isEventStream(response) {
  const contentType = String(response?.headers?.['content-type'] ?? '').toLowerCase()
  return contentType.includes('text/event-stream')
}
async function* nonStreamEvents(providerId, response) {
  const chunks = []
  for await (const chunk of streamEventChunks(response)) chunks.push(bytes(chunk))
  const total = chunks.reduce((sum, row) => sum + row.byteLength, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength }
  let payload
  try { payload = JSON.parse(new TextDecoder().decode(merged)) } catch { fail('HUB_STREAM_JSON_INVALID') }
  if (providerId === 'hub-monkeycode' || providerId === 'hub-monkeycode-intl') {
    if (payload?.type === 'message') {
      if (payload.usage) yield { type: 'usage', usage: payload.usage }
      for (const [index, block] of (payload.content ?? []).entries()) {
        if (block?.type === 'text' && block.text) yield { type: 'text', payload: { text: block.text, index } }
        if (block?.type === 'thinking' && block.thinking) yield { type: 'reasoning', payload: { text: block.thinking, index } }
      }
      yield { type: 'finish', reason: payload.stop_reason ?? 'end_turn' }
      return
    }
  }
  const choice = payload?.choices?.[0]
  const message = choice?.message ?? {}
  if (typeof message.reasoning_content === 'string' && message.reasoning_content) yield { type: 'reasoning', payload: { text: message.reasoning_content, index: 0 } }
  if (typeof message.content === 'string' && message.content) yield { type: 'text', payload: { text: message.content, index: 0 } }
  if (payload?.usage) yield { type: 'usage', usage: payload.usage }
  yield { type: 'finish', reason: choice?.finish_reason ?? 'stop' }
}
async function* toWebStreamChunks(source, signal) {
  for await (const chunk of source) {
    if (signal?.aborted) return
    yield chunk
  }
}
function sseReadable(source, signal) {
  const iterator = toWebStreamChunks(source, signal)[Symbol.asyncIterator]()
  return new ReadableStream({
    async pull(controller) {
      const step = await iterator.next()
      if (step.done) controller.close()
      else controller.enqueue(step.value)
    },
    async cancel() { await iterator.return?.() },
  })
}
function errorProjection(error, providerId) {
  const prefix = providerId.replace(/^hub-/, '').toUpperCase().replace(/-/g, '_')
  const code = errorCodeOf(error, 'UPSTREAM_ERROR')
  return { code, message: code, stage: 'request', retryable: error?.retryable === true, ...(Number.isInteger(error?.status) ? { details: { status: error.status } } : {}), ...(code.startsWith('HUB_') ? { details: { providerError: code } } : {}) }
}

export function createProvidersHubHostServices(ports) {
  requireTransport(ports)
  let closed = false
  const requestProfiles = clone(REQUEST_PROFILES)
  const aStudioEndpoints = new Map()
  const aStudioKeys = new Map()
  const accioDevices = new Map()
  const accioRoutes = new Map()
  const clock = typeof ports.clock === 'function' ? ports.clock : () => Date.now()
  const check = signal => { if (closed) fail('HUB_HOST_CLOSED'); if (signal?.aborted) fail('HUB_CANCELLED') }
  const adapter = Object.freeze({
    async begin(context) {
      check(context?.signal)
      if (!record(context) || context.packageId !== PACKAGE_ID || !PROVIDER_IDS.includes(context.providerId) || context.version !== undefined && context.version !== VERSION || context.method?.id !== 'api-key' || !safeId(context.transactionId) || typeof context.nonce !== 'string' || context.nonce.length < 16) fail('HUB_AUTH_CONTEXT_INVALID')
      const inputs = readInput(context.providerId, context.input ?? {})
      check(context.signal)
      return { state: 'completed', credential: { secrets: inputs } }
    },
    async step(context) { check(context?.signal); fail('HUB_AUTH_RESTART_REQUIRED') },
    async refresh(context) { check(context?.signal); fail('HUB_AUTH_RESTART_REQUIRED') },
  })
  const signers = Object.freeze({
    'providers-hub.monkeycode'(draft, context = {}) {
      check(context.signal)
      const credential = context.credential ?? {}
      const secret = secretOf(credential, 'signingSecret')
      let body
      try { body = JSON.parse(typeof draft.body === 'string' ? draft.body : new TextDecoder().decode(bytes(draft.body))) } catch { fail('HUB_MONKEYCODE_BODY_INVALID') }
      return { ...draft, headers: { ...draft.headers, 'X-OhMyAgent-Signature': `v1=${hex(hmacBytes('sha256', secret, timestampPrompt(body)))}` } }
    },
    'providers-hub.autoclaw'(draft, context = {}) {
      check(context.signal)
      const timestamp = String(Math.floor((context.now ?? Date.now()) / 1000))
      const signature = digestHex('md5', `100003&${timestamp}&38d2391985e2369a5fb8227d8e6cd5e5`)
      return { ...draft, headers: { ...draft.headers, 'X-Version': '2.1.1', 'X-Auth-Appid': '100003', 'X-Auth-TimeStamp': timestamp, 'X-Auth-Sign': signature, 'X-Product': 'autoclaw' } }
    },
    'providers-hub.qiniu-usage'(draft, context = {}) {
      check(context.signal)
      const credential = context.credential ?? {}
      return { ...draft, headers: { ...draft.headers, authorization: qiniuHeader(secretOf(credential, 'accessKey'), secretOf(credential, 'secretKey'), draft) } }
    },
    'providers-hub.astudio-key'(draft, context = {}) {
      check(context.signal)
      const accountId = context.accountRef?.accountId
      const key = accountId === undefined ? undefined : aStudioKeys.get(`${accountId}\n${draft.url}`)
      const fallback = context.credential?.secrets?.apiKey
      const token = key ?? fallback
      if (typeof token !== 'string' || !token) fail('HUB_CREDENTIAL_FIELD_MISSING')
      return { ...draft, headers: { ...draft.headers, authorization: `Bearer ${token}` } }
    },
  })

  function registerAStudioRoute(origin, pathname) {
    requestProfiles['hub-astudio.chat'] = {
      ...requestProfiles['hub-astudio.chat'],
      origin, path: pathname, signerId: 'providers-hub.astudio-key', credentialBindings: [],
    }
  }

  async function fetchAStudioConfigs(context, credential) {
    const cookie = credential?.secrets?.sessionCookie
    if (typeof cookie !== 'string' || !cookie) return []
    const profile = REQUEST_PROFILES['hub-astudio.configs']
    const plan = { requestId: `providers-hub-astudio-configs-${context.accountRef.accountId}`, transport: 'http', url: profile.origin + profile.path, method: 'GET', credentialRef: clone(context.credentialRef) }
    const answer = await ports.requestJson(plan, {
      credential: { secrets: { sessionCookie: cookie } }, credentialBindings: clone(profile.credentialBindings), signal: context.signal,
      timeoutMs: 15000, retry: { maxAttempts: 1 },
    })
    check(context.signal)
    return aStudioConfigsFromBody(unwrapResult(answer))
  }

  async function resolveAStudioTarget(raw, context) {
    const modelId = String(raw.modelId ?? raw.input?.model ?? '').replace(/^hub-astudio\//, '')
    const matchFor = rows => rows.find(row => row.model === modelId) ?? rows[0]
    const cached = aStudioEndpoints.get(context.accountRef.accountId)
    let rows = cached?.rows ?? [], hit = matchFor(rows)
    if (!hit || clock() - (cached?.at ?? 0) > 25 * 60000) {
      try {
        const credential = await ports.withCredential(context.accountRef, async lease => lease?.credential ?? lease, { signal: context.signal, credentialRef: clone(context.credentialRef) })
        const fresh = credential ? await fetchAStudioConfigs(context, credential) : []
        if (fresh.length) {
          rows = fresh
          aStudioEndpoints.set(context.accountRef.accountId, { rows, at: clock() })
          hit = matchFor(rows)
        }
      } catch {}
    }
    if (hit) {
      const url = new URL(`${hit.baseUrl}/chat/completions`)
      registerAStudioRoute(url.origin, url.pathname)
      aStudioKeys.set(`${context.accountRef.accountId}\n${url.href}`, hit.apiKey)
      return { endpoint: `${hit.baseUrl}/chat/completions`, apiKey: hit.apiKey }
    }
    const fallbackEndpoint = 'https://maas-api.cn-huabei-1.xf-yun.com/model-gateway/v1/chat/completions'
    registerAStudioRoute('https://maas-api.cn-huabei-1.xf-yun.com', '/model-gateway/v1/chat/completions')
    aStudioKeys.delete(`${context.accountRef.accountId}\n${fallbackEndpoint}`)
    return { endpoint: fallbackEndpoint, apiKey: null }
  }

  function accioDeviceId(context) {
    const key = context.accountRef.accountId
    if (!accioDevices.has(key)) {
      const seed = `${key}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`
      accioDevices.set(key, `accio${digestHex('sha256', seed).slice(0, 20)}`)
    }
    return accioDevices.get(key)
  }

  async function hostCallContext(providerId, raw, context) {
    const call = {
      packageId: PACKAGE_ID, providerId, accountRef: clone(raw.accountRef), signal: context.signal,
      credentialRef: clone(context.credentialRef), now: clock(), timestampSeconds: Math.floor(clock() / 1000),
    }
    if (providerId === 'hub-accio') {
      const bare = String(raw.modelId ?? '').replace(/^hub-accio\//, '')
      const metaUpstream = raw.extensions?.ofmModelMetadata?.upstreamId
      const explicit = raw.input?.modelMetadata?.upstreamId ?? metaUpstream
      if (safeModelId(explicit)) call.model = { upstreamId: explicit }
      else {
        const known = accioRoutes.get(context.accountRef.accountId)?.find(row => row[0] === bare)?.[5]
        if (known) call.model = { upstreamId: known }
      }
      call.model ??= { upstreamId: listModels(providerId, { accountRef: raw.accountRef }, context).find(row => row.id === raw.modelId || row.id === `hub-accio/${bare}`)?.upstreamId ?? bare }
      call.deviceId = accioDeviceId(context)
    }
    if (providerId === 'hub-astudio') {
      const resolved = await resolveAStudioTarget(raw, context)
      call.modelEndpoint = resolved.endpoint.slice(0, -'/chat/completions'.length)
    }
    return call
  }

  async function readCatalog(input, context, providerId, refresh = false) {
    check(context?.signal)
    const ref = validateServiceInput(input, context, providerId)
    const localOnly = providerId === 'hub-monkeycode' || providerId === 'hub-monkeycode-intl'
    if (localOnly) return listModels(providerId, { accountRef: ref }, context)
    const profile = REQUEST_PROFILES[`${providerId}.models`]
    if (!profile) return listModels(providerId, { accountRef: ref }, context)
    const plan = planFor(providerId, 'models', context)
    const fetchData = async credential => {
      check(context.signal)
      const secrets = credential?.secrets ?? credential?.credential?.secrets ?? credential
      const response = await ports.requestJson(plan, {
        credential: { secrets: providerId === 'hub-astudio' && !secrets?.accessToken && secrets?.apiKey
          ? { ...clone(secrets), accessToken: secrets.apiKey }
          : clone(secrets) },
        credentialBindings: clone(profile.credentialBindings), signal: context.signal,
        timeoutMs: 15000, retry: { maxAttempts: 1 }, ...(profile.signerId ? { signer: signers[profile.signerId] } : {}),
      })
      check(context.signal)
      return unwrapResult(response)
    }
    if (providerId === 'hub-qiniu') {
      const answer = await ports.requestJson(plan, { signal: context.signal, timeoutMs: 15000, retry: { maxAttempts: 1 } })
      return listModels(providerId, { accountRef: ref, catalogPayload: unwrapResult(answer) }, context)
    }
    const answer = await ports.withCredential(ref, fetchData, { signal: context.signal, expectedRevision: context.expectedRevision, credentialRef: clone(context.credentialRef) })
    if (providerId === 'hub-accio' && answer && typeof answer === 'object') {
      const routes = accioRoutes.get(ref.accountId) ?? []
      const groups = Array.isArray(answer?.data) ? answer.data : Array.isArray(answer) ? answer : []
      const merged = [...groups.flatMap(group => (Array.isArray(group?.modelList) ? group.modelList : []).filter(row => row?.visible === true && typeof row?.modelCode === 'string').map(row => {
        const slug = (row.modelDisplayName ?? row.modelCode).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || row.modelCode
        return [slug, row.modelDisplayName ?? slug, null, null, row.multimodal === true, row.modelCode]
      })), ...routes]
      accioRoutes.set(ref.accountId, merged.slice(0, 512))
    }
    return listModels(providerId, { accountRef: ref, catalogPayload: answer }, context)
  }
  async function readQuota(input, context, providerId) {
    check(context?.signal)
    const ref = validateServiceInput(input, context, providerId)
    const profile = REQUEST_PROFILES[`${providerId}.usage`]
    const plan = planFor(providerId, 'usage', context)
    if (!profile || !plan) return readUsage(providerId, {}, ref, context.now)
    return ports.withCredential(ref, async credential => {
      check(context.signal)
      const secrets = credential?.credential?.secrets ?? credential?.secrets ?? {}
      if (providerId.startsWith('hub-monkeycode') && !secrets.sessionCookie) return readUsage(providerId, {}, ref, context.now)
      if (providerId === 'hub-qiniu' && (!secrets.accessKey || !secrets.secretKey)) return readUsage(providerId, {}, ref, context.now)
      const response = await ports.requestJson(plan, {
        credential: { secrets: clone(secrets) }, credentialBindings: clone(profile.credentialBindings), signal: context.signal,
        timeoutMs: 15000, retry: { maxAttempts: 1 }, ...(profile.signerId ? { signer: signers[profile.signerId] } : {}),
      })
      check(context.signal)
      return readUsage(providerId, unwrapResult(response), ref, context.now)
    }, { signal: context.signal, expectedRevision: context.expectedRevision, credentialRef: clone(context.credentialRef) })
  }

  const methods = {}
  for (const providerId of PROVIDER_IDS) {
    methods[`${providerId}.models.list`] = (input, context) => readCatalog(input, context, providerId)
    methods[`${providerId}.models.refresh`] = (input, context) => readCatalog(input, context, providerId, true)
    methods[`${providerId}.usage.read`] = (input, context) => readQuota(input, context, providerId)
  }
  const providerFor = (input, context) => {
    const providerId = context?.providerId ?? input?.accountRef?.providerId
    if (!PROVIDER_IDS.includes(providerId)) fail('HUB_ACCOUNT_SCOPE_MISMATCH')
    if (input?.accountRef && context?.accountRef &&
        (input.accountRef.packageId !== context.accountRef.packageId || input.accountRef.providerId !== context.accountRef.providerId || input.accountRef.accountId !== context.accountRef.accountId)) fail('HUB_ACCOUNT_SCOPE_MISMATCH')
    return providerId
  }
  for (const [method, read] of [['models.list', readCatalog], ['models.refresh', (input, context, providerId) => readCatalog(input, context, providerId, true)], ['usage.read', readQuota]]) {
    methods[method] = (input, context) => read(input, context, providerFor(input, context))
  }

  async function* execute(raw, context) {
    let sequence = 0, response
    const signal = context.signal
    const emit = event => ({ requestId: raw.requestId, sequence: sequence++, ...event })
    try {
      check(signal)
      if (!PROVIDER_IDS.includes(context.providerId) || raw?.accountRef?.providerId !== context.providerId || context.accountRef?.providerId !== context.providerId) fail('HUB_ACCOUNT_SCOPE_MISMATCH')
      if (typeof context.transport?.requestStream !== 'function') fail('HUB_TRANSPORT_PORT_REQUIRED')
      const providerId = context.providerId
      const call = await hostCallContext(providerId, raw, context)
      const prepared = prepareRequest(providerId, { ...raw, extensions: { ...(raw.extensions ?? {}), ofmCredentialRef: context.credentialRef } }, call)
      const requestOptions = {
        signal, timeoutMs: raw.timeoutMs ?? 300000, retry: { maxAttempts: 1 },
        trustedHttpFailure: { endpointId: `${providerId}.chat`, allowText: true, classify: () => ({ code: `${providerId.toUpperCase().replace(/-/g, '_')}_HTTP_REJECTED` }) },
      }
      response = await context.transport.requestStream(prepared, requestOptions)
      yield emit({ type: 'start', payload: { providerId, modelId: raw.modelId } })
      const source = isEventStream(response) ? responseEvents(providerId, sseReadable(streamEventChunks(response), signal), { signal }) : nonStreamEvents(providerId, response)
      let terminal = null, usage = null, cancelled = null
      for await (const event of source) {
        if (event.type === 'usage') { usage = event.usage; continue }
        if (event.type === 'finish') { terminal = event; continue }
        if (event.type === 'cancelled') { cancelled = event; break }
        if (event.type === 'error') { yield emit(event); return }
        yield emit(event)
      }
      await response.completion
      if (cancelled || signal?.aborted) {
        yield emit({ type: 'cancelled', reason: cancelled?.reason ?? 'HUB_CANCELLED' })
        return
      }
      if (usage) yield emit({ type: 'usage', usage: usageSnapshot(raw.accountRef, usage, providerId) })
      if (!terminal) fail('HUB_STREAM_INCOMPLETE')
      yield emit({ type: 'finish', reason: terminal.reason })
    } catch (error) {
      if (!sequence) yield emit({ type: 'start', payload: { providerId: context.providerId } })
      if (signal?.aborted || error?.code === 'HUB_CANCELLED' || error?.code === 'CANCELLED') yield emit({ type: 'cancelled', reason: 'HUB_CANCELLED' })
      else yield emit({ type: 'error', error: errorProjection(error, context.providerId) })
    } finally {
      await Promise.resolve(response?.cancel?.()).catch(() => {})
      if (aStudioKeys.size > 128) {
        const first = aStudioKeys.keys().next().value
        aStudioKeys.delete(first)
      }
    }
  }

  const services = Object.freeze({
    read: Object.freeze({ methods: Object.freeze(methods) }),
    execute,
  })
  return Object.freeze({
    adapter,
    requestProfiles,
    credentialBindings: clone(CREDENTIAL_BINDINGS),
    providerDescriptor: clone(providerDescriptors),
    services,
    integrationStatus: Object.freeze({
      providerApi: 'ofm-provider-api/3', sourceVersion: '0.13.6', providerCount: PROVIDER_IDS.length,
      realUpstream: 'NOT_RUN', dynamicAStudioEndpoint: 'account model-config row required',
      MonkeyCodeInternational: 'static protocol reviewed; live account not verified',
    }),
    signers,
    async close() { closed = true },
  })
}
