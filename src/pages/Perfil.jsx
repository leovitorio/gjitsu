import { useEffect, useState } from 'react'
import { Award, KeyRound, LogOut, Mail, Pencil, Phone, Save, Shield, Ticket, Trash2, User } from 'lucide-react'
import FotoPerfil from '../components/FotoPerfil'
import MinhaUnidade from '../components/MinhaUnidade'
import MeusDependentes from '../components/MeusDependentes'
import MeusFeedbacks from '../components/MeusFeedbacks'
import TempoDeTreino from '../components/TempoDeTreino'
import NotificacoesCard from '../components/NotificacoesCard'
import PrivacidadeCard from '../components/PrivacidadeCard'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useConfirm } from '../lib/confirm'
import { useToast } from '../lib/toast'
import BaixarCertificado from '../components/BaixarCertificado'
import { ACOES, FAIXAS, FAIXA_MAP, maxGraus, ROLE_INFO, TERMOS_VERSAO } from '../lib/constants'
import { cpf as fmtCpf, data, dataHora, hojeISO } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Belt,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Textarea,
} from '../components/ui'

const ROTULO_ACAO = {
  criarAcademia: 'Criar as próprias academias',
  editarAcademia: 'Editar academias',
  excluirAcademia: 'Excluir academias',
  verTodasAcademias: 'Ver todas as academias do sistema',
  gerenciarFiliais: 'Criar e editar filiais',
  gerenciarEquipe: 'Gerenciar a equipe',
  gerenciarAlunos: 'Gerenciar alunos',
  gerenciarHorarios: 'Criar e editar horários de treino',
  verPresencas: 'Consultar a frequência dos alunos',
  graduar: 'Conceder graduação',
  graduarFaixaPreta: 'Conceder faixa preta ou acima',
  corrigirGraduacao: 'Corrigir ou excluir graduações registradas',
  verFinanceiro: 'Consultar o financeiro',
  gerenciarFinanceiro: 'Lançar pagamentos, marcar meses pagos e o dia de vencimento',
  gerenciarPlanos: 'Criar planos',
  publicarAviso: 'Publicar avisos (pop-up com confirmação de leitura)',
  gerenciarLoja: 'Publicar produtos na loja e tratar os pedidos',
  gerarConvite: 'Criar links de convite e aprovar participações',
  darFeedback: 'Escrever feedback para os alunos sobre desempenho e comportamento',
}

/* =========================== Minha graduação ============================ */
/**
 * A própria pessoa acompanhando a preparação para a próxima faixa.
 *
 * Vale para QUALQUER perfil: quem dirige a academia também treina e também é
 * graduado — em geral pelo mestre dele, de fora. Sem isto, o dono da academia
 * era o único que não conseguia ver o próprio histórico.
 *
 * `livre`: a pessoa não participa de nenhuma academia, então não há mestre
 * para registrar a faixa — ela mesma declara (public.declarar_graduacao). Na
 * academia, a graduação volta a ser dela, e o banco recusa a declaração.
 */
const descrever = (faixa, graus) =>
  `${FAIXA_MAP[faixa]?.label ?? faixa}${Number(graus) > 0 ? ` · ${graus}º grau` : ''}`

function MinhaGraduacao({ profile, livre, onMudou }) {
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [graduacoes, setGraduacoes] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [versao, setVersao] = useState(0)
  const [form, setForm] = useState(null)
  const [salvando, setSalvando] = useState(false)

  useEffect(() => {
    if (!profile?.id) return
    let vivo = true

    supabase
      .from('graduacoes')
      .select('id, faixa, graus, data, observacao, academia_id, concedida_por')
      .eq('aluno_id', profile.id)
      .order('data', { ascending: false })
      .then(({ data: linhas }) => {
        if (!vivo) return
        setGraduacoes(linhas ?? [])
        setCarregando(false)
      })

    return () => { vivo = false }
  }, [profile?.id, versao])

  if (!profile?.id) return null

  const declarada = (g) => !g.academia_id && g.concedida_por === profile.id

  function mudou() {
    setVersao((v) => v + 1)
    onMudou?.()
  }

  async function salvar(e) {
    e.preventDefault()
    setSalvando(true)
    const { error } = await supabase.rpc('declarar_graduacao', {
      p_faixa: form.faixa,
      p_graus: Number(form.graus),
      p_data: form.data || null,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    setForm(null)
    mudou()
    sucesso('Graduação atualizada.')
  }

  async function remover(g) {
    const ok = await confirmar({
      titulo: 'Remover esta graduação?',
      item: `${descrever(g.faixa, g.graus)} · ${data(g.data)}`,
      confirmar: 'Remover',
    })
    if (!ok) return
    const { error } = await supabase.rpc('excluir_graduacao_declarada', { p_id: g.id })
    if (error) return toastErro(traduzErro(error))
    mudou()
    sucesso('Graduação removida.')
  }

  const abrir = () =>
    setForm({ faixa: profile.faixa ?? 'BRANCA', graus: profile.graus ?? 0, data: hojeISO() })

  return (
    <Card>
      <CardHead title="Minha graduação" subtitle="Sua faixa, seu histórico e o tempo que você treinou">
        {livre && <Button icon={Pencil} onClick={abrir}>Atualizar graduação</Button>}
      </CardHead>
      <div className="card-body col" style={{ gap: 14 }}>
        <TempoDeTreino
          alunoId={profile.id}
          academiaId={profile.academia_id}
          ultimaGrad={graduacoes[0]?.data ?? null}
          titulo="Meu tempo de treino"
        />

        {carregando ? (
          <Loading altura={80} />
        ) : graduacoes.length === 0 ? (
          <Empty
            icon={Award}
            title="Sem graduação registrada"
            action={livre && <Button variant="primary" icon={Pencil} onClick={abrir}>Informar minha faixa</Button>}
          >
            {!livre && 'Assim que o seu mestre registrar uma faixa, o histórico aparece aqui.'}
          </Empty>
        ) : (
          <div className="list">
            {graduacoes.map((g) => (
              <div className="list-item" key={g.id}>
                <Belt faixa={g.faixa} graus={g.graus} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="small">
                    {data(g.data)}
                    {declarada(g) && <Badge style={{ marginLeft: 8 }}>Declarada</Badge>}
                  </div>
                  {g.observacao && !declarada(g) && <div className="small dim truncate">{g.observacao}</div>}
                </div>
                <BaixarCertificado graduacao={g} />
                {livre && declarada(g) && (
                  <Button variant="ghost" icon={Trash2} aria-label="Remover graduação" onClick={() => remover(g)} />
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title="Atualizar graduação"
        largura={480}
        footer={
          <>
            <Button onClick={() => setForm(null)}>Cancelar</Button>
            <Button type="submit" form="form-declarar-graduacao" variant="primary" icon={Save} loading={salvando}>
              Salvar
            </Button>
          </>
        }
      >
        {form && (
          <form id="form-declarar-graduacao" className="form-grid" onSubmit={salvar}>
            <Select
              label="Faixa"
              value={form.faixa}
              onChange={(e) =>
                setForm({ ...form, faixa: e.target.value, graus: Math.min(Number(form.graus) || 0, maxGraus(e.target.value)) })
              }
            >
              {FAIXAS.map((f) => <option key={f.valor} value={f.valor}>{f.label}</option>)}
            </Select>
            <Select
              label={`Graus (até ${maxGraus(form.faixa)}º)`}
              value={form.graus}
              onChange={(e) => setForm({ ...form, graus: e.target.value })}
            >
              {Array.from({ length: maxGraus(form.faixa) + 1 }, (_, g) => (
                <option key={g} value={g}>{g}º grau</option>
              ))}
            </Select>
            <Input
              label="Desde quando"
              type="date"
              span2
              max={hojeISO()}
              value={form.data}
              onChange={(e) => setForm({ ...form, data: e.target.value })}
            />
          </form>
        )}
      </Modal>
    </Card>
  )
}

export default function Perfil() {
  const { profile } = useAuth()
  // na abertura, só o resumo está à mão; o formulário espera o cadastro inteiro
  if (!profile || profile.parcial) return <div className="page"><Loading altura={320} /></div>
  return <MeuPerfil />
}

function MeuPerfil() {
  const { profile, role, pode, atualizarPerfil, recarregarPerfil, sair } = useAuth()
  // sem nenhuma academia, a própria pessoa informa a faixa
  const { nenhuma } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()

  const [form, setForm] = useState({
    nome: '',
    telefone: '',
    cpf: '',
    data_nascimento: '',
    peso_kg: '',
    altura_cm: '',
    contato_emergencia: '',
    observacoes: '',
  })
  const [salvando, setSalvando] = useState(false)
  const [senha, setSenha] = useState({ nova: '', confirmar: '' })
  const [trocando, setTrocando] = useState(false)
  // autorização para guardar lesão/restrição/alergia — dado sensível (art. 11)
  const [autSaude, setAutSaude] = useState(false)

  useEffect(() => {
    if (!profile) return
    setForm({
      nome: profile.nome ?? '',
      telefone: profile.telefone ?? '',
      cpf: profile.cpf ?? '',
      data_nascimento: profile.data_nascimento ?? '',
      peso_kg: profile.peso_kg ?? '',
      altura_cm: profile.altura_cm ?? '',
      contato_emergencia: profile.contato_emergencia ?? '',
      observacoes: profile.observacoes ?? '',
    })
    setAutSaude(Boolean(profile.consentimentos?.DADOS_SAUDE))
  }, [profile])

  /*
   * Salvar o cadastro é simples, menos numa coisa: "restrições para o treino"
   * (a coluna `observacoes`) é informação de SAÚDE, que a LGPD trata à parte
   * (art. 11). Ela só pode ser gravada com autorização expressa, e o banco
   * recusa sem o registro. Então a ordem aqui importa: primeiro a autorização,
   * depois o dado. Desmarcar faz o caminho inverso — grava o perfil e revoga,
   * o que apaga o texto no próprio banco.
   */
  async function salvar(e) {
    e.preventDefault()

    const temObs = String(form.observacoes ?? '').trim().length > 0
    if (temObs && !autSaude) {
      return toastErro('Para guardar uma restrição para o treino, marque a autorização logo abaixo do campo.')
    }

    setSalvando(true)

    if (temObs && !profile?.consentimentos?.DADOS_SAUDE) {
      const { error } = await supabase.rpc('registrar_consentimento', {
        p_finalidade: 'DADOS_SAUDE',
        p_versao: TERMOS_VERSAO,
        p_origem: 'PERFIL',
      })
      if (error) {
        setSalvando(false)
        return toastErro(traduzErro(error))
      }
    }

    const payload = Object.fromEntries(
      Object.entries(form).map(([k, v]) => [k, v === '' ? null : v]),
    )
    const r = await atualizarPerfil(payload)

    if (!r?.erro && !autSaude && profile?.consentimentos?.DADOS_SAUDE) {
      await supabase.rpc('revogar_consentimento', { p_finalidade: 'DADOS_SAUDE' })
      await recarregarPerfil()
    }

    setSalvando(false)
    if (r?.erro) return toastErro(r.erro)
    sucesso('Perfil atualizado.')
  }

  async function trocarSenha(e) {
    e.preventDefault()
    if (senha.nova.length < 6) return toastErro('A nova senha deve ter no mínimo 6 caracteres.')
    if (senha.nova !== senha.confirmar) return toastErro('As senhas não conferem.')

    setTrocando(true)
    const { error } = await supabase.auth.updateUser({ password: senha.nova })
    setTrocando(false)
    if (error) return toastErro(traduzErro(error))
    setSenha({ nova: '', confirmar: '' })
    sucesso('Senha alterada.')
  }

  const info = ROLE_INFO[role] ?? {}

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-actions">
          <Button variant="ghost" icon={LogOut} onClick={sair} style={{ color: '#fca5a5' }}>Sair da conta</Button>
        </div>
      </div>

      <div className="hero">
        <FotoPerfil size="xl" />
        <div style={{ flex: 1, minWidth: 220 }}>
          <h2>{profile?.nome}</h2>
          <div className="row-tight" style={{ marginTop: 6 }}>
            <Badge className={info.cor}>{info.label}</Badge>
            {profile?.academia?.nome && <Badge tom="accent">{profile.academia.nome}</Badge>}
            {profile?.filial?.nome && <Badge tom="info">{profile.filial.nome}</Badge>}
          </div>
          <div className="small dim" style={{ marginTop: 8 }}>
            {profile?.email} · membro desde {data(profile?.created_at)}
            {profile?.ultimo_acesso ? ` · último acesso ${dataHora(profile.ultimo_acesso)}` : ''}
          </div>
        </div>
        {profile?.faixa && (
          <div className="col" style={{ gap: 4, alignItems: 'center' }}>
            <span className="small dim">Graduação atual</span>
            <Belt faixa={profile.faixa} graus={profile.graus} tamanho="g" />
          </div>
        )}
      </div>

      <MinhaUnidade />

      <MeusDependentes />

      {/* vem ANTES da graduação: é o que o alerta da barra lateral manda a
          pessoa ler, e abrir esta tela é o que marca como lido */}
      <MeusFeedbacks />

      <MinhaGraduacao profile={profile} livre={nenhuma} onMudou={recarregarPerfil} />

      <div className="grid grid-2">
        <Card>
          <CardHead title="Dados pessoais" subtitle="Mantenha seu cadastro atualizado" />
          <form className="card-body" onSubmit={salvar}>
            <div className="form-grid">
              <Input label="Nome completo" span2 icon={User} value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} required />
              <Input label="Telefone" icon={Phone} value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} />
              <Input label="CPF" value={form.cpf} onChange={(e) => setForm({ ...form, cpf: e.target.value })} placeholder="000.000.000-00" />
              <Input label="Data de nascimento" type="date" value={form.data_nascimento} onChange={(e) => setForm({ ...form, data_nascimento: e.target.value })} />
              <Input label="Peso (kg)" type="number" step="0.1" value={form.peso_kg} onChange={(e) => setForm({ ...form, peso_kg: e.target.value })} />
              <Input label="Altura (cm)" type="number" value={form.altura_cm} onChange={(e) => setForm({ ...form, altura_cm: e.target.value })} />
              <Input
                label="Contato de emergência"
                span2
                placeholder="Ex.: Maria Silva (esposa) · (11) 99999-0000"
                hint="Quem avisar em caso de emergência — nome e telefone."
                value={form.contato_emergencia}
                onChange={(e) => setForm({ ...form, contato_emergencia: e.target.value })}
              />
              {/* a pergunta delimita a resposta: o professor precisa saber o
                  que EVITAR, não o seu prontuário. Daí o rótulo estreito, a
                  dica explícita e o teto de 300 (o banco repete a regra) */}
              <Textarea
                label="Restrições para o treino"
                hint="O que o professor precisa saber antes de conduzir o treino. Não escreva diagnóstico, medicação nem laudo médico."
                span2
                rows={2}
                maxLength={300}
                placeholder="Ex.: joelho direito — evitar quedas e pressão de joelho"
                value={form.observacoes}
                onChange={(e) => setForm({ ...form, observacoes: e.target.value })}
              />
            </div>

            {/* o aceite fica COLADO no campo que ele autoriza: consentimento
                para dado sensível tem de ser específico e destacado (art. 11) */}
            <label className="xp-consentimento" style={{ marginTop: 10 }}>
              <input
                type="checkbox"
                checked={autSaude}
                onChange={(e) => setAutSaude(e.target.checked)}
              />
              <span className="small">
                Autorizo que a restrição acima seja guardada e mostrada a quem conduz os meus
                treinos. Cada acesso da equipe fica registrado, e eu posso retirar esta autorização
                quando quiser — o texto é apagado junto.
              </span>
            </label>

            <div className="row" style={{ marginTop: 14 }}>
              <Button type="submit" variant="primary" icon={Save} loading={salvando}>Salvar alterações</Button>
            </div>
          </form>
        </Card>

        <div className="col">
          <NotificacoesCard />

          <Card>
            <CardHead title="Segurança" subtitle="Alterar a senha de acesso" />
            <form className="card-body" onSubmit={trocarSenha}>
              <div className="form-grid">
                <Input label="Nova senha" type="password" icon={KeyRound} value={senha.nova} onChange={(e) => setSenha({ ...senha, nova: e.target.value })} minLength={6} autoComplete="new-password" />
                <Input label="Confirmar senha" type="password" icon={KeyRound} value={senha.confirmar} onChange={(e) => setSenha({ ...senha, confirmar: e.target.value })} minLength={6} autoComplete="new-password" />
              </div>
              <div className="row" style={{ marginTop: 14 }}>
                <Button type="submit" icon={KeyRound} loading={trocando} disabled={!senha.nova}>Alterar senha</Button>
              </div>
            </form>
          </Card>

          <Card>
            <CardHead title="Permissões do seu perfil" subtitle={info.descricao} />
            <div className="card-body">
              <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 8 }}>
                {ACOES.map((acao) => {
                  const liberado = pode(acao)
                  return (
                    <div
                      key={acao}
                      className="row-tight small"
                      style={{ opacity: liberado ? 1 : 0.45, padding: '6px 0' }}
                    >
                      <Shield size={14} color={liberado ? 'var(--ok)' : 'var(--text-3)'} />
                      <span>{ROTULO_ACAO[acao] ?? acao}</span>
                    </div>
                  )
                })}
              </div>
            </div>
          </Card>

          {role === 'ALUNO' && (
            <Alert tom="info" icon={Mail}>
              Precisa mudar de filial? Fale com o professor responsável pela sua unidade.
            </Alert>
          )}
        </div>
      </div>

      {/* os direitos do titular (LGPD, art. 18) ficam no fim da própria tela
          onde ele vê os dados — é onde a pergunta "e o que é feito com isso?"
          aparece na cabeça de quem está lendo */}
      <PrivacidadeCard />
    </div>
  )
}
