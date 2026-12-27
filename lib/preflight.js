/** Pre-run checks tying together runtime, models and VNCCS asset state. */
import { MODEL_PROFILES } from './schema.js'
import { checkModelCatalog, modelProfileIssues } from './models.js'
import { inspectRuntime, runtimeSummaryText } from './runtime.js'
import { readFieldValue, readRolePath, findFieldDefinition } from './workflow.js'
import { getCharacterCostumes } from './comfy.js'

function getRole(wf, wfId, role, path) {
  try { return readRolePath(wf, wfId, role, path).value } catch { return undefined }
}

export function inferModelProfile(wf, wfId) {
  const def = findFieldDefinition(wfId, 'model_profile')
  if (!def) return null
  return readFieldValue(wf, wfId, def)
}

export async function preflightRun(cfg, wf, wfId, { signal, runtime: providedRuntime } = {}) {
  const issues = []
  const warnings = []
  const runtime = providedRuntime ?? await inspectRuntime(cfg, { signal })
  if (!runtime.online) {
    issues.push(`VNCCS 实例 ${runtime.url} 离线，无法提交`)
  } else {
    if (!runtime.isVnccsInstance) issues.push(`当前 ${runtime.url} 不是可用的 VNCCS 实例：缺少节点 ${runtime.missingCore.join(', ')}`)
    if (runtime.utilsConflict) issues.push('vnccs-utils 存在重复/覆盖（维护分支覆盖了官方节点），请先只保留一个 utils 包')
    if (runtime.missingUtils.length) issues.push(`缺少 VNCCS 工具节点：${runtime.missingUtils.join(', ')}`)
  }
  const catalog = await checkModelCatalog(cfg)
  if (catalog.error) issues.push(catalog.error)
  const profileId = inferModelProfile(wf, wfId)
  if (!profileId || !MODEL_PROFILES[profileId]) {
    issues.push('当前模型配置不是已知的 Qwen 预设（qwen_turbo / qwen_base）；请设置 model_profile 或仅使用 fill_only')
  } else if (!catalog?.profiles?.[profileId]?.ready) {
    for (const msg of modelProfileIssues(profileId, catalog)) issues.push(msg)
  }

  const existing = runtime.characters && typeof runtime.characters === 'object' ? runtime.characters : null
  const hasCharacter = (name) => existing ? Object.prototype.hasOwnProperty.call(existing, name) : null
  if (wfId === 'character_creator') {
    const name = getRole(wf, wfId, 'character', 'character')
    if (!name) issues.push('character.name 为空')
    else if (hasCharacter(name) === true) warnings.push(`角色「${name}」已存在，本次运行会更新其资料并重新生成精灵`)
  } else if (wfId === 'character_cloner') {
    const refs = getRole(wf, wfId, 'cloner', 'source_images')
    if (!Array.isArray(refs) || refs.length === 0) issues.push('角色克隆需要参考图：cloner.source_images 为空（当前版本尚未自动上传本地图片；请先通过 ComfyUI 上传并填写参考描述，或只用 fill_only）')
    else warnings.push('character_cloner 的运行链路属于尚未完成端到端实测的部分，首次建议小批量验证')
  } else if (wfId === 'character_clothes') {
    const name = getRole(wf, wfId, 'designer', 'character')
    if (!name) issues.push('character 为空：请指定已存在的角色')
    else if (hasCharacter(name) === false) issues.push(`角色「${name}」不存在，服装设计需要先创建角色`)
    const tab = getRole(wf, wfId, 'designer', 'activeTab') || 'generate'
    const costume = getRole(wf, wfId, 'designer', 'costume')
    if (!costume || ['naked', 'original'].includes(String(costume).toLowerCase())) issues.push('outfit.name 不能为空且不能是 Naked / Original')
    if (name && hasCharacter(name) !== false) {
      const rawCostumes = await getCharacterCostumes(cfg.comfyUrl, name, { signal })
      if (rawCostumes === null) warnings.push(`无法读取角色「${name}」的服装库`)
      else {
        const names = (Array.isArray(rawCostumes) ? rawCostumes : Object.keys(rawCostumes ?? {})).map((v) => typeof v === 'string' ? v : (v?.name ?? v?.costume ?? ''))
        if (costume && !names.includes(costume)) {
          if (tab === 'clone') issues.push(`克隆服装需要目标服装「${costume}」已存在（当前角色服装：${names.join(', ') || '无'}）`)
          else warnings.push(`目标服装「${costume}」尚不存在；run 模式会在提交前用当前填写的 costume_info 自动创建（fill_only 不会改库）`)
        }
      }
    }
    if (tab === 'clone') {
      if (!getRole(wf, wfId, 'designer', 'clone_image')) issues.push('outfit.mode=clone 但没有 outfit.clone_image 参考图')
    } else {
      const info = getRole(wf, wfId, 'designer', 'costume_info') ?? {}
      if (!['top', 'bottom', 'head', 'face', 'shoes'].some((k) => String(info[k] ?? '').trim().length > 0)) issues.push('服装生成需要至少填写 outfit.top/bottom/head/face/shoes 之一')
    }
    warnings.push('服装运行依赖 VNCCS_QI2 ClothesCore 等辅助 LoRA；其可用性以 vnccs_status 的模型清单为准')
  } else if (wfId === 'character_emotions') {
    const name = getRole(wf, wfId, 'emotion', 'character')
    if (!name) issues.push('emotion.character 为空')
    else if (hasCharacter(name) === false) issues.push(`角色「${name}」不存在，表情生成需要先创建角色`)
    if (!(getRole(wf, wfId, 'emotion', 'costumes') ?? []).length) issues.push('emotion.costumes 不能为空')
    if (!(getRole(wf, wfId, 'emotion', 'emotions') ?? []).length) issues.push('emotion.emotions 不能为空')
  } else if (wfId === 'additional_poses') {
    const name = getRole(wf, wfId, 'additional', 'character')
    if (!name) issues.push('additional.character 为空')
    else if (hasCharacter(name) === false) issues.push(`角色「${name}」不存在，追加姿势需要已有角色`)
    for (const k of ['costume', 'emotion', 'sprite']) if (!String(getRole(wf, wfId, 'additional', k) ?? '').trim()) issues.push(`additional.${k} 不能为空`)
  } else if (wfId === 'background_creator') {
    const ed = getRole(wf, wfId, 'background', 'editor') ?? {}
    if (![ed.scene_description, ed.prompt, ed.front, ed.back, ed.left, ed.right].some((v) => String(v ?? '').trim())) issues.push('背景描述为空：请至少填写 background.editor.scene_description')
    warnings.push('background_creator 的运行链路尚未在本机完成端到端实测（SeedVR2/放大模型可能未齐）')
  } else if (wfId === 'cg_creator') {
    if (!getRole(wf, wfId, 'cg', 'background_id')) issues.push('cg.background_id 不能为空：CG 需要已保存的背景')
    warnings.push('CG Creator 的 3D 摆位/相机状态高度耦合前端；当前版本仅保证参数填充，run 模式属于实验性')
  }
  return { ok: issues.length === 0, issues, warnings, profile: profileId, runtime, catalog, runtimeSummary: runtimeSummaryText(runtime) }
}
