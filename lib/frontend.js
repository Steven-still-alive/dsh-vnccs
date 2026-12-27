/**
 * VNCCS Pose Manager (and several other VNCCS widgets) coordinate with the
 * executing browser page over ComfyUI sync events. A pure /prompt call has no
 * page to answer `vnccs_req_pose_sync`, so it times out. This module keeps a
 * dedicated headless Chrome page with the filled workflow loaded and returns
 * that page's ComfyUI clientId; the caller submits /prompt with the same
 * clientId so the sync events reach this page.
 */
import { ensureBrowser, openPage, evaluate, waitForPage, restartBrowser } from './cdp.js'
import { sleep } from './util.js'

export async function attachWorkflowToFrontend(cfg, workflow, { log = console.error, signal } = {}) {
  if (cfg.useBrowserWorker === false) return { clientId: `dsh-vnccs-${process.pid}-${Date.now()}`, browser: null, clientSide: false }
  const origin = new URL(cfg.comfyUrl).origin
  let lastError = null
  for (let attempt = 0; attempt < 2; attempt++) {
    let cdp = null
    try {
      if (signal?.aborted) throw signal.reason ?? new Error('已取消')
      await ensureBrowser(cfg, { log })
      const opened = await openPage(cfg, cfg.comfyUrl + '/', { timeoutMs: 6000 })
      cdp = opened.cdp
      // Reuse the dedicated page directly: Page.navigate on a graph modified by
      // VNCCS can raise a beforeunload dialog and hang in headless mode.
      // Programmatic loadGraphData replaces the graph without navigation.
      await waitForPage(cdp, `document.readyState === 'complete' && !!window.app && !!window.app.graph && !!window.app.api && location.origin === ${JSON.stringify(origin)}`, { timeoutMs: 45000, intervalMs: 500, label: '既有 ComfyUI 前端就绪' })
      // On a freshly restarted Chrome, ComfyUI restores its previous draft
      // asynchronously. Let that initial restore settle before replacing the
      // graph, otherwise the restored draft can overwrite our workflow.
      await sleep(Number.isFinite(cfg.frontendWarmupMs) ? cfg.frontendWarmupMs : 2500)
      const encodedWorkflow = JSON.stringify(workflow)
      const expr = `(async () => {
        try {
          const wf = ${encodedWorkflow};
          const ret = window.app.loadGraphData(wf, true, false, null, { skipAssetScans: true, silentAssetErrors: true });
          if (ret && typeof ret.then === 'function') await ret;
          return JSON.stringify({ ok: true });
        } catch (e) { return JSON.stringify({ ok: false, error: String((e && e.stack) || e) }); }
      })()`
      const raw = await evaluate(cdp, expr, { awaitPromise: true, timeoutMs: 90000 })
      const loaded = JSON.parse(raw)
      if (!loaded.ok) throw new Error(`ComfyUI 前端 loadGraphData 失败：${loaded.error}`)
      await waitForPage(cdp, `window.app.graph && window.app.graph._nodes && window.app.graph._nodes.length >= ${workflow.nodes.length}`, { timeoutMs: 30000, label: 'VNCCS 工作流节点实例化' })
      // VNCCS widgets attach their LiteGraph event listeners / Three.js scenes
      // shortly after the nodes are created. Give them a moment to become ready.
      await sleep(Number.isFinite(cfg.frontendSettleMs) ? cfg.frontendSettleMs : 4500)
      if (signal?.aborted) throw signal.reason ?? new Error('已取消')
      const infoRaw = await evaluate(cdp, `JSON.stringify({
        clientId: window.app.api?.clientId ?? null,
        href: location.href,
        nodes: (window.app.graph?._nodes ?? []).map(n => ({ id: String(n.id), type: n.type }))
      })`)
      const info = JSON.parse(infoRaw)
      if (!info.clientId) throw new Error('ComfyUI 前端没有可用的 clientId')
      const missing = []
      for (const expected of workflow.nodes) {
        const got = info.nodes.find((n) => n.id === String(expected.id))
        if (!got || got.type !== expected.type) missing.push(`${expected.type}[${expected.id}]`)
      }
      if (missing.length) throw new Error(`无头前端没有实例化期望节点：${missing.join(', ')}`)
      return { clientId: info.clientId, browser: { href: info.href, nodeCount: info.nodes.length }, clientSide: true }
    } catch (error) {
      lastError = error
      try { cdp?.close() } catch { /* ignore */ }
      if (attempt === 0 && !signal?.aborted) {
        log('warn', `无头前端不可用或加载失败（${error.message}）；重启专用 Chrome 后重试一次`)
        await restartBrowser(cfg, { log })
        continue
      }
      throw new Error(`无法准备无头前端：${lastError.message}`)
    } finally {
      try { cdp?.close() } catch { /* ignore */ }
    }
  }
  throw new Error(`无法准备无头前端：${lastError?.message ?? 'unknown'}`)
}
