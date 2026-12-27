/** Discover and (when allowed) start the dedicated VNCCS ComfyUI instance. */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { ALL_VNCCS_NODE_TYPES, VNCCS_VERSION } from './schema.js'
import { buildLaunchArgs, portOf } from './config.js'
import { getNodeDefs, getSystemStats, getVnccsContext, getQueue } from './comfy.js'
import { vnccsPackageInfo } from './workflow.js'
import { sleep } from './util.js'

const CORE_NODES = [
  'CharacterCreatorV2', 'CharacterCloner', 'ClothesDesigner', 'EmotionGeneratorV2',
  'VNCCS_CharacterGenerator', 'VNCCS_CharacterCloneGenerator', 'VNCCS_ClothesGenerator',
  'VNCCS_EmotionsGenerator', 'VNCCS_AdditionalPosesGenerator', 'VNCCS_BackgroundGenerator',
  'VNCCS_ControlCenter', 'VNCCS_BackgroundCreator', 'VNCCS_CGCreator', 'VNCCS_AdditionalPoses',
  'VNCCS_PoseManager',
]
const UTILS_OVERLAP = [
  'VNCCS_PoseStudio', 'VNCCS_UniCanvas', 'VNCCS_PositionControl', 'VNCCS_VisualPositionControl',
  'VNCCS_BBox_Extractor',
]

export async function inspectRuntime(cfg, { signal } = {}) {
  const out = {
    url: cfg.comfyUrl,
    port: portOf(cfg.comfyUrl),
    online: false,
    isVnccsInstance: false,
    comfyVersion: null,
    pythonVersion: null,
    argv: [],
    devices: [],
    nodes: {},
    missingNodes: [],
    missingCore: [],
    missingUtils: [],
    utilsConflict: false,
    utilsModules: {},
    nodeCount: null,
    vnccs: null,
    context: null,
    queue: null,
    characters: null,
    issues: [],
    warnings: [],
  }
  let stats
  try { stats = await getSystemStats(cfg.comfyUrl, { timeoutMs: 4500, signal }) } catch (error) {
    out.issues.push(`离线：${error.message}`)
    out.vnccs = await vnccsPackageInfo(cfg)
    return out
  }
  out.online = true
  out.comfyVersion = stats.system?.comfyui_version ?? null
  out.pythonVersion = stats.system?.python_version ?? null
  out.argv = stats.system?.argv ?? []
  out.devices = (stats.devices ?? []).map((d) => ({ name: d.name, type: d.type, vramTotal: d.vram_total }))
  out.nodes = await getNodeDefs(cfg.comfyUrl, ALL_VNCCS_NODE_TYPES, { signal })
  out.nodeCount = Object.keys(out.nodes).length
  out.missingNodes = ALL_VNCCS_NODE_TYPES.filter((t) => !out.nodes[t])
  out.missingCore = CORE_NODES.filter((t) => !out.nodes[t])
  out.missingUtils = UTILS_OVERLAP.filter((t) => !out.nodes[t])
  for (const t of UTILS_OVERLAP) out.utilsModules[t] = out.nodes[t]?.python_module ?? null
  out.utilsConflict = Object.values(out.utilsModules).some((m) => typeof m === 'string' && m.includes('vnccs-utils-maintained'))
  out.isVnccsInstance = out.missingCore.length === 0
  out.vnccs = await vnccsPackageInfo(cfg)
  if (!out.isVnccsInstance) out.issues.push(`端口 ${out.port} 上的 ComfyUI 不是可用的 VNCCS 实例：缺少核心节点 ${out.missingCore.join(', ') || '(未知)'}`)
  if (out.missingUtils.length) out.issues.push(`VNCCS 依赖节点缺失：${out.missingUtils.join(', ')}`)
  if (out.utilsConflict) out.issues.push('检测到 vnccs-utils 与 vnccs-utils-maintained 同时生效（重名节点由维护分支覆盖）；请只保留官方 vnccs-utils')
  if (out.vnccs.version && out.vnccs.version !== VNCCS_VERSION) out.warnings.push(`已安装 VNCCS ${out.vnccs.version}，本插件按 ${VNCCS_VERSION} 校准；字段可能有差异，请先用 catalog 核对`)
  try { out.context = await getVnccsContext(cfg.comfyUrl, { timeoutMs: 8000, signal }) } catch { /* auxiliary */ }
  try { out.queue = await getQueue(cfg.comfyUrl, { timeoutMs: 8000, signal }) } catch { /* auxiliary */ }
  out.characters = await listCharactersOnDisk(cfg)
  return out
}

/** VNCCS stores characters under <output>/VNCCS/Characters/<name>. */
async function listCharactersOnDisk(cfg) {
  const dir = path.join(cfg.outputDir, 'VNCCS', 'Characters')
  const out = {}
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true })
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue
      try { await fsp.access(path.join(dir, ent.name, `${ent.name}_config.json`)) } catch { continue }
      out[ent.name] = true
    }
  } catch { /* no characters yet */ }
  return out
}

export function runtimeSummaryText(runtime) {
  if (!runtime.online) return `VNCCS 实例（${runtime.url}）离线`
  const lines = []
  lines.push(`${runtime.isVnccsInstance ? 'VNCCS 就绪' : 'VNCCS 实例不完整'}：${runtime.url}，ComfyUI ${runtime.comfyVersion}，VNCCS ${runtime.vnccs?.version ?? '?'}`)
  lines.push(`核心节点 ${CORE_NODES.length - runtime.missingCore.length}/${CORE_NODES.length}，工具节点缺失 ${runtime.missingUtils.length} 个，utils冲突=${runtime.utilsConflict}`)
  for (const issue of runtime.issues) lines.push(`问题：${issue}`)
  for (const w of runtime.warnings) lines.push(`提示：${w}`)
  return lines.join('\n')
}

async function readTail(file, max = 3500) {
  try {
    const buf = await fsp.readFile(file)
    return buf.toString('utf8').slice(-max)
  } catch { return '' }
}

export async function probeVnccs(cfg, { timeoutMs = 4000, signal } = {}) {
  let stats
  try { stats = await getSystemStats(cfg.comfyUrl, { timeoutMs, signal }) } catch { return { online: false } }
  const nodes = await getNodeDefs(cfg.comfyUrl, CORE_NODES, { timeoutMs: 5000, signal })
  const missing = CORE_NODES.filter((t) => !nodes[t])
  return { online: true, version: stats.system?.comfyui_version, argv: stats.system?.argv ?? [], isVnccs: missing.length === 0, missing }
}

export async function launchVnccs(cfg, log = console.error) {
  await fsp.mkdir(cfg.runsDir, { recursive: true })
  const logFile = path.join(cfg.runsDir, 'instance.log')
  for (const required of [cfg.pythonExe, cfg.mainPy]) {
    try { await fsp.access(required) } catch { throw new Error(`无法启动 VNCCS 实例：路径不存在 ${required}`) }
  }
  const args = buildLaunchArgs(cfg)
  const fd = fs.openSync(logFile, 'a')
  fs.writeSync(fd, `\n==== dsh-vnccs launch ${new Date().toISOString()} ====\n${cfg.pythonExe} ${args.join(' ')}\n`)
  let child
  let exited = null
  try {
    child = spawn(cfg.pythonExe, args, {
      cwd: cfg.workDir, detached: true, windowsHide: true, stdio: ['ignore', fd, fd],
      env: { ...process.env },
    })
    child.on('exit', (code, signal) => { exited = { code, signal } })
    child.on('error', (error) => { exited = { error: error.message } })
    child.unref()
  } catch (error) {
    fs.closeSync(fd)
    throw new Error(`启动 VNCCS 实例失败：${error.message}`)
  }
  fs.closeSync(fd)
  log('info', `Launched VNCCS ComfyUI pid=${child.pid} -> ${logFile}`)
  const started = Date.now()
  for (;;) {
    await sleep(2000)
    if (exited) {
      const tail = await readTail(logFile)
      throw new Error(`VNCCS 实例启动后退出（${JSON.stringify(exited)}）。日志末尾：\n${tail}`)
    }
    try {
      const stats = await getSystemStats(cfg.comfyUrl, { timeoutMs: 2000 })
      if (stats?.system?.comfyui_version) {
        const probe = await probeVnccs(cfg, { timeoutMs: 3000 })
        if (probe.online && probe.isVnccs) return { launched: true, pid: child.pid, waitedMs: Date.now() - started, version: stats.system.comfyui_version }
        throw new Error(`实例已在 ${cfg.comfyUrl} 响应，但核心 VNCCS 节点未加载（缺少 ${probe.missing?.join(', ') || '未知'}）。请看日志 ${logFile}`)
      }
    } catch (error) {
      if (String(error.message).includes('核心 VNCCS 节点未加载')) throw error
    }
    if (Date.now() - started > cfg.startTimeoutMs) {
      const tail = await readTail(logFile)
      throw new Error(`VNCCS 实例在 ${Math.round(cfg.startTimeoutMs / 1000)} 秒内未就绪（日志 ${logFile}）。末尾：\n${tail}`)
    }
  }
}

/**
 * Ensure the dedicated VNCCS instance is online. Never starts a second server
 * on a port already occupied by a non-VNCCS ComfyUI.
 */
export async function ensureVnccsInstance(cfg, log = console.error, { signal } = {}) {
  let existing = await probeVnccs(cfg, { signal })
  if (existing.online && existing.isVnccs) return { ...existing, alreadyRunning: true }
  if (existing.online && !existing.isVnccs) {
    throw new Error(`${cfg.comfyUrl} 上已有 ComfyUI ${existing.version} 但不是 VNCCS 实例（缺少 ${existing.missing.join(', ') || '核心节点'}）。`
      + `这是 dsh-qwen-paint 用的便携版的话，请让 VNCCS 使用独立端口（默认 8190）。`)
  }
  if (cfg.autoStart === false) {
    throw new Error(`VNCCS 实例 ${cfg.comfyUrl} 未运行，且配置 autoStart=false。请先启动带 VNCCS 节点的 ComfyUI。`)
  }
  log('info', 'VNCCS 实例离线，按配置后台启动…')
  return await launchVnccs(cfg, log)
}
