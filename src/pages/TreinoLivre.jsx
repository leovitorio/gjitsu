import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  CalendarDays,
  ChevronRight,
  Clock,
  Copy,
  Handshake,
  LogIn,
  MapPin,
  MessageCircle,
  Navigation,
  Pencil,
  Plus,
  Power,
  Repeat,
  Search,
  ShieldCheck,
  Store,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import {
  DIAS_SEMANA,
  FAIXAS,
  FAIXA_MAP,
  PUBLICOS_TREINO,
  PUBLICO_TREINO_MAP,
  TIPOS_TREINO_LIVRE,
  TIPO_TREINO_LIVRE_MAP,
  pode,
} from '../lib/constants'
import { data as fmtData, hojeISO, hora, linkWhatsapp, moeda, numero, somenteDigitos, telefone as fmtTel } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Input, Loading, Modal, Segmented, Select, Switch, Textarea } from '../components/ui'
import { LogoMark } from '../components/Logo'
import LogoFilial from '../components/LogoFilial'

/*
 * Treino livre — o tatame aberto a quem é de outra academia.
 *
 * PÚBLICA, como a vitrine e o marketplace: qualquer pessoa vê onde e quando
 * tem treino livre, sem login, e fala com a academia pelo WhatsApp. Quem lê é
 * public.treinos_livres_publicos(), que já devolve a PRÓXIMA data de cada
 * publicação (a semanal se repete sozinha) e só o que o cartaz mostraria.
 *
 * Publicar é da direção e do professor da academia (publicarTreinoLivre): para
 * eles a mesma página ganha "Publicar treino livre" e a aba "Da minha
 * academia". A RLS de treinos_livres repete a regra.
 */

const QUANDO = [
  { valor: '', label: 'Qualquer dia' },
  { valor: 'HOJE', label: 'Hoje' },
  { valor: 'SEMANA', label: 'Próximos 7 dias' },
  { valor: 'FDS', label: 'Fim de semana' },
]

// "Kimono" também encontra o treino de kimono e no-gi
const TIPOS_FILTRO = [
  { valor: '', label: 'Todos' },
  { valor: 'KIMONO', label: 'Kimono' },
  { valor: 'NOGI', label: 'No-Gi' },
]

/** Sem acento e em minúsculas: "sao paulo" encontra "São Paulo". */
const normalizar = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const doisDig = (n) => String(n).padStart(2, '0')
const diaISO = (d) => `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}`
const diaDe = (iso) => new Date(`${iso}T12:00:00`)

function somaDias(iso, n) {
  const d = diaDe(iso)
  d.setDate(d.getDate() + n)
  return diaISO(d)
}

const chaveCidade = (t) => (t.cidade ? `${t.cidade}${t.uf ? `/${t.uf}` : ''}` : '')
const lugarDe = (t) => [t.bairro, chaveCidade(t)].filter(Boolean).join(' · ')
const gratuito = (t) => t.valor == null || Number(t.valor) === 0
const mesCurto = (iso) => diaDe(iso).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')

// "toda segunda", mas "todo sábado" e "todo domingo"
const todaSemana = (dow) => `${dow === 0 || dow === 6 ? 'todo' : 'toda'} ${DIAS_SEMANA[dow]?.label.toLowerCase()}`

/** "Hoje", "Amanhã" ou "Sáb, 20/09". */
function quando(iso) {
  const hoje = hojeISO()
  if (iso === hoje) return 'Hoje'
  if (iso === somaDias(hoje, 1)) return 'Amanhã'
  return `${DIAS_SEMANA[diaDe(iso).getDay()].curto}, ${fmtData(iso, { day: '2-digit', month: '2-digit' })}`
}

/**
 * A próxima vez que o treino acontece — a mesma conta de
 * treinos_livres_publicos(), para a aba da academia. Null = já passou.
 */
function proximaData(t) {
  const hoje = hojeISO()
  const agora = new Date().toTimeString().slice(0, 5)
  const acabou = (iso) => iso === hoje && hora(t.hora_fim) <= agora

  if (t.recorrencia === 'UNICO') return t.data > hoje || (t.data === hoje && !acabou(t.data)) ? t.data : null

  const base = t.data > hoje ? t.data : hoje
  let d = somaDias(base, (diaDe(t.data).getDay() - diaDe(base).getDay() + 7) % 7)
  if (acabou(d)) d = somaDias(d, 7)
  return t.ate && d > t.ate ? null : d
}

// o treino livre mais comum é o de sábado de manhã
function proximoSabado() {
  const hoje = hojeISO()
  return somaDias(hoje, (6 - diaDe(hoje).getDay() + 7) % 7)
}

function treinoVazio(academiaId) {
  return {
    academia_id: academiaId ?? '',
    filial_id: '',
    titulo: 'Treino livre',
    descricao: '',
    tipo: 'KIMONO',
    publico: 'MISTO',
    faixa_minima: '',
    recorrencia: 'UNICO',
    data: proximoSabado(),
    ate: '',
    hora_inicio: '10:00',
    hora_fim: '12:00',
    valor: '',
    vagas: '',
    contato: '',
    ativo: true,
  }
}

/** A publicação vira formulário (sem o id: editar põe, repetir não). */
function paraForm(t) {
  return {
    academia_id: t.academia_id,
    filial_id: t.filial_id,
    titulo: t.titulo,
    descricao: t.descricao ?? '',
    tipo: t.tipo,
    publico: t.publico,
    faixa_minima: t.faixa_minima ?? '',
    recorrencia: t.recorrencia,
    data: t.data,
    ate: t.ate ?? '',
    hora_inicio: hora(t.hora_inicio),
    hora_fim: hora(t.hora_fim),
    valor: t.valor == null ? '' : String(t.valor),
    vagas: t.vagas == null ? '' : String(t.vagas),
    contato: t.contato ?? '',
    ativo: t.ativo,
  }
}

function validar(f) {
  if (!f.academia_id) return 'Escolha a academia.'
  if (!f.filial_id) return 'Escolha a unidade onde vai ser o treino.'
  if (f.titulo.trim().length < 3) return 'Dê um título (mínimo de 3 letras).'
  if (!f.data) return f.recorrencia === 'UNICO' ? 'Informe o dia do treino.' : 'Informe a partir de quando.'
  if (!f.id && f.recorrencia === 'UNICO' && f.data < hojeISO()) return 'Essa data já passou.'
  if (f.recorrencia === 'SEMANAL' && f.ate && f.ate < f.data) return 'O "até" não pode ser antes do começo.'
  if (!f.hora_inicio || !f.hora_fim) return 'Informe o horário de início e de fim.'
  if (f.hora_fim <= f.hora_inicio) return 'O fim tem de ser depois do início.'
  if (f.valor !== '' && !(Number(f.valor) >= 0)) return 'Valor inválido — ou deixe vazio para gratuito.'
  if (f.vagas !== '' && !(Number(f.vagas) >= 1)) return 'As vagas começam em 1 — ou deixe vazio para sem limite.'
  const d = somenteDigitos(f.contato)
  if (f.contato.trim() && (d.length < 10 || d.length > 13)) {
    return 'Informe o WhatsApp com DDD, ou deixe vazio para usar o telefone da unidade.'
  }
  return null
}

export default function TreinoLivre() {
  const { autenticado } = useAuth()
  const { academias, academiaId } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  // onde o usuário abre o tatame: a direção e o professor de cada academia
  const publicaveis = useMemo(
    () => (autenticado ? academias.filter((a) => pode('publicarTreinoLivre', a.papel)) : []),
    [autenticado, academias],
  )
  const podePublicar = publicaveis.length > 0
  const chavePublicaveis = publicaveis.map((a) => a.id).join(',')

  const [modo, setModo] = useState('explorar')
  const [itens, setItens] = useState([])
  const [meus, setMeus] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(null)
  const [busca, setBusca] = useState('')
  const [cidade, setCidade] = useState('')
  const [tipo, setTipo] = useState('')
  const [periodo, setPeriodo] = useState('')
  const [detalhe, setDetalhe] = useState(null)
  const [form, setForm] = useState(null)

  const buscar = useCallback(async (vale) => {
    const ids = chavePublicaveis ? chavePublicaveis.split(',') : []
    const [pub, mine] = await Promise.all([
      supabase.rpc('treinos_livres_publicos'),
      ids.length
        ? supabase
            .from('treinos_livres')
            .select('*, filial:filiais(nome), academia:academias(nome)')
            .in('academia_id', ids)
            .order('data', { ascending: false })
            .limit(300)
        : Promise.resolve({ data: [] }),
    ])
    if (!vale(pub, mine)) return
    setErro(pub.error ? traduzErro(pub.error) : null)
    if (mine.error) toastErro(traduzErro(mine.error))
    setItens(pub.data ?? [])
    setMeus(mine.data ?? [])
    setCarregando(false)
  }, [chavePublicaveis, toastErro])

  const carregar = useCarga(buscar, ['treinos_livres'], setCarregando)

  // saiu da conta ou perdeu a permissão: a aba da academia some
  useEffect(() => {
    if (!podePublicar) setModo('explorar')
  }, [podePublicar])

  const cidades = useMemo(
    () => [...new Set(itens.map(chaveCidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [itens],
  )

  const numeros = useMemo(
    () => ({
      treinos: itens.length,
      academias: new Set(itens.map((t) => t.academia_slug)).size,
      cidades: cidades.length,
    }),
    [itens, cidades],
  )

  const filtrados = useMemo(() => {
    const termo = normalizar(busca.trim())
    const hoje = hojeISO()
    const semana = somaDias(hoje, 6)
    return itens.filter((t) => {
      if (cidade && chaveCidade(t) !== cidade) return false
      if (tipo && t.tipo !== tipo && t.tipo !== 'AMBOS') return false
      if (periodo === 'HOJE' && t.proxima_data !== hoje) return false
      if (periodo === 'SEMANA' && t.proxima_data > semana) return false
      if (periodo === 'FDS') {
        const dow = diaDe(t.proxima_data).getDay()
        if (t.proxima_data > semana || (dow !== 0 && dow !== 6)) return false
      }
      if (!termo) return true
      return normalizar([t.titulo, t.academia_nome, t.filial_nome, t.bairro, t.cidade, t.uf].join(' ')).includes(termo)
    })
  }, [itens, busca, cidade, tipo, periodo])

  // da academia: os que ainda vão acontecer primeiro, do mais perto ao mais longe
  const meusOrdenados = useMemo(() => {
    const com = meus.map((t) => ({ ...t, proxima: t.ativo ? proximaData(t) : null }))
    return com.sort((a, b) => {
      if (a.proxima && b.proxima) return a.proxima.localeCompare(b.proxima)
      if (a.proxima) return -1
      if (b.proxima) return 1
      return b.data.localeCompare(a.data)
    })
  }, [meus])

  const filtrando = Boolean(busca || cidade || tipo || periodo)
  const limpar = () => { setBusca(''); setCidade(''); setTipo(''); setPeriodo('') }

  function novo() {
    const atual = publicaveis.find((a) => a.id === academiaId) ?? publicaveis[0]
    setForm(treinoVazio(atual?.id))
  }

  /*
   * `.select()` no fim: um UPDATE/DELETE barrado pela RLS volta sem erro e sem
   * linha, e a tela diria "feito" sem nada ter mudado.
   */
  async function alternar(t) {
    const { data: linhas, error } = await supabase
      .from('treinos_livres')
      .update({ ativo: !t.ativo })
      .eq('id', t.id)
      .select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou: o treino livre é da direção e dos professores da academia.')
    sucesso(t.ativo ? 'Treino livre despublicado: ele sai da página pública.' : 'Treino livre publicado de novo.')
    carregar()
  }

  async function excluir(t) {
    const ok = await confirmar({
      titulo: 'Excluir este treino livre?',
      item: `${t.titulo} · ${t.filial?.nome ?? ''}`,
      mensagem: 'A publicação é apagada de vez. Para só tirar da página pública, use "Despublicar".',
      confirmar: 'Excluir',
    })
    if (!ok) return
    const { data: linhas, error } = await supabase.from('treinos_livres').delete().eq('id', t.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a exclusão: o treino livre é da direção e dos professores da academia.')
    sucesso('Treino livre excluído.')
    carregar()
  }

  return (
    <div className="vt">
      <header className="mapa-topo vt-topo">
        <Link to={autenticado ? '/' : '/sobre'} className="row-tight" style={{ gap: 10 }}>
          <LogoMark size={34} />
          <div>
            <div className="brand-name">GJITSU</div>
            <div className="brand-sub">Treino livre</div>
          </div>
        </Link>

        <div className="vt-topo-links">
          <Link to="/vitrine" className="btn btn-ghost">
            <Store size={16} /> Academias
          </Link>
          <Link to={autenticado ? '/' : '/login'} className="btn btn-primary">
            <LogIn size={16} /> {autenticado ? 'Ir para o painel' : 'Entrar'}
          </Link>
        </div>
      </header>

      <main className="vt-corpo">
        <section className="vt-hero">
          <Badge tom="brand"><Handshake size={12} /> Treino livre</Badge>
          <h1>Treine em outras academias</h1>
          <p>
            Academias que abrem o tatame para quem treina em outro lugar. Veja onde e quando tem
            treino livre, confira as regras da casa e fale com a academia antes de ir.
          </p>
          <div className="vt-numeros">
            <div><b>{numero(numeros.treinos)}</b><span>treino(s) livre(s)</span></div>
            <div><b>{numero(numeros.academias)}</b><span>academia(s)</span></div>
            <div><b>{numero(numeros.cidades)}</b><span>cidade(s)</span></div>
          </div>
          {podePublicar ? (
            <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button variant="primary" icon={Plus} onClick={novo}>Publicar treino livre</Button>
              <Segmented
                value={modo}
                onChange={setModo}
                options={[
                  { valor: 'explorar', label: 'Explorar' },
                  { valor: 'meus', label: `Da minha academia${meus.length ? ` (${meus.length})` : ''}` },
                ]}
              />
            </div>
          ) : !autenticado ? (
            <span className="small dim">
              Sua academia vai abrir o tatame? <Link to="/login">Entre</Link> para publicar o treino livre.
            </span>
          ) : null}
        </section>

        {carregando ? (
          <Loading texto="Procurando treinos livres…" altura={320} />
        ) : erro ? (
          <Card className="card-pad">
            <Empty icon={Handshake} title="Não foi possível abrir o treino livre">{erro}</Empty>
          </Card>
        ) : modo === 'meus' && podePublicar ? (
          <Card>
            {meusOrdenados.length === 0 ? (
              <Empty
                icon={Handshake}
                title="Nenhum treino livre publicado"
                action={<Button variant="primary" icon={Plus} onClick={novo}>Publicar treino livre</Button>}
              >
                Abra o tatame para quem é de outra academia: a publicação aparece nesta página, aberta a
                qualquer pessoa.
              </Empty>
            ) : (
              <div className="lista-presencas">
                {meusOrdenados.map((t) => {
                  const ref = t.proxima ?? t.data
                  const passou = t.ativo && !t.proxima
                  return (
                    <div key={t.id} className="presenca-linha lj-linha" style={{ opacity: t.proxima ? 1 : 0.65 }}>
                      <span className={`tl-dia${t.proxima ? '' : ' tl-dia-passado'}`} aria-hidden="true">
                        <b>{diaDe(ref).getDate()}</b>
                        <span>{mesCurto(ref)}</span>
                      </span>
                      <div className="lj-linha-txt">
                        <div className="person-name truncate">{t.titulo}</div>
                        <div className="small dim truncate">
                          {publicaveis.length > 1 && t.academia?.nome ? `${t.academia.nome} · ` : ''}
                          {t.filial?.nome ?? 'Unidade'} ·{' '}
                          {t.recorrencia === 'SEMANAL' ? todaSemana(diaDe(t.data).getDay()) : fmtData(t.data)} ·{' '}
                          {hora(t.hora_inicio)}–{hora(t.hora_fim)}
                        </div>
                      </div>
                      <Badge tom={t.proxima ? 'ok' : undefined}>
                        {!t.ativo ? 'Despublicado' : t.proxima ? `Próximo: ${quando(t.proxima)}` : 'Já aconteceu'}
                      </Badge>
                      <div className="row-tight" style={{ gap: 6 }}>
                        <Button size="sm" icon={Pencil} onClick={() => setForm({ ...paraForm(t), id: t.id })}>Editar</Button>
                        {passou ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={Copy}
                            onClick={() => setForm({ ...paraForm(t), data: proximoSabado(), ate: '', ativo: true })}
                          >
                            Repetir
                          </Button>
                        ) : (
                          <Button size="sm" variant="ghost" icon={Power} onClick={() => alternar(t)}>
                            {t.ativo ? 'Despublicar' : 'Publicar'}
                          </Button>
                        )}
                        <Button size="sm" variant="danger" icon={Trash2} title="Excluir" aria-label={`Excluir ${t.titulo}`} onClick={() => excluir(t)} />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        ) : (
          <>
            <div className="vt-filtros">
              <div className="input-icon vt-busca">
                <Search size={16} />
                <input
                  className="input"
                  placeholder="Academia, bairro ou cidade…"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  aria-label="Buscar"
                />
                {busca && (
                  <button className="mapa-limpar" onClick={() => setBusca('')} aria-label="Limpar busca">
                    <X size={14} />
                  </button>
                )}
              </div>
              {cidades.length > 1 && (
                <div style={{ minWidth: 190 }}>
                  <Select
                    value={cidade}
                    onChange={(e) => setCidade(e.target.value)}
                    options={[{ value: '', label: 'Todas as cidades' }, ...cidades.map((c) => ({ value: c, label: c }))]}
                    aria-label="Filtrar por cidade"
                  />
                </div>
              )}
              <Segmented value={tipo} onChange={setTipo} options={TIPOS_FILTRO} />
            </div>

            <div className="lj-tams">
              {QUANDO.map((q) => (
                <button
                  key={q.valor}
                  type="button"
                  className={`lj-tam${periodo === q.valor ? ' on' : ''}`}
                  onClick={() => setPeriodo(q.valor)}
                  aria-pressed={periodo === q.valor}
                >
                  {q.label}
                </button>
              ))}
            </div>

            {filtrados.length === 0 ? (
              <Card className="card-pad">
                <Empty
                  icon={Handshake}
                  title={itens.length ? 'Nenhum treino livre com esse filtro' : 'Nenhum treino livre marcado'}
                  action={filtrando && <Button size="sm" variant="primary" onClick={limpar}>Limpar filtros</Button>}
                >
                  {itens.length
                    ? 'Tente outro dia, outra cidade ou tire o filtro de kimono/no-gi.'
                    : 'Quando uma academia abrir o tatame para visitantes, o treino aparece aqui.'}
                </Empty>
              </Card>
            ) : (
              <div className="vt-grade">
                {filtrados.map((t) => (
                  <CartaoTreino key={t.treino_id} t={t} onAbrir={setDetalhe} />
                ))}
              </div>
            )}
          </>
        )}
      </main>

      <DetalheTreino t={detalhe} onClose={() => setDetalhe(null)} />

      {form && (
        <FormTreino
          inicial={form}
          publicaveis={publicaveis}
          onClose={() => setForm(null)}
          onSalvo={() => { setForm(null); setModo('meus'); carregar() }}
        />
      )}
    </div>
  )
}

/* ------------------------------ os selos -------------------------------- */
function TagsTreino({ t }) {
  const tp = TIPO_TREINO_LIVRE_MAP[t.tipo]
  return (
    <div className="vt-tags">
      <Badge tom={tp?.tom}>{tp?.label ?? t.tipo}</Badge>
      <Badge tom={gratuito(t) ? 'ok' : undefined}>{gratuito(t) ? 'Gratuito' : moeda(t.valor)}</Badge>
      {t.publico !== 'MISTO' && <Badge tom="info">{PUBLICO_TREINO_MAP[t.publico]?.label}</Badge>}
      {t.faixa_minima && <Badge>A partir da {FAIXA_MAP[t.faixa_minima]?.label.toLowerCase()}</Badge>}
      {t.recorrencia === 'SEMANAL' && (
        <Badge tom="accent"><Repeat size={11} /> {todaSemana(t.dia_semana)}</Badge>
      )}
    </div>
  )
}

/* ------------------------------ um treino ------------------------------- */
function CartaoTreino({ t, onAbrir }) {
  return (
    <button type="button" className="vt-card" onClick={() => onAbrir(t)}>
      <div className="vt-card-topo">
        {/* o dia no lugar da logo: é por ele que se escolhe */}
        <span className="tl-dia" aria-hidden="true">
          <b>{diaDe(t.proxima_data).getDate()}</b>
          <span>{mesCurto(t.proxima_data)}</span>
        </span>
        <div>
          <b className="truncate">{t.titulo}</b>
          <span className="small dim truncate">{t.academia_nome} · {t.filial_nome}</span>
        </div>
      </div>

      <div className="small vt-linha tl-quando">
        <Clock size={12} /> {quando(t.proxima_data)} · {hora(t.hora_inicio)}–{hora(t.hora_fim)}
      </div>
      <div className="small dim vt-linha">
        <MapPin size={12} /> <span className="truncate">{lugarDe(t) || 'Endereço não informado'}</span>
      </div>

      <TagsTreino t={t} />

      <span className="vt-card-cta">
        Detalhes e contato <ChevronRight size={14} />
      </span>
    </button>
  )
}

/* ---------------------------- o detalhe --------------------------------- */
function DetalheTreino({ t, onClose }) {
  if (!t) return null

  const temPonto = t.latitude != null && t.longitude != null
  // sem coordenada, a rota sai pelo endereço escrito — o Maps resolve
  const destino = temPonto
    ? `${t.latitude},${t.longitude}`
    : [t.logradouro, t.numero, t.bairro, t.cidade, t.uf].filter(Boolean).join(', ')
  const rota = destino ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}` : null

  const whats = linkWhatsapp(
    t.contato,
    `Olá! Vi no GJITSU o treino livre de ${fmtData(t.proxima_data)}, às ${hora(t.hora_inicio)}, na unidade ${t.filial_nome}. Posso participar?`,
  )
  const endereco = [[t.logradouro, t.numero].filter(Boolean).join(', '), lugarDe(t), t.cep].filter(Boolean).join(' — ')

  return (
    <Modal
      open
      onClose={onClose}
      title={t.titulo}
      subtitle={`${t.academia_nome} · ${t.filial_nome}`}
      largura={560}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Fechar</Button>
          {whats ? (
            <a className="btn btn-primary" href={whats} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={16} /> Falar com a academia
            </a>
          ) : (
            <span className="small dim">A academia não informou um contato.</span>
          )}
        </>
      }
    >
      <div className="modal-body">
        <div className="row" style={{ gap: 12, alignItems: 'center' }}>
          <LogoFilial url={t.academia_logo} size={52} alt={t.academia_nome} />
          <TagsTreino t={t} />
        </div>

        <div className="tl-info small">
          <div>
            <CalendarDays size={15} />
            <span>
              <b>{quando(t.proxima_data)}</b> · {fmtData(t.proxima_data, { weekday: 'long', day: 'numeric', month: 'long' })}
              {t.recorrencia === 'SEMANAL' && ` — repete ${todaSemana(t.dia_semana)}${t.ate ? `, até ${fmtData(t.ate)}` : ''}`}
            </span>
          </div>
          <div>
            <Clock size={15} />
            <span>Das {hora(t.hora_inicio)} às {hora(t.hora_fim)}</span>
          </div>
          <div>
            <MapPin size={15} />
            <span>{endereco || 'Endereço não informado'}</span>
          </div>
          <div>
            <Tag size={15} />
            <span>{gratuito(t) ? 'Gratuito' : `${moeda(t.valor)} por pessoa`}</span>
          </div>
          {t.vagas && (
            <div>
              <Users size={15} />
              <span>{numero(t.vagas)} vaga(s)</span>
            </div>
          )}
        </div>

        {t.descricao && <p className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{t.descricao}</p>}

        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
          {rota && (
            <a className="btn" href={rota} target="_blank" rel="noopener noreferrer" style={{ flex: 1 }}>
              <Navigation size={16} /> Como chegar
            </a>
          )}
          {t.na_vitrine && t.academia_slug && (
            <Link to={`/vitrine/${t.academia_slug}`} className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>
              <Store size={16} /> Conhecer a academia
            </Link>
          )}
        </div>

        <Alert tom="info" icon={ShieldCheck}>
          Treino livre é a casa dos outros: confirme com a academia antes de ir, leve o kimono limpo (ou a
          roupa de no-gi), unhas cortadas, e siga as regras do tatame.
        </Alert>
      </div>
    </Modal>
  )
}

/* ----------------------------- publicar --------------------------------- */
function FormTreino({ inicial, publicaveis, onClose, onSalvo }) {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const [f, setF] = useState(inicial)
  const [filiais, setFiliais] = useState([])
  const [salvando, setSalvando] = useState(false)

  const set = (m) => setF((x) => ({ ...x, ...m }))

  // as unidades da academia escolhida; trocou de academia, a unidade acompanha
  useEffect(() => {
    if (!f.academia_id) {
      setFiliais([])
      return
    }
    let vivo = true
    supabase
      .from('filiais')
      .select('id, nome, telefone, is_matriz')
      .eq('academia_id', f.academia_id)
      .eq('status', 'ATIVO')
      .order('is_matriz', { ascending: false })
      .order('nome')
      .then(({ data: lista }) => {
        if (!vivo) return
        const l = lista ?? []
        setFiliais(l)
        setF((x) => (l.some((u) => u.id === x.filial_id) ? x : { ...x, filial_id: l[0]?.id ?? '' }))
      })
    return () => { vivo = false }
  }, [f.academia_id])

  const unidade = filiais.find((u) => u.id === f.filial_id)
  const dow = f.data ? diaDe(f.data).getDay() : null

  /*
   * `.select()` no fim: um INSERT/UPDATE barrado pela RLS pode voltar sem erro
   * e sem linha, e a tela diria "publicado" sem nada ter sido gravado.
   */
  async function salvar() {
    const problema = validar(f)
    if (problema) return toastErro(problema)

    const payload = {
      academia_id: f.academia_id,
      filial_id: f.filial_id,
      titulo: f.titulo.trim(),
      descricao: f.descricao.trim() || null,
      tipo: f.tipo,
      publico: f.publico,
      faixa_minima: f.faixa_minima || null,
      recorrencia: f.recorrencia,
      data: f.data,
      ate: f.recorrencia === 'SEMANAL' && f.ate ? f.ate : null,
      hora_inicio: f.hora_inicio,
      hora_fim: f.hora_fim,
      valor: f.valor === '' ? null : Number(f.valor),
      vagas: f.vagas === '' ? null : Math.floor(Number(f.vagas)),
      contato: f.contato.trim() || null,
      ativo: f.ativo,
    }

    setSalvando(true)
    const r = f.id
      ? await supabase.from('treinos_livres').update(payload).eq('id', f.id).select('id')
      : await supabase.from('treinos_livres').insert({ ...payload, created_by: profile.id }).select('id')
    setSalvando(false)

    if (r.error) return toastErro(traduzErro(r.error))
    if (!r.data?.length) return toastErro('O banco recusou: publicar treino livre é da direção e dos professores da academia.')

    sucesso(
      f.id
        ? 'Treino livre atualizado.'
        : payload.ativo
          ? 'Treino livre publicado! Ele já aparece na página pública.'
          : 'Treino livre salvo, sem publicar.',
    )
    onSalvo()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={f.id ? 'Editar treino livre' : 'Publicar treino livre'}
      subtitle="Aparece na página pública /treino-livre, para qualquer pessoa."
      largura={720}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button variant="primary" icon={Handshake} loading={salvando} onClick={salvar}>
            {f.id ? 'Salvar' : f.ativo ? 'Publicar' : 'Salvar sem publicar'}
          </Button>
        </>
      }
    >
      <form className="modal-body" onSubmit={(e) => e.preventDefault()}>
        <div className="form-grid">
          {publicaveis.length > 1 && (
            <Select
              label="Academia"
              value={f.academia_id}
              onChange={(e) => set({ academia_id: e.target.value, filial_id: '' })}
              options={publicaveis.map((a) => ({ value: a.id, label: a.nome }))}
            />
          )}
          <Select
            label="Unidade (o endereço é o dela)"
            value={f.filial_id}
            onChange={(e) => set({ filial_id: e.target.value })}
            options={filiais.length ? filiais.map((u) => ({ value: u.id, label: u.nome })) : [{ value: '', label: 'Carregando unidades…' }]}
          />
          <Input
            label="Título"
            span2
            maxLength={100}
            placeholder="Ex.: Treino livre de sábado"
            value={f.titulo}
            onChange={(e) => set({ titulo: e.target.value })}
          />
        </div>

        <div className="col" style={{ gap: 10 }}>
          <span className="field-label">Quando</span>
          <Segmented
            value={f.recorrencia}
            onChange={(v) => set({ recorrencia: v })}
            options={[
              { valor: 'UNICO', label: 'Uma vez' },
              { valor: 'SEMANAL', label: 'Toda semana' },
            ]}
          />
          <div className="form-grid">
            <Input
              label={f.recorrencia === 'UNICO' ? 'Dia' : 'A partir de'}
              type="date"
              min={f.id ? undefined : hojeISO()}
              value={f.data}
              onChange={(e) => set({ data: e.target.value })}
            />
            {f.recorrencia === 'SEMANAL' && (
              <Input
                label="Até (opcional)"
                type="date"
                min={f.data}
                value={f.ate}
                hint="Vazio = toda semana, até você despublicar."
                onChange={(e) => set({ ate: e.target.value })}
              />
            )}
            <Input label="Começa às" type="time" value={f.hora_inicio} onChange={(e) => set({ hora_inicio: e.target.value })} />
            <Input label="Termina às" type="time" value={f.hora_fim} onChange={(e) => set({ hora_fim: e.target.value })} />
          </div>
          {f.recorrencia === 'SEMANAL' && dow != null && (
            <Alert tom="info" icon={Repeat}>
              Acontece {todaSemana(dow)}, {f.ate ? `até ${fmtData(f.ate)}` : 'até você despublicar'}. A página pública
              mostra sempre a próxima data.
            </Alert>
          )}
        </div>

        <div className="form-grid">
          <Select
            label="Tipo"
            value={f.tipo}
            onChange={(e) => set({ tipo: e.target.value })}
            options={TIPOS_TREINO_LIVRE.map((t) => ({ value: t.valor, label: t.label }))}
          />
          <Select
            label="Público"
            value={f.publico}
            onChange={(e) => set({ publico: e.target.value })}
            options={PUBLICOS_TREINO.map((p) => ({ value: p.valor, label: p.label }))}
          />
          <Select
            label="Faixa mínima"
            value={f.faixa_minima}
            onChange={(e) => set({ faixa_minima: e.target.value })}
            options={[
              { value: '', label: 'Todas as faixas' },
              ...FAIXAS.filter((x) => x.valor !== 'BRANCA').map((x) => ({ value: x.valor, label: `A partir da ${x.label.toLowerCase()}` })),
            ]}
          />
          <Input
            label="Valor por pessoa (R$)"
            type="number"
            step="0.01"
            min="0"
            placeholder="Gratuito"
            hint="Vazio = gratuito."
            value={f.valor}
            onChange={(e) => set({ valor: e.target.value })}
          />
          <Input
            label="Vagas (opcional)"
            type="number"
            min="1"
            placeholder="Sem limite"
            value={f.vagas}
            onChange={(e) => set({ vagas: e.target.value })}
          />
          <Input
            label="WhatsApp para contato (opcional)"
            inputMode="tel"
            placeholder="(11) 99999-0000"
            hint={`Vazio = ${unidade?.telefone ? `o telefone da unidade, ${fmtTel(unidade.telefone)}` : 'o telefone da unidade ou da academia'}.`}
            value={f.contato}
            onChange={(e) => set({ contato: e.target.value })}
          />
          <Textarea
            label="Regras e recados"
            span2
            rows={3}
            maxLength={1000}
            placeholder="O que levar, se precisa avisar antes, regras da casa…"
            value={f.descricao}
            onChange={(e) => set({ descricao: e.target.value })}
          />
        </div>

        <Switch
          label="Publicado (aparece na página pública)"
          checked={f.ativo}
          onChange={(e) => set({ ativo: e.target.checked })}
        />
      </form>
    </Modal>
  )
}
