import path from 'node:path'
import os from 'node:os'

/**
 * Defaults are for this machine (the VNCCS instance is the Comfy Desktop
 * standalone install, while the portable install on 8188 is used by
 * dsh-qwen-paint). Everything can be overridden from cordis.patch.yml.
 */
export function defaultConfig(pluginDir) {
  const installRoot = 'D:\\Comfy-Desktop\\ComfyUI-Installs\\ComfyUI'
  const comfyRoot = path.join(installRoot, 'ComfyUI')
  const portableModels = 'D:\\ComfyUI\\ComfyUI\\models'
  const sharedModels = 'D:\\Comfy-Desktop\\ComfyUI-Shared\\models'
  const appdata = process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming')
  return {
    comfyUrl: 'http://127.0.0.1:8190',
    vnccsDir: path.join(comfyRoot, 'custom_nodes', 'vnccs'),
    comfyRoot,
    workDir: comfyRoot,
    pythonExe: path.join(comfyRoot, '.venv', 'Scripts', 'python.exe'),
    mainPy: path.join(comfyRoot, 'main.py'),
    autoStart: true,
    startTimeoutMs: 180000,
    appdataDir: appdata,
    extraModelPathsConfig: path.join(appdata, 'Comfy Desktop', 'instance-model-paths', 'inst-1798211974810.yaml'),
    inputDir: 'D:\\Comfy-Desktop\\ComfyUI-Shared\\input',
    outputDir: 'D:\\Comfy-Desktop\\ComfyUI-Shared\\output',
    modelRoots: [portableModels, sharedModels, path.join(comfyRoot, 'models')],
    hfCacheDir: path.join(os.homedir(), '.cache', 'huggingface', 'hub'),
    runsDir: path.join(pluginDir, 'runs'),
    defaultMode: 'fill_only',
    runTimeoutMs: 3600000,
    jobWaitDefaultSeconds: 300,
    pollMs: 1500,
    maxDeliverables: 500,
    useBrowserWorker: true,
    browserDebugPort: 9333,
    browserExe: null,
    browserProfileDir: null,
    frontendSettleMs: 4500,
    frontendWarmupMs: 2500,
    launchArgs: null,
  }
}

export function resolveConfig(raw, pluginDir) {
  const base = defaultConfig(pluginDir)
  const cfg = { ...base, ...(raw ?? {}) }
  cfg.comfyUrl = String(cfg.comfyUrl ?? base.comfyUrl).replace(/\/+$/u, '')
  if (!cfg.browserProfileDir) cfg.browserProfileDir = path.join(cfg.runsDir, '_browser-profile')
  return cfg
}

export function portOf(url) {
  try {
    const u = new URL(url)
    return Number(u.port || (u.protocol === 'https:' ? 443 : 80))
  } catch { return 8190 }
}

export function buildLaunchArgs(cfg) {
  if (Array.isArray(cfg.launchArgs) && cfg.launchArgs.length > 0) return cfg.launchArgs.map(String)
  const args = [cfg.mainPy, '--port', String(portOf(cfg.comfyUrl)), '--listen', '127.0.0.1', '--disable-auto-launch']
  if (cfg.enableManager !== false) args.push('--enable-manager')
  if (cfg.extraModelPathsConfig) args.push('--extra-model-paths-config', cfg.extraModelPathsConfig)
  if (cfg.inputDir) args.push('--input-directory', cfg.inputDir)
  if (cfg.outputDir) args.push('--output-directory', cfg.outputDir)
  return args
}
