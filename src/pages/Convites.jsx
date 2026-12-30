import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import {
  Check,
  CheckCheck,
  Copy,
  ExternalLink,
  Link2,
  Link2Off,
  MapPin,
  MessageCircle,
  Plus,
  Share2,
  Trash2,
  TriangleAlert,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { ROLE_INFO, rolesGerenciaveis } from '../lib/constants'
import { data, dataHora, numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Stat,
  StatusBadge,
  TableWrap,
} from '../components/ui'

import { copiarTexto, enderecoBase, linkConvite, linkSoLocal } from '../lib/convite'

// o submenu: /convites (solicitações), /convites/links e /convites/historico
const SECOES = ['links', 'historico']

export default function Convites() {
  const { profile } = useAuth()
  // papel e permissões da academia carregada
  const { academiaId, academia, papel: role, pode } = useAcademia()
  const { sucesso, erro: toastErro, info } = useToast()
  const confirmar = useConfirm()

  const { secao } = useParams()
  const aba = SECOES.includes(secao) ? secao : 'solicitacoes'
  const [links, setLinks] = useState([])
  const [solicitacoes, setSolicitacoes] = useState([])
  const [filiais, setFiliais] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [marcadas, setMarcadas] = useState([])
  const [criando, setCriando] = useState(null)
  // o link aberto na janela de compartilhar (recém-criado ou escolhido na lista)
  const [gerado, setGerado] = useState(null)
  // unidades em que o usuário tem vínculo direto — é o que limita o professor
  const [meusVinculos, setMeusVinculos] = useState([])

  const podeGerir = pode('gerarConvite')

  // links, solicitações e unidades são todos da academia carregada
  const buscar = useCallback(async (vale) => {
    if (!academiaId) {
      setLinks([]); setSolicitacoes([]); setFiliais([])
      setCarregando(false)
      return
    }

    const [l, s, f, v] = await Promise.all([
      supabase.from('convite_links').select('*, filial:filiais(nome)')
        .eq('academia_id', academiaId)
        .order('created_at', { ascending: false }),
      supabase
        .from('solicitacoes')
        .select('*, usuario:profiles!solicitacoes_user_id_fkey(nome, email, telefone, avatar_url), filial:filiais(nome), decisor:profiles!solicitacoes_decidido_por_fkey(nome)')
        .eq('academia_id', academiaId)
        .order('created_at', { ascending: false })
        .limit(300),
      supabase.from('filiais').select('id, nome, responsavel_id')
        .eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
      supabase.from('membros').select('filial_id')
        .eq('user_id', profile?.id).eq('status', 'ATIVO'),
    ])

    if (!vale(l, s, f, v)) return
    if (s.error) toastErro(traduzErro(s.error))
    setLinks(l.data ?? [])
    setSolicitacoes(s.data ?? [])
    // quem outra pessoa já decidiu sai da seleção
    setMarcadas((m) => m.filter((id) => s.data?.some((x) => x.id === id && x.status === 'PENDENTE')))
    setFiliais(f.data ?? [])
    setMeusVinculos((v.data ?? []).map((m) => m.filial_id))
    setCarregando(false)
  }, [academiaId, profile?.id, toastErro])

  const carregar = useCarga(buscar, ['convite_links', 'solicitacoes', 'filiais', 'membros', 'academia_membros'], setCarregando)

  const pendentes = useMemo(() => solicitacoes.filter((s) => s.status === 'PENDENTE'), [solicitacoes])
  const decididas = useMemo(() => solicitacoes.filter((s) => s.status !== 'PENDENTE'), [solicitacoes])

  // O professor só convida para a unidade em que dá aula — a mesma regra da
  // policy (pode_gerir_filial). Sem unidade, o banco recusaria o link dele.
  const souProfessor = role === 'PROFESSOR'
  const unidadesDoLink = useMemo(
    () => (souProfessor
      ? filiais.filter((f) => f.id === academia?.filial_id || f.responsavel_id === profile?.id || meusVinculos.includes(f.id))
      : filiais),
    [souProfessor, filiais, academia?.filial_id, profile?.id, meusVinculos],
  )

  /* ------------------------------ links ------------------------------ */

  function abrirCriacao() {
    // a unidade do vínculo nesta academia — a do perfil pode ser de outra
    const sugerida =
      unidadesDoLink.find((f) => f.id === academia?.filial_id) ?? (souProfessor ? unidadesDoLink[0] : null)
    setCriando({
      titulo: 'Convite geral',
      filial_id: sugerida?.id ?? '',
      role: 'ALUNO',
      expira_em: '',
      max_usos: '',
    })
  }

  async function criarLink(e) {
    e?.preventDefault()
    // o link é da academia carregada, não da do perfil: é ela que a tela mostra
    if (!academiaId) return toastErro('Carregue uma academia para gerar o convite dela.')
    if (souProfessor && !criando.filial_id) {
      return toastErro('Escolha a unidade em que você dá aula: o professor convida para ela.')
    }

    setSalvando(true)
    const { data: novo, error } = await supabase
      .from('convite_links')
      .insert({
        academia_id: academiaId,
        filial_id: criando.filial_id || null,
        titulo: criando.titulo?.trim() || 'Convite',
        role: criando.role,
        expira_em: criando.expira_em ? new Date(`${criando.expira_em}T23:59:59`).toISOString() : null,
        max_usos: criando.max_usos === '' ? null : Number(criando.max_usos),
        criado_por: profile.id,
      })
      .select('*, filial:filiais(nome)')
      .single()

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    // o link aparece inteiro numa janela: copiar depois de um `await` o Safari
    // recusa, e é ali que a pessoa copia, manda pelo WhatsApp ou testa
    setCriando(null)
    setGerado(novo)
    carregar()
  }

  async function alternarStatus(l) {
    const novo = l.status === 'ATIVO' ? 'INATIVO' : 'ATIVO'
    const { error } = await supabase.from('convite_links').update({ status: novo }).eq('id', l.id)
    if (error) return toastErro(traduzErro(error))
    sucesso(novo === 'ATIVO' ? 'Link reativado.' : 'Link inativado — quem abrir vai ver o aviso.')
    carregar()
  }

  async function excluirLink(l) {
    const ok = await confirmar({
      titulo: 'Excluir este link de convite?',
      item: l.titulo,
      mensagem: 'O endereço deixa de funcionar imediatamente. Quem já foi aprovado continua na academia.',
      consequencias: l.usos > 0 ? [`${numero(l.usos)} pessoa(s) já usaram este link`] : [],
      confirmar: 'Excluir link',
    })
    if (!ok) return

    const { error } = await supabase.from('convite_links').delete().eq('id', l.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Link excluído.')
    carregar()
  }

  // só diz "copiado" quando copiou; se o navegador bloquear, o link fica
  // selecionável na janela de compartilhar
  async function copiar(l) {
    const ok = await copiarTexto(linkConvite(l.token))
    if (ok) return sucesso('Link copiado para a área de transferência.')
    setGerado(l)
    info('O navegador bloqueou a cópia automática — selecione o link na janela e copie.')
  }

  const textoConvite = (l) =>
    `Convite para treinar em ${academia?.nome ?? 'nossa academia'}${l.filial?.nome ? ` — ${l.filial.nome}` : ''}. ` +
    `Crie sua conta e solicite participação: ${linkConvite(l.token)}`

  /* --------------------------- solicitações --------------------------- */

  const todasMarcadas = pendentes.length > 0 && marcadas.length === pendentes.length

  function alternarMarca(id) {
    setMarcadas((m) => (m.includes(id) ? m.filter((v) => v !== id) : [...m, id]))
  }

  async function decidir(ids, aprovar) {
    if (!ids.length) return info('Selecione ao menos uma solicitação.')

    // as duas decisões confirmam: aprovar dá acesso à academia, e em lote é o
    // tipo de clique que se dá sem reler a lista
    const ok = aprovar
      ? await confirmar({
          titulo: ids.length === 1 ? 'Aprovar esta participação?' : `Aprovar ${ids.length} participações?`,
          mensagem:
            'Quem for aprovado entra na academia com o perfil da solicitação e passa a ver a grade, os treinos e o próprio histórico.',
          tom: 'ok',
          icone: UserCheck,
          confirmar: ids.length === 1 ? 'Aprovar' : `Aprovar ${ids.length}`,
        })
      : await confirmar({
          titulo: ids.length === 1 ? 'Recusar esta solicitação?' : `Recusar ${ids.length} solicitações?`,
          mensagem: 'A pessoa não entra na academia. Ela pode solicitar de novo pelo link.',
          confirmar: ids.length === 1 ? 'Recusar' : `Recusar ${ids.length}`,
        })

    if (!ok) return

    setSalvando(true)
    const { data: total, error } = await supabase.rpc('decidir_solicitacoes', {
      p_ids: ids,
      p_aprovar: aprovar,
    })
    setSalvando(false)

    if (error) return toastErro(traduzErro(error))
    sucesso(
      aprovar
        ? `${numero(total)} participação(ões) aprovada(s).`
        : `${numero(total)} solicitação(ões) recusada(s).`,
    )
    setMarcadas([])
    carregar()
  }

  if (carregando) return <div className="page"><Loading texto="Carregando convites…" altura={380} /></div>

  return (
    <div className="page">
      <div className="page-head">
        {podeGerir && academiaId && (
          <div className="page-actions">
            <Button variant="primary" icon={Plus} onClick={abrirCriacao}>Novo link</Button>
          </div>
        )}
      </div>

      {/* o erro mais comum: o link sai com localhost e ninguém mais abre */}
      {podeGerir && linkSoLocal && (
        <Alert tom="warn" icon={TriangleAlert}>
          Os links estão saindo com o endereço <b className="mono">{enderecoBase}</b>, que só abre
          neste computador. Defina <b className="mono">VITE_APP_URL</b> no arquivo <b>.env</b> com o
          endereço público do app (ou, para testar no celular da mesma rede, o endereço "Network" que
          o <span className="mono">npm run dev</span> mostra) e reinicie o servidor.
        </Alert>
      )}

      {!academiaId && <EscolhaAcademia acao="convidar" />}

      {academiaId && (
      <>
      <div className="grid grid-stats">
        <Stat label="Aguardando decisão" value={numero(pendentes.length)} icon={UserPlus} tom={pendentes.length ? 'warn' : 'ok'} />
        <Stat label="Aprovadas" value={numero(solicitacoes.filter((s) => s.status === 'APROVADA').length)} icon={UserCheck} tom="ok" />
        <Stat label="Links ativos" value={numero(links.filter((l) => l.status === 'ATIVO').length)} icon={Link2} tom="accent" />
        <Stat label="Usos dos links" value={numero(links.reduce((s, l) => s + (l.usos ?? 0), 0))} icon={Users} tom="info" />
      </div>

      {/* --------------------------- solicitações --------------------------- */}
      {aba === 'solicitacoes' && (
        <Card>
          <CardHead
            title="Pedidos de participação"
            subtitle={marcadas.length ? `${numero(marcadas.length)} selecionada(s)` : 'Aprove individualmente ou em lote'}
          >
            {pendentes.length > 0 && (
              <>
                <Button
                  size="sm"
                  icon={CheckCheck}
                  onClick={() => setMarcadas(todasMarcadas ? [] : pendentes.map((s) => s.id))}
                >
                  {todasMarcadas ? 'Desmarcar' : 'Selecionar tudo'}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  icon={Check}
                  disabled={!marcadas.length}
                  loading={salvando}
                  onClick={() => decidir(marcadas, true)}
                >
                  Aprovar {marcadas.length ? `(${marcadas.length})` : ''}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={X}
                  disabled={!marcadas.length}
                  onClick={() => decidir(marcadas, false)}
                  style={{ color: '#fca5a5' }}
                >
                  Recusar
                </Button>
              </>
            )}
          </CardHead>

          <div className="card-body">
            {pendentes.length === 0 ? (
              <Empty icon={UserPlus} title="Nenhuma solicitação pendente">
                Assim que alguém abrir o link e pedir para entrar, o pedido aparece aqui.
              </Empty>
            ) : (
              <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(310px, 100%), 1fr))', gap: 10 }}>
                {pendentes.map((s) => {
                  const on = marcadas.includes(s.id)
                  return (
                    <div key={s.id} className={`check-row${on ? ' on' : ''}`} style={{ alignItems: 'flex-start' }}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => alternarMarca(s.id)}
                        style={{ width: 17, height: 17, marginTop: 3, accentColor: 'var(--ok)', cursor: 'pointer' }}
                      />
                      {/* a foto de quem pediu para entrar: identifica antes do nome */}
                      <Avatar nome={s.usuario?.nome} url={s.usuario?.avatar_url} size="md" />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="person-name truncate">{s.usuario?.nome}</div>
                        <div className="small dim truncate">{s.usuario?.email}</div>
                        <div className="row-tight" style={{ gap: 4, margin: '5px 0' }}>
                          <Badge className={ROLE_INFO[s.role]?.cor}>{ROLE_INFO[s.role]?.label}</Badge>
                          {s.filial?.nome && <Badge tom="accent"><MapPin size={11} /> {s.filial.nome}</Badge>}
                        </div>
                        {s.mensagem && <div className="small muted">"{s.mensagem}"</div>}
                        <div className="small dim">Pedido em {dataHora(s.created_at)}</div>

                        <div className="row-tight" style={{ marginTop: 8 }}>
                          <Button size="sm" variant="primary" icon={Check} onClick={() => decidir([s.id], true)}>
                            Aprovar
                          </Button>
                          <Button size="sm" variant="ghost" icon={X} onClick={() => decidir([s.id], false)}>
                            Recusar
                          </Button>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* ------------------------------- links ------------------------------- */}
      {aba === 'links' && (
        <Card>
          {links.length === 0 ? (
            <Empty
              icon={Link2}
              title="Nenhum link criado"
              action={podeGerir ? <Button variant="primary" icon={Plus} onClick={abrirCriacao}>Criar link</Button> : null}
            >
              Um link por academia costuma bastar, mas dá para criar um por unidade ou campanha.
            </Empty>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>Link</th>
                    <th>Perfil</th>
                    <th>Unidade</th>
                    <th className="num">Usos</th>
                    <th>Validade</th>
                    <th>Status</th>
                    <th className="actions">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {links.map((l) => (
                    <tr key={l.id} style={{ opacity: l.status === 'ATIVO' ? 1 : 0.6 }}>
                      <td data-label="Link">
                        <div className="person-name">{l.titulo}</div>
                        <div className="person-meta mono truncate" style={{ maxWidth: 300 }} title={linkConvite(l.token)}>
                          {linkConvite(l.token)}
                        </div>
                      </td>
                      <td data-label="Perfil">
                        <Badge className={ROLE_INFO[l.role]?.cor}>{ROLE_INFO[l.role]?.label}</Badge>
                      </td>
                      <td data-label="Unidade">{l.filial?.nome || <span className="dim">Sem unidade</span>}</td>
                      <td data-label="Usos" className="num">
                        {numero(l.usos)}{l.max_usos ? ` / ${numero(l.max_usos)}` : ''}
                      </td>
                      <td data-label="Validade">{l.expira_em ? data(l.expira_em) : <span className="dim">Sem prazo</span>}</td>
                      <td data-label="Status"><StatusBadge status={l.status} /></td>
                      <td data-label="Ações" className="actions">
                        <div className="row-tight" style={{ justifyContent: 'flex-end' }}>
                          <Button size="sm" icon={Copy} onClick={() => copiar(l)}>Copiar</Button>
                          <Button size="sm" variant="ghost" icon={Share2} onClick={() => setGerado(l)}>
                            Compartilhar
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={l.status === 'ATIVO' ? Link2Off : Link2}
                            onClick={() => alternarStatus(l)}
                          >
                            {l.status === 'ATIVO' ? 'Inativar' : 'Ativar'}
                          </Button>
                          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluirLink(l)} style={{ color: '#fca5a5' }}>
                            Excluir
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}

      {/* ----------------------------- histórico ----------------------------- */}
      {aba === 'historico' && (
        <Card>
          {decididas.length === 0 ? (
            <Empty icon={UserCheck} title="Nada decidido ainda">
              Aprovações e recusas ficam registradas aqui, com quem decidiu.
            </Empty>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>Pessoa</th>
                    <th>Perfil</th>
                    <th>Unidade</th>
                    <th>Situação</th>
                    <th>Decidido por</th>
                    <th>Quando</th>
                  </tr>
                </thead>
                <tbody>
                  {decididas.map((s) => (
                    <tr key={s.id}>
                      <td data-label="Pessoa">
                        <div className="person-name">{s.usuario?.nome}</div>
                        <div className="person-meta">{s.usuario?.email}</div>
                      </td>
                      <td data-label="Perfil">{ROLE_INFO[s.role]?.label}</td>
                      <td data-label="Unidade">{s.filial?.nome || '—'}</td>
                      <td data-label="Situação">
                        <Badge tom={s.status === 'APROVADA' ? 'ok' : 'danger'}>
                          {s.status === 'APROVADA' ? 'Aprovada' : 'Recusada'}
                        </Badge>
                      </td>
                      <td data-label="Decidido por">{s.decisor?.nome || '—'}</td>
                      <td data-label="Quando">{dataHora(s.decidido_em)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}
      </>
      )}

      {/* --------------------------- modal novo link --------------------------- */}
      <Modal
        open={Boolean(criando)}
        onClose={() => setCriando(null)}
        title="Novo link de convite"
        subtitle="Quem abrir o link vai solicitar participação — você decide depois."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCriando(null)}>Cancelar</Button>
            <Button variant="primary" icon={Link2} onClick={criarLink} loading={salvando}>
              Criar e copiar link
            </Button>
          </>
        }
      >
        {criando && (
          <form className="modal-body" onSubmit={criarLink}>
            <div className="form-grid">
              <Input
                label="Título"
                span2
                placeholder="Ex.: Convite geral, Turma da manhã"
                value={criando.titulo}
                onChange={(e) => setCriando({ ...criando, titulo: e.target.value })}
              />
              <Select
                label="Perfil concedido"
                value={criando.role}
                onChange={(e) => setCriando({ ...criando, role: e.target.value })}
                options={(role === 'PROFESSOR' ? ['ALUNO'] : rolesGerenciaveis(role).filter((r) => r !== 'ADM'))
                  .map((r) => ({ value: r, label: ROLE_INFO[r].label }))}
              />
              <Select
                label="Unidade sugerida"
                value={criando.filial_id}
                onChange={(e) => setCriando({ ...criando, filial_id: e.target.value })}
                options={[
                  // sem unidade, o link do professor seria recusado pelo banco
                  ...(souProfessor ? [] : [{ value: '', label: 'Deixar o aluno escolher' }]),
                  ...unidadesDoLink.map((f) => ({ value: f.id, label: f.nome })),
                ]}
              />
              <Input
                label="Expira em (opcional)"
                type="date"
                value={criando.expira_em}
                onChange={(e) => setCriando({ ...criando, expira_em: e.target.value })}
              />
              <Input
                label="Limite de usos (opcional)"
                type="number"
                min={1}
                placeholder="Sem limite"
                value={criando.max_usos}
                onChange={(e) => setCriando({ ...criando, max_usos: e.target.value })}
              />
            </div>
            <Alert tom="info" icon={MapPin}>
              A unidade aqui é só uma sugestão inicial. O aluno escolhe no perfil dele onde
              treina principalmente, e pode participar de treinos em qualquer filial da academia.
            </Alert>
            {souProfessor && unidadesDoLink.length === 0 && (
              <Alert tom="warn" icon={TriangleAlert}>
                Você ainda não está lotado em nenhuma unidade desta academia. Peça à direção para
                vincular você a uma unidade — o professor convida para a unidade em que dá aula.
              </Alert>
            )}
          </form>
        )}
      </Modal>

      {/* ---------------------- modal compartilhar link ---------------------- */}
      <Modal
        open={Boolean(gerado)}
        onClose={() => setGerado(null)}
        title="Link de convite"
        subtitle={gerado ? `${gerado.titulo} · entra como ${ROLE_INFO[gerado.role]?.label ?? gerado.role}` : ''}
        largura={560}
        footer={
          <>
            <Button variant="ghost" onClick={() => setGerado(null)}>Fechar</Button>
            <Button variant="primary" icon={Copy} onClick={() => copiar(gerado)}>Copiar link</Button>
          </>
        }
      >
        {gerado && (
          <div className="modal-body col" style={{ gap: 14 }}>
            <Input
              label="Endereço do convite"
              readOnly
              value={linkConvite(gerado.token)}
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.target.select()}
              hint="Quem abrir cria a conta (ou entra) e solicita participação — você aprova em Convites → Solicitações."
            />
            <div className="row-tight" style={{ flexWrap: 'wrap' }}>
              <a
                className="btn btn-sm"
                href={`https://wa.me/?text=${encodeURIComponent(textoConvite(gerado))}`}
                target="_blank"
                rel="noreferrer"
              >
                <MessageCircle size={14} /> Enviar pelo WhatsApp
              </a>
              <a className="btn btn-sm btn-ghost" href={linkConvite(gerado.token)} target="_blank" rel="noreferrer">
                <ExternalLink size={14} /> Abrir o link
              </a>
            </div>
            {gerado.status !== 'ATIVO' && (
              <Alert tom="warn" icon={Link2Off}>
                Este link está inativo: quem abrir vai ver o aviso. Ative na lista para voltar a aceitar pedidos.
              </Alert>
            )}
            {linkSoLocal && (
              <Alert tom="warn" icon={TriangleAlert}>
                Este endereço ({enderecoBase}) só abre neste computador. Configure <b>VITE_APP_URL</b> no .env.
              </Alert>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
