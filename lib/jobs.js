/** Persistent run records: fill artifacts, submission, polling and deliverables. */
import fsp from 'node:fs/promises'
import fs from 'node:fs'
import path from 'node:path'
import { WORKFLOWS } from './schema.js'
import { buildApiPrompt } from './prompt.js'
import {
  submitPrompt, pollOnce, fetchViewBytes, getCharacterCostumes, postVnccsJson,
} from './comfy.js'
import { preflightRun } from './preflight.js'
import { ensureVnccsInstance } from './runtime.js'
import { attachWorkflowToFrontend } from './frontend.js'
import { readRolePath } from './workflow.js'
import {
  ensureDir, readJson, writeJson, newRunId, sleep, formatBytes, preview,
} from './util.js'

const DELIVERABLE_RE = /\.(png|jpe?g|webp|gif|bmp|mp4|webm|mov|mkv|wav|mp3|flac|glb|gltf|obj|ply|splat|safetensors)$/iu

export function runDir(cfg, runId) {
  // New IDs always start with a timestamp. Disallow "." / ".." / hidden names
  // and any path separator so a jobId can never address outside runsDir.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(runId)) throw new Error(`非法 runId：${runId}`)
  const dir = path.join(cfg.runsDir, runId)
  const relative = path.relative(cfg.runsDir, dir)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`非法 runId：${runId}`)
  return dir
}

export async function loadRun(cfg, runId) {
  const file = path.join(runDir(cfg, runId), 'run.json')
  try { return await readJson(file) } catch { throw new Error(`找不到运行记录 ${runId}（${file}）`) }
}

export async function saveRun(cfg, run) {
  run.updatedAt = new Date().toISOString()
  await writeJson(path.join(runDir(cfg, run.runId), 'run.json'), run)
  return run
}

export async function savePreparedRun(cfg, { workflowId, label, fields, workflow, changes, warnings }) {
  const def = WORKFLOWS[workflowId]
  const runId = newRunId(label || workflowId, workflowId)
  const dir = await ensureDir(runDir(cfg, runId))
  await fsp.writeFile(path.join(dir, 'workflow.ui.json'), JSON.stringify(workflow, null, 2) + '\n', 'utf8')
  await writeJson(path.join(dir, 'request.json'), { workflowId, label: label ?? '', fields })
  await writeJson(path.join(dir, 'changes.json'), changes)
  const run = {
    runId,
    workflowId,
    title: def.title,
    label: label ?? '',
    status: 'prepared',
    createdAt: new Date().toISOString(),
    fields,
    changes: changes.length,
    warnings,
    files: {
      uiWorkflow: path.join(dir, 'workflow.ui.json'),
      changes: path.join(dir, 'changes.json'),
      request: path.join(dir, 'request.json'),
      apiPrompt: null,
    },
    outputs: null,
  }
  await saveRun(cfg, run)
  return run
}

/**
 * vnccs-auto-run convenience for the Clothes workflow: ClothesDesigner.process
 * requires the target costume to already exist in the character's library.
 * In run mode only, create it from the filled costume_info when it is missing.
 * fill_only never calls this and therefore never mutates the VNCCS library.
 */
async function ensureCostumeForRun(cfg, workflow, workflowId, { signal } = {}) {
  if (workflowId !== 'character_clothes') return null
  const activeTab = readRolePath(workflow, workflowId, 'designer', 'activeTab').value
  if (activeTab === 'clone') return null
  const character = readRolePath(workflow, workflowId, 'designer', 'character').value
  const costume = readRolePath(workflow, workflowId, 'designer', 'costume').value
  if (!character || !costume) return null
  let current = await getCharacterCostumes(cfg.comfyUrl, character, { signal })
  if (current === null) return { warning: `无法读取角色「${character}」的服装库，未自动创建服装` }
  let names = Array.isArray(current) ? current : (Array.isArray(current?.costumes) ? current.costumes : Object.keys(current ?? {}))
  names = names.map((v) => typeof v === 'string' ? v : (v?.name ?? v?.costume ?? '')).filter(Boolean)
  if (names.includes(costume)) return { existed: true, character, costume }
  const info = readRolePath(workflow, workflowId, 'designer', 'costume_info').value ?? {}
  const payload = {
    character, costume, create_only: true,
    info: {
      top: String(info.top ?? ''), bottom: String(info.bottom ?? ''), head: String(info.head ?? ''),
      face: String(info.face ?? ''), shoes: String(info.shoes ?? ''), negative_prompt: String(info.negative_prompt ?? ''),
    },
  }
  try {
    const res = await postVnccsJson(cfg.comfyUrl, '/vnccs/save_costume', payload, { signal })
    return { created: true, character, costume, revision: res?.revision ?? null }
  } catch (error) {
    if (error.httpStatus === 409) return { existed: true, character, costume }
    throw new Error(`为角色「${character}」创建服装「${costume}」失败：${error.message}`)
  }
}

async function snapshotOutputTree(root) {
  const map = {}
  if (!root) return map
  const walk = async (dir) => {
    let entries
    try { entries = await fsp.readdir(dir, { withFileTypes: true }) } catch { return }
    for (const ent of entries) {
      const full = path.join(dir, ent.name)
      if (ent.isSymbolicLink()) continue
      if (ent.isDirectory()) { await walk(full); continue }
      if (!ent.isFile()) continue
      try {
        const st = await fsp.stat(full)
        const rel = path.relative(root, full).split(path.sep).join('/')
        map[rel] = { size: st.size, mtimeMs: Math.trunc(st.mtimeMs) }
      } catch { /* file disappeared during scan */ }
    }
  }
  await walk(root)
  return map
}

function shouldSkipDeliverable(rel) {
  const parts = rel.split('/')
  if (parts.some((p) => /^(cache|\.cache|temp|tmp|__pycache__|\.git)$/iu.test(p))) return true
  return !DELIVERABLE_RE.test(rel)
}

async function copyDeliverable(src, dstDir, rel) {
  const dst = path.join(dstDir, ...rel.split('/'))
  await ensureDir(path.dirname(dst))
  await fsp.copyFile(src, dst)
  const st = await fsp.stat(dst)
  return { sourcePath: src, deliveredPath: dst, relativePath: rel, bytes: st.size, size: formatBytes(st.size) }
}

async function collectDeliverables(cfg, run) {
  const dir = runDir(cfg, run.runId)
  const deliverDir = path.join(dir, 'deliverables')
  const files = []
  const seen = new Set()
  let skippedCount = 0
  const baseline = run._baseline ?? {}
  const after = await snapshotOutputTree(cfg.outputDir)
  const changed = Object.entries(after).filter(([rel, st]) => {
    if (shouldSkipDeliverable(rel)) return false
    const before = baseline[rel]
    return !before || before.size !== st.size || before.mtimeMs !== st.mtimeMs
  }).map(([rel]) => rel).sort()
  for (const rel of changed) {
    if (files.length >= cfg.maxDeliverables) { skippedCount += 1; continue }
    if (seen.has(rel)) continue
    seen.add(rel)
    try {
      const src = path.join(cfg.outputDir, ...rel.split('/'))
      files.push({ ...(await copyDeliverable(src, deliverDir, rel)), origin: 'comfy-output' })
    } catch { skippedCount += 1 }
  }
  // Fallback: some runs may only expose images through /history (e.g. pure preview outputs).
  if (files.length === 0 && Array.isArray(run._historyImages)) {
    for (const image of run._historyImages) {
      if (files.length >= cfg.maxDeliverables) { skippedCount += 1; continue }
      try {
        const bytes = await fetchViewBytes(cfg.comfyUrl, image)
        const base = path.basename(image.filename)
        let rel = `_history/${image.type || 'output'}/${base}`
        let n = 1
        while (seen.has(rel)) { const ext = path.extname(base); rel = `_history/${image.type || 'output'}/${path.basename(base, ext)}_${n++}${ext}` }
        seen.add(rel)
        const dst = path.join(deliverDir, ...rel.split('/'))
        await ensureDir(path.dirname(dst))
        await fsp.writeFile(dst, bytes)
        files.push({ sourcePath: null, deliveredPath: dst, relativePath: rel, bytes: bytes.length, size: formatBytes(bytes.length), origin: 'history-view' })
      } catch { skippedCount += 1 }
    }
  }
  // Deterministic reruns (same character, same seed) can produce byte-identical
  // files that VNCCS does not rewrite, so an mtime/size scan sees nothing new.
  // In that case deliver the existing outputs belonging to this run's asset.
  let fallbackUsed = false
  if (files.length === 0) {
    const fields = run.fields ?? {}
    const wfId = run.workflowId
    const fallbackRoots = []
    if (['character_creator', 'character_cloner', 'character_clothes', 'character_emotions', 'additional_poses'].includes(wfId)) {
      let name = ''
      if (wfId === 'character_creator' || wfId === 'character_cloner') name = fields['character.name'] ?? ''
      else if (wfId === 'character_clothes') name = fields.character ?? ''
      else if (wfId === 'character_emotions') name = fields['emotion.character'] ?? ''
      else if (wfId === 'additional_poses') name = fields['additional.character'] ?? ''
      if (name) fallbackRoots.push(path.join(cfg.outputDir, 'VNCCS', 'Characters', String(name)))
    } else if (wfId === 'background_creator' && fields['background.name']) {
      fallbackRoots.push(path.join(cfg.outputDir, 'VNCCS', 'Backgrounds', String(fields['background.name'])))
    }
    for (const root of fallbackRoots) {
      const tree = await snapshotOutputTree(root)
      const rels = Object.entries(tree).map(([rel, st]) => ({ rel, st }))
        .filter(({ rel }) => !shouldSkipDeliverable(rel))
        .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
      for (const { rel } of rels) {
        const src = path.join(root, ...rel.split('/'))
        const outRel = path.relative(cfg.outputDir, src).split(path.sep).join('/')
        if (seen.has(outRel)) continue
        if (files.length >= cfg.maxDeliverables) { skippedCount += 1; continue }
        seen.add(outRel)
        try {
          files.push({ ...(await copyDeliverable(src, deliverDir, outRel)), origin: 'existing-unchanged' })
          fallbackUsed = true
        } catch { skippedCount += 1 }
      }
    }
  }
  return { files, skippedCount, scannedAt: new Date().toISOString(), outputDir: cfg.outputDir, fallbackUsed, scannedVersion: 2 }
}

export async function submitRun(cfg, runId, { signal, log = console.error, runtime } = {}) {
  const dir = runDir(cfg, runId)
  const run = await loadRun(cfg, runId)
  if (['queued', 'running', 'completed'].includes(run.status) && run.promptId) {
    return { status: run.status, alreadySubmitted: true, run }
  }
  const active = (await listRuns(cfg, 100)).filter((r) => r.runId !== runId && ['queued', 'running'].includes(r.status))
  if (active.length) {
    run.status = 'blocked'
    run.issues = [`已有 VNCCS 任务在执行（${active[0].runId} ${active[0].workflowId}）。为保证无头前端的同步事件不被切走，请等它结束或先处理它再提交。`]
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, run }
  }
  const workflow = await readJson(path.join(dir, 'workflow.ui.json'))
  let prompt
  try { prompt = buildApiPrompt(workflow) } catch (error) {
    run.status = 'blocked'
    run.issues = [`工作流转换失败：${error.message}`]
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, run }
  }
  let runtimeNow = runtime
  if (!runtimeNow || !runtimeNow.online) {
    try { await ensureVnccsInstance(cfg, log, { signal }); runtimeNow = undefined } catch (error) {
      run.status = 'blocked'
      run.issues = [error.message]
      await saveRun(cfg, run)
      return { status: 'blocked', issues: run.issues, run }
    }
  }
  const preflight = await preflightRun(cfg, workflow, run.workflowId, { signal, runtime: runtimeNow })
  if (!preflight.ok) {
    run.status = 'blocked'
    run.issues = preflight.issues
    run.warnings = [...new Set([...(run.warnings ?? []), ...preflight.warnings])]
    run.modelProfile = preflight.profile
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, warnings: run.warnings, run }
  }
  // Only after preflight and only for run mode: make sure a to-be-generated
  // outfit is registered with VNCCS before its designer node executes.
  try {
    const asset = await ensureCostumeForRun(cfg, workflow, run.workflowId, { signal })
    if (asset?.created) { run.assetChanges = [`已通过 /vnccs/save_costume 为 ${asset.character} 创建服装「${asset.costume}」`]; log('info', run.assetChanges[0]) }
    else if (asset?.warning) { run.warnings = [...new Set([...(run.warnings ?? []), asset.warning])] }
  } catch (error) {
    run.status = 'blocked'
    run.issues = [error.message]
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, run }
  }
  await fsp.writeFile(path.join(dir, 'prompt.api.json'), JSON.stringify(prompt, null, 2) + '\n', 'utf8')
  const baseline = await snapshotOutputTree(cfg.outputDir)
  await writeJson(path.join(dir, 'baseline-output.json'), baseline)
  // VNCCS Pose Manager needs a live browser page to render pose guides. Load
  // this exact filled workflow into our dedicated headless page and submit
  // with the page's own clientId so VNCCS sync events are routed to it.
  let frontend
  try {
    frontend = await attachWorkflowToFrontend(cfg, workflow, { log, signal })
  } catch (error) {
    run.status = 'blocked'
    run.issues = [`无法准备 VNCCS 无头前端渲染工作进程：${error.message}`]
    delete run._baseline
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, run }
  }
  const clientId = frontend.clientId
  let submitted
  try {
    submitted = await submitPrompt(cfg.comfyUrl, prompt, clientId, { signal })
  } catch (error) {
    run.status = 'blocked'
    run.issues = [error.message]
    delete run._baseline
    await saveRun(cfg, run)
    return { status: 'blocked', issues: run.issues, run }
  }
  run.status = 'queued'
  run.promptId = submitted.prompt_id
  run.number = submitted.number ?? null
  run.modelProfile = preflight.profile
  run.frontend = { clientSide: frontend.clientSide, browser: frontend.browser }
  run.files.apiPrompt = path.join(dir, 'prompt.api.json')
  run._baseline = baseline
  run._submittedAtMs = Date.now()
  run.submittedAt = new Date().toISOString()
  run.warnings = [...new Set([...(run.warnings ?? []), ...preflight.warnings])]
  run.issues = []
  delete run._historyImages
  await saveRun(cfg, run)
  return { status: 'queued', promptId: run.promptId, run }
}

async function getBaseline(cfg, run) {
  if (run._baseline) return run._baseline
  try { return await readJson(path.join(runDir(cfg, run.runId), 'baseline-output.json')) } catch { return {} }
}

/** Refresh a submitted job from ComfyUI and deliver outputs on completion. */
export async function refreshRun(cfg, runId, { signal } = {}) {
  const run = await loadRun(cfg, runId)
  if (!run.promptId) return run
  if (run.status === 'failed') return run
  if (run.status === 'completed') {
    // Terminal. Old records (before scannedVersion 2) may have completed with
    // zero files only because a deterministic rerun didn't rewrite identical
    // outputs; rescan those once using the unchanged-output fallback.
    if ((run.outputs?.files?.length ?? 0) > 0 || run.outputs?.scannedVersion >= 2) return run
    const baseline = await getBaseline(cfg, run)
    run._baseline = baseline
    try { run.outputs = await collectDeliverables(cfg, run) } catch (error) { run.outputs = { files: [], error: error.message, scannedVersion: 2 } }
    delete run._baseline
    await saveRun(cfg, run)
    return run
  }
  const view = await pollOnce(cfg.comfyUrl, run.promptId, { signal })
  run.lastCheckedAt = new Date().toISOString()
  run.elapsedSeconds = Math.round((Date.now() - (run._submittedAtMs ?? Date.parse(run.submittedAt ?? new Date().toISOString()))) / 100) / 10
  if (view.state === 'completed') {
    run.status = 'completed'
    run.completedAt = new Date().toISOString()
    run._historyImages = view.images ?? []
    const baseline = await getBaseline(cfg, run)
    const savedBaseline = run._baseline
    run._baseline = baseline
    try { run.outputs = await collectDeliverables(cfg, run) } catch (error) {
      run.outputs = { files: [], error: error.message }
    }
    if (savedBaseline) run._baseline = savedBaseline
    delete run._historyImages
    delete run._baseline
    await saveRun(cfg, run)
    return run
  }
  if (view.state === 'failed') {
    run.status = 'failed'
    run.completedAt = new Date().toISOString()
    run.error = view.error
    delete run._baseline
    await saveRun(cfg, run)
    return run
  }
  run.status = view.state === 'running' ? 'running' : 'queued'
  await saveRun(cfg, run)
  return run
}

export async function waitForRun(cfg, runId, { timeoutMs = 600000, signal } = {}) {
  const started = Date.now()
  let run = await refreshRun(cfg, runId, { signal })
  while (!['completed', 'failed', 'blocked'].includes(run.status)) {
    if (signal?.aborted) throw signal.reason ?? new Error('已取消等待（任务仍在 ComfyUI 侧继续）')
    if (Date.now() - started > timeoutMs) return { ...run, waitTimedOut: true }
    await sleep(cfg.pollMs, signal)
    run = await refreshRun(cfg, runId, { signal })
  }
  return run
}

export async function listRuns(cfg, limit = 15) {
  let entries
  try { entries = await fsp.readdir(cfg.runsDir, { withFileTypes: true }) } catch { return [] }
  const out = []
  for (const ent of entries) {
    if (!ent.isDirectory()) continue
    try {
      const run = await readJson(path.join(cfg.runsDir, ent.name, 'run.json'))
      out.push({
        runId: run.runId, workflowId: run.workflowId, label: run.label, status: run.status,
        promptId: run.promptId ?? null, createdAt: run.createdAt,
        elapsedSeconds: run.elapsedSeconds ?? null,
        deliveredFiles: run.outputs?.files?.length ?? 0,
        error: run.error?.message ?? null,
      })
    } catch { /* ignore non-run directories */ }
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, limit)
}

export function publicRunView(cfg, run, { includeFiles = true } = {}) {
  const view = {
    runId: run.runId,
    workflowId: run.workflowId,
    title: run.title,
    label: run.label,
    status: run.status,
    promptId: run.promptId ?? null,
    createdAt: run.createdAt,
    submittedAt: run.submittedAt ?? null,
    completedAt: run.completedAt ?? null,
    elapsedSeconds: run.elapsedSeconds ?? null,
    modelProfile: run.modelProfile ?? null,
    changeCount: run.changes ?? 0,
    warnings: run.warnings ?? [],
    issues: run.issues ?? [],
    error: run.error ?? null,
    frontend: run.frontend ?? null,
    assetChanges: run.assetChanges ?? [],
    runDir: runDir(cfg, run.runId),
    files: {
      uiWorkflow: run.files?.uiWorkflow ?? null,
      apiPrompt: run.files?.apiPrompt ?? null,
      changes: run.files?.changes ?? null,
    },
  }
  if (run.outputs) {
    view.outputs = {
      deliveredCount: run.outputs.files?.length ?? 0,
      skippedCount: run.outputs.skippedCount ?? 0,
      outputDir: run.outputs.outputDir ?? null,
      error: run.outputs.error ?? null,
    }
    if (includeFiles) view.outputs.files = (run.outputs.files ?? []).map((f) => f.deliveredPath)
  }
  if (run.waitTimedOut) view.waitTimedOut = true
  return view
}

export async function lastRunSummary(cfg) {
  const runs = await listRuns(cfg, 1)
  return runs[0] ?? null
}
