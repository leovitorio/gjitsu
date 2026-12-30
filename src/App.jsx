import { Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth'
import Layout from './components/Layout'
import Protetor from './components/Protetor'
import { Empty, Loading } from './components/ui'
import { LogoMark } from './components/Logo'
import { ShieldOff } from 'lucide-react'
import { useAcademia } from './lib/academia'
import { EQUIPE, ROLE_INFO, quemPode } from './lib/constants'
import { tela } from './lib/telas'

// cada tela vem no próprio arquivo, quando é aberta (lib/telas.js)
const Auth = tela('/login')
const Dashboard = tela('/')
const Academias = tela('/academias')
const Filiais = tela('/filiais')
const Horarios = tela('/horarios')
const Calendario = tela('/calendario')
const Graduacao = tela('/graduacao')
const Tecnicas = tela('/tecnicas')
const Catracas = tela('/catracas')
const Planejamento = tela('/planejamento')
const CheckIn = tela('/checkin')
const CheckinClass = tela('/checkin-class')
const Presencas = tela('/presencas')
const Experimentais = tela('/experimentais')
const Cronometro = tela('/cronometro')
const Alunos = tela('/alunos')
const Usuarios = tela('/usuarios')
const UsuariosSistema = tela('/sistema/usuarios')
const Assinaturas = tela('/sistema/assinaturas')
const MinhaAssinatura = tela('/assinatura')
const Convites = tela('/convites')
const Avisos = tela('/avisos')
const Loja = tela('/loja')
const Marketplace = tela('/marketplace')
const TreinoLivre = tela('/treino-livre')
const Entrar = tela('/entrar')
const Mapa = tela('/mapa')
const Vitrine = tela('/vitrine')
const Landing = tela('/sobre')
const Financeiro = tela('/mensalidades')
const Perfil = tela('/perfil')
const Privacidade = tela('/privacidade')

function Splash() {
  return (
    <div className="splash">
      <LogoMark size={64} />
      <span className="spinner" />
      <span className="small dim">Carregando o GJITSU…</span>
    </div>
  )
}

/**
 * Bloqueia rotas por perfil.
 *
 * O papel que vale é o da ACADEMIA carregada — o mesmo que monta o menu.
 * Antes a rota olhava o papel global do perfil e o menu o da academia, e os
 * dois discordavam: quem a direção promoveu a professor (a promoção vive no
 * vínculo, não no perfil) via "Alunos" no menu e dava de cara com "acesso
 * restrito" ao clicar.
 */
function Protegida({ roles, criador = false, children }) {
  const { role } = useAuth()
  const { papel, carregando, podeCriarAcademia } = useAcademia()
  const papelAtual = papel ?? role

  // enquanto as academias carregam o papel ainda não é conhecido: negar agora
  // piscaria "acesso restrito" para quem tem acesso
  if (carregando) return <div className="page"><Loading altura={320} /></div>

  // `criador`: quem pode criar academia entra mesmo sem o papel na carregada
  // (o Mestre ADM que ainda é aluno na academia em que treina)
  if (roles && !roles.includes(papelAtual) && !(criador && podeCriarAcademia)) {
    return (
      <div className="page">
        <div className="card">
          <Empty icon={ShieldOff} title="Acesso restrito">
            Seu perfil ({ROLE_INFO[papelAtual]?.label ?? papelAtual}) não tem permissão para
            abrir esta área.
          </Empty>
        </div>
      </div>
    )
  }
  return children
}

// As telas de fora do menu passam por aqui; as de dentro têm a mesma rede no Layout
// (o menu continua no lugar enquanto a tela chega).
export default function App() {
  const { pathname } = useLocation()
  return (
    <Protetor chave={pathname}>
      <Suspense fallback={<Splash />}>
        <Rotas />
      </Suspense>
    </Protetor>
  )
}

function Rotas() {
  const { autenticado, carregando } = useAuth()

  if (carregando) return <Splash />

  // Área pública: apresentação, mapa e login.
  // O link de convite (/entrar/:token) cai no login e, ao autenticar, a mesma
  // URL passa a resolver na página de solicitação — sem perder o convite.
  if (!autenticado) {
    return (
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/mapa" element={<Mapa />} />
        <Route path="/vitrine" element={<Vitrine />} />
        <Route path="/vitrine/:slug" element={<Vitrine />} />
        <Route path="/marketplace/:secao?" element={<Marketplace />} />
        <Route path="/treino-livre" element={<TreinoLivre />} />
        {/*
          O cronômetro é PÚBLICO: é uma ferramenta de tatame que não lê nem
          escreve nada do banco — rounds, descanso e som saem todos da
          configuração guardada no próprio aparelho. Exigir conta para usar um
          cronômetro seria cobrar cadastro por nada.
          Logado, ele continua dentro do Layout (com o menu); aqui, sozinho.
        */}
        <Route path="/cronometro" element={<Cronometro />} />
        {/* a política precisa ser legível ANTES do aceite: o link do cadastro
            aponta para cá, e quem não tem conta tem de conseguir abrir */}
        <Route path="/privacidade" element={<Privacidade />} />
        <Route path="/login" element={<Auth />} />
        <Route path="/entrar/:token" element={<Auth />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    )
  }

  return (
    <Routes>
      {/* fora do Layout: ocupam a tela inteira */}
      <Route path="/mapa" element={<Mapa />} />
      {/* a vitrine é pública: a mesma página para quem está logado ou não */}
      <Route path="/vitrine" element={<Vitrine />} />
      <Route path="/vitrine/:slug" element={<Vitrine />} />
      {/* o marketplace também é público: logado, ganha "Anunciar" e "Meus anúncios" */}
      <Route path="/marketplace/:secao?" element={<Marketplace />} />
      {/* o treino livre também: a direção e o professor ganham "Publicar" (a RLS repete) */}
      <Route path="/treino-livre" element={<TreinoLivre />} />
      <Route path="/privacidade" element={<Privacidade />} />
      <Route path="/sobre" element={<Landing />} />
      <Route path="/login" element={<Navigate to="/" replace />} />

      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route
          path="academias"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE']} criador>
              <Academias />
            </Protegida>
          }
        />
        <Route
          path="filiais"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR']}>
              <Filiais />
            </Protegida>
          }
        />
        {/* gestão: o aluno vê a grade da unidade dele no Painel */}
        <Route
          path="horarios"
          element={
            <Protegida roles={EQUIPE}>
              <Horarios />
            </Protegida>
          }
        />
        <Route path="turmas" element={<Navigate to="/horarios" replace />} />
        {/* a semana com o planejamento de cada treino: leitura para todos,
            inclusive o aluno — é a aula dele (a RLS de planos já libera) */}
        <Route path="calendario" element={<Calendario />} />
        {/* matriz de graduação e progresso: da equipe (o aluno vê o próprio
            progresso no Painel; a função do banco repete a regra) */}
        <Route
          path="graduacao/:secao?/:listaId?"
          element={
            <Protegida roles={EQUIPE}>
              <Graduacao />
            </Protegida>
          }
        />
        {/* o acervo é ferramenta de quem dá aula (inclusive o instrutor, que
            planeja); para o aluno, o conteúdo chega pelo planejamento */}
        <Route
          path="tecnicas/:secao?"
          element={
            <Protegida roles={EQUIPE}>
              <Tecnicas />
            </Protegida>
          }
        />
        <Route
          path="planejamento"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR']}>
              <Planejamento />
            </Protegida>
          }
        />
        <Route path="checkin" element={<CheckIn />} />
        {/* a aula DADA, para ser paga: quem dá aula registra, o Mestre ADM
            aprova (a função do banco repete a regra) */}
        <Route
          path="checkin-class/:secao?"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR']}>
              <CheckinClass />
            </Protegida>
          }
        />
        <Route path="chamada" element={<Navigate to="/checkin" replace />} />
        {/* ferramenta de tatame: serve ao professor e a quem treina sozinho */}
        <Route path="cronometro" element={<Cronometro />} />
        {/* a loja é de todo integrante; as abas de gestão aparecem só para a
            direção (gerenciarLoja), e a RLS repete a regra */}
        <Route path="loja/:secao?" element={<Loja />} />
        {/* conferência do que os alunos marcaram. O instrutor acompanha; quem
            aprova e exclui é professor para cima (a RLS é que garante) */}
        <Route
          path="presencas/:secao?"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR']}>
              <Presencas />
            </Protegida>
          }
        />
        {/* os pedidos que chegam pela vitrine: dado de contato de quem ainda
            não é aluno, então é da equipe (a RLS repete a regra) */}
        <Route
          path="experimentais/:secao?"
          element={
            <Protegida roles={EQUIPE}>
              <Experimentais />
            </Protegida>
          }
        />
        <Route
          path="alunos"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR']}>
              <Alunos />
            </Protegida>
          }
        />
        <Route
          path="usuarios"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR']}>
              <Usuarios />
            </Protegida>
          }
        />
        {/* visão global do gestor do sistema — a única tela fora do recorte
            por academia, por isso exclusiva do ADM */}
        <Route
          path="sistema/usuarios"
          element={
            <Protegida roles={['ADM']}>
              <UsuariosSistema />
            </Protegida>
          }
        />
        {/* planos e assinaturas: quem cria academias e unidades, e quantas.
            Exclusiva do ADM (a RLS de assinaturas repete a regra) */}
        <Route
          path="sistema/assinaturas/:secao?"
          element={
            <Protegida roles={['ADM']}>
              <Assinaturas />
            </Protegida>
          }
        />
        {/* controle de acesso (catracas): configuração da academia, da direção */}
        <Route
          path="catracas"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE']}>
              <Catracas />
            </Protegida>
          }
        />
        <Route
          path="convites/:secao?"
          element={
            <Protegida roles={['ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR']}>
              <Convites />
            </Protegida>
          }
        />
        {/* avisos em pop-up com confirmação de leitura: publicar é da direção
            (a policy repete a regra) */}
        <Route
          path="avisos/:secao?"
          element={
            <Protegida roles={quemPode('publicarAviso')}>
              <Avisos />
            </Protegida>
          }
        />
        {/* link público de convite — precisa estar logado, mas é aberto a qualquer perfil */}
        <Route path="entrar/:token" element={<Entrar />} />
        {/* mesma regra da matriz (verFinanceiro); as mensalidades do próprio
            aluno aparecem no Painel dele */}
        {['mensalidades', 'caixa', 'planos'].map((p) => (
          <Route
            key={p}
            // opcional na mesma rota: trocar de submenu mantém o mês e a unidade escolhidos
            path={p === 'caixa' ? 'caixa/:secao?' : p}
            element={
              <Protegida roles={quemPode('verFinanceiro')}>
                <Financeiro tela={p === 'mensalidades' ? 'controle' : p} />
              </Protegida>
            }
          />
        ))}
        {/* o endereço antigo, de quando as três eram abas: links salvos continuam valendo */}
        <Route path="financeiro" element={<Navigate to="/mensalidades" replace />} />
        {/* a assinatura de quem está logado: a RLS só devolve a própria */}
        <Route path="assinatura" element={<MinhaAssinatura />} />
        <Route path="perfil" element={<Perfil />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}
