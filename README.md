# dsh-vnccs — VNCCS 工作流助手

GitHub 仓库：[Steven-still-alive/dsh-vnccs](https://github.com/Steven-still-alive/dsh-vnccs)

把自然语言需求变成 **VNCCS（Visual Novel Character Creation Suite）** 官方工作流里填好的参数。插件同时提供两种模式：

![dsh-vnccs 实测产出：Aria 的 Moonlit Armor 精灵（656×1584，Qwen Turbo）](docs/assets/moonlit-armor-preview.png)

> 上图是 v0.1.0 在本机真实跑完 `character_clothes` 后交付的精灵。仓库里的 `docs/assets/` 保留原始 PNG 作为验收预览。

- **`fill_only`（默认）**：只把参数填进官方模板的副本，生成 `workflow.ui.json` 和逐项改动清单，不提交任何生成任务。
- **`run`**：填参 → 实例/节点/模型预检 → 提交到 VNCCS 专用 ComfyUI → 跟踪进度 → 把新产出复制到本次 `runs/<runId>/deliverables` 并返回绝对路径。

> 插件只连接本机回环地址，不修改 VNCCS 源码或官方模板，不改你的角色/服装文件（除非你在 `run` 模式里让 VNCCS 自己生成并保存）。每次填充/运行都有独立目录，原始模板始终只读。
>
> `run` 模式会为 Pose Manager 自动维护一个**专用无头 Chrome 页面**（独立 profile，调试端口 9333，不碰你自己的浏览器）；服装工作流在需要时会先通过 VNCCS 原生 `/vnccs/save_costume` 为目标角色注册新服装，再提交生成。`fill_only` 完全不改 VNCCS 库、不碰浏览器。

**仓库包含什么**：`index.js`、`lib/`（核心实现）、`scripts/`（离线测试与验收脚本）、`locale/`、`icon.svg`、`cordis.patch.yml`、本说明与 `docs/`。`runs/` 是本机运行数据（生成的精灵、浏览器 profile/会话、日志、下载碎片），已在 `.gitignore` 中排除，**不会上传**；仓库里的 `docs/assets/` 只保留一张用于说明的验收预览图。

## 本机约定的环境

| 项 | 值 |
|---|---|
| VNCCS ComfyUI（专用，插件目标） | `http://127.0.0.1:8190` |
| VNCCS 节点包 | `D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\custom_nodes\vnccs`（3.4.6） |
| ComfyUI 根 | `D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI` |
| 输出目录（由 Desktop 共享） | `D:\Comfy-Desktop\ComfyUI-Shared\output` |
| 千问生图（`dsh-qwen-paint`） | 保持在 `http://127.0.0.1:8188`（便携版 0.49.0），互不干扰 |
| 无头前端工作进程 | 插件自动启动的隔离 Chrome（`runs/_browser-profile`，CDP `127.0.0.1:9333`） |

本机做过的一次性治理（2026-12-27）：同时装了 `vnccs-utils 0.7.13` 和 `vnccs-utils-maintained 0.6.0`，两者有 5 个重名节点，实际由维护分支覆盖。为得到单一官方实现，把 `custom_nodes\vnccs-utils-maintained` 改名为 `vnccs-utils-maintained.disabled`（可逆，文件都还在），重启后 8190 上所有相关节点均由 `custom_nodes.vnccs-utils` 提供。插件 `vnccs_status` 会检查这种冲突。

调度注意：当前 GPU 是 RTX 5070 Laptop / 约 8GB 显存。8190 与 8188 可以同时在线，但**一次只应运行一个重显存任务**；跑 VNCCS 大任务前先确认 `dsh-qwen-paint` 不在生图。

## 给对话里的我使用

插件向 Host 注册了 5 个工具：

| 工具 | 作用 |
|---|---|
| `vnccs_status` | 只读：实例/节点/utils 冲突/模型就绪/未完成下载/已有角色/最近任务。 |
| `vnccs_catalog` | 工作流目录与字段表：字段 key、类型、约束、说明、当前模板值。`detail:"raw"` 可看超级节点状态顶层键。 |
| `vnccs_fill` | 填参并校验。`mode:"fill_only"` 或 `"run"`；`detach:true` 只提交不等待；`waitSeconds` 限定等待。`run` 会准备无头前端，服装流程必要时自动建服装。 |
| `vnccs_submit` | 提交此前 `fill_only` 已生成、审阅过的 `runId`；可带 `waitSeconds`。 |
| `vnccs_job` | 查询/等待任务（`status`/`wait`/`list`）；完成时自动交付产物。 |

典型流程：

1. 我需要先看 `vnccs_status`（轻量只读）。
2. 我用 `vnccs_catalog({workflow})` 把自然语言需求映射为精确的字段 key 和值。
3. 只填参数：`vnccs_fill({workflow, fields, mode:"fill_only"})`，回复里列出改动草案和 `workflow.ui.json` 路径。
4. 自动运行并交付：`vnccs_fill({workflow, fields, mode:"run"})`。它内部会做预检；模型/节点缺失时返回 `blocked` 而不提交。完成后返回 `outputs.files` 绝对路径，我可直接用 Markdown 内嵌预览。
5. 任务很长时可 `detach:true` 提交拿 `promptId`，之后用 `vnccs_job({jobId, action:"wait"})` 继续等；任务记录在磁盘上，不依赖进程存活。

### 示例：创建一个角色（只填参数）

给模型的话术：「先只填参数，不运行：做一个银发红瞳的精灵女剑士 Aria，19 岁，冷艳气质，全身透明底，用 Qwen Turbo，先出 1 个站姿，不放大。」

映射到 `vnccs_fill`：

```json
{
  "workflow": "character_creator",
  "mode": "fill_only",
  "label": "Aria",
  "fields": {
    "character.name": "Aria",
    "character.sex": "female",
    "character.age": 19,
    "character.race": "elf",
    "character.hair": "long silver hair, braided",
    "character.eyes": "crimson eyes",
    "character.framing": "Full_body",
    "character.background_color": "Transparent",
    "character.nsfw": false,
    "character.aesthetics": "masterpiece, best quality, cold and elegant",
    "model_profile": "qwen_turbo",
    "generation.target_size": 1024,
    "poses.count": 1,
    "poses.mesh.age": 19,
    "poses.mesh.gender": 0,
    "generator.pose_generation.target_size": 1024,
    "generator.upscaler.mode": "off"
  }
}
```

把 `mode` 改成 `"run"` 并在有空闲显存时执行，就是填充后的自动提交与交付。

## 7 个工作流与字段

| workflow id | 用途 | 主要字段前缀 |
|---|---|---|
| `character_creator` | 角色创建 | `character.*`、`generation.*`、`generator.*`、`poses.*`、`model_profile` |
| `character_cloner` | 已有图克隆角色 | `character.*`、`cloner.*`、`poses.*`、`generator.*` |
| `character_clothes` | 为已有角色设计服装 | `character`、`outfit.*`、`designer.*`、`poses.*` |
| `character_emotions` | 表情差分 | `emotion.model/character/costumes/emotions/settings.*`、`generator.emotion_generation.*` |
| `additional_poses` | 追加姿势 | `additional.character/costume/emotion/sprite`、`poses.*` |
| `background_creator` | 背景与变体 | `background.*`、`background.editor.*`、`generator.upscaler.*` |
| `cg_creator` | CG 合成 | `cg.background_id/selected_image_id/settings.*/model_settings.*` |

每个字段的完整说明以 `vnccs_catalog({workflow})` 的实时输出为准。插件也接受模板里已存在的原始路径 `<role>.<json.path>`，例如 `control.model_params.steps`；高级/未列出的字段先看 `vnccs_catalog({workflow, detail:"raw"})`。

重要的同步行为（自动完成，不需重复填）：

- `character.name` → 同步 `character_info.name`、`generator.character_name`；创建角色还会把 `preview_valid` 置 `false` 以便真正生成新预览。
- `character.sex` / `character.nsfw` → 同步 `generator.gender` / `generator.nsfw_enabled`。
- `character.age` 只改角色描述；姿势人体模型比例请另外填 `poses.mesh.age` 等（`poses.mesh.*` 会同步顶层和活动角色两份）。
- `poses.count` → 截取模板已有的前 N 个姿势；`additional_poses` 的官方模板只带 **1** 个姿势，所以它的 `poses.count` 只能是 1。
- `outfit.top/bottom/head/face/shoes` → 自动把 `activeTab` 切到 `generate` 并清空旧 `costume_revision`；`outfit.name` 同步 `generator.costume`。
- `emotion.costumes` × `emotion.emotions` → 自动重建 `generator.emotion_pairs` 笛卡尔积。
- `background.editor.variants` 可传字符串数组或对象数组，自动补 `id/name/time/weather/additional_details`。
- `model_profile`：只切换权重选择——`qwen_turbo` / `qwen_base` 会同时写 Creator/Emotion/Background/CG 的 `diffusion_model_name` 与 ControlCenter 的 `Qwen Image 2.1 Turbo/基础 INT8 ConvRot` 选择；**不改**步数、CFG、种子，这些用对应字段显式指定。

## 为什么要无头前端（实测发现）

VNCCS 的 `VNCCS_PoseManager` 不是纯后端节点：每次执行都会向浏览器发 `vnccs_req_pose_sync`，等页面里的 Pose Studio 用 Three.js 捕获姿势图，再回传 `captured_images`。只调用 `/prompt` 时没有页面应答，150 秒后必然报 `Pose image SAM import failed: Pose image frontend sync timed out`（本机第一次实测的真实错误）。

因此插件 `run` 链路是：启动/复用隔离的无头 Chrome → 打开 ComfyUI 前端 → 用 `app.loadGraphData()` 载入本次填充好的 UI 工作流 → 取页面自己的 `clientId` → 以**同一个 clientId** 提交 `/prompt`，让 VNCCS 的同步事件直达该页面。页面若卡死/无响应会自动结束并重启一次，再重载工作流。

- 首次/重启后的页面会先等 ComfyUI 的草稿恢复稳定，再替换图；后续直接替换当前图，不用 `Page.navigate`（避免脏图的 beforeunload 对话框卡住无头标签）。
- 只允许同时一个 VNCCS run：若有旧任务在 `queued/running`，新的提交会被拦截，防止前端同步事件被另一个图抢走。
- 若把 `useBrowserWorker` 设为 `false`，会退回纯 `/prompt`；这样 Creator/Clothes 等含 PoseManager 的工作流会超时失败，仅适合不含前端同步节点的实验。

## 模型预检

插件读取 VNCCS 自己的 `control_center.json` 并在以下目录查找：`D:\ComfyUI\ComfyUI\models`、`D:\Comfy-Desktop\ComfyUI-Shared\models`、独立版自己的 `models`。

- `qwen_turbo` 就绪要求：Turbo 主模型、`qwen3vl_8b_int8_convrot.safetensors`、Qwen VAE、Viggle Turbo LoRA。
- `qwen_base` 就绪要求：基础主模型、同一个 int8 文本编码器、VAE；LoRA 同样按模板需求检查。
- `run` 模式对未知模型配置会拦截（当前只对 Qwen 两个预设做预检与支持）；仅 `fill_only` 不拦模型缺失，方便先准备草案。
- 模型下载中残留的 `.vnccs-part` / `.incomplete` 在 `vnccs_status` 里列出。SeedVR2 等放大模型未完成时，可先设 `generator.upscaler.mode = "off"` 做小规模冒烟测试。

## 验证状态

- **离线**：`node scripts/test-offline.mjs` 全部通过（380 项断言）——7 个官方模板加载、每个语义字段默认值可读、填充后仍可转成 API prompt、特殊同步与模型预设、非法字段/类型被拒，并包含无头 Chrome 启动参数与 `runId` 路径约束的安全断言。
- **真实全链路**：`character_creator`（含 1 个 PoseManager 姿势、无头前端同步、Qwen Turbo 6 步采样、关闭放大）真实完成并交付 656×1584 PNG；由 DSH 插件工具 `vnccs_fill(mode="run", detach=true)` 自己拉起无头 Chrome 的宿主路径也已成功，确定性重跑未重写文件时由“已有产出回退”交付。
- **真实服装流程**：`character_clothes` 用 `vnccs_fill` 填参→宿主自动刷新 Aria 角色资料→自动创建 `Moonlit Armor`→无头前端协同→Clothes Designer 预览 → Character Generator 生成 → `vnccs_job` 自动交付 `Sprites/Moonlit Armor/Neutral/sprite_pose_0001.png`（656×1584）。
- 详细实测记录、promptId、产物路径与踩坑见 `docs/VERIFICATION.md`。

## 已知边界（v0.1.0）

- **`character_creator`** 与 **`character_clothes`** 是经过真实实例完整验证的路径（Qwen Turbo 线）。测试实际生成了示例角色 **Aria** 与示例服装 **Moonlit Armor**，保存在 VNCCS 输出库中；如不想保留可在 VNCCS 界面删除，插件运行目录里的交付副本仍在。
- `character_cloner` 需要参考图已经上传到 ComfyUI 并把描述写入 `cloner.source_images`；v0.1 尚未自动上传本地图片，`run` 只做提示不代传。
- `character_emotions` / `additional_poses` 的字段填充齐全，但运行链路尚未逐阶段端到端实测；它们依赖已有角色/服装/表情资产。模板自带的是演示角色名，使用前必须把 `character`、`emotion.*`、`additional.*` 等覆盖成你已有的资产。
- `character_clothes` 的 `run` 只会在 `outfit.mode=generate` 时自动注册新服装；`clone` 模式仍要求目标服装和参考图已存在。修改已有服装的已存字段目前通过填充稿状态生效，尚未做独立的在线实测。
- `background_creator` 的字段填充齐全；其生成链路（SeedVR2、MOSS 等）尚未在此机器完整实测，先当作实验性 run。
- `cg_creator` 的 3D 摆位、相机轨迹、FOV、光照等是前端交互状态，`pose_scenes` 结构很大；v0.1 只把常用标量字段填入，**CG 的自动化运行/交付为实验性**，不要把 `/prompt` 成功等同于能还原你想摆的 3D 构图。必要时仍用 VNCCS 页面调整 CG。
- 截图/视频/3D 产物种类很多，交付只按新产生/变更的媒体文件收集，最多 `maxDeliverables`（默认 500）；未列出的文件仍在 ComfyUI 输出目录。
- 本插件不管理模型下载、不安装节点；`fill_only` 不改角色/服装/背景库；`run` 会让 VNCCS 按工作流保存新角色/服装/精灵（服装生成前可能先注册新服装）。

## 安全模型

- **仅回环网络**：默认只访问 `http://127.0.0.1:8190`；没有公网监听端口，也没有遥测。无头 Chrome 的 DevTools 调试端口只绑定 `127.0.0.1`，**不启用 `--remote-allow-origins=*`**；已实测跨源 `Origin: https://evil.example` 的 CDP WebSocket 握手返回 HTTP 403，而本机 Node 客户端正常。
- **隔离浏览器**：Chrome 使用 `runs/_browser-profile` 下的专用 profile，不读取你日常浏览器的 cookies、历史或登录态；`runs/` 被 `.gitignore` 排除，不会进入 Git 仓库。不要在插件运行期间把该目录或 `browser.json` 同步/上传到不可信位置。
- **无第三方依赖**：`package.json` 没有 `dependencies`、`devDependencies`、安装脚本或可执行 bin；核心只用 Node 内置模块。无 `eval`/`new Function`；外部进程只有按配置路径启动的本机 Python（ComfyUI）和本机 Chrome，以及 Windows 自带的 `taskkill.exe`。
- **输入边界**：`runId` 只允许字母/数字开头且不含路径分隔符的受限名称，解析后的目录必须仍在 `runsDir` 内；工作流模板/字段只写已存在的 JSON 路径。无头页面只加载本机 ComfyUI 前端和本插件填充的官方模板。
- **隐私/仓库卫生**：仓库与文档不含密码、Token、Cookie、浏览器 profile、用户目录名（`C:\Users\<用户名>`）或生成图片的内嵌元数据；唯一 PNG 预览只有 `IHDR/IDAT/IEND` 块，没有文本/EXIF。文档仍包含本机盘符路径（如 `D:\Comfy-Desktop\...`）作为部署复现说明，这属于环境信息而非凭据。
- **信任边界**：插件以当前用户权限运行，信任本机 `vnccsDir`、`comfyUrl`、`pythonExe`、`browserExe` 和 `extraModelPathsConfig` 配置以及 VNCCS/ComfyUI 自身代码；不适用于多租户主机或把 8190/浏览器调试端口暴露到不可信网络。`run` 模式会按用户意图写入 VNCCS 输出/服装库，属于功能行为而非漏洞。

## 配置（`cordis.patch.yml`）

已写入本机覆盖：`comfyUrl=127.0.0.1:8190`、`vnccsDir`、`outputDir`、`autoStart=true`、`defaultMode=fill_only`。其余默认值在 `lib/config.js`，常用可调项：

- `runsDir`：默认 `<插件目录>/runs`；每次填充/运行的 `workflow.ui.json`、`changes.json`、`prompt.api.json`、`run.json`、`deliverables/` 都在 `runs/<runId>/`。
- `useBrowserWorker`（默认 true）、`browserExe`（默认自动找 Chrome/Edge）、`browserDebugPort`（9333）、`browserProfileDir`（默认 `<runsDir>/_browser-profile`）、`frontendWarmupMs` / `frontendSettleMs`：无头前端工作进程设置。`runs/browser-worker.log` 有启动/重启日志。
- `autoStart`：目标实例离线时是否自动后台启动；启动参数用 `pythonExe`、`mainPy`、`portOf(comfyUrl)`、`extraModelPathsConfig`、`inputDir`、`outputDir`。若显式给 `launchArgs` 则整体替换默认参数数组。
- `runTimeoutMs`：`mode:"run"` 默认最长等待（默认 3,600,000 ms）；`jobWaitDefaultSeconds`：`vnccs_job wait` 默认等待秒数。
- `maxDeliverables`：单次最多复制多少个新产物。

## 维护/开发

- `scripts/test-offline.mjs`：纯 Node 离线测试，不需要 ComfyUI。
- `scripts/check-live.mjs`：只读实时探测（运行时/节点/模型/下载残留）。
- `scripts/live-smoke.mjs`：真实实例小规模冒烟（会实际写入 VNCCS 输出与角色库，仅手动运行；在受沙箱限制的终端里手动跑时可能需要非受限环境，正常插件调用由 DSH 宿主管理）。
- 升级 VNCCS 后：重新跑离线测试，并在新会话用 `vnccs_status` / `vnccs_catalog` 核对字段差异；插件注册的说明只描述它实际实现的能力。
