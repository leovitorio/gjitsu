import { useCallback, useMemo, useState } from 'react'
import { carregar } from '../lib/carregar'
import { useNavigate } from 'react-router-dom'
import { ArrowLeft, Award, BellRing, CalendarDays, Check, CheckCircle2, ChevronRight, FileDown, MapPin, Pencil, Plus, Search, Trash2, UserPlus, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAcademia } from '../lib/academia'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { FAIXAS, FAIXA_MAP, maxGraus } from '../lib/constants'
import { data as fmtData, dataHora, hojeISO, numero } from '../lib/format'
import { academiaDoCertificado, dadosDosCertificados } from './BaixarCertificado'
import { Alert, Avatar, Badge, Belt, Button, Card, CardHead, Empty, Input, Loading, Modal, Segmented, Select, SelectMenu, TableWrap } from './ui'

/*
 * A lista de graduação: quem vai graduar e para qual faixa, numa data.
 *
 * Criar a lista convida a academia inteira a confirmar presença, e quem entra
 * nela é avisado, sem saber a faixa (quem avisa é o banco). Efetivar registra todas as graduações de
 * uma vez. Os certificados saem antes — a gráfica precisa de prazo — ou depois.
 */
const ORDEM = Object.fromEntries(FAIXAS.map((f, i) => [f.valor, i]))
const ALTAS = ['PRETA', 'CORAL_PRETA', 'CORAL_BRANCA', 'VERMELHA'] // só o mestre dá

const passo = (faixa, graus) => (faixa ? ORDEM[faixa] * 10 + Number(graus || 0) : -1)
const descrever = (faixa, graus) => `${FAIXA_MAP[faixa]?.label ?? faixa}${graus > 0 ? ` · ${graus}º grau` : ''}`

/** A graduação sugerida: o próximo passo; no fim da trilha, a faixa seguinte. */
function sugestao(l) {
  if (l.prox_faixa) return { faixa: l.prox_faixa, graus: l.prox_grau }
  return { faixa: FAIXAS[Math.min(ORDEM[l.faixa] + 1, FAIXAS.length - 1)].valor, graus: 0 }
}

export default function ListasGraduacao({ academiaId, listaId }) {
  return listaId
    ? <Lista key={listaId} listaId={listaId} academiaId={academiaId} />
    : <Listas academiaId={academiaId} />
}

/* -------------------------------- listas -------------------------------- */

function Listas({ academiaId }) {
  const { pode } = useAcademia()
  const navigate = useNavigate()
  const { erro: toastErro } = useToast()
  const [listas, setListas] = useState(null)
  const [nova, setNova] = useState(null)

  const buscar = useCallback(async (vale) => {
    const { data, error } = await supabase.from('graduacao_listas')
      .select('id, titulo, data, local, efetivada_em, itens:graduacao_lista_itens(count)')
      .eq('academia_id', academiaId).order('data', { ascending: false }).limit(100)
    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    setListas(data ?? [])
  }, [academiaId, toastErro])
  useCarga(buscar, ['graduacao_listas', 'graduacao_lista_itens'])

  if (!listas) return <Loading texto="Carregando as listas…" altura={300} />
  const abrirNova = () => setNova({ titulo: '', data: hojeISO(), local: '' })
  const ordenadas = [...listas].sort((a, b) => Boolean(a.efetivada_em) - Boolean(b.efetivada_em))

  return (
    <>
      {pode('graduar') && listas.length > 0 && (
        <div className="page-head"><div className="page-actions">
          <Button variant="primary" icon={Plus} onClick={abrirNova}>Nova lista</Button>
        </div></div>
      )}
      <Card>
        {listas.length === 0 ? (
          <Empty icon={Award} title="Nenhuma lista de graduação"
            action={pode('graduar') && <Button variant="primary" icon={Plus} onClick={abrirNova}>Criar a primeira</Button>}>
            Monte a lista com a nova faixa de cada aluno, baixe os certificados e, no dia, registre todas as graduações de uma vez.
          </Empty>
        ) : (
          <div className="card-body list">
            {ordenadas.map((l) => (
              <button key={l.id} type="button" className="list-item grad-lista-item" onClick={() => navigate(`/graduacao/lista/${l.id}`)}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ overflowWrap: 'anywhere' }}>{l.titulo}</b>
                  <div className="small dim">{fmtData(l.data)} · {numero(l.itens?.[0]?.count)} aluno(s) na lista{l.local ? ` · ${l.local}` : ''}</div>
                </div>
                <Badge tom={l.efetivada_em ? 'ok' : 'warn'}>{l.efetivada_em ? 'Efetivada' : 'Aberta'}</Badge>
                <ChevronRight size={16} />
              </button>
            ))}
          </div>
        )}
      </Card>
      <FormLista form={nova} setForm={setNova} academiaId={academiaId} aoSalvar={(id) => navigate(`/graduacao/lista/${id}`)} />
    </>
  )
}

function FormLista({ form, setForm, academiaId, aoSalvar }) {
  const { erro: toastErro } = useToast()
  const [salvando, setSalvando] = useState(false)
  const mudar = (campos) => setForm((f) => ({ ...f, ...campos }))
  const passado = form?.data < hojeISO()
  const mudouData = form?.id && form.data !== form.dataAntes

  async function salvar(e) {
    e?.preventDefault()
    if (form.titulo.trim().length < 2) return toastErro('Dê um nome à lista.')
    if (!form.data) return toastErro('Escolha a data da graduação.')
    const campos = { titulo: form.titulo.trim(), data: form.data, local: form.local.trim() || null }
    setSalvando(true)
    const { data, error } = form.id
      ? await supabase.from('graduacao_listas').update(campos).eq('id', form.id).select('id').maybeSingle()
      : await supabase.from('graduacao_listas').insert({ ...campos, academia_id: academiaId }).select('id').single()
    setSalvando(false)
    if (error || !data) return toastErro(error ? traduzErro(error) : 'Esta lista já foi efetivada.')
    setForm(null)
    aoSalvar(data.id)
  }

  return (
    <Modal
      open={Boolean(form)}
      onClose={() => setForm(null)}
      title={form?.id ? 'Editar lista' : 'Nova lista de graduação'}
      largura={520}
      footer={
        <>
          <Button variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
          <Button variant="primary" loading={salvando} onClick={salvar}>{form?.id ? 'Salvar' : 'Criar lista'}</Button>
        </>
      }
    >
      {form && (
        <form className="modal-body" onSubmit={salvar}>
          <div className="form-grid">
            <Input label="Nome" span2 maxLength={80} placeholder="Ex.: Graduação de fim de ano" value={form.titulo} onChange={(e) => mudar({ titulo: e.target.value })} />
            <Input label="Data da graduação" type="date" value={form.data} onChange={(e) => mudar({ data: e.target.value })} />
            <Input label="Local (opcional)" maxLength={120} placeholder="Ex.: Unidade Matriz, 10h" value={form.local} onChange={(e) => mudar({ local: e.target.value })} />
          </div>
          {!passado && (!form.id || mudouData) && (
            <Alert tom="info" icon={Users}>
              {form.id
                ? 'Com a nova data, todos os alunos e integrantes da academia recebem outro aviso e as respostas recomeçam.'
                : 'Ao criar, todos os alunos e integrantes da academia recebem um aviso para confirmar presença.'}
            </Alert>
          )}
          {passado && <Alert tom="warn" icon={CalendarDays}>Esta data já passou: ninguém será avisado. Se a graduação ainda vai acontecer, corrija a data.</Alert>}
        </form>
      )}
    </Modal>
  )
}

/* ------------------------------- uma lista ------------------------------- */

const RESPOSTAS = [
  { value: '', label: 'Sem resposta' },
  { value: 'sim', label: 'Vai' },
  { value: 'nao', label: 'Não vai' },
]

function Lista({ listaId, academiaId }) {
  const { pode } = useAcademia()
  const navigate = useNavigate()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [lista, setLista] = useState(null)
  const [itens, setItens] = useState([])
  const [presencas, setPresencas] = useState(new Map())
  const [membros, setMembros] = useState([]) // progresso_graduacao: todos da academia
  const [carregando, setCarregando] = useState(true)
  const [aba, setAba] = useState('GRADUAM')
  const [form, setForm] = useState(null)
  const [adicionando, setAdicionando] = useState(false)
  const [certificados, setCertificados] = useState(false)
  const [efetivando, setEfetivando] = useState(false)
  const [lembrando, setLembrando] = useState(false)

  const buscar = useCallback(async (vale) => {
    const [l, i, p] = await Promise.all([
      supabase.from('graduacao_listas').select('*').eq('id', listaId).eq('academia_id', academiaId).maybeSingle(),
      supabase.from('graduacao_lista_itens')
        .select('id, aluno_id, faixa, graus, faixa_anterior, graus_anterior, graduacao_id, aluno:profiles(nome, avatar_url, faixa, graus)')
        .eq('lista_id', listaId).limit(1000),
      supabase.from('graduacao_presencas').select('user_id, vai').eq('lista_id', listaId).limit(5000),
    ])
    if (!vale(l, i, p)) return
    const erro = l.error || i.error || p.error
    if (erro) toastErro(traduzErro(erro))
    setLista(l.data ?? null)
    setItens((i.data ?? []).sort((x, y) => (x.aluno?.nome ?? '').localeCompare(y.aluno?.nome ?? '')))
    setPresencas(new Map((p.data ?? []).map((x) => [x.user_id, x.vai])))
    setCarregando(false)
  }, [listaId, academiaId, toastErro])

  const carregar = useCarga(buscar, ['graduacao_listas', 'graduacao_lista_itens', 'graduacao_presencas', 'graduacoes', 'profiles'], setCarregando)

  const aberta = lista && !lista.efetivada_em
  const buscarMembros = useCallback(async (vale) => {
    if (!aberta) return
    const { data, error } = await supabase.rpc('progresso_graduacao', { p_academia: academiaId })
    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    setMembros(data ?? [])
  }, [aberta, academiaId, toastErro])
  useCarga(buscarMembros, ['presencas', 'graduacoes', 'graduacao_matriz', 'academia_membros', 'profiles'])

  // quantas faixas novas comprar: só quem troca de faixa
  const faixas = useMemo(() => {
    const conta = new Map()
    for (const i of itens) {
      const antes = lista?.efetivada_em ? i.faixa_anterior : i.aluno?.faixa
      if (i.faixa !== antes && presencas.get(i.aluno_id) !== false) conta.set(i.faixa, (conta.get(i.faixa) ?? 0) + 1)
    }
    return [...conta].sort((a, b) => ORDEM[a[0]] - ORDEM[b[0]])
  }, [itens, presencas, lista])

  if (carregando) return <Loading texto="Carregando a lista…" altura={300} />
  if (!lista) {
    return (
      <Card>
        <Empty icon={Award} title="Lista não encontrada" action={<Button onClick={() => navigate('/graduacao/lista')}>Ver as listas</Button>}>
          Ela pode ter sido excluída ou ser de outra academia.
        </Empty>
      </Card>
    )
  }

  const edita = aberta && pode('graduar')
  const vao = itens.filter((i) => presencas.get(i.aluno_id) !== false)
  const passou = aberta && lista.data < hojeISO()
  const semResposta = membros.filter((m) => !presencas.has(m.aluno_id)).length
  const conta = {
    sim: membros.filter((m) => presencas.get(m.aluno_id) === true).length,
    nao: membros.filter((m) => presencas.get(m.aluno_id) === false).length,
  }

  async function mudarItem(i, faixa, graus) {
    const novo = { faixa, graus: Math.min(Number(graus), maxGraus(faixa)) }
    setItens((l) => l.map((x) => (x.id === i.id ? { ...x, ...novo } : x)))
    const { data, error } = await supabase.from('graduacao_lista_itens').update(novo).eq('id', i.id).select('id')
    if (error || !data?.length) {
      toastErro(error ? traduzErro(error) : 'Esta lista já foi efetivada.')
      carregar()
    }
  }

  async function tirar(i) {
    const { error } = await supabase.from('graduacao_lista_itens').delete().eq('id', i.id)
    if (error) return toastErro(traduzErro(error))
    setItens((l) => l.filter((x) => x.id !== i.id))
  }

  async function responder(userId, valor) {
    const vai = valor === '' ? null : valor === 'sim'
    const { error } = await supabase.rpc('responder_graduacao', { p_lista: listaId, p_user: userId, p_vai: vai })
    if (error) return toastErro(traduzErro(error))
    setPresencas((m) => {
      const n = new Map(m)
      if (vai == null) n.delete(userId)
      else n.set(userId, vai)
      return n
    })
  }

  async function lembrar() {
    const ok = await confirmar({
      titulo: 'Reenviar o aviso?',
      item: `${numero(semResposta)} pessoa(s) sem resposta`,
      mensagem: 'Só quem ainda não respondeu recebe a notificação para confirmar presença.',
      tom: 'ok',
      icone: BellRing,
      confirmar: 'Reenviar',
    })
    if (!ok) return
    setLembrando(true)
    const { data, error } = await supabase.rpc('lembrar_graduacao', { p_lista: listaId })
    setLembrando(false)
    if (error) return toastErro(traduzErro(error))
    const fora = data.sem_resposta - data.avisados
    if (!data.avisados) toastErro('Ninguém recebeu: quem falta responder não ativou as notificações no aparelho.')
    else sucesso(`Aviso reenviado para ${numero(data.avisados)} pessoa(s).${fora ? ` Outras ${numero(fora)} não ativaram as notificações.` : ''}`)
    carregar()
  }

  async function excluir() {
    const ok = await confirmar({
      titulo: 'Excluir esta lista?',
      item: lista.titulo,
      mensagem: 'A lista e as confirmações de presença são apagadas. A faixa de ninguém muda.',
      confirmar: 'Excluir lista',
    })
    if (!ok) return
    const { error } = await supabase.from('graduacao_listas').delete().eq('id', listaId)
    if (error) return toastErro(traduzErro(error))
    sucesso('Lista excluída.')
    navigate('/graduacao/lista')
  }

  async function efetivar() {
    if (lista.data > hojeISO()) return toastErro(`A graduação está marcada para ${fmtData(lista.data)}. Efetive no dia ou mude a data da lista.`)
    const fora = itens.length - vao.length
    const semResposta = vao.filter((i) => !presencas.has(i.aluno_id)).length
    const ok = await confirmar({
      titulo: 'Efetivar esta graduação?',
      item: `${numero(vao.length)} aluno(s) · ${fmtData(lista.data)}`,
      mensagem: 'A nova faixa de todos passa a valer agora, e cada um recebe o aviso e pode baixar o certificado. Depois disso a lista não muda mais.',
      consequencias: [
        fora > 0 && `${numero(fora)} marcado(s) como “Não vai” ficam sem graduar`,
        semResposta > 0 && `${numero(semResposta)} sem resposta também graduam: se alguém faltou, marque “Não vai” antes`,
      ].filter(Boolean),
      tom: 'ok',
      icone: Award,
      confirmar: 'Efetivar graduação',
      cancelar: 'Voltar',
    })
    if (!ok) return
    setEfetivando(true)
    const { data, error } = await supabase.rpc('efetivar_lista_graduacao', { p_lista: listaId })
    setEfetivando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(`${numero(data)} graduação(ões) registrada(s).`)
    carregar()
  }

  return (
    <>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <Button variant="ghost" size="sm" icon={ArrowLeft} onClick={() => navigate('/graduacao/lista')}>Todas as listas</Button>
        {edita && (
          <div className="row-tight" style={{ gap: 4 }}>
            <button type="button" className="icon-btn" aria-label="Editar lista" title="Editar"
              onClick={() => setForm({ id: lista.id, titulo: lista.titulo, data: lista.data, dataAntes: lista.data, local: lista.local ?? '' })}><Pencil size={15} /></button>
            <button type="button" className="icon-btn" aria-label="Excluir lista" title="Excluir" onClick={excluir}><Trash2 size={15} /></button>
          </div>
        )}
      </div>

      <Card className="card-pad col" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
          <b style={{ fontSize: '1.1rem', overflowWrap: 'anywhere', minWidth: 0 }}>{lista.titulo}</b>
          <Badge tom={aberta ? 'warn' : 'ok'}>{aberta ? 'Aberta' : 'Efetivada'}</Badge>
        </div>
        <div className="small row-tight" style={{ gap: 14, flexWrap: 'wrap' }}>
          <span className="row-tight" style={{ gap: 4 }}><CalendarDays size={14} /> {fmtData(lista.data)}</span>
          {lista.local && <span className="row-tight" style={{ gap: 4 }}><MapPin size={14} /> {lista.local}</span>}
          <span className="row-tight" style={{ gap: 4 }}><Award size={14} /> {numero(aberta ? vao.length : itens.filter((i) => i.graduacao_id).length)} {aberta ? 'vão graduar' : 'graduado(s)'}</span>
        </div>
        {faixas.length > 0 && (
          <div className="small dim">Faixas novas: {faixas.map(([f, n]) => `${FAIXA_MAP[f].label} ${n}`).join(' · ')}</div>
        )}
        {(itens.length > 0 || edita) && (
          <div className="row" style={{ gap: 8 }}>
            {edita && <Button icon={UserPlus} variant={itens.length ? 'default' : 'primary'} onClick={() => setAdicionando(true)}>Adicionar alunos</Button>}
            {vao.length > 0 && pode('graduar') && <Button icon={FileDown} onClick={() => setCertificados(true)}>Certificados</Button>}
            {edita && !passou && semResposta > 0 && <Button icon={BellRing} loading={lembrando} onClick={lembrar}>Reenviar para sem resposta ({numero(semResposta)})</Button>}
            {edita && vao.length > 0 && <Button variant="primary" icon={CheckCircle2} loading={efetivando} onClick={efetivar}>Efetivar graduação</Button>}
          </div>
        )}
      </Card>

      {edita && passou && (
        <Alert tom="warn" icon={CalendarDays}>
          <b>A data desta graduação já passou, por isso ninguém é avisado.</b> Se ela já aconteceu, é só efetivar. Se ainda vai
          acontecer, corrija a data no lápis: o aviso sai na hora para toda a academia.
        </Alert>
      )}

      {aberta && (
        <Segmented value={aba} onChange={setAba} options={[
          { valor: 'GRADUAM', label: `Vão graduar (${numero(itens.length)})` },
          { valor: 'PRESENCA', label: `Presença (${numero(conta.sim)} de ${numero(membros.length)})` },
        ]} />
      )}

      {aberta && aba === 'PRESENCA' ? (
        <Presencas membros={membros} presencas={presencas} conta={conta} lembrete={lista.lembrete_em} edita={edita} responder={responder} listados={new Set(itens.map((i) => i.aluno_id))} />
      ) : (
        <Card>
          {itens.length === 0 ? (
            <Empty icon={Users} title="Ninguém na lista ainda">
              {edita ? 'Toque em Adicionar alunos. A próxima faixa ou grau de cada um já vem preenchido.' : 'Os alunos aparecem aqui quando forem incluídos.'}
            </Empty>
          ) : (
            <TableWrap>
              <table className="table">
                <thead><tr><th>Aluno</th><th>Antes</th><th>Nova graduação</th><th>Presença</th>{edita && <th className="actions">Ações</th>}</tr></thead>
                <tbody>
                  {itens.map((i) => {
                    const antes = aberta ? [i.aluno?.faixa, i.aluno?.graus] : [i.faixa_anterior, i.graus_anterior]
                    const vai = presencas.get(i.aluno_id)
                    const semFaixa = !aberta && !i.graduacao_id
                    return (
                      <tr key={i.id} style={vai === false ? { opacity: 0.6 } : undefined}>
                        <td data-label="Aluno">
                          <div className="person">
                            <Avatar nome={i.aluno?.nome} url={i.aluno?.avatar_url} size="sm" />
                            <div className="person-name truncate">{i.aluno?.nome ?? 'Conta excluída'}</div>
                          </div>
                        </td>
                        <td data-label="Antes">{semFaixa ? <span className="dim">—</span> : <Belt faixa={antes[0]} graus={antes[1]} />}</td>
                        <td data-label="Nova graduação">
                          {edita ? (
                            <div className="col" style={{ gap: 4 }}>
                              <div className="grad-escolha">
                                <SelectMenu value={i.faixa} aria-label={`Nova faixa de ${i.aluno?.nome}`} onChange={(e) => mudarItem(i, e.target.value, 0)}
                                  options={FAIXAS.map((f) => ({ value: f.valor, label: f.label, disabled: ALTAS.includes(f.valor) && !pode('graduarFaixaPreta') }))} />
                                <SelectMenu value={String(i.graus)} aria-label={`Graus de ${i.aluno?.nome}`} onChange={(e) => mudarItem(i, i.faixa, e.target.value)}
                                  options={Array.from({ length: maxGraus(i.faixa) + 1 }, (_, g) => ({ value: String(g), label: g ? `${g}º grau` : 'Sem grau' }))} />
                              </div>
                              {passo(i.faixa, i.graus) <= passo(...antes) && (
                                <span className="small" style={{ color: 'var(--warn)' }}>
                                  {passo(i.faixa, i.graus) === passo(...antes) ? 'O aluno já tem esta graduação' : 'Está abaixo da atual'}
                                </span>
                              )}
                            </div>
                          ) : <Belt faixa={i.faixa} graus={i.graus} />}
                        </td>
                        <td data-label="Presença">
                          {edita ? (
                            <SelectMenu value={vai == null ? '' : vai ? 'sim' : 'nao'} aria-label={`Presença de ${i.aluno?.nome}`}
                              onChange={(e) => responder(i.aluno_id, e.target.value)} options={RESPOSTAS} />
                          ) : semFaixa ? <Badge>Não graduou</Badge> : <SeloPresenca vai={vai} />}
                        </td>
                        {edita && (
                          <td data-label="Ações" className="actions">
                            <button type="button" className="icon-btn" aria-label={`Tirar ${i.aluno?.nome} da lista`} title="Tirar da lista" onClick={() => tirar(i)}><Trash2 size={15} /></button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      )}

      <FormLista form={form} setForm={setForm} academiaId={academiaId} aoSalvar={carregar} />
      {adicionando && (
        <Adicionar membros={membros} jaEstao={new Set(itens.map((i) => i.aluno_id))} listaId={listaId}
          podePreta={pode('graduarFaixaPreta')} avisa={!passou} onClose={() => setAdicionando(false)} aoSalvar={() => { setAdicionando(false); carregar() }} />
      )}
      {certificados && <Certificados lista={lista} itens={vao} academiaId={academiaId} onClose={() => setCertificados(false)} />}
    </>
  )
}

const SeloPresenca = ({ vai }) =>
  vai == null ? <span className="dim">Sem resposta</span> : <Badge tom={vai ? 'ok' : undefined}>{vai ? 'Vai' : 'Não vai'}</Badge>

function Presencas({ membros, presencas, conta, lembrete, edita, responder, listados }) {
  const [filtro, setFiltro] = useState('')
  const [busca, setBusca] = useState('')
  const de = (m) => { const v = presencas.get(m.aluno_id); return v == null ? 'PENDENTE' : v ? 'SIM' : 'NAO' }
  const termo = busca.trim().toLowerCase()
  const visiveis = membros
    .filter((m) => (!filtro || de(m) === filtro) && (!termo || m.nome.toLowerCase().includes(termo)))
    .sort((a, b) => a.nome.localeCompare(b.nome))

  return (
    <>
      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 200, maxWidth: 340 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar pelo nome…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <SelectMenu style={{ maxWidth: 240 }} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar respostas" options={[
          { value: '', label: `Todos (${numero(membros.length)})` },
          { value: 'SIM', label: `Vão (${numero(conta.sim)})` },
          { value: 'NAO', label: `Não vão (${numero(conta.nao)})` },
          { value: 'PENDENTE', label: `Sem resposta (${numero(membros.length - conta.sim - conta.nao)})` },
        ]} />
        {lembrete && <span className="small dim">Aviso reenviado em {dataHora(lembrete)}</span>}
      </div>
      <Card>
        {visiveis.length === 0 ? <Empty icon={Users} title="Ninguém neste filtro">Tente outro nome ou filtro.</Empty> : (
          <div className="card-body list">
            {visiveis.map((m) => (
              <div key={m.aluno_id} className="list-item">
                <Avatar nome={m.nome} url={m.avatar_url} size="sm" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ overflowWrap: 'anywhere' }}>{m.nome}</div>
                  <div className="small dim">{[m.filial_nome, listados.has(m.aluno_id) && 'vai graduar'].filter(Boolean).join(' · ')}</div>
                </div>
                {edita ? (
                  <SelectMenu style={{ width: 142 }} value={{ SIM: 'sim', NAO: 'nao', PENDENTE: '' }[de(m)]} aria-label={`Presença de ${m.nome}`}
                    onChange={(e) => responder(m.aluno_id, e.target.value)} options={RESPOSTAS} />
                ) : <SeloPresenca vai={presencas.get(m.aluno_id)} />}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  )
}

function Adicionar({ membros, jaEstao, listaId, podePreta, avisa, onClose, aoSalvar }) {
  const { sucesso, erro: toastErro } = useToast()
  const [marcados, setMarcados] = useState(() => new Set())
  const [busca, setBusca] = useState('')
  const candidatos = useMemo(
    () => membros.filter((m) => !jaEstao.has(m.aluno_id)).map((m) => {
      const s = sugestao(m)
      return { ...m, nova: s, travado: ALTAS.includes(s.faixa) && !podePreta }
    }),
    [membros, jaEstao, podePreta],
  )
  const [filtro, setFiltro] = useState(() => (candidatos.some((c) => c.apto) ? 'PRONTOS' : 'TODOS'))
  const [salvando, setSalvando] = useState(false)

  const termo = busca.trim().toLowerCase()
  const visiveis = candidatos.filter((c) => (filtro === 'TODOS' || c.apto) && (!termo || c.nome.toLowerCase().includes(termo)))
  const livres = visiveis.filter((c) => !c.travado)
  const todos = livres.length > 0 && livres.every((c) => marcados.has(c.aluno_id))
  const alternar = (ids, marcar) => setMarcados((m) => {
    const n = new Set(m)
    for (const id of ids) marcar ? n.add(id) : n.delete(id)
    return n
  })

  async function salvar() {
    setSalvando(true)
    const { error } = await supabase.from('graduacao_lista_itens').insert(
      candidatos.filter((c) => marcados.has(c.aluno_id)).map((c) => ({ lista_id: listaId, aluno_id: c.aluno_id, ...c.nova })),
    )
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(`${numero(marcados.size)} aluno(s) na lista.`)
    aoSalvar()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Adicionar alunos"
      subtitle="A nova graduação já vem com o próximo passo; dá para mudar na lista"
      largura={620}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" icon={Check} loading={salvando} disabled={!marcados.size} onClick={salvar}>
            Adicionar{marcados.size ? ` ${numero(marcados.size)}` : ''}
          </Button>
        </>
      }
    >
      <div className="modal-body">
        <div className="row">
          <div className="input-icon" style={{ flex: 1, minWidth: 180 }}>
            <Search size={16} />
            <input className="input" placeholder="Buscar pelo nome…" value={busca} onChange={(e) => setBusca(e.target.value)} />
          </div>
          <Segmented value={filtro} onChange={setFiltro} options={[{ valor: 'PRONTOS', label: 'Prontos' }, { valor: 'TODOS', label: 'Todos' }]} />
        </div>
        {avisa && <p className="small dim">Cada aluno adicionado recebe um aviso de que está na lista, sem dizer a faixa.</p>}
        {visiveis.length === 0 ? (
          <Empty icon={Users} title="Ninguém aqui">
            {filtro === 'PRONTOS' ? 'Ninguém atingiu o que a matriz pede. Veja em Todos: a decisão é do mestre.' : 'Todos já estão na lista ou nenhum nome combina.'}
          </Empty>
        ) : (
          <div className="list">
            <label className="list-item" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={todos} disabled={!livres.length} onChange={() => alternar(livres.map((c) => c.aluno_id), !todos)} />
              <b className="small">Marcar todos ({numero(livres.length)})</b>
            </label>
            {visiveis.map((c) => (
              <label key={c.aluno_id} className="list-item" style={{ cursor: c.travado ? 'default' : 'pointer', opacity: c.travado ? 0.6 : 1 }}>
                <input type="checkbox" checked={marcados.has(c.aluno_id)} disabled={c.travado} onChange={(e) => alternar([c.aluno_id], e.target.checked)} />
                <Avatar nome={c.nome} url={c.avatar_url} size="sm" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="truncate">{c.nome}</div>
                  <div className="small dim">
                    {c.faixa ? descrever(c.faixa, c.graus) : 'Sem faixa'} → {descrever(c.nova.faixa, c.nova.graus)}
                    {c.travado && ' (só o mestre)'}
                  </div>
                </div>
                {c.apto && <Badge tom="ok">Pronto</Badge>}
              </label>
            ))}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ----------------------------- certificados ----------------------------- */

function Certificados({ lista, itens, academiaId, onClose }) {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const [quais, setQuais] = useState('TODOS')
  const [formato, setFormato] = useState('GRAFICA')
  const [gerando, setGerando] = useState(false)

  const efetivada = Boolean(lista.efetivada_em)
  const validos = efetivada ? itens.filter((i) => i.graduacao_id) : itens
  const antes = (i) => (efetivada ? i.faixa_anterior : i.aluno?.faixa)
  const deFaixa = validos.filter((i) => i.faixa !== antes(i))
  // por faixa e nome: a pilha que volta da gráfica já sai na ordem da entrega
  const escolhidos = [...(quais === 'TODOS' ? validos : deFaixa)].sort((a, b) =>
    passo(a.faixa, a.graus) - passo(b.faixa, b.graus) || (a.aluno?.nome ?? '').localeCompare(b.aluno?.nome ?? ''))

  async function dados() {
    if (efetivada) {
      const d = new Map((await dadosDosCertificados(escolhidos.map((i) => i.graduacao_id))).map((x) => [x.id, x]))
      return escolhidos.map((i) => d.get(i.graduacao_id)).filter(Boolean)
    }
    // antes de efetivar não há graduação no histórico: monta com a lista
    const [a, c] = await Promise.all([
      academiaDoCertificado(academiaId),
      supabase.from('certificado_config').select('assinante, cargo, cidade, assinatura').eq('academia_id', academiaId).maybeSingle(),
    ])
    if (c.error) throw new Error(traduzErro(c.error))
    return escolhidos.map((i) => ({
      ...a, ...c.data, assinante: c.data?.assinante || profile?.nome,
      aluno: i.aluno?.nome, faixa: i.faixa, graus: i.graus, data: lista.data,
    }))
  }

  async function baixar() {
    setGerando(true)
    try {
      const [d, { baixarPdf }] = await Promise.all([dados(), carregar(() => import('../lib/certificado'))])
      await baixarPdf(d, { sangria: formato === 'GRAFICA', nome: `certificados ${lista.titulo} ${lista.data}` })
      sucesso(`Arquivo com ${numero(d.length)} certificado(s) pronto.`)
      onClose()
    } catch (e) {
      toastErro(e.message)
    }
    setGerando(false)
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Baixar certificados"
      subtitle="Um arquivo PDF só, com um certificado por página"
      largura={500}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" icon={FileDown} loading={gerando} disabled={!escolhidos.length} onClick={baixar}>Baixar {numero(escolhidos.length)}</Button>
        </>
      }
    >
      <div className="modal-body">
        <Select label="Quais" value={quais} onChange={(e) => setQuais(e.target.value)} options={[
          { value: 'TODOS', label: `Todos (${numero(validos.length)})` },
          { value: 'FAIXA', label: `Só quem troca de faixa (${numero(deFaixa.length)})` },
        ]} />
        <Select label="Formato" value={formato} onChange={(e) => setFormato(e.target.value)}
          hint={formato === 'GRAFICA' ? 'A folha vai 3 mm maior de cada lado, para a gráfica cortar' : 'Para imprimir na sua impressora'}
          options={[{ value: 'GRAFICA', label: 'Para a gráfica (A4 com sobra para corte)' }, { value: 'A4', label: 'A4 comum' }]} />
        {!efetivada && (
          <Alert tom="info" icon={Award}>
            A lista ainda está aberta: se mudar alguma faixa ou a data depois, baixe de novo.
          </Alert>
        )}
      </div>
    </Modal>
  )
}
