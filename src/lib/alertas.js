import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'
import { useAuth } from './auth'

/*
 * O que está pendente para a pessoa logada: avisos não confirmados, mensalidade
 * vencida e feedback do professor ainda não lido.
 *
 * Existe para o selo da barra lateral e para o modal que ele abre. Os dois
 * pop-ups (AvisosPopup e PendenciasPopup) já consultam as mesmas funções, mas
 * eles somem assim que são fechados ou confirmados — e o que fica depois é uma
 * tela sem nenhum rastro de que havia algo em aberto. O selo é esse rastro, e o
 * modal é a forma de voltar ao conteúdo.
 *
 * Devolve as LINHAS, não só a contagem: assim o modal não precisa consultar o
 * banco de novo, e o número do selo nunca pode discordar do que o modal mostra.
 *
 * As MESMAS funções do banco decidem: nada é recalculado aqui. Assim o selo não
 * pode discordar do pop-up nem da trava do check-in.
 *
 * Erro é engolido de propósito, como nos pop-ups: se o schema ainda não rodou,
 * a função ou a tabela não existem, e o certo é não ter selo — não quebrar a
 * barra lateral inteira por causa de um enfeite.
 */

const INTERVALO = 5 * 60 * 1000

export function useAlertasPessoais() {
  const { profile } = useAuth()
  const [avisos, setAvisos] = useState([])
  const [pendencias, setPendencias] = useState([])
  const [feedbacks, setFeedbacks] = useState([])

  const buscar = useCallback(async () => {
    if (!profile?.id) {
      setAvisos([])
      setPendencias([])
      setFeedbacks([])
      return
    }

    const [av, pend, fb] = await Promise.all([
      supabase.rpc('meus_avisos_pendentes'),
      supabase.rpc('minhas_pendencias'),
      // `eq('aluno_id')` é obrigatório, não é enfeite: a policy de leitura
      // também deixa o PROFESSOR ver os feedbacks da academia dele — sem este
      // filtro, o sino do professor acenderia com o retorno que ele escreveu
      // para os alunos. Aqui só interessa o que é endereçado a mim.
      supabase
        .from('feedbacks')
        .select('id, tipo, mensagem, created_at, autor:profiles!feedbacks_autor_id_fkey(nome)')
        .eq('aluno_id', profile.id)
        .is('lido_em', null)
        .order('created_at', { ascending: false }),
    ])

    if (!av.error) setAvisos(av.data ?? [])
    if (!pend.error) setPendencias(pend.data ?? [])
    if (!fb.error) setFeedbacks(fb.data ?? [])
  }, [profile?.id])

  useEffect(() => { buscar() }, [buscar])

  // ao voltar ao aplicativo, de tempos em tempos, e quando um aviso é
  // confirmado ou um feedback é lido — os dois disparam o mesmo evento
  useEffect(() => {
    const voltou = () => { if (document.visibilityState === 'visible') buscar() }
    const id = setInterval(buscar, INTERVALO)
    document.addEventListener('visibilitychange', voltou)
    window.addEventListener('gjiu:avisos', buscar)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', voltou)
      window.removeEventListener('gjiu:avisos', buscar)
    }
  }, [buscar])

  return {
    avisos,
    pendencias,
    feedbacks,
    total: avisos.length + pendencias.length + feedbacks.length,
  }
}
