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
import { adiantar } from './lib/telas'
import { guardarArquivos } from './lib/arquivos'
import './styles/global.css'

// a tela que vai abrir já começa a vir, sem esperar o app montar
const caminho = window.location.pathname.slice(import.meta.env.BASE_URL.length - 1) || '/'
const primeira = adiantar(caminho === '/' && !localStorage.getItem('gjiu.auth') ? '/sobre' : caminho)
guardarArquivos()

document.documentElement.dataset.theme = localStorage.getItem('gjiu.tema') || 'dark'

const montar = () => createRoot(document.getElementById('root')).render(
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

// o app já aparece com a tela dentro; se ela demorar, o menu vem na frente
Promise.race([primeira, new Promise((ok) => setTimeout(ok, 500))]).then(montar)
