import { buzz, playSound } from '../fx/index.js'
import { ALargeSmall, Monitor, Moon, Sun, Vibrate, VibrateOff, Volume2, VolumeX, Sparkles, Bell } from 'lucide-react'
import Odometer from '../ui/Odometer.jsx'
import Modal from './Modal.jsx'
import { Segmented } from './fields.jsx'
import { usePrefs } from './usePrefs.js'

const THEME_OPTIONS = [
  { value: 'night', label: 'Night Table', icon: Moon },
  { value: 'scorepad', label: 'Scorepad', icon: Sun },
  { value: 'system', label: 'System', icon: Monitor },
]
const SOUND_OPTIONS = [
  { value: 'moments', label: 'Moments', icon: Bell },
  { value: 'all', label: 'All', icon: Volume2 },
  { value: 'off', label: 'Off', icon: VolumeX },
]
const HAPTIC_OPTIONS = [
  { value: true, label: 'On', icon: Vibrate },
  { value: false, label: 'Off', icon: VibrateOff },
]
const MOTION_OPTIONS = [
  { value: 'system', label: 'System', icon: Monitor },
  { value: 'reduced', label: 'Reduced' },
  { value: 'full', label: 'Full', icon: Sparkles },
]
const SIZE_OPTIONS = [
  { value: false, label: 'Standard' },
  { value: true, label: '1.25×', icon: ALargeSmall },
]

function Row({ title, hint, children }) {
  return (
    <section className="qs-row">
      <div className="qs-row-head">
        <h3>{title}</h3>
        {hint && <p>{hint}</p>}
      </div>
      {children}
    </section>
  )
}

/** Theme, sound, haptics, motion, and big-number legibility in one sheet. */
export default function QuickSettings({ onClose }) {
  const [prefs, setPrefs] = usePrefs()

  const update = (patch, sound = 'tick') => {
    const next = setPrefs(patch)
    if (next.sound !== 'off') playSound(sound)
    buzz('snap')
  }

  return (
    <Modal title="Table settings" subtitle="Saved on this device" onClose={onClose} className="quick-settings">
      <Row title="Theme" hint="Night Table is a dark felt mat; Scorepad is warm ruled paper.">
        <Segmented label="Theme" value={prefs.theme} options={THEME_OPTIONS} onChange={(theme) => update({ theme })} />
      </Row>
      <Row title="Sound" hint="Moments plays only for banks, busts, Blitz calls, and wins.">
        <Segmented
          label="Sound"
          value={prefs.sound}
          options={SOUND_OPTIONS}
          onChange={(sound) => {
            setPrefs({ sound })
            if (sound !== 'off') playSound(sound === 'all' ? 'ting' : 'bank')
          }}
        />
      </Row>
      <Row title="Haptics" hint="A light buzz on taps where your phone supports it.">
        <Segmented
          label="Haptics"
          value={prefs.haptics}
          options={HAPTIC_OPTIONS}
          onChange={(haptics) => {
            setPrefs({ haptics })
            if (haptics) buzz('crown')
          }}
        />
      </Row>
      <Row title="Motion" hint="System follows your device's reduce-motion setting.">
        <Segmented label="Motion" value={prefs.motion} options={MOTION_OPTIONS} onChange={(motion) => update({ motion })} />
      </Row>
      <Row title="Big numbers" hint="Scores at 1.25× for reading across the table.">
        <Segmented label="Big numbers" value={prefs.bigNumbers} options={SIZE_OPTIONS} onChange={(bigNumbers) => update({ bigNumbers })} />
        <div className="qs-preview felt-mat" aria-hidden="true">
          <span>Preview</span>
          <Odometer value={10250} className="qs-preview-score" />
        </div>
      </Row>
    </Modal>
  )
}
