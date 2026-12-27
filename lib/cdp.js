/**
 * Tiny Chrome DevTools Protocol client + headless Chrome lifecycle manager.
 * Native Node 22 WebSocket/fetch only; no Playwright/Puppeteer dependency.
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn, execFileSync } from 'node:child_process'
import { sleep } from './util.js'

export class CdpConnection {
  constructor(wsUrl, { timeoutMs = 30000 } = {}) {
    this.wsUrl = wsUrl
    this.timeoutMs = timeoutMs
    this.nextId = 1
    this.pending = new Map()
    this.listeners = new Map()
    this.closed = false
  }

  async open() {
    this.ws = new WebSocket(this.wsUrl)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('连接 Chrome CDP 超时')), this.timeoutMs)
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve() }, { once: true })
      this.ws.addEventListener('error', (event) => { clearTimeout(timer); reject(new Error(`Chrome CDP WebSocket 错误：${event?.message ?? 'unknown'}`)) }, { once: true })
    })
    this.ws.addEventListener('message', (event) => this._onMessage(event))
    this.ws.addEventListener('close', () => {
      this.closed = true
      for (const { reject, timer } of this.pending.values()) { clearTimeout(timer); reject(new Error('Chrome CDP 连接已关闭')) }
      this.pending.clear()
    })
    return this
  }

  _onMessage(event) {
    let msg
    try { msg = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')) } catch { return }
    if (msg.id !== undefined) {
      const item = this.pending.get(msg.id)
      if (!item) return
      this.pending.delete(msg.id)
      clearTimeout(item.timer)
      if (msg.error) item.reject(new Error(`CDP ${item.method}: ${msg.error.message ?? JSON.stringify(msg.error)}`))
      else item.resolve(msg.result)
      return
    }
    if (msg.method) {
      for (const fn of this.listeners.get(msg.method) ?? []) {
        try { fn(msg.params) } catch { /* listener errors must not break protocol */ }
      }
    }
  }

  on(method, handler) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set())
    this.listeners.get(method).add(handler)
    return () => this.listeners.get(method)?.delete(handler)
  }

  send(method, params = {}, { timeoutMs = this.timeoutMs } = {}) {
    if (this.closed) return Promise.reject(new Error('Chrome CDP 连接已关闭'))
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} 超时（${timeoutMs}ms）`)) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer, method })
      try { this.ws.send(JSON.stringify({ id, method, params })) } catch (error) {
        clearTimeout(timer); this.pending.delete(id); reject(error)
      }
    })
  }

  close() {
    try { this.ws?.close() } catch { /* ignore */ }
  }
}

async function fetchJson(url, timeoutMs = 3000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export function browserExecutable(cfg) {
  const candidates = [
    cfg.browserExe,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean)
  for (const p of candidates) { try { fs.accessSync(p); return p } catch { /* next */ } }
  throw new Error('找不到可用于 VNCCS 前端渲染的 Chrome/Edge；请在配置 browserExe 指定可执行文件')
}

export function debugPort(cfg) {
  return Number.isFinite(cfg.browserDebugPort) && cfg.browserDebugPort > 0 ? cfg.browserDebugPort : 9333
}

/** Build the locked-down launch flags for the dedicated headless browser. */
export function browserLaunchArgs(port, profileDir, comfyUrl) {
  return [
    `--remote-debugging-port=${port}`,
    // DevTools is a privileged control channel. Bind it to loopback only and
    // never pass --remote-allow-origins=*. Browsers reject cross-origin CDP
    // WebSockets by default; our local Node client sends no browser Origin.
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profileDir}`,
    '--headless=new',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-features=Translate,CalculateNativeWinOcclusion,AutofillServerCommunication',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--enable-webgl',
    '--window-size=1600,1100',
    '--force-device-scale-factor=1',
    '--autoplay-policy=no-user-gesture-required',
    '--hide-scrollbars',
    '--mute-audio',
    `${comfyUrl}`,
  ]
}

/**
 * Ensure a dedicated headless browser is running with remote debugging.
 * Isolated user-data-dir; never touches the user's own Chrome profile.
 */
export async function ensureBrowser(cfg, { log = console.error } = {}) {
  const port = debugPort(cfg)
  const endpoint = `http://127.0.0.1:${port}`
  let version = null
  try { version = await fetchJson(`${endpoint}/json/version`, 1500) } catch { version = null }
  if (version) return { reused: true, port, endpoint, version: version.Browser, pid: null }
  const exe = browserExecutable(cfg)
  const profileDir = cfg.browserProfileDir ?? path.join(cfg.runsDir, '_browser-profile')
  await fsp.mkdir(profileDir, { recursive: true })
  await fsp.mkdir(cfg.runsDir, { recursive: true })
  const logFile = path.join(cfg.runsDir, 'browser-worker.log')
  const fd = fs.openSync(logFile, 'a')
  const comfyUrl = `${cfg.comfyUrl}/`
  const args = browserLaunchArgs(port, profileDir, comfyUrl)
  const child = spawn(exe, args, { detached: true, windowsHide: true, stdio: ['ignore', fd, fd], env: { ...process.env } })
  fs.closeSync(fd)
  let spawnError = null
  child.on('error', (error) => { spawnError = error })
  child.unref()
  const started = Date.now()
  for (;;) {
    await sleep(500)
    if (spawnError) throw new Error(`启动无头 Chrome 失败：${spawnError.message}`)
    try {
      version = await fetchJson(`${endpoint}/json/version`, 1500)
      break
    } catch { /* not yet */ }
    if (Date.now() - started > 30000) throw new Error(`无头 Chrome 在 30 秒内没有开放调试端口 ${port}（日志 ${logFile}）`)
  }
  try { await fsp.writeFile(path.join(cfg.runsDir, 'browser.json'), JSON.stringify({ pid: child.pid, port, exe, startedAt: new Date().toISOString(), profileDir }, null, 2) + '\n') } catch { /* optional metadata */ }
  log('info', `Started headless browser pid=${child.pid} debugPort=${port}`)
  return { reused: false, port, endpoint, version: version.Browser, pid: child.pid }
}

export async function listPages(cfg) {
  const port = debugPort(cfg)
  const pages = await fetchJson(`http://127.0.0.1:${port}/json/list`, 3000)
  return pages.filter((p) => p.type === 'page')
}

export async function openPage(cfg, url, { timeoutMs = 30000 } = {}) {
  const port = debugPort(cfg)
  const pages = await listPages(cfg)
  let page = pages[0]
  if (!page) {
    const created = await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT', signal: AbortSignal.timeout(5000) })
    if (!created.ok) throw new Error(`无法创建 Chrome 页面：HTTP ${created.status}`)
    page = await created.json()
  }
  const cdp = await new CdpConnection(page.webSocketDebuggerUrl, { timeoutMs }).open()
  await cdp.send('Runtime.enable', {}, { timeoutMs })
  await cdp.send('Page.enable', {}, { timeoutMs })
  return { cdp, page }
}

/**
 * Kill only the dedicated headless browser recorded in runs/browser.json and
 * wait for its debug port to disappear. Used when the renderer hangs or a
 * beforeunload dialog leaves CDP unresponsive.
 */
export async function restartBrowser(cfg, { log = console.error } = {}) {
  const port = debugPort(cfg)
  let meta = null
  try { meta = JSON.parse(await fsp.readFile(path.join(cfg.runsDir, 'browser.json'), 'utf8')) } catch { /* no metadata */ }
  if (meta?.pid && Number.isInteger(Number(meta.pid))) {
    try {
      log('warn', `Restarting dedicated headless browser pid=${meta.pid} (debug port ${port})`)
      execFileSync('taskkill.exe', ['/PID', String(meta.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 15000 })
    } catch { /* already gone */ }
  }
  for (let i = 0; i < 30; i++) {
    try { await fetchJson(`http://127.0.0.1:${port}/json/version`, 500) ; await sleep(200) } catch { break }
  }
  try { await fsp.unlink(path.join(cfg.runsDir, 'browser.json')) } catch { /* ignore */ }
  try { await fsp.appendFile(path.join(cfg.runsDir, 'browser-worker.log'), `\n==== restart ${new Date().toISOString()} (old pid=${meta?.pid ?? '?'}) ====\n`) } catch { /* ignore */ }
}

export async function evaluate(cdp, expression, { awaitPromise = true, returnByValue = true, timeoutMs = 30000 } = {}) {
  const result = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue, userGesture: true }, { timeoutMs })
  if (result.exceptionDetails) {
    const ex = result.exceptionDetails
    throw new Error(`页面脚本异常：${ex.exception?.description ?? ex.text ?? JSON.stringify(ex).slice(0, 400)}`)
  }
  return result.result?.value
}

export async function waitForPage(cdp, predicateExpression, { timeoutMs = 60000, intervalMs = 500, label = '页面条件' } = {}) {
  const started = Date.now()
  for (;;) {
    try { if (await evaluate(cdp, `Boolean(${predicateExpression})`, { timeoutMs: 5000 })) return true } catch { /* page navigating */ }
    if (Date.now() - started > timeoutMs) throw new Error(`等待${label}超时（${timeoutMs}ms）`)
    await sleep(intervalMs)
  }
}
