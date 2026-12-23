/**
 * Synthesized Web Audio sound effects (0 KB of audio assets, works offline).
 * Lazily initializes AudioContext on first gesture and respects `prefs.sound`.
 */

import { getPrefs } from './prefs.js'

const MOMENT_SOUNDS = new Set(['bank', 'womp', 'hot', 'slam', 'ting', 'fanfare', 'knock'])

let audioCtx = null
let noiseBuffer = null

function ensureContext() {
  if (typeof globalThis.window === 'undefined') return null
  const Ctor = globalThis.window.AudioContext || globalThis.window.webkitAudioContext
  if (!Ctor) return null
  if (!audioCtx) {
    try {
      audioCtx = new Ctor()
      if (globalThis.navigator?.audioSession) {
        try {
          globalThis.navigator.audioSession.type = 'ambient'
        } catch {
          // Ignore unsupported audioSession
        }
      }
    } catch {
      return null
    }
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume?.().catch(() => {})
  }
  return audioCtx
}

function getNoiseBuffer(ctx) {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer
  const length = ctx.sampleRate
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1
  noiseBuffer = buffer
  return buffer
}

function tone(ctx, freq, { type = 'triangle', start = 0, duration = 0.12, gain = 0.25, endFreq = null } = {}) {
  const now = ctx.currentTime + start
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(freq, now)
  if (endFreq !== null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration)
  amp.gain.setValueAtTime(0.0001, now)
  amp.gain.linearRampToValueAtTime(gain, now + 0.008)
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration)
  osc.connect(amp)
  amp.connect(ctx.destination)
  osc.start(now)
  osc.stop(now + duration + 0.02)
}

function noiseBurst(ctx, { duration = 0.03, filterType = 'bandpass', freq = 2200, q = 2, gain = 0.2, start = 0 } = {}) {
  const now = ctx.currentTime + start
  const src = ctx.createBufferSource()
  src.buffer = getNoiseBuffer(ctx)
  const filter = ctx.createBiquadFilter()
  filter.type = filterType
  filter.frequency.setValueAtTime(freq, now)
  filter.Q.setValueAtTime(q, now)
  const amp = ctx.createGain()
  amp.gain.setValueAtTime(gain, now)
  amp.gain.exponentialRampToValueAtTime(0.0001, now + duration)
  src.connect(filter)
  filter.connect(amp)
  amp.connect(ctx.destination)
  src.start(now)
  src.stop(now + duration + 0.01)
}

export function playSound(name) {
  const mode = getPrefs().sound
  if (mode === 'off') return
  if (mode === 'moments' && !MOMENT_SOUNDS.has(name)) return

  const ctx = ensureContext()
  if (!ctx) return

  const detune = 0.92 + Math.random() * 0.16

  switch (name) {
    case 'clack':
      noiseBurst(ctx, { duration: 0.032, filterType: 'bandpass', freq: 2200 * detune, q: 2.5, gain: 0.22 })
      break
    case 'flick':
      noiseBurst(ctx, { duration: 0.02, filterType: 'highpass', freq: 3400 * detune, q: 1, gain: 0.14 })
      break
    case 'tick':
      tone(ctx, 880 * detune, { type: 'sine', duration: 0.028, gain: 0.08 })
      break
    case 'knock':
      tone(ctx, 190, { type: 'sine', duration: 0.07, gain: 0.18, endFreq: 110 })
      break
    case 'bank':
      tone(ctx, 523.25, { type: 'triangle', start: 0, duration: 0.1, gain: 0.2 })
      tone(ctx, 659.25, { type: 'triangle', start: 0.055, duration: 0.15, gain: 0.22 })
      break
    case 'ting':
      tone(ctx, 1174.66, { type: 'sine', start: 0, duration: 0.22, gain: 0.18 })
      tone(ctx, 1760, { type: 'sine', start: 0.02, duration: 0.26, gain: 0.1 })
      break
    case 'hot':
      tone(ctx, 523.25, { type: 'triangle', start: 0, duration: 0.09, gain: 0.22 })
      tone(ctx, 659.25, { type: 'triangle', start: 0.06, duration: 0.09, gain: 0.22 })
      tone(ctx, 783.99, { type: 'triangle', start: 0.12, duration: 0.16, gain: 0.24 })
      noiseBurst(ctx, { start: 0.06, duration: 0.16, filterType: 'bandpass', freq: 1400, q: 1.2, gain: 0.12 })
      break
    case 'womp':
      tone(ctx, 220, { type: 'sawtooth', start: 0, duration: 0.36, gain: 0.12, endFreq: 110 })
      break
    case 'slam':
      tone(ctx, 85, { type: 'sine', start: 0, duration: 0.2, gain: 0.35, endFreq: 42 })
      noiseBurst(ctx, { duration: 0.07, filterType: 'lowpass', freq: 900, q: 1, gain: 0.25 })
      break
    case 'fanfare':
      tone(ctx, 523.25, { type: 'triangle', start: 0, duration: 0.14, gain: 0.22 })
      tone(ctx, 659.25, { type: 'triangle', start: 0.11, duration: 0.14, gain: 0.22 })
      tone(ctx, 783.99, { type: 'triangle', start: 0.22, duration: 0.16, gain: 0.24 })
      tone(ctx, 1046.5, { type: 'triangle', start: 0.34, duration: 0.42, gain: 0.28 })
      noiseBurst(ctx, { start: 0.34, duration: 0.28, filterType: 'highpass', freq: 4200, q: 1, gain: 0.06 })
      break
    default:
      break
  }
}
