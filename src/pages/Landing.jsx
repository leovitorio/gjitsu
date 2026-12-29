import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  DollarSign,
  GraduationCap,
  Handshake,
  ListChecks,
  LogIn,
  MapPin,
  Megaphone,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Tag,
  Ticket,
  Timer,
  Users,
} from 'lucide-react'
import { useAuth } from '../lib/auth'
import { Badge } from '../components/ui'
import Logo, { LogoMark } from '../components/Logo'

// o que chegou por último: cada card diz o que é e o que a academia ganha com ele
const NOVIDADES = [
  {
    icon: Handshake,
    titulo: 'Treino livre',
    texto:
      'A academia publica quando o tatame está aberto a visitantes, e qualquer pessoa encontra onde e quando treinar — sem precisar de conta.',
    vantagens: ['Traz gente de outras academias para o seu tatame', 'Uma vez ou toda semana, sempre com a próxima data'],
    link: { to: '/treino-livre', label: 'Ver treinos livres' },
  },
  {
    icon: Timer,
    titulo: 'Cronômetro aberto',
    texto:
      'Rounds, descanso e contagem regressiva, com campainha na largada e alarme no fim. Abre direto, sem conta e sem instalar nada.',
    vantagens: ['Funciona sem rede — os sons são gerados no próprio aparelho', 'Janela flutuante para deixar na beira do tatame'],
    link: { to: '/cronometro', label: 'Abrir o cronômetro' },
  },
  {
    icon: Tag,
    titulo: 'Marketplace público',
    texto:
      'Kimonos, faixas, rash guards e mochilas à venda ou para doação, anunciados por quem treina e pelas lojas das academias.',
    vantagens: ['Os produtos da sua loja aparecem para todo mundo', 'A conversa vai direto pelo WhatsApp'],
    link: { to: '/marketplace', label: 'Abrir o marketplace' },
  },
  {
    icon: ShoppingBag,
    titulo: 'Loja da academia',
    texto: 'Publique o que a academia vende, com fotos, tamanhos e estoque. O aluno reserva pelo app e retira na recepção.',
    vantagens: ['Sem estoque, o pedido vira encomenda — a venda não se perde', 'Pedidos, pagamento e entrega num lugar só'],
  },
  {
    icon: Megaphone,
    titulo: 'Avisos com confirmação',
    texto:
      'O aviso aparece em pop-up até cada integrante confirmar a leitura, e pode se repetir todo mês — como o lembrete de vencimento.',
    vantagens: ['Ninguém mais diz que não sabia', 'Você vê quem já leu'],
  },
  {
    icon: ListChecks,
    titulo: 'Controle de mensalidades',
    texto: 'Uma grade com os alunos e os meses do ano: um clique marca como pago. O dia de vencimento é o da sua academia.',
    vantagens: ['Quem está em atraso salta aos olhos', 'Funciona com ou sem plano cadastrado'],
  },
]

const RECURSOS = [
  {
    icon: Building2,
    titulo: 'Academia e filiais',
    texto:
      'Uma rede, várias unidades. Cada filial com sua grade, sua equipe e seus alunos — e as permissões separadas por unidade.',
  },
  {
    icon: CalendarClock,
    titulo: 'Grade de horários',
    texto:
      'Monte o treino uma vez e aplique a vários dias e filiais de uma só vez. Kimono ou No-Gi, misto, masculino ou feminino.',
  },
  {
    icon: CalendarCheck,
    titulo: 'Check-in pelo aluno',
    texto:
      'Cada um marca a própria presença pelo celular, em qualquer unidade da academia. Sem chamada, sem papel.',
  },
  {
    icon: GraduationCap,
    titulo: 'Graduações',
    texto: 'Histórico de faixa e graus de cada aluno, com o tempo treinado em cada técnica para decidir a graduação.',
  },
  {
    icon: DollarSign,
    titulo: 'Financeiro',
    texto:
      'Planos e mensalidades com baixa de pagamento, controle de inadimplência e receita do mês.',
  },
  {
    icon: Ticket,
    titulo: 'Convite por link',
    texto:
      'Compartilhe o link da academia. Quem abre solicita participação e você aprova — individualmente ou em lote.',
  },
]

const PASSOS = [
  {
    n: 1,
    titulo: 'Crie sua academia',
    texto: 'Cadastre-se, crie a academia e a unidade matriz já vem junto. Depois é só abrir as outras filiais.',
  },
  {
    n: 2,
    titulo: 'Monte a grade',
    texto: 'Defina os treinos da semana — dias, horários, tipo, público e professores — para todas as unidades de uma vez.',
  },
  {
    n: 3,
    titulo: 'Chame o seu time',
    texto: 'Compartilhe o link de convite. Alunos e equipe solicitam entrada e você aprova quem faz parte.',
  },
  {
    n: 4,
    titulo: 'Acompanhe o tatame',
    texto: 'Presenças, graduações, mensalidades, loja e avisos — tudo acompanhado num painel só.',
  },
]

export default function Landing() {
  const { autenticado } = useAuth()

  return (
    <div className="lp">
      <header className="lp-nav">
        <Logo size={36} />

        <nav className="lp-nav-links">
          <a href="#novidades">Novidades</a>
          <a href="#recursos">Recursos</a>
          <a href="#como">Como funciona</a>
          <Link to="/vitrine">Academias</Link>
          <Link to="/marketplace">Marketplace</Link>
          <Link to="/treino-livre">Treino livre</Link>
          <Link to="/cronometro">Cronômetro</Link>
          <Link to="/mapa">Mapa</Link>
        </nav>

        <div className="row-tight">
          {autenticado ? (
            <Link to="/" className="btn btn-primary">
              Ir para o painel <ArrowRight size={16} />
            </Link>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost lp-so-desktop">
                <LogIn size={16} /> Entrar
              </Link>
              <Link to="/login" className="btn btn-primary">
                Criar conta
              </Link>
            </>
          )}
        </div>
      </header>

      {/* ------------------------------ hero ------------------------------ */}
      <section className="lp-hero">
        <div className="lp-hero-texto">
          <Badge tom="brand">
            <ShieldCheck size={12} /> Feito para academias de artes marciais
          </Badge>

          <h1>
            A sua academia inteira
            <span className="lp-destaque"> em um só lugar.</span>
          </h1>

          <p>
            Filiais, grade de horários, presença dos alunos, graduações e mensalidades — e agora
            loja, avisos com confirmação de leitura, marketplace e treino livre. O GJITSU organiza a
            rotina do tatame e ainda leva gente nova até ele.
          </p>

          <div className="row" style={{ gap: 10 }}>
            <Link to={autenticado ? '/' : '/login'} className="btn btn-primary btn-lg">
              {autenticado ? 'Ir para o painel' : 'Começar agora'} <ArrowRight size={17} />
            </Link>
            <Link to="/vitrine" className="btn btn-lg">
              <MapPin size={17} /> Encontrar uma academia
            </Link>
          </div>

          <div className="lp-selos">
            <span><CheckCircle2 size={14} /> Cadastro sem confirmação de e-mail</span>
            <span><CheckCircle2 size={14} /> Instala no Android e no iPhone</span>
            <span><CheckCircle2 size={14} /> Dados isolados por academia</span>
          </div>
        </div>

        {/* prévia estilizada do produto, sem screenshot */}
        <div className="lp-preview" aria-hidden="true">
          <div className="lp-preview-topo">
            <LogoMark size={26} />
            <span className="small" style={{ fontWeight: 600 }}>Painel</span>
            <span className="lp-preview-pontos"><i /><i /><i /></span>
          </div>

          <div className="lp-preview-stats">
            <div><b>128</b><span>Alunos</span></div>
            <div><b>4</b><span>Filiais</span></div>
            <div><b>37</b><span>Check-ins hoje</span></div>
          </div>

          <div className="lp-preview-linha">
            <span className="lp-preview-hora">19:00</span>
            <div>
              <b>Kimono · Adulto</b>
              <span>Unidade Centro · Prof. Rafael</span>
            </div>
            <span className="lp-preview-tag">Presente</span>
          </div>
          <div className="lp-preview-linha">
            <span className="lp-preview-hora">20:30</span>
            <div>
              <b>No-Gi · Competição</b>
              <span>Unidade Norte · Prof. Ana</span>
            </div>
            <span className="lp-preview-tag alt">Hoje</span>
          </div>
          <div className="lp-preview-linha">
            <span className="lp-preview-hora">10:00</span>
            <div>
              <b>Treino livre · Sábado</b>
              <span>Aberto a visitantes · Unidade Sul</span>
            </div>
            <span className="lp-preview-tag alt">Sáb</span>
          </div>
        </div>
      </section>

      {/* ---------------------------- novidades --------------------------- */}
      <section className="lp-secao lp-secao-alt" id="novidades">
        <div className="lp-secao-cab">
          <Badge tom="brand"><Sparkles size={12} /> Novidades</Badge>
          <h2>O que chegou para a sua academia</h2>
          <p>Mais motivos para o aluno abrir o app — e para a academia vender, avisar e receber.</p>
        </div>

        <div className="lp-grid lp-grid-3">
          {NOVIDADES.map(({ icon: Icon, titulo, texto, vantagens, link }) => (
            <article className="lp-card lp-novo" key={titulo}>
              <div className="lp-novo-topo">
                <span className="lp-card-ico"><Icon size={20} /></span>
                <span className="lp-novo-selo">Novo</span>
              </div>
              <h3>{titulo}</h3>
              <p>{texto}</p>
              <ul className="lp-vantagens">
                {vantagens.map((v) => (
                  <li key={v}><CheckCircle2 size={14} /> {v}</li>
                ))}
              </ul>
              {link && (
                <Link to={link.to} className="lp-novo-link">
                  {link.label} <ArrowRight size={14} />
                </Link>
              )}
            </article>
          ))}
        </div>
      </section>

      {/* ---------------------------- recursos ---------------------------- */}
      <section className="lp-secao" id="recursos">
        <div className="lp-secao-cab">
          <h2>Tudo o que a academia usa no dia a dia</h2>
          <p>Sem planilha paralela, sem caderno na recepção.</p>
        </div>

        <div className="lp-grid lp-grid-3">
          {RECURSOS.map(({ icon: Icon, titulo, texto }) => (
            <article className="lp-card" key={titulo}>
              <span className="lp-card-ico"><Icon size={20} /></span>
              <h3>{titulo}</h3>
              <p>{texto}</p>
            </article>
          ))}
        </div>
      </section>

      {/* -------------------------- como funciona -------------------------- */}
      <section className="lp-secao" id="como">
        <div className="lp-secao-cab">
          <h2>Do zero ao primeiro check-in</h2>
          <p>Quatro passos — o resto o app cuida.</p>
        </div>

        <ol className="lp-passos">
          {PASSOS.map(({ n, titulo, texto }) => (
            <li key={n}>
              <span className="lp-passo-n">{n}</span>
              <div>
                <b>{titulo}</b>
                <p>{texto}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* ------------------------------ CTA ------------------------------- */}
      <section className="lp-cta">
        <Users size={30} />
        <h2>Pronto para organizar a sua academia?</h2>
        <p>Crie a conta, cadastre a academia e chame o seu time pelo link de convite.</p>
        <Link to={autenticado ? '/' : '/login'} className="btn btn-primary btn-lg">
          {autenticado ? 'Ir para o painel' : 'Criar conta grátis'} <ArrowRight size={17} />
        </Link>
      </section>

      <footer className="lp-rodape">
        <Logo size={30} subtitulo={null} />
        <div className="lp-nav-links">
          <Link to="/vitrine">Vitrine de academias</Link>
          <Link to="/marketplace">Marketplace</Link>
          <Link to="/treino-livre">Treino livre</Link>
          <Link to="/cronometro">Cronômetro</Link>
          <Link to="/mapa">Mapa de unidades</Link>
          <Link to="/privacidade">Privacidade e termos</Link>
          <Link to="/login">Entrar</Link>
        </div>
        <span className="small dim">© {new Date().getFullYear()} GJITSU</span>
      </footer>
    </div>
  )
}
