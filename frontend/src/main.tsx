import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// BootstrapはCDNではなくnpm依存から同梱する（issue #739）
import 'bootstrap/dist/css/bootstrap.min.css'
// M PLUS Rounded 1cはGoogle Fonts CDNではなく@fontsourceで同梱する（issue #925）
import '@fontsource/m-plus-rounded-1c/400.css'
import '@fontsource/m-plus-rounded-1c/700.css'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './components/ErrorBoundary.jsx' // symlink

import { API_BASE_URL } from './api.ts'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary reportUrl={`${API_BASE_URL}/report-client-error`}>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
