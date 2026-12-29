import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, DoorOpen, Lock, LockOpen, Pencil, Plus, RefreshCw, Trash2, UserPlus, Wifi } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import ConectarCatraca from '../components/ConectarCatraca'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { dataHora, limpar } from '../lib/format'
import {
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
} from '../components/ui'

// colunas lidas da catraca — NUNCA `select('*')`: a coluna `senha` é revogada
// da API (seção 10 do schema), e pedir '*' devolveria "permission denied".
const COLUNAS =
  'id,nome,modelo,ip,login,portal_id,sentido,modo,reconhecimento,token_agente,ativo,filial_id,' +
  'ultimo_contato_at,sync_solicitado_em,ultima_sync_em,ultima_sync_resultado,' +
  'acao_solicitada,acao_solicitada_em,acao_executada_em,acao_resultado,acesso_continuo,gerar_presenca,created_at'

// O agente pulsa a cada minuto (ultimo_contato_at). Sem sinal há mais que
// isto, ele está desligado — e nenhum botão desta tela vai ter efeito.
const AGENTE_OFFLINE_MS = 3 * 60_000
const agenteOnline = (c) =>
  Boolean(c.ultimo_contato_at) && Date.now() - Date.parse(c.ultimo_contato_at) < AGENTE_OFFLINE_MS
// há pedido da tela que o agente ainda não atendeu?
const temPedidoPendente = (c) =>
  Boolean(c.acao_solicitada) ||
  (Boolean(c.sync_solicitado_em) && (!c.ultima_sync_em || c.sync_solicitado_em > c.ultima_sync_em))

const MODELOS = [
  { value: 'IDBLOCK', label: 'iDBlock (catraca de giro)' },
  { value: 'IDBLOCK_NEXT', label: 'iDBlock Next' },
  { value: 'IDFACE', label: 'iDFace / leitor facial' },
  { value: 'OUTRO', label: 'Outro' },
]
const SENTIDOS = [
  { value: 'clockwise', label: 'Horário (clockwise)' },
  { value: 'anticlockwise', label: 'Anti-horário (anticlockwise)' },
  { value: 'both', label: 'Ambos' },
]
const MODOS = [
  { value: 'STANDALONE', label: 'Standalone (valida local, agente sincroniza)' },
  { value: 'ONLINE', label: 'Online (pergunta ao servidor a cada giro)' },
]
const RECONS = [
  { value: 'FACIAL', label: 'Facial' },
  { value: 'CARTAO', label: 'Cartão' },
  { value: 'DIGITAL', label: 'Digital' },
]

const VAZIO = {
  nome: 'Catraca',
  modelo: 'IDBLOCK',
  ip: '192.168.0.129',
  login: 'admin',
  senha: '',
  portal_id: 1,
  sentido: 'clockwise',
  modo: 'STANDALONE',
  reconhecimento: 'FACIAL',
  filial_id: '',
  ativo: true,
}

export default function Catracas() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const { academiaId, academia, pode } = useAcademia()

  const [lista, setLista] = useState([])
  const [filiais, setFiliais] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [modal, setModal] = useState(null) // 'nova' | registro
  const [form, setForm] = useState(VAZIO)
  const [sincId, setSincId] = useState(null)
  const [acaoId, setAcaoId] = useState(null) // `${id}:${acao}` em andamento

  const podeGerir = pode('gerenciarCatracas')
  const [conectando, setConectando] = useState(null) // catraca em teste de conexão direta

  // `silencioso`: a atualização automática não troca a tela pelo "Carregando…"
  const carregar = useCallback(async (silencioso = false) => {
    if (!academiaId) {
      setLista([])
      setCarregando(false)
      return
    }
    if (!silencioso) setCarregando(true)
    const [{ data, error }, fil] = await Promise.all([
      supabase.from('catracas').select(COLUNAS).eq('academia_id', academiaId).order('created_at'),
      supabase.from('filiais').select('id,nome').eq('academia_id', academiaId).order('nome'),
    ])
    if (error) toastErro(traduzErro(error))
    setLista(data ?? [])
    setFiliais(fil.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  // Enquanto houver pedido esperando o agente, a tela se atualiza sozinha: é o
  // que faz o resultado ("Liberação avulsa enviada" ou o erro) aparecer sem F5.
  const aguardando = lista.some(temPedidoPendente)
  useEffect(() => {
    if (!aguardando) return undefined
    const t = setInterval(() => carregar(true), 2000)
    return () => clearInterval(t)
  }, [aguardando, carregar])

  const filialNome = useMemo(
    () => Object.fromEntries(filiais.map((f) => [f.id, f.nome])),
    [filiais],
  )

  function abrirNova() {
    setForm({ ...VAZIO })
    setModal('nova')
  }

  function abrirEdicao(c) {
    setForm({
      nome: c.nome ?? 'Catraca',
      modelo: c.modelo ?? 'IDBLOCK',
      ip: c.ip ?? '',
      login: c.login ?? 'admin',
      senha: '', // não volta da API; em branco = mantém a atual
      portal_id: c.portal_id ?? 1,
      sentido: c.sentido ?? 'clockwise',
      modo: c.modo ?? 'STANDALONE',
      reconhecimento: c.reconhecimento ?? 'FACIAL',
      filial_id: c.filial_id ?? '',
      ativo: c.ativo ?? true,
    })
    setModal(c)
  }

  async function salvar(e) {
    e.preventDefault()
    if (!form.ip.trim()) return toastErro('Informe o IP da catraca na rede local.')
    setSalvando(true)

    // base sem a senha: ela só entra quando foi digitada (no cadastro, ou numa
    // troca). Em branco na edição, mantém a que já está no banco.
    const base = limpar({
      nome: form.nome.trim() || 'Catraca',
      modelo: form.modelo,
      ip: form.ip.trim(),
      login: form.login.trim() || 'admin',
      portal_id: Number(form.portal_id) || 1,
      sentido: form.sentido,
      modo: form.modo,
      reconhecimento: form.reconhecimento,
      filial_id: form.filial_id || '',
      ativo: form.ativo,
    })
    if (form.senha) base.senha = form.senha

    const { error } =
      modal === 'nova'
        ? await supabase.from('catracas').insert({ ...base, academia_id: academiaId, created_by: profile?.id })
        : await supabase.from('catracas').update(base).eq('id', modal.id)

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(modal === 'nova' ? 'Catraca cadastrada.' : 'Catraca atualizada.')
    setModal(null)
    carregar()
  }

  async function excluir(c) {
    const ok = await confirmar({
      titulo: 'Remover esta catraca?',
      item: c.nome,
      mensagem: 'A configuração sai do GJITSU. O que já está gravado no equipamento permanece até o agente reconfigurar.',
      tom: 'danger',
      confirmar: 'Remover',
    })
    if (!ok) return
    const { error } = await supabase.from('catracas').delete().eq('id', c.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Catraca removida.')
    carregar()
  }

  async function sincronizar(c) {
    setSincId(c.id)
    // a tela não alcança a catraca (rede local): grava o PEDIDO; o agente executa
    const { error } = await supabase
      .from('catracas')
      .update({ sync_solicitado_em: new Date().toISOString() })
      .eq('id', c.id)
    setSincId(null)
    if (error) return toastErro(traduzErro(error))
    sucesso('Sincronização solicitada. O agente vai cadastrar os alunos em instantes.')
    carregar()
  }

  // Botões de liberação. A tela não alcança o IP local: grava o PEDIDO; o agente,
  // na rede da academia, executa no equipamento e devolve o resultado.
  async function enviarAcao(c, acao) {
    setAcaoId(`${c.id}:${acao}`)
    const { error } = await supabase
      .from('catracas')
      .update({ acao_solicitada: acao, acao_solicitada_em: new Date().toISOString(), acao_resultado: null })
      .eq('id', c.id)
    setAcaoId(null)
    if (error) return toastErro(traduzErro(error))
    const msg = {
      LIBERAR_UMA: 'Liberação avulsa solicitada — o agente vai girar a catraca.',
      ABRIR_CONTINUO: 'Acesso contínuo solicitado — o agente vai liberar a catraca.',
      FECHAR_CONTINUO: 'Encerramento do acesso contínuo solicitado.',
    }[acao]
    sucesso(msg)
    carregar()
  }

  async function copiarToken(token) {
    try {
      await navigator.clipboard.writeText(token)
      sucesso('Token copiado. Cole no config.json do agente.')
    } catch {
      toastErro('Não consegui copiar — selecione e copie manualmente.')
    }
  }

  if (carregando) return <div className="page"><Loading texto="Carregando as catracas…" altura={360} /></div>

  return (
    <div className="page">
      <div className="page-head">
        {podeGerir && academiaId && (
          <div className="page-actions">
            <Button variant="primary" icon={Plus} onClick={abrirNova}>Nova catraca</Button>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="configurar o controle de acesso" />}

      {academiaId && (
        <>
          {lista.length === 0 ? (
            <Card className="card-pad">
              <Empty
                icon={DoorOpen}
                title="Nenhuma catraca configurada"
                action={
                  podeGerir ? (
                    <Button variant="primary" icon={Plus} onClick={abrirNova}>Cadastrar catraca</Button>
                  ) : null
                }
              >
                Cadastre a catraca desta academia com o IP na rede local e as credenciais do equipamento.
              </Empty>
            </Card>
          ) : (
            <div className="grid grid-cards">
              {lista.map((c) => (
                <Card key={c.id} className="card-pad" hover>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <b className="truncate" style={{ fontSize: '1rem', minWidth: 0 }}>{c.nome}</b>
                    <Badge tom={c.ativo ? 'ok' : 'danger'}>{c.ativo ? 'Ativa' : 'Inativa'}</Badge>
                  </div>

                  <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                    <Badge tom="brand">{MODELOS.find((m) => m.value === c.modelo)?.label ?? c.modelo}</Badge>
                    <Badge>{RECONS.find((r) => r.value === c.reconhecimento)?.label ?? c.reconhecimento}</Badge>
                    {c.filial_id && <Badge tom="info">{filialNome[c.filial_id] ?? 'Unidade'}</Badge>}
                    {agenteOnline(c)
                      ? <Badge tom="ok">Agente online</Badge>
                      : <Badge tom="danger">Agente offline</Badge>}
                  </div>

                  {c.ativo && !agenteOnline(c) && (
                    <p className="small" style={{ marginTop: 8, color: 'var(--danger, #e5342a)' }}>
                      O agente não dá sinal {c.ultimo_contato_at ? <>desde {dataHora(c.ultimo_contato_at)}</> : 'ainda'}.
                      Sem ele, os botões abaixo só deixam o pedido registrado — ligue o agente
                      no computador da academia (<code>node sync.mjs</code>).
                    </p>
                  )}

                  <p className="small dim" style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Wifi size={14} /> {c.ip} · {c.login} · giro {c.sentido} · {c.modo === 'ONLINE' ? 'online' : 'standalone'}
                  </p>

                  <p className="small dim" style={{ marginTop: 6 }}>
                    {c.ultima_sync_em ? (
                      <>
                        Última sincronização: {dataHora(c.ultima_sync_em)}
                        {c.ultima_sync_resultado && (
                          <>
                            {' · '}{c.ultima_sync_resultado.liberados ?? 0} liberados, {c.ultima_sync_resultado.bloqueados ?? 0} bloqueados
                            {(c.ultima_sync_resultado.mensalidade > 0 || c.ultima_sync_resultado.semFoto > 0) && (
                              <> ({[
                                c.ultima_sync_resultado.mensalidade > 0 && `${c.ultima_sync_resultado.mensalidade} por mensalidade`,
                                c.ultima_sync_resultado.semFoto > 0 && `${c.ultima_sync_resultado.semFoto} sem foto`,
                              ].filter(Boolean).join(', ')})</>
                            )}
                          </>
                        )}
                      </>
                    ) : c.sync_solicitado_em ? (
                      'Sincronização solicitada — aguardando o agente…'
                    ) : (
                      'Ainda não sincronizada. Use "Sincronizar" com o agente rodando na rede.'
                    )}
                  </p>

                  <div className="field" style={{ marginTop: 10 }}>
                    <label className="field-label">Token do agente</label>
                    <div className="row-tight" style={{ gap: 6 }}>
                      <code className="truncate small" style={{ flex: 1, minWidth: 0, padding: '6px 8px', background: 'var(--surface-2)', borderRadius: 8 }}>
                        {c.token_agente}
                      </code>
                      <Button size="sm" variant="ghost" icon={Copy} onClick={() => copiarToken(c.token_agente)}>Copiar</Button>
                    </div>
                  </div>

                  {podeGerir && (
                    <>
                      {/* liberação manual: visitantes e novos alunos ainda sem cadastro */}
                      <div className="field" style={{ marginTop: 12 }}>
                        <label className="field-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          Liberação manual
                          {c.acesso_continuo && <Badge tom="warn">Acesso contínuo ligado</Badge>}
                        </label>
                        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
                          <Button
                            size="sm"
                            icon={UserPlus}
                            loading={acaoId === `${c.id}:LIBERAR_UMA`}
                            onClick={() => enviarAcao(c, 'LIBERAR_UMA')}
                            title="Gira a catraca uma vez para um visitante ou novo aluno"
                          >
                            Acesso individual
                          </Button>
                          {c.acesso_continuo ? (
                            <Button
                              size="sm"
                              variant="danger"
                              icon={Lock}
                              loading={acaoId === `${c.id}:FECHAR_CONTINUO`}
                              onClick={() => enviarAcao(c, 'FECHAR_CONTINUO')}
                            >
                              Encerrar acesso contínuo
                            </Button>
                          ) : (
                            <Button
                              size="sm"
                              icon={LockOpen}
                              loading={acaoId === `${c.id}:ABRIR_CONTINUO`}
                              onClick={() => enviarAcao(c, 'ABRIR_CONTINUO')}
                              title="Deixa a catraca liberada para todos até você encerrar"
                            >
                              Acesso contínuo
                            </Button>
                          )}
                        </div>
                        {c.acao_resultado && !c.acao_solicitada && (
                          <p className="small dim" style={{ marginTop: 6 }}>
                            {c.acao_resultado}
                            {c.acao_executada_em && <> · {dataHora(c.acao_executada_em)}</>}
                          </p>
                        )}
                        {c.acao_solicitada && (
                          <p className="small dim" style={{ marginTop: 6 }}>
                            {agenteOnline(c)
                              ? 'Comando enviado — aguardando o agente…'
                              : 'Comando registrado, mas o agente está offline. Pedidos com mais de 2 minutos são descartados quando ele voltar.'}
                          </p>
                        )}
                      </div>

                      <div className="row" style={{ gap: 8, marginTop: 12, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                        <Button
                          size="sm"
                          variant="primary"
                          icon={RefreshCw}
                          loading={sincId === c.id}
                          onClick={() => sincronizar(c)}
                        >
                          Sincronizar
                        </Button>
                        {pode('conectarCatraca') && (
                          <Button size="sm" variant="ghost" icon={Wifi} onClick={() => setConectando(c)}>Testar conexão direta</Button>
                        )}
                        <Button size="sm" variant="ghost" icon={Pencil} onClick={() => abrirEdicao(c)}>Editar</Button>
                        <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluir(c)}>Remover</Button>
                      </div>
                    </>
                  )}
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {conectando && <ConectarCatraca catraca={conectando} onClose={() => setConectando(null)} />}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal === 'nova' ? 'Nova catraca' : 'Editar catraca'}
        subtitle={modal !== 'nova' ? modal?.nome : `Controle de acesso de ${academia?.nome ?? 'sua academia'}`}
        largura={640}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando}>
              {modal === 'nova' ? 'Cadastrar' : 'Salvar'}
            </Button>
          </>
        }
      >
        <form className="modal-body" onSubmit={salvar}>
          <div className="form-grid">
            <Input label="Nome" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Catraca da recepção" />
            <Select label="Modelo" value={form.modelo} onChange={(e) => setForm({ ...form, modelo: e.target.value })} options={MODELOS} />

            <Input label="IP na rede local" value={form.ip} onChange={(e) => setForm({ ...form, ip: e.target.value })} placeholder="192.168.0.129" />
            <Input label="Login do equipamento" value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} placeholder="admin" />

            <Input
              label={modal === 'nova' ? 'Senha do equipamento' : 'Senha (em branco mantém a atual)'}
              type="password"
              value={form.senha}
              onChange={(e) => setForm({ ...form, senha: e.target.value })}
              placeholder={modal === 'nova' ? 'admin' : '••••••'}
            />
            <Select label="Reconhecimento" value={form.reconhecimento} onChange={(e) => setForm({ ...form, reconhecimento: e.target.value })} options={RECONS} />

            <Select label="Sentido do giro" value={form.sentido} onChange={(e) => setForm({ ...form, sentido: e.target.value })} options={SENTIDOS} />
            <Input label="Portal" type="number" min="1" value={form.portal_id} onChange={(e) => setForm({ ...form, portal_id: e.target.value })} />

            <Select label="Modo" span2 value={form.modo} onChange={(e) => setForm({ ...form, modo: e.target.value })} options={MODOS} />

            <Select
              label="Unidade (opcional)"
              value={form.filial_id}
              onChange={(e) => setForm({ ...form, filial_id: e.target.value })}
              options={[{ value: '', label: 'Toda a academia' }, ...filiais.map((f) => ({ value: f.id, label: f.nome }))]}
            />
            <Select
              label="Situação"
              value={form.ativo ? 'ativo' : 'inativo'}
              onChange={(e) => setForm({ ...form, ativo: e.target.value === 'ativo' })}
              options={[{ value: 'ativo', label: 'Ativa' }, { value: 'inativo', label: 'Inativa' }]}
            />
          </div>

          <p className="small dim" style={{ marginTop: 12 }}>
            A senha do equipamento fica protegida: não volta pela tela — só o agente a usa.
            Depois de salvar, copie o <b>token do agente</b> no card e cole no <code>config.json</code> do agente.
          </p>
        </form>
      </Modal>
    </div>
  )
}
