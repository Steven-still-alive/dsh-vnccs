/** Minimal ComfyUI HTTP client (native fetch, no dependencies). */
import { normalizeBaseUrl, sleep } from './util.js'

export class ComfyError extends Error {
  constructor(message, details = undefined) {
    super(message)
    this.name = 'ComfyError'
    this.details = details
  }
}

async function rawFetch(url, { timeoutMs = 10000, signal, ...init } = {}) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => { timedOut = true; controller.abort(new Error('timeout')) }, timeoutMs)
  const onOuterAbort = () => controller.abort(signal?.reason ?? new Error('已取消'))
  if (signal) {
    if (signal.aborted) { clearTimeout(timer); throw signal.reason ?? new Error('已取消') }
    signal.addEventListener('abort', onOuterAbort, { once: true })
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (error) {
    if (timedOut) throw new ComfyError(`请求超时（${timeoutMs}ms）：${url}`)
    if (signal?.aborted) throw signal.reason ?? new Error('已取消')
    throw new ComfyError(`无法连接 ${url}：${error?.cause?.code ?? error?.message ?? error}`)
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', onOuterAbort)
  }
}

async function jsonOrThrow(res, what) {
  const text = await res.text()
  let data
  try { data = JSON.parse(text) } catch {
    throw new ComfyError(`${what} 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 300)}`)
  }
  if (!res.ok) throw new ComfyError(`${what} 失败（HTTP ${res.status}）：${text.slice(0, 500)}`, data)
  return data
}

export async function getJson(base, apiPath, opts = {}) {
  const res = await rawFetch(normalizeBaseUrl(base) + apiPath, { method: 'GET', ...opts })
  return jsonOrThrow(res, apiPath)
}

/** State-changing VNCCS API call. VNCCS requires its CSRF marker header for POSTs. */
export async function postVnccsJson(base, apiPath, payload, opts = {}) {
  const res = await rawFetch(normalizeBaseUrl(base) + apiPath, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-VNCCS-CSRF': '1' },
    body: JSON.stringify(payload ?? {}),
    timeoutMs: 30000,
    ...opts,
  })
  const text = await res.text()
  let data = null
  try { data = JSON.parse(text) } catch { /* plain-text error body */ }
  if (!res.ok) {
    const err = new ComfyError(`VNCCS API ${apiPath} 失败（HTTP ${res.status}）：${data?.error ?? text.slice(0, 300)}`, data)
    err.httpStatus = res.status
    throw err
  }
  return data
}

export async function getSystemStats(base, opts = {}) {
  return getJson(base, '/system_stats', { timeoutMs: 5000, ...opts })
}

export async function getNodeDefs(base, types, opts = {}) {
  const out = {}
  await Promise.all(types.map(async (type) => {
    try {
      const data = await getJson(base, `/object_info/${encodeURIComponent(type)}`, { timeoutMs: 15000, ...opts })
      if (data && data[type]) out[type] = data[type]
    } catch { /* missing or transient; caller reports missing */ }
  }))
  return out
}

export async function getVnccsContext(base, opts = {}) {
  return getJson(base, '/vnccs/context_lists', { timeoutMs: 8000, ...opts })
}

export async function getCharacters(base, opts = {}) {
  try { return await getJson(base, '/vnccs/character_info', { timeoutMs: 8000, ...opts }) } catch { return null }
}

export async function getCharacterConfig(base, name, opts = {}) {
  return getJson(base, `/vnccs/config?name=${encodeURIComponent(name)}`, { timeoutMs: 8000, ...opts })
}

export async function getCharacterCostumes(base, name, opts = {}) {
  // /vnccs/config returns the authoritative character profile including every
  // saved costume. /vnccs/get_character_costumes only reports costumes that
  // already have generated assets, so it misses freshly registered outfits.
  try {
    const config = await getCharacterConfig(base, name, { timeoutMs: 8000, ...opts })
    if (config && typeof config.costumes === 'object' && config.costumes !== null) return Object.keys(config.costumes)
    return null
  } catch { return null }
}

export async function getQueue(base, opts = {}) {
  return getJson(base, '/queue', { timeoutMs: 10000, ...opts })
}

export async function getHistory(base, promptId, opts = {}) {
  return getJson(base, `/history/${encodeURIComponent(promptId)}`, { timeoutMs: 15000, ...opts })
}

export async function submitPrompt(base, prompt, clientId, opts = {}) {
  const res = await rawFetch(normalizeBaseUrl(base) + '/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt, client_id: clientId }),
    timeoutMs: 120000,
    ...opts,
  })
  const text = await res.text()
  let payload
  try { payload = JSON.parse(text) } catch {
    throw new ComfyError(`/prompt 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 400)}`)
  }
  if (!res.ok || payload?.error || (payload?.node_errors && Object.keys(payload.node_errors).length > 0)) {
    const lines = []
    if (payload?.error) lines.push(typeof payload.error === 'string' ? payload.error : (payload.error.message ?? JSON.stringify(payload.error)))
    for (const [nodeId, errors] of Object.entries(payload?.node_errors ?? {})) {
      for (const e of errors?.errors ?? []) lines.push(`节点 ${nodeId}(${errors.class_type ?? '?'})：${e.message ?? JSON.stringify(e)}${e.details ? ' — ' + e.details : ''}`)
    }
    throw new ComfyError(`ComfyUI 拒绝了工作流（HTTP ${res.status}）：${lines.slice(0, 6).join('；') || text.slice(0, 400)}`, payload)
  }
  if (typeof payload?.prompt_id !== 'string') throw new ComfyError('ComfyUI 没有返回 prompt_id')
  return payload
}

function entryFromQueue(queue, promptId) {
  for (const key of ['queue_running', 'queue_pending']) {
    for (const item of queue?.[key] ?? []) {
      if (Array.isArray(item) && item[1] === promptId) return { state: key === 'queue_running' ? 'running' : 'queued', item }
    }
  }
  return null
}

export function extractHistoryImages(entry) {
  const found = []
  const seen = new Set()
  const visit = (value) => {
    if (!value) return
    if (Array.isArray(value)) { for (const v of value) visit(v); return }
    if (typeof value !== 'object') return
    if (typeof value.filename === 'string' && value.filename.length > 0) {
      const key = `${value.type ?? 'output'}|${value.subfolder ?? ''}|${value.filename}`
      if (!seen.has(key)) { seen.add(key); found.push({ filename: value.filename, subfolder: value.subfolder ?? '', type: value.type ?? 'output' }) }
      return
    }
    for (const v of Object.values(value)) visit(v)
  }
  visit(entry?.outputs)
  return found
}

export function extractHistoryError(entry) {
  const status = entry?.status
  const messages = status?.messages
  if (Array.isArray(messages)) {
    for (const m of messages) {
      if (Array.isArray(m) && m[0] === 'execution_error') {
        const e = m[1] ?? {}
        return {
          type: e.exception_type,
          message: e.exception_message ?? JSON.stringify(e).slice(0, 400),
          nodeId: e.node_id,
          nodeType: e.node_type,
          traceback: Array.isArray(e.traceback) ? e.traceback.slice(-6).join('') : undefined,
        }
      }
    }
    for (const m of messages) {
      if (Array.isArray(m) && m[0] === 'execution_interrupted') return { message: '任务被中断（execution_interrupted）' }
    }
  }
  if (status?.status_str === 'error') return { message: 'ComfyUI 报告执行失败（无详细 execution_error）' }
  return null
}

/**
 * Poll /history and /queue once. Returns a normalized view of one job.
 */
export async function pollOnce(base, promptId, opts = {}) {
  let history
  try { history = await getHistory(base, promptId, opts) } catch (error) {
    if (opts.signal?.aborted) throw error
    history = null
  }
  const entry = history?.[promptId]
  if (entry) {
    const status = entry.status ?? {}
    const error = extractHistoryError(entry)
    const images = extractHistoryImages(entry)
    if (error) return { state: 'failed', error, outputs: entry.outputs ?? {}, images }
    if (status.status_str === 'success' || status.completed === true) {
      return { state: 'completed', outputs: entry.outputs ?? {}, images, status }
    }
    return { state: 'running', outputs: entry.outputs ?? {}, images, status }
  }
  let queue = null
  try { queue = await getQueue(base, opts) } catch { /* transient */ }
  const q = entryFromQueue(queue, promptId)
  if (q) return { state: q.state }
  // Not in history or queue yet: ComfyUI may not have persisted the queue entry yet.
  return { state: 'unknown' }
}

export async function fetchViewBytes(base, image, opts = {}) {
  const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? '', type: image.type ?? 'output' })
  const res = await rawFetch(`${normalizeBaseUrl(base)}/view?${query.toString()}`, { timeoutMs: 120000, ...opts })
  if (!res.ok) throw new ComfyError(`/view ${image.filename} 失败（HTTP ${res.status}）`)
  return Buffer.from(await res.arrayBuffer())
}

/**
 * Wait until a job finishes, fails or the timeout/abort fires.
 * onPoll receives ({state, elapsedSeconds, ...}) at most every poll.
 */
export async function waitForJob(base, promptId, {
  timeoutMs = 3600000,
  pollMs = 1500,
  signal,
  onPoll,
} = {}) {
  const started = Date.now()
  let lastState = ''
  for (;;) {
    if (signal?.aborted) throw signal.reason ?? new Error('已取消等待')
    let view
    try {
      view = await pollOnce(base, promptId, { timeoutMs: 20000, signal })
    } catch (error) {
      if (signal?.aborted) throw error
      view = { state: 'unknown', transientError: error?.message }
    }
    const elapsedSeconds = Math.round((Date.now() - started) / 100),
      elapsed = elapsedSeconds / 10
    const snapshot = { ...view, promptId, elapsedSeconds: elapsed }
    if (onPoll && (view.state !== lastState || elapsedSeconds % 10 === 0)) {
      lastState = view.state
      try { await onPoll(snapshot) } catch { /* progress callback must not break polling */ }
    }
    if (view.state === 'completed' || view.state === 'failed') return { ...snapshot, waitMs: Date.now() - started }
    if (Date.now() - started > timeoutMs) return { state: view.state === 'unknown' ? 'queued' : view.state, promptId, elapsedSeconds: elapsed, timedOut: true, waitMs: Date.now() - started }
    await sleep(pollMs, signal)
  }
}
