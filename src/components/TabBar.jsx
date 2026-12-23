import { useState } from 'react'
import { HomeIcon, Layers, SlidersHorizontal, Trophy, Users } from '../ui/icons.js'
import { navigate } from '../lib/router.js'
import { buzz } from '../fx/index.js'
import QuickSettings from './QuickSettings.jsx'

const TABS = [
  { id: 'home', label: 'Home', icon: HomeIcon, route: { type: 'home' } },
  { id: 'games', label: 'Games', icon: Layers, route: { type: 'games' } },
  { id: 'people', label: 'People', icon: Users, route: { type: 'people' } },
  { id: 'leaderboard', label: 'Leaders', icon: Trophy, route: { type: 'leaderboard' } },
]

/**
 * Persistent bottom navigation for the scorebook pages. Each top-level page
 * renders it with its own `active` tab; in-game screens leave it out so the
 * thumb zone stays free for scoring.
 */
export default function TabBar({ active = 'home', onNavigate = navigate, onOpenSettings }) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const openSettings = onOpenSettings ?? (() => setSettingsOpen(true))

  return (
    <>
      <nav className="tabbar" aria-label="Scorebook pages">
        <div className="tabbar-inner">
          {TABS.map((tab) => {
            const Icon = tab.icon
            const selected = tab.id === active
            return (
              <button
                key={tab.id}
                type="button"
                className={`tabbar-tab${selected ? ' active' : ''}`}
                aria-current={selected ? 'page' : undefined}
                onClick={() => {
                  buzz('tap')
                  if (!selected) onNavigate(tab.route)
                }}
              >
                <span className="tabbar-pill" aria-hidden="true" />
                <Icon size={21} strokeWidth={selected ? 2.25 : 1.85} aria-hidden="true" />
                <span className="tabbar-label">{tab.label}</span>
              </button>
            )
          })}
          <button type="button" className="tabbar-tab tabbar-settings" onClick={openSettings} aria-label="Table settings">
            <SlidersHorizontal size={20} aria-hidden="true" />
            <span className="tabbar-label">Settings</span>
          </button>
        </div>
      </nav>
      {settingsOpen && <QuickSettings onClose={() => setSettingsOpen(false)} />}
    </>
  )
}
