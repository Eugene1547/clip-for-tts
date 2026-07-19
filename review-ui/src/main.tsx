import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@astryxdesign/core/reset.css'
import '@astryxdesign/core/astryx.css'
import '@astryxdesign/theme-neutral/theme.css'
import './astryx-overrides.css'
import { ToastViewport } from '@astryxdesign/core/Toast'
import App from './App'
import './app.css'
import { AppTheme, storedMode } from './theme'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppTheme mode={storedMode()}>
      <ToastViewport>
        <App />
      </ToastViewport>
    </AppTheme>
  </StrictMode>,
)
