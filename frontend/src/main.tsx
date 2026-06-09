import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { LiveHerActivityProvider } from './context/LiveHerActivityContext'
import { WorkspaceProvider } from './context/WorkspaceContext'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkspaceProvider>
      <LiveHerActivityProvider>
        <App />
      </LiveHerActivityProvider>
    </WorkspaceProvider>
  </StrictMode>,
)
