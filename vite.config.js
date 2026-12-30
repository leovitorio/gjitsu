import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  // Pasta em que o site é servido. No GitHub Pages sem domínio próprio é
  // '/gjitsu/'; com domínio próprio (e em desenvolvimento) é a raiz.
  base: process.env.BASE_PATH || '/',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // as bibliotecas ficam em arquivos próprios: publicar uma mudança do app
        // não faz o celular baixar de novo o que não mudou
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (/node_modules\/(react|react-dom|scheduler|react-router|react-router-dom|cookie|set-cookie-parser)\//.test(id)) return 'react'
          if (/node_modules\/(@supabase|iceberg-js|tslib)\//.test(id)) return 'supabase'
          return undefined
        },
      },
    },
  },
  server: {
    port: 5173,
    open: true,
    // escuta na rede local também: um link de convite gerado pelo endereço
    // "Network" que o Vite mostra abre no celular da mesma rede Wi-Fi
    host: true,
  },
})
