import { useCallback, useEffect, useRef, useState } from 'react'

/*
 * Listas grandes: rolagem infinita com busca no servidor.
 *
 * Em vez de baixar tudo (ou um teto arbitrário) e filtrar no cliente, cada
 * página é uma consulta com `range()`. A busca e os filtros voltam ao servidor
 * e reiniciam a lista — assim procurar um aluno não depende de ele já ter sido
 * carregado, e o custo por consulta não cresce com o tamanho da base.
 */

export const PAGINA = 40

/**
 * Escapa o termo para o filtro `or()` do PostgREST, onde vírgula e parêntese
 * separam condições. Sem isso, um nome com vírgula quebraria a consulta.
 */
export function termoBusca(texto) {
  return String(texto ?? '').trim().replace(/[,()\\%*]/g, ' ').replace(/\s+/g, ' ')
}

/**
 * Paginação por rolagem.
 *
 * `buscar(offset)` deve devolver as linhas daquela página. A função é guardada
 * numa ref para o observador não ser recriado a cada render — só as mudanças
 * de `deps` reiniciam a lista.
 */
export function useListaInfinita(buscar, deps) {
  const [itens, setItens] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [carregandoMais, setCarregandoMais] = useState(false)
  const [temMais, setTemMais] = useState(false)

  const buscarRef = useRef(buscar)
  buscarRef.current = buscar

  // cada requisição carrega seu número; respostas atrasadas de uma busca
  // anterior são descartadas em vez de sobrescrever a lista atual
  const geracao = useRef(0)
  const offset = useRef(0)

  const reiniciar = useCallback(async () => {
    const minha = ++geracao.current
    offset.current = 0
    setCarregando(true)

    const linhas = await buscarRef.current(0)
    if (minha !== geracao.current) return

    setItens(linhas)
    offset.current = linhas.length
    setTemMais(linhas.length >= PAGINA)
    setCarregando(false)
  }, [])

  const carregarMais = useCallback(async () => {
    if (carregandoMais || carregando || !temMais) return
    const minha = geracao.current
    setCarregandoMais(true)

    const linhas = await buscarRef.current(offset.current)
    if (minha !== geracao.current) return

    setItens((atuais) => [...atuais, ...linhas])
    offset.current += linhas.length
    setTemMais(linhas.length >= PAGINA)
    setCarregandoMais(false)
  }, [carregandoMais, carregando, temMais])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reiniciar() }, deps)

  // `itens.length` reobserva a sentinela a cada página: se ela continuar
  // visível (tela alta, poucos itens), a lista segue carregando em vez de travar
  const sentinela = useSentinela(carregarMais, temMais && !carregando, itens.length)

  return { itens, carregando, carregandoMais, temMais, sentinela, recarregar: reiniciar }
}

/**
 * Devolve a ref de um elemento que, ao entrar na tela, dispara `aoChegar`.
 * A margem de 300px começa a carregar antes de o usuário bater no fim.
 */
export function useSentinela(aoChegar, ativo, chave) {
  const alvo = useRef(null)
  const fn = useRef(aoChegar)
  fn.current = aoChegar

  useEffect(() => {
    const el = alvo.current
    if (!el || !ativo) return

    const observador = new IntersectionObserver(
      (entradas) => { if (entradas[0].isIntersecting) fn.current() },
      { rootMargin: '300px' },
    )
    observador.observe(el)
    return () => observador.disconnect()
  }, [ativo, chave])

  return alvo
}

/** Espera o usuário parar de digitar antes de consultar o servidor. */
export function useDebounce(valor, ms = 350) {
  const [atrasado, setAtrasado] = useState(valor)

  useEffect(() => {
    const t = setTimeout(() => setAtrasado(valor), ms)
    return () => clearTimeout(t)
  }, [valor, ms])

  return atrasado
}
