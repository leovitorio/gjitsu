import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BellRing,
  CalendarClock,
  CalendarRange,
  DollarSign,
  Eye,
  Megaphone,
  Pencil,
  Pin,
  Plus,
  Power,
  Repeat,
  Trash2,
  Users,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { CartaoAviso } from '../components/AvisosPopup'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { DESTINO_AVISO, SEMANAS_DO_MES } from '../lib/constants'
import { data, dataHora, hojeISO, numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Segmented,
  Select,
  Stat,
  Switch,
  Textarea,
} from '../components/ui'

/*
 * Avisos — o que a direção quer que todo mundo leia.
 *
 * Cada aviso tem um período (início e fim, ou sem prazo) e pode se repetir
 * todo mês em alguns dias — o lembrete de vencimento na primeira semana. No
 * ar, ele aparece em pop-up para cada integrante até a confirmação de leitura
 * (components/AvisosPopup.jsx). Quem confirmou fica registrado por ciclo.
 */

const doisDig = (n) => String(n).padStart(2, '0')
const diaISO = (d) => `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}`

function somaDias(iso, n) {
  const d = new Date(`${iso}T12:00:00`)
  d.setDate(d.getDate() + n)
  return diaISO(d)
}

// "1 semana" a partir de hoje termina daqui a 6 dias: hoje conta
const DURACOES = [
  { dias: 7, label: '1 semana' },
  { dias: 15, label: '15 dias' },
  { dias: 30, label: '1 mês' },
  { dias: 90, label: '3 meses' },
]

const ABAS = ['NO_AR', 'PROGRAMADOS', 'ENCERRADOS']
const ROTULO_ABA = { NO_AR: 'No ar', PROGRAMADOS: 'Programados', ENCERRADOS: 'Encerrados' }

/** Em que pé o aviso está hoje — decide a aba e o selo. */
function situacao(a) {
  const agora = Date.now()
  if (!a.ativo) return { aba: 'ENCERRADOS', label: 'Desligado' }
  if (a.expira_em && new Date(a.expira_em).getTime() <= agora) return { aba: 'ENCERRADOS', label: 'Encerrado' }
  if (new Date(a.publicado_em).getTime() > agora) {
    return { aba: 'PROGRAMADOS', label: `Começa em ${data(a.publicado_em)}`, tom: 'info' }
  }
  if (a.no_ar) return { aba: 'NO_AR', label: 'No ar', tom: 'ok' }
  // recorrente fora dos dias do mês: volta sozinho
  return { aba: 'PROGRAMADOS', label: `Volta no dia ${a.dia_inicio}`, tom: 'warn' }
}

function novoForm() {
  const hoje = hojeISO()
  return {
    titulo: '',
    mensagem: '',
    filial_id: '',
    destino: 'TODOS',
    inicio: hoje,
    fim: somaDias(hoje, 6),
    semPrazo: false,
    recorrente: false,
    semana: '1-7',
    dia_inicio: 1,
    dia_fim: 7,
    fixado: false,
    ativo: true,
    reconfirmar: false,
  }
}

function validar(f) {
  if (f.titulo.trim().length < 3) return 'Dê um título ao aviso (mínimo de 3 letras).'
  if (f.mensagem.trim().length < 3) return 'Escreva a mensagem do aviso.'
  if (!f.inicio) return 'Informe a partir de quando o aviso vale.'
  if (!f.semPrazo) {
    if (!f.fim) return 'Informe até quando o aviso fica ativo, ou escolha "Sem prazo".'
    if (f.fim < f.inicio) return 'O fim do período não pode ser antes do início.'
  }
  if (f.recorrente) {
    const i = Number(f.dia_inicio)
    const j = Number(f.dia_fim)
    if (!(i >= 1 && i <= 31 && j >= 1 && j <= 31)) return 'Os dias do mês vão de 1 a 31.'
  }
  return null
}

export default function Avisos() {
  const { profile } = useAuth()
  const { academiaId, academia } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [lista, setLista] = useState([])
  const [filiais, setFiliais] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [aba, setAba] = useState('NO_AR')
  const [form, setForm] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [vendo, setVendo] = useState(null)
  const [leituras, setLeituras] = useState(null)

  const carregar = useCallback(async () => {
    if (!academiaId) {
      setLista([])
      setCarregando(false)
      return
    }
    setCarregando(true)

    const [a, f] = await Promise.all([
      supabase
        .from('vw_avisos')
        .select('*')
        .eq('academia_id', academiaId)
        .order('fixado', { ascending: false })
        .order('publicado_em', { ascending: false }),
      supabase.from('filiais').select('id, nome').eq('academia_id', academiaId).eq('status', 'ATIVO').order('nome'),
    ])

    if (a.error) toastErro(traduzErro(a.error))
    setLista(a.data ?? [])
    setFiliais(f.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  const comSituacao = useMemo(() => lista.map((a) => ({ ...a, sit: situacao(a) })), [lista])

  const contagem = useMemo(() => {
    const c = { NO_AR: 0, PROGRAMADOS: 0, ENCERRADOS: 0 }
    comSituacao.forEach((a) => { c[a.sit.aba] += 1 })
    return c
  }, [comSituacao])

  const visiveis = comSituacao.filter((a) => a.sit.aba === aba)
  const confirmacoesNoAr = comSituacao
    .filter((a) => a.sit.aba === 'NO_AR')
    .reduce((s, a) => s + (a.confirmacoes ?? 0), 0)

  const set = (mudanca) => setForm((f) => ({ ...f, ...mudanca }))

  function abrirEdicao(a) {
    const semana = SEMANAS_DO_MES.find((s) => s.inicio === a.dia_inicio && s.fim === a.dia_fim)?.valor ?? 'CUSTOM'
    setForm({
      id: a.id,
      titulo: a.titulo,
      mensagem: a.mensagem,
      filial_id: a.filial_id ?? '',
      destino: a.destino ?? 'TODOS',
      inicio: diaISO(new Date(a.publicado_em)),
      fim: a.expira_em ? diaISO(new Date(a.expira_em)) : '',
      semPrazo: !a.expira_em,
      recorrente: a.recorrente,
      semana: a.recorrente ? semana : '1-7',
      dia_inicio: a.dia_inicio ?? 1,
      dia_fim: a.dia_fim ?? 7,
      fixado: a.fixado,
      ativo: a.ativo,
      reconfirmar: false,
    })
  }

  function escolherSemana(valor) {
    const s = SEMANAS_DO_MES.find((x) => x.valor === valor)
    set(s ? { semana: valor, dia_inicio: s.inicio, dia_fim: s.fim } : { semana: 'CUSTOM' })
  }

  // o caso que motivou a recorrência: lembrar o vencimento todo mês
  function modeloMensalidade() {
    set({
      titulo: 'Lembrete: vencimento da mensalidade',
      mensagem:
        'Olá! A mensalidade vence nos primeiros dias do mês. Se você já pagou, desconsidere este aviso.\n\nQualquer dúvida, fale com a recepção.',
      destino: 'ALUNOS',
      semPrazo: true,
      recorrente: true,
      semana: '1-7',
      dia_inicio: 1,
      dia_fim: 7,
    })
  }

  /*
   * `.select()` no fim: um INSERT/UPDATE barrado pela RLS pode voltar sem erro
   * e sem linha, e a tela diria "publicado" sem nada ter sido gravado.
   */
  async function salvar() {
    const problema = validar(form)
    if (problema) return toastErro(problema)

    const payload = {
      academia_id: academiaId,
      filial_id: form.filial_id || null,
      titulo: form.titulo.trim(),
      mensagem: form.mensagem.trim(),
      destino: form.destino,
      publicado_em: new Date(`${form.inicio}T00:00:00`).toISOString(),
      expira_em: form.semPrazo ? null : new Date(`${form.fim}T23:59:59`).toISOString(),
      recorrente: form.recorrente,
      dia_inicio: form.recorrente ? Number(form.dia_inicio) : null,
      dia_fim: form.recorrente ? Number(form.dia_fim) : null,
      fixado: form.fixado,
      ativo: form.ativo,
    }

    setSalvando(true)
    const r = form.id
      ? await supabase.from('avisos').update(payload).eq('id', form.id).select('id')
      : await supabase.from('avisos').insert({ ...payload, autor_id: profile.id }).select('id')

    // mudou o conteúdo e todo mundo precisa ler de novo: as confirmações somem
    if (!r.error && r.data?.length && form.id && form.reconfirmar) {
      await supabase.from('aviso_leituras').delete().eq('aviso_id', form.id)
    }
    setSalvando(false)

    if (r.error) return toastErro(traduzErro(r.error))
    if (!r.data?.length) return toastErro('O banco recusou: publicar avisos é da direção da academia.')

    sucesso(
      form.id
        ? 'Aviso atualizado.'
        : 'Aviso publicado. Ele aparece em pop-up para cada integrante até a confirmação de leitura.',
    )
    setForm(null)
    carregar()
    window.dispatchEvent(new Event('gjiu:avisos'))
  }

  async function alternar(a) {
    const { data: linhas, error } = await supabase
      .from('avisos')
      .update({ ativo: !a.ativo })
      .eq('id', a.id)
      .select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a alteração: avisos são da direção da academia.')
    sucesso(a.ativo ? 'Aviso desligado: o pop-up deixa de aparecer.' : 'Aviso ligado de novo.')
    carregar()
  }

  async function excluir(a) {
    const ok = await confirmar({
      titulo: 'Excluir este aviso?',
      item: a.titulo,
      mensagem: 'O aviso e as confirmações de leitura dele são apagados. Para só tirar do ar, use "Desligar".',
      consequencias: a.confirmacoes > 0 ? [`${numero(a.confirmacoes)} confirmação(ões) de leitura`] : [],
      confirmar: 'Excluir aviso',
    })
    if (!ok) return

    const { data: linhas, error } = await supabase.from('avisos').delete().eq('id', a.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a exclusão: avisos são da direção da academia.')
    sucesso('Aviso excluído.')
    carregar()
  }

  async function verLeituras(a) {
    setVendo(a)
    setLeituras(null)
    const { data: l, error } = await supabase
      .from('aviso_leituras')
      .select('user_id, lido_em, user:profiles(nome, avatar_url)')
      .eq('aviso_id', a.id)
      .eq('ciclo', a.ciclo_atual)
      .order('lido_em', { ascending: false })
    if (error) toastErro(traduzErro(error))
    setLeituras(l ?? [])
  }

  const nomeFilial = (id) => filiais.find((f) => f.id === id)?.nome

  return (
    <div className="page">
      <div className="page-head">
        {academiaId && (
          <div className="page-actions">
            <Button variant="primary" icon={Plus} onClick={() => setForm(novoForm())}>
              Novo aviso
            </Button>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="publicar avisos" />}

      {academiaId && (
        <>
          <div className="grid grid-stats">
            <Stat label="No ar agora" value={numero(contagem.NO_AR)} icon={Megaphone} tom="ok" />
            <Stat label="Programados" value={numero(contagem.PROGRAMADOS)} icon={CalendarClock} tom="info" />
            <Stat label="Confirmações dos avisos no ar" value={numero(confirmacoesNoAr)} icon={BellRing} tom="brand" />
          </div>

          <Segmented
            value={aba}
            onChange={setAba}
            options={ABAS.map((v) => ({ valor: v, label: `${ROTULO_ABA[v]} (${contagem[v]})` }))}
          />

          {carregando ? (
            <Loading texto="Carregando avisos…" altura={280} />
          ) : visiveis.length === 0 ? (
            <Card>
              <Empty
                icon={Megaphone}
                title={aba === 'NO_AR' ? 'Nenhum aviso no ar' : aba === 'PROGRAMADOS' ? 'Nada programado' : 'Nenhum aviso encerrado'}
                action={
                  aba === 'NO_AR' ? (
                    <Button variant="primary" icon={Plus} onClick={() => setForm(novoForm())}>
                      Novo aviso
                    </Button>
                  ) : null
                }
              >
                {aba === 'NO_AR'
                  ? `Publique um aviso para os integrantes de ${academia?.nome ?? 'sua academia'}.`
                  : aba === 'PROGRAMADOS'
                    ? 'Avisos que começam numa data futura, ou recorrentes fora dos dias do mês, aparecem aqui.'
                    : 'Avisos que passaram do prazo ou foram desligados ficam aqui.'}
              </Empty>
            </Card>
          ) : (
            <div className="av-lista">
              {visiveis.map((a) => (
                <Card key={a.id} className="av-item">
                  <div className="av-item-topo">
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row-tight" style={{ gap: 6 }}>
                        <b style={{ fontSize: '0.98rem' }}>{a.titulo}</b>
                        <Badge tom={a.sit.tom}>{a.sit.label}</Badge>
                        {a.fixado && (
                          <Badge tom="brand">
                            <Pin size={11} /> Destaque
                          </Badge>
                        )}
                      </div>
                      <div className="small muted av-msg">{a.mensagem}</div>
                      <div className="av-meta small dim">
                        <span>
                          <CalendarRange size={13} /> {data(a.publicado_em)} → {a.expira_em ? data(a.expira_em) : 'sem prazo'}
                        </span>
                        {a.recorrente && (
                          <span>
                            <Repeat size={13} /> todo mês, dias {a.dia_inicio} a {a.dia_fim}
                          </span>
                        )}
                        <span>
                          <Users size={13} /> {DESTINO_AVISO[a.destino]?.label ?? a.destino}
                          {a.filial_nome ? ` · ${a.filial_nome}` : ' · todas as unidades'}
                        </span>
                      </div>
                    </div>

                    <div className="av-confirm">
                      <b>{numero(a.confirmacoes)}</b>
                      <span className="small dim">
                        de {numero(a.publico_total)} confirmaram{a.recorrente ? ' neste mês' : ''}
                      </span>
                    </div>
                  </div>

                  <div className="row-tight av-acoes">
                    <Button size="sm" icon={Eye} onClick={() => verLeituras(a)}>
                      Confirmações
                    </Button>
                    <Button size="sm" icon={Pencil} onClick={() => abrirEdicao(a)}>
                      Editar
                    </Button>
                    <Button size="sm" variant="ghost" icon={Power} onClick={() => alternar(a)}>
                      {a.ativo ? 'Desligar' : 'Ligar'}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      icon={Trash2}
                      title="Excluir"
                      aria-label={`Excluir o aviso ${a.titulo}`}
                      onClick={() => excluir(a)}
                    />
                  </div>
                </Card>
              ))}
            </div>
          )}
        </>
      )}

      {/* ------------------------- modal criar/editar ------------------------- */}
      <Modal
        open={Boolean(form)}
        onClose={() => setForm(null)}
        title={form?.id ? 'Editar aviso' : 'Novo aviso'}
        subtitle="Aparece em pop-up para cada integrante até ele confirmar a leitura."
        largura={720}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Cancelar</Button>
            <Button variant="primary" icon={Megaphone} loading={salvando} onClick={salvar}>
              {form?.id ? 'Salvar aviso' : 'Publicar aviso'}
            </Button>
          </>
        }
      >
        {form && (
          <form className="modal-body" onSubmit={(e) => e.preventDefault()}>
            {!form.id && (
              <div className="av-atalhos">
                <Button size="sm" icon={DollarSign} onClick={modeloMensalidade}>
                  Modelo: lembrete de mensalidade
                </Button>
              </div>
            )}

            <div className="form-grid">
              <Input
                label="Título"
                span2
                maxLength={120}
                placeholder="Ex.: Treino especial no sábado"
                value={form.titulo}
                onChange={(e) => set({ titulo: e.target.value })}
              />
              <Textarea
                label="Mensagem"
                span2
                rows={5}
                maxLength={2000}
                placeholder="O que os integrantes precisam saber"
                value={form.mensagem}
                onChange={(e) => set({ mensagem: e.target.value })}
              />
              <Select
                label="Para quem"
                value={form.destino}
                onChange={(e) => set({ destino: e.target.value })}
                options={Object.entries(DESTINO_AVISO).map(([v, d]) => ({ value: v, label: d.label }))}
              />
              <Select
                label="Unidade"
                value={form.filial_id}
                onChange={(e) => set({ filial_id: e.target.value })}
                options={[
                  { value: '', label: 'Todas as unidades' },
                  ...filiais.map((f) => ({ value: f.id, label: f.nome })),
                ]}
              />
            </div>

            <div className="col" style={{ gap: 10 }}>
              <span className="field-label">Por quanto tempo fica ativo</span>
              <div className="form-grid">
                <Input
                  label="Começa em"
                  type="date"
                  value={form.inicio}
                  onChange={(e) => set({ inicio: e.target.value })}
                />
                <Input
                  label="Termina em"
                  type="date"
                  min={form.inicio}
                  disabled={form.semPrazo}
                  value={form.semPrazo ? '' : form.fim}
                  hint={form.semPrazo ? 'Sem prazo: fica no ar até ser desligado.' : undefined}
                  onChange={(e) => set({ fim: e.target.value })}
                />
              </div>
              <div className="av-atalhos">
                {DURACOES.map((d) => {
                  const fim = somaDias(form.inicio || hojeISO(), d.dias - 1)
                  return (
                    <Button
                      key={d.dias}
                      size="sm"
                      variant={!form.semPrazo && form.fim === fim ? 'primary' : 'default'}
                      onClick={() => set({ semPrazo: false, fim })}
                    >
                      {d.label}
                    </Button>
                  )
                })}
                <Button size="sm" variant={form.semPrazo ? 'primary' : 'default'} onClick={() => set({ semPrazo: true })}>
                  Sem prazo
                </Button>
              </div>
            </div>

            <Switch
              label="Repetir todo mês, só em alguns dias (ex.: 1ª semana, para lembrar o vencimento)"
              checked={form.recorrente}
              onChange={(e) => set({ recorrente: e.target.checked })}
            />

            {form.recorrente && (
              <>
                <div className="form-grid">
                  <Select
                    label="Dias do mês"
                    value={form.semana}
                    onChange={(e) => escolherSemana(e.target.value)}
                    options={[
                      ...SEMANAS_DO_MES.map((s) => ({ value: s.valor, label: s.label })),
                      { value: 'CUSTOM', label: 'Escolher os dias' },
                    ]}
                  />
                  {form.semana === 'CUSTOM' && (
                    <div className="form-grid" style={{ gap: 10 }}>
                      <Input
                        label="Do dia"
                        type="number"
                        min={1}
                        max={31}
                        value={form.dia_inicio}
                        onChange={(e) => set({ dia_inicio: e.target.value })}
                      />
                      <Input
                        label="Até o dia"
                        type="number"
                        min={1}
                        max={31}
                        value={form.dia_fim}
                        onChange={(e) => set({ dia_fim: e.target.value })}
                      />
                    </div>
                  )}
                </div>
                <Alert tom="info" icon={Repeat}>
                  Dentro do período acima, o aviso aparece só nos dias {form.dia_inicio} a {form.dia_fim} de
                  cada mês. A confirmação vale para o mês: no mês seguinte, o pop-up volta a pedir.
                </Alert>
              </>
            )}

            <div className="row" style={{ gap: 18, flexWrap: 'wrap' }}>
              <Switch
                label="Destaque (aparece primeiro)"
                checked={form.fixado}
                onChange={(e) => set({ fixado: e.target.checked })}
              />
              <Switch label="Ligado" checked={form.ativo} onChange={(e) => set({ ativo: e.target.checked })} />
              {form.id && (
                <Switch
                  label="Pedir nova confirmação a todos"
                  checked={form.reconfirmar}
                  onChange={(e) => set({ reconfirmar: e.target.checked })}
                />
              )}
            </div>

            <div className="col" style={{ gap: 8 }}>
              <span className="field-label">Prévia do pop-up</span>
              <div className="av-previa">
                <CartaoAviso
                  aviso={{
                    ...form,
                    academia_nome: academia?.nome,
                    filial_nome: nomeFilial(form.filial_id),
                    autor_nome: profile?.nome,
                    expira_em: form.semPrazo || !form.fim ? null : `${form.fim}T23:59:59`,
                  }}
                />
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* ------------------------ modal confirmações ------------------------ */}
      <Modal
        open={Boolean(vendo)}
        onClose={() => setVendo(null)}
        title="Confirmações de leitura"
        subtitle={vendo ? `${vendo.titulo}${vendo.recorrente ? ' · neste mês' : ''}` : ''}
        largura={520}
      >
        <div className="modal-body">
          {leituras === null ? (
            <Loading altura={160} />
          ) : leituras.length === 0 ? (
            <Empty icon={BellRing} title="Ninguém confirmou ainda">
              Assim que alguém tocar em "Li e estou ciente", aparece aqui.
            </Empty>
          ) : (
            <div className="list">
              {leituras.map((l) => (
                <div className="list-item" key={l.user_id}>
                  <Avatar nome={l.user?.nome} url={l.user?.avatar_url} size="sm" />
                  <div className="truncate" style={{ flex: 1, minWidth: 0 }}>
                    {l.user?.nome ?? 'Responsável por um aluno'}
                  </div>
                  <span className="small dim">{dataHora(l.lido_em)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
