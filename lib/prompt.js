/**
 * Convert a VNCCS UI-format workflow (as shipped by the VNCCS package) into
 * ComfyUI's API prompt format. Only the node classes present in the seven
 * official VNCCS workflows are supported; anything else fails loudly so an
 * incomplete prompt is never submitted.
 */
import { JSON_TARGETS } from './schema.js'

/** widget index -> API input name, for nodes whose widgets are JSON strings */
const JSON_WIDGET_INPUTS = {
  CharacterCreatorV2: { widget_data: 0 },
  CharacterCloner: { widget_data: 0 },
  ClothesDesigner: { widget_data: 0 },
  VNCCS_PoseManager: { pose_data: 0 },
  VNCCS_CharacterGenerator: { widget_data: 2 },
  VNCCS_CharacterCloneGenerator: { widget_data: 2 },
  VNCCS_ClothesGenerator: { widget_data: 2 },
  VNCCS_EmotionsGenerator: { widget_data: 0 },
  VNCCS_AdditionalPosesGenerator: { widget_data: 1 },
  VNCCS_BackgroundGenerator: { widget_data: 0 },
  VNCCS_BackgroundCreator: { background_data: 1 },
  VNCCS_CGCreator: { cg_data: 0 },
  VNCCS_AdditionalPoses: { widget_data: 0 },
  VNCCS_ControlCenter: {},
}

function jsonString(value) {
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function assertComfyInputs(workflow, node, inputs) {
  for (const value of Object.values(inputs)) {
    if (value === undefined) throw new Error(`节点 ${node.type} [${node.id}] 缺少必填输入`)
  }
}

export function buildApiPrompt(workflow) {
  if (!workflow || !Array.isArray(workflow.nodes)) throw new Error('工作流不是 UI 格式（缺少 nodes）')
  const linkMap = new Map()
  for (const link of workflow.links ?? []) {
    // [link_id, origin_node_id, origin_slot, target_node_id, target_slot, type]
    if (Array.isArray(link)) linkMap.set(link[0], { originId: link[1], originSlot: link[2] })
  }
  const prompt = {}
  for (const node of workflow.nodes) {
    if (node.mode === 2 || node.mode === 4) continue // muted / bypassed
    const inputs = {}
    for (const inp of node.inputs ?? []) {
      if (inp.link === null || inp.link === undefined) continue
      const src = linkMap.get(inp.link)
      if (!src) throw new Error(`节点 ${node.type} [${node.id}] 的输入 ${inp.name} 指向不存在的连线 ${inp.link}`)
      inputs[inp.name] = [String(src.originId), Number(src.originSlot)]
    }
    const w = Array.isArray(node.widgets_values) ? node.widgets_values : []
    const t = node.type
    if (t === 'PreviewImage') {
      // connected input already copied above
    } else if (t === 'EmotionGeneratorV2') {
      inputs.generation_model = w[0]
      inputs.generation_settings = jsonString(w[1])
      inputs.prompt_style = w[2]
      inputs.character = w[3]
      inputs.costumes_data = jsonString(w[4])
      inputs.emotions_data = jsonString(w[5])
    } else if (t === 'VNCCS_ControlCenter') {
      inputs.repo_id = w[0]
      inputs.node_state = jsonString(w[1])
    } else if (t === 'VNCCS_BackgroundCreator') {
      inputs.seed = w[0]
      inputs.background_data = jsonString(w[1])
    } else if (t in JSON_WIDGET_INPUTS) {
      for (const [name, index] of Object.entries(JSON_WIDGET_INPUTS[t])) {
        if (w[index] === undefined) throw new Error(`节点 ${t} [${node.id}] 缺少 widget[${index}]（应为 ${name}）`)
        inputs[name] = jsonString(w[index])
      }
      if (t === 'VNCCS_PoseManager' && typeof w[1] === 'boolean') inputs.animation_image_batch = w[1]
      // Character generators have two optional/required linked inputs that are
      // widgets in the UI file. If a template is not wired, fall back to values.
      if ((t === 'VNCCS_CharacterGenerator' || t === 'VNCCS_CharacterCloneGenerator' || t === 'VNCCS_ClothesGenerator')
          && inputs.prompt === undefined) inputs.prompt = String(w[0] ?? '')
      if ((t === 'VNCCS_CharacterGenerator' || t === 'VNCCS_CharacterCloneGenerator' || t === 'VNCCS_ClothesGenerator')
          && inputs.background === undefined) inputs.background = String(w[1] ?? 'Green')
      if (t === 'VNCCS_AdditionalPosesGenerator' && inputs.prompt === undefined) inputs.prompt = String(w[0] ?? '')
    } else {
      throw new Error(`无法转换工作流节点 ${t} [${node.id}]：该节点不在 dsh-vnccs 的官方模板转换表中`)
    }
    assertComfyInputs(workflow, node, inputs)
    prompt[String(node.id)] = { class_type: t, inputs }
  }
  return prompt
}

export function summarizePrompt(prompt) {
  return Object.entries(prompt).map(([id, node]) => `${id}:${node.class_type}(${Object.keys(node.inputs).join(',')})`)
}
