/**
 * dsh-vnccs — a local DeepSeek Harness plugin for VNCCS workflows.
 *
 * It can (1) fill validated natural-language-derived parameters into a copy of
 * an official VNCCS workflow without submitting anything, or (2) fill, submit
 * to the dedicated VNCCS ComfyUI instance, follow the job and deliver outputs.
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from './lib/config.js'
import { WORKFLOWS, FIELDS } from './lib/schema.js'
import {
  loadWorkflowTemplate, fillWorkflow, readFieldValue, describeTargets, hydrateClothesCharacter,
} from './lib/workflow.js'
import { inspectRuntime, runtimeSummaryText } from './lib/runtime.js'
import { checkModelCatalog, formatModelSummary } from './lib/models.js'
import {
  savePreparedRun, submitRun, waitForRun, refreshRun, loadRun, listRuns, publicRunView,
} from './lib/jobs.js'
import { makeLog, preview, formatBytes } from './lib/util.js'

export const name = 'vnccs'
const PLUGIN_DIR = path.dirname(fileURLToPath(import.meta.url))

const OUTPUT_SCHEMA = { type: 'object', additionalProperties: true }
const text = (value) => [{ type: 'text', text: String(value?.message ?? JSON.stringify(value, null, 2)) }]

function formatChanges(changes) {
  if (!changes.length) return '（本次没有改动任何字段）'
  return changes.map((c) => `  - ${c.field}: ${c.before} → ${c.after}`).join('\n')
}

function fillMessage(run, result, runDirAbs) {
  const lines = []
  lines.push(`已生成填充后的 VNCCS 工作流（仅填充，未提交 ComfyUI）。`)
  lines.push(`runId: ${run.runId}`)
  lines.push(`工作流: ${run.title} [${run.workflowId}]`)
  lines.push(`填充文件: ${path.join(runDirAbs, 'workflow.ui.json')}`)
  lines.push(`改动 ${result.changes.length} 项:`)
  lines.push(formatChanges(result.changes))
  if (result.warnings?.length) lines.push(`提示:\n  - ${result.warnings.join('\n  - ')}`)
  lines.push('下一步：可用 vnccs_submit(runId) 提交已审阅的填充版；或直接用 vnccs_fill(..., mode="run") 自动填充并运行。')
  return lines.join('\n')
}

function jobMessage(view) {
  const lines = []
  const label = view.status === 'completed' ? '已完成并交付' : view.status === 'failed' ? '执行失败' : view.status === 'blocked' ? '被预检拦截' : view.status === 'prepared' ? '仅填充（未提交）' : view.status === 'queued' ? '已排队' : view.status === 'running' ? '运行中' : view.status
  lines.push(`[${view.runId}] ${view.title} — ${label}`)
  if (view.promptId) lines.push(`promptId: ${view.promptId}`)
  if (view.modelProfile) lines.push(`模型预设: ${view.modelProfile}`)
  if (view.error?.message) lines.push(`错误: ${view.error.message}${view.error.nodeType ? `（节点 ${view.error.nodeType} ${view.error.nodeId ?? ''}）` : ''}`)
  if (view.issues?.length) lines.push(`预检问题:\n  - ${view.issues.join('\n  - ')}`)
  if (view.warnings?.length) lines.push(`提示:\n  - ${view.warnings.join('\n  - ')}`)
  if (view.assetChanges?.length) lines.push(`VNCCS 资产变更:\n  - ${view.assetChanges.join('\n  - ')}`)
  if (view.outputs) {
    lines.push(`交付文件: ${view.outputs.deliveredCount} 个${view.outputs.skippedCount ? `（另有 ${view.outputs.skippedCount} 个未交付）` : ''}`)
    if (view.outputs.error) lines.push(`交付错误: ${view.outputs.error}`)
    for (const f of view.outputs.files ?? []) lines.push(`  - ${f}`)
  }
  if (view.waitTimedOut) lines.push(`等待超时：任务仍在 ComfyUI 继续，可用 vnccs_job(jobId="${view.runId}", action="wait") 继续等待。`)
  if (view.runDir) lines.push(`运行目录: ${view.runDir}`)
  return lines.join('\n')
}

export function apply(root, rawConfig = {}) {
  const cfg = resolveConfig(rawConfig, PLUGIN_DIR)
  const log = makeLog('dsh-vnccs')
  root.inject(['tools'], (ctx) => {
    /* -------------------------------------------------------------- status */
    ctx.tools.register({
      name: 'vnccs_status',
      description: '检查本机 VNCCS 专用 ComfyUI 实例（默认 127.0.0.1:8190）：是否在线、节点是否齐全/有无 utils 冲突、VNCCS 模型目录与 Qwen 权重是否下载完整、已有角色/服装资产、最近任务。只读。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: OUTPUT_SCHEMA, render: (_args, value) => text(value) },
      timeoutMs: 180000,
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        const runtime = await inspectRuntime(cfg, { signal: exec?.signal })
        const catalog = await checkModelCatalog(cfg)
        const recent = await listRuns(cfg, 10)
        const characters = runtime.characters && typeof runtime.characters === 'object' ? Object.keys(runtime.characters) : []
        const lines = [runtimeSummaryText(runtime), formatModelSummary(catalog)]
        lines.push(`ComfyUI 根目录: ${cfg.comfyRoot}`)
        lines.push(`输出目录: ${cfg.outputDir}`)
        lines.push(`已有角色: ${characters.length ? characters.join(', ') : '（无）'}`)
        if (catalog.extras) {
          lines.push(`磁盘上的 text_encoders: ${(catalog.extras.text_encoders ?? []).join(', ') || '（无）'}`)
          lines.push(`磁盘上的 diffusion_models: ${(catalog.extras.diffusion_models ?? []).join(', ') || '（无）'}`)
        }
        if (recent.length) lines.push(`最近任务:\n${recent.slice(0, 5).map((r) => `  - ${r.runId} [${r.status}] ${r.workflowId}${r.promptId ? ' prompt=' + r.promptId : ''}`).join('\n')}`)
        else lines.push('最近任务: （无）')
        const profiles = {}
        for (const [id, p] of Object.entries(catalog.profiles ?? {})) profiles[id] = { label: p.label, ready: p.ready, missing: p.missing.map((m) => m.file) }
        return {
          message: lines.join('\n'),
          url: cfg.comfyUrl,
          online: runtime.online,
          isVnccsInstance: runtime.isVnccsInstance,
          comfyVersion: runtime.comfyVersion,
          vnccsVersion: runtime.vnccs?.version ?? null,
          comfyRoot: cfg.comfyRoot,
          outputDir: cfg.outputDir,
          issues: runtime.issues,
          warnings: runtime.warnings,
          nodes: {
            missing: runtime.missingNodes,
            missingCore: runtime.missingCore,
            missingUtils: runtime.missingUtils,
            utilsConflict: runtime.utilsConflict,
            utilsModules: runtime.utilsModules,
          },
          models: {
            ready: catalog.summary?.ready ?? 0,
            total: catalog.summary?.total ?? 0,
            profiles,
            partials: (catalog.partials ?? []).map((p) => ({ path: p.path, bytes: p.bytes, size: formatBytes(p.bytes), modified: p.modified })),
            extras: catalog.extras ?? null,
            error: catalog.error ?? null,
          },
          characters,
          context: runtime.context ? {
            diffusion_models: runtime.context.diffusion_models,
            text_encoders: runtime.context.text_encoders,
            vae_models: runtime.context.vae_models,
            checkpoints: runtime.context.checkpoints,
          } : null,
          recentRuns: recent,
        }
      },
    })

    /* ------------------------------------------------------------- catalog */
    ctx.tools.register({
      name: 'vnccs_catalog',
      description: '查看 VNCCS 官方 7 个工作流的目录与可填参数表。先用 vnccs_catalog() 看流程列表；用 vnccs_catalog({workflow:"character_creator"}) 获取该流程的字段 key、类型、说明、当前默认值。字段可用于 vnccs_fill 的 fields。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          workflow: { type: 'string', enum: Object.keys(WORKFLOWS), description: '要查看的工作流 id；省略则返回全部流程概览。' },
          detail: { type: 'string', enum: ['summary', 'fields', 'raw'], description: 'fields=语义字段+说明（指定 workflow 时默认）；raw=各超级节点状态顶层键；summary=仅概览。' },
        },
      },
      output: { schema: OUTPUT_SCHEMA, render: (_args, value) => text(value) },
      timeoutMs: 30000,
      isConcurrencySafe: () => true,
      async execute(args = {}) {
        const workflowId = typeof args.workflow === 'string' && args.workflow.length ? args.workflow : null
        const detail = args.detail ?? (workflowId ? 'fields' : 'summary')
        if (!workflowId) {
          const lines = ['VNCCS 3.4.6 官方工作流（7 个）：']
          const list = []
          for (const [id, d] of Object.entries(WORKFLOWS)) {
            const fields = FIELDS[id] ?? []
            lines.push(`- ${id} — ${d.title}：${d.short}（${fields.length} 个语义字段，模板 ${d.file}）`)
            list.push({ id, title: d.title, short: d.short, file: d.file, fieldCount: fields.length })
          }
          lines.push('提示：先用 vnccs_status 看模型是否就绪；填参数用 vnccs_fill({workflow, fields, mode:"fill_only"|"run"})。')
          return { message: lines.join('\n'), workflows: list }
        }
        if (!WORKFLOWS[workflowId]) throw new Error(`未知工作流 ${workflowId}；可选：${Object.keys(WORKFLOWS).join(', ')}`)
        const def = WORKFLOWS[workflowId]
        const wf = await loadWorkflowTemplate(cfg, workflowId)
        const targets = describeTargets(wf, workflowId)
        const fieldDefs = FIELDS[workflowId] ?? []
        const result = { workflow: { id: workflowId, title: def.title, file: def.file, short: def.short }, targets }
        if (detail === 'raw' || detail === 'summary') {
          const lines = [`${def.title} [${workflowId}] — 官方模板 ${def.file}`, `用途：${def.short}`, `超级节点目标：`]
          for (const t of targets) lines.push(`- ${t.role} → ${t.nodeType}；状态顶层键: ${t.stateKeys.join(', ')}${t.sampleSettingsKeys ? `；settings 顶层键: ${t.sampleSettingsKeys.join(', ')}` : ''}`)
          lines.push(`语义字段数：${fieldDefs.length}（用 detail:"fields" 查看）`)
          return { ...result, message: lines.join('\n') }
        }
        const fields = []
        const lines = [`${def.title} [${workflowId}] — 参数表（${fieldDefs.length} 项）`, `官方模板：${def.file}`, `用途：${def.short}`, '']
        for (const f of fieldDefs) {
          let current
          try { current = readFieldValue(wf, workflowId, f) } catch { current = undefined }
          const constraints = []
          if (f.enum) constraints.push(`可选: ${f.enum.join(' / ')}`)
          if (Number.isFinite(f.min)) constraints.push(`≥${f.min}`)
          if (Number.isFinite(f.max)) constraints.push(`≤${f.max}`)
          lines.push(`- ${f.key} (${f.type}${constraints.length ? '; ' + constraints.join(', ') : ''}) — ${f.desc}`)
          lines.push(`    当前模板值: ${preview(current, 140)}`)
          fields.push({ key: f.key, type: f.type, description: f.desc, enum: f.enum ?? null, min: f.min ?? null, max: f.max ?? null, current: preview(current, 160) })
        }
        lines.push('', '也支持原始状态路径 <role>.<json.path>（仅写到模板中已存在的字段），例如 control.model_params.steps；高级字段请先 detail:"raw" 看状态顶层键。')
        return { ...result, fields, message: lines.join('\n') }
      },
    })

    /* ---------------------------------------------------------------- fill */
    ctx.tools.register({
      name: 'vnccs_fill',
      description: '把参数填进 VNCCS 官方工作流的副本并校验。mode="fill_only"（默认）只生成填充后的 workflow.ui.json 与改动清单，不提交；mode="run" 会先填参、做实例/节点/模型预检，再提交到 VNCCS 专用的 8190 ComfyUI，等待完成并把产物复制到本次 run 的 deliverables 目录返回绝对路径。fields 的 key 用 vnccs_catalog 查，值按字段类型传入。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['workflow', 'fields'],
        properties: {
          workflow: { type: 'string', enum: Object.keys(WORKFLOWS), description: '工作流 id：character_creator / character_cloner / character_clothes / character_emotions / additional_poses / background_creator / cg_creator。' },
          fields: { type: 'object', additionalProperties: true, description: '字段路径到值的映射，例如 {"character.name":"Aria","character.hair":"silver hair","model_profile":"qwen_turbo"}。先用 vnccs_catalog({workflow}) 看可用 key 与默认值。' },
          mode: { type: 'string', enum: ['fill_only', 'run'], description: 'fill_only=只填充；run=填充并自动提交、跟踪、交付。缺省取插件配置（默认 fill_only）。' },
          label: { type: 'string', description: '可选短标签，用于 runId 和目录名。' },
          detach: { type: 'boolean', description: '仅 mode=run：true 表示提交后立即返回 promptId，不等待；默认 false 等待并交付。' },
          waitSeconds: { type: 'number', description: '仅 mode=run 且 detach=false：本次最多等待多少秒，缺省用插件 runTimeoutMs。' },
        },
      },
      output: { schema: OUTPUT_SCHEMA, render: (_args, value) => text(value) },
      timeoutMs: Math.max(600000, cfg.runTimeoutMs + 120000),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const workflowId = args?.workflow
        if (!WORKFLOWS[workflowId]) throw new Error(`未知工作流 ${workflowId}；可选：${Object.keys(WORKFLOWS).join(', ')}`)
        const fields = args?.fields ?? {}
        const mode = args?.mode ?? (['fill_only', 'run'].includes(cfg.defaultMode) ? cfg.defaultMode : 'fill_only')
        if (!['fill_only', 'run'].includes(mode)) throw new Error('mode 只能是 fill_only 或 run')
        const template = await loadWorkflowTemplate(cfg, workflowId)
        const filled = fillWorkflow(template, workflowId, fields)
        await hydrateClothesCharacter(cfg, workflowId, filled.workflow, fields, filled.changes, filled.warnings, { signal: exec?.signal })
        const run = await savePreparedRun(cfg, {
          workflowId, label: args?.label ?? '', fields, workflow: filled.workflow, changes: filled.changes, warnings: filled.warnings,
        })
        const runDirAbs = path.dirname(run.files.uiWorkflow)
        if (mode === 'fill_only') {
          const view = publicRunView(cfg, run)
          view.status = 'filled'
          return {
            ...view, status: 'filled', mode: 'fill_only', changeList: filled.changes,
            message: fillMessage(run, filled, runDirAbs),
          }
        }
        // mode === 'run'
        let latest = run
        try {
          const submitted = await submitRun(cfg, run.runId, { signal: exec?.signal, log })
          latest = submitted.run
        } catch (error) {
          return { ...publicRunView(cfg, run), status: 'blocked', issues: [error.message], message: `提交失败：${error.message}\nrunId: ${run.runId}\n填充版仍保留在 ${run.files.uiWorkflow}` }
        }
        if (latest.status === 'blocked') {
          const view = publicRunView(cfg, latest)
          return { ...view, message: jobMessage(view) }
        }
        if (args?.detach === true) {
          const view = publicRunView(cfg, latest)
          view.message = jobMessage(view) + `\n任务已提交，可稍后用 vnccs_job(jobId="${latest.runId}", action="wait") 等待与取回交付物。`
          return view
        }
        const timeoutSec = Number.isFinite(args?.waitSeconds) && args.waitSeconds > 0 ? args.waitSeconds : cfg.runTimeoutMs / 1000
        let finished
        try {
          finished = await waitForRun(cfg, latest.runId, { timeoutMs: Math.min(timeoutSec * 1000, cfg.runTimeoutMs), signal: exec?.signal })
        } catch (error) {
          const view = publicRunView(cfg, await loadRun(cfg, latest.runId))
          view.message = jobMessage(view) + `\n等待被中断：${error.message}。任务记录仍在 ${view.runId}，可用 vnccs_job 查询。`
          return view
        }
        const view = publicRunView(cfg, finished)
        view.message = jobMessage(view)
        return view
      },
    })

    /* -------------------------------------------------------------- submit */
    ctx.tools.register({
      name: 'vnccs_submit',
      description: '提交一个此前由 vnccs_fill(mode="fill_only") 生成并审阅过的 runId。缺省立即返回 promptId；waitSeconds>0 则最多等待相应秒数并在完成时交付产物。',
      parameters: {
        type: 'object', additionalProperties: false, required: ['runId'],
        properties: {
          runId: { type: 'string', description: 'vnccs_fill 返回的 runId。' },
          waitSeconds: { type: 'number', description: '可选：提交后最多等待多少秒；省略或 0 表示立即返回 promptId。' },
        },
      },
      output: { schema: OUTPUT_SCHEMA, render: (_args, value) => text(value) },
      timeoutMs: Math.max(600000, cfg.runTimeoutMs + 120000),
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        const runId = String(args?.runId ?? '')
        if (!runId) throw new Error('runId 不能为空')
        let result
        try { result = await submitRun(cfg, runId, { signal: exec?.signal, log }) } catch (error) {
          const run = await loadRun(cfg, runId).catch(() => null)
          if (run) return { ...publicRunView(cfg, run), status: 'blocked', issues: [error.message], message: `提交失败：${error.message}` }
          throw error
        }
        let current = result.run
        if (result.status !== 'blocked' && Number(args?.waitSeconds) > 0 && ['queued', 'running'].includes(current.status)) {
          current = await waitForRun(cfg, runId, { timeoutMs: Math.min(args.waitSeconds * 1000, cfg.runTimeoutMs), signal: exec?.signal })
        }
        const view = publicRunView(cfg, current)
        view.message = jobMessage(view)
        return view
      },
    })

    /* ----------------------------------------------------------------- job */
    ctx.tools.register({
      name: 'vnccs_job',
      description: '查看/等待 VNCCS 任务。省略 jobId 或 action="list" 列出最近运行；给 jobId 返回该次运行的当前状态（只读刷新，不会重复提交）；action="wait" 等待其完成并自动交付产物。',
      parameters: {
        type: 'object', additionalProperties: false,
        properties: {
          jobId: { type: 'string', description: 'vnccs_fill(mode="run") 返回的 runId（也接受 promptId；省略则列出最近任务）。' },
          action: { type: 'string', enum: ['status', 'wait', 'list'], description: 'status=查询一次；wait=等待完成并交付；list=列出最近运行。省略时有 jobId 按 status，无则 list。' },
          waitSeconds: { type: 'number', description: '仅 action=wait：最多等待秒数（默认取插件 jobWaitDefaultSeconds）。' },
          limit: { type: 'integer', description: 'list 时最多返回多少条，默认 15。' },
        },
      },
      output: { schema: OUTPUT_SCHEMA, render: (_args, value) => text(value) },
      timeoutMs: Math.max(600000, cfg.runTimeoutMs + 120000),
      isConcurrencySafe: () => true,
      async execute(args = {}, exec) {
        let jobId = typeof args.jobId === 'string' ? args.jobId.trim() : ''
        let action = args.action ?? (jobId ? 'status' : 'list')
        if (!jobId || action === 'list') {
          const runs = await listRuns(cfg, Number.isInteger(args.limit) && args.limit > 0 ? args.limit : 15)
          const lines = runs.length ? ['最近 VNCCS 运行：', ...runs.map((r) => `- ${r.runId} [${r.status}] ${r.title ?? r.workflowId}${r.promptId ? ' prompt=' + r.promptId : ''}${r.deliveredFiles ? ' 交付=' + r.deliveredFiles : ''}${r.error ? ' 错误=' + r.error : ''}`)] : ['还没有 VNCCS 运行记录。']
          return { message: lines.join('\n'), runs }
        }
        if (jobId === 'latest') {
          const runs = await listRuns(cfg, 1)
          if (!runs.length) throw new Error('没有找到任何 VNCCS 运行记录')
          jobId = runs[0].runId
        }
        let run
        try { run = await loadRun(cfg, jobId) } catch (error) {
          // allow a promptId to be used as jobId
          const runs = await listRuns(cfg, 100)
          const hit = runs.find((r) => r.promptId === jobId)
          if (!hit) throw error
          jobId = hit.runId
        }
        if (!run.promptId) {
          const view = publicRunView(cfg, run)
          view.message = jobMessage(view) + '\n该运行尚未提交（status=prepared 时请用 vnccs_submit）。'
          return view
        }
        let current
        if (action === 'wait' && ['queued', 'running'].includes(run.status)) {
          const timeoutSec = Number.isFinite(args.waitSeconds) && args.waitSeconds > 0 ? args.waitSeconds : cfg.jobWaitDefaultSeconds
          current = await waitForRun(cfg, jobId, { timeoutMs: Math.min(timeoutSec * 1000, cfg.runTimeoutMs), signal: exec?.signal })
        } else {
          current = await refreshRun(cfg, jobId, { signal: exec?.signal })
        }
        const view = publicRunView(cfg, current)
        view.message = jobMessage(view)
        return view
      },
    })

    log('info', `已注册 vnccs_status / vnccs_catalog / vnccs_fill / vnccs_submit / vnccs_job（目标 ${cfg.comfyUrl}，模板 ${cfg.vnccsDir}）`)
  })
}
