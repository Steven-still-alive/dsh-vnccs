/**
 * VNCCS 3.4.6 knowledge: official workflows, their VNCCS super-nodes, and
 * user-facing parameter aliases. This is deliberately static: it is the
 * contract validated by our offline tests against the installed templates.
 */

export const VNCCS_VERSION = '3.4.6'

export const WORKFLOWS = {
  character_creator: {
    file: 'VNCCS_3.4_Step1_CharacterCreator.json',
    title: '角色创建（Character Creator）',
    short: '用文字/预设从零创建一个角色底图与基础精灵。',
    aliases: {
      character: 'CharacterCreatorV2',
      generator: 'VNCCS_CharacterGenerator',
      control: 'VNCCS_ControlCenter',
      poses: 'VNCCS_PoseManager',
    },
  },
  character_cloner: {
    file: 'VNCCS_3.4_Step1_CharacterCloner.json',
    title: '角色克隆（Character Cloner）',
    short: '以已有角色图片为参考，重建可继续做姿势的同角色精灵。',
    aliases: {
      cloner: 'CharacterCloner',
      generator: 'VNCCS_CharacterCloneGenerator',
      control: 'VNCCS_ControlCenter',
      poses: 'VNCCS_PoseManager',
    },
  },
  character_clothes: {
    file: 'VNCCS_3.4_Step2_CharacterClothes.json',
    title: '服装设计（Clothes Designer）',
    short: '为已存在的角色生成一套新服装的全部姿势精灵。',
    aliases: {
      designer: 'ClothesDesigner',
      generator: 'VNCCS_ClothesGenerator',
      control: 'VNCCS_ControlCenter',
      poses: 'VNCCS_PoseManager',
    },
  },
  character_emotions: {
    file: 'VNCCS_3.2_Step3_CharacterEmotions.json',
    title: '表情生成（Emotions Generator）',
    short: '为已存在的角色/服装批量生成表情差分。',
    aliases: {
      emotion: 'EmotionGeneratorV2',
      generator: 'VNCCS_EmotionsGenerator',
    },
  },
  additional_poses: {
    file: 'VNCCS_3.4_AdditionalPoses.json',
    title: '追加姿势（Additional Poses）',
    short: '给已有角色/服装/表情追加新的姿势精灵。',
    aliases: {
      additional: 'VNCCS_AdditionalPoses',
      generator: 'VNCCS_AdditionalPosesGenerator',
      control: 'VNCCS_ControlCenter',
      poses: 'VNCCS_PoseManager',
    },
  },
  background_creator: {
    file: 'VNCCS_3.4_Step4_BackgroundCreator.json',
    title: '背景创建（Background Creator）',
    short: '描述场景，创建背景及早晨/夜晚/天气等变体。',
    aliases: {
      background: 'VNCCS_BackgroundCreator',
      generator: 'VNCCS_BackgroundGenerator',
      control: 'VNCCS_ControlCenter',
    },
  },
  cg_creator: {
    file: 'VNCCS_3.4_Step5_CG_Creator.json',
    title: 'CG 场景创作（CG Creator）',
    short: '把角色精灵放进背景，用相机/3D 场景合成 CG。',
    aliases: {
      cg: 'VNCCS_CGCreator',
    },
  },
}

/** super-nodes whose JSON lives at a fixed widgets_values index */
export const JSON_TARGETS = {
  CharacterCreatorV2: { widget: 0, input: 'widget_data' },
  CharacterCloner: { widget: 0, input: 'widget_data' },
  ClothesDesigner: { widget: 0, input: 'widget_data' },
  VNCCS_PoseManager: { widget: 0, input: 'pose_data' },
  VNCCS_CharacterGenerator: { widget: 2, input: 'widget_data' },
  VNCCS_CharacterCloneGenerator: { widget: 2, input: 'widget_data' },
  VNCCS_ClothesGenerator: { widget: 2, input: 'widget_data' },
  VNCCS_EmotionsGenerator: { widget: 0, input: 'widget_data' },
  VNCCS_AdditionalPosesGenerator: { widget: 1, input: 'widget_data' },
  VNCCS_BackgroundGenerator: { widget: 0, input: 'widget_data' },
  VNCCS_ControlCenter: { widget: 1, input: 'node_state' },
  VNCCS_BackgroundCreator: { widget: 1, input: 'background_data' },
  VNCCS_CGCreator: { widget: 0, input: 'cg_data' },
  VNCCS_AdditionalPoses: { widget: 0, input: 'widget_data' },
}

/** Model profiles only switch weights/selection. Sampling values stay as in the template unless overridden. */
export const MODEL_PROFILES = {
  qwen_turbo: {
    label: 'Qwen Image 2.1 Turbo INT8 ConvRot',
    diffusion: 'qwen_image_2.1_turbo_int8_convrot.safetensors',
    clip: 'qwen3vl_8b_int8_convrot.safetensors',
    vae: 'qwen_image_2.1_vae_bf16.safetensors',
    note: 'Qwen-Image-2.1 Turbo 主模型 + int8 ConvRot 文本编码器 + bf16 VAE',
  },
  qwen_base: {
    label: 'Qwen Image 2.1 INT8 ConvRot',
    diffusion: 'qwen_image_2.1_int8_convrot.safetensors',
    clip: 'qwen3vl_8b_int8_convrot.safetensors',
    vae: 'qwen_image_2.1_vae_bf16.safetensors',
    note: 'Qwen-Image-2.1 基础主模型 + int8 ConvRot 文本编码器 + bf16 VAE',
  },
}

const F = (key, type, desc, extra = {}) => ({ key, type, desc, ...extra })
const B = (role, path) => ({ bind: { role, path } })

const characterInfoFields = [
  F('character.sex', 'string', '性别，VNCCS 常用值为 female / male（同步 generator.gender）。', { special: 'character.sex' }),
  F('character.age', 'integer', '角色年龄（正整数）。', { ...B('character', 'character_info.age'), min: 1, max: 120 }),
  F('character.framing', 'string', '构图，例如 cowboy_shot / Full_body / portrait。', B('character', 'character_info.framing')),
  F('character.style', 'string', 'VNCCS 风格库 ID；none 表示不用预设风格。自由风格可填 custom_style + style_description。', B('character', 'character_info.style')),
  F('character.custom_style', 'string', '自定义风格名称或简短描述。', B('character', 'character_info.custom_style')),
  F('character.style_description', 'string', '自定义风格的详细画面描述。', B('character', 'character_info.style_description')),
  F('character.race', 'string', '种族/外貌族群描述，例如 human、elf、精灵。', B('character', 'character_info.race')),
  F('character.skin_color', 'string', '肤色描述。', B('character', 'character_info.skin_color')),
  F('character.hair', 'string', '发型发色描述，例如 silver hair, long hair。', B('character', 'character_info.hair')),
  F('character.eyes', 'string', '瞳色/眼型描述，例如 red eyes。', B('character', 'character_info.eyes')),
  F('character.face', 'string', '面部特征，例如 freckles、glasses、scar。', B('character', 'character_info.face')),
  F('character.body', 'string', '体型/身材描述。', B('character', 'character_info.body')),
  F('character.breast_size', 'string', '胸部特征标签（仅女性角色时通常使用）。', B('character', 'character_info.breast_size')),
  F('character.additional_details', 'string', '其他外貌/配饰细节。', B('character', 'character_info.additional_details')),
  F('character.aesthetics', 'string', '画质/审美提示词。', B('character', 'character_info.aesthetics')),
  F('character.negative_prompt', 'string', '负面提示词。', B('character', 'character_info.negative_prompt')),
  F('character.lora_prompt', 'string', 'LoRA 触发词。', B('character', 'character_info.lora_prompt')),
  F('character.background_color', 'string', '底色，例如 Transparent / Green / White / Blue。', B('character', 'character_info.background_color')),
  F('character.seed', 'integer', '角色预览种子。', { ...B('character', 'character_info.seed'), min: 0 }),
  F('character.nsfw', 'boolean', '是否生成无衣基础体型；同时同步 generator.nsfw_enabled。', { special: 'character.nsfw' }),
]

const poseGenFields = [
  F('generator.pose_generation.target_size', 'integer', '姿势精灵生成分辨率。', { ...B('generator', 'pose_generation.target_size'), min: 256 }),
  F('generator.pose_generation.background_color', 'string', '生成底色；from_generator 表示跟随上游角色节点。', B('generator', 'pose_generation.background_color')),
  F('generator.pose_generation.instruction', 'string', '编辑指令/提示词模板。', B('generator', 'pose_generation.instruction')),
  F('generator.pose_sampler.steps', 'integer', '姿势生成步数；inherit_pipe=true 时通常由模型管道接管。', { ...B('generator', 'pose_sampler.steps'), min: 1 }),
  F('generator.pose_sampler.cfg', 'number', 'CFG；inherit_pipe=true 时通常由模型管道接管。', { ...B('generator', 'pose_sampler.cfg'), min: 0 }),
  F('generator.pose_sampler.seed', 'integer', '姿势种子。', B('generator', 'pose_sampler.seed')),
  F('generator.pose_sampler.inherit_pipe', 'boolean', '是否继承模型管道的采样参数。', B('generator', 'pose_sampler.inherit_pipe')),
  F('generator.upscaler.mode', 'string', '放大模式；例如 seedvr 或 off（OFF 可跳过放大）。', B('generator', 'upscaler.mode')),
  F('generator.upscaler.model', 'string', 'SeedVR2 模型文件名。', B('generator', 'upscaler.model')),
  F('generator.upscaler.resolution', 'integer', '放大目标分辨率。', { ...B('generator', 'upscaler.resolution'), min: 256 }),
  F('generator.bg_remove.preset', 'string', '抠像预设，例如 Native（QI2 透明底）/ balanced。', B('generator', 'bg_remove.preset')),
]

const poseFields = [
  F('poses.count', 'integer', '要渲染的姿势数量（截取模板前 N 个姿势，1–12）。', { special: 'poses.count', min: 1, max: 12 }),
  F('poses.mesh.age', 'number', '姿势人体模型的年龄（同时写入顶层与活动角色）。', { special: 'poses.mesh', path: 'age' }),
  F('poses.mesh.gender', 'integer', '姿势人体模型性别：0=女性，1=男性。', { special: 'poses.mesh', path: 'gender' }),
  F('poses.mesh.height', 'number', '人体模型身高滑块，通常 0–1。', { special: 'poses.mesh', path: 'height' }),
  F('poses.mesh.weight', 'number', '体重滑块，通常 0–1。', { special: 'poses.mesh', path: 'weight' }),
  F('poses.mesh.muscle', 'number', '肌肉量滑块，通常 0–1。', { special: 'poses.mesh', path: 'muscle' }),
  F('poses.mesh.breast_size', 'number', '胸部比例滑块，通常 0–1。', { special: 'poses.mesh', path: 'breast_size' }),
  F('poses.export.user_prompt', 'string', '附加给姿势渲染的全局提示词。', B('poses', 'export.user_prompt')),
]

const controlFields = [
  F('control.loras', 'array', 'ControlCenter 的 LoRA 列表 [{name,auto_apply,strength}]。', B('control', 'loras')),
]

export const FIELDS = {
  character_creator: [
    F('character.name', 'string', '角色名；仅英文字母、数字、空格、下划线、连字符（VNCCS 存储规则）。同步写入 Creator 配置、Generator 角色名，并将预览标记为新生成。', { special: 'character.name' }),
    ...characterInfoFields,
    F('model_profile', 'string', '模型权重预设：qwen_turbo 或 qwen_base（仅切换模型/LoRA 选择，不改步数）。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
    F('generation.mode', 'string', 'Creator 预览的生成模式：illustrious / anima / qi2。', { ...B('character', 'gen_settings.generation_mode') }),
    F('generation.target_size', 'integer', 'Creator 预览目标分辨率。', { ...B('character', 'gen_settings.target_size'), min: 256 }),
    F('generation.steps', 'integer', 'Creator 预览步数。', { ...B('character', 'gen_settings.steps'), min: 1 }),
    F('generation.cfg', 'number', 'Creator 预览 CFG。', { ...B('character', 'gen_settings.cfg'), min: 0 }),
    F('generation.sampler', 'string', 'Creator 预览采样器。', B('character', 'gen_settings.sampler')),
    F('generation.scheduler', 'string', 'Creator 预览调度器。', B('character', 'gen_settings.scheduler')),
    F('generation.seed', 'integer', 'Creator 预览种子。', { ...B('character', 'gen_settings.seed'), min: 0 }),
    F('generation.seed_mode', 'string', '种子模式，例如 fixed / random。', B('character', 'gen_settings.seed_mode')),
    F('generation.turbo_enabled', 'boolean', 'Creator 预览是否启用 Turbo LoRA。', B('character', 'gen_settings.turbo_enabled')),
    F('generator.character_name', 'string', 'Generator 写出的角色名（character.name 会自动同步）。', B('generator', 'character_name')),
    F('generator.gender', 'string', 'Generator 性别（character.sex 会自动同步）。', B('generator', 'gender')),
    F('generator.nsfw_enabled', 'boolean', 'Generator 是否走无衣基础体型分支（character.nsfw 会自动同步）。', B('generator', 'nsfw_enabled')),
    ...poseGenFields,
    ...poseFields,
    ...controlFields,
  ],
  character_cloner: [
    F('character.name', 'string', '克隆出的新角色名（仅英文字母、数字、空格、下划线、连字符；同步 cloner 与 generator）。', { special: 'cloner.name' }),
    ...characterInfoFields.map((entry) => entry.key.startsWith('character.') ? entry : entry),
    F('cloner.source_images', 'array', '参考图描述数组；通常需先把图片上传到 ComfyUI /upload/image。模板为空。', B('cloner', 'source_images')),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
    F('generator.character_name', 'string', 'Generator 角色名（character.name 会自动同步）。', B('generator', 'character_name')),
    F('generator.gender', 'string', 'Generator 性别（character.sex 会自动同步）。', B('generator', 'gender')),
    F('generator.nsfw_enabled', 'boolean', '克隆时是否额外生成去衣精灵（模板默认 false）。', B('generator', 'nsfw_enabled')),
    ...poseGenFields,
    ...poseFields,
    ...controlFields,
  ],
  character_clothes: [
    F('character', 'string', '已存在的角色名（服装不会创建新角色）。', { special: 'clothes.character' }),
    F('outfit.name', 'string', '新服装套装名称；仅英文字母、数字、空格、下划线、连字符（例如 Moonlit Armor），不能是 Naked / Original。', { special: 'clothes.name' }),
    F('outfit.top', 'string', '上装描述。', { special: 'clothes.desc', part: 'top' }),
    F('outfit.bottom', 'string', '下装描述。', { special: 'clothes.desc', part: 'bottom' }),
    F('outfit.head', 'string', '头饰/帽子描述。', { special: 'clothes.desc', part: 'head' }),
    F('outfit.face', 'string', '面部配饰（眼镜、面纱等）描述。', { special: 'clothes.desc', part: 'face' }),
    F('outfit.shoes', 'string', '鞋子描述。', { special: 'clothes.desc', part: 'shoes' }),
    F('outfit.mode', 'string', 'generate=按字段文字生成；clone=从参考图克隆服装。', { special: 'clothes.mode', enum: ['generate', 'clone'] }),
    F('designer.clone_image', 'object', '克隆模式的服装参考图描述（{name,type,subfolder}）。', B('designer', 'clone_image')),
    F('designer.seed', 'integer', '服装生成种子（designer.gen_settings.seed）。', { ...B('designer', 'gen_settings.seed'), min: 0 }),
    F('designer.background_color', 'string', '服装生成底色（designer.gen_settings.background_color）。', B('designer', 'gen_settings.background_color')),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
    F('generator.character_name', 'string', 'Generator 角色名（由 character 同步）。', B('generator', 'character_name')),
    F('generator.costume', 'string', 'Generator 服装名（outfit.name 会自动同步）。', B('generator', 'costume')),
    F('generator.nsfw_enabled', 'boolean', '该服装是否允许生成无衣基础体型（视角色配置而定）。', B('generator', 'nsfw_enabled')),
    ...poseGenFields,
    ...poseFields,
    ...controlFields,
  ],
  character_emotions: [
    F('emotion.model', 'string', '表情生成模型家族：QI2 / Anima / Illustrious / Ideogram4.6（Qwen 线用 QI2）。', B('emotion', 'model')),
    F('emotion.character', 'string', '已存在的角色名（同步 generator.character_name）。', { special: 'emotions.character' }),
    F('emotion.costumes', 'array', '要处理的服装名数组；会自动刷新 generator.emotion_pairs。', { special: 'emotions.costumes' }),
    F('emotion.emotions', 'array', '要生成的表情 ID 数组（如 explosive-fury、自定义 ID）；会自动刷新 generator.emotion_pairs。', { special: 'emotions.emotions' }),
    F('emotion.prompt_style', 'string', '提示词风格，例如 SDXL Style；通常保持默认。', B('emotion', 'prompt_style')),
    F('emotion.settings.steps', 'integer', '表情生成采样步数（自动落在 mode_settings.qi2 对应的作用域）。', { ...B('emotion', 'settings.steps'), min: 1 }),
    F('emotion.settings.cfg', 'number', '表情生成 CFG。', { ...B('emotion', 'settings.cfg'), min: 0 }),
    F('emotion.settings.sampler', 'string', '表情生成采样器。', B('emotion', 'settings.sampler')),
    F('emotion.settings.scheduler', 'string', '表情生成调度器。', B('emotion', 'settings.scheduler')),
    F('emotion.settings.seed', 'integer', '表情生成种子。', { ...B('emotion', 'settings.seed'), min: 0 }),
    F('emotion.settings.seed_mode', 'string', '种子模式，例如 fixed / random。', B('emotion', 'settings.seed_mode')),
    F('emotion.settings.turbo_enabled', 'boolean', '表情生成是否启用 Turbo LoRA。', B('emotion', 'settings.turbo_enabled')),
    F('emotion.settings.dmd_lora_name', 'string', 'Turbo LoRA 路径（相对 loras）。', B('emotion', 'settings.dmd_lora_name')),
    F('emotion.settings.diffusion_model_name', 'string', '表情生成使用的主模型文件。model_profile 会自动设置。', B('emotion', 'settings.diffusion_model_name')),
    F('emotion.settings.clip_name', 'string', '文本编码器文件名。model_profile 会自动设置。', B('emotion', 'settings.clip_name')),
    F('emotion.settings.vae_name', 'string', 'VAE 文件名。model_profile 会自动设置。', B('emotion', 'settings.vae_name')),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
    F('generator.nsfw_enabled', 'boolean', '表情精灵是否允许无衣/NSFW 服装。', B('generator', 'nsfw_enabled')),
    F('generator.emotion_generation.face_denoise', 'number', '面部重绘幅度（Illustrious/Anima 主要使用；越高表情越强越不像）。', { ...B('generator', 'emotion_generation.face_denoise'), min: 0, max: 1 }),
    F('generator.emotion_generation.target_size', 'integer', '表情脸部处理的目标分辨率。', { ...B('generator', 'emotion_generation.target_size'), min: 256 }),
    F('generator.emotion_generation.use_sam', 'boolean', '是否使用 SAM 辅助面部区域。', B('generator', 'emotion_generation.use_sam')),
    F('generator.emotion_generation.inherit_pipe_sampler', 'boolean', '是否继承模型管道的采样参数。', B('generator', 'emotion_generation.inherit_pipe_sampler')),
    F('generator.emotion_generation.sampler_name', 'string', '非 QI2 表情精修采样器。', B('generator', 'emotion_generation.sampler_name')),
    F('generator.emotion_generation.scheduler', 'string', '非 QI2 表情精修调度器。', B('generator', 'emotion_generation.scheduler')),
    F('generator.emotion_generation.qi2_prompt_template', 'string', 'QI2 表情提示模板，可用 {emotion} 占位。', B('generator', 'emotion_generation.qi2_prompt_template')),
    F('generator.upscaler.mode', 'string', '表情精灵放大模式（seedvr 或关闭）。', B('generator', 'upscaler.mode')),
    F('generator.upscaler.model', 'string', 'SeedVR2 模型文件名。', B('generator', 'upscaler.model')),
  ],
  additional_poses: [
    F('additional.character', 'string', '已存在的角色名。', { ...B('additional', 'character'), specialCheck: 'existingCharacter' }),
    F('additional.costume', 'string', '已有服装名（如 Naked / Original 或自定义服装）。', B('additional', 'costume')),
    F('additional.emotion', 'string', '已有表情名（如 Neutral）。', B('additional', 'emotion')),
    F('additional.sprite', 'string', '作为参考的已有精灵文件名，例如 sprite_pose_0013.png。', B('additional', 'sprite')),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
    ...poseGenFields,
    ...poseFields,
    ...controlFields,
  ],
  background_creator: [
    F('background.name', 'string', '背景名称，例如 rainy_books', { ...B('background', 'background_name'), specialCheck: 'backgroundName' }),
    F('background.editor.scene_description', 'string', '场景整体描述（人物不在场的环境）。', B('background', 'editor.scene_description')),
    F('background.editor.front', 'string', '画面前景描述。', B('background', 'editor.front')),
    F('background.editor.back', 'string', '画面远景描述。', B('background', 'editor.back')),
    F('background.editor.left', 'string', '画面左侧描述。', B('background', 'editor.left')),
    F('background.editor.right', 'string', '画面右侧描述。', B('background', 'editor.right')),
    F('background.editor.attributes.scene_type', 'string', 'Interior（室内）或 Exterior（室外）。', B('background', 'editor.attributes.scene_type')),
    F('background.editor.attributes.time', 'string', '基础时段，例如 Day / Morning / Evening / Night。', B('background', 'editor.attributes.time')),
    F('background.editor.style', 'string', '画风描述，例如 anime background / watercolor。', B('background', 'editor.style')),
    F('background.editor.custom_style', 'string', '自定义风格。', B('background', 'editor.custom_style')),
    F('background.editor.aesthetics', 'string', '画质/审美提示词。', B('background', 'editor.aesthetics')),
    F('background.editor.negative', 'string', '负面提示词。', B('background', 'editor.negative')),
    F('background.editor.prompt', 'string', '额外正向提示词。', B('background', 'editor.prompt')),
    F('background.editor.aspect', 'string', '画幅比例，例如 16:9 / 9:16 / 1:1。', B('background', 'editor.aspect')),
    F('background.editor.variants', 'array', '背景变体数组 [{id,name,time,weather,additional_details}]；会缺省补全 id/name。', { special: 'background.variants' }),
    F('background.editor.generation.model_type', 'string', '基础背景使用的模型类型：qi2 或 moss。', B('background', 'editor.generation.model_type')),
    F('background.editor.generation.steps', 'integer', '基础背景生成步数。', { ...B('background', 'editor.generation.steps'), min: 1 }),
    F('background.editor.generation.cfg', 'number', '基础背景生成 CFG。', { ...B('background', 'editor.generation.cfg'), min: 0 }),
    F('background.editor.generation.seed', 'integer', '基础背景生成种子。', { ...B('background', 'editor.generation.seed'), min: 0 }),
    F('background.editor.generation.resolution_mp', 'number', '基础背景分辨率（百万像素）。', { ...B('background', 'editor.generation.resolution_mp'), min: 0.1 }),
    F('background.editor.generation.prompt_enhance', 'boolean', '是否让模型增强提示词。', B('background', 'editor.generation.prompt_enhance')),
    F('background.seed', 'integer', 'BackgroundCreator 节点外层的 seed。', { special: 'background.seed', min: 0 }),
    F('generator.upscaler.mode', 'string', '背景生成/变体的放大模式（off 可跳过最终放大）。', B('generator', 'upscaler.mode')),
    F('generator.upscaler.resolution', 'integer', '放大目标分辨率。', { ...B('generator', 'upscaler.resolution'), min: 256 }),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
  ],
  cg_creator: [
    F('cg.background_id', 'string', '已有背景（Background Creator 保存的 background_id）。', B('cg', 'background_id')),
    F('cg.selected_image_id', 'string', '选用的背景变体图片 ID。', B('cg', 'selected_image_id')),
    F('cg.selected_cg_id', 'string', '已有 CG 结果 ID（可选）。', B('cg', 'selected_cg_id')),
    F('cg.selected_variant.name', 'string', '当前选中的变体名，例如 Morning。', B('cg', 'selected_variant.name')),
    F('cg.settings.prompt', 'string', 'CG 取景/画面指令，例如“改为从窗边看向角色的低机位”。', B('cg', 'settings.prompt')),
    F('cg.settings.aspect', 'string', 'CG 画幅比例，例如 16:9。', B('cg', 'settings.aspect')),
    F('cg.settings.resolution_mp', 'number', 'CG 分辨率（百万像素）。', { ...B('cg', 'settings.resolution_mp'), min: 0.1 }),
    F('cg.settings.generation.steps', 'integer', 'CG 精修步数。', { ...B('cg', 'settings.generation.steps'), min: 1 }),
    F('cg.settings.generation.cfg', 'number', 'CG 精修 CFG。', { ...B('cg', 'settings.generation.cfg'), min: 0 }),
    F('cg.settings.generation.seed', 'integer', 'CG 精修种子。', { ...B('cg', 'settings.generation.seed'), min: 0 }),
    F('cg.settings.generation.prompt_enhance', 'boolean', '是否增强 CG 提示词。', B('cg', 'settings.generation.prompt_enhance')),
    F('cg.settings.generation.diffusion_model_name', 'string', 'CG 精修主模型文件名。', B('cg', 'settings.generation.diffusion_model_name')),
    F('cg.model_settings.steps', 'integer', '3D 场景重建步数。', { ...B('cg', 'model_settings.steps'), min: 1 }),
    F('cg.model_settings.guidance_scale', 'number', '3D 重建引导强度。', { ...B('cg', 'model_settings.guidance_scale'), min: 0 }),
    F('cg.model_settings.seed', 'integer', '3D 重建种子（-1 表示随机）。', B('cg', 'model_settings.seed')),
    F('cg.model_settings.provider', 'string', '场景构建器，例如 triposplat。', B('cg', 'model_settings.provider')),
    F('model_profile', 'string', '模型权重预设：qwen_turbo / qwen_base。', { special: 'model_profile', enum: ['qwen_turbo', 'qwen_base'] }),
  ],
}

export const NODE_ROLES = {
  character_creator: ['character', 'generator', 'control', 'poses'],
  character_cloner: ['cloner', 'generator', 'control', 'poses'],
  character_clothes: ['designer', 'generator', 'control', 'poses'],
  character_emotions: ['emotion', 'generator'],
  additional_poses: ['additional', 'generator', 'control', 'poses'],
  background_creator: ['background', 'generator', 'control'],
  cg_creator: ['cg'],
}

// The Additional Poses template ships exactly one mannequin pose; unlike the
// Creator templates there are no other stored poses to slice. Replace (do not
// mutate) the shared field object so the other workflows keep their max 12.
FIELDS.additional_poses = FIELDS.additional_poses.map((f) => f.key === 'poses.count'
  ? { ...f, max: 1, desc: '追加姿势模板只自带 1 个姿势，因此当前只能为 1（新增任意姿势需要改骨架数据，不在 v0.1 范围）。' }
  : f)

export const ALL_VNCCS_NODE_TYPES = [
  'CharacterCreatorV2', 'CharacterCloner', 'ClothesDesigner', 'EmotionGeneratorV2',
  'VNCCS_CharacterGenerator', 'VNCCS_CharacterCloneGenerator', 'VNCCS_ClothesGenerator',
  'VNCCS_EmotionsGenerator', 'VNCCS_AdditionalPosesGenerator', 'VNCCS_BackgroundGenerator',
  'VNCCS_ControlCenter', 'VNCCS_BackgroundCreator', 'VNCCS_CGCreator', 'VNCCS_AdditionalPoses',
  'VNCCS_PoseManager', 'VNCCS_3DFactory', 'VNCCS_PoseStudio', 'VNCCS_UniCanvas',
  'VNCCS_BBox_Extractor', 'VNCCS_PositionControl', 'VNCCS_VisualPositionControl',
]
