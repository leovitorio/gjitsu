import { useCallback, useEffect, useRef } from 'react'

/*
 * O lado das telas no tempo real: cada uma diz de que tabelas depende e o que
 * fazer quando mudarem. Quem ouve o servidor é components/AoVivo.jsx.
 */

export const EVENTO = 'gjiu:mudou'

/** Recarrega quando mudar uma destas tabelas. Quem volta ao app depois de um tempo recarrega sempre. */
export function useAoVivo(recarregar, tabelas) {
  const fn = useRef(recarregar)
  fn.current = recarregar
  const lista = tabelas.join(',')

  useEffect(() => {
    if (!lista) return undefined
    const interessa = lista.split(',')
    const ouvir = (e) => {
      if (!e.detail || e.detail.some((t) => interessa.includes(t))) fn.current()
    }
    window.addEventListener(EVENTO, ouvir)
    return () => window.removeEventListener(EVENTO, ouvir)
  }, [lista])
}

/**
 * A carga de uma tela: roda ao abrir e quando um filtro muda, com o aviso de
 * carregando, e de novo em SILÊNCIO quando mudar uma das tabelas ou quando a
 * própria tela chamar a função devolvida (depois de gravar).
 *
 * `buscar` é um useCallback que recebe `vale`. Com as respostas na mão, a tela
 * pergunta `if (!vale(a, b)) return`. Não vale quando outra carga começou depois
 * (a resposta atrasada não passa por cima da nova) nem quando a atualização
 * silenciosa falhou (o que já está na tela é melhor que uma tela vazia).
 */
export function useCarga(buscar, tabelas, setCarregando) {
  const vez = useRef(0)
  const naTela = useRef(null)

  const carregar = useCallback(() => {
    const minha = ++vez.current
    return buscar((...respostas) => {
      if (minha !== vez.current) return false
      if (naTela.current === buscar && respostas.some((r) => r?.error)) return false
      naTela.current = buscar
      return true
    })
  }, [buscar])

  useEffect(() => {
    setCarregando?.(true)
    carregar()
  }, [carregar, setCarregando])
  useAoVivo(carregar, tabelas)

  return carregar
}

/**
 * Para as atualizações silenciosas: se veio tudo igual, devolve o objeto que já
 * estava na tela, e nada é redesenhado.
 */
export const manter = (atual, novo) => (JSON.stringify(atual) === JSON.stringify(novo) ? atual : novo)
