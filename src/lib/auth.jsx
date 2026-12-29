import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, traduzErro } from './supabase'
import { soltarAparelho } from './notificacoes'
import { pode as podeAcao, TERMOS_VERSAO } from './constants'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const montado = useRef(true)

  /*
   * O perfil vem por FUNÇÃO, não por `select *`.
   *
   * CPF, nascimento, peso, altura, contato de emergência e observações de
   * saúde não saem mais por consulta à tabela: o privilégio de coluna foi
   * revogado no banco (schema.sql, seção 10), para que ninguém monte um select
   * e leve o cadastro sensível de outra pessoa. `meu_perfil()` devolve tudo
   * isso para o dono — e só para ele —, junto da academia, da unidade e dos
   * consentimentos em vigor, numa ida só.
   */
  const carregarPerfil = useCallback(async (userId) => {
    if (!userId) {
      setProfile(null)
      return null
    }
    const { data, error } = await supabase.rpc('meu_perfil')

    if (error) {
      // banco desatualizado é o caso mais provável aqui: a função nasceu com a
      // seção 12 do schema. traduzErro já diz "rode o sql/schema.sql".
      console.error('Falha ao carregar perfil:', traduzErro(error))
      setProfile(null)
      return null
    }
    if (montado.current) setProfile(data ?? null)
    return data ?? null
  }, [])

  useEffect(() => {
    montado.current = true

    supabase.auth.getSession().then(async ({ data }) => {
      if (!montado.current) return
      setSession(data.session ?? null)
      if (data.session?.user) await carregarPerfil(data.session.user.id)
      if (montado.current) setCarregando(false)
    })

    const { data: sub } = supabase.auth.onAuthStateChange(async (evento, novaSessao) => {
      if (!montado.current) return
      setSession(novaSessao)
      if (novaSessao?.user) {
        if (evento !== 'TOKEN_REFRESHED') await carregarPerfil(novaSessao.user.id)
      } else {
        setProfile(null)
      }
    })

    return () => {
      montado.current = false
      sub.subscription.unsubscribe()
    }
  }, [carregarPerfil])

  /**
   * Cadastro sem confirmação de e-mail: cria e já entra.
   * Todo cadastro nasce com o perfil ALUNO (regra no trigger handle_new_user);
   * o vínculo com a academia vem depois, pelo código de convite.
   */
  const cadastrar = useCallback(async ({ nome, email, senha, telefone, aceitouTermos }) => {
    if (!aceitouTermos) {
      return { erro: 'É preciso aceitar os termos de uso e a política de privacidade para criar a conta.' }
    }

    const { data, error } = await supabase.auth.signUp({
      email: email.trim().toLowerCase(),
      password: senha,
      options: {
        data: {
          nome: nome.trim(),
          telefone: telefone?.trim() || null,
        },
      },
    })

    if (error) return { erro: traduzErro(error) }

    // Confirmação de e-mail desligada → a sessão já vem no signUp.
    // Se o projeto ainda exigir confirmação, tentamos o login direto.
    if (!data.session) {
      const login = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password: senha,
      })
      if (login.error) {
        return {
          erro:
            'Conta criada, mas o projeto ainda exige confirmação de e-mail. ' +
            'Desative em Authentication → Sign In / Providers → Confirm email.',
        }
      }
    }

    const { data: sessao } = await supabase.auth.getSession()
    if (sessao.session?.user) {
      // o trigger handle_new_user pode levar alguns ms
      let perfil = await carregarPerfil(sessao.session.user.id)
      if (!perfil) {
        await new Promise((r) => setTimeout(r, 600))
        perfil = await carregarPerfil(sessao.session.user.id)
      }

      /*
       * O aceite vira REGISTRO, com a versão do texto e a data (LGPD, art. 8º
       * §2: provar que houve consentimento é ônus de quem trata o dado). Só
       * depois do perfil existir — é ele que o consentimento aponta.
       *
       * Se falhar, o cadastro continua valendo: o pop-up de termos, no
       * primeiro acesso, pede o aceite de novo. Melhor pedir duas vezes do que
       * perder a conta recém-criada.
       */
      if (perfil) {
        const { error: erroTermos } = await supabase.rpc('registrar_consentimento', {
          p_finalidade: 'TERMOS',
          p_versao: TERMOS_VERSAO,
          p_origem: 'CADASTRO',
        })
        if (erroTermos) console.error('Aceite não registrado:', erroTermos.message)
        else await carregarPerfil(sessao.session.user.id)
      }
    }
    return { ok: true }
  }, [carregarPerfil])

  const entrar = useCallback(async ({ email, senha }) => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password: senha,
    })
    if (error) return { erro: traduzErro(error) }
    if (data.user) {
      await carregarPerfil(data.user.id)
      supabase.from('profiles').update({ ultimo_acesso: new Date().toISOString() }).eq('id', data.user.id).then(() => {})
    }
    return { ok: true }
  }, [carregarPerfil])

  const sair = useCallback(async () => {
    // antes do signOut: retirar o aparelho do servidor exige estar logado
    await soltarAparelho()
    await supabase.auth.signOut()
    setProfile(null)
    setSession(null)
  }, [])

  /*
   * A lotação numa unidade NÃO passa mais por aqui: quem define é a direção,
   * gravando direto em academia_membros (tela de Alunos / Integrantes), e um
   * trigger espelha em profiles.filial_id. A RPC definir_filial_principal foi
   * removida do schema junto com esta função.
   */

  const atualizarPerfil = useCallback(async (campos) => {
    if (!session?.user) return { erro: 'Sessão expirada.' }
    const { error } = await supabase.from('profiles').update(campos).eq('id', session.user.id)
    if (error) return { erro: traduzErro(error) }
    await carregarPerfil(session.user.id)
    return { ok: true }
  }, [session, carregarPerfil])

  /**
   * Registra o aceite da versão atual dos termos.
   *
   * Usado pelo pop-up que aparece quando o texto muda: quem já tinha conta
   * aceitou a versão anterior, e a lei não deixa o aceite velho valer pelo
   * novo (art. 8º §6 — mudou a finalidade, pergunta de novo).
   */
  const aceitarTermos = useCallback(async () => {
    const { error } = await supabase.rpc('registrar_consentimento', {
      p_finalidade: 'TERMOS',
      p_versao: TERMOS_VERSAO,
      p_origem: 'APP',
    })
    if (error) return { erro: traduzErro(error) }
    await carregarPerfil(session?.user?.id)
    return { ok: true }
  }, [session, carregarPerfil])

  const valor = useMemo(() => {
    const role = profile?.role ?? null
    const consentimentos = profile?.consentimentos ?? {}
    return {
      session,
      user: session?.user ?? null,
      profile,
      role,
      carregando,
      autenticado: Boolean(session?.user),
      academiaId: profile?.academia_id ?? null,
      filialId: profile?.filial_id ?? null,
      consentimentos,
      // já tem perfil, mas não aceitou ESTA versão do texto
      termosPendentes: Boolean(profile) && consentimentos.TERMOS !== TERMOS_VERSAO,
      pode: (acao) => podeAcao(acao, role),
      cadastrar,
      entrar,
      sair,
      aceitarTermos,
      atualizarPerfil,
      recarregarPerfil: () => carregarPerfil(session?.user?.id),
    }
  }, [session, profile, carregando, cadastrar, entrar, sair, aceitarTermos, atualizarPerfil, carregarPerfil])

  return <AuthContext.Provider value={valor}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth precisa estar dentro de <AuthProvider>')
  return ctx
}
