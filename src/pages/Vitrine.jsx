import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  Clock,
  Globe,
  LogIn,
  MapPin,
  MapPinned,
  MessageCircle,
  Navigation,
  Phone,
  Search,
  Store,
  Tag,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { DIAS_SEMANA, PUBLICO_TREINO_MAP, TIPO_TREINO_MAP } from '../lib/constants'
import { hora, linkWhatsapp, numero, telefone as fmtTel } from '../lib/format'
import { Badge, Button, Card, Empty, Loading, Modal, Segmented } from '../components/ui'
import SelectMenu from '../components/SelectMenu'
import { LogoMark } from '../components/Logo'
import LogoFilial from '../components/LogoFilial'
import AgendarExperimental from '../components/AgendarExperimental'

/*
 * Vitrine pública de academias.
 *
 * Aberta a qualquer pessoa, logada ou não: é por aqui que alguém procurando
 * onde treinar encontra as unidades. A organização é pela ACADEMIA principal
 * — as unidades aparecem debaixo da academia a que pertencem, e cada academia
 * tem a sua página (/vitrine/:slug), um link que ela mesma pode divulgar.
 *
 * Quem aparece é decidido no banco (vitrine_filiais): academia e unidade
 * ativas, com "mostrar na vitrine" ligado. A tela não filtra nada por conta
 * própria além do que o visitante pede.
 */

const FILTROS_TREINO = [
  { valor: '', label: 'Todos' },
  { valor: 'KIMONO', label: 'Kimono' },
  { valor: 'NOGI', label: 'No-Gi' },
  { valor: 'FEMININO', label: 'Turma feminina' },
  { valor: 'EXPERIMENTAL', label: 'Aula experimental' },
]

// a semana da academia começa na segunda, não no domingo do calendário
const ORDEM_DIAS = [1, 2, 3, 4, 5, 6, 0]

/** Sem acento e em minúsculas: "sao paulo" encontra "São Paulo". */
const normalizar = (v) =>
  String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const chaveCidade = (u) => (u.cidade ? `${u.cidade}${u.uf ? `/${u.uf}` : ''}` : '')

/*
 * O site vem digitado pela academia e vira link numa página PÚBLICA. Só sai
 * http(s): um "javascript:..." no cadastro seria código rodando no navegador
 * de qualquer visitante.
 */
function urlSegura(site) {
  const s = String(site ?? '').trim()
  if (!s) return null
  const comEsquema = /^https?:\/\//i.test(s) ? s : `https://${s}`
  try {
    const u = new URL(comEsquema)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null
  } catch {
    return null
  }
}

export default function Vitrine() {
  const { slug } = useParams()
  const { autenticado } = useAuth()

  const [unidades, setUnidades] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(null)
  const [busca, setBusca] = useState('')
  const [cidade, setCidade] = useState('')
  const [treino, setTreino] = useState('')
  const [detalhe, setDetalhe] = useState(null)

  useEffect(() => {
    supabase.rpc('vitrine_filiais').then(({ data, error }) => {
      if (error) setErro(traduzErro(error))
      setUnidades(data ?? [])
      setCarregando(false)
    })
  }, [])

  // trocou de academia (ou voltou para a lista): os filtros da página
  // anterior não fazem sentido aqui — uma cidade escolhida lá deixaria esta
  // página vazia
  useEffect(() => {
    setBusca('')
    setCidade('')
    window.scrollTo(0, 0)
  }, [slug])

  // a página de uma academia é a mesma vitrine, recortada pelo slug
  const base = useMemo(
    () => (slug ? unidades.filter((u) => u.academia_slug === slug) : unidades),
    [unidades, slug],
  )
  const academia = slug ? base[0] ?? null : null

  const totalPorAcademia = useMemo(() => {
    const m = new Map()
    for (const u of unidades) m.set(u.academia_id, (m.get(u.academia_id) ?? 0) + 1)
    return m
  }, [unidades])

  const cidades = useMemo(
    () =>
      [...new Set(base.map(chaveCidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [base],
  )

  const numeros = useMemo(
    () => ({
      academias: new Set(base.map((u) => u.academia_id)).size,
      unidades: base.length,
      cidades: cidades.length,
    }),
    [base, cidades],
  )

  const filtradas = useMemo(() => {
    const termo = normalizar(busca.trim())
    return base.filter((u) => {
      if (cidade && chaveCidade(u) !== cidade) return false
      if (treino === 'KIMONO' && !u.tem_kimono) return false
      if (treino === 'NOGI' && !u.tem_nogi) return false
      if (treino === 'FEMININO' && !u.tem_feminino) return false
      if (treino === 'EXPERIMENTAL' && !u.aceita_experimental) return false
      if (!termo) return true
      return normalizar(
        [u.academia_nome, u.filial_nome, u.bairro, u.cidade, u.uf, u.modalidade].join(' '),
      ).includes(termo)
    })
  }, [base, busca, cidade, treino])

  // agrupadas pela academia principal: é por ela que se procura
  const grupos = useMemo(() => {
    const mapa = new Map()
    for (const u of filtradas) {
      if (!mapa.has(u.academia_id)) {
        mapa.set(u.academia_id, {
          id: u.academia_id,
          nome: u.academia_nome,
          slug: u.academia_slug,
          logo: u.academia_logo,
          modalidade: u.modalidade,
          unidades: [],
        })
      }
      mapa.get(u.academia_id).unidades.push(u)
    }
    return [...mapa.values()]
  }, [filtradas])

  const filtrando = Boolean(busca || cidade || treino)
  const limpar = () => { setBusca(''); setCidade(''); setTreino('') }

  return (
    <div className="vt">
      <header className="mapa-topo vt-topo">
        <Link to={autenticado ? '/' : '/sobre'} className="row-tight" style={{ gap: 10 }}>
          <LogoMark size={34} />
          <div>
            <div className="brand-name">GJITSU</div>
            <div className="brand-sub">Vitrine de academias</div>
          </div>
        </Link>

        <div className="vt-topo-links">
          <Link to="/marketplace" className="btn btn-ghost">
            <Tag size={16} /> Marketplace
          </Link>
          <Link to="/mapa" className="btn btn-ghost">
            <MapPinned size={16} /> Mapa
          </Link>
          <Link to={autenticado ? '/' : '/login'} className="btn btn-primary">
            <LogIn size={16} /> {autenticado ? 'Ir para o painel' : 'Entrar'}
          </Link>
        </div>
      </header>

      <main className="vt-corpo">
        {carregando ? (
          <Loading texto="Abrindo a vitrine…" altura={360} />
        ) : erro ? (
          <Card className="card-pad">
            <Empty icon={Store} title="Não foi possível abrir a vitrine">{erro}</Empty>
          </Card>
        ) : slug && !academia ? (
          <Card className="card-pad">
            <Empty
              icon={Store}
              title="Academia não encontrada"
              action={<Link to="/vitrine" className="btn btn-primary">Ver todas as academias</Link>}
            >
              O endereço pode estar errado, ou a academia não está mais na vitrine.
            </Empty>
          </Card>
        ) : (
          <>
            {academia ? (
              <CabecalhoAcademia a={academia} numeros={numeros} />
            ) : (
              <section className="vt-hero">
                <Badge tom="brand"><Store size={12} /> Vitrine de academias</Badge>
                <h1>Encontre onde treinar</h1>
                <p>
                  As academias e as unidades de cada uma. Procure pela academia, pelo bairro
                  ou pela cidade, veja a grade de treinos e fale direto com a unidade.
                </p>
                <div className="vt-numeros">
                  <div><b>{numero(numeros.academias)}</b><span>academia(s)</span></div>
                  <div><b>{numero(numeros.unidades)}</b><span>unidade(s)</span></div>
                  <div><b>{numero(numeros.cidades)}</b><span>cidade(s)</span></div>
                </div>
              </section>
            )}

            <div className="vt-filtros">
              <div className="input-icon vt-busca">
                <Search size={16} />
                <input
                  className="input"
                  placeholder={academia ? 'Buscar unidade ou bairro…' : 'Academia, unidade, bairro ou cidade…'}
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
                <SelectMenu
                  style={{ minWidth: 200 }}
                  value={cidade}
                  onChange={(e) => setCidade(e.target.value)}
                  options={[{ value: '', label: 'Todas as cidades' }, ...cidades.map((c) => ({ value: c, label: c }))]}
                  aria-label="Filtrar por cidade"
                />
              )}

              <Segmented value={treino} onChange={setTreino} options={FILTROS_TREINO} />
            </div>

            {filtradas.length === 0 ? (
              <Card className="card-pad">
                <Empty
                  icon={MapPin}
                  title={base.length ? 'Nada encontrado' : 'A vitrine ainda está vazia'}
                  action={filtrando && <Button size="sm" variant="primary" onClick={limpar}>Limpar filtros</Button>}
                >
                  {base.length
                    ? 'Tente outro nome, outra cidade ou tire o filtro de treino.'
                    : 'As academias aparecem aqui quando marcam as unidades para a vitrine pública.'}
                </Empty>
              </Card>
            ) : academia ? (
              <div className="vt-grade">
                {filtradas.map((u) => (
                  <CartaoUnidade key={u.filial_id} u={u} onAbrir={setDetalhe} />
                ))}
              </div>
            ) : (
              grupos.map((g) => {
                const total = totalPorAcademia.get(g.id) ?? g.unidades.length
                return (
                  <section className="vt-grupo" key={g.id}>
                    <Link to={`/vitrine/${g.slug}`} className="vt-grupo-cab">
                      <LogoFilial url={g.logo} size={48} alt={g.nome} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <h2 className="truncate">{g.nome}</h2>
                        <div className="small dim">
                          {g.modalidade ? `${g.modalidade} · ` : ''}
                          {g.unidades.length === total
                            ? `${numero(total)} unidade(s)`
                            : `${numero(g.unidades.length)} de ${numero(total)} unidades`}
                        </div>
                      </div>
                      <span className="vt-ver">Ver academia <ChevronRight size={15} /></span>
                    </Link>

                    <div className="vt-grade">
                      {g.unidades.map((u) => (
                        <CartaoUnidade key={u.filial_id} u={u} onAbrir={setDetalhe} />
                      ))}
                    </div>
                  </section>
                )
              })
            )}
          </>
        )}
      </main>

      <DetalheUnidade unidade={detalhe} naAcademia={Boolean(slug)} onClose={() => setDetalhe(null)} />
    </div>
  )
}

/* ----------------------------- a academia ------------------------------- */
function CabecalhoAcademia({ a, numeros }) {
  const site = urlSegura(a.academia_site)
  const desde = a.fundada_em ? String(a.fundada_em).slice(0, 4) : null

  return (
    <section className="vt-hero">
      <Link to="/vitrine" className="vt-voltar">
        <ArrowLeft size={15} /> Todas as academias
      </Link>

      <div className="row" style={{ gap: 16, alignItems: 'center' }}>
        <LogoFilial url={a.academia_logo} size={72} alt={a.academia_nome} />
        <div className="col" style={{ gap: 8, minWidth: 0 }}>
          <h1>{a.academia_nome}</h1>
          <div className="vt-tags">
            {a.modalidade && <Badge tom="accent">{a.modalidade}</Badge>}
            {desde && <Badge>Desde {desde}</Badge>}
            <Badge tom="brand">{numero(numeros.unidades)} unidade(s)</Badge>
            {numeros.cidades > 0 && <Badge>{numero(numeros.cidades)} cidade(s)</Badge>}
          </div>
        </div>
      </div>

      {a.academia_descricao && <p>{a.academia_descricao}</p>}

      {site && (
        <a className="btn btn-sm" href={site} target="_blank" rel="noopener noreferrer">
          <Globe size={14} /> Site da academia
        </a>
      )}
    </section>
  )
}

/* ------------------------------ uma unidade ----------------------------- */
function CartaoUnidade({ u, onAbrir }) {
  const lugar = [u.bairro, chaveCidade(u)].filter(Boolean).join(' · ')

  return (
    <button type="button" className="vt-card" onClick={() => onAbrir(u)}>
      <div className="vt-card-topo">
        <LogoFilial url={u.logo_url} size={44} alt={u.academia_nome} />
        <div>
          <b className="truncate">{u.filial_nome}</b>
          <span className="small dim truncate">{u.academia_nome}</span>
        </div>
        {u.is_matriz && <Badge tom="brand">Matriz</Badge>}
      </div>

      <div className="small dim vt-linha">
        <MapPin size={12} /> {lugar || 'Endereço não informado'}
      </div>
      {(u.abre_as || u.fecha_as) && (
        <div className="small dim vt-linha">
          <Clock size={12} /> Funciona {hora(u.abre_as)}–{hora(u.fecha_as)}
        </div>
      )}

      <div className="vt-tags">
        {u.treinos_semana > 0 ? (
          <Badge>{numero(u.treinos_semana)} treinos/semana</Badge>
        ) : (
          <Badge>Grade não publicada</Badge>
        )}
        {u.tem_kimono && <Badge tom="brand">Kimono</Badge>}
        {u.tem_nogi && <Badge tom="accent">No-Gi</Badge>}
        {u.tem_feminino && <Badge tom="info">Turma feminina</Badge>}
        {u.aceita_experimental && (
          <Badge tom="ok"><CalendarPlus size={11} /> Aula experimental</Badge>
        )}
      </div>

      <span className="vt-card-cta">
        Horários e contato <ChevronRight size={14} />
      </span>
    </button>
  )
}

/* --------------------------- detalhe da unidade ------------------------- */
function DetalheUnidade({ unidade: u, naAcademia, onClose }) {
  const [grade, setGrade] = useState(null)
  const [agendando, setAgendando] = useState(false)

  useEffect(() => {
    if (!u) return
    let vivo = true
    setGrade(null)
    setAgendando(false)
    supabase.rpc('vitrine_grade', { p_filial: u.filial_id }).then(({ data }) => {
      if (vivo) setGrade(data ?? [])
    })
    return () => { vivo = false }
  }, [u])

  if (!u) return null

  const temPonto = u.latitude != null && u.longitude != null
  // sem coordenada, a rota sai pelo endereço escrito — o Maps resolve
  const destino = temPonto
    ? `${u.latitude},${u.longitude}`
    : [u.logradouro, u.numero, u.bairro, u.cidade, u.uf].filter(Boolean).join(', ')
  const rota = destino
    ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}`
    : null

  const whats = linkWhatsapp(u.telefone)

  const porDia = ORDEM_DIAS
    .map((d) => ({ ...DIAS_SEMANA[d], treinos: (grade ?? []).filter((t) => t.dia_semana === d) }))
    .filter((d) => d.treinos.length)

  return (
    <>
    <Modal open onClose={onClose} title={u.filial_nome} subtitle={u.academia_nome} largura={560}>
      <div className="modal-body">
        <div className="row" style={{ gap: 12, alignItems: 'center' }}>
          <LogoFilial url={u.logo_url} size={56} alt={u.academia_nome} />
          <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
            <div className="vt-tags">
              {u.is_matriz && <Badge tom="brand">Matriz</Badge>}
              {u.modalidade && <Badge tom="accent">{u.modalidade}</Badge>}
              {u.faixas_etarias?.map((f) => <Badge key={f}>{f}</Badge>)}
            </div>
            <div className="small dim">
              {[u.logradouro, u.numero].filter(Boolean).join(', ') || 'Endereço não informado'}
              {u.bairro ? ` — ${u.bairro}` : ''}
              <br />
              {chaveCidade(u)}
              {u.cep ? ` · ${u.cep}` : ''}
            </div>
          </div>
        </div>

        <div className="row-tight small dim" style={{ gap: 14, flexWrap: 'wrap' }}>
          {u.telefone && (
            <span className="row-tight" style={{ gap: 5 }}>
              <Phone size={13} /> {fmtTel(u.telefone)}
            </span>
          )}
          {(u.abre_as || u.fecha_as) && (
            <span className="row-tight" style={{ gap: 5 }}>
              <Clock size={13} /> {hora(u.abre_as)}–{hora(u.fecha_as)}
            </span>
          )}
        </div>

        <div className="col" style={{ gap: 8 }}>
          {/* só oferece o agendamento quando há horário aberto para ele —
              quem decide isso é a academia, horário por horário */}
          {u.aceita_experimental ? (
            <Button variant="primary" block icon={CalendarPlus} onClick={() => setAgendando(true)}>
              Agendar aula experimental
            </Button>
          ) : (
            <span className="small dim">
              Esta unidade ainda não abriu horários para aula experimental pela vitrine
              {whats ? ' — fale com ela pelo WhatsApp.' : '.'}
            </span>
          )}

          <div className="row-tight" style={{ gap: 8 }}>
            {rota && (
              <a className="btn" href={rota} target="_blank" rel="noopener noreferrer" style={{ flex: 1 }}>
                <Navigation size={16} /> Como chegar
              </a>
            )}
            {whats && (
              <a className="btn" href={whats} target="_blank" rel="noopener noreferrer" style={{ flex: 1 }}>
                <MessageCircle size={16} /> WhatsApp
              </a>
            )}
          </div>

          {!whats && (
            <span className="small dim">Esta unidade ainda não informou um telefone para contato.</span>
          )}

          <div className="row-tight" style={{ gap: 8 }}>
            {temPonto && (
              <Link to={`/mapa?filial=${u.filial_id}`} className="btn btn-ghost" style={{ flex: 1 }}>
                <MapPin size={16} /> Ver no mapa
              </Link>
            )}
            {!naAcademia && (
              <Link to={`/vitrine/${u.academia_slug}`} className="btn btn-ghost" style={{ flex: 1 }} onClick={onClose}>
                <Store size={16} /> Todas as unidades
              </Link>
            )}
          </div>
        </div>

        {/* a grade é o que decide onde treinar — sem nome de professor, que é
            dado de pessoa e não da academia */}
        <div className="col" style={{ gap: 4 }}>
          <div className="row-tight" style={{ gap: 6 }}>
            <CalendarDays size={15} />
            <b>Horários de treino</b>
          </div>

          {grade === null ? (
            <Loading altura={90} texto="Carregando a grade…" />
          ) : porDia.length === 0 ? (
            <span className="small dim">Esta unidade ainda não publicou a grade de treinos.</span>
          ) : (
            <div>
              {porDia.map((d) => (
                <div className="vt-dia" key={d.valor}>
                  <b>{d.label}</b>
                  <div className="vt-treinos">
                    {d.treinos.map((t) => (
                      <div className="vt-treino" key={`${t.dia_semana}-${t.hora_inicio}`}>
                        <time>{hora(t.hora_inicio)}–{hora(t.hora_fim)}</time>
                        <Badge tom={t.tipo === 'KIMONO' ? 'brand' : 'accent'}>
                          {TIPO_TREINO_MAP[t.tipo]?.label ?? t.tipo}
                        </Badge>
                        {t.publico !== 'MISTO' && (
                          <Badge tom="info">{PUBLICO_TREINO_MAP[t.publico]?.label}</Badge>
                        )}
                        {t.aceita_experimental && <Badge tom="ok">Experimental</Badge>}
                        <span className="dim">{[t.faixa_etaria, t.nivel].filter(Boolean).join(' · ')}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>

    {agendando && <AgendarExperimental unidade={u} onClose={() => setAgendando(false)} />}
    </>
  )
}
