# dsh-vnccs 实测与验收记录

日期：2026-12-27（本机时间，UTC+8）。DSH `0.3.0-rc.5`，Electron 桌面 profile `desktop`。

> 仓库说明：以下 `runs/...` 是验证时本机生成的运行目录，已被 `.gitignore` 排除、不随源码上传；其中服装流程的最终精灵副本作为文档预览保存在 `docs/assets/moonlit-armor-preview.png`。测试角色 Aria / Moonlit Armor 仍保留在本机 VNCCS 输出库中。

## 1. 环境治理

| 项目 | 结果 |
|---|---|
| VNCCS 节点 | `D:\Comfy-Desktop\ComfyUI-Installs\ComfyUI\ComfyUI\custom_nodes\vnccs`，版本 **3.4.6**（pyproject） |
| VNCCS 实例 | ComfyUI **0.42.1**，独立运行在 **127.0.0.1:8190**；`dsh-qwen-paint` 的便携版 0.49.0 继续占 8188 |
| 启动方式 | 独立版 `.venv\Scripts\python.exe main.py --port 8190 --disable-auto-launch --enable-manager --extra-model-paths-config <Desktop 实例 YAML> --input-directory … --output-directory …\ComfyUI-Shared\output`；插件 `autoStart` 使用同一套参数 |
| `vnccs-utils` 冲突 | 原来同时装 `vnccs-utils 0.7.13` 与 `vnccs-utils-maintained 0.6.0`；实测 `/object_info` 里 `VNCCS_PoseStudio / UniCanvas / PositionControl / VisualPositionControl / BBox_Extractor` 全由 **vnccs-utils-maintained** 提供，同时上游独有的 `VNCCS_3DFactory` 也在加载（混合版本）。已把维护分支目录改名为 `vnccs-utils-maintained.disabled`（未删除），重启后 = 官方上游唯一提供，核心节点 **15/15**、工具节点缺失 0、utils 冲突 false |
| 模型 | `qwen_image_2.1_int8_convrot`、`qwen_image_2.1_turbo_int8_convrot`、`qwen3vl_8b_int8_convrot`、`qwen_image_2.1_vae_bf16`、Viggle Turbo、Pose Studio/ClothesCore/Lucid Dreams/Overhaul QI2 LoRA 等均就绪；`qwen_turbo`、`qwen_base` 预设均 ready |
| 仍在变化的模型 | 测试期间 VNCCS 按需下载了 Pose Studio 的 SAM-3D、BiRefNet 等运行时文件；收尾时 `vnccs_status` 仍能看到运行时按需下载产生的 `.vnccs-part`（文件名随前端继续变化）与 HF 缓存旧 `.incomplete`。这些不属于 Qwen 两个预设；后续下载以 VNCCS 实际状态为准 |

说明：模型文件实际落在 `D:\ComfyUI\ComfyUI\models`（Desktop 把便携版 models 作为首个共享搜索路径），独立版通过 `--extra-model-paths-config` 读取；`D:\Comfy-Desktop\ComfyUI-Shared\models` 里另有一份旧 Qwen 基础模型副本。没有移动正在下载的文件。

## 2. 离线回归

命令：`node scripts/test-offline.mjs`

结果：**ALL OFFLINE TESTS PASSED — 380 checks**

- 7 个官方 UI 模板均可加载，所有声明的语义字段都能读取默认值（无 undefined）。
- 原始模板转为 API prompt 成功，节点数完整；填充后仍可转换；原模板对象未被修改。
- `character.*` / `poses.*` / `outfit.*` / `emotion.*` / `additional.*` / `background.*` / `cg.*` / `model_profile` 的同步断言通过。
- 非法字段、类型不符、模型预设越界、姿势数越界均按预期抛错；`character.name` / `outfit.name` 不符合 VNCCS `[A-Za-z0-9 _-]{1,120}` 规则也会在填充阶段被拒。
- 安全断言：`browserLaunchArgs` 必须显式 `--remote-debugging-address=127.0.0.1`、不得带 `--remote-allow-origins=*` 或 `--no-sandbox`、必须使用隔离 profile；`runDir` 拒绝 `.`、`..`、`../escape`、`a/b`、`a\b`、`.hidden`、空串等。

## 3. 真实全链路

### 3.1 第一次（发现 PoseManager 必须有前端）

- promptId `f2024dd7-b81a-42bc-abf9-8166d4761ebe`（约 15:31 提交，15:43 左右报错）。
- `CharacterCreatorV2` 在 118.47 秒内真实完成 Qwen Turbo 预览（`output/VNCCS/Characters/Aria/cache/preview.png`，2.2MB）。
- 之后 `VNCCS_PoseManager` 报：
  `Pose image SAM import failed: Pose image frontend sync timed out.`
- 根因（读 `vnccs-utils/nodes/pose_studio.py`）：Pose Studio 每次 generate 都向执行客户端发送 `vnccs_req_pose_sync`，等待浏览器 widget 回传 `captured_images`；纯 `/prompt` 没有前端。不是模型缺失。
- 该次失败记录已从最终 `runs` 目录清理，不再影响 `vnccs_status` 的最近任务。

### 3.2 无头前端修复后的角色创建（脚本路径）

- runId `20261227-155808-smoke-aria-6ec7`，promptId `49d8aaf3-f372-4548-9d62-d0b45406abfe`。
- 提交时复用同一输入的上一次已生成预览缓存（`preview_valid=true, preview_source="gen"`，0.14s 命中）；测试目的为集中验证后续 PoseManager→Generator 链路；普通新角色不会复用缓存。
- 使用专用无头 Chrome（首次由开发脚本启动，CDP 9333、隔离 profile、WebGL 实际为 NVIDIA RTX 5070 Direct3D11 ANGLE）；`app.loadGraphData(filledUiWorkflow)` 加载后，以页面自己的 `clientId` 提交 `/prompt`。
- 结果：**completed**，`2026-12-27T07:58:17.450Z → 08:00:16.995Z`，约 **119.5s**；PoseManager 前端同步成功（角色图 → SAM 姿势/体型 → 捕获 1 张姿势参考），CharacterGenerator 应用 PoseStudioV3 + Viggle Turbo LoRA，6 步采样，放大关闭，保存 1 张精灵。
- 交付：`runs/20261227-155808-smoke-aria-6ec7/deliverables/VNCCS/Characters/Aria/Sprites/Naked/Neutral/sprite_pose_0001.png`，656×1584，1,159,285 bytes；视觉检查确认是银发红瞳精灵、单姿势全身角色。

### 3.3 通过真实 DSH 工具运行 + 宿主自启浏览器

- 先手动停掉测试脚本启动的 Chrome，确认 9333 无 LISTENING。
- 调用插件工具 `vnccs_fill({workflow:"character_creator", mode:"run", detach:true, label:"host-smoke", …同 Aria 字段 + 预览缓存复用})`。
- runId `20261227-160046-host-smoke-eb01`，promptId `b6ef7e35-04d6-45dc-9b3a-12161cbeef7e`。
- DSH 宿主成功自行启动专用无头 Chrome（`runs/browser.json`：pid 54072、port 9333、隔离 profile），`run.json.frontend={clientSide:true,nodeCount:4}`。
- 结果：**completed**，`08:00:56.648Z → 08:01:11.097Z`，14.4s（相同输入的缓存命中；Generation completed 日志耗时远短于上一次的 119.5s）。
- 这次是**完全相同种子/输入的确定性重跑**，VNCCS 输出字节未变且未重写文件，首次变更扫描得到 0。已修复交付器：当 changed-files 为空时回退到该角色名下的现成媒体文件并标注 `origin:"existing-unchanged"`。用真实 `vnccs_job` 重扫后交付 1 张同路径 PNG（1,159,285 bytes）。
- 另测试 `vnccs_submit(runId=已完成的任务)` 幂等返回已完成，不重复提交、不重复跑 GPU。

### 3.4 真实服装工作流（含自动建服装、自动刷新角色资料、卡死自恢复）

- 第一次尝试 `outfit.name="月夜轻甲"`：VNCCS `/vnccs/save_costume` 返回 HTTP 400 `costume may only contain letters, numbers, spaces, underscores and hyphens`，提交被阻断且**未写入脏数据**。随后把该规则加入插件填充校验。
- 改为合法名 `Moonlit Armor`。实际调用 `vnccs_fill({workflow:"character_clothes", mode:"run", detach:true, …})`，runId 最终为 `20261227-160403-outfit-smoke-ad8f`。
- 插件在 run 前做了：
  - 通过 `/vnccs/config?name=Aria` 把 Aria 的真实 `character_info` 刷新进 `ClothesDesigner`（之前模板是演示角色 Alina），同步 generator.gender/nsfw；
  - 通过带 `X-VNCCS-CSRF: 1` 的原生 `POST /vnccs/save_costume`（`create_only:true`）为 Aria 创建 **Moonlit Armor**，写入填充的上装/下装/头饰/鞋子描述；`fill_only` 不做这步；
  - 发现并修复 `/vnccs/get_character_costumes` 只列已有成图的服装、不列刚注册服装的问题，存在性判断改用 `/vnccs/config` 的 `costumes` 键。
- 期间两次真实故障与修复：
  1. 第三次提交时旧无头页已经因 VNCCS 图变脏，`Page.navigate` 等 beforeunload 卡住 → 改为**不导航**，直接对现有页 `app.loadGraphData`；增加页面无响应时 `taskkill` 专用 Chrome 并重启一次的重试。
  2. 新 Chrome 会异步恢复旧草稿，导致刚载入的图被覆盖、等节点超时 → 增加 `frontendWarmupMs`（默认 2500ms）等草稿恢复稳定后再加载。
- 修复后用真实 `vnccs_submit(runId)` 恢复同一 run（没有重复建角色；`/vnccs/save_costume` 幂等/409 被当作已存在）：
  - promptId `1726631e-99a0-4506-9db8-c3f1121da5e8`。
  - 提交 `2026-12-27T08:06:57.129Z`，完成 `08:09:36.541Z`，约 **159.4s**。
  - VNCCS 日志：Clothes Designer preview（Aria / Moonlit Armor / generate）→ Character Generator 用 Qwen Turbo pipeline + PoseStudio/ClothesCore LoRA → 出图保存。
  - 交付：`runs/20261227-160403-outfit-smoke-ad8f/deliverables/VNCCS/Characters/Aria/Sprites/Moonlit Armor/Neutral/sprite_pose_0001.png`，656×1584，1,252,433 bytes；视觉检查：角色保留银发红瞳与姿势，穿着银白胸甲、深蓝战裙、银色额冠与长靴，与填写描述一致。

## 4. 真实 DSH 工具调用清单

- `vnccs_status`：多次真实调用；修复后正确列出已有角色 Aria、Qwen 两预设 ready、运行时仍下载的部分文件。
- `vnccs_catalog({workflow:"character_creator", detail:"summary"})`：真实返回 4 个超级节点及状态顶层键。
- `vnccs_fill(mode:"fill_only")`：真实生成服装工作流填充稿与 13 项改动。
- `vnccs_fill(mode:"run", detach:true)`：真实完成 Creator（宿主自启 Chrome）与 Clothes（自动建服装）。
- `vnccs_submit`：完成恢复提交与已完成任务幂等验证。
- `vnccs_job(status/wait)`：真实完成等待、交付、确定性重跑重扫。
- 安装：`plugin_manager.install_bundle` → `application:"applied"`；代码更新后 `set_plugin target":"include:vnccs"` → `application:"applied"`，工具在本会话即时可见可用。
- 图标/元数据：SVG 为自绘 36×36、本地资源；本会话没有浏览器可视化检查插件管理页的渲染效果，仅验证了 JSON/YAML/XML 可解析、资源导出与工具实际注册/调用。

## 5. 未完成的实测边界（不夸大）

- `character_emotions`、`additional_poses`、`background_creator`、`cg_creator` 只完成离线解析/填充/转换测试，**没有**真实跑完生成；CG 的 3D 摆位本来就是前端重交互状态，v0.1 只支持常用标量字段，run 为实验性。
- `character_cloner` 需先上传参考图并写 `cloner.source_images`；插件未实现自动上传。
- SeedVR2 放大、完整分辨率的角色批量（12 姿势）、多服装/多表情大批量没有做性能/质量验收；本次为控制 8GB 显存测试负荷，使用 1 姿势、1024 目标分辨率、放大 off（相关模型文件现已出现在磁盘上）。
- 测试实际写入了 VNCCS 输出库：角色 **Aria**、其 **Naked** 基础精灵、服装 **Moonlit Armor** 及其 1 张精灵；另下载了 VNCCS 运行时按需依赖。若不希望保留示例，可在 VNCCS 界面删除角色/服装；`runs/` 中的交付副本不受影响。

## 6. 公开仓库安全审计（2026-12-27）

- **审计对象**：从 GitHub API/codeload 下载的公开提交 `d959f31cd144334e049d962de78b4b3ad43366e6` tar 包；28 个 blob 的 Git SHA 与 GitHub tree API 逐一匹配（0 不一致），无符号链接、无可执行位、无子模块。
- **密钥/隐私文本扫描**：27 个文本文件未发现 GitHub/云厂商 Token、私钥块、JWT/Bearer、硬编码密码/API Key 赋值、邮箱地址、`C:\Users\<用户名>` 或 POSIX 用户目录。URL 只有 GitHub 仓库地址、`http://127.0.0.1:*` 和 SVG 命名空间；IPv4 只有 `127.0.0.1`。绝对路径仅是本机盘符部署路径（`D:\Comfy-Desktop\...`、`D:\ComfyUI\...`），不含 Windows 用户名或 DSH 用户目录。
- **唯一二进制文件**：`docs/assets/moonlit-armor-preview.png` 仅包含 `IHDR/IDAT/IEND` chunks；Pillow 报告 `PIL.info` 为空、EXIF 0 项、文本元数据 0 字符，没有隐藏工作流、提示词、URL、路径或邮箱。
- **供应链**：`package.json` 为 `private:true`，无 dependencies/devDependencies/peerDependencies/optionalDependencies，无 npm `scripts`、无 `bin`、无安装钩子；代码只使用 Node 内置模块及本机 Chrome/Python。未发现 `eval` / `new Function`。
- **发现并修复的问题 1（真实加固项）**：初版 `lib/cdp.js` 启动无头 Chrome 时带 `--remote-allow-origins=*`，会放宽 DevTools WebSocket 的来源校验；虽然端口只监听回环且是隔离 profile，仍不应允许任意网页 Origin。修复：移除该通配参数，显式 `--remote-debugging-address=127.0.0.1`，强化为可单测的 `browserLaunchArgs`。
  - 加固后实测：Chrome/158 用审计专用端口 9444 与临时 profile 启动，`netstat` 显示仅 `127.0.0.1:9444 LISTENING`；Node 原生 WebSocket（无浏览器 Origin）正常 `Runtime.evaluate`、导航并取得 ComfyUI `clientId`；使用 `Origin: https://evil.example` 的 .NET ClientWebSocket 握手被拒 **HTTP 403**。插件实例的旧 Chrome 已重启/替换为加固参数，临时端口进程已清理。
- **发现并修复的问题 2（低风险路径卫生）**：`runDir` 原来只做字符集检查，会接受 `.`/`..`/隐藏名。修复为“字母或数字开头、仅 `[A-Za-z0-9._-]`、最长 128、解析后必须仍在 `runsDir` 内”；加入离线断言。
- **仍存在的非漏洞信息**：公开仓库包含 GitHub 用户名、项目自有的 MIT LICENSE、真实生成的角色预览图（已获用户公开确认）、测试时在本机产生的 promptId 与本机盘符部署路径；它们不包含凭据或系统账户名。历史提交中仍可看到初版通配 CDP 参数源码，但那不是密钥，HEAD 已修复。插件信任本机配置路径与 VNCCS/ComfyUI 代码，不面向不可信多用户主机或公网暴露。
