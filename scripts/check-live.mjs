#!/usr/bin/env node
/** Read-only live status probe using the plugin's own modules. */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { inspectRuntime, runtimeSummaryText } from '../lib/runtime.js'
import { checkModelCatalog, formatModelSummary } from '../lib/models.js'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cfg = resolveConfig({}, pluginDir)
const runtime = await inspectRuntime(cfg)
console.log(runtimeSummaryText(runtime))
console.log('argv:', runtime.argv.join(' '))
console.log('devices:', JSON.stringify(runtime.devices))
console.log('context diffusion:', runtime.context?.diffusion_models?.join(', ') || '(无)')
console.log('context text_encoders:', runtime.context?.text_encoders?.join(', ') || '(无)')
console.log('characters:', JSON.stringify(runtime.characters))
console.log('queue running/pending:', runtime.queue?.queue_running?.length ?? '?', runtime.queue?.queue_pending?.length ?? '?')
const catalog = await checkModelCatalog(cfg)
console.log(formatModelSummary(catalog))
for (const [id, p] of Object.entries(catalog.profiles ?? {})) {
  console.log(`profile ${id}:`, p.parts.map((x) => `${x.component}=${x.ready ? '✓ ' + x.size : '✗ ' + x.file}`).join(' | '))
}
console.log('partial downloads:', JSON.stringify(catalog.partials, null, 2))
console.log('catalog extras:', JSON.stringify(catalog.extras, null, 2))
