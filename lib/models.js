/** Reads VNCCS' own model catalog and checks actual local files. */
import fsp from 'node:fs/promises'
import path from 'node:path'
import { MODEL_PROFILES } from './schema.js'
import { formatBytes } from './util.js'

export async function loadControlCenterCatalog(cfg) {
  const file = path.join(cfg.vnccsDir, 'control_center.json')
  const raw = JSON.parse(await fsp.readFile(file, 'utf8'))
  const groups = { model: raw.models ?? [], clip: raw.clip ?? [], vae: raw.vae ?? [], lora: raw.lora ?? [], other: raw.other ?? [] }
  return groups
}

function localRelative(localPath) {
  const normalized = String(localPath ?? '').replace(/\\/gu, '/')
  return normalized.startsWith('models/') ? normalized.slice('models/'.length) : normalized
}

export async function findModelFile(cfg, localPath) {
  const rel = localRelative(localPath)
  for (const root of cfg.modelRoots ?? []) {
    const candidate = path.join(root, ...rel.split('/'))
    try {
      const st = await fsp.stat(candidate)
      if (st.isFile() && st.size > 0) return { path: candidate, size: st.size, mtimeMs: st.mtimeMs, root }
    } catch { /* keep looking in other roots */ }
  }
  return null
}

async function checkEntry(cfg, entry, group) {
  const found = await findModelFile(cfg, entry.local_path)
  return {
    group,
    name: entry.name,
    kind: entry.kind ?? null,
    type: entry.type ?? null,
    localPath: entry.local_path,
    ready: Boolean(found),
    path: found?.path ?? null,
    sizeBytes: found?.size ?? null,
    size: found ? formatBytes(found.size) : null,
  }
}

async function walkMatches(root, regex, out, depth = 0, maxDepth = 6) {
  if (depth > maxDepth) return
  let entries
  try { entries = await fsp.readdir(root, { withFileTypes: true }) } catch { return }
  for (const ent of entries) {
    const full = path.join(root, ent.name)
    if (ent.isDirectory()) await walkMatches(full, regex, out, depth + 1, maxDepth)
    else if (ent.isFile() && regex.test(ent.name)) {
      try { const st = await fsp.stat(full); out.push({ path: full, bytes: st.size, modified: new Date(st.mtimeMs).toISOString() }) } catch { /* ignore */ }
    }
  }
}

export async function findPartialDownloads(cfg) {
  const out = []
  for (const root of cfg.modelRoots ?? []) await walkMatches(root, /\.(vnccs-part|part|incomplete|aria2)$/iu, out)
  if (cfg.hfCacheDir) await walkMatches(cfg.hfCacheDir, /\.(incomplete)$/iu, out, 0, 8)
  // same file may be reachable via multiple roots: keep longest path unique
  const unique = new Map()
  for (const item of out) if (!unique.has(item.path)) unique.set(item.path, item)
  return [...unique.values()].sort((a, b) => b.modified.localeCompare(a.modified))
}

export async function checkModelCatalog(cfg) {
  let groups
  try { groups = await loadControlCenterCatalog(cfg) } catch (error) {
    return { error: `读不到 VNCCS 模型目录 control_center.json：${error.message}`, entries: [], groups: {}, profiles: {}, partials: [] }
  }
  const entries = []
  for (const [group, list] of Object.entries(groups)) {
    if (!Array.isArray(list)) continue
    for (const entry of list) entries.push(await checkEntry(cfg, entry, group))
  }
  const byName = new Map(entries.map((e) => [`${e.group}:${e.name}`, e]))
  const profiles = {}
  for (const [id, profile] of Object.entries(MODEL_PROFILES)) {
    const needs = [
      ['unet', profile.diffusion, path.join('diffusion_models', profile.diffusion)],
      ['text_encoder', profile.clip, path.join('text_encoders', profile.clip)],
      ['vae', profile.vae, path.join('vae', profile.vae)],
      ['turbo_lora', 'Qwen-Image-2.1-viggle-turbo-v0.2.1-6step-lora-r128.safetensors', path.join('loras', 'QI2', 'Viggle', 'Qwen-Image-2.1-viggle-turbo-v0.2.1-6step-lora-r128.safetensors')],
    ]
    const parts = []
    for (const [component, file, rel] of needs) {
      const found = await findModelFile(cfg, `models/${rel.replace(/\\/gu, '/')}`)
      parts.push({ component, file, ready: Boolean(found), size: found ? formatBytes(found.size) : null, path: found?.path ?? null })
    }
    const missing = parts.filter((p) => !p.ready)
    profiles[id] = { label: profile.label, ready: missing.length === 0, parts, missing }
  }
  const partials = await findPartialDownloads(cfg)
  const summary = { total: entries.length, ready: entries.filter((e) => e.ready).length }
  // Present but not in the VNCCS catalog can still be useful to explain mismatches.
  const extras = {}
  for (const group of ['diffusion_models', 'text_encoders', 'vae']) {
    const files = []
    for (const root of cfg.modelRoots ?? []) {
      try {
        for (const name of await fsp.readdir(path.join(root, group))) {
          if (/\.(safetensors|ckpt|pt|pth|bin|gguf)$/iu.test(name) && !/^\./u.test(name)) files.push(name)
        }
      } catch { /* directory may not exist in this root */ }
    }
    extras[group] = [...new Set(files)].sort()
  }
  return { entries, byName, profiles, partials, summary, extras }
}

export function modelProfileIssues(profileId, catalog) {
  const profile = catalog?.profiles?.[profileId]
  if (!profile) return [`未知的模型预设 ${profileId}`]
  return profile.missing.map((part) => `模型未就绪（${profileId}）：${part.component} 缺少 ${part.file}`)
}

export function formatModelSummary(catalog) {
  if (!catalog || catalog.error) return catalog?.error ?? '模型目录不可用'
  const lines = []
  lines.push(`VNCCS 模型目录：${catalog.summary.ready}/${catalog.summary.total} 项本地就绪`)
  for (const [id, p] of Object.entries(catalog.profiles)) {
    lines.push(`${id}: ${p.ready ? '就绪' : '缺 ' + p.missing.map((m) => m.file).join(', ')}`)
  }
  if (catalog.partials.length) lines.push(`未完成下载：${catalog.partials.map((p) => `${path.basename(p.path)} (${formatBytes(p.bytes)})`).join('；')}`)
  return lines.join('\n')
}
