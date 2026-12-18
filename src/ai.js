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
  'plans：3 条推荐文案 + 版式建议，每套 {"text":"4 到 10 字文案","template":"bottom|top|band|plain","reason":"为什么这样配，10 字以内"}。template 只是建议、不强制使用，三条 text 不要重复，优先从 captions 里挑。',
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
  '格式：{"captions":["...","..."],"plans":[{"text":"...","template":"bottom|top|band|plain","reason":"10 字以内"}]}',
  '要求：文案每条 4 到 10 个汉字，口吻像宠物本人，要有个性、不重复、不低俗，不要和给定的已有文案重复，不要加引号和句号；plans 三套的版式不要全一样。'
].join('\n')

function toneRule(tone) {
  return TONES[tone] || TONES.savage
}

const TEMPLATE_LABEL = { bottom: '底部字幕', top: '顶部大字', band: '中间黑条', plain: '纯图无字' }
const TEMPLATE_KEYS = Object.keys(TEMPLATE_LABEL)

const AGENT_PROMPT = [
  '你是宠物表情包创意总监。结合用户照片、宠物状态、当前文案/版式/语气和用户目标，提出 2 到 3 套可以直接应用的完整修改方案。要具体回应照片里的姿态、表情、物件或场景；不可臆测照片中看不见的事实。只输出一个 JSON 对象，不要解释、不要 Markdown 代码块。',
  '格式：{"reply":"简短理解用户想要的效果","proposals":[{"title":"方案短名","reason":"结合照片说明方案理由，20 字以内","actions":[{"tool":"工具名","args":{}}]}]}',
  '可用工具与参数：',
  'set_text：替换画面上的文案。args {"text":"4 到 10 个汉字，最多 20 字"}',
  'set_template：换版式。args {"template":"bottom 底部字幕 / top 顶部大字 / band 中间黑条 / plain 纯图无字"}',
  'set_tone：切换语气档位，之后的文案都按新档位写。args {"tone":"savage 毒舌 / cute 卖萌 / neutral 无攻击性"}',
  'new_plans：重新给 3 条推荐文案（可带版式建议），用于「太温柔了」「换点别的」这类要求。args {"plans":[{"text":"4 到 10 字","template":"bottom|top|band|plain","reason":"10 字以内"}]}',
  '新写的文案必须符合当前语气档位，且不要和已有文案重复。',
  '每套方案的 actions 应包含至少一个 set_text 或 set_template；可附带 set_tone。一次最多 3 个操作。方案之间应有明显差异，并且文案结合照片中的视觉细节。做不到的要求就返回空 proposals，在 reply 里说清做不到。'
].join('\n')

function buildAgentUserText(payload) {
  const ctx = payload.context || {}
  const template = TEMPLATE_LABEL[ctx.template] || TEMPLATE_LABEL.bottom
  const tone = TONES[ctx.tone] ? ctx.tone : ''
  const toneLabel = tone === 'savage' ? '毒舌' : tone === 'cute' ? '卖萌' : tone === 'neutral' ? '无攻击性' : '未开盒，按照片自动选择'
  const existing = Array.isArray(ctx.captions) ? ctx.captions.slice(0, 6) : []
  return [
    `当前文案：${ctx.text || '（空）'}`,
    `当前版式：${template}（${ctx.template || 'bottom'}）`,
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
    const templates = ['bottom', 'band', 'top']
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
    throw new Error('还没有配置模型，请到「设置」里填写接口地址、模型名和 API Key')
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
      throw new Error('API Key 无效或没有权限，请到「设置」里检查')
    }
    if (res.status === 404) {
      throw new Error(`接口地址或模型名不对（404）：POST ${url}。服务端原话：${detail || '无'}`)
    }
    if (res.status === 429) {
      throw new Error('调用过于频繁或额度不足，稍后再试')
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
        plans.push({ text, template: ['bottom', 'band', 'top'][plans.length], reason: '' })
      }
      if (!plans.length) throw new Error('这次没想出新的方案，再点一次试试')
      db.logAiCall('more_captions', model, 'ok', null)
      return { captions: fresh.slice(0, 5), plans }
    } catch (err) {
      lastError = err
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
    if (/image|image_url|vision|multimodal|图像|图片|视觉|不支持.*(模态|图片)/i.test(err.message)) {
      throw new Error(`已连到模型服务，但模型未通过图片理解检查。请确认「${model || '当前模型'}」支持图片输入，或更换多模态模型。`)
    }
    throw err
  }
}

module.exports = { analyzePhoto, moreCaptions, editByChat, testConnection, EXPRESSIONS }
