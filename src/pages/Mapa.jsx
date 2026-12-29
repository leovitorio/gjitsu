import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { MapContainer, TileLayer, useMap } from 'react-leaflet'
// este import precisa vir antes do markercluster: ele publica o `window.L`
// que o plugin usa (ver src/lib/leaflet.js)
import L from '../lib/leaflet'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import {
  CalendarPlus,
  Clock,
  Crosshair,
  List,
  LogIn,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Search,
  Store,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import {
  distancia,
  distanciaKm,
  hora,
  linkWhatsapp,
  numero,
  telefone as fmtTel,
} from '../lib/format'
import { Badge, Button, Card, Empty, Field, Loading, Modal } from '../components/ui'
import SelectMenu from '../components/SelectMenu'
import { LogoMark } from '../components/Logo'
import LogoFilial from '../components/LogoFilial'
import AgendarExperimental from '../components/AgendarExperimental'

// centro aproximado do Brasil, para o primeiro enquadramento
const CENTRO_BR = [-14.235, -51.925]

const LOGO_APP = `${import.meta.env.BASE_URL}logo-mark.png`

// distância máxima a partir da minha localização. '' = sem limite.
const RAIOS = [
  { value: '5', label: 'Até 5 km' },
  { value: '10', label: 'Até 10 km' },
  { value: '25', label: 'Até 25 km' },
  { value: '50', label: 'Até 50 km' },
  { value: '100', label: 'Até 100 km' },
  { value: '', label: 'Qualquer distância' },
]

const escaparHtml = (v) =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * <img> da logo para dentro de um divIcon. O `divIcon` recebe HTML cru, por
 * isso a URL é escapada; se a imagem quebrar, o onerror cai para a do app.
 */
function htmlLogo(url) {
  const src = escaparHtml(url || LOGO_APP)
  return `<img src="${src}" alt="" onerror="this.onerror=null;this.src='${LOGO_APP}'">`
}

/** O pino é a própria logo da unidade. */
function pinoDe(u) {
  return L.divIcon({
    className: 'mapa-pin-wrap',
    html: `<span class="mapa-pin">${htmlLogo(u.logo_url)}</span>`,
    // 42 do selo + 6 do bico; a âncora é a ponta do bico, que fica exatamente
    // sobre a coordenada — o selo (e o logo) sobe inteiro acima dela.
    iconSize: [42, 48],
    iconAnchor: [21, 48],
  })
}

/**
 * Pino de um grupo: a logo de uma das unidades com a quantidade num círculo
 * pequeno no canto inferior direito. Sem bico, porque o grupo não aponta para
 * um endereço — ele cobre uma área.
 */
function pinoDeGrupo(grupo) {
  const unidade = grupo.getAllChildMarkers()[0]?.unidade
  return L.divIcon({
    className: 'mapa-pin-wrap',
    html:
      `<span class="mapa-pin mapa-pin-grupo">${htmlLogo(unidade?.logo_url)}` +
      `<b class="mapa-pin-conta">${grupo.getChildCount()}</b></span>`,
    iconSize: [42, 42],
    iconAnchor: [21, 21],
  })
}

/**
 * Camada das unidades, com agrupamento.
 *
 * Os selos têm 42px: em zoom de cidade dois pinos próximos se escondem e a
 * pessoa não percebe que ali existe mais de uma academia. Agrupados, o número
 * mostra quantas são; o grupo abre sozinho conforme aproxima e, quando as
 * unidades estão na mesma coordenada (endereço geocodificado no centro da
 * cidade, por exemplo), clicar espalha os pinos em leque.
 */
function CamadaUnidades({ unidades, aoEscolher }) {
  const map = useMap()

  useEffect(() => {
    const grupo = L.markerClusterGroup({
      // raio menor que o padrão (80px): desagrupa uns dois níveis mais cedo
      maxClusterRadius: 40,
      showCoverageOnHover: false,
      spiderfyOnMaxZoom: true,
      spiderfyDistanceMultiplier: 1.7,
      iconCreateFunction: pinoDeGrupo,
    })

    // um ícone por logo, reaproveitado entre as unidades da mesma academia
    const icones = new Map()
    const iconeDe = (u) => {
      const chave = u.logo_url || LOGO_APP
      if (!icones.has(chave)) icones.set(chave, pinoDe(u))
      return icones.get(chave)
    }

    for (const u of unidades) {
      const marcador = L.marker([u.latitude, u.longitude], {
        icon: iconeDe(u),
        title: `${u.academia_nome} · ${u.filial_nome}`,
      })
      // o grupo lê daqui a logo que vai representá-lo
      marcador.unidade = u
      marcador.on('click', () => aoEscolher(u))
      grupo.addLayer(marcador)
    }

    map.addLayer(grupo)
    return () => { map.removeLayer(grupo) }
  }, [unidades, aoEscolher, map])

  return null
}

/**
 * Ajusta o enquadramento. A prioridade é: unidade em foco › o raio em volta
 * de mim › a minha localização com as unidades próximas › todas as unidades.
 */
function Enquadrar({ pontos, foco, minhaPos, raioKm }) {
  const map = useMap()

  useEffect(() => {
    if (foco) {
      map.flyTo([foco.latitude, foco.longitude], 16, { duration: 0.8 })
      return
    }

    if (minhaPos) {
      const eu = L.latLng(minhaPos.latitude, minhaPos.longitude)

      // o raio É o alcance do mapa: a tela abre enquadrando exatamente a área
      // escolhida em volta de você — sem desenhar nada por cima.
      if (raioKm) {
        map.fitBounds(eu.toBounds(raioKm * 2000), { padding: [16, 16] })
        return
      }

      // sem raio, enquadra você com as três unidades mais próximas
      const perto = pontos.slice(0, 3).map((p) => [p.latitude, p.longitude])
      if (perto.length) map.fitBounds([eu, ...perto], { padding: [60, 60], maxZoom: 14 })
      else map.setView(eu, 12)
      return
    }

    if (!pontos.length) return
    if (pontos.length === 1) {
      map.setView([pontos[0].latitude, pontos[0].longitude], 15)
      return
    }
    map.fitBounds(pontos.map((p) => [p.latitude, p.longitude]), { padding: [50, 50] })
  }, [pontos, foco, minhaPos, raioKm, map])

  return null
}

export default function Mapa() {
  const { autenticado } = useAuth()
  const [unidades, setUnidades] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(null)
  const [busca, setBusca] = useState('')
  const [foco, setFoco] = useState(null)
  const [detalhe, setDetalhe] = useState(null)
  const [minhaPos, setMinhaPos] = useState(null)
  const [statusGeo, setStatusGeo] = useState('pedindo')
  const [raio, setRaio] = useState('25')
  const [listaAberta, setListaAberta] = useState(false)

  useEffect(() => {
    supabase.rpc('mapa_filiais').then(({ data, error }) => {
      if (error) setErro(traduzErro(error))
      setUnidades(data ?? [])
      setCarregando(false)
    })
  }, [])

  // chegou pela vitrine (/mapa?filial=...): o mapa abre já na unidade, com o
  // cartão dela aberto. O foco tem prioridade sobre a localização no
  // enquadramento, então o GPS não arrasta o mapa para longe dela.
  const [params] = useSearchParams()
  const filialPedida = params.get('filial')

  useEffect(() => {
    if (!filialPedida || !unidades.length) return
    const u = unidades.find((x) => x.filial_id === filialPedida)
    if (u) {
      setFoco(u)
      setDetalhe(u)
    }
  }, [filialPedida, unidades])

  /** Pede a localização do navegador para abrir o mapa já perto do usuário. */
  const localizarUsuario = useCallback(() => {
    if (!navigator.geolocation) {
      setStatusGeo('indisponivel')
      return
    }
    setStatusGeo('pedindo')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setMinhaPos({ latitude: pos.coords.latitude, longitude: pos.coords.longitude })
        setStatusGeo('ok')
      },
      () => setStatusGeo('negado'),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 5 * 60 * 1000 },
    )
  }, [])

  useEffect(() => { localizarUsuario() }, [localizarUsuario])

  // o raio só faz sentido quando sabemos de onde medir
  const raioKm = minhaPos ? Number(raio) || 0 : 0

  /** Filtra pela busca e, quando sabemos onde o usuário está, ordena por distância. */
  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    const base = termo
      ? unidades.filter((u) =>
          [u.academia_nome, u.filial_nome, u.cidade, u.uf, u.bairro, u.modalidade]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(termo),
        )
      : unidades

    if (!minhaPos) return base

    return base
      .map((u) => ({ ...u, distancia_km: distanciaKm(minhaPos, u) }))
      .sort((a, b) => a.distancia_km - b.distancia_km)
  }, [unidades, busca, minhaPos])

  /** O que aparece na lista e nos pinos: a busca já aplicada, dentro do raio. */
  const visiveis = useMemo(
    () => (raioKm ? filtradas.filter((u) => u.distancia_km <= raioKm) : filtradas),
    [filtradas, raioKm],
  )

  // quantas ficaram de fora só por causa do raio
  const forasDoRaio = filtradas.length - visiveis.length

  const irPara = useCallback((u) => {
    setFoco(u)
    setListaAberta(false)
  }, [])

  const abrirDetalhe = useCallback((u) => {
    setFoco(u)
    setListaAberta(false)
    setDetalhe(u)
  }, [])

  return (
    <div className="mapa-pagina">
      <header className="mapa-topo">
        <Link to="/" className="row-tight" style={{ gap: 10 }}>
          <LogoMark size={34} />
          <div>
            <div className="brand-name">GJITSU</div>
            <div className="brand-sub">Encontre uma unidade</div>
          </div>
        </Link>

        <div className="input-icon mapa-busca">
          <Search size={16} />
          <input
            className="input"
            placeholder="Buscar por academia, cidade ou bairro…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
          {busca && (
            <button className="mapa-limpar" onClick={() => setBusca('')} aria-label="Limpar busca">
              <X size={14} />
            </button>
          )}
        </div>

        <Link to="/vitrine" className="btn btn-ghost mapa-vitrine" aria-label="Vitrine de academias" title="Vitrine de academias">
          <Store size={16} /> <span className="mapa-rotulo">Vitrine</span>
        </Link>
        <Link to={autenticado ? '/' : '/login'} className="btn btn-primary">
          <LogIn size={16} /> {autenticado ? 'Ir para o painel' : 'Entrar'}
        </Link>
      </header>

      {carregando ? (
        <Loading texto="Carregando as unidades…" altura={400} />
      ) : (
        <div className="mapa-tela">
          <MapContainer center={CENTRO_BR} zoom={4} scrollWheelZoom style={{ height: '100%', width: '100%' }}>
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {/* a localização do usuário orienta o enquadramento, a ordem da
                lista e o raio de busca, mas não vira um pino no mapa */}
            <Enquadrar pontos={visiveis} foco={foco} minhaPos={minhaPos} raioKm={raioKm} />

            <CamadaUnidades unidades={visiveis} aoEscolher={abrirDetalhe} />
          </MapContainer>

          <div className="mapa-acoes">
            {foco && (
              <Button size="sm" onClick={() => setFoco(null)}>
                Ver todas
              </Button>
            )}
            <Button
              size="sm"
              icon={Crosshair}
              loading={statusGeo === 'pedindo'}
              onClick={() => {
                setFoco(null)
                localizarUsuario()
              }}
            >
              Minha localização
            </Button>
            <Button
              size="sm"
              variant="primary"
              icon={List}
              onClick={() => setListaAberta((v) => !v)}
              aria-expanded={listaAberta}
            >
              {listaAberta ? 'Ocultar unidades' : 'Unidades próximas'}
              {!listaAberta && <span className="mapa-conta">{numero(visiveis.length)}</span>}
            </Button>
          </div>
        </div>
      )}

      {/* ------------------------- Lista de unidades ------------------------ */}
      <Modal
        open={listaAberta}
        onClose={() => setListaAberta(false)}
        title="Unidades próximas"
        subtitle={
          minhaPos
            ? `${numero(visiveis.length)} unidade(s)${raioKm ? ` em até ${raioKm} km de você` : ''} · mais próximas primeiro`
            : `${numero(visiveis.length)} unidade(s) no mapa`
        }
        largura={560}
        footer={<Button onClick={() => setListaAberta(false)}>Ocultar lista</Button>}
      >
        <div className="modal-body">
          <div className="mapa-filtros">
            <Field
              label="Área do mapa"
              hint={minhaPos ? 'Quanto o mapa abrange em volta de você' : 'Precisa da sua localização'}
            >
              <SelectMenu
                value={raio}
                onChange={(e) => setRaio(e.target.value)}
                options={RAIOS}
                disabled={!minhaPos}
                aria-label="Área abrangida pelo mapa"
              />
            </Field>

            <Field label="Buscar">
              <div className="input-icon">
                <Search size={16} />
                <input
                  className="input"
                  placeholder="Academia, cidade ou bairro…"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                />
              </div>
            </Field>
          </div>

          {statusGeo === 'pedindo' && (
            <div className="mapa-geo">
              <span className="spinner spinner-sm" /> Procurando você no mapa…
            </div>
          )}
          {(statusGeo === 'negado' || statusGeo === 'indisponivel') && (
            <button className="mapa-geo mapa-geo-acao" onClick={localizarUsuario}>
              <Crosshair size={14} />
              {statusGeo === 'negado'
                ? 'Permitir localização para filtrar por distância'
                : 'Seu navegador não informa a localização'}
            </button>
          )}

          {erro ? (
            <Card className="card-pad">
              <Empty icon={MapPin} title="Não foi possível carregar o mapa">{erro}</Empty>
            </Card>
          ) : visiveis.length === 0 ? (
            <Card className="card-pad">
              <Empty
                icon={MapPin}
                title={
                  forasDoRaio > 0
                    ? `Nenhuma unidade em até ${raioKm} km`
                    : unidades.length
                      ? 'Nada encontrado'
                      : 'Nenhuma unidade no mapa ainda'
                }
                action={
                  forasDoRaio > 0 && (
                    <Button size="sm" variant="primary" onClick={() => setRaio('')}>
                      Ver todas as distâncias ({numero(forasDoRaio)})
                    </Button>
                  )
                }
              >
                {forasDoRaio > 0
                  ? 'Aumente o raio para alcançar mais academias.'
                  : unidades.length
                    ? 'Tente outra cidade ou o nome da academia.'
                    : 'As academias precisam cadastrar o endereço da unidade e marcá-la para aparecer no mapa.'}
              </Empty>
            </Card>
          ) : (
            <div className="mapa-lista">
              {visiveis.map((u) => (
                <button
                  key={u.filial_id}
                  className={`mapa-item${foco?.filial_id === u.filial_id ? ' on' : ''}`}
                  onClick={() => abrirDetalhe(u)}
                >
                  <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                    <LogoFilial url={u.logo_url} size={38} alt={u.academia_nome} />

                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div className="row-tight" style={{ justifyContent: 'space-between' }}>
                        <b className="truncate">{u.academia_nome}</b>
                        {u.distancia_km != null ? (
                          <Badge tom="brand">{distancia(u.distancia_km)}</Badge>
                        ) : (
                          u.modalidade && <Badge tom="accent">{u.modalidade}</Badge>
                        )}
                      </div>
                      <div className="small" style={{ fontWeight: 560 }}>{u.filial_nome}</div>
                      <div className="small dim">
                        {[u.logradouro, u.numero].filter(Boolean).join(', ')}
                        {u.bairro ? ` — ${u.bairro}` : ''}
                      </div>
                      <div className="small dim">
                        {[u.cidade, u.uf].filter(Boolean).join('/')}
                      </div>
                      <div className="row-tight small dim" style={{ gap: 10, marginTop: 2 }}>
                        {u.telefone && (
                          <span className="row-tight" style={{ gap: 4 }}>
                            <Phone size={11} /> {fmtTel(u.telefone)}
                          </span>
                        )}
                        {(u.abre_as || u.fecha_as) && (
                          <span className="row-tight" style={{ gap: 4 }}>
                            <Clock size={11} /> {hora(u.abre_as)}–{hora(u.fecha_as)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </button>
              ))}

              {forasDoRaio > 0 && (
                <button className="mapa-geo mapa-geo-acao" onClick={() => setRaio('')}>
                  <MapPin size={14} />
                  Mais {numero(forasDoRaio)} unidade(s) fora do raio de {raioKm} km — ver todas
                </button>
              )}
            </div>
          )}
        </div>
      </Modal>

      {/* --------------------- Detalhe de uma unidade ----------------------- */}
      <DetalheUnidade unidade={detalhe} onClose={() => setDetalhe(null)} onVerNoMapa={irPara} />
    </div>
  )
}

/** Cartão da unidade: contato direto e aula experimental, sem sair do mapa. */
function DetalheUnidade({ unidade: u, onClose, onVerNoMapa }) {
  // os hooks vêm antes do `return null`: a regra dos hooks exige a mesma
  // ordem em todo render, com ou sem unidade aberta
  const [agendando, setAgendando] = useState(false)

  // trocou de unidade: o agendamento da anterior não pode abrir sozinho
  useEffect(() => { setAgendando(false) }, [u])

  if (!u) return null

  const rota = `https://www.google.com/maps/dir/?api=1&destination=${u.latitude},${u.longitude}`
  const whats = linkWhatsapp(u.telefone)

  return (
    <>
    <Modal open onClose={onClose} title={u.academia_nome} subtitle={u.filial_nome} largura={420}>
      <div className="modal-body">
        <div className="row" style={{ gap: 12, alignItems: 'center' }}>
          <LogoFilial url={u.logo_url} size={56} alt={u.academia_nome} />
          <div className="col" style={{ gap: 4, flex: 1, minWidth: 0 }}>
            <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap' }}>
              {u.modalidade && <Badge tom="accent">{u.modalidade}</Badge>}
              {u.distancia_km != null && <Badge tom="brand">{distancia(u.distancia_km)}</Badge>}
            </div>
            <div className="small dim">
              {[u.logradouro, u.numero].filter(Boolean).join(', ')}
              {u.bairro ? ` — ${u.bairro}` : ''}
              <br />
              {[u.cidade, u.uf].filter(Boolean).join('/')}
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
          {/* só com horário aberto para experimental — decisão da academia */}
          {u.aceita_experimental ? (
            <Button variant="primary" block icon={CalendarPlus} onClick={() => setAgendando(true)}>
              Agendar aula experimental
            </Button>
          ) : (
            <span className="small dim">
              Esta unidade ainda não abriu horários para aula experimental pelo aplicativo.
            </span>
          )}

          <div className="row-tight" style={{ gap: 8 }}>
            <a className="btn" href={rota} target="_blank" rel="noreferrer" style={{ flex: 1 }}>
              <Navigation size={16} /> Como chegar
            </a>
            {whats ? (
              <a className="btn" href={whats} target="_blank" rel="noreferrer" style={{ flex: 1 }}>
                <MessageCircle size={16} /> WhatsApp
              </a>
            ) : (
              <Button icon={MessageCircle} disabled style={{ flex: 1 }}>
                WhatsApp
              </Button>
            )}
          </div>

          {!whats && (
            <span className="small dim">
              Esta unidade ainda não informou um telefone para contato.
            </span>
          )}

          <Button
            variant="ghost"
            block
            icon={MapPin}
            onClick={() => {
              onVerNoMapa(u)
              onClose()
            }}
          >
            Ver no mapa
          </Button>
        </div>
      </div>
    </Modal>

    {agendando && <AgendarExperimental unidade={u} onClose={() => setAgendando(false)} />}
    </>
  )
}
