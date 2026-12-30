import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './auth'
import { manter, useAoVivo } from './aoVivo'

/*
 * O que o sininho mostra para a pessoa logada:
 *
 *   EM ABERTO   avisos não confirmados, mensalidade vencida e feedback não lido.
 *               Os pop-ups somem assim que são fechados; aqui fica o rastro.
 *   HISTÓRICO   as notificações que o app mandou, tenha ela ativado o celular
 *               ou não.
 *
 * As MESMAS funções do banco que alimentam os pop-ups decidem: nada é
 * recalculado aqui, então o sininho não pode discordar do pop-up nem da trava
 * do check-in.
 *
 * Erro é engolido de propósito: sem a função no banco, o certo é não ter
 * número, e não quebrar a barra do topo por causa dele.
 */

// o tempo real avisa na hora; isto cobre o que muda com o relógio (o aviso que
// entra no ar, a mensalidade que vence) e quem está sem tempo real
const INTERVALO = 5 * 60 * 1000

const FONTES = [
  ['avisos', 'meus_avisos_pendentes'],
  ['pendencias', 'minhas_pendencias'],
  ['feedbacks', 'meus_feedbacks_novos'],
  ['notificacoes', 'minhas_notificacoes'],
]
const VAZIO = { avisos: [], pendencias: [], feedbacks: [], notificacoes: [] }

export function useAlertasPessoais() {
  const { profile } = useAuth()
  const [dados, setDados] = useState(VAZIO)

  const buscar = useCallback(async () => {
    if (!profile?.id) return setDados(VAZIO)
    const respostas = await Promise.all(FONTES.map(([, funcao]) => supabase.rpc(funcao)))
    setDados((antes) => {
      const novo = { ...antes }
      FONTES.forEach(([nome], i) => { if (!respostas[i].error) novo[nome] = respostas[i].data ?? [] })
      return manter(antes, novo)
    })
  }, [profile?.id])

  useEffect(() => { buscar() }, [buscar])
  useAoVivo(buscar, ['avisos', 'aviso_leituras', 'academia_membros', 'mensalidades', 'feedbacks', 'notificacoes_fila'])

  // ao voltar ao aplicativo, de tempos em tempos, e quando um aviso é
  // confirmado ou um feedback é lido — os dois disparam o mesmo evento
  useEffect(() => {
    const voltou = () => { if (document.visibilityState === 'visible') buscar() }
    const id = setInterval(voltou, INTERVALO)
    document.addEventListener('visibilitychange', voltou)
    window.addEventListener('gjiu:avisos', buscar)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', voltou)
      window.removeEventListener('gjiu:avisos', buscar)
    }
  }, [buscar])

  const marcarLidas = useCallback(async () => {
    const { error } = await supabase.rpc('marcar_notificacoes_lidas')
    if (!error) setDados((d) => ({ ...d, notificacoes: d.notificacoes.map((n) => (n.lida ? n : { ...n, lida: true })) }))
  }, [])

  return useMemo(() => {
    const { avisos, pendencias, feedbacks, notificacoes } = dados
    // o que já está em "em aberto" não se repete no histórico nem conta duas vezes
    const abertos = new Set([...avisos.map((a) => a.aviso_id), ...feedbacks.map((f) => f.id)])
    const historico = notificacoes.filter((n) => !abertos.has(n.alvo) && !(n.tipo === 'mensalidade' && pendencias.length))
    const emAberto = avisos.length + pendencias.length + feedbacks.length
    return {
      avisos, pendencias, feedbacks, historico, emAberto, marcarLidas,
      total: emAberto + historico.filter((n) => !n.lida).length,
    }
  }, [dados, marcarLidas])
}
