import { useCallback, useEffect, useRef, useState } from 'react'
import { traduzErro } from './supabase'
import { useToast } from './toast'
import { useAoVivo } from './aoVivo'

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
 * `buscar(de, ate)` devolve a resposta do Supabase para aquelas linhas. A
 * função é guardada numa ref para o observador não ser recriado a cada render;
 * só as mudanças de `deps` reiniciam a lista. Quando mudar uma das `tabelas`
 * (ou a tela chamar `recarregar`), o que já foi rolado é relido no lugar.
 */
export function useListaInfinita(buscar, deps, tabelas = []) {
  const { erro: toastErro } = useToast()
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

  const ler = useCallback(async (silencioso) => {
    const minha = ++geracao.current
    if (!silencioso) {
      offset.current = 0
      setCarregando(true)
    }
    setCarregandoMais(false)

    const quantos = Math.max(1, Math.ceil(offset.current / PAGINA)) * PAGINA
    const { data, error } = await buscarRef.current(0, quantos - 1)
    if (minha !== geracao.current) return
    // sem internet por um instante: o que está na tela continua valendo
    if (error && silencioso && offset.current) return
    if (error) toastErro(traduzErro(error))

    const linhas = data ?? []
    setItens(linhas)
    offset.current = linhas.length
    setTemMais(linhas.length >= quantos)
    setCarregando(false)
  }, [toastErro])

  const recarregar = useCallback(() => ler(true), [ler])

  const carregarMais = useCallback(async () => {
    if (carregandoMais || carregando || !temMais) return
    const minha = geracao.current
    setCarregandoMais(true)

    const de = offset.current
    const { data, error } = await buscarRef.current(de, de + PAGINA - 1)
    if (minha !== geracao.current) return
    if (error) toastErro(traduzErro(error))

    const linhas = data ?? []
    setItens((atuais) => [...atuais, ...linhas])
    offset.current += linhas.length
    setTemMais(linhas.length >= PAGINA)
    setCarregandoMais(false)
  }, [carregandoMais, carregando, temMais, toastErro])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { ler(false) }, deps)
  useAoVivo(recarregar, tabelas)

  // `itens.length` reobserva a sentinela a cada página: se ela continuar
  // visível (tela alta, poucos itens), a lista segue carregando em vez de travar
  const sentinela = useSentinela(carregarMais, temMais && !carregando, itens.length)

  return { itens, carregando, carregandoMais, temMais, sentinela, recarregar }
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
