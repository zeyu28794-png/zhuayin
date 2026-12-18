// 表情包画布合成：正方形裁切 + 文案排版（代码决定版式，模型只决定文案内容）
// 尺寸按 1000 为基准等比缩放：微信表情 240、大图 800、预览 1000
const BASE_SIZE = 1000

// 字体预设：默认 / 圆润 / 宋体 / 黑体粗 / 等宽，全部为系统内置字体，无需联网加载。
const FONTS = {
  default: { label: '默认黑体', stack: '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif', weight: 'bold' },
  round: { label: '圆润', stack: '"Microsoft YaHei UI", "PingFang SC", "Segoe UI", sans-serif', weight: 'bold' },
  serif: { label: '宋体', stack: 'SimSun, "Songti SC", "Noto Serif CJK SC", serif', weight: 'bold' },
  heavy: { label: '超粗黑', stack: '"Arial Black", "Microsoft YaHei", "PingFang SC", sans-serif', weight: '900' },
  mono: { label: '等宽', stack: 'Consolas, "Courier New", monospace', weight: 'bold' }
}

// 边框预设：none 仅文字描边；其余在照片外圈画一圈贴纸边框，并调整文字描边配色。
const BORDERS = {
  none: { label: '无边框', frame: null, stroke: '#1B1512', text: '#FFFFFF' },
  white: { label: '白描边', frame: null, stroke: '#FFFFFF', text: '#241F1A' },
  ink: { label: '黑描边', frame: null, stroke: '#1B1512', text: '#FFFFFF' },
  cream: { label: '奶油框', frame: '#FFF7EA', stroke: '#4A3528', text: '#FFFFFF' },
  mint: { label: '薄荷框', frame: '#DCEBE2', stroke: '#264A3E', text: '#FFFFFF' },
  coral: { label: '珊瑚框', frame: '#FBE2D6', stroke: '#7A3624', text: '#FFFFFF' }
}

function fontOf(name) {
  return FONTS[name] || FONTS.default
}

function borderOf(name) {
  return BORDERS[name] || BORDERS.none
}

function drawCover(ctx, image, size) {
  const ratio = Math.max(size / image.naturalWidth, size / image.naturalHeight)
  const w = image.naturalWidth * ratio
  const h = image.naturalHeight * ratio
  ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h)
}

function fitFontSize(ctx, text, maxWidth, start, min, font) {
  let size = start
  const step = Math.max(1, Math.round(start / 29))
  while (size > min) {
    ctx.font = `${font.weight} ${size}px ${font.stack}`
    if (ctx.measureText(text).width <= maxWidth) break
    size -= step
  }
  return size
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

function drawSticker(canvas, options) {
  const size = Math.round(options.size || BASE_SIZE)
  const k = size / BASE_SIZE
  const ctx = canvas.getContext('2d')
  const font = fontOf(options.font)
  const border = borderOf(options.border)
  canvas.width = size
  canvas.height = size

  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = '#EFE9E1'
  ctx.fillRect(0, 0, size, size)

  if (!options.image) {
    ctx.fillStyle = '#B4A89B'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `${font.weight} ${42 * k}px ${font.stack}`
    ctx.fillText('选一张照片开始', size / 2, size / 2)
    return
  }

  drawCover(ctx, options.image, size)

  // 贴纸边框：在照片内缘画一圈色带，四角圆润，plain 版式也可见。
  if (border.frame) {
    const inset = 34 * k
    const frameWidth = 26 * k
    ctx.save()
    ctx.strokeStyle = border.frame
    ctx.lineWidth = frameWidth
    roundRect(ctx, inset, inset, size - inset * 2, size - inset * 2, 38 * k)
    ctx.stroke()
    // 细描边让浅色边框在浅色照片上也清晰
    ctx.strokeStyle = border.stroke
    ctx.lineWidth = 4 * k
    roundRect(ctx, inset + frameWidth / 2, inset + frameWidth / 2, size - (inset + frameWidth / 2) * 2, size - (inset + frameWidth / 2) * 2, 30 * k)
    ctx.stroke()
    ctx.restore()
  }

  const label = String(options.text || '').trim()
  // 「中间黑条」版式已移除；历史存 band 的作品按底部字幕渲染，不再挡住宠物脸。
  const rawTemplate = options.template || 'bottom'
  const template = rawTemplate === 'band' ? 'bottom' : rawTemplate
  if (!label || template === 'plain') return

  const margin = (border.frame ? 96 : 80) * k
  const maxWidth = size - margin * 2
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  const fontSize = fitFontSize(ctx, label, maxWidth, 116 * k, 44 * k, font)
  ctx.font = `${font.weight} ${fontSize}px ${font.stack}`

  let centerY
  if (template === 'top') centerY = margin + fontSize * 0.5
  else centerY = size - margin - fontSize * 0.5

  ctx.lineWidth = Math.max(9 * k, fontSize * 0.17)
  ctx.strokeStyle = border.stroke
  ctx.strokeText(label, size / 2, centerY)
  ctx.fillStyle = border.text
  ctx.fillText(label, size / 2, centerY)
}

// 拼版布局：张数少时不铺满 3×3，1 张就是 1×1，避免预览里出现大片空格。
// 渲染层与点击换算共用这个公式，保证格子位置一致。
function sheetLayout(count) {
  const n = Math.max(1, Math.min(12, Number(count) || 1))
  const cols = n <= 2 ? n : 3
  const rows = Math.ceil(n / cols)
  return { count: n, cols, rows, total: cols * rows }
}

// 拼版：把同尺寸 PNG data URL 拼成一张大图，用于预览与导出。
// items: [{ dataUrl, text }]；返回的 rows / cols 供调用方把鼠标点击换算成第几张。
async function drawContactSheet(canvas, items, tileSize) {
  const cell = Math.round(tileSize || 320)
  const { cols, rows, total } = sheetLayout((items || []).length)
  const ctx = canvas.getContext('2d')
  canvas.width = cell * cols
  canvas.height = cell * rows
  ctx.fillStyle = '#F6F1E9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const images = await Promise.all((items || []).slice(0, total).map((item) => {
    return new Promise((resolve) => {
      const img = new Image()
      img.onload = () => resolve(img)
      img.onerror = () => resolve(null)
      img.src = String(item && item.dataUrl ? item.dataUrl : '')
    })
  }))

  for (let i = 0; i < total; i += 1) {
    const x = (i % cols) * cell
    const y = Math.floor(i / cols) * cell
    const img = images[i]
    if (img) ctx.drawImage(img, x + 2, y + 2, cell - 4, cell - 4)
    else {
      ctx.strokeStyle = '#D9CFC2'
      ctx.lineWidth = 2
      ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4)
    }
  }
  return { width: canvas.width, height: canvas.height, rows, cols, cell }
}
