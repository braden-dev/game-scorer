import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import { applyPrefsToDocument } from './fx/prefs.js'
import './styles/tokens.css'
import './styles/fonts.css'
import './styles/base.css'
import './styles/shell.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/home.css'
import './styles/gameview.css'
import './styles/sheet.css'
import './styles/calculators.css'
import './styles/stats.css'
import './styles/games.css'
import './styles/live.css'
import './styles/virtual-farkle.css'

applyPrefsToDocument()

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
