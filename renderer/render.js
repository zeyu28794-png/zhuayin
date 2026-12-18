// 表情包画布合成：正方形裁切 + 文案排版（代码决定版式，模型只决定文案内容）
// 尺寸按 1000 为基准等比缩放：微信表情 240、大图 800、预览 1000
const BASE_SIZE = 1000
const FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Segoe UI", sans-serif'

function drawCover(ctx, image, size) {
  const ratio = Math.max(size / image.naturalWidth, size / image.naturalHeight)
  const w = image.naturalWidth * ratio
  const h = image.naturalHeight * ratio
  ctx.drawImage(image, (size - w) / 2, (size - h) / 2, w, h)
}

function fitFontSize(ctx, text, maxWidth, start, min) {
  let size = start
  const step = Math.max(1, Math.round(start / 29))
  while (size > min) {
    ctx.font = `bold ${size}px ${FONT_STACK}`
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
  canvas.width = size
  canvas.height = size

  ctx.clearRect(0, 0, size, size)
  ctx.fillStyle = '#EFE9E1'
  ctx.fillRect(0, 0, size, size)

  if (!options.image) {
    ctx.fillStyle = '#B4A89B'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `bold ${42 * k}px ${FONT_STACK}`
    ctx.fillText('选一张照片开始', size / 2, size / 2)
    return
  }

  drawCover(ctx, options.image, size)

  const label = String(options.text || '').trim()
  const template = options.template || 'bottom'
  if (!label || template === 'plain') return

  const margin = 80 * k
  const maxWidth = size - margin * 2
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2

  const fontSize = fitFontSize(ctx, label, maxWidth, 116 * k, 44 * k)
  ctx.font = `bold ${fontSize}px ${FONT_STACK}`

  let centerY
  if (template === 'top') centerY = margin + fontSize * 0.5
  else if (template === 'band') centerY = size / 2
  else centerY = size - margin - fontSize * 0.5

  if (template === 'band') {
    const bandHeight = fontSize * 1.9
    ctx.fillStyle = 'rgba(24, 18, 14, 0.68)'
    roundRect(ctx, margin * 0.45, centerY - bandHeight / 2, size - margin * 0.9, bandHeight, 26 * k)
    ctx.fill()
    ctx.fillStyle = '#FFF7EA'
    ctx.fillText(label, size / 2, centerY)
    return
  }

  ctx.lineWidth = Math.max(9 * k, fontSize * 0.17)
  ctx.strokeStyle = '#1B1512'
  ctx.strokeText(label, size / 2, centerY)
  ctx.fillStyle = '#FFFFFF'
  ctx.fillText(label, size / 2, centerY)
}
