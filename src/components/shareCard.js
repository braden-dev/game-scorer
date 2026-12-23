/**
 * Renders a 1080×1350 result card with <canvas> and shares it via the Web
 * Share API, falling back to a download, then to sharing plain text.
 */
import { playerToken } from '../lib/util.js'

const W = 1080
const H = 1350

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function initialsOf(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts.at(-1)[0]).toUpperCase()
}

function crown(ctx, cx, cy, size, color) {
  ctx.save()
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.moveTo(cx - size, cy + size * 0.55)
  ctx.lineTo(cx - size * 1.05, cy - size * 0.65)
  ctx.lineTo(cx - size * 0.45, cy - size * 0.1)
  ctx.lineTo(cx, cy - size * 0.9)
  ctx.lineTo(cx + size * 0.45, cy - size * 0.1)
  ctx.lineTo(cx + size * 1.05, cy - size * 0.65)
  ctx.lineTo(cx + size, cy + size * 0.55)
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

/** @returns {Promise<Blob|null>} */
export async function renderResultCard({ title, winnerLabel, standings, accent = '#F0743A', subtitle = '', dateLabel = '' }) {
  if (typeof document === 'undefined') return null
  try {
    await document.fonts?.ready
  } catch {
    // Fonts are a nicety.
  }
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return null

  const display = '"Fraunces Variable", Georgia, serif'
  const ui = '"Rubik Variable", system-ui, sans-serif'

  // Walnut table with an accent glow.
  ctx.fillStyle = '#15110E'
  ctx.fillRect(0, 0, W, H)
  const glow = ctx.createRadialGradient(W / 2, 120, 40, W / 2, 120, 900)
  glow.addColorStop(0, `${accent}55`)
  glow.addColorStop(1, '#15110E00')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, W, H)

  // Felt mat.
  roundRect(ctx, 60, 300, W - 120, H - 400, 48)
  ctx.fillStyle = '#12271F'
  ctx.fill()
  ctx.lineWidth = 4
  ctx.strokeStyle = '#1C3A2E'
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.fillStyle = '#CDBEA9'
  ctx.font = `600 34px ${ui}`
  ctx.fillText(String(title || 'Game Scorer').toUpperCase(), W / 2, 110)
  ctx.fillStyle = '#F3E9DA'
  ctx.font = `700 92px ${display}`
  ctx.fillText(winnerLabel, W / 2, 210, W - 120)
  if (subtitle) {
    ctx.fillStyle = '#A8977F'
    ctx.font = `500 32px ${ui}`
    ctx.fillText(subtitle, W / 2, 262)
  }

  const rows = standings.slice(0, 8)
  const rowH = Math.min(104, (H - 520) / Math.max(rows.length, 1))
  rows.forEach((row, i) => {
    const y = 360 + i * rowH
    const token = playerToken(row.player.id, row.index)
    const winner = row.rank === 1
    roundRect(ctx, 100, y, W - 200, rowH - 16, 24)
    ctx.fillStyle = winner ? '#2C2418' : '#221B16'
    ctx.fill()
    if (winner) {
      ctx.lineWidth = 3
      ctx.strokeStyle = '#E2B04A'
      ctx.stroke()
    }
    const cy = y + (rowH - 16) / 2
    ctx.textAlign = 'left'
    ctx.fillStyle = winner ? '#E2B04A' : '#A8977F'
    ctx.font = `700 34px ${ui}`
    ctx.fillText(String(row.rank), 136, cy + 12)
    ctx.beginPath()
    ctx.arc(226, cy, 30, 0, Math.PI * 2)
    ctx.fillStyle = token.color
    ctx.fill()
    ctx.fillStyle = '#1A120B'
    ctx.textAlign = 'center'
    ctx.font = `700 24px ${ui}`
    ctx.fillText(initialsOf(row.player.name), 226, cy + 9)
    if (winner) crown(ctx, 226, cy - 46, 18, '#E2B04A')
    ctx.textAlign = 'left'
    ctx.fillStyle = '#F3E9DA'
    ctx.font = `600 40px ${ui}`
    ctx.fillText(row.player.name, 280, cy + 14, 460)
    ctx.textAlign = 'right'
    ctx.font = `700 46px ${ui}`
    ctx.fillText(Number(row.total).toLocaleString(), W - 136, cy + 16)
  })

  ctx.textAlign = 'center'
  ctx.fillStyle = '#A8977F'
  ctx.font = `500 28px ${ui}`
  ctx.fillText([dateLabel, 'Scored with Game Scorer'].filter(Boolean).join(' · '), W / 2, H - 46)

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'))
}

export function resultText({ title, winnerLabel, standings }) {
  const lines = standings.map((row) => `${row.rank}. ${row.player.name} — ${Number(row.total).toLocaleString()}`)
  return `${title}: ${winnerLabel}\n${lines.join('\n')}`
}

/** @returns {Promise<'shared'|'downloaded'|'copied'|'cancelled'|'failed'>} */
export async function shareResult(data) {
  const text = resultText(data)
  const nav = globalThis.navigator
  let blob = null
  try {
    blob = await renderResultCard(data)
  } catch {
    blob = null
  }
  const fileName = `${String(data.title || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-result.png`
  if (blob && typeof File === 'function') {
    const file = new File([blob], fileName, { type: 'image/png' })
    if (nav?.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], title: data.title, text })
        return 'shared'
      } catch (error) {
        if (error?.name === 'AbortError') return 'cancelled'
      }
    }
    try {
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
      return 'downloaded'
    } catch {
      // Fall through to text.
    }
  }
  if (nav?.share) {
    try {
      await nav.share({ title: data.title, text })
      return 'shared'
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    await nav?.clipboard?.writeText(text)
    return 'copied'
  } catch {
    return 'failed'
  }
}
