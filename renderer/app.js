const host = window.api
const $ = (sel) => document.querySelector(sel)

function el(tag, cls, text) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  if (text != null) node.textContent = text
  return node
}

const state = {
  pets: [],
  stickers: [],
  keyword: '',
  petId: '',
  photo: null,
  image: null,
  text: '',
  template: 'bottom',
  expression: '',
  summary: '',
  tags: '',
  captions: [],
  plans: [],
  chatHistory: [],
  chatProposals: [],
  tone: 'savage',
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

function openConfirm(title, text, handler) {
  $('#confirm-title').textContent = title
  $('#confirm-text').textContent = text
  state.confirmHandler = handler
  $('#dlg-confirm').showModal()
}

function switchView(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('is-active', t.dataset.view === name))
  document.querySelectorAll('.view').forEach((view) => {
    view.classList.toggle('is-active', view.id === 'view-' + name)
  })
}

/* ---------------- 设置 ---------------- */

async function loadConfig() {
  try {
    state.config = await host.getConfig()
  } catch (err) {
    toast(err.message, 'error')
  }
  renderConfigState()
  updateActions()
}

function renderConfigState() {
  const ready = state.config.configured
  $('#s-base').value = state.config.baseUrl || ''
  $('#s-model').value = state.config.model || ''
  $('#s-key').value = ''
  $('#meta-settings').textContent = ready
    ? `已配置：${state.config.model}`
    : state.config.hasKey
      ? '还没填完整：接口地址或模型名为空'
      : '模型未配置，看图出文案用不了'
  $('#ai-desc').textContent = ready
    ? '模型会先判断照片里宠物的情绪，再给 5 条能直接印上去的文案。'
    : '还没有配置模型。可以先去「设置」填接口和 Key，或者直接自己写文案。'
}

async function saveConfig() {
  const error = $('#settings-error')
  error.hidden = true
  const baseUrl = $('#s-base').value.trim()
  const model = $('#s-model').value.trim()
  const apiKey = $('#s-key').value.trim()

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
    state.config = await host.saveConfig({ baseUrl, model, apiKey })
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
    toast(`连接成功，模型：${res.model}`, 'success')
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
  drawSticker(canvas, { image: state.image, text: state.text, template: state.template })
}

function currentPet() {
  const id = $('#sel-pet').value
  if (!id) return null
  return state.pets.find((p) => String(p.id) === id) || null
}

function updateActions() {
  const hasPhoto = Boolean(state.photo)
  const ready = state.config.configured
  $('#btn-save-sticker').disabled = !hasPhoto
  $('#btn-export-240').disabled = !hasPhoto
  $('#btn-export-800').disabled = !hasPhoto
  $('#btn-analyze').disabled = !hasPhoto || !ready
  $('#btn-more').disabled = !ready || state.captions.length === 0
  $('#btn-chat').disabled = !hasPhoto || !ready
  $('#btn-pick-photo').hidden = hasPhoto
  $('#btn-pick-photo-2').hidden = !hasPhoto
  $('#meta-text').textContent = `${state.text.length} / 20`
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
  state.captions = []
  state.plans = []
  state.chatHistory = []
  state.chatProposals = []
  renderChatProposals()
  renderPlans()
  setAskHint('一句话改图：模型把这句话翻译成对文案和版式的操作')
  $('#tag-expression').hidden = true
  $('#stage-hint').textContent = `${picked.fileName}　·　${(picked.size / 1024).toFixed(0)} KB　·　原图已复制到本机`
  redraw()
  updateActions()
}

async function analyzePhoto() {
  if (!state.photo) return
  const error = $('#ai-error')
  error.hidden = true
  const button = $('#btn-analyze')
  setBusy(button, true, '看图识物中…')
  const pet = currentPet()
  try {
    const res = await host.analyzePhoto({
      dataUrl: state.photo.dataUrl,
      petName: pet ? pet.name : '',
      species: pet ? pet.species : '',
      tone: state.tone
    })
    state.expression = res.expression
    state.summary = res.summary
    state.tags = res.tags
    state.captions = res.captions
    state.plans = res.plans || []
    renderExpression()
    renderPlans()
    if (!state.text && state.plans.length) {
      state.text = state.plans[0].text
      $('#inp-text').value = state.text
      redraw()
      updateActions()
      renderPlans()
    }
    toast(`看出来是「${res.expression}」，文案已生成`, 'success')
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
  const error = $('#ai-error')
  error.hidden = true
  const button = $('#btn-more')
  setBusy(button, true, '再想…')
  const pet = currentPet()
  try {
    const res = await host.moreCaptions({
      expression: state.expression,
      existing: state.captions,
      petName: pet ? pet.name : '',
      species: pet ? pet.species : '',
      tone: state.tone
    })
    state.captions = state.captions.concat(res.captions).slice(0, 12)
    state.plans = res.plans && res.plans.length ? res.plans : state.plans
    renderPlans()
    toast(`换了 ${state.plans.length} 套文案建议`, 'success')
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  } finally {
    setBusy(button, false)
    updateActions()
  }
}

function renderExpression() {
  const tag = $('#tag-expression')
  if (!state.expression) {
    tag.hidden = true
    return
  }
  tag.textContent = state.expression
  tag.hidden = false
  $('#ai-desc').textContent = state.summary
    ? `${state.summary}${state.tags ? '　·　' + state.tags : ''}`
    : '模型看完了这张照片。'
}

function renderPlans() {
  const box = $('#plans')
  box.innerHTML = ''
  if (!state.plans.length) {
    box.appendChild(el('p', 'plans-empty', '识别之后这里会出现 3 条文案，点一条只换文案；版式自己点下面的按钮。'))
    return
  }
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
      redraw()
      updateActions()
      renderPlans()
    })
    box.appendChild(card)
  }
}

function setTemplate(template) {
  state.template = template
  document.querySelectorAll('#templates .tmpl').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.template === template)
  })
  redraw()
}

function setTone(tone) {
  state.tone = tone
  document.querySelectorAll('#tones .tmpl').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tone === tone)
  })
}

/* ---------------- 一句话改图（工具调用） ---------------- */

function templateLabel(template) {
  const btn = document.querySelector(`#templates .tmpl[data-template="${template}"]`)
  return btn ? btn.textContent : template
}

function setAskHint(text) {
  $('#chat-hint').textContent = text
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
      done.push(`版式换成「${templateLabel(args.template)}」`)
    } else if (action.tool === 'set_tone') {
      setTone(args.tone)
      done.push(`语气切到「${document.querySelector('#tones .tmpl.is-active').textContent}」`)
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
  setAskHint('正在理解这句话…')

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
    setAskHint(res.reply || '我结合照片准备了几种改法，选一套试试。')
    loadLogs()
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
    setAskHint('这句话没改成，换个说法再试')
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
      setAskHint(`已应用「${proposal.title}」，可继续告诉我想怎么微调。`)
    })
    box.appendChild(button)
  }
  box.hidden = state.chatProposals.length === 0
}

async function saveSticker() {
  if (!state.photo) return
  const button = $('#btn-save-sticker')
  setBusy(button, true, '保存中…')
  const pet = currentPet()
  try {
    const png = canvas.toDataURL('image/png')
    await host.saveSticker({
      pet_id: pet ? pet.id : null,
      photo_path: state.photo.photoPath,
      text: state.text,
      template: state.template,
      expression: state.expression,
      tags: state.tags,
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
    const png = pngAtSize(state.image, state.text, state.template, size)
    const res = await host.exportSticker({ png, fileName: `${state.text || '爪印表情'}_${size}` })
    if (res) toast(`已导出 ${size}×${size}：` + res.filePath, 'success')
  } catch (err) {
    toast(err.message, 'error')
  } finally {
    setBusy(button, false)
  }
}

function pngAtSize(image, text, template, size) {
  const out = document.createElement('canvas')
  drawSticker(out, { image, text, template, size })
  return out.toDataURL('image/png')
}

/* ---------------- 表情包库 ---------------- */

async function loadLibrary() {
  const grid = $('#sticker-grid')
  const empty = $('#empty-library')
  grid.innerHTML = ''
  empty.hidden = true
  grid.appendChild(el('p', 'loading', '正在读取…'))

  try {
    const rows = await host.listStickers({ keyword: state.keyword, petId: state.petId })
    state.stickers = rows
    renderLibrary(rows)
  } catch (err) {
    grid.innerHTML = ''
    grid.appendChild(el('p', 'loading', '读取失败，请重试'))
    toast(err.message, 'error')
  }
}

function renderLibrary(rows) {
  const grid = $('#sticker-grid')
  const empty = $('#empty-library')
  grid.innerHTML = ''

  const filtered = Boolean(state.keyword || state.petId)
  $('#meta-library').textContent = filtered ? `筛选出 ${rows.length} 张` : `共 ${rows.length} 张表情包`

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
    state.detailTemplate = row.template
    $('#detail-img').src = fileUrl(row.file_path)
    $('#detail-text').value = row.text || ''
    $('#detail-error').hidden = true
    document.querySelectorAll('#detail-templates .tmpl').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.template === row.template)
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
      template: state.detailTemplate
    })
    const png = hiddenCanvas.toDataURL('image/png')
    const updated = await host.updateSticker(row.id, {
      text: $('#detail-text').value.trim(),
      template: state.detailTemplate,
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
    const png = pngAtSize(image, text, state.detailTemplate, size)
    const res = await host.exportSticker({ png, fileName: `${text || '爪印表情'}_${size}` })
    if (res) toast(`已导出 ${size}×${size}：` + res.filePath, 'success')
  } catch (err) {
    error.textContent = err.message
    error.hidden = false
  } finally {
    setBusy(button, false)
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
  $('#meta-pet').textContent = state.pets.length ? '选一个档案，表情包会按宠物归档' : '还没有宠物档案'
}

function renderPetSelects() {
  const select = $('#sel-pet')
  const filter = $('#filter-pet')
  const current = select.value
  const currentFilter = filter.value

  select.innerHTML = ''
  select.appendChild(el('option', null, '不指定宠物')).value = ''
  filter.innerHTML = ''
  filter.appendChild(el('option', null, '全部宠物')).value = ''

  for (const pet of state.pets) {
    const label = `${pet.name}（${pet.species}）`
    const opt = el('option', null, label)
    opt.value = String(pet.id)
    select.appendChild(opt)
    const opt2 = el('option', null, label)
    opt2.value = String(pet.id)
    filter.appendChild(opt2)
  }
  if (current) select.value = current
  filter.value = currentFilter || state.petId || ''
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
  const name = input.value.trim()
  if (!name) {
    toast('先填一个宠物名字', 'error')
    input.focus()
    return
  }
  const button = $('#btn-add-pet')
  setBusy(button, true, '添加中…')
  try {
    const pet = await host.createPet(name, $('#pet-species').value)
    input.value = ''
    toast(`已添加「${pet.name}」`, 'success')
    await loadPets()
    $('#sel-pet').value = String(pet.id)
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

  document.querySelectorAll('#tones .tmpl').forEach((btn) => {
    btn.addEventListener('click', () => setTone(btn.dataset.tone))
  })

  $('#btn-chat').addEventListener('click', sendChat)
  $('#inp-chat').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendChat()
  })

  $('#inp-text').addEventListener('input', (e) => {
    state.text = e.target.value.trim()
    $('#meta-text').textContent = `${e.target.value.length} / 20`
    redraw()
  })

  document.querySelectorAll('#templates .tmpl').forEach((btn) => {
    btn.addEventListener('click', () => setTemplate(btn.dataset.template))
  })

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

  $('#btn-go-studio').addEventListener('click', () => switchView('studio'))
  $('#btn-empty-studio').addEventListener('click', () => switchView('studio'))

  $('#btn-add-pet').addEventListener('click', addPet)
  $('#pet-name').addEventListener('keydown', (e) => {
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
  redraw()
  renderPlans()
  await loadPets()
  await loadConfig()
  await loadLibrary()
  await loadLogs()
  updateActions()
}

init()
