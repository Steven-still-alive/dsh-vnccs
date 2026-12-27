/** Small dependency-free helpers shared by the VNCCS bridge. */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'

export function cloneJson(value) {
  return JSON.parse(JSON.stringify(value))
}

export function parsePath(text) {
  return String(text)
    .replace(/\[(\d+)\]/gu, '.$1')
    .split('.')
    .filter((part) => part.length > 0)
}

export function getAt(obj, pathText) {
  let cur = obj
  for (const key of parsePath(pathText)) {
    if (cur === null || cur === undefined || !(key in Object(cur))) return { exists: false, value: undefined }
    cur = cur[key]
  }
  return { exists: true, value: cur }
}

export function setExisting(obj, pathText, value) {
  const parts = parsePath(pathText)
  if (parts.length === 0) throw new Error('字段路径不能为空')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]
    if (cur === null || typeof cur !== 'object' || !(key in cur)) {
      throw new Error(`字段 ${pathText} 不存在（缺少 ${parts.slice(0, i + 1).join('.')}）`)
    }
    cur = cur[key]
  }
  const last = parts.at(-1)
  if (Array.isArray(cur)) {
    const idx = Number(last)
    if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) throw new Error(`字段 ${pathText} 的数组下标不存在`)
  } else if (cur === null || typeof cur !== 'object' || !(last in cur)) {
    throw new Error(`字段 ${pathText} 不存在`)
  }
  cur[last] = value
}

export function valueType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (Number.isInteger(value)) return 'integer'
  if (typeof value === 'number') return 'number'
  return typeof value
}

export function preview(value, max = 180) {
  let text
  if (typeof value === 'string') text = value
  else {
    try { text = JSON.stringify(value) } catch { text = String(value) }
  }
  if (text === undefined) text = String(value)
  const flat = text.replace(/\s+/gu, ' ').trim()
  return flat.length > max ? flat.slice(0, max) + '…' : flat
}

export function toJsonText(value) {
  return JSON.stringify(value, null, 2)
}

export function formatBytes(bytes) {
  const n = Number(bytes)
  if (!Number.isFinite(n)) return '?'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1 }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function safeSegment(text, fallback = 'item', max = 48) {
  const cleaned = String(text ?? '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/gu, '_')
    .replace(/\s+/gu, '_')
    .replace(/^\.+|\.+$/gu, '')
    .trim()
  return (cleaned || fallback).slice(0, max)
}

export function timestampCompact(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

export function newRunId(label, workflowId) {
  const rand = crypto.randomBytes(2).toString('hex')
  return `${timestampCompact()}-${safeSegment(label || workflowId, workflowId, 28)}-${rand}`
}

export async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true })
  return dir
}

export async function writeJson(file, value) {
  await ensureDir(path.dirname(file))
  await fsp.writeFile(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

export async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'))
}

export function exists(p) {
  try { fs.accessSync(p); return true } catch { return false }
}

export function deepDiffSummary(before, after) {
  const out = []
  const walk = (a, b, at) => {
    if (Object.is(a, b)) return
    const ta = typeof a
    const tb = typeof b
    if (a && b && ta === 'object' && tb === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)])
      for (const k of keys) walk(a[k], b[k], at ? `${at}.${k}` : k)
      return
    }
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
      for (let i = 0; i < a.length; i++) walk(a[i], b[i], `${at}[${i}]`)
      return
    }
    out.push({ field: at, before: preview(a, 100), after: preview(b, 100) })
  }
  walk(before, after, '')
  return out
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new Error('已取消')); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(signal.reason ?? new Error('已取消')) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export function normalizeBaseUrl(url) {
  return String(url ?? '').replace(/\/+$/u, '')
}

export function makeLog(prefix) {
  return (level, message) => {
    try {
      const line = `[${prefix}] ${message}`
      if (level === 'error' || level === 'warn') console.error(line)
    } catch { /* logging must never break the bridge */ }
  }
}
