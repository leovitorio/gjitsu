import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import { AuthProvider } from './lib/auth'
import { AcademiaProvider } from './lib/academia'
import { ToastProvider } from './lib/toast'
import { ConfirmProvider } from './lib/confirm'
import InstalarApp from './components/InstalarApp'
import FotoAmpliada from './components/FotoAmpliada'
import './styles/global.css'

document.documentElement.dataset.theme = localStorage.getItem('gjiu.tema') || 'dark'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <ToastProvider>
        <ConfirmProvider>
          <AuthProvider>
            <AcademiaProvider>
              <App />
              {/* fora das rotas: vale nas páginas públicas e dentro do app */}
              <InstalarApp />
              <FotoAmpliada />
            </AcademiaProvider>
          </AuthProvider>
        </ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
)
