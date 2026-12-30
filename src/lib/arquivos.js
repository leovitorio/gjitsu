/**
 * Liga o service worker (public/sw.js), que guarda os arquivos do app no
 * aparelho: da segunda vez em diante o GJITSU abre sem baixar tudo de novo.
 *
 * Espera a página terminar de abrir, para não disputar a rede com ela.
 */
export function guardarArquivos() {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  const ligar = async () => {
    try {
      const base = import.meta.env.BASE_URL
      const reg = await navigator.serviceWorker.register(`${base}sw.js`, { scope: base })
      const contar = () => {
        const arquivos = performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/assets/'))
        ;(reg.active ?? navigator.serviceWorker.controller)?.postMessage({ tipo: 'gjiu:guardar', arquivos })
      }
      await navigator.serviceWorker.ready
      setTimeout(contar, 4000)
    } catch { /* navegação privada, navegador antigo: o app segue vindo da rede */ }
  }
  if (document.readyState === 'complete') ligar()
  else window.addEventListener('load', ligar, { once: true })
}
