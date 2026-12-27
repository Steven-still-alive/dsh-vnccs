#!/usr/bin/env node
/** Offline regression tests. No ComfyUI required (live tests live in test-live.mjs). */
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { WORKFLOWS, FIELDS, MODEL_PROFILES, JSON_TARGETS } from '../lib/schema.js'
import {
  loadWorkflowTemplate, fillWorkflow, readFieldValue, findFieldDefinition, readRolePath,
  describeTargets,
} from '../lib/workflow.js'
import { buildApiPrompt } from '../lib/prompt.js'
import { browserLaunchArgs } from '../lib/cdp.js'
import { runDir } from '../lib/jobs.js'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cfg = resolveConfig({ runsDir: path.join(pluginDir, 'dev', 'test-runs') }, pluginDir)
let checks = 0
const ok = (cond, msg) => { assert.ok(cond, msg); checks += 1 }
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); checks += 1 }

function resolveSampleRead(wfId, key) {
  const def = findFieldDefinition(wfId, key)
  if (def) {
    if (def.special) throw new Error('special field')
    return [def.bind.role, def.bind.path]
  }
  const [role, ...rest] = key.split('.')
  return [role, rest.join('.')]
}

const sampleFields = {
  character_creator: {
    'character.name': 'Aria', 'character.sex': 'female', 'character.age': 19, 'character.hair': 'silver hair, long hair',
    'character.eyes': 'red eyes', 'character.race': 'elf', 'character.framing': 'Full_body', 'character.nsfw': false,
    'character.background_color': 'Transparent', 'generation.steps': 8, 'generation.cfg': 1, 'model_profile': 'qwen_turbo',
    'poses.count': 8, 'poses.mesh.age': 19, 'poses.mesh.gender': 0, 'poses.export.user_prompt': 'soft studio light',
    'generator.pose_generation.target_size': 1024,
  },
  character_cloner: {
    'character.name': 'CloneTest', 'character.sex': 'male', 'character.age': 33, 'character.hair': 'brown hair',
    'model_profile': 'qwen_turbo', 'poses.count': 4,
  },
  character_clothes: {
    character: 'Aria', 'outfit.name': 'Moonlit Armor', 'outfit.top': 'silver breastplate', 'outfit.bottom': 'dark battle skirt',
    'outfit.head': 'silver circlet', 'outfit.shoes': 'steel greaves', 'outfit.mode': 'generate', 'model_profile': 'qwen_turbo',
    'poses.count': 6,
  },
  character_emotions: {
    'emotion.model': 'QI2', 'emotion.character': 'Aria', 'emotion.costumes': ['Original', 'Moonlit Armor'],
    'emotion.emotions': ['happy', 'angry'], 'emotion.settings.steps': 8, 'model_profile': 'qwen_turbo',
    'generator.emotion_generation.target_size': 1024,
  },
  additional_poses: {
    'additional.character': 'Aria', 'additional.costume': 'Original', 'additional.emotion': 'Neutral',
    'additional.sprite': 'sprite_pose_0001.png', 'poses.count': 1, 'model_profile': 'qwen_turbo',
  },
  background_creator: {
    'background.name': 'Rainy Library', 'background.editor.scene_description': 'old library at night with rain outside',
    'background.editor.front': 'wooden reading desk', 'background.editor.attributes.scene_type': 'Interior',
    'background.editor.aspect': '16:9', 'background.editor.variants': ['Night', { name: 'Rainy Dawn', time: 'Morning', weather: 'light rain' }],
    'background.seed': 42, 'model_profile': 'qwen_turbo', 'generator.upscaler.mode': 'off',
  },
  cg_creator: {
    'cg.background_id': 'bg-123', 'cg.selected_image_id': 'img-456', 'cg.settings.prompt': 'low angle from the window',
    'cg.settings.aspect': '16:9', 'cg.settings.generation.steps': 8, 'cg.model_settings.steps': 20, 'model_profile': 'qwen_turbo',
  },
}

for (const [wfId, def] of Object.entries(WORKFLOWS)) {
  console.log(`\n=== ${wfId} ===`)
  const template = await loadWorkflowTemplate(cfg, wfId)
  const originalText = JSON.stringify(template)

  // 1) every declared semantic field resolves to a current value
  for (const f of FIELDS[wfId]) {
    let value
    try { value = readFieldValue(template, wfId, f) } catch (error) {
      throw new Error(`${wfId} 字段 ${f.key} 无法读取默认值：${error.message}`)
    }
    if (value === undefined) throw new Error(`${wfId} 字段 ${f.key} 默认值为 undefined`)
    checks += 1
  }
  console.log(`  semantic fields readable: ${FIELDS[wfId].length}`)

  // 2) convert pristine template to API prompt
  const prompt0 = buildApiPrompt(template)
  eq(Object.keys(prompt0).length, template.nodes.length, `${wfId}: every node converts`)
  ok(Object.values(prompt0).every((n) => typeof n.class_type === 'string' && n.inputs && typeof n.inputs === 'object'), `${wfId}: prompt shape`)
  for (const n of template.nodes) {
    if (n.type === 'PreviewImage') continue
    const t = JSON_TARGETS[n.type]
    if (t) ok(typeof prompt0[String(n.id)].inputs[t.input] === 'string', `${wfId}: ${n.type} sends ${t.input}`)
  }
  console.log(`  prompt nodes: ${Object.keys(prompt0).length}; targets: ${describeTargets(template, wfId).map((t) => t.role + '→' + t.nodeType).join(', ')}`)

  // 3) fill sample fields
  const sample = sampleFields[wfId]
  const filled = fillWorkflow(template, wfId, sample)
  ok(filled.changes.length > 0, `${wfId}: changes recorded (${filled.changes.length})`)
  eq(JSON.stringify(template), originalText, `${wfId}: original template not mutated`)
  const prompt1 = buildApiPrompt(filled.workflow)
  eq(Object.keys(prompt1).length, template.nodes.length, `${wfId}: filled workflow still converts`)
  for (const [k, v] of Object.entries(sample)) {
    let got
    try { got = readRolePath(filled.workflow, wfId, ...resolveSampleRead(wfId, k)) } catch { continue }
    if (!got || !got.exists) continue
    // special multi-write fields are verified by targeted assertions below; regular/simple reads must match
    eq(got.value, v, `${wfId}: ${k} landed as requested`)
  }
  console.log(`  changed: ${filled.changes.length}; ${filled.changes.slice(0, 6).map((c) => c.field).join(' | ')}${filled.changes.length > 6 ? ' | …' : ''}`)

  // 4) model profile applied consistently (qwen_base then qwen_turbo)
  for (const profileId of Object.keys(MODEL_PROFILES)) {
    const p = fillWorkflow(template, wfId, { model_profile: profileId })
    const profile = MODEL_PROFILES[profileId]
    const plain = JSON.stringify(p.workflow)
    // Control-center-driven stages select by catalog label; the others carry the diffusion filename.
    const controlOnly = ['character_cloner', 'character_clothes', 'additional_poses'].includes(wfId)
    ok(controlOnly ? plain.includes(profile.label) : plain.includes(profile.diffusion), `${wfId}: ${profileId} selects Qwen weights`)
  }
  console.log('  model profiles: applied')
}

// targeted assertions for special/synced fields
{
  const t = await loadWorkflowTemplate(cfg, 'character_creator')
  const f = fillWorkflow(t, 'character_creator', sampleFields.character_creator)
  const w = f.workflow
  eq(readRolePath(w, 'character_creator', 'character', 'character_info.name').value, 'Aria')
  eq(readRolePath(w, 'character_creator', 'generator', 'character_name').value, 'Aria')
  eq(readRolePath(w, 'character_creator', 'generator', 'gender').value, 'female')
  eq(readRolePath(w, 'character_creator', 'generator', 'nsfw_enabled').value, false)
  eq(readRolePath(w, 'character_creator', 'character', 'preview_valid').value, false)
  eq(readRolePath(w, 'character_creator', 'character', 'gen_settings.diffusion_model_name').value, MODEL_PROFILES.qwen_turbo.diffusion)
  eq(readRolePath(w, 'character_creator', 'control', 'selected_model').value, MODEL_PROFILES.qwen_turbo.label)
  eq(readRolePath(w, 'character_creator', 'poses', 'poses').value.length, 8)
  eq(readRolePath(w, 'character_creator', 'poses', 'pose_prompts').value.length, 8)
  eq(readRolePath(w, 'character_creator', 'poses', 'characters').value[0].poses.length, 8)
  eq(readRolePath(w, 'character_creator', 'poses', 'characters').value[0].mesh.age, 19)
  eq(readRolePath(w, 'character_creator', 'poses', 'mesh').value.gender, 0)
  console.log('\ncreator sync assertions passed')
}
{
  const t = await loadWorkflowTemplate(cfg, 'character_emotions')
  const f = fillWorkflow(t, 'character_emotions', sampleFields.character_emotions)
  const w = f.workflow
  eq(readRolePath(w, 'character_emotions', 'emotion', 'character').value, 'Aria')
  eq(readRolePath(w, 'character_emotions', 'generator', 'character_name').value, 'Aria')
  eq(readRolePath(w, 'character_emotions', 'generator', 'emotion_pairs').value.length, 4)
  eq(readRolePath(w, 'character_emotions', 'generator', 'emotion_pairs').value[3], { costume: 'Moonlit Armor', emotion: 'angry' })
  eq(readRolePath(w, 'character_emotions', 'emotion', 'settings.diffusion_model_name').value, MODEL_PROFILES.qwen_turbo.diffusion)
  eq(readRolePath(w, 'character_emotions', 'emotion', 'settings.steps').value, 8)
  const p = buildApiPrompt(w)['405'].inputs
  ok(p.emotion_pairs === undefined && typeof p.widget_data === 'string')
  ok(JSON.parse(p.widget_data).emotion_pairs.length === 4)
  console.log('emotions sync assertions passed')
}
{
  const t = await loadWorkflowTemplate(cfg, 'character_clothes')
  const f = fillWorkflow(t, 'character_clothes', sampleFields.character_clothes)
  const w = f.workflow
  eq(readRolePath(w, 'character_clothes', 'designer', 'costume').value, 'Moonlit Armor')
  eq(readRolePath(w, 'character_clothes', 'designer', 'activeTab').value, 'generate')
  eq(readRolePath(w, 'character_clothes', 'designer', 'costume_info.top').value, 'silver breastplate')
  eq(readRolePath(w, 'character_clothes', 'generator', 'costume').value, 'Moonlit Armor')
  eq(readRolePath(w, 'character_clothes', 'generator', 'character_name').value, 'Aria')
  console.log('clothes sync assertions passed')
}
{
  const t = await loadWorkflowTemplate(cfg, 'background_creator')
  const f = fillWorkflow(t, 'background_creator', sampleFields.background_creator)
  const w = f.workflow
  const vars = readRolePath(w, 'background_creator', 'background', 'editor.variants').value
  eq(vars.length, 2)
  eq(vars[0], { id: 'night', name: 'Night', time: 'Night', weather: '', additional_details: '' })
  eq(vars[1].id, 'rainy-dawn')
  eq(readRolePath(w, 'background_creator', 'background', 'editor.generation.diffusion_model_name').value, MODEL_PROFILES.qwen_turbo.diffusion)
  eq(JSON.parse(buildApiPrompt(w)['1'].inputs.background_data).editor.variants.length, 2)
  console.log('background sync assertions passed')
}
{
  const t = await loadWorkflowTemplate(cfg, 'character_creator')
  assert.throws(() => fillWorkflow(t, 'character_creator', { 'character.nope': 'x' }), /未知字段|不存在/)
  assert.throws(() => fillWorkflow(t, 'character_creator', { 'character.age': 'old' }), /需要整数/)
  assert.throws(() => fillWorkflow(t, 'character_creator', { 'character.nsfw': 'yes' }), /需要 boolean/)
  assert.throws(() => fillWorkflow(t, 'character_creator', { model_profile: 'sdxl_magic' }), /只能是/)
  assert.throws(() => fillWorkflow(t, 'character_creator', { 'poses.count': 99 }), /不能大于|超出/)
  checks += 5
  console.log('\nnegative validation assertions passed')
}
{
  const cdpArgs = browserLaunchArgs(9333, 'C:\\isolated-profile', 'http://127.0.0.1:8190/')
  ok(cdpArgs.includes('--remote-debugging-address=127.0.0.1'), 'CDP must bind explicitly to loopback')
  ok(!cdpArgs.some((a) => a.startsWith('--remote-allow-origins')), 'CDP must not allow wildcard browser origins')
  ok(!cdpArgs.includes('--no-sandbox'), 'headless Chrome must keep its sandbox')
  ok(cdpArgs.includes('--user-data-dir=C:\\isolated-profile'), 'Chrome must use the dedicated profile')
  ok(cdpArgs.at(-1) === 'http://127.0.0.1:8190/', 'Chrome starts on the local VNCCS URL')
  for (const bad of ['.', '..', '../escape', 'a/b', 'a\\b', '.hidden', '', '../x']) {
    assert.throws(() => runDir(cfg, bad), /非法 runId/u, `runDir rejects ${JSON.stringify(bad)}`)
    checks += 1
  }
  ok(runDir(cfg, '20261227-160403-outfit-smoke-ad8f').startsWith(cfg.runsDir), 'normal runId stays inside runsDir')
  ok(runDir(cfg, 'label-with..dots-ok').startsWith(cfg.runsDir), 'interior dots are safe and accepted')
  console.log('security hardening assertions passed')
}
console.log(`\nALL OFFLINE TESTS PASSED — ${checks} checks`)
