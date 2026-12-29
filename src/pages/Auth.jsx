import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  CalendarCheck,
  Info,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Ticket,
  User,
  Users,
} from 'lucide-react'
import { useAuth } from '../lib/auth'
import { supabase } from '../lib/supabase'
import { ROLE_INFO } from '../lib/constants'
import { Alert, Button, Input } from '../components/ui'
import Logo, { LogoMark } from '../components/Logo'

const DESTAQUES = [
  { icon: Users, titulo: 'Cinco perfis de acesso', texto: 'ADM, Mestre, Professor, Instrutor e Aluno — cada um com o que precisa.' },
  { icon: ShieldCheck, titulo: 'Academias e filiais', texto: 'Uma rede, várias unidades, permissões separadas por filial.' },
  { icon: CalendarCheck, titulo: 'Check-in pelo aluno', texto: 'Cada um marca a própria presença no treino, pelo celular.' },
  { icon: BarChart3, titulo: 'Financeiro e graduações', texto: 'Planos, mensalidades e o histórico de faixa de cada aluno.' },
]

export default function Auth() {
  const { entrar, cadastrar } = useAuth()
  // aberta por um link de convite (/entrar/:token): ao autenticar, a mesma URL
  // vira a página de solicitação — aqui só mostramos de quem é o convite
  const { token } = useParams()
  const [convite, setConvite] = useState(null)
  // quem recebe um convite quase sempre ainda não tem conta
  const [modo, setModo] = useState(token ? 'cadastro' : 'login')
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState(null)
  const [form, setForm] = useState({ nome: '', email: '', senha: '', telefone: '' })
  // o aceite nasce DESMARCADO: consentimento pré-marcado não é consentimento
  // (LGPD, art. 8º §4 — tem de ser inequívoco e para uma finalidade definida)
  const [aceitouTermos, setAceitouTermos] = useState(false)

  useEffect(() => {
    if (!token) return
    let vivo = true
    // sem a função liberada ao visitante, o aviso fica genérico — não trava o login
    supabase.rpc('convite_link_info', { p_token: token }).then(({ data }) => {
      if (vivo && data) setConvite(data)
    })
    return () => { vivo = false }
  }, [token])

  const set = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }))

  async function enviar(e) {
    e.preventDefault()
    setErro(null)

    if (modo === 'cadastro') {
      if (form.nome.trim().length < 3) return setErro('Informe seu nome completo.')
      if (form.senha.length < 6) return setErro('A senha deve ter no mínimo 6 caracteres.')
      if (!aceitouTermos) {
        return setErro('Para criar a conta, aceite os termos de uso e a política de privacidade.')
      }
    }

    setCarregando(true)
    const r = modo === 'login'
      ? await entrar({ email: form.email, senha: form.senha })
      : await cadastrar({ ...form, aceitouTermos })
    setCarregando(false)

    if (r?.erro) setErro(r.erro)
  }

  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <Logo size={54} />

        <div>
          <h1 className="auth-tagline">A sua academia inteira em um só lugar.</h1>
          <p>
            Cadastre a matriz, abra quantas filiais quiser e organize horários, presenças,
            graduações e mensalidades com o time certo em cada função.
          </p>

          <div className="auth-features">
            {DESTAQUES.map(({ icon: Icon, titulo, texto }) => (
              <div className="auth-feature" key={titulo}>
                <span className="auth-feature-ico">
                  <Icon size={16} />
                </span>
                <div>
                  <b>{titulo}</b>
                  <div style={{ color: '#8f9ac0', fontSize: '0.82rem' }}>{texto}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="row" style={{ justifyContent: 'space-between', gap: 12 }}>
          <Link to="/" className="btn btn-sm btn-ghost" style={{ color: '#c4c4c8' }}>
            <ArrowLeft size={14} /> Conhecer o GJITSU
          </Link>
          <Link to="/mapa" className="btn btn-sm">
            <MapPin size={14} /> Encontrar uma unidade
          </Link>
        </div>
      </aside>

      <main className="auth-main">
        <form className="auth-card" onSubmit={enviar}>
          <div className="auth-card-logo">
            <Link to="/"><LogoMark size={54} /></Link>
          </div>
          <div>
            <h2 className="auth-title">{modo === 'login' ? 'Entrar na sua conta' : 'Criar sua conta'}</h2>
            <p className="muted small" style={{ marginTop: 6 }}>
              {modo === 'login'
                ? 'Use o e-mail e a senha cadastrados.'
                : 'Cadastro imediato — não é preciso confirmar e-mail.'}
            </p>
          </div>

          {token && (
            convite?.valido === false ? (
              <Alert tom="error" icon={AlertCircle}>
                {convite.motivo} Você ainda pode {modo === 'login' ? 'entrar' : 'criar sua conta'} normalmente.
              </Alert>
            ) : (
              <Alert tom="ok" icon={Ticket}>
                {convite?.academia ? (
                  <>
                    Convite de <b>{convite.academia}</b>
                    {convite.filial ? ` — ${convite.filial}` : ''}, como{' '}
                    <b>{ROLE_INFO[convite.role]?.label ?? 'Aluno'}</b>.{' '}
                  </>
                ) : (
                  <>Você abriu um link de convite. </>
                )}
                {modo === 'login' ? 'Entre' : 'Crie sua conta'} e o pedido de participação abre em seguida.
              </Alert>
            )
          )}

          {erro && (
            <Alert tom="error" icon={AlertCircle}>
              {erro}
            </Alert>
          )}

          {modo === 'cadastro' && (
            <>
              <Input
                enviaComEnter
                label="Nome completo"
                icon={User}
                placeholder="Ex.: Leonardo Ferreira"
                autoComplete="name"
                value={form.nome}
                onChange={set('nome')}
                required
              />
              <Input
                enviaComEnter
                label="Telefone (opcional)"
                icon={Phone}
                placeholder="(11) 99999-0000"
                inputMode="tel"
                autoComplete="tel"
                value={form.telefone}
                onChange={set('telefone')}
              />
            </>
          )}

          <Input

            enviaComEnter
            label="E-mail"
            icon={Mail}
            type="email"
            placeholder="voce@email.com"
            autoComplete="email"
            value={form.email}
            onChange={set('email')}
            required
          />

          <Input

            enviaComEnter
            label="Senha"
            icon={Lock}
            type="password"
            placeholder="Mínimo 6 caracteres"
            autoComplete={modo === 'login' ? 'current-password' : 'new-password'}
            value={form.senha}
            onChange={set('senha')}
            required
            minLength={6}
          />

          {modo === 'cadastro' && (
            <label className="xp-consentimento">
              <input
                type="checkbox"
                checked={aceitouTermos}
                onChange={(e) => setAceitouTermos(e.target.checked)}
              />
              <span className="small">
                Li e aceito os{' '}
                <Link to="/privacidade" target="_blank" rel="noreferrer">
                  termos de uso e a política de privacidade
                </Link>
                , e autorizo o uso dos meus dados para a gestão dos meus treinos.
              </span>
            </label>
          )}

          {modo === 'cadastro' && (
            <Alert tom="info" icon={Info}>
              Você entra como <b>Aluno</b>.{' '}
              {token
                ? 'Logo depois do cadastro, você confirma o pedido de participação na academia do convite.'
                : 'Para participar de uma academia, abra o link de convite que ela enviar.'}{' '}
              O mestre da academia ajusta seu perfil quando você for professor ou instrutor.
            </Alert>
          )}

          <Button type="submit" variant="primary" size="lg" block loading={carregando} icon={ArrowRight}>
            {modo === 'login' ? 'Entrar' : 'Criar conta e entrar'}
          </Button>

          <div className="auth-switch">
            {modo === 'login' ? (
              <>
                Ainda não tem conta?
                <button type="button" onClick={() => { setModo('cadastro'); setErro(null) }}>
                  Cadastre-se
                </button>
              </>
            ) : (
              <>
                Já tem uma conta?
                <button type="button" onClick={() => { setModo('login'); setErro(null) }}>
                  Entrar
                </button>
              </>
            )}
          </div>
        </form>
      </main>
    </div>
  )
}
