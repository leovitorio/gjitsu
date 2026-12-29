import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CalendarCheck,
  CalendarPlus,
  Check,
  Clock,
  MessageCircle,
  Search,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { DIAS_SEMANA, EXPERIENCIA_MAP, STATUS_EXPERIMENTAL, TIPO_TREINO_MAP } from '../lib/constants'
import { hora, hojeISO, linkWhatsapp, numero, primeiroNome, telefone as fmtTel } from '../lib/format'
import { Badge, Button, Card, Empty, Loading, Segmented, Stat } from '../components/ui'

/*
 * Aulas experimentais — o que chegou pela vitrine pública.
 *
 * Quem pede ainda não é aluno: é um contato, com o treino que escolheu. A
 * equipe confirma com a pessoa, e depois do treino marca se ela veio. Quais
 * horários aceitam experimental é decidido em Horários.
 *
 * A lista agrupa por DIA, que é como a recepção pensa: "quem vem hoje?".
 */

const ABAS = [
  { valor: 'PROXIMAS', label: 'Próximas' },
  { valor: 'PENDENTES', label: 'Aguardando' },
  { valor: 'HISTORICO', label: 'Histórico' },
]

const doisDig = (n) => String(n).padStart(2, '0')

/** '2026-09-16' → 'Hoje' | 'Amanhã' | 'Qua, 16/09' */
function rotuloDia(iso) {
  const d = new Date(`${iso}T12:00:00`)
  const hoje = hojeISO()
  const amanha = new Date(`${hoje}T12:00:00`)
  amanha.setDate(amanha.getDate() + 1)
  const amanhaISO = `${amanha.getFullYear()}-${doisDig(amanha.getMonth() + 1)}-${doisDig(amanha.getDate())}`

  if (iso === hoje) return 'Hoje'
  if (iso === amanhaISO) return 'Amanhã'
  return `${DIAS_SEMANA[d.getDay()].curto}, ${doisDig(d.getDate())}/${doisDig(d.getMonth() + 1)}`
}

/** O texto do WhatsApp muda com a situação: confirmar, lembrar, remarcar. */
function mensagemPara(x, academiaNome) {
  const nome = primeiroNome(x.nome)
  const tipo = TIPO_TREINO_MAP[x.tipo]?.label ?? 'treino'
  const quando = `${rotuloDia(x.data).toLowerCase()} às ${hora(x.hora_inicio)}`
  const quem = `${academiaNome}${x.filial?.nome ? `, unidade ${x.filial.nome}` : ''}`

  if (x.status === 'PENDENTE') {
    return `Olá, ${nome}! Aqui é da ${quem}. Recebemos seu pedido de aula experimental de ${tipo} para ${quando}. Podemos confirmar sua presença?`
  }
  if (x.status === 'CONFIRMADA') {
    return `Olá, ${nome}! Sua aula experimental de ${tipo} na ${quem} está confirmada para ${quando}. Chegue uns 10 minutos antes. Até lá!`
  }
  if (x.status === 'FALTOU') {
    return `Olá, ${nome}! Sentimos sua falta na aula experimental da ${quem}. Quer remarcar para outro dia?`
  }
  return `Olá, ${nome}! Aqui é da ${quem}.`
}

export default function Experimentais() {
  const { academiaId, academia, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [aba, setAba] = useState('PROXIMAS')
  const [busca, setBusca] = useState('')
  const [lista, setLista] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(null)
  const [totais, setTotais] = useState(null)
  const [versao, setVersao] = useState(0)

  const podeExcluir = pode('excluirExperimental')

  const carregar = useCallback(async () => {
    if (!academiaId) {
      setLista([])
      setCarregando(false)
      return
    }
    setCarregando(true)

    let q = supabase
      .from('aulas_experimentais')
      .select('*, filial:filiais(nome)')
      .eq('academia_id', academiaId)

    if (aba === 'PROXIMAS') q = q.gte('data', hojeISO()).in('status', ['PENDENTE', 'CONFIRMADA'])
    if (aba === 'PENDENTES') q = q.eq('status', 'PENDENTE')

    // próximas: do mais perto para o mais longe; histórico: o mais recente primeiro
    const asc = aba !== 'HISTORICO'
    const { data, error } = await q
      .order('data', { ascending: asc })
      .order('hora_inicio', { ascending: asc })
      .limit(300)

    if (error) toastErro(traduzErro(error))
    setLista(data ?? [])
    setCarregando(false)
  }, [academiaId, aba, toastErro])

  useEffect(() => { carregar() }, [carregar, versao])

  // os cartões contam o conjunto inteiro, não a aba aberta: consultas `head`
  useEffect(() => {
    if (!academiaId) return setTotais(null)
    let vivo = true
    const hoje = hojeISO()
    const conta = () =>
      supabase
        .from('aulas_experimentais')
        .select('id', { count: 'exact', head: true })
        .eq('academia_id', academiaId)

    Promise.all([
      conta().eq('status', 'PENDENTE'),
      conta().eq('status', 'CONFIRMADA').gte('data', hoje),
      conta().eq('status', 'COMPARECEU').gte('data', `${hoje.slice(0, 7)}-01`),
    ]).then(([p, c, v]) => {
      if (vivo) setTotais({ pendentes: p.count ?? 0, confirmadas: c.count ?? 0, vieram: v.count ?? 0 })
    })

    return () => { vivo = false }
  }, [academiaId, versao])

  const dias = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const filtradas = termo
      ? lista.filter((x) => `${x.nome} ${x.telefone} ${x.email ?? ''}`.toLowerCase().includes(termo))
      : lista

    const mapa = new Map()
    for (const x of filtradas) {
      if (!mapa.has(x.data)) mapa.set(x.data, [])
      mapa.get(x.data).push(x)
    }
    return [...mapa.entries()]
  }, [lista, busca])

  /*
   * `.select()` no fim: um UPDATE barrado pela RLS volta sem erro e sem linha,
   * e a tela diria "feito" sem nada ter mudado.
   */
  async function mudar(x, status, aviso) {
    setSalvando(x.id)
    const { data, error } = await supabase
      .from('aulas_experimentais')
      .update({ status })
      .eq('id', x.id)
      .select('id')
    setSalvando(null)

    if (error) return toastErro(traduzErro(error))
    if (!data?.length) return toastErro('O banco recusou a alteração: quem trata as aulas experimentais é a equipe da unidade.')

    sucesso(aviso ?? `Marcada como "${STATUS_EXPERIMENTAL[status].label}".`)
    setVersao((v) => v + 1)
  }

  async function cancelar(x) {
    const ok = await confirmar({
      titulo: 'Cancelar esta aula experimental?',
      item: `${x.nome} · ${rotuloDia(x.data)} às ${hora(x.hora_inicio)}`,
      mensagem: 'O pedido fica no histórico como cancelado. Avise a pessoa pelo WhatsApp, se ainda não avisou.',
      tom: 'warn',
      confirmar: 'Cancelar aula',
      cancelar: 'Voltar',
    })
    if (ok) mudar(x, 'CANCELADA', 'Aula experimental cancelada.')
  }

  async function excluir(x) {
    const ok = await confirmar({
      titulo: 'Excluir os dados deste pedido?',
      item: `${x.nome} · ${fmtTel(x.telefone)}`,
      mensagem:
        'Nome, telefone e e-mail são apagados de vez, sem histórico. Use quando a pessoa pedir para ter os dados removidos.',
      tom: 'danger',
      confirmar: 'Excluir dados',
    })
    if (!ok) return

    const { data, error } = await supabase.from('aulas_experimentais').delete().eq('id', x.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!data?.length) return toastErro('O banco recusou a exclusão: apagar os dados é da direção da academia.')
    sucesso('Dados do pedido excluídos.')
    setVersao((v) => v + 1)
  }

  return (
    <div className="page">

      {!academiaId && <EscolhaAcademia acao="acompanhar as aulas experimentais" />}

      {academiaId && (
        <>
          <div className="grid grid-stats">
            <Stat label="Aguardando confirmação" value={numero(totais?.pendentes)} icon={Clock} tom="warn" />
            <Stat label="Confirmadas a caminho" value={numero(totais?.confirmadas)} icon={CalendarCheck} tom="brand" />
            <Stat label="Vieram neste mês" value={numero(totais?.vieram)} icon={UserCheck} tom="ok" />
          </div>

          <div className="row">
            <Segmented value={aba} onChange={setAba} options={ABAS} />
            <div className="input-icon" style={{ flex: 1, minWidth: 200, maxWidth: 320 }}>
              <Search size={16} />
              <input
                className="input"
                placeholder="Buscar por nome, telefone ou e-mail…"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
              />
            </div>
          </div>

          {carregando ? (
            <Loading texto="Buscando os pedidos…" altura={300} />
          ) : dias.length === 0 ? (
            <Card>
              <Empty icon={CalendarPlus} title={aba === 'HISTORICO' ? 'Nenhum pedido ainda' : 'Nada por aqui'}>
                {aba === 'HISTORICO'
                  ? `Os pedidos de aula experimental de ${academia?.nome ?? 'sua academia'} aparecem aqui.`
                  : 'Nenhuma aula experimental em aberto. Para receber pedidos, abra horários para aula experimental em Horários.'}
              </Empty>
            </Card>
          ) : (
            dias.map(([dia, pedidos]) => (
              <Card key={dia} className="col" style={{ gap: 0 }}>
                <div className="card-head">
                  <div className="row-tight" style={{ gap: 8 }}>
                    <h3 style={{ margin: 0 }}>{rotuloDia(dia)}</h3>
                    <Badge>{numero(pedidos.length)} pedido(s)</Badge>
                  </div>
                </div>

                <div className="lista-presencas">
                  {pedidos.map((x) => {
                    const st = STATUS_EXPERIMENTAL[x.status] ?? {}
                    const whats = linkWhatsapp(x.telefone, mensagemPara(x, academia?.nome ?? 'academia'))
                    const aberta = x.status === 'PENDENTE' || x.status === 'CONFIRMADA'

                    return (
                      <div key={x.id} className="presenca-linha">
                        <div className="xp-hora">
                          <b>{hora(x.hora_inicio)}</b>
                          <span className="small dim">{TIPO_TREINO_MAP[x.tipo]?.label ?? '—'}</span>
                        </div>

                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="person-name truncate">{x.nome}</div>
                          <div className="small dim truncate">
                            {fmtTel(x.telefone)}
                            {x.email ? ` · ${x.email}` : ''}
                            {x.experiencia ? ` · ${EXPERIENCIA_MAP[x.experiencia]?.label}` : ''}
                            {x.filial?.nome ? ` · ${x.filial.nome}` : ''}
                          </div>
                          {x.mensagem && <div className="small xp-msg">“{x.mensagem}”</div>}
                        </div>

                        <Badge tom={st.tom}>{st.label ?? x.status}</Badge>

                        <div className="row-tight" style={{ gap: 6 }}>
                          {whats && (
                            <a
                              className="btn btn-sm"
                              href={whats}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Falar pelo WhatsApp"
                              aria-label={`Falar com ${x.nome} pelo WhatsApp`}
                            >
                              <MessageCircle size={14} />
                            </a>
                          )}

                          {x.status === 'PENDENTE' && (
                            <Button
                              size="sm"
                              variant="primary"
                              icon={Check}
                              loading={salvando === x.id}
                              onClick={() => mudar(x, 'CONFIRMADA', 'Aula experimental confirmada.')}
                            >
                              Confirmar
                            </Button>
                          )}

                          {x.status === 'CONFIRMADA' && (
                            <>
                              <Button size="sm" icon={UserCheck} loading={salvando === x.id} onClick={() => mudar(x, 'COMPARECEU')}>
                                Veio
                              </Button>
                              <Button size="sm" icon={UserX} onClick={() => mudar(x, 'FALTOU')}>
                                Não veio
                              </Button>
                            </>
                          )}

                          {aberta && (
                            <Button size="sm" variant="ghost" icon={X} title="Cancelar" aria-label="Cancelar" onClick={() => cancelar(x)} />
                          )}

                          {podeExcluir && (
                            <Button
                              size="sm"
                              variant="danger"
                              icon={Trash2}
                              title="Excluir os dados"
                              aria-label="Excluir os dados"
                              onClick={() => excluir(x)}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </Card>
            ))
          )}
        </>
      )}
    </div>
  )
}
