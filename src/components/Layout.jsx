import { Fragment, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowUpRight,
  Award,
  BadgeDollarSign,
  Bell,
  BellRing,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  CalendarClock,
  CalendarPlus,
  ChevronDown,
  ClipboardCheck,
  CreditCard,
  ClipboardList,
  DollarSign,
  DoorOpen,
  Download,
  GraduationCap,
  Handshake,
  LayoutDashboard,
  LogOut,
  MapPin,
  MapPinned,
  Megaphone,
  Menu,
  Moon,
  ShieldCheck,
  ShoppingBag,
  Store,
  Sun,
  Tag,
  Ticket,
  Timer,
  User,
  Users,
  Wallet,
} from 'lucide-react'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { EQUIPE, ETAPAS_TREINO, ROLE_INFO, quemPode } from '../lib/constants'
import { Avatar, Badge, SelectMenu } from './ui'
import AvisoAssinatura from './AvisoAssinatura'
import Logo from './Logo'
import AvisosPopup from './AvisosPopup'
import PendenciasPopup from './PendenciasPopup'
import TermosPopup from './TermosPopup'
import AlertasModal from './AlertasModal'
import { useInstalar } from '../lib/instalar'
import { ativarNotificacoes, useNotificacoes } from '../lib/notificacoes'
import { useToast } from '../lib/toast'
import { useAlertasPessoais } from '../lib/alertas'

// Seções da barra lateral, na ordem em que aparecem. A primeira não tem
// rótulo: é o dia a dia de todo mundo. Seção sem item visível para o papel
// some inteira — o aluno vê só o topo, a Loja e a Comunidade.
const GRUPOS = [
  { id: 'inicio' },
  { id: 'aulas', label: 'Aulas' },
  { id: 'pessoas', label: 'Pessoas' },
  { id: 'financeiro', label: 'Financeiro' },
  { id: 'academia', label: 'Academia' },
  // essas páginas ficam fora do Layout (ocupam a tela inteira): o rótulo avisa
  { id: 'comunidade', label: 'Comunidade', fora: true },
  { id: 'sistema', label: 'Sistema' },
]

const NAV = [
  { to: '/', label: 'Painel', icon: LayoutDashboard, fim: true, roles: null, grupo: 'inicio' },
  { to: '/checkin', label: 'Check-in', icon: CalendarCheck, roles: null, grupo: 'inicio' },
  { to: '/cronometro', label: 'Cronômetro', icon: Timer, roles: null, grupo: 'inicio' },

  // Horários, Técnicas e Financeiro são telas de GESTÃO: o aluno não monta
  // grade, não mantém acervo e não administra cobrança. O que ele precisa
  // delas já chega mastigado — a grade da unidade e as próprias mensalidades
  // no Painel, os treinos abertos no Check-in.
  // a semana com o planejamento de cada treino: é de todos — o aluno vê a
  // sequência da aula dele; a gestão da grade e dos planos segue abaixo
  { to: '/calendario', label: 'Calendário', icon: CalendarDays, roles: null, grupo: 'aulas' },
  { to: '/horarios', label: 'Horários', icon: CalendarClock, roles: EQUIPE, grupo: 'aulas' },
  {
    to: '/planejamento',
    label: 'Planejamento',
    icon: ClipboardList,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
    grupo: 'aulas',
  },
  {
    to: '/tecnicas',
    label: 'Técnicas',
    icon: BookOpen,
    roles: EQUIPE,
    grupo: 'aulas',
    sub: [
      { to: '/tecnicas', label: 'Todos' },
      ...ETAPAS_TREINO.map((e) => ({ to: `/tecnicas/${e.valor.toLowerCase()}`, label: e.label })),
    ],
  },
  // a contabilização das aulas dadas, para pagamento: de quem dá aula
  {
    to: '/checkin-class',
    label: 'Check-in Class',
    icon: ClipboardCheck,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
    grupo: 'aulas',
    sub: [
      { to: '/checkin-class', label: 'Minhas aulas' },
      { to: '/checkin-class/aprovar', label: 'Aprovar', roles: quemPode('aprovarAulaDada') },
      { to: '/checkin-class/folha', label: 'Folha e valores', roles: quemPode('gerenciarValorAula') },
    ],
  },
  {
    to: '/presencas',
    label: 'Presenças',
    icon: ClipboardCheck,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
    grupo: 'aulas',
    sub: [
      { to: '/presencas', label: 'Pendentes' },
      { to: '/presencas/aprovadas', label: 'Aprovadas' },
      { to: '/presencas/todas', label: 'Todas' },
    ],
  },

  {
    to: '/alunos',
    label: 'Alunos',
    icon: GraduationCap,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
    grupo: 'pessoas',
  },
  // a matriz de check-ins por grau e quem está perto de graduar
  {
    to: '/graduacao',
    label: 'Graduação',
    icon: Award,
    roles: EQUIPE,
    grupo: 'pessoas',
    sub: [
      { to: '/graduacao', label: 'Progresso dos alunos' },
      { to: '/graduacao/lista', label: 'Lista de graduação', dentro: true },
      { to: '/graduacao/matriz', label: 'Matriz de graduação' },
      { to: '/graduacao/certificado', label: 'Certificado', roles: ['ADM', 'MESTRE_ADM', 'MESTRE'] },
    ],
  },
  // quem participa da academia (o endereço segue /usuarios: links salvos continuam valendo)
  { to: '/usuarios', label: 'Integrantes', icon: Users, roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'], grupo: 'pessoas' },
  {
    to: '/convites',
    label: 'Convites',
    icon: Ticket,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR'],
    grupo: 'pessoas',
    sub: [
      { to: '/convites', label: 'Solicitações' },
      { to: '/convites/links', label: 'Links' },
      { to: '/convites/historico', label: 'Histórico' },
    ],
  },
  // os pedidos da vitrine: quem ainda vai virar aluno
  {
    to: '/experimentais',
    label: 'Aulas experimentais',
    icon: CalendarPlus,
    roles: EQUIPE,
    grupo: 'pessoas',
    sub: [
      { to: '/experimentais', label: 'Próximas' },
      { to: '/experimentais/aguardando', label: 'Aguardando' },
      { to: '/experimentais/historico', label: 'Histórico' },
    ],
  },

  { to: '/mensalidades', label: 'Mensalidades', icon: DollarSign, roles: quemPode('verFinanceiro'), grupo: 'financeiro' },
  {
    to: '/caixa',
    label: 'Caixa',
    icon: Wallet,
    roles: quemPode('verFinanceiro'),
    grupo: 'financeiro',
    sub: [
      { to: '/caixa', label: 'Movimento' },
      { to: '/caixa/custos-fixos', label: 'Custos fixos' },
      { to: '/caixa/projecao', label: 'Projeção' },
    ],
  },
  { to: '/planos', label: 'Planos', icon: BadgeDollarSign, roles: quemPode('verFinanceiro'), grupo: 'financeiro' },

  // todo integrante reserva; publicar e tratar pedidos é da direção, dentro da tela
  {
    to: '/loja',
    label: 'Loja',
    icon: ShoppingBag,
    roles: null,
    grupo: 'academia',
    sub: [
      { to: '/loja', label: 'Produtos à venda' },
      { to: '/loja/meus-pedidos', label: 'Meus pedidos' },
      { to: '/loja/gerenciar', label: 'Gerenciar produtos', roles: quemPode('gerenciarLoja') },
      { to: '/loja/pedidos', label: 'Pedidos', roles: quemPode('gerenciarLoja') },
    ],
  },
  {
    to: '/avisos',
    label: 'Avisos',
    icon: Megaphone,
    roles: quemPode('publicarAviso'),
    grupo: 'academia',
    sub: [
      { to: '/avisos', label: 'No ar' },
      { to: '/avisos/programados', label: 'Programados' },
      { to: '/avisos/encerrados', label: 'Encerrados' },
    ],
  },
  // configuração: mexe-se pouco, por isso no fim
  {
    to: '/filiais',
    label: 'Filiais',
    icon: MapPin,
    roles: ['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'],
    grupo: 'academia',
  },
  // `criador`: aparece também para quem pode criar academia (Mestre ADM no
  // perfil) mesmo sendo aluno na academia carregada — senão não chegaria à tela
  { to: '/academias', label: 'Academias', icon: Building2, roles: ['ADM', 'MESTRE_ADM', 'MESTRE'], grupo: 'academia', criador: true },
  // controle de acesso: catracas Control iD, configuradas por academia
  { to: '/catracas', label: 'Catracas', icon: DoorOpen, roles: ['ADM', 'MESTRE_ADM', 'MESTRE'], grupo: 'academia' },

  // só para quem tem assinatura do GJITSU (o dono da academia), em qualquer papel
  { to: '/assinatura', label: 'Minha assinatura', icon: CreditCard, roles: [], grupo: 'academia', assinante: true },

  { to: '/vitrine', label: 'Vitrine de academias', icon: Store, roles: null, grupo: 'comunidade' },
  {
    to: '/marketplace',
    label: 'Marketplace',
    icon: Tag,
    roles: null,
    grupo: 'comunidade',
    sub: [
      { to: '/marketplace', label: 'Explorar' },
      { to: '/marketplace/meus', label: 'Meus anúncios' },
    ],
  },
  // público; publicar é da direção e do professor, dentro da própria página
  { to: '/treino-livre', label: 'Treino livre', icon: Handshake, roles: null, grupo: 'comunidade' },
  { to: '/mapa', label: 'Mapa de unidades', icon: MapPinned, roles: null, grupo: 'comunidade' },

  // visão global: só o gestor do sistema
  { to: '/sistema/usuarios', label: 'Usuários do sistema', icon: ShieldCheck, roles: ['ADM'], grupo: 'sistema' },
  // quem pode criar academias e unidades, e quantas: planos e assinaturas
  {
    to: '/sistema/assinaturas',
    label: 'Assinaturas',
    icon: CreditCard,
    roles: ['ADM'],
    grupo: 'sistema',
    sub: [
      { to: '/sistema/assinaturas', label: 'Controle' },
      { to: '/sistema/assinaturas/pagamentos', label: 'Pagamentos' },
      { to: '/sistema/assinaturas/planos', label: 'Planos' },
    ],
  },

  // sem grupo: fora da barra lateral (já está no menu do usuário), mas vale
  // para a barra do celular e para o título da página
  { to: '/perfil', label: 'Meu perfil', icon: User, roles: null },
]

// a barra do celular segue o papel: com os atalhos da equipe o aluno ficava
// com três botões, porque Horários e Alunos não são dele
const NAV_MOBILE_EQUIPE = ['/', '/checkin', '/horarios', '/alunos', '/perfil']
const NAV_MOBILE_ALUNO = ['/', '/checkin', '/cronometro', '/loja', '/perfil']

function itensVisiveis(role, podeCriarAcademia, assinante) {
  return NAV.filter((i) => !i.roles || i.roles.includes(role) || (i.criador && podeCriarAcademia) || (i.assinante && assinante)).map((i) => {
    if (!i.sub) return i
    // submenu de um item só não ajuda ninguém: repete o próprio pai
    const sub = i.sub.filter((s) => !s.roles || s.roles.includes(role))
    return { ...i, sub: sub.length > 1 ? sub : undefined }
  })
}

/*
 * O texto do selo do perfil, em palavras — um número sozinho não diz do que se
 * trata, e este é o único lugar onde a pendência aparece depois que o pop-up
 * saiu. A mensalidade vem primeiro: é a que barra a presença na aula.
 *
 * `minhas_pendencias` devolve uma linha por pessoa e academia, não por mês —
 * daí "pendências", e não "meses".
 */
function recadoAlertas({ avisos, pendencias, feedbacks }) {
  const partes = []
  if (pendencias.length > 0) {
    partes.push(
      pendencias.length === 1
        ? 'Mensalidade em atraso'
        : `${pendencias.length} pendências de mensalidade`,
    )
  }
  if (feedbacks.length > 0) {
    partes.push(
      feedbacks.length === 1 ? '1 feedback novo' : `${feedbacks.length} feedbacks novos`,
    )
  }
  if (avisos.length > 0) {
    partes.push(
      avisos.length === 1 ? '1 aviso não confirmado' : `${avisos.length} avisos não confirmados`,
    )
  }
  return partes.join(' · ')
}

function useTema() {
  const [tema, setTema] = useState(() => localStorage.getItem('gjiu.tema') || 'dark')

  useEffect(() => {
    document.documentElement.dataset.theme = tema
    localStorage.setItem('gjiu.tema', tema)
  }, [tema])

  return [tema, () => setTema((t) => (t === 'dark' ? 'light' : 'dark'))]
}

export default function Layout() {
  const { profile, role, sair } = useAuth()
  // o papel mostrado é o da academia carregada: a mesma pessoa pode ser aluna
  // aqui e professora em outra
  const { papel, podeCriarAcademia, cotaAcademias } = useAcademia()
  const [aberto, setAberto] = useState(false)
  const [menuUsuario, setMenuUsuario] = useState(false)
  // submenus abertos ou fechados na setinha; sem escolha, só o da tela atual abre
  const [subs, setSubs] = useState({})
  const [verAlertas, setVerAlertas] = useState(false)
  const [tema, alternarTema] = useTema()
  const { disponivel: podeInstalar, instalar } = useInstalar()
  const alertas = useAlertasPessoais()
  const notificacoes = useNotificacoes(profile?.id)
  const { sucesso, erro: toastErro } = useToast()
  const location = useLocation()
  const navigate = useNavigate()

  // toque numa notificação com o app já aberto: o service worker pede a tela
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const abrir = (e) => {
      if (e.data?.tipo === 'gjiu:abrir' && String(e.data.url).startsWith('/')) navigate(e.data.url)
    }
    sw.addEventListener('message', abrir)
    return () => sw.removeEventListener('message', abrir)
  }, [navigate])

  const ligarNotificacoes = async () => {
    const r = await ativarNotificacoes(profile.id)
    if (r.ok) sucesso('Notificações ativadas neste aparelho.')
    else if (r.bloqueada) toastErro('As notificações estão bloqueadas para o GJITSU neste aparelho. Libere nas configurações do navegador.')
    else toastErro('Não deu para ativar as notificações. Tente de novo.')
  }

  useEffect(() => {
    setAberto(false)
    setMenuUsuario(false)
    setSubs({})
  }, [location.pathname])

  // o menu segue o papel na academia carregada; sem nenhuma, o do perfil
  const papelAtual = papel ?? role
  const itens = itensVisiveis(papelAtual, podeCriarAcademia, Boolean(cotaAcademias?.assinante))
  const mobile = (EQUIPE.includes(papelAtual) ? NAV_MOBILE_EQUIPE : NAV_MOBILE_ALUNO)
    .map((to) => itens.find((i) => i.to === to))
    .filter(Boolean)
  const secoes = GRUPOS.map((g) => ({ ...g, itens: itens.filter((i) => i.grupo === g.id) })).filter((g) => g.itens.length)
  const itemAtual = itens.find((i) => (i.fim ? i.to === location.pathname : location.pathname === i.to || location.pathname.startsWith(`${i.to}/`)))
  const subAtual = itemAtual?.sub?.find((s) => s.to === location.pathname || (s.dentro && location.pathname.startsWith(`${s.to}/`)))
  const tituloPagina = subAtual ? `${itemAtual.label} · ${subAtual.label}` : itemAtual?.label
  const infoRole = ROLE_INFO[papelAtual] ?? {}

  return (
    <div className="app-shell">
      {aberto && <div className="scrim" onClick={() => setAberto(false)} />}

      <aside className={`sidebar${aberto ? ' open' : ''}`}>
        <div style={{ padding: '6px 8px 18px' }}>
          <Logo size={38} />
        </div>

        <nav className="nav">
          {secoes.map((g) => (
            <Fragment key={g.id}>
              {g.label && (
                <span
                  className="nav-label"
                  style={g.fora ? { display: 'flex', alignItems: 'center', gap: 4 } : undefined}
                  title={g.fora ? 'Abre fora do painel' : undefined}
                >
                  {g.label}
                  {g.fora && <ArrowUpRight size={12} />}
                </span>
              )}
              {g.itens.map(({ to, label, icon: Icon, fim, sub }) => {
                const subAberto = subs[to] ?? itemAtual?.to === to
                return (
                <div key={to} className="nav-bloco">
                  <NavLink to={to} end={fim} className={({ isActive }) => `nav-item${sub ? ' nav-pai' : ''}${isActive ? ' active' : ''}`}>
                    <Icon size={18} />
                    {label}
                  </NavLink>
                  {/* fora do link: no celular, abrir o submenu não pode navegar e fechar o menu */}
                  {sub && (
                    <button
                      type="button"
                      className="nav-seta"
                      aria-expanded={subAberto}
                      aria-label={`${subAberto ? 'Fechar' : 'Abrir'} o submenu de ${label}`}
                      onClick={() => setSubs((s) => ({ ...s, [to]: !subAberto }))}
                    >
                      <ChevronDown size={15} style={{ transform: subAberto ? 'rotate(180deg)' : 'none', transition: 'transform .18s' }} />
                    </button>
                  )}
                  {sub && subAberto && (
                    <div className="nav-sub">
                      {sub.map((s) => (
                        <NavLink key={s.to} to={s.to} end={!s.dentro} className={({ isActive }) => `nav-item${isActive ? ' active' : ''}`}>
                          {s.label}
                        </NavLink>
                      ))}
                    </div>
                  )}
                </div>
                )
              })}
            </Fragment>
          ))}
        </nav>

        <div className="sidebar-foot">
          {/* enquanto não instalado — inclusive depois de fechar o botão suspenso */}
          {podeInstalar && (
            <button
              type="button"
              className="nav-item nav-instalar"
              onClick={() => {
                setAberto(false)
                instalar()
              }}
            >
              <Download size={18} /> Instalar o app
            </button>
          )}
          {notificacoes === 'desligada' && (
            <button type="button" className="nav-item nav-instalar" onClick={ligarNotificacoes}>
              <BellRing size={18} /> Ativar notificações
            </button>
          )}
          {/* O sino fica FORA do cartão, sobreposto a ele: ele é clicável (abre
              o carrossel) e botão dentro de botão é HTML inválido — o clique
              acabaria abrindo o menu do usuário em vez do modal. */}
          <div className={`user-chip-area${alertas.total > 0 ? ' com-alerta' : ''}`}>
            <button className="user-chip" onClick={() => setMenuUsuario((v) => !v)}>
              <Avatar nome={profile?.nome} url={profile?.avatar_url} size="md" />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="truncate" style={{ fontWeight: 570, fontSize: '0.88rem' }}>
                  {profile?.nome || 'Usuário'}
                </div>
                <div className="truncate dim small">{infoRole.label || role}</div>
              </div>
              <ChevronDown size={15} style={{ color: 'var(--text-3)', transform: menuUsuario ? 'rotate(180deg)' : 'none', transition: 'transform .18s' }} />
            </button>

            {/* O que ficou em aberto depois que o pop-up saiu da frente. */}
            {alertas.total > 0 && (
              <button
                type="button"
                className={`chip-alerta${alertas.pendencias.length > 0 ? ' atrasado' : ''}`}
                onClick={() => setVerAlertas(true)}
                title={recadoAlertas(alertas)}
                aria-label={`Ver pendências: ${recadoAlertas(alertas)}`}
              >
                <Bell size={18} />
                <span className="chip-alerta-num">
                  <span>{alertas.total > 9 ? '9+' : alertas.total}</span>
                </span>
              </button>
            )}
          </div>

          {menuUsuario && (
            <div className="col" style={{ gap: 4, marginTop: 8 }}>
              <NavLink to="/perfil" className="nav-item">
                <User size={17} /> Meu perfil
              </NavLink>
              <button className="nav-item" style={{ border: 'none', background: 'none', cursor: 'pointer', width: '100%' }} onClick={alternarTema}>
                {tema === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
                {tema === 'dark' ? 'Tema claro' : 'Tema escuro'}
              </button>
              <button className="nav-item" style={{ border: 'none', background: 'none', cursor: 'pointer', width: '100%', color: '#fca5a5' }} onClick={sair}>
                <LogOut size={17} /> Sair
              </button>
            </div>
          )}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <MenuMobileBtn onClick={() => setAberto(true)} />
          <span className="topbar-title">{tituloPagina || 'GJITSU'}</span>
          <div className="topbar-spacer" />
          <SeletorAcademia />
          <button className="icon-btn" onClick={alternarTema} aria-label="Alternar tema">
            {tema === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </header>

        <AvisoAssinatura />
        <Outlet />
      </div>

      <nav className="bottom-nav">
        {mobile.map(({ to, label, icon: Icon, fim }) => (
          <NavLink key={to} to={to} end={fim} className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon size={19} />
            {label}
          </NavLink>
        ))}
      </nav>

      {/* avisos no ar que a pessoa ainda não confirmou — por cima de qualquer tela */}
      <AvisosPopup />

      {/* mensalidade vencida: aparece ao abrir o aplicativo e pode ser fechada.
          Vem DEPOIS do aviso de propósito — os dois usam portal para o body, e
          o último entra por cima. Este fecha num clique; o aviso, que trava a
          tela até a confirmação, fica embaixo esperando a vez. */}
      <PendenciasPopup />

      {/* o carrossel que o sino abre: tudo o que está em aberto, a pedido da
          pessoa. Fica por último — é o único que ela mesma mandou abrir, e
          precisa vir por cima dos dois pop-ups automáticos. */}
      {verAlertas && (
        <AlertasModal
          avisos={alertas.avisos}
          pendencias={alertas.pendencias}
          feedbacks={alertas.feedbacks}
          onFechar={() => setVerAlertas(false)}
        />
      )}

      {/* o aceite da política. É o ÚLTIMO da pilha porque é o que mais trava:
          sem ele, nada do resto deveria estar sendo usado. Só aparece para quem
          ainda não aceitou a versão em vigor. */}
      <TermosPopup />
    </div>
  )
}

/**
 * A academia em que se está trabalhando. Com uma só, vira apenas o rótulo —
 * o seletor aparece para quem administra mais de uma (ADM e Mestre ADM).
 */
function SeletorAcademia() {
  const { academias, academiaId, academia, definir, varias } = useAcademia()

  if (!academias.length) return null

  if (!varias) {
    return (
      <Badge tom="brand" className="hide-sm">
        <Building2 size={12} /> {academia?.nome}
      </Badge>
    )
  }

  // com várias academias o seletor aparece SEMPRE, inclusive no celular:
  // sem ele não há como trocar de contexto
  return (
    <div className={`topbar-academia${academiaId ? '' : ' pendente'}`}>
      <Building2 size={14} />
      <SelectMenu
        value={academiaId}
        onChange={(e) => definir(e.target.value)}
        placeholder="Escolha a academia…"
        options={academias.map((a) => ({ value: a.id, label: a.nome }))}
        aria-label="Academia em que você está trabalhando"
      />
    </div>
  )
}

/** Botão de menu que só aparece abaixo de 960px. */
function MenuMobileBtn({ onClick }) {
  return (
    <>
      <style>{`
        .menu-mobile { display: none; }
        .hide-sm { display: inline-flex; }
        @media (max-width: 960px) { .menu-mobile { display: grid; } }
        @media (max-width: 620px) { .hide-sm { display: none; } }
      `}</style>
      <button className="icon-btn menu-mobile" onClick={onClick} aria-label="Abrir menu">
        <Menu size={19} />
      </button>
    </>
  )
}
