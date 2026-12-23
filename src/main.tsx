import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)

// The studio also works without a network. A browser that refuses simply keeps needing one.
if (import.meta.env.PROD) navigator.serviceWorker?.register('./sw.js').catch(() => {})
