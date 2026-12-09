import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/instrument-sans'
import './brand.css'
import Root from './Root'
import { initAnalytics } from './analytics'
import { captureReferral } from './growth'
import { initTheme } from './themeMode'

initTheme()
initAnalytics()
captureReferral()
createRoot(document.getElementById('root')!).render(<StrictMode><Root /></StrictMode>)
