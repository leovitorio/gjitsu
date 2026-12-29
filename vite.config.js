import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Pasta em que o site é servido. No GitHub Pages sem domínio próprio é
  // '/gjitsu/'; com domínio próprio (e em desenvolvimento) é a raiz.
  base: process.env.BASE_PATH || '/',
  plugins: [react()],
  server: {
    port: 5173,
    open: true,
    // escuta na rede local também: um link de convite gerado pelo endereço
    // "Network" que o Vite mostra abre no celular da mesma rede Wi-Fi
    host: true,
  },
})
