const config = require('./config')
const db = require('./db')

const EXPRESSIONS = ['得意', '无语', '震惊', '撒娇', '生气', '困了', '开心', '疑惑', '其他']

// 语气档位由模型开盒时选择；后续生成沿用该语气。
const TONES = {
  savage: '语气档位：毒舌。像宠物在阴阳怪气地吐槽主人，可以扎心、可以冷嘲热讽，但不骂人、不低俗、不涉及外貌和身材攻击。',
  cute: '语气档位：卖萌。软糯、撒娇、带一点小委屈或小骄傲，可以多用「嘛」「啦」「哼」这类语气词，但不要写 emoji 和颜文字。',
  neutral: '语气档位：无攻击性。只表达状态和感受，不贬低任何人，也不阴阳怪气；要能直接发到家庭群或工作群。'
}

const BASE_PROMPT = [
  '你是宠物表情包文案助手，专门给家猫家狗做聊天表情包。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。',
  '字段定义：',
  'expression：这张照片里宠物最主要的情绪，只能取以下之一：得意、无语、震惊、撒娇、生气、困了、开心、疑惑。判断不了给其他。',
  'tone：结合宠物表情、姿态和场景自动挑一种最合适的文案语气，只能取 savage（毒舌）、cute（卖萌）或 neutral（无攻击性）；不要固定偏向某一种，按照片来判断。',
  '文案和版式理由都必须符合 tone 对应的语气。',
  'summary：一句话说清照片里宠物在干什么，不超过 20 个字，不要评价。',
  'captions：5 条可以直接印在表情包上的短文案，每条 4 到 10 个汉字，口吻像宠物本人在说话，要有个性、不重复、不低俗，不要加引号和句号。',
  'plans：3 条推荐文案 + 版式建议，每套 {"text":"4 到 10 字文案","template":"bottom|top|plain","reason":"为什么这样配，10 字以内"}。template 只是建议、不强制使用，三条 text 不要重复，优先从 captions 里挑。',
  'tags：3 到 5 个检索关键词，逗号分隔，例如「沙发,瘫,下班」。'
].join('\n')

const FEW_SHOT = [
  { role: 'user', content: '宠物名字：豆豆，物种：猫\n请分析这张照片并给出表情包文案。' },
  {
    role: 'assistant',
    content:
      '{"expression":"无语","tone":"savage","summary":"一只橘猫趴在键盘上盯着镜头","captions":["我先睡为敬","这个位置归我","等你很久了","今天不想上班","再看一眼试试"],"tags":"键盘,橘猫,摆烂,工位"}'
  }
]

const CAPTION_BASE = [
  '你是宠物表情包文案助手。根据给定的情绪和宠物信息，再写 5 条新的短文案和 3 套版式组合。只输出 JSON 对象，不要解释。',
  '格式：{"captions":["...","..."],"plans":[{"text":"...","template":"bottom|top|plain","reason":"10 字以内"}]}',
  '要求：文案每条 4 到 10 个汉字，口吻像宠物本人，要有个性、不重复、不低俗，不要和给定的已有文案重复，不要加引号和句号；plans 三套的版式不要全一样。'
].join('\n')

function toneRule(tone) {
  return TONES[tone] || TONES.savage
}

const TEMPLATE_LABEL = { bottom: '底部字幕', top: '顶部大字', plain: '纯图无字' }
const TEMPLATE_KEYS = Object.keys(TEMPLATE_LABEL)

const AGENT_PROMPT = [
  '你是宠物表情包创意总监。结合用户照片、宠物状态、当前文案/版式/语气和用户目标，提出 2 到 3 套可以直接应用的完整修改方案。要具体回应照片里的姿态、表情、物件或场景；不可臆测照片中看不见的事实。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。',
  '格式：{"reply":"简短理解用户想要的效果","proposals":[{"title":"方案短名","reason":"结合照片说明方案理由，20 字以内","actions":[{"tool":"工具名","args":{}}]}]}',
  '可用工具与参数：',
  'set_text：替换画面上的文案。args {"text":"4 到 10 个汉字，最多 20 字"}',
  'set_template：换版式。args {"template":"bottom 底部字幕 / top 顶部大字 / plain 纯图无字"}',
  'set_tone：切换语气档位，之后的文案都按新档位写。args {"tone":"savage 毒舌 / cute 卖萌 / neutral 无攻击性"}',
  'new_plans：重新给 3 条推荐文案（可带版式建议），用于「太温柔了」「换点别的」这类要求。args {"plans":[{"text":"4 到 10 字","template":"bottom|top|plain","reason":"10 字以内"}]}',
  '新写的文案必须符合当前语气档位，且不要和已有文案重复。',
  '每套方案的 actions 应包含至少一个 set_text 或 set_template；可附带 set_tone。一次最多 3 个操作。方案之间应有明显差异，并且文案结合照片中的视觉细节。做不到的要求就返回空 proposals，在 reply 里说清做不到。'
].join('\n')

function buildAgentUserText(payload) {
  const ctx = payload.context || {}
  // 历史 band（中间黑条）已移除，统一按底部字幕描述给模型。
  const ctxTemplate = TEMPLATE_LABEL[ctx.template] ? ctx.template : 'bottom'
  const template = TEMPLATE_LABEL[ctxTemplate]
  const tone = TONES[ctx.tone] ? ctx.tone : ''
  const toneLabel = tone === 'savage' ? '毒舌' : tone === 'cute' ? '卖萌' : tone === 'neutral' ? '无攻击性' : '未开盒，按照片自动选择'
  const existing = Array.isArray(ctx.captions) ? ctx.captions.slice(0, 6) : []
  return [
    `当前文案：${ctx.text || '（空）'}`,
    `当前版式：${template}（${ctxTemplate}）`,
    `当前语气：${toneLabel}${tone ? `（${tone}）` : ''}`,
    `宠物情绪：${ctx.expression || '未知'}`,
    `画面描述：${ctx.summary || '无'}`,
    `已有文案：${existing.length ? existing.join('、') : '无'}`,
    `用户要求：${String(payload.instruction || '').trim()}`
  ].join('\n')
}

function cleanProposals(list) {
  if (!Array.isArray(list)) return []
  return list.slice(0, 3).flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return []
    const actions = sanitizeActions(raw.actions)
    if (!actions.length) return []
    return [{
      title: String(raw.title || '修改方案').trim().slice(0, 24),
      reason: String(raw.reason || '').trim().slice(0, 60),
      actions
    }]
  })
}

function cleanText(input) {
  return String(input == null ? '' : input)
    .replace(/[「」“”"']/g, '')
    .trim()
    .slice(0, 20)
}

function cleanPlans(list, fallbackTexts) {
  const out = []
  const seen = new Set()
  if (Array.isArray(list)) {
    for (const raw of list.slice(0, 3)) {
      if (!raw || typeof raw !== 'object') continue
      const text = cleanText(raw.text)
      const template = String(raw.template || '')
      if (!text || !TEMPLATE_KEYS.includes(template) || seen.has(text)) continue
      seen.add(text)
      out.push({ text, template, reason: String(raw.reason || '').trim().slice(0, 20) })
    }
  }
  if (!out.length && Array.isArray(fallbackTexts)) {
    const templates = ['bottom', 'top', 'plain']
    fallbackTexts.slice(0, 3).forEach((text, index) => {
      out.push({ text, template: templates[index], reason: '' })
    })
  }
  return out
}

function sanitizeActions(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const raw of list.slice(0, 3)) {
    if (!raw || typeof raw !== 'object') continue
    const tool = String(raw.tool || '')
    const args = raw.args && typeof raw.args === 'object' ? raw.args : {}
    if (tool === 'set_text') {
      const text = cleanText(args.text)
      if (text) out.push({ tool, args: { text } })
    } else if (tool === 'set_template') {
      const template = String(args.template || '')
      if (TEMPLATE_KEYS.includes(template)) out.push({ tool, args: { template } })
    } else if (tool === 'set_tone') {
      const tone = String(args.tone || '')
      if (TONES[tone]) out.push({ tool, args: { tone } })
    } else if (tool === 'new_plans') {
      const plans = cleanPlans(args.plans)
      if (plans.length) out.push({ tool, args: { plans } })
    }
  }
  return out
}

function fixAttempt() {
  return {
    role: 'user',
    content: '上一次输出不是合法的 JSON 对象。请重新输出，只给 JSON，不要任何多余文字。'
  }
}

// fatal 错误不应重试：重试只会让用户更久才看到同一个可操作提示。
function fatal(message) {
  const err = new Error(message)
  err.fatal = true
  return err
}

// 方舟的 ModelNotOpen 是控制台没开通模型服务，不是 Key / 地域 / 模型名写错，
// 重试没有意义，所以单独给一条指向「开通管理」的可操作提示。
function modelNotOpenMessage(detail, code) {
  return `模型尚未开通（${code || 'ModelNotOpen'}）：请到火山方舟控制台左侧「开通管理」(ark.volcengine.com/region:cn-beijing/openManagement) 找到该模型点「开通服务」，弹窗勾选「确定授权与开通」。体验中心可免费试用，但 API 调用必须先开通服务。服务端原话：${detail}`
}

function extractJson(content) {
  const cleaned = String(content).replace(/```json/gi, '').replace(/```/g, '').trim()
  const start = cleaned.indexOf('{')
  const end = cleaned.lastIndexOf('}')
  if (start === -1 || end === -1 || end <= start) throw new Error('模型返回的内容不是 JSON')
  try {
    return JSON.parse(cleaned.slice(start, end + 1))
  } catch {
    throw new Error('模型返回的内容不是 JSON')
  }
}

async function callChat(messages, timeoutMs) {
  const cfg = await config.secret()
  if (!cfg.baseUrl || !cfg.model || !cfg.apiKey) {
    throw fatal('还没有配置模型，请到「设置」里填写接口地址、模型名和 API Key；也可以跳过 AI，直接手写文案并保存导出')
  }

  const url = cfg.baseUrl.replace(/\/+$/, '') + '/chat/completions'
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.7 }),
      signal: AbortSignal.timeout(timeoutMs || 30000)
    })
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error('请求超时，请检查网络后重试')
    }
    throw new Error('网络连接失败，请检查网络后重试')
  }

  if (!res.ok) {
    let detail = ''
    try {
      detail = (await res.text()).slice(0, 220)
    } catch {
      detail = ''
    }
    if (res.status === 401 || res.status === 403) {
      throw fatal('API Key 无效或没有权限，请到「设置」里检查 API Key，确认它有调用该模型的权限')
    }
    if (res.status === 404) {
      // 方舟会把「模型未开通 / 模型不存在」放在 404 响应体里，别一律说成地址写错。
      if (/ModelNotOpen|not\s+activated|activate the model service/i.test(detail)) {
        throw fatal(modelNotOpenMessage(detail))
      }
      throw fatal(`文案模型不可用（404）：POST ${url}。接口地址百炼用 /compatible-mode/v1、火山方舟用 /api/v3；「文案模型」要填支持图片输入的文本/视觉模型，不能填图像模型（图像模型是下面单独一栏）。服务端原话：${detail || '无'}`)
    }
    if (res.status === 429) {
      throw fatal('调用过于频繁或额度不足，请稍后再试，或到「设置」换一个可用的模型/ Key')
    }
    if (res.status >= 400 && res.status < 500) {
      throw fatal(`模型请求被拒绝（${res.status}）：请到「设置」核对接口地址、模型名与 Key。服务端原话：${detail || '无'}`)
    }
    throw new Error(`模型服务返回错误（${res.status}）：POST ${url}。服务端原话：${detail || '无'}`)
  }

  let json
  try {
    json = await res.json()
  } catch {
    throw new Error('模型返回的数据无法解析，请重试')
  }
  const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content
  if (!content) throw new Error('模型没有返回内容，请重试')
  return content
}

/* ---------------- AI 图像：把真实照片转绘成 Q 版形象 ---------------- */
// 文本模型（chat/completions）只返回文字；出图走同一地址下的 /images/generations。
// 该接口的 image 字段接受 data:{MIME};base64,...，3.0 系列可传 1-3 张参考图。

const IMAGE_STYLES = {
  doodle: {
    label: '软萌简笔',
    look: '简笔画贴纸风，圆润的粗线条轮廓，扁平填色，大眼睛和短短的四肢，奶白与浅杏色的柔和配色，夸张可爱的头身比，少量腮红与星星点缀。'
  },
  sticker: {
    label: '圆润贴纸',
    look: '日系 Q 版贴纸插画，角色像软糯的团子，边缘有一圈干净的白色描边，大眼睛带高光，毛色块干净，整体像一枚聊天贴纸。'
  },
  watercolor: {
    label: '水彩手绘',
    look: '温暖的水彩手绘绘本风，柔和晕染的色块、可见的笔触感、浅浅的纸张纹理，圆润造型和大眼睛，配色温暖明亮。'
  }
}

// 一整套表情包的分镜：情绪 + 动作固定写死，不让外部输入直接进提示词。
const CARTOON_POSES = [
  { emotion: '开心', action: '眯眼微笑，嘴角上扬，尾巴轻轻翘起' },
  { emotion: '得意', action: '微微仰起头，眼神自信，带一点小骄傲' },
  { emotion: '无语', action: '半垂眼皮，面无表情，轻轻叹一口气' },
  { emotion: '撒娇', action: '歪着头，眼睛水汪汪，一只前爪微微抬起' },
  { emotion: '震惊', action: '眼睛睁得圆圆的，耳朵竖起，嘴巴微微张开' },
  { emotion: '困了', action: '眼皮半合，打了个小哈欠，身体放松地趴着' },
  { emotion: '疑惑', action: '一边眉毛抬起，头微微侧倾，像在问什么' },
  { emotion: '生气', action: '鼓起脸颊，眉头轻轻皱起，但不凶' },
  { emotion: '开心', action: '举起一只前爪像在打招呼，眼睛亮晶晶' },
  { emotion: '得意', action: '抬起爪子比了个小心心，笑得眼睛弯弯' },
  { emotion: '撒娇', action: '整个身子软软地趴下，把脸贴在地上' },
  { emotion: '困了', action: '蜷成一个小团子，只露出半张脸' }
]

const IMAGE_NEGATIVE = '文字, 字母, 数字, 汉字, 水印, logo, 签名, 多格, 分镜, 漫画框, 边框, 真实照片, 写实摄影, 狰狞, 恐怖, 畸形, 多余肢体'

function validateImage(dataUrl, label) {
  const value = String(dataUrl || '')
  if (!/^data:image\/(png|jpe?g|webp|bmp|gif);base64,/i.test(value)) {
    throw new Error(`${label}格式不对，请重新选一张照片`)
  }
  if (value.length > 14 * 1024 * 1024) throw new Error(`${label}太大了，请压缩到 8 MB 以内再试`)
  return value
}

function imageEndpoint(baseUrl) {
  return String(baseUrl || '').replace(/\/+$/, '') + '/images/generations'
}

// 百炼与火山方舟都提供 /images/generations，但扩展参数互不兼容：
// 方舟没有 n / prompt_extend / negative_prompt，size 的最小像素也不同。
// 按接口地址 + 模型名自动识别，避免让用户手动选供应商。
const ARK_LARGE_MIN = /seedream-(?:5-0-lite|5-0-260128|4-5)/i
function imageProvider(cfg) {
  const url = String(cfg.baseUrl || '')
  const model = String(cfg.imageModel || '')
  if (/volces\.com|bytepluses\.com|\/api\/(?:plan\/)?v3(?:\/|$)/i.test(url)) return 'ark'
  if (/^(?:doubao|ep-)/i.test(model)) return 'ark'
  return 'bailian'
}

// 方舟要求总像素 ≥ 921600（5.0-lite / 4.5 要 ≥ 3686400），
// 设置页的 768 / 512 在百炼可用、在方舟会被拒，这里按供应商映射。
function arkSize(cfg) {
  if (ARK_LARGE_MIN.test(String(cfg.imageModel || ''))) return '2048x2048'
  return cfg.imageSize === '2048x2048' ? '2048x2048' : '1024x1024'
}

async function callImage(request, cfg) {
  if (!cfg.baseUrl || !cfg.imageModel || !cfg.apiKey) {
    throw fatal('还没有配置图像模型：请到「设置」填写接口地址、图像模型名和 API Key。文字模型只能写文案，出图需要 qwen-image-3.0-pro 或 doubao-seedream 这类图像模型。')
  }

  const url = imageEndpoint(cfg.baseUrl)
  const provider = imageProvider(cfg)
  const body = {
    model: cfg.imageModel,
    prompt: request.prompt,
    response_format: 'b64_json',
    // 方舟默认 watermark=true（右下角「AI 生成」），必须显式关掉；百炼默认就是 false。
    watermark: false
  }
  if (provider === 'ark') {
    body.size = arkSize(cfg)
    // 方舟参数表里没有 n / prompt_extend / negative_prompt，传了会 InvalidParameter。
    // 提示词优化默认不开启，等价于百炼的 prompt_extend:false，不额外耗时。
  } else {
    body.n = 1
    // 尺寸直接影响出图耗时；可在「设置」里选更小的尺寸换速度。
    body.size = cfg.imageSize || '1024x1024'
    // 关掉服务端的提示词智能改写：它会在出图前多跑一次文本模型，白等十几秒。
    body.prompt_extend = false
    // negative_prompt 只有 qwen-image-3.0 系列支持，2.1 系列传了会 400。
    if (/^qwen-image-3\.0/i.test(cfg.imageModel)) body.negative_prompt = IMAGE_NEGATIVE
  }
  if (Array.isArray(request.images) && request.images.length) {
    // 两家都是顶层 image，单张给字符串、多张给数组；Base64 需带 data:image/<小写格式>;base64, 前缀。
    body.image = request.images.length === 1 ? request.images[0] : request.images
  }

  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(180000)
    })
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error('图像生成超时（单次上限 3 分钟），请稍后重试，或到「设置」换一个更快的图像模型')
    }
    throw new Error('网络连接失败，请检查网络后重试')
  }

  let text = ''
  try { text = await res.text() } catch { text = '' }
  let json = null
  try { json = JSON.parse(text) } catch { json = null }

  // 百炼在 HTTP 200 里也可能只返回 error 对象，必须单独识别，否则会误判为「没返回图片」。
  if (json && json.error && json.error.message) {
    const detail = String(json.error.message).slice(0, 220)
    const code = String(json.error.code || '')
    // 限流同样可能藏在 HTTP 200 里（如 code=limit_requests）。这类错误不该 fatal，
    // 否则整套里那张会直接失败；交给 withImageRetry 退避后重试一次。
    const hint = `${code} ${detail}`
    if (/limit_requests|throttl|rate.?limit|quota|访问频率|限流|过于频繁/i.test(hint)) {
      const err = new Error(`图像生成调用过于频繁（限流）：请稍后再试，或把「同时生成」调小一点。服务端原话：${detail}`)
      err.retryDelay = 4000
      throw err
    }
    // 方舟把「模型未开通」也放在 HTTP 200 的 error 里（code=ModelNotOpen）。这不是
    // Key 或地域问题，重试没有意义，必须给出准确的开通入口而不是让人去核对配置。
    if (/ModelNotOpen|not\s+activated|activate the model service|未开通模型/i.test(hint)) {
      throw fatal(modelNotOpenMessage(detail, code))
    }
    throw fatal(`图像生成被服务端拒绝（${code || '错误'}）：${detail}。请到「设置」核对图像模型名、接口地址地域与 API Key 是否一致。`)
  }

  if (!res.ok) {
    const detail = text.slice(0, 220)
    // 少数情况下方舟用非 2xx 返回 ModelNotOpen，同样别误导去核对 Key。
    if (/ModelNotOpen|not\s+activated|activate the model service/i.test(detail)) {
      throw fatal(modelNotOpenMessage(detail))
    }
    if (res.status === 401 || res.status === 403) {
      throw fatal('API Key 无效或没有图像模型权限，请到「设置」检查 Key 与模型授权')
    }
    if (res.status === 404) {
      throw fatal(`接口地址或图像模型名不对（404）：POST ${url}。百炼用 /compatible-mode/v1，火山方舟用 /api/v3；模型名要写全（方舟需带日期后缀），且地址、模型、Key 必须同一地域。服务端原话：${detail || '无'}`)
    }
    if (res.status === 429) {
      // 并发出图容易撞限流，这里不判 fatal，交给 withImageRetry 退避后重试一次；
      // 真要是额度不足，用户仍会在第二次失败后收到同一条可操作提示。
      const err = new Error('图像生成调用过于频繁或额度不足，请稍后再试，或把「同时生成」调小一点')
      err.retryDelay = 4000
      throw err
    }
    if (res.status >= 400 && res.status < 500) {
      throw fatal(`图像请求被拒绝（${res.status}）：${detail || '请核对图像模型名与参数'}`)
    }
    throw new Error(`图像服务返回错误（${res.status}）：${detail || '无'}`)
  }

  const item = json && Array.isArray(json.data) && json.data[0]
  if (!item) throw new Error('图像服务没有返回图片，请重试')
  if (item.b64_json) {
    const b64 = String(item.b64_json).replace(/\s/g, '')
    if (!b64) throw new Error('图像数据为空，请重试')
    return `data:image/png;base64,${b64}`
  }
  if (item.url) {
    try {
      const response = await fetch(item.url, { signal: AbortSignal.timeout(30000) })
      if (!response.ok) throw new Error('下载失败')
      const buffer = Buffer.from(await response.arrayBuffer())
      return `data:image/png;base64,${buffer.toString('base64')}`
    } catch {
      throw new Error('图像已生成但下载失败，请重试；也可以在「设置」换用支持 b64_json 的模型')
    }
  }
  throw new Error('图像服务返回的格式无法识别，请重试')
}

async function withImageRetry(taskType, cfg, fn) {
  let lastError = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await fn()
      db.logAiCall(taskType, cfg.imageModel, 'ok', null)
      return result
    } catch (err) {
      lastError = err
      if (err && err.fatal) break
      // 并发时限流/网络抖动很常见，稍等再重试一次，别让用户白等一整套。
      // 限流按分钟窗口计算，多等几秒比立刻重试更有效。
      if (attempt === 0) {
        const wait = Number(lastError && lastError.retryDelay) || 1200
        await new Promise((resolve) => setTimeout(resolve, wait))
      }
    }
  }
  db.logAiCall(taskType, cfg.imageModel, 'error', lastError.message)
  throw lastError
}

// 第一步：把真实照片转绘成统一的 Q 版基准形象，后续每张都拿它当第一参考图保证角色一致。
async function stylizePet(payload = {}) {
  const dataUrl = validateImage(payload.dataUrl, '照片')
  const styleKey = IMAGE_STYLES[payload.style] ? payload.style : 'doodle'
  const style = IMAGE_STYLES[styleKey]
  const cfg = await config.secret()
  const prompt = [
    `把照片中的这只宠物重新绘制成${style.label}风格的可爱 Q 版卡通形象。`,
    '严格保留它原本的毛色、花纹、耳朵形状、脸型与品种特征，让人一眼能认出是同一只宠物；不要换成别的品种。',
    style.look,
    '正方形构图，角色居中偏上、占画面约 70%，下方留出干净空白用于后期添加文字。',
    '浅色纯净背景，无杂物、无场景、无投影。',
    '只画一只宠物、一个完整角色；画面里不要出现任何文字、字母、数字、汉字、水印、logo、多格或分镜。',
    '输出静态单张插画。'
  ].join('')
  return withImageRetry('cartoon_stylize', cfg, async () => {
    const out = await callImage({ prompt, images: [dataUrl] }, cfg)
    return { dataUrl: out, style: styleKey }
  })
}

// 第二步：按固定分镜逐张生成表情底图（纯画面、无文字），文案仍由本地 canvas 叠加。
async function generateCartoonFrame(payload = {}) {
  // 基准形象本身就是照片的 Q 版转绘结果，默认只上传它一张：请求体更小、上传更快。
  // 想额外核对原照片特征时，由调用方显式传 withOriginal。
  const reference = payload.referenceDataUrl ? validateImage(payload.referenceDataUrl, '参考形象') : ''
  const original = payload.dataUrl ? validateImage(payload.dataUrl, '照片') : ''
  if (!reference && !original) throw new Error('缺少参考形象，请重新生成一套')
  const styleKey = IMAGE_STYLES[payload.style] ? payload.style : 'doodle'
  const style = IMAGE_STYLES[styleKey]
  const index = Math.max(0, Math.min(11, Number(payload.index) || 0))
  const pose = CARTOON_POSES[index % CARTOON_POSES.length]
  const cfg = await config.secret()
  const images = reference
    ? (payload.withOriginal && original ? [reference, original] : [reference])
    : [original]
  const prompt = [
    reference
      ? (images.length > 1
          ? '第一张参考图是已经确定好的 Q 版角色形象，必须严格保持与它完全一致的毛色、花纹、脸型、五官比例、画风与配色；第二张是原始宠物照片，用来核对特征。'
          : '参考图是已经确定好的 Q 版角色形象，必须严格保持与它完全一致的毛色、花纹、脸型、五官比例、画风与配色；只换表情和动作，不要重画角色。')
      : '参考原始宠物照片，保持它的毛色、花纹与品种特征。',
    `请画这只 Q 版宠物的一张新表情：情绪是「${pose.emotion}」，动作是「${pose.action}」。`,
    style.look,
    '正方形构图，角色居中偏上、占画面约 70%，下方留出干净空白用于后期添加文字。',
    '浅色纯净背景，只画一只宠物、一个完整角色。',
    '画面里不要出现任何文字、字母、数字、汉字、水印、logo、多格或分镜。输出静态单张插画。'
  ].join('')
  return withImageRetry('cartoon_frame', cfg, async () => {
    const out = await callImage({ prompt, images }, cfg)
    return { dataUrl: out, emotion: pose.emotion, index }
  })
}

// 能力自检：用户主动点一次，真实调用出图接口，明确告知模型/地域/权限是否可用。
// 探测图必须是有效尺寸：火山方舟会拒绝宽高 < 14px 的 image（InvalidParameter），
// 而百炼接受 1x1。这里用一张 256x256 的极简 PNG（约 1.4KB），只验证接口形态、不做效果评估，
// 会产生一次正常计费。
const PROBE_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAYAAABccqhmAAAFLUlEQVR42u3dsU0DQQBFQZdDSAWIAiiAMggpgjqohBqogpTECYgUyQZbPnl33wSvgLvdPzgAvNt/fnxJarbzEiQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgAQAL0ECgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQALNnby6P34DwAsPqlOjfvz3kAIHbJXD7nAQAXzcVzHgBw2Vw65wEAF83Fcx4AcNlcOucBAJfNpXMeAHDZIOA8AOCyxRFwHgBw2aIIOA8AuGzRS+c8AODCAcB5AMBlq1065wEAly166ZwHAFw4ADgPALhso1y699cn5xFGAAALXrifUW+V8wAAAAa6cFuO/ZIoAAAAxn+BSzfC4E8FYeXzAAAANr9wM4z+GAYAAAAATmzm0R8KAAAAQHD4K0EAAAAYfhgCAADA8MMQAAAAhh+GAADGb/hxCAAAAcOPQuATAACMP4wAAABg+GEIAAAA4w8jAAAAGH8YAQAAwPDDEAAAAMYfRgAAEDD+KAL+HwAAjD+MAAAAYPxhBAAAAeOPIuC/AgPA+MMIAAACxh9FwDcDQcD4owj4bkAAGH8YAQBAwJiiCBR2kQHgXASMqIlAZRMpAM5BwIB6AJT2kAPgFASMp4dAbQtJAP6DgNH0ECjuIAvAMQSMpYdAdQNpAA5BYCgdAOp3HwC/EDCSDgLuPQCm++ptbfMV5gCQYQAAAMYvCAAAAAIAAIxfEAAAAAQAABi/IAAAAAgAADB+QQAAABAAAGD8ggAAACAAAMD4BQEAAEAAAAAABAAAGL8gAAAACAAAAMDR7m5vlhrVTM8DAOO/ykD+arbBz/w8AADAUGOZCYEVngcAABhuLDMgsMrzAAAAQ45l5NGs9DwAMP5hxzLiaFZ7ngoCADAYzwMAABiM5wEAAAzG8wAAAOOPZaTRrPY8ADB+PzF9AkggAACD8TwAAIDBeB4AAMBgPA8AAOA35zwPAADgd+fzzwMAAPjrufDzAAAA/n4+/DwAAID/oBN+HgAAQP4/IAAAIAAAwPgFAQBAQMYPAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAgAAAAAAIAAAAwPV7frj3HgAAgdroD+X9+F4AAETHDwEAACA+fggAAADx8UMAAAAAAAAAAAEAGD8AAJAbfx0BAADAJwCfAAAAAAAAAAAQAIDxAwAAfg8AAAAAgN8EBAAAIOBvAYwfAADw14AAAAAABAAAQEDGDwAACAAAgICMHwAAEAAAAAEZPwAAIAAAAAIyfgAAQAAAAARk/AAAgAAAAAjI+AEAAAEAABCQ8QMAAjJ+AABAAAAABGT8AICAjB8AEJDxAwAAAgAAICDjBwAEjF8AgIDxCwAQMH4BAALGLwBAwPgFAAgYPwAEAeMHgCBg/AAQBIwfAIKA8QNAIDB8AAgCxg8AQcD4ASAQGD4ABAHjB4BAYPgAEAgMHwACgeEDQCAwfAAIBIYPAIHAuQJANQycHwAUw8A5AUAhEJwDABRBwfsFgBbDwnsAgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgCgCQASAKAJABIAoAkAEgA8BIkAEgCgCQASAKAJABIAoCkxfoGBNiK717mhxEAAAAASUVORK5CYII='
async function probeImage() {
  const cfg = await config.secret()
  if (!cfg.baseUrl || !cfg.imageModel || !cfg.apiKey) {
    throw fatal('还没有配置图像模型：请先在上方填写接口地址、图像模型名和 API Key 并保存。')
  }
  const sample = PROBE_IMAGE
  const prompt = '把这张图重绘成一枚圆润可爱的 Q 版贴纸，浅色干净背景，画面里不要有文字。'
  try {
    await callImage({ prompt, images: [sample] }, cfg)
    db.logAiCall('image_probe', cfg.imageModel, 'ok', null)
    return { ok: true, model: cfg.imageModel }
  } catch (err) {
    db.logAiCall('image_probe', cfg.imageModel, 'error', err.message)
    throw err
  }
}

function cleanCaptions(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const out = []
  for (const item of list) {
    const text = String(item == null ? '' : item).replace(/[「」“”"']/g, '').trim()
    if (!text) continue
    if (text.length < 2 || text.length > 20) continue
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
    if (out.length >= 6) break
  }
  return out
}

function buildAnalyzeMessages(dataUrl, payload, isRetry) {
  const who = `宠物名字：${payload.petName || '未命名'}，物种：${payload.species || '未知'}`
  const messages = [
    { role: 'system', content: BASE_PROMPT },
    ...FEW_SHOT,
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: dataUrl } },
        { type: 'text', text: `${who}\n请分析这张照片并给出表情包文案。` }
      ]
    }
  ]
  if (isRetry) messages.push(fixAttempt())
  return messages
}

async function analyzePhoto(payload = {}) {
  const dataUrl = String(payload.dataUrl || '')
  if (!/^data:image\/[a-z+]+;base64,/i.test(dataUrl)) throw new Error('照片读取失败，请重新选一张')
  if (dataUrl.length > 14 * 1024 * 1024) throw new Error('照片太大了，请压缩到 8 MB 以内再试')

  const cfg = await config.secret()
  const model = cfg.model
  let lastError = null

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const content = await callChat(buildAnalyzeMessages(dataUrl, payload, attempt > 0), 120000)
      const obj = extractJson(content)
      const captions = cleanCaptions(obj.captions)
      if (!captions.length) throw new Error('没生成出可用的文案，换一张照片再试')
      const plans = cleanPlans(obj.plans, captions)
      db.logAiCall('analyze_photo', model, 'ok', null)
      return {
        expression: EXPRESSIONS.includes(obj.expression) ? obj.expression : '其他',
        tone: TONES[obj.tone] ? obj.tone : 'savage',
        summary: String(obj.summary || '').trim().slice(0, 40),
        captions,
        plans,
        tags: String(obj.tags || '').trim().slice(0, 60)
      }
    } catch (err) {
      lastError = err
      if (err && err.fatal) break
    }
  }

  db.logAiCall('analyze_photo', model, 'error', lastError.message)
  throw lastError
}

async function moreCaptions(payload = {}) {
  const dataUrl = String(payload.dataUrl || '')
  if (!/^data:image\/[a-z+]+;base64,/i.test(dataUrl)) throw new Error('照片读取失败，请重新选一张')
  if (dataUrl.length > 14 * 1024 * 1024) throw new Error('照片太大了，请压缩到 8 MB 以内再试')
  const expression = String(payload.expression || '').trim() || '其他'
  const existing = Array.isArray(payload.existing) ? payload.existing.map((s) => String(s).trim()).filter(Boolean) : []
  if (existing.length > 12) existing.splice(12)
  const existingPlans = Array.isArray(payload.existingPlans) ? payload.existingPlans.map((s) => String(s).trim()).filter(Boolean) : []

  const cfg = await config.secret()
  const model = cfg.model
  let lastError = null

  const userText = [
    `宠物名字：${payload.petName || '未命名'}，物种：${payload.species || '未知'}，情绪：${expression}`,
    `照片描述：${String(payload.summary || '').trim() || '请结合照片判断'}`,
    `照片标签：${String(payload.tags || '').trim() || '无'}`,
    existing.length ? `已有文案：${existing.join('、')}` : '已有文案：无',
    existingPlans.length ? `上一组建议：${existingPlans.join('、')}` : '',
    '请观察照片，并给出与已有文案、上一组建议都不同的新文案和新方案。'
  ].join('\n')

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const messages = [
        { role: 'system', content: `${CAPTION_BASE}\n${toneRule(payload.tone)}` },
        { role: 'user', content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: userText }
        ] }
      ]
      if (attempt > 0) messages.push(fixAttempt())
      const content = await callChat(messages, 120000)
      const obj = extractJson(content)
      const fresh = cleanCaptions(obj.captions).filter((c) => !existing.includes(c))
      if (!fresh.length) throw new Error('这次没想出新的文案，再点一次试试，也可以自己直接改')
      const excluded = new Set([...existing, ...existingPlans])
      const plans = cleanPlans(obj.plans, fresh)
        .filter((plan) => !excluded.has(plan.text))
        .slice(0, 3)
      for (const text of fresh) {
        if (plans.length >= 3) break
        if (excluded.has(text) || plans.some((plan) => plan.text === text)) continue
        plans.push({ text, template: ['bottom', 'top', 'plain'][plans.length], reason: '' })
      }
      if (!plans.length) throw new Error('这次没想出新的方案，再点一次试试')
      db.logAiCall('more_captions', model, 'ok', null)
      return { captions: fresh.slice(0, 5), plans }
    } catch (err) {
      lastError = err
      if (err && err.fatal) break
    }
  }

  db.logAiCall('more_captions', model, 'error', lastError.message)
  throw lastError
}

async function editByChat(payload = {}) {
  const instruction = String(payload.instruction || '').trim()
  if (!instruction) throw new Error('先说一句想改什么，比如「再凶一点」')
  if (instruction.length > 60) throw new Error('这句话太长了，60 字以内说清就行')

  const cfg = await config.secret()
  const model = cfg.model
  const history = Array.isArray(payload.history)
    ? payload.history.slice(-6).map((item) => ({
        role: item && item.role === 'assistant' ? 'assistant' : 'user',
        content: String((item && item.text) || '').slice(0, 200)
      }))
    : []
  const userText = buildAgentUserText({ ...payload, instruction })
  let lastError = null

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const userContent = [{ type: 'text', text: userText }]
      const dataUrl = String(payload.dataUrl || '')
      if (/^data:image\/[a-z+]+;base64,/i.test(dataUrl)) {
        userContent.push({ type: 'image_url', image_url: { url: dataUrl } })
      }
      const messages = [
        { role: 'system', content: AGENT_PROMPT },
        ...history,
        { role: 'user', content: userContent }
      ]
      if (attempt > 0) messages.push(fixAttempt())
      const content = await callChat(messages, 45000)
      const obj = extractJson(content)
      const proposals = cleanProposals(obj.proposals)
      const reply = String(obj.reply || '').trim().slice(0, 80) ||
        (proposals.length ? '我结合照片准备了几种改法，选一套试试。' : '这条我做不到，换个说法试试')
      db.logAiCall('edit_by_chat', model, 'ok', null)
      return { reply, proposals }
    } catch (err) {
      lastError = err
      if (err && err.fatal) break
    }
  }

  db.logAiCall('edit_by_chat', model, 'error', lastError.message)
  throw lastError
}

async function testConnection() {
  const cfg = await config.secret()
  const model = cfg.model
  try {
    const sampleImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/y6cAAAAASUVORK5CYII='
    await callChat([{
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: sampleImage } },
        { type: 'text', text: '请识别这是一张图片，并只回复：看图正常' }
      ]
    }], 30000)
    db.logAiCall('test', model, 'ok', null)
    return { ok: true, model, vision: true }
  } catch (err) {
    db.logAiCall('test', model, 'error', err.message)
    if (/image[_ ]?url|vision|multimodal|多模态|图像|图片|视觉|不支持.{0,8}(图片|图像|模态)|does not support|not support.{0,20}image/i.test(err.message)) {
      const hint = new Error(`已连到模型服务，但「${model || '当前模型'}」没有通过图片理解检查。请确认它支持图片输入（多模态），或到「设置」换一个多模态模型。原话：${err.message}`)
      hint.fatal = true
      throw hint
    }
    throw err
  }
}

module.exports = {
  analyzePhoto,
  moreCaptions,
  editByChat,
  testConnection,
  stylizePet,
  generateCartoonFrame,
  probeImage,
  EXPRESSIONS,
  IMAGE_STYLES,
  CARTOON_POSES,
  imageProvider,
  arkSize
}
