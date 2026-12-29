/*
 * O endereço que vai no link de convite.
 *
 * `window.location.origin` é o endereço de quem GEROU o link — em
 * desenvolvimento, `http://localhost:5173`, que só abre naquele computador.
 * Quem recebe o link no celular não chega a lugar nenhum. Por isso o endereço
 * público do app vem do .env (VITE_APP_URL) quando existir; sem ele, cai no
 * endereço atual e a tela avisa se esse endereço for local.
 */
const BASE = (import.meta.env.VITE_APP_URL || window.location.origin + import.meta.env.BASE_URL).replace(/\/+$/, '')

export const linkConvite = (token) => `${BASE}/entrar/${token}`

/** Verdadeiro quando o link só abriria neste computador. */
export const linkSoLocal = (() => {
  try {
    const { hostname } = new URL(BASE)
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname.endsWith('.local')
  } catch {
    return false
  }
})()

export const enderecoBase = BASE

/**
 * Copia um texto e responde se deu certo.
 *
 * `navigator.clipboard` não existe fora de HTTPS (o app aberto pelo IP da rede,
 * `http://192.168…`) e o Safari recusa a cópia feita depois de um `await`.
 * O caminho antigo — selecionar um campo e `execCommand('copy')` — cobre os
 * dois casos. Quem chama mostra o link para cópia manual se ainda assim falhar.
 */
export async function copiarTexto(texto) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(texto)
      return true
    }
  } catch {
    // segue para o caminho antigo
  }

  try {
    const campo = document.createElement('textarea')
    campo.value = texto
    campo.setAttribute('readonly', '')
    campo.style.position = 'fixed'
    campo.style.opacity = '0'
    document.body.appendChild(campo)
    campo.select()
    const ok = document.execCommand('copy')
    campo.remove()
    return ok
  } catch {
    return false
  }
}
