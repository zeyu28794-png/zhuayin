const host = window.api
const $ = (sel) => document.querySelector(sel)
const TONE_LABELS = { savage: '毒舌', cute: '卖萌', neutral: '无攻击性' }

function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}

const state = {
  pets: [],
  stickers: [],
  series: [],
  keyword: '',
  petId: '',
  emotion: '',
  photo: null,
  image: null,
  text: '',
  template: 'bottom',
  font: 'default',
  border: 'none',
  gridItems: null,
  cartoonItems: null,
  cartoonBusy: false,
  cartoonToken: 0,
  aiBaseDataUrl: null,
  detailFont: 'default',
  detailBorder: 'none',
  expression: '',
  summary: '',
  tags: '',
  captions: [],
  plans: [],
  chatHistory: [],
  chatProposals: [],
  tone: '',
  detail: null,
  detailTemplate: 'bottom',
  confirmHandler: null,
  toastTimer: null,
  searchTimer: null,
  config: { configured: false, hasKey: false }
}

const canvas = $('#canvas')
const hiddenCanvas = $('#hidden-canvas')

/* ---------------- 通用反馈 ---------------- */

function toast(message, type) {
  const box = $('#toast')
  box.textContent = message
  box.className = 'toast' + (type ? ' is-' + type : '')
  box.hidden = false
  clearTimeout(state.toastTimer)
  state.toastTimer = setTimeout(() => { box.hidden = true }, 2800)
}

function setBusy(button, busy, busyText) {
  if (busy) {
    button.dataset.label = button.textContent
    button.textContent = busyText || '处理中…'
    button.disabled = true
  } else {
    if (button.dataset.label) button.textContent = button.dataset.label
    button.disabled = false
  }
}

function fmtTime(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function fileUrl(filePath) {
  if (!filePath) return ''
  return 'file:///' + encodeURI(String(filePath).replace(/\\/g, '/'))
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('照片打不开，换一张试试'))
    image.src = src
  })
}

// 上传前先缩小并转成 JPEG：base64 常从几 MB 降到几百 KB，
// 上传与服务端解码都更快，对转绘识别几乎没有影响。
async function shrinkImage(src, maxEdge = 1024, quality = 0.86) {
  const image = await loadImage(src)
  const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight))
  const w = Math.max(1, Math.round(image.naturalWidth * scale))
  const h = Math.max(1, Math.round(image.naturalHeight * scale))
  const buffer = document.createElement('canvas')
  buffer.width = w
  buffer.height = h
  const ctx = buffer.getContext('2d')
  ctx.fillStyle = '#FFFFFF'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(image, 0, 0, w, h)
  try {
    const out = buffer.toDataURL('image/jpeg', quality)
    return out.length < src.length ? out : src
  } catch {
    return src
  }
}

function openConfirm(title, text, handler) {
  $('#confirm-title').textContent = title
  $('#confirm-text').textContent = text
  state.confirmHandler = handler
  $('#dlg-confirm').showModal()
}

function switchView(name) {
  document.body.classList.toggle('studio-fit', name === 'studio')
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name))
  document.querySelectorAll('.view').forEach((view) => {
    view.classList.toggle('is-active', view.id === 'view-' + name)
  })
}

/* ---------------- 设置 ---------------- */

async function loadConfig() {
  try {
    state.config = await host.getConfig()
    applyBackground(state.config.backgroundPath)
  } catch (err) {
    toast(err.message, 'error')
    applyBackground('')
  }
  renderConfigState()
  updateActions()
}

function applyBackground(backgroundPath) {
  const layer = $('#custom-background-layer')
  const image = $('#custom-background-image')
  const preview = $('#background-preview')
  const previewImage = $('#background-preview-image')
  const label = $('#background-preview-label')
  const meta = $('#meta-background')

  if (backgroundPath) {
    const src = fileUrl(backgroundPath)
    image.src = src
    layer.hidden = false
    previewImage.src = src
    previewImage.hidden = false
    preview.classList.remove('is-default')
    preview.classList.add('is-custom')
    label.textContent = '自定义背景预览'
    meta.textContent = '正在使用自定义背景图片'
    return
  }

  image.removeAttribute('src')
  layer.hidden = true
  previewImage.removeAttribute('src')
  previewImage.hidden = true
  preview.classList.remove('is-custom')
  preview.classList.add('is-default')
  label.textContent = '默认背景图案'
  meta.textContent = '当前使用默认背景图案'
}

async function chooseBackground() {
  const button = $('#btn-pick-background')
  setBusy(button, true, '选择中…')
  try {
    const next = await host.pickBackground()
    if (!next) return
    state.config = next
    applyBackground(state.config.backgroundPath)
    toast('背景图片已更换', 'success')
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

async function resetBackground() {
  const button = $('#btn-reset-background')
  setBusy(button, true, '恢复中…')
  try {
    state.config = await host.resetBackground()
    applyBackground('')
    toast('已恢复默认背景', 'success')
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

function renderConfigState() {
  $('#s-base').value = state.config.baseUrl || ''
  $('#s-model').value = state.config.model || ''
  const imageInput = $('#s-image-model')
  if (imageInput) imageInput.value = state.config.imageModel || ''
  const sizeInput = $('#s-image-size')
  if (sizeInput) sizeInput.value = state.config.imageSize || '1024x1024'
  $('#s-key').value = ''
  const configured = Boolean(state.config.configured)
  const imageConfigured = Boolean(state.config.imageConfigured)
  const textState = configured
    ? `文案模型 ${state.config.model}`
    : state.config.hasKey ? '文案模型没填全' : '文案模型未配置'
  const imageState = imageConfigured ? `图像模型 ${state.config.imageModel}` : '图像模型不可用'
  $('#meta-settings').textContent = `${textState}　·　${imageState}`
}

async function saveConfig() {
  const error = $('#settings-error')
  error.hidden = true
  const baseUrl = $('#s-base').value.trim()
  const model = $('#s-model').value.trim()
  const apiKey = $('#s-key').value.trim()
  const imageModel = $('#s-image-model') ? $('#s-image-model').value.trim() : ''
  const imageSize = $('#s-image-size') ? $('#s-image-size').value : ''

  if (!baseUrl) {
    error.textContent = '接口地址不能为空，例如 https://xxx/v1'
    error.hidden = false
    return
  }
  if (!model) {
    error.textContent = '模型名不能为空'
    error.hidden = false
    return
  }
  if (!apiKey && !state.config.hasKey) {
    error.textContent = '第一次配置需要填写 API Key'
    error.hidden = false
    return
  }

  const button = $('#btn-save-config')
  setBusy(button, true, '保存中…')
  try {
    state.config = await host.saveConfig({ baseUrl, model, imageModel, imageSize, apiKey })
    renderConfigState()
    updateActions()
    toast('配置已保存', 'success')
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  } finally {
    setBusy(button, false)
  }
}

async function testConnection() {
  const error = $('#settings-error')
  error.hidden = true
  const button = $('#btn-test')
  setBusy(button, true, '测试中…')
  try {
    if (!host || typeof host.testAi !== 'function') {
      throw new Error('桌面接口未加载。请完全退出并重新打开爪印；如果你打开的是网页，请改用桌面应用启动。')
    }
    const res = await host.testAi()
    toast(`连接与图片理解正常：${res.model}`, 'success')
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    toast('连接失败', 'error')
    loadLogs()
  } finally {
    setBusy(button, false)
  }
}

async function loadLogs() {
  const box = $('#logs')
  box.innerHTML = ''
  try {
    const rows = await host.aiLogs()
    if (!rows.length) {
      box.appendChild(el('p', 'log-empty', '还没有调用记录。配置好模型、做一张表情包，这里会留下痕迹。'))
      return
    }
    for (const row of rows) {
      const line = el('div', 'log-line')
      line.appendChild(el('span', row.status === 'ok' ? 'dot dot-ok' : 'dot dot-bad'))
      line.appendChild(el('span', 'log-task', `${row.task_type} · ${row.model || '未配置模型'}`))
      line.appendChild(el('span', 'log-time', fmtTime(row.created_at)))
      if (row.error) line.appendChild(el('span', 'log-error', row.error))
      box.appendChild(line)
    }
  } catch (err) {
    box.appendChild(el('p', 'log-empty', '记录读取失败：' + err.message))
  }
}

/* ---------------- 制作 ---------------- */

function redraw() {
  $('#drop-zone').classList.toggle('has-photo', Boolean(state.image))
  drawSticker(canvas, { image: state.image, text: state.text, template: state.template, font: state.font, border: state.border })
}

function selectedPet() {
  const select = $('#sel-pet')
  if (!select || !select.value) return null
  return state.pets.find((pet) => String(pet.id) === String(select.value)) || null
}

function selectedPetId() {
  const pet = selectedPet()
  return pet ? pet.id : null
}

function selectedPetSpecies() {
  const pet = selectedPet()
  return pet ? pet.species : ''
}

function currentPetName() {
  const pet = selectedPet()
  if (pet) return pet.name
  return $('#inp-pet-name').value.trim()
}

function bindOwnershipControls() {
  const select = $('#sel-pet')
  const nameInput = $('#inp-pet-name')
  if (select) {
    select.addEventListener('change', () => {
      if (select.value) nameInput.value = ''
      nameInput.disabled = Boolean(select.value)
    })
  }
  if (nameInput) {
    nameInput.addEventListener('input', () => {
      if (select && select.value) select.value = ''
    })
  }
}

function updateActions() {
  const hasPhoto = Boolean(state.photo)
  const ready = Boolean(state.config.configured)
  $('#btn-save-sticker').disabled = !hasPhoto
  $('#btn-export-240').disabled = !hasPhoto
  $('#btn-export-800').disabled = !hasPhoto
  $('#btn-analyze').disabled = !hasPhoto || !ready
  const cartoonBtn = $('#btn-cartoon')
  if (cartoonBtn) {
    cartoonBtn.disabled = !hasPhoto || !Boolean(state.config.imageConfigured) || state.cartoonBusy
  }
  const cartoonUnavailable = $('#cartoon-unavailable')
  if (cartoonUnavailable) cartoonUnavailable.hidden = Boolean(state.config.imageConfigured)
  const hasCaptions = state.captions.length > 0
  $('#btn-more').hidden = !hasPhoto || !hasCaptions
  $('#btn-more').disabled = !hasPhoto || !ready || !hasCaptions
  $('#btn-chat').disabled = !hasPhoto || !ready
  $('#btn-pick-photo').hidden = hasPhoto
  $('#btn-pick-photo-2').hidden = !hasPhoto
  $('#meta-text').textContent = `${state.text.length} / 20`
  const unavailable = $('#ai-unavailable')
  if (unavailable) unavailable.hidden = ready
}

async function choosePhoto(sourcePath) {
  const error = $('#ai-error')
  error.hidden = true
  let picked
  try {
    picked = await host.pickPhoto(sourcePath)
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    return
  }
  if (!picked) return

  try {
    state.image = await loadImage(picked.dataUrl)
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    return
  }

  state.photo = picked
  state.text = ''
  $('#inp-text').value = ''
  state.expression = ''
  state.summary = ''
  state.tags = ''
  state.tone = ''
  state.captions = []
  state.plans = []
  state.chatHistory = []
  state.chatProposals = []
  state.aiBaseDataUrl = null
  clearGridPreview()
  clearCartoonPreview()
  renderChatProposals()
  renderPlans()
  $('#tag-expression').hidden = true
  $('#tag-tone').hidden = true
  $('#stage-hint').textContent = `${picked.fileName}　·　${(picked.size / 1024).toFixed(0)} KB　·　原图已复制到本机`
  redraw()
  updateActions()
}

async function analyzePhoto() {
  if (!state.photo) return
  const error = $('#ai-error')
  error.hidden = true
  const button = $('#btn-analyze')
  setBusy(button, true, '生成中…')
  const petName = currentPetName()
  try {
    const res = await host.analyzePhoto({
      dataUrl: state.photo.dataUrl,
      petName,
      species: selectedPetSpecies(),
    })
    state.expression = res.expression
    state.tone = TONE_LABELS[res.tone] ? res.tone : 'savage'
    state.summary = res.summary
    state.tags = res.tags
    state.captions = res.captions
    state.plans = res.plans || []
    renderExpression()
    renderPlans()
    const firstPlan = state.plans[0]
    if (firstPlan) {
      state.text = firstPlan.text
      $('#inp-text').value = firstPlan.text
      setTemplate(firstPlan.template || 'bottom')
      redraw()
      updateActions()
      renderPlans()
    }
    toast(`生成结果：${res.expression} · ${TONE_LABELS[state.tone]}`, 'success')
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    toast('识别失败', 'error')
    loadLogs()
  } finally {
    setBusy(button, false)
    updateActions()
  }
}

async function moreCaptions() {
  if (!state.photo || !state.captions.length) {
    toast('先生成一组文案，再换三条', 'error')
    return
  }
  const error = $('#ai-error')
  error.hidden = true
  const button = $('#btn-more')
  setBusy(button, true, '生成中…')
  const petName = currentPetName()
  try {
    const res = await host.moreCaptions({
      dataUrl: state.photo.dataUrl,
      expression: state.expression,
      summary: state.summary,
      tags: state.tags,
      existing: state.captions,
      existingPlans: state.plans.map((plan) => plan.text),
      petName,
      species: selectedPetSpecies(),
      tone: state.tone
    })
    state.captions = state.captions.concat(res.captions).slice(0, 12)
    if (res.plans && res.plans.length) state.plans = res.plans
    renderPlans()
    toast('已换成 3 条新文案', 'success')
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
    updateActions()
  }
}

function renderExpression() {
  const tag = $('#tag-expression')
  const toneTag = $('#tag-tone')
  if (!state.expression) {
    tag.hidden = true
    toneTag.hidden = true
    return
  }
  tag.textContent = state.expression
  tag.hidden = false
  toneTag.textContent = `AI 选了 · ${TONE_LABELS[state.tone] || '毒舌'}`
  toneTag.hidden = false
}

function renderPlans() {
  const box = $('#plans')
  box.innerHTML = ''
  if (!state.plans.length) return
  for (const plan of state.plans) {
    const card = el('button', 'plan')
    card.type = 'button'
    card.classList.toggle('is-active', plan.text === state.text)
    card.appendChild(el('span', 'plan-text', plan.text))
    if (plan.template) {
      const hint = plan.reason ? `建议${templateLabel(plan.template)} · ${plan.reason}` : `建议${templateLabel(plan.template)}`
      card.appendChild(el('span', 'plan-why', hint))
    }
    card.addEventListener('click', () => {
      state.text = plan.text
      $('#inp-text').value = plan.text
      setTemplate(plan.template || state.template)
      redraw()
      updateActions()
      renderPlans()
    })
    box.appendChild(card)
  }
}

const TEMPLATE_NAMES = { bottom: '底部字幕', top: '顶部大字', plain: '纯图无字' }

// 只保留不遮挡画面的三套版式；历史数据里的 band（中间黑条）一律按底部字幕处理。
function normalizeTemplate(template) {
  if (template === 'band') return 'bottom'
  return TEMPLATE_NAMES[template] ? template : 'bottom'
}

function setTemplate(template) {
  state.template = normalizeTemplate(template)
  document.querySelectorAll('#templates .tmpl').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.template === state.template)
  })
  redraw()
}

function setTone(tone, changedFromChat = false) {
  state.tone = tone
  const toneTag = $('#tag-tone')
  toneTag.textContent = `${changedFromChat ? '按要求切换' : 'AI 选了'} · ${TONE_LABELS[tone] || '毒舌'}`
  toneTag.hidden = false
  updateActions()
}

/* ---------------- 一句话改图（工具调用） ---------------- */

function templateLabel(template) {
  return TEMPLATE_NAMES[normalizeTemplate(template)]
}

function applyActions(actions) {
  const done = []
  for (const action of actions || []) {
    const args = action.args || {}
    if (action.tool === 'set_text') {
      state.text = args.text
      $('#inp-text').value = args.text
      redraw()
      done.push(`文案换成「${args.text}」`)
    } else if (action.tool === 'set_template') {
      setTemplate(args.template)
      done.push(`版式换成「${templateLabel(state.template)}」`)
    } else if (action.tool === 'set_tone') {
      setTone(args.tone, true)
      done.push(`语气切到「${TONE_LABELS[args.tone] || '毒舌'}」`)
    } else if (action.tool === 'new_plans') {
      state.plans = args.plans
      renderPlans()
      done.push(`方案换了 ${args.plans.length} 套`)
    }
  }
  if (done.length) updateActions()
  return done
}

async function sendChat() {
  const input = $('#inp-chat')
  const error = $('#chat-error')
  error.hidden = true
  const instruction = input.value.trim()

  if (!instruction) {
    error.textContent = '先说一句想改什么，比如「再凶一点」'
    error.hidden = false
    return
  }
  if (!state.photo) {
    error.textContent = '先选一张照片，再来改'
    error.hidden = false
    return
  }

  const button = $('#btn-chat')
  setBusy(button, true, '改…')

  try {
    const res = await host.editByChat({
      instruction,
      dataUrl: state.photo.dataUrl,
      history: state.chatHistory,
      context: {
        text: state.text,
        template: state.template,
        tone: state.tone,
        expression: state.expression,
        summary: state.summary,
        captions: state.captions
      }
    })
    state.chatHistory.push({ role: 'user', text: instruction })
    state.chatHistory.push({
      role: 'assistant',
      text: `${res.reply}\n${(res.proposals || []).map((p) => `${p.title}：${p.reason}；操作：${JSON.stringify(p.actions)}`).join('\n')}`
    })
    state.chatHistory = state.chatHistory.slice(-6)
    state.chatProposals = res.proposals || []
    renderChatProposals()
    input.value = ''
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    loadLogs()
  } finally {
    setBusy(button, false)
    updateActions()
  }
}

function renderChatProposals() {
  const box = $('#chat-proposals')
  if (!box) return
  box.innerHTML = ''
  for (const proposal of state.chatProposals) {
    const button = el('button', 'chat-proposal')
    button.type = 'button'
    button.appendChild(el('strong', 'chat-proposal-title', proposal.title))
    button.appendChild(el('span', 'chat-proposal-reason', proposal.reason || '结合照片生成的修改方案'))
    button.appendChild(el('span', 'chat-proposal-apply', '应用到画布'))
    button.addEventListener('click', () => {
      applyActions(proposal.actions)
      state.chatProposals = []
      renderChatProposals()
      toast(`已应用「${proposal.title}」`, 'success')
    })
    box.appendChild(button)
  }
  box.hidden = state.chatProposals.length === 0
}

async function saveSticker() {
  if (!state.photo) return
  const button = $('#btn-save-sticker')
  setBusy(button, true, '保存中…')
  try {
    const png = canvas.toDataURL('image/png')
    await host.saveSticker({
      pet_id: selectedPetId(),
      pet_name_override: selectedPetId() ? '' : currentPetName(),
      photo_path: state.photo.photoPath,
      baseDataUrl: state.aiBaseDataUrl,
      text: state.text,
      template: state.template,
      expression: state.expression,
      tags: state.tags,
      font: state.font,
      border: state.border,
      png
    })
    toast('已存进表情包库', 'success')
    await loadLibrary()
    await loadPets()
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

async function exportNow(size, button) {
  if (!state.photo) return
  setBusy(button, true, '导出中…')
  try {
    const png = pngAtSize(state.image, state.text, state.template, size, state.font, state.border)
    const res = await host.exportSticker({ png, fileName: `${state.text || '爪印表情'}_${size}` })
    if (res) toast(`已导出 ${size}×${size}：` + res.filePath, 'success')
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

function pngAtSize(image, text, template, size, font, border) {
  const out = document.createElement('canvas')
  drawSticker(out, { image, text, template, size, font, border })
  return out.toDataURL('image/png')
}

function currentStyle() {
  return { font: state.font, border: state.border }
}

/* ---------------- 整套系列共用 ---------------- */

const GRID_TEMPLATES = ['bottom', 'top', 'plain', 'bottom', 'top', 'plain', 'bottom', 'top', 'plain']
const GRID_FONTS = ['default', 'round', 'heavy', 'serif', 'mono', 'default', 'heavy', 'round', 'serif']
const GRID_FALLBACK = [
  '我先睡为敬', '这是本座的地盘', '今天不想营业', '看什么看', '铲屎的回来啦', '福利时间到',
  '优雅地躺平', '谁动了我的罐头', '午安各位', '再睡五分钟', '这个归我', '你回来啦', '别催了'
]

function gridCaptions(count = 9) {
  const target = Math.max(1, Math.min(12, Number(count) || 9))
  const pool = []
  for (const text of state.captions) if (text && !pool.includes(text)) pool.push(text)
  for (const plan of state.plans) if (plan && plan.text && !pool.includes(plan.text)) pool.push(plan.text)
  if (state.text && !pool.includes(state.text)) pool.unshift(state.text)
  for (const text of GRID_FALLBACK) {
    if (pool.length >= target) break
    if (!pool.includes(text)) pool.push(text)
  }
  return pool.slice(0, target)
}

function clearGridPreview() {
  state.gridItems = null
  const preview = $('#grid-preview')
  if (preview) preview.hidden = true
  const meta = $('#grid-preview-meta')
  if (meta) meta.textContent = ''
}

/* ---------------- Q版爱宠表情包：AI 转绘 Q 版整套表情 ---------------- */

function clearCartoonPreview() {
  state.cartoonItems = null
  const preview = $('#cartoon-preview')
  if (preview) preview.hidden = true
  const meta = $('#cartoon-preview-meta')
  if (meta) meta.textContent = ''
  const progress = $('#cartoon-progress')
  if (progress) { progress.hidden = true; progress.textContent = '' }
  const error = $('#cartoon-error')
  if (error) { error.hidden = true; error.textContent = '' }
}

function stopCartoonSet() {
  if (!state.cartoonBusy) return
  // 软停止：不再派发新任务，也忽略在途请求的结果；已发出的请求仍会跑完并计费。
  state.cartoonBusy = false
  state.cartoonToken = (state.cartoonToken || 0) + 1
  const stopBtn = $('#btn-cartoon-stop')
  if (stopBtn) stopBtn.hidden = true
  const progress = $('#cartoon-progress')
  if (progress) {
    progress.hidden = false
    progress.textContent = '已停止生成。已发出的请求仍会跑完并计费，已成功的格子保留在预览里。'
  }
  setBusy($('#btn-cartoon'), false)
  updateActions()
}

async function generateCartoonSet() {
  if (!state.photo || !state.image) {
    toast('先选一张宠物照片，再来生成 Q 版一套', 'error')
    return
  }
  if (state.cartoonBusy) return
  const count = Math.max(1, Math.min(12, Number($('#sel-cartoon-count').value) || 9))
  const style = $('#sel-cartoon-style') ? $('#sel-cartoon-style').value || 'doodle' : 'doodle'
  const parallelSelect = $('#sel-cartoon-parallel')
  const parallel = Math.max(1, Math.min(4, Number(parallelSelect ? parallelSelect.value : 3) || 3))
  const button = $('#btn-cartoon')
  const stopBtn = $('#btn-cartoon-stop')
  const progress = $('#cartoon-progress')
  const error = $('#cartoon-error')
  const canvasEl = $('#cartoon-canvas')
  clearCartoonPreview()
  error.hidden = true
  const token = (state.cartoonToken || 0) + 1
  state.cartoonToken = token
  state.cartoonBusy = true
  if (stopBtn) stopBtn.hidden = false
  setBusy(button, true, '生成中…')
  updateActions()

  const started = Date.now()
  const elapsed = () => `${Math.max(0, Math.round((Date.now() - started) / 1000))} 秒`
  const alive = () => state.cartoonBusy && state.cartoonToken === token
  const setProgress = (text) => {
    progress.hidden = false
    progress.textContent = text
  }
  try {
    setProgress('第 1 步：正在把照片转绘成统一的 Q 版形象…')
    const photo = await shrinkImage(state.photo.dataUrl, 1024, 0.86)
    if (!alive()) return
    const base = await host.stylizePet({ dataUrl: photo, style })
    if (!alive()) return
    // 基准形象已经是 Q 版，后续每张只带它一张参考图，请求体直接减半。
    const reference = await shrinkImage(base.dataUrl, 768, 0.9)
    if (!alive()) return

    const captions = gridCaptions(count)
    const results = new Array(count)
    const failures = []
    let cursor = 0
    let done = 0
    // 撞限流时把并发真正降到 1（而不是只错开），配合主进程的退避重试。
    let activeLimit = parallel
    const tick = () => setProgress(`已完成 ${done} / ${count} 张 · 用时 ${elapsed()} · 同时出图 ${activeLimit} 张`)
    const showSheet = async (items) => {
      if (!alive()) return
      await drawContactSheet(canvasEl, items, 280)
      $('#cartoon-preview').hidden = false
      $('#cartoon-preview-meta').textContent = `已完成 ${done} / ${count} 张 · ${sheetLayout(count).cols} 列 · 每格 240px · Q 版`
    }
    tick()
    await showSheet(results)

    const worker = async (workerId) => {
      while (alive()) {
        // 限流后只剩第一个 worker 取任务，其余等待；任务派发完就退出，避免空转。
        if (workerId >= activeLimit) {
          if (cursor >= count) return
          await new Promise((resolve) => setTimeout(resolve, 400))
          continue
        }
        if (!alive()) return
        const i = cursor
        cursor += 1
        if (i >= count) return
        try {
          const frame = await host.cartoonFrame({ referenceDataUrl: reference, style, index: i })
          if (!alive()) return
          const image = await loadImage(frame.dataUrl)
          const template = GRID_TEMPLATES[i % GRID_TEMPLATES.length]
          const font = GRID_FONTS[i % GRID_FONTS.length]
          const border = state.border
          const text = captions[i] || `表情 ${i + 1}`
          const png = pngAtSize(image, text, template, 240, font, border)
          results[i] = { dataUrl: png, baseDataUrl: frame.dataUrl, text, template, font, border }
          done += 1
          tick()
          await showSheet(results)
        } catch (err) {
          if (!alive()) return
          failures.push({ index: i, message: err.message })
          if (/过于频繁|429|额度不足|限流|rate.?limit|limit_requests/i.test(err.message)) activeLimit = 1
          tick()
        }
      }
    }
    // 张数比并发数少时不必多起 worker（选 1 张就只跑 1 个）。
    await Promise.all(Array.from({ length: Math.min(parallel, count) }, (_, id) => worker(id)))
    if (!alive()) return

    // 紧凑化后重绘，让预览格子的位置与可点击、可保存的张数一致。
    const items = results.filter(Boolean)
    state.cartoonItems = items.length ? items : null
    if (items.length) {
      await drawContactSheet(canvasEl, items, 280)
      $('#cartoon-preview').hidden = false
      $('#cartoon-preview-meta').textContent = `${items.length} 张 · ${sheetLayout(items.length).cols} 列 · 每格 240px · Q 版`
    }
    if (failures.length) {
      error.textContent = `有 ${failures.length} 张没生成成功：${failures[0].message}。已成功的 ${items.length} 张可以照常保存或单张编辑。`
      error.hidden = false
      setProgress(`完成 ${items.length} / ${count} 张 · 用时 ${elapsed()}`)
      toast(`完成 ${items.length} 张，${failures.length} 张失败`, 'error')
    } else {
      setProgress(`全部完成 · ${count} 张 · 用时 ${elapsed()}`)
      toast('Q 版一套已生成，确认后存入表情包库', 'success')
    }
    loadLogs()
  } catch (err) {
    if (!alive()) return
    error.textContent = err.message
    error.hidden = false
    progress.hidden = true
    toast('生成失败', 'error')
    loadLogs()
  } finally {
    // 被「停止生成」抢走 token 后，旧任务收尾时不能把新一轮的按钮状态改掉。
    if (state.cartoonToken === token) {
      state.cartoonBusy = false
      if (stopBtn) stopBtn.hidden = true
      setBusy(button, false)
      updateActions()
    }
  }
}

async function saveCartoonSet() {
  if (!state.cartoonItems || !state.cartoonItems.length) {
    toast('先生成一套 Q 版表情', 'error')
    return
  }
  const button = $('#btn-cartoon-save')
  setBusy(button, true, '保存中…')
  try {
    const items = state.cartoonItems.map((item) => ({
      png: item.dataUrl,
      baseDataUrl: item.baseDataUrl,
      text: item.text,
      template: item.template,
      font: item.font,
      border: item.border
    }))
    const style = $('#sel-cartoon-style') ? $('#sel-cartoon-style').value : 'doodle'
    const styleLabel = { doodle: '软萌简笔', sticker: '圆润贴纸', watercolor: '水彩手绘' }[style] || 'Q 版'
    const meta = {
      name: `${currentPetName() || '我的宠物'}的${styleLabel}一套`,
      photo_path: state.photo.photoPath,
      pet_id: selectedPetId(),
      pet_name_override: selectedPetId() ? '' : currentPetName(),
      expression: state.expression,
      tags: state.tags,
      style: 'cartoon'
    }
    await host.createSeries({ meta, items })
    toast('Q 版一套已存入表情包库', 'success')
    clearCartoonPreview()
    await loadLibrary()
    await loadPets()
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

// 点预览里某一格，把该张 Q 版底图载入主画布，继续用已有的文案 / 版式 / 保存 / 导出。
async function applyCartoonTile(event) {
  if (!state.cartoonItems || !state.cartoonItems.length) return
  const canvasEl = $('#cartoon-canvas')
  const rect = canvasEl.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const { cols, rows } = sheetLayout(state.cartoonItems.length)
  const cellW = canvasEl.width / cols
  const cellH = canvasEl.height / rows
  const x = (event.clientX - rect.left) / rect.width * canvasEl.width
  const y = (event.clientY - rect.top) / rect.height * canvasEl.height
  const col = Math.floor(x / cellW)
  const row = Math.floor(y / cellH)
  const index = row * cols + col
  const item = state.cartoonItems[index]
  if (!item) return
  try {
    state.image = await loadImage(item.baseDataUrl)
    state.aiBaseDataUrl = item.baseDataUrl
    state.text = item.text
    state.template = normalizeTemplate(item.template)
    state.font = item.font
    state.border = item.border
    $('#inp-text').value = item.text
    document.querySelectorAll('#templates .tmpl').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.template === state.template)
    })
    if ($('#sel-font')) $('#sel-font').value = item.font
    if ($('#sel-border')) $('#sel-border').value = item.border
    redraw()
    updateActions()
    renderPlans()
    toast(`第 ${index + 1} 张已放到主画布，可继续改或单张保存`, 'success')
  } catch (err) {
    toast(err.message, 'error')
  }
}

async function probeImageCapability() {
  const button = $('#btn-test-image')
  const box = $('#image-probe-result')
  const error = $('#settings-error')
  error.hidden = true
  box.hidden = false
  box.className = 'image-probe-result'
  box.textContent = '正在检测（会真实调用一次出图接口，可能产生少量费用）…'
  setBusy(button, true, '检测中…')
  try {
    const res = await host.probeImage()
    box.classList.add('is-ok')
    box.textContent = `图像能力可用：${res.model}。现在可以到「制作」生成 Q 版一套。`
    loadLogs()
  } catch (err) {
    box.classList.add('is-bad')
    box.textContent = `图像能力不可用：${err.message}`
    loadLogs()
  } finally {
    setBusy(button, false)
  }
}

/* ---------------- 表情包库 ---------------- */

async function loadLibrary() {
  const grid = $('#sticker-grid')
  const empty = $('#empty-library')
  grid.innerHTML = ''
  empty.hidden = true
  grid.appendChild(el('p', 'loading', '正在读取…'))

  try {
    const rows = await host.listStickers({ keyword: state.keyword, petId: state.petId, emotion: state.emotion })
    state.stickers = rows
    renderLibrary(rows)
  } catch (err) {
    grid.innerHTML = ''
    grid.appendChild(el('p', 'loading', '读取失败，请重试'))
    toast(err.message, 'error')
  }
  loadSeries()
}

async function loadSeries() {
  const section = $('#series-section')
  const grid = $('#series-grid')
  if (!section || !grid) return
  try {
    const rows = await host.listSeries()
    state.series = rows
    grid.innerHTML = ''
    section.hidden = rows.length === 0
    $('#meta-series').textContent = `共 ${rows.length} 组`
    for (const series of rows) {
      const card = el('button', 'series-card')
      card.type = 'button'
      const thumb = el('img', 'series-thumb')
      thumb.src = series.cover_path ? fileUrl(series.cover_path) : ''
      thumb.alt = series.name
      card.appendChild(thumb)
      const body = el('span', 'series-card-body')
      body.appendChild(el('strong', 'series-card-name', series.name))
      const metaBits = [`${series.live_count} 张`, series.style === 'cartoon' ? 'Q 版卡通' : '照片版']
      if (series.pet_name) metaBits.push(series.pet_name)
      if (series.expression) metaBits.push(series.expression)
      body.appendChild(el('span', 'series-card-meta', metaBits.join(' · ')))
      card.appendChild(body)
      card.addEventListener('click', () => openSeries(series.id))
      grid.appendChild(card)
    }
  } catch (err) {
    section.hidden = true
  }
}

function renderLibrary(rows) {
  const grid = $('#sticker-grid')
  const empty = $('#empty-library')
  grid.innerHTML = ''

  const filtered = Boolean(state.keyword || state.petId || state.emotion)
  $('#meta-library').textContent = filtered ? `筛选出 ${rows.length} 张` : `共 ${rows.length} 张表情包`
  const wechatBtn = $('#btn-export-wechat')
  if (wechatBtn) wechatBtn.disabled = rows.length === 0

  if (!rows.length) {
    const actions = $('#empty-library .empty-actions')
    if (filtered) {
      $('#empty-title').textContent = '没有找到表情包'
      $('#empty-desc').textContent = '换个关键词，或者把宠物筛选调回「全部宠物」试试。'
      actions.hidden = true
    } else {
      $('#empty-title').textContent = '还没有表情包'
      $('#empty-desc').textContent = '去「制作」选一张宠物照片，模型会先看出它在想什么，再给你几条文案，改两个字就能存下来。'
      actions.hidden = false
    }
    empty.hidden = false
    return
  }

  empty.hidden = true

  for (const row of rows) {
    const card = el('article', 'card-sticker')
    card.tabIndex = 0
    const image = el('img', 'sticker-img')
    image.src = fileUrl(row.file_path)
    image.alt = row.text || '表情包'
    card.appendChild(image)

    const body = el('div', 'sticker-body')
    body.appendChild(el('p', 'sticker-text', row.text || '（纯图）'))
    const meta = el('div', 'sticker-meta')
    if (row.expression) meta.appendChild(el('span', 'tag tag-expr', row.expression))
    if (row.pet_name) meta.appendChild(el('span', 'tag tag-pet', row.pet_name))
    meta.appendChild(el('span', 'sticker-time', fmtTime(row.created_at)))
    body.appendChild(meta)
    card.appendChild(body)

    card.addEventListener('click', () => openDetail(row.id))
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        openDetail(row.id)
      }
    })
    grid.appendChild(card)
  }
}

/* ---------------- 详情 ---------------- */

async function openDetail(id) {
  try {
    const row = await host.getSticker(id)
    state.detail = row
    state.detailTemplate = normalizeTemplate(row.template)
    $('#detail-img').src = fileUrl(row.file_path)
    $('#detail-text').value = row.text || ''
    $('#detail-error').hidden = true
    const detailPet = $('#detail-pet')
    const detailName = $('#detail-pet-name')
    if (detailPet) detailPet.value = row.pet_id ? String(row.pet_id) : ''
    if (detailName) {
      detailName.value = row.pet_id ? '' : row.pet_name_override || ''
      detailName.disabled = Boolean(row.pet_id)
    }
    state.detailFont = row.font || 'default'
    state.detailBorder = row.border || 'none'
    if ($('#detail-font')) $('#detail-font').value = state.detailFont
    if ($('#detail-border')) $('#detail-border').value = state.detailBorder
    document.querySelectorAll('#detail-templates .tmpl').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.template === state.detailTemplate)
    })
    const bits = []
    if (row.pet_name) bits.push(row.pet_name)
    if (row.expression) bits.push(row.expression)
    if (row.tags) bits.push(row.tags)
    bits.push(fmtTime(row.created_at))
    $('#detail-meta').textContent = bits.join('　·　')
    $('#dlg-sticker').showModal()
  } catch (err) {
    toast(err.message, 'error')
    await loadLibrary()
  }
}

async function saveDetail() {
  const row = state.detail
  if (!row) return
  const error = $('#detail-error')
  error.hidden = true
  const button = $('#btn-detail-save')
  setBusy(button, true, '保存中…')
  try {
    const dataUrl = await host.readPhoto(row.photo_path)
    const image = await loadImage(dataUrl)
    drawSticker(hiddenCanvas, {
      image,
      text: $('#detail-text').value.trim(),
      template: state.detailTemplate,
      font: state.detailFont,
      border: state.detailBorder
    })
    const png = hiddenCanvas.toDataURL('image/png')
    const detailPet = $('#detail-pet')
    const detailPetId = detailPet && detailPet.value ? Number(detailPet.value) : null
    const updated = await host.updateSticker(row.id, {
      pet_id: detailPetId,
      pet_name_override: detailPetId ? '' : ($('#detail-pet-name') ? $('#detail-pet-name').value.trim() : row.pet_name || ''),
      text: $('#detail-text').value.trim(),
      template: state.detailTemplate,
      font: state.detailFont,
      border: state.detailBorder,
      png
    })
    state.detail = updated
    $('#detail-img').src = fileUrl(updated.file_path) + '?t=' + Date.now()
    toast('已保存', 'success')
    await loadLibrary()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  } finally {
    setBusy(button, false)
  }
}

async function exportDetail(size, button) {
  const row = state.detail
  if (!row) return
  const error = $('#detail-error')
  error.hidden = true
  setBusy(button, true, '导出中…')
  try {
    const dataUrl = await host.readPhoto(row.photo_path)
    const image = await loadImage(dataUrl)
    const text = $('#detail-text').value.trim()
    const png = pngAtSize(image, text, state.detailTemplate, size, state.detailFont, state.detailBorder)
    const res = await host.exportSticker({ png, fileName: `${text || '爪印表情'}_${size}` })
    if (res) toast(`已导出 ${size}×${size}：` + res.filePath, 'success')
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  } finally {
    setBusy(button, false)
  }
}

/* ---------------- 微信表情包目录导出 ---------------- */

async function exportWechatForRows(rows, folderName, button) {
  const list = (rows || []).filter((row) => row && row.photo_path).slice(0, 24)
  if (!list.length) {
    toast('没有可导出的表情包（缺少原照片）', 'error')
    return
  }
  if (button) setBusy(button, true, '打包中…')
  try {
    const imageCache = new Map()
    const loadFor = async (photoPath) => {
      if (imageCache.has(photoPath)) return imageCache.get(photoPath)
      const dataUrl = await host.readPhoto(photoPath)
      const image = await loadImage(dataUrl)
      imageCache.set(photoPath, image)
      return image
    }
    const items = []
    for (const row of list) {
      const image = await loadFor(row.photo_path)
      const png = pngAtSize(image, row.text, row.template, 240, row.font || 'default', row.border || 'none')
      items.push({ png })
    }
    const first = list[0]
    const firstImage = await loadFor(first.photo_path)
    const cover = items[0].png
    const icon = pngAtSize(firstImage, first.text, first.template, 50, first.font || 'default', first.border || 'none')
    const res = await host.exportWechat({ items, cover, icon, folderName: folderName || '爪印表情包' })
    if (res) toast(`已导出 ${res.count} 张到：${res.dir}`, 'success')
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    if (button) setBusy(button, false)
  }
}

/* ---------------- 系列详情 ---------------- */

let currentSeries = null
let currentSeriesItems = []

async function openSeries(id) {
  const error = $('#series-error')
  if (error) error.hidden = true
  try {
    const series = await host.getSeries(id)
    currentSeries = series
    const items = await host.listStickers({ seriesId: String(id) })
    currentSeriesItems = items
    $('#series-title').textContent = series.name
    $('#series-sub').textContent = [
      `${items.length} 张 · ${series.style === 'cartoon' ? 'Q 版卡通一套' : '真实照片九宫格'}`,
      series.pet_name || '',
      series.expression || '',
      fmtTime(series.created_at)
    ].filter(Boolean).join('　·　')
    await drawContactSheet(
      $('#series-canvas'),
      items.map((item) => ({ dataUrl: fileUrl(item.file_path) })),
      320
    )
    const listBox = $('#series-items')
    listBox.innerHTML = ''
    items.forEach((item, index) => {
      const chip = el('button', 'series-item')
      chip.type = 'button'
      chip.appendChild(el('span', 'series-item-no', String(index + 1)))
      chip.appendChild(el('span', 'series-item-text', item.text || '纯图'))
      chip.addEventListener('click', () => openDetail(item.id))
      listBox.appendChild(chip)
    })
    $('#dlg-series').showModal()
  } catch (err) {
    toast(err.message, 'error')
  }
}

/* ---------------- 宠物档案 ---------------- */

async function loadPets() {
  try {
    state.pets = await host.listPets()
  } catch (err) {
    toast(err.message, 'error')
    return
  }
  renderPetSelects()
  renderPetList()
  $('#meta-pets').textContent = `共 ${state.pets.length} 个档案`
}

function renderPetSelects() {
  const filter = $('#filter-pet')
  const currentFilter = filter.value
  const studio = $('#sel-pet')
  const currentStudio = studio ? studio.value : ''
  const detail = $('#detail-pet')
  const currentDetail = detail ? detail.value : ''

  filter.innerHTML = ''
  filter.appendChild(el('option', null, '全部宠物')).value = ''
  if (studio) {
    studio.innerHTML = ''
    studio.appendChild(el('option', null, '不关联档案（直接填名字）')).value = ''
  }
  if (detail) {
    detail.innerHTML = ''
    detail.appendChild(el('option', null, '不关联档案')).value = ''
  }

  for (const pet of state.pets) {
    const label = `${pet.name}（${pet.species}）`
    const labelShort = `${pet.name} · ${pet.species}`
    const optFilter = el('option', null, label)
    optFilter.value = String(pet.id)
    filter.appendChild(optFilter)
    if (studio) {
      const optStudio = el('option', null, label)
      optStudio.value = String(pet.id)
      studio.appendChild(optStudio)
    }
    if (detail) {
      const optDetail = el('option', null, labelShort)
      optDetail.value = String(pet.id)
      detail.appendChild(optDetail)
    }
  }
  filter.value = currentFilter || state.petId || ''
  if (studio) studio.value = currentStudio
  if (detail) detail.value = currentDetail
}

function renderPetList() {
  const list = $('#pet-list')
  list.innerHTML = ''
  $('#empty-pets').hidden = state.pets.length > 0

  for (const pet of state.pets) {
    const item = el('div', 'item')
    item.style.cursor = 'default'
    item.appendChild(el('p', 'item-stem', `${pet.name}　·　${pet.species}`))
    const foot = el('div', 'item-foot')
    foot.appendChild(el('span', 'tag tag-pet', `${pet.used} 张表情包`))
    foot.appendChild(el('span', 'item-time', fmtTime(pet.created_at)))
    const del = el('button', 'btn btn-sm btn-ghost-danger', '删除')
    del.addEventListener('click', () => {
      openConfirm('删除宠物档案', `确定删除「${pet.name}」的档案吗？名下还有表情包时删不掉。`, async () => {
        await host.removePet(pet.id)
        toast('档案已删除', 'success')
        await loadPets()
      })
    })
    foot.appendChild(del)
    item.appendChild(foot)
    list.appendChild(item)
  }
}

async function addPet() {
  const input = $('#pet-name')
  const speciesInput = $('#pet-species')
  const name = input.value.trim()
  const species = speciesInput.value.trim()
  if (!name) {
    toast('先填一个宠物名字', 'error')
    input.focus()
    return
  }
  if (!species) {
    toast('填写一下宠物类别', 'error')
    speciesInput.focus()
    return
  }
  const button = $('#btn-add-pet')
  setBusy(button, true, '添加中…')
  try {
    const pet = await host.createPet(name, species)
    input.value = ''
    speciesInput.value = ''
    toast(`已添加「${pet.name}」`, 'success')
    await loadPets()
    const studioSelect = $('#sel-pet')
    if (studioSelect) {
      studioSelect.value = String(pet.id)
      studioSelect.dispatchEvent(new Event('change'))
    }
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

/* ---------------- 事件绑定 ---------------- */

function bindEvents() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      switchView(tab.dataset.view)
      if (tab.dataset.view === 'library') loadLibrary()
      if (tab.dataset.view === 'settings') loadLogs()
    })
  })

  $('#btn-pick-photo').addEventListener('click', () => choosePhoto())
  $('#btn-pick-photo-2').addEventListener('click', () => choosePhoto())
  $('#btn-analyze').addEventListener('click', analyzePhoto)
  $('#btn-more').addEventListener('click', moreCaptions)
  $('#btn-save-sticker').addEventListener('click', saveSticker)
  $('#btn-export-240').addEventListener('click', (e) => exportNow(240, e.currentTarget))
  $('#btn-export-800').addEventListener('click', (e) => exportNow(800, e.currentTarget))

  $('#btn-chat').addEventListener('click', sendChat)
  $('#inp-chat').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat()
  })

  $('#inp-text').addEventListener('input', (e) => {
    state.text = e.target.value.trim()
    $('#meta-text').textContent = `${e.target.value.length} / 20`
    redraw()
    renderPlans()
  })

  document.querySelectorAll('#templates .tmpl').forEach((btn) => {
    btn.addEventListener('click', () => setTemplate(btn.dataset.template))
  })

  const fontSel = $('#sel-font')
  if (fontSel) fontSel.addEventListener('change', (e) => { state.font = e.target.value; redraw() })
  const borderSel = $('#sel-border')
  if (borderSel) borderSel.addEventListener('change', (e) => { state.border = e.target.value; redraw() })
  const cartoonBtn = $('#btn-cartoon')
  if (cartoonBtn) cartoonBtn.addEventListener('click', generateCartoonSet)
  const cartoonStop = $('#btn-cartoon-stop')
  if (cartoonStop) cartoonStop.addEventListener('click', stopCartoonSet)
  const cartoonSave = $('#btn-cartoon-save')
  if (cartoonSave) cartoonSave.addEventListener('click', saveCartoonSet)
  const cartoonClear = $('#btn-cartoon-clear')
  if (cartoonClear) cartoonClear.addEventListener('click', clearCartoonPreview)
  const cartoonCanvas = $('#cartoon-canvas')
  if (cartoonCanvas) cartoonCanvas.addEventListener('click', applyCartoonTile)

  const zone = $('#drop-zone')
  zone.addEventListener('dragover', (e) => {
    e.preventDefault()
    zone.classList.add('is-dragover')
  })
  zone.addEventListener('dragleave', () => zone.classList.remove('is-dragover'))
  zone.addEventListener('drop', (e) => {
    zone.classList.remove('is-dragover')
    e.preventDefault()
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]
    if (!file) return
    if (!/\.(png|jpe?g|webp)$/i.test(file.name)) {
      toast('只支持 png、jpg、webp 格式的照片', 'error')
      return
    }
    const filePath = host.pathForFile(file)
    if (!filePath) {
      toast('没读到这张照片的路径，改用「选照片」试试', 'error')
      return
    }
    choosePhoto(filePath)
  })

  $('#search').addEventListener('input', (e) => {
    state.keyword = e.target.value.trim()
    clearTimeout(state.searchTimer)
    state.searchTimer = setTimeout(loadLibrary, 220)
  })

  $('#filter-pet').addEventListener('change', (e) => {
    state.petId = e.target.value
    loadLibrary()
  })

  const emotionFilter = $('#filter-emotion')
  if (emotionFilter) {
    emotionFilter.addEventListener('change', (e) => {
      state.emotion = e.target.value
      loadLibrary()
    })
  }
  const wechatBtn = $('#btn-export-wechat')
  if (wechatBtn) {
    wechatBtn.addEventListener('click', (e) => {
      exportWechatForRows(state.stickers, `${currentPetName() || '爪印'}表情包`, e.currentTarget)
    })
  }

  $('#btn-go-studio').addEventListener('click', () => switchView('studio'))
  $('#btn-empty-studio').addEventListener('click', () => switchView('studio'))

  $('#btn-add-pet').addEventListener('click', addPet)
  $('#pet-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addPet()
  })
  $('#pet-species').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addPet()
  })

  $('#btn-detail-close').addEventListener('click', () => $('#dlg-sticker').close())
  $('#btn-detail-save').addEventListener('click', saveDetail)
  $('#btn-detail-export-240').addEventListener('click', (e) => exportDetail(240, e.currentTarget))
  $('#btn-detail-export-800').addEventListener('click', (e) => exportDetail(800, e.currentTarget))

  document.querySelectorAll('#detail-templates .tmpl').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.detailTemplate = btn.dataset.template
      document.querySelectorAll('#detail-templates .tmpl').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.template === state.detailTemplate)
      })
    })
  })

  const detailFont = $('#detail-font')
  if (detailFont) detailFont.addEventListener('change', (e) => { state.detailFont = e.target.value })
  const detailBorder = $('#detail-border')
  if (detailBorder) detailBorder.addEventListener('change', (e) => { state.detailBorder = e.target.value })
  const detailWechat = $('#btn-detail-export-wechat')
  if (detailWechat) {
    detailWechat.addEventListener('click', (e) => {
      const row = state.detail
      if (row) exportWechatForRows([row], `${currentPetName() || '爪印'}表情包`, e.currentTarget)
    })
  }

  const detailPet = $('#detail-pet')
  const detailName = $('#detail-pet-name')
  if (detailPet && detailName) {
    detailPet.addEventListener('change', () => {
      if (detailPet.value) detailName.value = ''
      detailName.disabled = Boolean(detailPet.value)
    })
    detailName.addEventListener('input', () => {
      if (detailPet.value) detailPet.value = ''
    })
  }

  $('#btn-detail-delete').addEventListener('click', () => {
    const row = state.detail
    if (!row) return
    openConfirm('删除这张表情包', '删除后它不会再出现在表情包库里，已导出的 PNG 不受影响。', async () => {
      await host.removeSticker(row.id)
      $('#dlg-sticker').close()
      toast('已删除', 'success')
      await loadLibrary()
      await loadPets()
    })
  })

  const seriesClose = $('#btn-series-close')
  if (seriesClose) seriesClose.addEventListener('click', () => $('#dlg-series').close())
  const seriesDelete = $('#btn-series-delete')
  if (seriesDelete) {
    seriesDelete.addEventListener('click', () => {
      if (!currentSeries) return
      const name = currentSeries.name
      const countLabel = currentSeriesItems.length ? `${currentSeriesItems.length} 张` : '组内'
      openConfirm('删除整套系列', `确定删除「${name}」整个系列吗？${countLabel}表情包会一起移出表情包库。已导出的 PNG 不受影响。`, async () => {
        await host.removeSeries(currentSeries.id)
        $('#dlg-series').close()
        toast('系列已删除', 'success')
        await loadLibrary()
        await loadPets()
      })
    })
  }
  const seriesWechat = $('#btn-series-export-wechat')
  if (seriesWechat) {
    seriesWechat.addEventListener('click', (e) => {
      exportWechatForRows(currentSeriesItems, `${currentSeries ? currentSeries.name : '爪印'}表情包`, e.currentTarget)
    })
  }

  $('#btn-confirm-cancel').addEventListener('click', () => {
    state.confirmHandler = null
    $('#dlg-confirm').close()
  })

  $('#btn-confirm-ok').addEventListener('click', async (e) => {
    const handler = state.confirmHandler
    const button = e.currentTarget
    if (!handler) return
    state.confirmHandler = null
    setBusy(button, true, '删除中…')
    try {
      await handler()
      $('#dlg-confirm').close()
    } catch (err) {
      $('#dlg-confirm').close()
      toast(err.message, 'error')
    } finally {
      setBusy(button, false)
    }
  })

  $('#btn-save-config').addEventListener('click', saveConfig)
  $('#btn-test').addEventListener('click', testConnection)
  const probeBtn = $('#btn-test-image')
  if (probeBtn) probeBtn.addEventListener('click', probeImageCapability)
  $('#btn-pick-background').addEventListener('click', chooseBackground)
  $('#btn-reset-background').addEventListener('click', resetBackground)
}

async function init() {
  if (!host) {
    const error = $('#settings-error')
    if (error) {
      error.textContent = '桌面接口未加载。请从爪印桌面应用启动，不要直接打开 renderer/index.html。'
      error.hidden = false
    }
    toast('桌面接口未加载，应用功能不可用', 'error')
    return
  }
  bindEvents()
  bindOwnershipControls()
  redraw()
  renderPlans()
  await loadPets()
  await loadConfig()
  await loadLibrary()
  await loadLogs()
  updateActions()
}

init()
