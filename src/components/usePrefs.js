import { useSyncExternalStore } from 'react'
import { getPrefs, setPrefs, subscribePrefs } from '../fx/prefs.js'

function subscribe(listener) {
  const unsubscribe = subscribePrefs(listener)
  return () => { unsubscribe() }
}

/** Live view of the module-level prefs store, re-rendering on every change. */
export function usePrefs() {
  const prefs = useSyncExternalStore(subscribe, getPrefs, getPrefs)
  return [prefs, setPrefs]
}

/** Remembers the last audible sound mode so the header mute button can restore it. */
let lastAudibleSound = 'moments'

export function toggleSound() {
  const current = getPrefs().sound
  if (current === 'off') {
    setPrefs({ sound: lastAudibleSound || 'moments' })
  } else {
    lastAudibleSound = current
    setPrefs({ sound: 'off' })
  }
}
