#!/usr/bin/env node
/**
 * Real (paid-in-GPU-time) smoke test for the plugin's run pipeline.
 * Creates a tiny character "Aria" with 1 pose, 1024px, Qwen Turbo, upscaler OFF.
 * Usage: node scripts/live-smoke.mjs [--submit-only]
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { loadWorkflowTemplate, fillWorkflow } from '../lib/workflow.js'
import { savePreparedRun, submitRun, waitForRun, publicRunView } from '../lib/jobs.js'
import { preflightRun } from '../lib/preflight.js'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cfg = resolveConfig({}, pluginDir)
const submitOnly = process.argv.includes('--submit-only')
const preflightOnly = process.argv.includes('--preflight-only')

const fields = {
  'character.name': 'Aria',
  'character.sex': 'female',
  'character.age': 19,
  'character.race': 'elf',
  'character.hair': 'long silver hair, braided',
  'character.eyes': 'crimson eyes',
  'character.body': 'slender build',
  'character.framing': 'Full_body',
  'character.background_color': 'Transparent',
  'character.nsfw': false,
  'character.aesthetics': 'masterpiece, best quality, cold and elegant',
  'model_profile': 'qwen_turbo',
  'generation.target_size': 1024,
  'generation.steps': 8,
  'generation.cfg': 1,
  'poses.count': 1,
  'poses.mesh.age': 19,
  'poses.mesh.gender': 0,
  'generator.pose_generation.target_size': 1024,
  'generator.upscaler.mode': 'off',
  'generator.bg_remove.preset': 'Native',
  'generator.bg_remove.use_sam3_details_recovery': false,
}
if (process.env.SMOKE_REUSE_PREVIEW === '1') {
  // The first smoke run already generated output/VNCCS/Characters/Aria/cache/preview.png
  // with the same inputs. Reuse that cached preview to test the PoseManager/front-end path quickly.
  fields['character.preview_valid'] = true
  fields['character.preview_source'] = 'gen'
}

const template = await loadWorkflowTemplate(cfg, 'character_creator')
const filled = fillWorkflow(template, 'character_creator', fields)
const run = await savePreparedRun(cfg, {
  workflowId: 'character_creator', label: 'smoke-aria', fields,
  workflow: filled.workflow, changes: filled.changes, warnings: filled.warnings,
})
console.log('PREPARED', run.runId, 'changes=', filled.changes.length)
for (const c of filled.changes) console.log('  ', c.field, ':', c.before, '→', c.after)

if (preflightOnly) {
  const pre = await preflightRun(cfg, filled.workflow, 'character_creator', {})
  console.log('PREFLIGHT', JSON.stringify({ ok: pre.ok, issues: pre.issues, warnings: pre.warnings, profile: pre.profile, runtimeSummary: pre.runtimeSummary }, null, 2))
  process.exit(pre.ok ? 0 : 2)
}

const submitted = await submitRun(cfg, run.runId)
console.log('SUBMIT', submitted.status, 'promptId=', submitted.run.promptId ?? null)
if (submitted.status === 'blocked') {
  console.log(JSON.stringify(submitted.issues, null, 2))
  process.exit(2)
}
console.log('RUN', submitted.run.runId)
if (submitOnly) process.exit(0)

const timeoutMs = Number(process.env.SMOKE_TIMEOUT_MS) > 0 ? Number(process.env.SMOKE_TIMEOUT_MS) : 30 * 60 * 1000
let last = ''
const timer = setInterval(async () => {
  try {
    const { loadRun } = await import('../lib/jobs.js')
    const cur = await loadRun(cfg, run.runId)
    const line = `${cur.status} ${cur.elapsedSeconds ?? 0}s`
    if (line !== last) { last = line; console.log('PROGRESS', line) }
  } catch { /* ignore */ }
}, 5000)
timer.unref?.()
const final = await waitForRun(cfg, run.runId, { timeoutMs })
clearInterval(timer)
const view = publicRunView(cfg, final)
console.log('FINAL', JSON.stringify(view, null, 2))
if (view.status !== 'completed') process.exitCode = 1
