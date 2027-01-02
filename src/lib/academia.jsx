import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { pode as podeAcao } from './constants'
import { manter, useAoVivo } from './aoVivo'
import { gravarCartao, lerCartao } from './cartao'

/*
 * A academia é o topo da cadeia — e o papel é POR ACADEMIA.
 *
 * A mesma pessoa pode ser aluna numa academia, professora em outra e dona de
 * rede numa terceira. Por isso o contexto não guarda só qual academia está
 * carregada: guarda também o papel do usuário NELA, e é esse papel que decide
 * o que a tela deixa fazer.
 *
 * Quem participa de uma academia só nunca vê o seletor: ele se resolve sozinho.
 */

const AcademiaContext = createContext(null)

const CHAVE = 'gjiu.academia'

export function AcademiaProvider({ children }) {
  const { user, profile, carregando: entrando } = useAuth()
  const userId = user?.id ?? null
  const quem = useRef(userId)
  quem.current = userId
  const [cartao] = useState(lerCartao)
  const [academias, setAcademias] = useState(cartao?.academias ?? [])
  const [academiaId, setAcademiaId] = useState(() => localStorage.getItem(CHAVE) || '')
  // para quem a lista abaixo foi carregada: enquanto não for a pessoa da vez,
  // ninguém sabe ainda se ela tem academia
  const [de, setDe] = useState(cartao?.id ?? null)
  // a assinatura do GJITSU: quantas academias o plano libera e se dá para
  // criar mais uma (public.cota_academias)
  const [cota, setCota] = useState(cartao?.cota ?? null)

  const carregar = useCallback(async () => {
    if (!userId) {
      setAcademias([])
      setCota(null)
      setDe(null)
      return
    }

    // a função devolve as academias em que o usuário participa, já com o papel
    // dele em cada uma (ADM do sistema enxerga todas)
    const [{ data, error }, c] = await Promise.all([
      supabase.rpc('minhas_academias_detalhe'),
      supabase.rpc('cota_academias'),
    ])
    // saiu ou trocou de conta enquanto a resposta vinha
    if (quem.current !== userId) return
    // sem internet por um instante: fica a lista que já estava, e a academia
    // escolhida não se perde
    if (error) return setDe(userId)

    // banco sem a função (schema antigo): cota nula, vale a regra anterior
    const cotaNova = c.error ? null : c.data
    setCota((atual) => manter(atual, cotaNova))

    const lista = (data ?? []).map((a) => ({
      id: a.academia_id,
      nome: a.nome,
      logo_url: a.logo_url,
      papel: a.papel,
      filial_id: a.filial_id,
      filial_nome: a.filial_nome,
      // o que a academia oferece, escolhido no modal dela. Horário,
      // Planejamento e Técnicas leem daqui — banco antigo devolve indefinido,
      // e cada tela cai no padrão.
      modalidades: a.modalidades ?? null,
      // assinatura do dono em atraso: a equipe consulta, mas não grava
      soConsulta: Boolean(a.so_consulta),
    }))
    setAcademias((atual) => manter(atual, lista))
    gravarCartao(userId, { academias: lista, cota: cotaNova })

    setAcademiaId((atual) => {
      if (atual && lista.some((a) => a.id === atual)) return atual
      if (lista.length === 1) return lista[0].id
      // com várias, quem escolhe é o usuário: carregar uma por conta própria
      // mostraria — e gravaria — na academia errada
      return ''
    })

    setDe(userId)
  }, [userId])

  // sai junto do perfil, na mesma ida ao servidor (rpc/abrir_app)
  useEffect(() => { carregar() }, [carregar])
  useAoVivo(carregar, ['academias', 'academia_membros', 'filiais', 'assinaturas'])

  const carregando = entrando || (Boolean(userId) && de !== userId)

  useEffect(() => {
    if (academiaId) localStorage.setItem(CHAVE, academiaId)
    else localStorage.removeItem(CHAVE)
  }, [academiaId])

  const valor = useMemo(() => {
    const academia = academias.find((a) => a.id === academiaId) ?? null
    const papel = academia?.papel ?? null

    return {
      academias,
      academiaId,
      academia,
      /** Papel do usuário NA academia carregada. */
      papel,
      /** `pode('gerenciarHorarios')` avaliado com o papel desta academia. */
      pode: (acao) => Boolean(papel) && podeAcao(acao, papel),
      /**
       * Criar academia não depende de nenhuma carregada: é do ADM e de quem tem
       * assinatura (Sistema → Assinaturas). Assinante no limite ou vencido
       * continua vendo o botão — travado, com o motivo em `cotaAcademias`.
       */
      podeCriarAcademia: cota
        ? Boolean(cota.adm || cota.assinante)
        : podeAcao('criarAcademia', profile?.role) ||
          academias.some((a) => a.papel === 'MESTRE_ADM' || a.papel === 'ADM'),
      /** { pode, motivo, plano, max, usadas, max_filiais, valida_ate… } */
      cotaAcademias: cota,
      definir: setAcademiaId,
      recarregar: carregar,
      carregando,
      varias: academias.length > 1,
      nenhuma: !carregando && academias.length === 0,
      precisaEscolher: !carregando && academias.length > 0 && !academiaId,
    }
  }, [academias, academiaId, carregando, carregar, cota, profile?.role])

  return <AcademiaContext.Provider value={valor}>{children}</AcademiaContext.Provider>
}

export function useAcademia() {
  const ctx = useContext(AcademiaContext)
  if (!ctx) throw new Error('useAcademia precisa estar dentro de <AcademiaProvider>')
  return ctx
}
