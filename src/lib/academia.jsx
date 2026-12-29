import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { pode as podeAcao } from './constants'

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
  const { autenticado, profile } = useAuth()
  const [academias, setAcademias] = useState([])
  const [academiaId, setAcademiaId] = useState(() => localStorage.getItem(CHAVE) || '')
  const [carregando, setCarregando] = useState(true)
  // a assinatura do GJITSU: quantas academias o plano libera e se dá para
  // criar mais uma (public.cota_academias)
  const [cota, setCota] = useState(null)

  const carregar = useCallback(async () => {
    if (!autenticado) {
      setAcademias([])
      setCota(null)
      setCarregando(false)
      return
    }

    // a função devolve as academias em que o usuário participa, já com o papel
    // dele em cada uma (ADM do sistema enxerga todas)
    const [{ data }, c] = await Promise.all([
      supabase.rpc('minhas_academias_detalhe'),
      supabase.rpc('cota_academias'),
    ])
    // banco sem a função (schema antigo): cota nula, vale a regra anterior
    setCota(c.error ? null : c.data)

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
    }))
    setAcademias(lista)

    setAcademiaId((atual) => {
      if (atual && lista.some((a) => a.id === atual)) return atual
      if (lista.length === 1) return lista[0].id
      // com várias, quem escolhe é o usuário: carregar uma por conta própria
      // mostraria — e gravaria — na academia errada
      return ''
    })

    setCarregando(false)
  }, [autenticado, profile?.id])

  useEffect(() => { carregar() }, [carregar])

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
