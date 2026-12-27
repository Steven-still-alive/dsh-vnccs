#!/usr/bin/env node
/** Dev helper: node scripts/poll-run.mjs <runId> [waitSeconds] */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { loadRun, refreshRun, waitForRun, publicRunView } from '../lib/jobs.js'

const pluginDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const cfg = resolveConfig({}, pluginDir)
const runId = process.argv[2]
const waitSeconds = Number(process.argv[3] ?? 0)
if (!runId) { console.error('usage: poll-run.mjs <runId> [waitSeconds]'); process.exit(2) }
let run
if (waitSeconds > 0) run = await waitForRun(cfg, runId, { timeoutMs: waitSeconds * 1000 })
else run = await refreshRun(cfg, runId)
const view = publicRunView(cfg, run)
console.log(JSON.stringify(view, null, 2))
if (run.status === 'failed' && run.error) console.log('ERROR', JSON.stringify(run.error, null, 2))
