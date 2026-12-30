import { useEffect } from 'react'
import { novaConexao } from '../lib/supabase'
import { definirAoVivo, esquecer } from '../lib/memoria'
import { EVENTO } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'

/*
 * O tempo real: a tela muda sozinha quando outra pessoa grava algo.
 *
 * O banco manda só o NOME da tabela que mudou (sql/schema.sql, seção 17.3). A
 * memória esquece o que dependia dela, e as telas abertas que a usam
 * (useAoVivo) carregam de novo, em silêncio, com as permissões de quem olha.
 *
 * Sem conexão com o tempo real nada quebra: as telas se atualizam ao voltar
 * para o app, como sempre foi.
 */

// fora da tela por mais que isso, o aparelho pode ter perdido avisos
const AUSENTE = 15_000
// escondido por um minuto, solta a conexão: ninguém está olhando
const SOLTA = 60_000
// uma mudança que chega a todos não pode virar uma consulta de todos no mesmo
// instante: cada aparelho espera um pouco, ao acaso
const ESPALHA = { pessoa: 0, equipe: 500, sistema: 0, academia: 1500 }
// na entrada da aula os check-ins chegam em fila: a tela atualiza no máximo a
// cada dois segundos, com tudo o que chegou
const FOLGA = 2000

/** A conexão. Montada uma vez, dentro do app (Layout). */
export default function AoVivo() {
  const { profile, role } = useAuth()
  const { academiaId, papel } = useAcademia()
  const userId = profile?.id
  const equipe = Boolean(academiaId && papel && papel !== 'ALUNO')
  const adm = role === 'ADM'

  useEffect(() => {
    if (!userId) {
      // abriu sem internet: quando ela voltar, carrega o que faltou
      const voltou = () => window.dispatchEvent(new CustomEvent(EVENTO, { detail: null }))
      window.addEventListener('online', voltou)
      return () => window.removeEventListener('online', voltou)
    }

    const nomes = [`pessoa:${userId}`]
    if (academiaId) nomes.push(`academia:${academiaId}`)
    if (equipe) nomes.push(`equipe:${academiaId}`)
    if (adm) nomes.push('sistema:app')

    let conexao = null
    let vez = 0
    let dentro = new Set()
    let caiu = false
    let saiuEm = 0
    let soltar = null

    let mudaram = new Set()
    let tudo = false
    let hora = null
    let ultima = 0
    const entregar = () => {
      hora = null
      ultima = Date.now()
      const lista = tudo ? null : [...mudaram]
      mudaram = new Set()
      tudo = false
      esquecer(lista)
      window.dispatchEvent(new CustomEvent(EVENTO, { detail: lista }))
    }
    // junta o que chega em sequência numa atualização só
    const mudou = (tabela, espera = 0) => {
      if (tabela) mudaram.add(tabela)
      else tudo = true
      hora ??= setTimeout(entregar, Math.max(150 + Math.random() * espera, ultima + FOLGA - Date.now()))
    }

    const desligar = () => {
      vez++
      definirAoVivo(false)
      dentro = new Set()
      conexao?.disconnect()
      conexao = null
    }

    const ligar = async () => {
      const minha = ++vez
      const nova = novaConexao()
      // canal privado: o servidor confere se esta pessoa pode ouvir
      try { await nova.setAuth() } catch { return }
      if (minha !== vez) return
      conexao = nova
      for (const nome of nomes) {
        const tipo = nome.split(':')[0]
        nova
          .channel(nome, { config: { private: true } })
          .on('broadcast', { event: 'mudou' }, ({ payload }) => {
            const t = payload?.t
            // mudou o meu vínculo: o que eu posso ver pode ter mudado inteiro
            mudou(tipo === 'pessoa' && t === 'academia_membros' ? null : t, ESPALHA[tipo])
          })
          .subscribe((estado) => {
            if (minha !== vez) return
            if (estado === 'SUBSCRIBED') dentro.add(nome)
            else { dentro.delete(nome); caiu = true }
            const ligado = dentro.size === nomes.length
            definirAoVivo(ligado)
            // voltou depois de cair: o que passou nesse meio-tempo se perdeu
            if (ligado && caiu) { caiu = false; mudou(null) }
          })
      }
    }

    const visibilidade = () => {
      if (document.visibilityState === 'hidden') {
        saiuEm = Date.now()
        soltar = setTimeout(desligar, SOLTA)
        return
      }
      clearTimeout(soltar)
      if (saiuEm && Date.now() - saiuEm > AUSENTE) {
        // o celular congela a conexão de quem sai do app: refaz e atualiza
        desligar()
        ligar()
        mudou(null)
      }
      saiuEm = 0
    }
    const voltouInternet = () => { desligar(); ligar(); mudou(null) }

    ligar()
    document.addEventListener('visibilitychange', visibilidade)
    window.addEventListener('online', voltouInternet)
    return () => {
      clearTimeout(soltar)
      clearTimeout(hora)
      desligar()
      document.removeEventListener('visibilitychange', visibilidade)
      window.removeEventListener('online', voltouInternet)
    }
  }, [userId, academiaId, equipe, adm])

  return null
}
