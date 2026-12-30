import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { supabase, traduzErro } from './supabase'
import { soltarAparelho } from './notificacoes'
import { esquecer, outraPessoa } from './memoria'
import { manter, useAoVivo } from './aoVivo'
import { apagarCartao, gravarCartao, lerCartao } from './cartao'
import { pode as podeAcao, TERMOS_VERSAO } from './constants'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  // quem já entrou neste aparelho vê o app montado na hora (lib/cartao.js)
  const [cartao] = useState(lerCartao)
  const [session, setSession] = useState(cartao?.sessao ?? null)
  const [profile, setProfile] = useState(cartao?.perfil ?? null)
  const [carregando, setCarregando] = useState(!cartao)
  const montado = useRef(true)
  // de quem é a sessão que está na tela
  const quem = useRef(cartao?.id ?? null)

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
      // sem internet por um instante, o que já está na tela continua valendo
      setProfile((p) => (p?.id === userId ? p : null))
      return null
    }
    // conta recém-criada, ainda sem perfil: a próxima tentativa tem de ir ao banco
    if (!data) esquecer(['profiles'])
    if (montado.current && quem.current === userId) {
      setProfile((p) => manter(p, data ?? null))
      if (data) gravarCartao(userId, { perfil: data })
    }
    return data ?? null
  }, [])

  useEffect(() => {
    montado.current = true

    /*
     * O Supabase repete "entrou" a cada volta ao app e a cada renovação da
     * sessão. Só há o que carregar quando a PESSOA muda: antes, trocar de aba
     * buscava o perfil de novo e redesenhava o app inteiro.
     */
    const receber = (nova) => {
      if (!montado.current) return
      const id = nova?.user?.id ?? null
      // sessão recusada antes de a tela montar: ninguém aqui, mas o cartão ficou
      if (!id) apagarCartao()
      if (id && id === quem.current) return
      if (id !== quem.current) {
        outraPessoa()
        apagarCartao()
      }
      quem.current = id
      setSession(nova ?? null)
      if (!id) {
        setProfile(null)
        setCarregando(false)
        return
      }
      setCarregando(true)
      // fora do aviso do Supabase: consultar dentro dele pode travar o login
      setTimeout(async () => {
        await carregarPerfil(id)
        if (montado.current) setCarregando(false)
      }, 0)
    }

    if (quem.current) carregarPerfil(quem.current)
    supabase.auth.getSession().then(({ data, error }) => {
      // sem internet não dá para renovar a sessão, mas a pessoa não saiu da conta
      if (!data.session && quem.current && error?.name === 'AuthRetryableFetchError') return
      receber(data.session)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((evento, nova) => {
      // na abertura, quem responde é o getSession acima
      if (evento !== 'INITIAL_SESSION') receber(nova)
    })

    return () => {
      montado.current = false
      sub.subscription.unsubscribe()
    }
  }, [carregarPerfil])

  useAoVivo(() => { if (quem.current) carregarPerfil(quem.current) }, ['profiles', 'academia_membros'])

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
    outraPessoa()
    apagarCartao()
    quem.current = null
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
