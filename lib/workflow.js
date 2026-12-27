/** Load, introspect, patch and validate VNCCS UI-format workflows. */
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  FIELDS, MODEL_PROFILES, WORKFLOWS, JSON_TARGETS, NODE_ROLES,
} from './schema.js'
import {
  cloneJson, getAt, setExisting, parsePath, valueType, preview, safeSegment,
} from './util.js'
import { getCharacterConfig } from './comfy.js'

export function templatePath(cfg, workflowId) {
  const def = WORKFLOWS[workflowId]
  if (!def) throw new Error(`未知工作流 ${workflowId}；可选：${Object.keys(WORKFLOWS).join(', ')}`)
  return path.join(cfg.vnccsDir, 'workflows', def.file)
}

export async function loadWorkflowTemplate(cfg, workflowId) {
  const file = templatePath(cfg, workflowId)
  let text
  try { text = await fsp.readFile(file, 'utf8') } catch (error) {
    throw new Error(`读不到 VNCCS 官方工作流模板 ${file}：${error.message}`)
  }
  const wf = JSON.parse(text)
  if (!Array.isArray(wf.nodes)) throw new Error(`工作流模板格式异常：${file}`)
  return wf
}

export async function vnccsPackageInfo(cfg) {
  const dir = cfg.vnccsDir
  const info = { dir, version: null, repo: null, workflows: [] }
  try {
    const pyproject = await fsp.readFile(path.join(dir, 'pyproject.toml'), 'utf8')
    info.version = pyproject.match(/^\s*version\s*=\s*"([^"]+)"/mu)?.[1] ?? null
    info.repo = pyproject.match(/^\s*Repository\s*=\s*"([^"]+)"/mu)?.[1] ?? null
  } catch { /* reported as unknown */ }
  try {
    info.workflows = (await fsp.readdir(path.join(dir, 'workflows'))).filter((f) => f.endsWith('.json')).sort()
  } catch { /* handled by status */ }
  return info
}

function nodeTypeFromRemote(parsed, fallback) {
  if (typeof parsed === 'string') return JSON.parse(parsed)
  return parsed ?? fallback
}

export function resolveRoleNode(workflow, workflowId, roleOrType) {
  const def = WORKFLOWS[workflowId]
  let mapped = def?.aliases?.[roleOrType] ?? roleOrType
  // In the cloner workflow the character-info state node is called `cloner`,
  // while the shared semantic field group is named `character.*`.
  if (!def?.aliases?.[roleOrType] && roleOrType === 'character' && def?.aliases?.cloner) mapped = def.aliases.cloner
  const node = workflow.nodes.find((n) => n.type === mapped)
  if (!node) {
    const available = [...new Set(workflow.nodes.map((n) => n.type))].join(', ')
    throw new Error(`工作流 ${workflowId} 没有节点 ${mapped}（请求的角色=${roleOrType}）；实际节点：${available}`)
  }
  return node
}

export function listRoles(workflowId) {
  return NODE_ROLES[workflowId] ?? []
}

/* -------------------------------------------------- state access (UI workflow) */

export function readRolePath(workflow, workflowId, roleOrType, dottedPath) {
  const node = resolveRoleNode(workflow, workflowId, roleOrType)
  const parts = parsePath(dottedPath)
  if (node.type === 'EmotionGeneratorV2') {
    const w = node.widgets_values ?? []
    const head = parts[0]
    if (head === 'settings') {
      const state = JSON.parse(w[1] ?? '{}')
      return getAt(state, parts.slice(1).join('.'))
    }
    const parseList = (v) => {
      if (typeof v !== 'string') return v
      try { return JSON.parse(v) } catch { return v }
    }
    const direct = { model: w[0], prompt_style: w[2], character: w[3], costumes: parseList(w[4]), emotions: parseList(w[5]) }
    if (!(head in direct)) return { exists: false, value: undefined }
    if (parts.length === 1) return { exists: true, value: direct[head] }
    return getAt(direct[head], parts.slice(1).join('.'))
  }
  const target = JSON_TARGETS[node.type]
  if (!target) throw new Error(`节点 ${node.type} 没有可编辑的 JSON 状态`)
  const w = node.widgets_values ?? []
  if (typeof w[target.widget] !== 'string') return { exists: false, value: undefined }
  let state
  try { state = JSON.parse(w[target.widget]) } catch { throw new Error(`节点 ${node.type} 的 JSON 状态无法解析`) }
  return getAt(state, dottedPath)
}

export function writeRolePath(workflow, workflowId, roleOrType, dottedPath, value) {
  const node = resolveRoleNode(workflow, workflowId, roleOrType)
  const parts = parsePath(dottedPath)
  if (node.type === 'EmotionGeneratorV2') {
    const w = node.widgets_values ?? []
    const head = parts[0]
    if (head === 'settings') {
      const state = JSON.parse(w[1] ?? '{}')
      setExisting(state, parts.slice(1).join('.'), value)
      w[1] = JSON.stringify(state)
      return
    }
    if (parts.length === 1 && head === 'model') { w[0] = value; return }
    if (parts.length === 1 && head === 'prompt_style') { w[2] = value; return }
    if (parts.length === 1 && head === 'character') { w[3] = value; return }
    if (parts.length === 1 && head === 'costumes') { w[4] = JSON.stringify(value); return }
    if (parts.length === 1 && head === 'emotions') { w[5] = JSON.stringify(value); return }
    throw new Error(`EmotionGeneratorV2 不支持字段 ${dottedPath}`)
  }
  const target = JSON_TARGETS[node.type]
  if (!target) throw new Error(`节点 ${node.type} 没有可编辑的 JSON 状态`)
  const w = node.widgets_values ?? []
  const state = JSON.parse(w[target.widget] ?? '{}')
  setExisting(state, dottedPath, value)
  node.widgets_values[target.widget] = JSON.stringify(state)
}

/* ----------------------------------------------------------- field metadata */

export function fieldDefinitions(workflowId) {
  return FIELDS[workflowId] ?? []
}

export function findFieldDefinition(workflowId, key) {
  return fieldDefinitions(workflowId).find((f) => f.key === key)
}

function specialReadDefault(workflow, workflowId, def) {
  const wf = workflow
  const s = def.special
  if (s === 'character.name' || s === 'cloner.name') {
    return readRolePath(wf, workflowId, workflowId === 'character_cloner' ? 'cloner' : 'character', 'character').value
  }
  if (s === 'character.sex') return readRolePath(wf, workflowId, 'character', 'character_info.sex').value
  if (s === 'character.nsfw') return readRolePath(wf, workflowId, 'character', 'character_info.nsfw').value
  if (s === 'poses.count') {
    const v = readRolePath(wf, workflowId, 'poses', 'poses').value ?? readRolePath(wf, workflowId, 'poses', 'characters.0.poses').value
    return Array.isArray(v) ? v.length : undefined
  }
  if (s === 'poses.mesh') return readRolePath(wf, workflowId, 'poses', `characters.0.mesh.${def.path}`).value
  if (s === 'clothes.character') return readRolePath(wf, workflowId, 'designer', 'character').value
  if (s === 'clothes.name') return readRolePath(wf, workflowId, 'designer', 'costume').value
  if (s === 'clothes.desc') return readRolePath(wf, workflowId, 'designer', `costume_info.${def.part}`).value
  if (s === 'clothes.mode') return readRolePath(wf, workflowId, 'designer', 'activeTab').value
  if (s === 'emotions.character') return readRolePath(wf, workflowId, 'emotion', 'character').value
  if (s === 'emotions.costumes') return readRolePath(wf, workflowId, 'emotion', 'costumes').value
  if (s === 'emotions.emotions') return readRolePath(wf, workflowId, 'emotion', 'emotions').value
  if (s === 'background.variants') return readRolePath(wf, workflowId, 'background', 'editor.variants').value
  if (s === 'background.seed') return resolveRoleNode(wf, workflowId, 'background').widgets_values?.[0]
  if (s === 'model_profile') {
    let model
    if (workflowId === 'character_emotions') model = readRolePath(wf, workflowId, 'emotion', 'settings.diffusion_model_name').value
    else if (workflowId === 'cg_creator') model = readRolePath(wf, workflowId, 'cg', 'settings.generation.diffusion_model_name').value
    else if (workflowId === 'background_creator') model = readRolePath(wf, workflowId, 'background', 'editor.generation.diffusion_model_name').value
    else if (workflowId === 'character_creator') model = readRolePath(wf, workflowId, 'character', 'gen_settings.diffusion_model_name').value
    else if (wf.nodes.some((n) => n.type === 'VNCCS_ControlCenter')) {
      const label = readRolePath(wf, workflowId, 'control', 'selected_model').value
      return Object.entries(MODEL_PROFILES).find(([, p]) => p.label === label)?.[0] ?? null
    }
    return Object.entries(MODEL_PROFILES).find(([, p]) => p.diffusion === model)?.[0] ?? null
  }
  return undefined
}

export function readFieldValue(workflow, workflowId, def) {
  if (def.special) return specialReadDefault(workflow, workflowId, def)
  const { role, path: p } = def.bind
  return readRolePath(workflow, workflowId, role, p).value
}

/** Compact description of each editable super-node and its state's top-level keys. */
export function describeTargets(workflow, workflowId) {
  const out = []
  for (const role of listRoles(workflowId)) {
    let node
    try { node = resolveRoleNode(workflow, workflowId, role) } catch { continue }
    if (node.type === 'EmotionGeneratorV2') {
      out.push({
        role, nodeType: node.type, stateKeys: ['model', 'settings', 'prompt_style', 'character', 'costumes', 'emotions'],
        sampleSettingsKeys: Object.keys(JSON.parse(node.widgets_values?.[1] ?? '{}')),
      })
      continue
    }
    const target = JSON_TARGETS[node.type]
    let keys = []
    try { keys = Object.keys(JSON.parse(node.widgets_values?.[target.widget] ?? '{}')) } catch { /* ignore */ }
    out.push({ role, nodeType: node.type, stateKeys: keys })
  }
  return out
}

/**
 * Best-effort live enrichment for the Clothes workflow: its template carries
 * the appearance of a demo character ("Alina"). When the user picks an
 * existing character and the VNCCS instance is reachable, copy that
 * character's real info into the ClothesDesigner state and sync gender/NSFW.
 * Offline fill-only still works; it just keeps the template's stale fields and
 * returns a warning.
 */
export async function hydrateClothesCharacter(cfg, workflowId, workflow, fields, changes, warnings, { signal } = {}) {
  if (workflowId !== 'character_clothes' || !Object.prototype.hasOwnProperty.call(fields, 'character')) return false
  const name = String(fields.character ?? '').trim()
  if (!name) return false
  let config
  try { config = await getCharacterConfig(cfg.comfyUrl, name, { timeoutMs: 5000, signal }) } catch (error) {
    warnings.push(`未能从 VNCCS 读取角色「${name}」的资料（${error.message}）；服装工作流保留模板的角色外观字段，run 前请确认。`)
    return false
  }
  const info = config?.character_info
  if (!info || typeof info !== 'object') {
    warnings.push(`VNCCS 没有返回角色「${name}」的 character_info；服装工作流保留模板外观字段。`)
    return false
  }
  const before = new Map()
  for (const key of ['sex', 'age', 'race', 'skin_color', 'hair', 'eyes', 'face', 'body', 'breast_size', 'additional_details', 'nsfw', 'aesthetics', 'negative_prompt', 'lora_prompt', 'background_color', 'framing', 'style', 'custom_style', 'style_prompt', 'style_label', 'style_description', 'style_reference', 'lora_prompt']) {
    if (!(key in info)) continue
    const got = readRolePath(workflow, workflowId, 'designer', `character_info.${key}`)
    if (!got.exists) continue
    before.set(key, got.value)
    if (JSON.stringify(got.value) !== JSON.stringify(info[key])) writeRolePath(workflow, workflowId, 'designer', `character_info.${key}`, info[key])
  }
  for (const [key, oldValue] of before.entries()) {
    if (JSON.stringify(oldValue) !== JSON.stringify(info[key])) changes.push({ field: `character_info.${key}（从 VNCCS 角色资料刷新）`, before: preview(oldValue), after: preview(info[key]) })
  }
  const sex = normalizeSex(info.sex)
  if (sex) {
    const old = readRolePath(workflow, workflowId, 'generator', 'gender').value
    if (old !== sex) { writeRolePath(workflow, workflowId, 'generator', 'gender', sex); changes.push({ field: 'character_info.sex → generator.gender', before: preview(old), after: preview(sex) }) }
  }
  if (typeof info.nsfw === 'boolean') {
    const old = readRolePath(workflow, workflowId, 'generator', 'nsfw_enabled').value
    if (old !== info.nsfw) { writeRolePath(workflow, workflowId, 'generator', 'nsfw_enabled', info.nsfw); changes.push({ field: 'character_info.nsfw → generator.nsfw_enabled', before: preview(old), after: preview(info.nsfw) }) }
  }
  return true
}

/* ----------------------------------------------------------- fill operations */

function categoryOfType(type) {
  if (type === 'integer' || type === 'number') return 'number'
  return type
}

function normalizeSex(value) {
  const s = String(value).trim().toLowerCase()
  if (['female', 'f', 'woman', '女', '女性'].includes(s)) return 'female'
  if (['male', 'm', 'man', '男', '男性'].includes(s)) return 'male'
  return s
}

/**
 * Fill a cloned workflow document.
 * @returns {{workflow: object, changes: object[], warnings: string[]}}
 */
export function fillWorkflow(workflowInput, workflowId, fields = {}) {
  const wf = cloneJson(workflowInput)
  const changes = []
  const warnings = []
  if (!WORKFLOWS[workflowId]) throw new Error(`未知工作流 ${workflowId}`)
  if (fields === null || typeof fields !== 'object' || Array.isArray(fields)) throw new Error('fields 必须是对象：{ "字段路径": 值 }')

  const same = (a, b) => {
    if (Object.is(a, b)) return true
    if (a && b && typeof a === 'object' && typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b)
    return false
  }
  const record = (field, before, after) => {
    if (same(before, after)) return
    changes.push({ field, before: preview(before), after: preview(after) })
  }
  const write = (role, p, value, field = `${role}.${p}`) => {
    const before = readRolePath(wf, workflowId, role, p).value
    writeRolePath(wf, workflowId, role, p, value)
    record(field, before, value)
  }
  const writeIfExists = (role, p, value, field) => {
    const got = readRolePath(wf, workflowId, role, p)
    if (!got.exists) return false
    write(role, p, value, field ?? `${role}.${p}`)
    return true
  }
  const writeWidgetScalar = (role, index, value, field) => {
    const node = resolveRoleNode(wf, workflowId, role)
    const before = node.widgets_values?.[index]
    if (!same(before, value)) { node.widgets_values[index] = value; record(field, before, value) }
  }
  const normalizeValue = (def, value) => {
    const t = def.type
    if (t === 'boolean') {
      if (typeof value !== 'boolean') throw new Error(`${def.key} 需要 boolean，收到 ${valueType(value)}`)
    } else if (t === 'integer') {
      if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${def.key} 需要整数，收到 ${preview(value, 60)}`)
    } else if (t === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${def.key} 需要有限数字，收到 ${preview(value, 60)}`)
    } else if (t === 'string') {
      if (typeof value !== 'string') throw new Error(`${def.key} 需要字符串，收到 ${valueType(value)}`)
      if (value.length === 0 && !['background.editor.negative', 'background.editor.prompt', 'character.custom_style', 'outfit.head', 'outfit.face'].includes(def.key)) {
        // empty strings are legal for optional fields; keep this branch for future stricter rules
      }
    } else if (t === 'array') {
      if (!Array.isArray(value)) throw new Error(`${def.key} 需要数组，收到 ${valueType(value)}`)
    } else if (t === 'object') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${def.key} 需要对象，收到 ${valueType(value)}`)
    }
    if (def.enum && !def.enum.includes(value)) throw new Error(`${def.key} 只能是 ${def.enum.join(' / ')}，收到 ${preview(value, 60)}`)
    if (typeof value === 'number') {
      if (Number.isFinite(def.min) && value < def.min) throw new Error(`${def.key} 不能小于 ${def.min}`)
      if (Number.isFinite(def.max) && value > def.max) throw new Error(`${def.key} 不能大于 ${def.max}`)
    }
    return value
  }

  const applyModelProfile = (profileName) => {
    const profile = MODEL_PROFILES[profileName]
    if (!profile) throw new Error(`model_profile 只能是 ${Object.keys(MODEL_PROFILES).join(' / ')}`)
    const tag = (suffix) => `model_profile → ${suffix}`
    const hasControl = wf.nodes.some((n) => n.type === 'VNCCS_ControlCenter')
    if (hasControl) {
      writeIfExists('control', 'active_kind', 'QI2', tag('control.active_kind'))
      writeIfExists('control', 'selected_models.QI2:unet', profile.label, tag('control.selected_models.QI2:unet'))
      writeIfExists('control', 'selected_model', profile.label, tag('control.selected_model'))
      writeIfExists('control', 'selected_type', 'unet', tag('control.selected_type'))
      writeIfExists('control', 'selected_types_by_kind.QI2', 'unet', tag('control.selected_types_by_kind.QI2'))
    }
    if (workflowId === 'character_creator') {
      writeIfExists('character', 'gen_settings.generation_mode', 'qi2', tag('generation.mode'))
      writeIfExists('character', 'gen_settings.background_model_kind', 'qi2', tag('gen_settings.background_model_kind'))
      for (const [key, value] of [['diffusion_model_name', profile.diffusion], ['clip_name', profile.clip], ['vae_name', profile.vae]]) {
        writeIfExists('character', `gen_settings.${key}`, value, tag(`gen_settings.${key}`))
        writeIfExists('character', `gen_settings.mode_settings.qi2.${key}`, value, tag(`gen_settings.mode_settings.qi2.${key}`))
      }
    } else if (workflowId === 'character_emotions') {
      writeIfExists('emotion', 'model', 'QI2', tag('emotion.model'))
      writeIfExists('emotion', 'settings.generation_mode', 'qi2', tag('emotion.settings.generation_mode'))
      for (const [key, value] of [['diffusion_model_name', profile.diffusion], ['clip_name', profile.clip], ['vae_name', profile.vae]]) {
        writeIfExists('emotion', `settings.${key}`, value, tag(`emotion.settings.${key}`))
        writeIfExists('emotion', `settings.mode_settings.qi2.${key}`, value, tag(`emotion.settings.mode_settings.qi2.${key}`))
      }
    } else if (workflowId === 'background_creator') {
      writeIfExists('background', 'editor.generation.model_type', 'qi2', tag('background.editor.generation.model_type'))
      writeIfExists('background', 'editor.generation.diffusion_model_name', profile.diffusion, tag('background.editor.generation.diffusion_model_name'))
      writeIfExists('background', 'editor.generation_profiles.qi2.diffusion_model_name', profile.diffusion, tag('background.editor.generation_profiles.qi2.diffusion_model_name'))
    } else if (workflowId === 'cg_creator') {
      writeIfExists('cg', 'settings.generation.diffusion_model_name', profile.diffusion, tag('cg.settings.generation.diffusion_model_name'))
    }
  }

  for (const [key, rawValue] of Object.entries(fields)) {
    if (rawValue === undefined) continue
    const def = findFieldDefinition(workflowId, key)
    if (def) {
      normalizeValue(def, rawValue)
      const s = def.special
      if (!s) {
        write(def.bind.role, def.bind.path, rawValue, def.key)
        continue
      }
      if (s === 'character.name' || s === 'cloner.name') {
        const role = workflowId === 'character_cloner' ? 'cloner' : 'character'
        const name = String(rawValue).trim()
        if (!name) throw new Error('character.name 不能为空')
        if (!/^[A-Za-z0-9 _-]{1,120}$/u.test(name)) throw new Error('character.name 必须符合 VNCCS 命名规则：仅英文字母、数字、空格、下划线、连字符，1–120 个字符（可用 Aria、CloneTest）')
        write(role, 'character', name, 'character.name')
        write(role, 'character_info.name', name, 'character.name → character_info.name')
        if (workflowId === 'character_cloner') {
          writeIfExists(role, 'source_images_character', name, 'character.name → source_images_character')
          writeIfExists(role, 'selected_preview_sprite.character', name, 'character.name → selected_preview_sprite.character')
        }
        writeIfExists(role, 'preview_valid', false, 'character.name → preview_valid=false')
        writeIfExists('generator', 'character_name', name, 'character.name → generator.character_name')
      } else if (s === 'character.sex') {
        const sex = normalizeSex(rawValue)
        if (!sex) throw new Error('character.sex 不能为空')
        write('character', 'character_info.sex', sex, 'character.sex')
        writeIfExists('generator', 'gender', sex, 'character.sex → generator.gender')
      } else if (s === 'character.nsfw') {
        write('character', 'character_info.nsfw', rawValue, 'character.nsfw')
        writeIfExists('generator', 'nsfw_enabled', rawValue, 'character.nsfw → generator.nsfw_enabled')
      } else if (s === 'poses.count') {
        const n = rawValue
        const beforeState = JSON.parse(resolveRoleNode(wf, workflowId, 'poses').widgets_values[0])
        const state = JSON.parse(resolveRoleNode(wf, workflowId, 'poses').widgets_values[0])
        for (const arr of [state.poses, state.pose_prompts, state.lighting_prompts, ...(state.characters ?? []).flatMap((c) => [c.poses])]) {
          if (Array.isArray(arr) && arr.length > n) arr.length = n
        }
        if (!Array.isArray(state.poses) || state.poses.length < n) throw new Error(`poses.count=${n} 超出模板姿势数量`)
        resolveRoleNode(wf, workflowId, 'poses').widgets_values[0] = JSON.stringify(state)
        record('poses.count', beforeState.poses?.length, n)
      } else if (s === 'poses.mesh') {
        const p = `mesh.${def.path}`
        const stateBefore = JSON.parse(resolveRoleNode(wf, workflowId, 'poses').widgets_values[0])
        const state = JSON.parse(resolveRoleNode(wf, workflowId, 'poses').widgets_values[0])
        setExisting(state, p, rawValue)
        if (Array.isArray(state.characters) && state.characters[0]?.mesh) state.characters[0].mesh[def.path] = rawValue
        else if (Array.isArray(state.characters) && state.characters[0]) state.characters[0].mesh = { ...state.characters[0].mesh, [def.path]: rawValue }
        resolveRoleNode(wf, workflowId, 'poses').widgets_values[0] = JSON.stringify(state)
        record(def.key, getAt(stateBefore, p).value, rawValue)
      } else if (s === 'clothes.character') {
        const name = String(rawValue).trim()
        if (!name) throw new Error('character 不能为空')
        write('designer', 'character', name, 'character')
        writeIfExists('designer', 'selected_preview_sprite.character', name, 'character → selected_preview_sprite.character')
        writeIfExists('designer', 'character_info.name', name, 'character → character_info.name')
        writeIfExists('generator', 'character_name', name, 'character → generator.character_name')
      } else if (s === 'clothes.name') {
        const name = String(rawValue).trim()
        if (!name) throw new Error('outfit.name 不能为空')
        if (!/^[A-Za-z0-9 _-]{1,120}$/u.test(name)) throw new Error('outfit.name 必须符合 VNCCS 命名规则：仅英文字母、数字、空格、下划线、连字符，1–120 个字符（例如 Moonlit Armor）')
        write('designer', 'costume', name, 'outfit.name')
        writeIfExists('designer', 'selected_preview_sprite.costume', name, 'outfit.name → selected_preview_sprite.costume')
        writeIfExists('designer', 'costume_revision', '', 'outfit.name → costume_revision=""')
        writeIfExists('generator', 'costume', name, 'outfit.name → generator.costume')
      } else if (s === 'clothes.desc') {
        write('designer', `costume_info.${def.part}`, rawValue, def.key)
        writeIfExists('designer', 'activeTab', 'generate', 'outfit text → activeTab=generate')
        writeIfExists('designer', 'costume_revision', '', 'outfit text → costume_revision=""')
      } else if (s === 'clothes.mode') {
        write('designer', 'activeTab', rawValue, 'outfit.mode')
      } else if (s === 'emotions.character') {
        write('emotion', 'character', rawValue, 'emotion.character')
        writeIfExists('generator', 'character_name', rawValue, 'emotion.character → generator.character_name')
      } else if (s === 'emotions.costumes' || s === 'emotions.emotions') {
        if (!rawValue.every((v) => typeof v === 'string' && v.length > 0)) throw new Error(`${def.key} 必须是非空字符串数组`)
        const part = s === 'emotions.costumes' ? 'costumes' : 'emotions'
        write('emotion', part, rawValue, def.key)
        const costumes = readRolePath(wf, workflowId, 'emotion', 'costumes').value ?? []
        const emotions = readRolePath(wf, workflowId, 'emotion', 'emotions').value ?? []
        const pairs = costumes.flatMap((costume) => emotions.map((emotion) => ({ costume, emotion })))
        writeIfExists('generator', 'emotion_pairs', pairs, 'emotion pairs → generator.emotion_pairs')
      } else if (s === 'background.variants') {
        const used = new Set()
        const variants = rawValue.map((item, i) => {
          if (typeof item === 'string') item = { name: item }
          if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('background.editor.variants 的每一项必须是对象或字符串')
          const name = String(item.name ?? item.id ?? `Variant ${i + 1}`)
          let id = String(item.id ?? safeSegment(name.toLowerCase().replace(/\s+/gu, '-'), `variant-${i + 1}`, 36))
          if (used.has(id)) id = `${id}-${i + 1}`
          used.add(id)
          return { id, name, time: String(item.time ?? name), weather: String(item.weather ?? ''), additional_details: String(item.additional_details ?? '') }
        })
        write('background', 'editor.variants', variants, def.key)
      } else if (s === 'background.seed') {
        writeWidgetScalar('background', 0, rawValue, 'background.seed')
      } else if (s === 'model_profile') {
        applyModelProfile(rawValue)
      } else {
        throw new Error(`未实现的特殊字段 ${key}`)
      }
    } else {
      // raw path into an existing JSON state: <role|nodeType>.<json.path>
      const [role, ...rest] = String(key).split('.')
      if (!role || rest.length === 0) throw new Error(`未知字段 ${key}；请用 vnccs_catalog 查看可用字段`)
      let got
      try { got = readRolePath(wf, workflowId, role, rest.join('.')) } catch (error) {
        throw new Error(`未知字段 ${key}：${error.message}`)
      }
      if (!got.exists) throw new Error(`未知字段 ${key}（状态中不存在）。请用 vnccs_catalog 查看字段`)
      const curCat = categoryOfType(valueType(got.value))
      const newCat = categoryOfType(valueType(rawValue))
      if (curCat !== newCat) throw new Error(`字段 ${key} 当前类型是 ${valueType(got.value)}，不能写入 ${valueType(rawValue)}`)
      if (typeof rawValue === 'number' && !Number.isFinite(rawValue)) throw new Error(`${key} 需要有限数字`)
      const before = got.value
      writeRolePath(wf, workflowId, role, rest.join('.'), rawValue)
      record(key, before, rawValue)
    }
  }
  return { workflow: wf, changes, warnings }
}
