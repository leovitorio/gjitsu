import { useCallback, useMemo, useRef, useState } from 'react'
import {
  CalendarClock,
  Clock,
  CreditCard,
  Loader2,
  MapPin,
  MapPinned,
  Pencil,
  Phone,
  Plus,
  Search,
  Star,
  Trash2,
  Users,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { STATUS_GERAL, UFS } from '../lib/constants'
import {
  buscarEnderecoPorCep,
  endereco,
  geocodificar,
  hora,
  limpar,
  mascaraCep,
  numero,
  PRECISAO_GEO,
  somenteDigitos,
  telefone as fmtTel,
} from '../lib/format'
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  SelectMenu,
  StatusBadge,
  Switch,
} from '../components/ui'
import LogoFilial from '../components/LogoFilial'
import CampoLogo from '../components/CampoLogo'

/** Endereço mínimo para tentar localizar no mapa. */
const temEndereco = (f) => Boolean(f?.cidade && (f?.logradouro || f?.cep))

/** Assinatura do endereço, para saber se ele mudou desde a última localização. */
const chaveEndereco = (f) =>
  [f.logradouro, f.numero, f.bairro, f.cidade, f.uf, f.cep]
    .map((p) => String(p ?? '').trim().toLowerCase())
    .join('|')

const VAZIO = {
  academia_id: '',
  nome: '',
  is_matriz: false,
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  uf: '',
  telefone: '',
  email: '',
  responsavel_id: '',
  capacidade: '',
  abre_as: '',
  fecha_as: '',
  status: 'ATIVO',
  no_mapa: true,
  latitude: '',
  longitude: '',
  logo_url: null,
}

export default function Filiais() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  // `pode` do contexto: o papel que vale é o desta academia
  const { academiaId, academia, pode } = useAcademia()

  const [lista, setLista] = useState([])
  const [responsaveis, setResponsaveis] = useState([])
  const [carregando, setCarregando] = useState(true)
  // dá para abrir mais uma unidade? Só quem tem assinatura em vigor, e dentro
  // do limite do plano do dono da academia (public.cota_filiais)
  const [cota, setCota] = useState(null)
  const travadoPlano = Boolean(pode('gerenciarFiliais') && cota && !cota.pode)
  const [busca, setBusca] = useState('')
  const [modal, setModal] = useState(null)
  const [form, setForm] = useState(VAZIO)
  const [salvando, setSalvando] = useState(false)
  const [buscandoCep, setBuscandoCep] = useState(false)
  const [localizando, setLocalizando] = useState(false)
  const [precisaoGeo, setPrecisaoGeo] = useState(null)
  const [gerandoLote, setGerandoLote] = useState(false)
  const numeroRef = useRef(null)
  const ultimoCep = useRef('')
  const enderecoGeo = useRef('')

  /** Preenche o endereço pelo CEP (ViaCEP), sem sobrescrever o que já foi digitado. */
  const buscarCep = useCallback(
    async (valor) => {
      const digitos = somenteDigitos(valor)
      if (digitos.length !== 8 || digitos === ultimoCep.current) return
      ultimoCep.current = digitos

      setBuscandoCep(true)
      try {
        const endereco = await buscarEnderecoPorCep(digitos)
        if (!endereco) {
          ultimoCep.current = ''
          return toastErro('CEP não encontrado. Confira o número ou preencha à mão.')
        }

        setForm((f) => ({
          ...f,
          cep: endereco.cep,
          logradouro: endereco.logradouro || f.logradouro,
          bairro: endereco.bairro || f.bairro,
          cidade: endereco.cidade || f.cidade,
          uf: endereco.uf || f.uf,
          complemento: f.complemento || endereco.complemento,
        }))
        sucesso('Endereço preenchido pelo CEP.')
        numeroRef.current?.focus()
      } catch {
        ultimoCep.current = ''
        toastErro('Não foi possível consultar o CEP agora. Preencha o endereço à mão.')
      } finally {
        setBuscandoCep(false)
      }
    },
    [sucesso, toastErro],
  )

  /**
   * Gera latitude e longitude a partir do endereço preenchido.
   * O ponto fica no formulário — salvar é depois, no "Salvar alterações".
   */
  async function localizarNoMapa() {
    setLocalizando(true)
    try {
      const ponto = await geocodificar(form)
      if (!ponto) {
        setPrecisaoGeo(null)
        return toastErro('Endereço não localizado. Confira o logradouro, o número e a cidade.')
      }

      // só as coordenadas vão para o formulário; precisão e rótulo são de tela
      setForm((f) => ({ ...f, latitude: ponto.latitude, longitude: ponto.longitude }))
      setPrecisaoGeo(ponto)
      enderecoGeo.current = chaveEndereco(form)

      if (ponto.precisao === 'aproximada') {
        toastErro('Chegamos só até o bairro/cidade. Confira o logradouro e o número: o ponto ficou aproximado.')
      } else {
        sucesso(`Ponto gerado ${PRECISAO_GEO[ponto.precisao]}. Clique em salvar para gravar.`)
      }
    } catch {
      toastErro('Não foi possível consultar o mapa agora. Tente de novo em instantes.')
    } finally {
      setLocalizando(false)
    }
  }

  /** Geocodifica de uma vez as unidades que ainda não têm ponto no mapa. */
  async function gerarPontosPendentes() {
    const pendentes = lista.filter((f) => !f.latitude && temEndereco(f))
    if (!pendentes.length) return

    setGerandoLote(true)
    let ok = 0
    let falhas = 0

    for (const [i, f] of pendentes.entries()) {
      try {
        // o Nominatim pede no máximo ~1 consulta por segundo
        if (i > 0) await new Promise((r) => setTimeout(r, 1100))
        const ponto = await geocodificar(f)
        if (!ponto) {
          falhas += 1
          continue
        }
        const { error } = await supabase
          .from('filiais')
          .update({ latitude: ponto.latitude, longitude: ponto.longitude })
          .eq('id', f.id)
        if (error) falhas += 1
        else ok += 1
      } catch {
        falhas += 1
      }
    }

    setGerandoLote(false)
    if (ok) sucesso(`${numero(ok)} unidade(s) posicionada(s) no mapa.`)
    if (falhas) toastErro(`${numero(falhas)} endereço(s) não foram localizados. Ajuste e tente de novo.`)
    carregar()
  }

  function onCepChange(e) {
    const mascarado = mascaraCep(e.target.value)
    setForm((f) => ({ ...f, cep: mascarado }))
    if (somenteDigitos(mascarado).length === 8) buscarCep(mascarado)
  }

  const buscar = useCallback(async (vale) => {
    if (!academiaId) {
      setLista([]); setResponsaveis([]); setCota(null)
      setCarregando(false)
      return
    }

    // as unidades e a equipe são da academia selecionada — filtro no servidor
    const [filiais, equipe, c] = await Promise.all([
      supabase.from('vw_filiais').select('*')
        .eq('academia_id', academiaId)
        .order('is_matriz', { ascending: false }).order('nome'),
      supabase.from('profiles').select('id, nome, role')
        .eq('academia_id', academiaId)
        .in('role', ['MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'])
        .order('nome'),
      supabase.rpc('cota_filiais', { p_academia: academiaId }),
    ])
    if (!vale(filiais, equipe)) return
    // banco sem a função (schema antigo): sem cota, o botão segue a regra de antes
    setCota(c.error ? null : c.data)

    if (filiais.error) toastErro(traduzErro(filiais.error))
    setLista(filiais.data ?? [])
    setResponsaveis(equipe.data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  const carregar = useCarga(buscar, ['filiais', 'academia_membros', 'membros', 'horarios', 'profiles', 'assinaturas'], setCarregando)

  function abrirNova() {
    ultimoCep.current = ''
    enderecoGeo.current = ''
    setPrecisaoGeo(null)
    setForm({
      ...VAZIO,
      academia_id: academiaId,
    })
    setModal('nova')
  }

  function abrirEdicao(f) {
    // guarda o CEP atual para não refazer a busca só por abrir o modal
    ultimoCep.current = somenteDigitos(f.cep ?? '')
    // e o endereço já localizado, para só regeocodificar se ele mudar
    enderecoGeo.current = f.latitude ? chaveEndereco(f) : ''
    setPrecisaoGeo(null)
    setForm({
      academia_id: f.academia_id ?? '',
      nome: f.nome ?? '',
      is_matriz: Boolean(f.is_matriz),
      cep: mascaraCep(f.cep ?? ''),
      logradouro: f.logradouro ?? '',
      numero: f.numero ?? '',
      complemento: f.complemento ?? '',
      bairro: f.bairro ?? '',
      cidade: f.cidade ?? '',
      uf: f.uf ?? '',
      telefone: f.telefone ?? '',
      email: f.email ?? '',
      responsavel_id: f.responsavel_id ?? '',
      capacidade: f.capacidade ?? '',
      abre_as: f.abre_as ? String(f.abre_as).slice(0, 5) : '',
      fecha_as: f.fecha_as ? String(f.fecha_as).slice(0, 5) : '',
      status: f.status ?? 'ATIVO',
      no_mapa: f.no_mapa ?? true,
      latitude: f.latitude ?? '',
      longitude: f.longitude ?? '',
      logo_url: f.logo_url ?? null,
    })
    setModal(f)
  }

  async function salvar(e) {
    e.preventDefault()
    if (!form.academia_id) return toastErro('Selecione a academia.')

    setSalvando(true)

    // O ponto no mapa vem do endereço: geocodifica quando ainda não há
    // coordenadas ou quando o endereço mudou desde a última localização.
    let ponto = {
      latitude: form.latitude === '' ? null : Number(form.latitude),
      longitude: form.longitude === '' ? null : Number(form.longitude),
    }
    let avisoMapa = null

    if (temEndereco(form) && (!ponto.latitude || chaveEndereco(form) !== enderecoGeo.current)) {
      try {
        const achado = await geocodificar(form)
        if (achado) {
          ponto = { latitude: achado.latitude, longitude: achado.longitude }
          if (achado.precisao === 'aproximada') {
            avisoMapa = 'Salvo, mas o ponto ficou aproximado (bairro ou cidade). Revise o endereço e use "Atualizar localização".'
          }
        } else if (!ponto.latitude) {
          avisoMapa = 'Endereço salvo, mas não foi possível posicioná-lo no mapa. Ajuste o logradouro e use "Atualizar localização".'
        }
      } catch {
        if (!ponto.latitude) {
          avisoMapa = 'Endereço salvo, mas o serviço de mapa não respondeu. Você pode gerar o ponto depois.'
        }
      }
    }

    const payload = limpar({
      ...form,
      capacidade: form.capacidade === '' ? null : Number(form.capacidade),
      uf: form.uf || null,
      latitude: ponto.latitude,
      longitude: ponto.longitude,
    })

    const { error } =
      modal === 'nova'
        ? await supabase.from('filiais').insert(payload)
        : await supabase.from('filiais').update(payload).eq('id', modal.id)

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(modal === 'nova' ? 'Filial criada.' : 'Filial atualizada.')
    if (avisoMapa) toastErro(avisoMapa)
    setModal(null)
    carregar()
  }

  async function excluir(f) {
    const ok = await confirmar({
      titulo: 'Excluir esta filial?',
      item: f.nome,
      mensagem: `Unidade de ${f.academia_nome}. A exclusão é definitiva.`,
      consequencias: [
        `${numero(f.total_horarios)} horário(s) da grade semanal`,
        'Aulas e presenças registradas nessa unidade',
        'Mensalidades vinculadas à filial',
        `${numero(f.total_membros)} vínculo(s) de equipe e alunos`,
      ],
      confirmar: 'Excluir filial',
      // leva a grade, as presenças e as mensalidades da unidade: o nome é a trava
      digitar: f.nome,
    })
    if (!ok) return

    const { error } = await supabase.from('filiais').delete().eq('id', f.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Filial excluída.')
    carregar()
  }

  /** Unidades com endereço mas ainda sem ponto no mapa. */
  const semPonto = useMemo(
    () => lista.filter((f) => !f.latitude && temEndereco(f)),
    [lista],
  )

  const filtrada = useMemo(() => {
    const termo = busca.toLowerCase()
    return lista.filter((f) => {
      return [f.nome, f.cidade, f.bairro, f.academia_nome, f.responsavel_nome]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(termo)
    })
  }, [lista, busca])

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-actions">
          {pode('gerenciarFiliais') && semPonto.length > 0 && (
            <Button icon={MapPinned} loading={gerandoLote} onClick={gerarPontosPendentes}>
              Gerar pontos do mapa ({numero(semPonto.length)})
            </Button>
          )}
          {pode('gerenciarFiliais') && academiaId && cota?.max != null && (
            // o crédito é total: soma as unidades de todas as academias do dono
            <Badge
              tom={cota.usadas >= cota.max ? 'warn' : undefined}
              title="Crédito do plano, somando as unidades de todas as academias do dono"
            >
              {numero(cota.usadas)} de {numero(cota.max)} unidade(s) do plano
            </Badge>
          )}
          {pode('gerenciarFiliais') && (
            <Button
              variant="primary"
              icon={Plus}
              onClick={abrirNova}
              disabled={!academiaId || travadoPlano}
              title={travadoPlano ? cota.motivo : undefined}
            >
              Nova filial
            </Button>
          )}
        </div>
      </div>

      {!academiaId && <EscolhaAcademia acao="ver e configurar as unidades" />}

      {/* quem gerencia vê por que não dá para abrir mais uma — o banco
          recusaria do mesmo jeito (tg_filial_limite) */}
      {academiaId && travadoPlano && <Alert tom="warn" icon={CreditCard}>{cota.motivo}</Alert>}

      {academiaId && (
      <>
      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 220, maxWidth: 360 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar por nome, cidade ou responsável…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Badge>{numero(filtrada.length)} filial(is)</Badge>
      </div>

      {carregando ? (
        <Loading texto="Carregando filiais…" />
      ) : filtrada.length === 0 ? (
        <Card>
          <Empty
            icon={MapPin}
            title={lista.length ? 'Nenhuma filial neste filtro' : 'Nenhuma filial cadastrada'}
            action={
              pode('gerenciarFiliais') && academiaId ? (
                <Button variant="primary" icon={Plus} onClick={abrirNova} disabled={travadoPlano}>Criar filial</Button>
              ) : null
            }
          >
            {academiaId
              ? 'Cadastre uma unidade para montar a grade de horários e receber alunos.'
              : 'Selecione uma academia no topo da tela — ou crie uma antes de cadastrar filiais.'}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cards">
          {filtrada.map((f) => (
            <Card key={f.id} className="card-pad col" hover>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <LogoFilial url={f.logo_url} academiaUrl={f.academia_logo_url} size={42} alt={f.nome} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="row-tight">
                    <span className="truncate" style={{ fontWeight: 650 }}>{f.nome}</span>
                    {f.is_matriz && <Badge tom="warn"><Star size={11} /> Matriz</Badge>}
                  </div>
                  <div className="small dim truncate">{f.academia_nome}</div>
                </div>
                <StatusBadge status={f.status} />
              </div>

              <div className="small muted">{endereco(f)}</div>

              <div className="row" style={{ gap: 8 }}>
                <Badge tom="accent"><CalendarClock size={12} /> {numero(f.total_horarios)} horários</Badge>
                <Badge tom="ok"><Users size={12} /> {numero(f.total_alunos)} alunos</Badge>
                {(f.abre_as || f.fecha_as) && (
                  <Badge tom="info"><Clock size={12} /> {hora(f.abre_as)}–{hora(f.fecha_as)}</Badge>
                )}
              </div>

              <div className="small dim">
                {f.responsavel_nome ? `Responsável: ${f.responsavel_nome}` : 'Sem responsável definido'}
                {f.telefone ? ` · ${fmtTel(f.telefone)}` : ''}
              </div>

              {pode('gerenciarFiliais') && (
                <div className="row" style={{ gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                  <Button size="sm" icon={Pencil} onClick={() => abrirEdicao(f)}>Editar</Button>
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluir(f)} style={{ color: '#fca5a5' }}>
                    Excluir
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
      </>
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal === 'nova' ? 'Nova filial' : 'Editar filial'}
        subtitle={modal !== 'nova' ? modal?.nome : 'Preencha os dados da unidade'}
        largura={720}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando}>
              {modal === 'nova' ? 'Criar filial' : 'Salvar alterações'}
            </Button>
          </>
        }
      >
        <form className="modal-body" onSubmit={salvar}>
          <CampoLogo
            filialId={modal !== 'nova' ? modal?.id : null}
            valor={form.logo_url}
            academiaUrl={modal !== 'nova' ? modal?.academia_logo_url : null}
            onChange={(url) => setForm((f) => ({ ...f, logo_url: url }))}
          />

          <div className="form-grid">

            <Input label="Nome da filial" required placeholder="Ex.: Unidade Vila Mariana" value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} />
            <Select label="Responsável" value={form.responsavel_id} onChange={(e) => setForm({ ...form, responsavel_id: e.target.value })}>
              <option value="">Sem responsável</option>
              {responsaveis.map((r) => <option key={r.id} value={r.id}>{r.nome} · {r.role}</option>)}
            </Select>

            <Input
              label="CEP"
              placeholder="00000-000"
              inputMode="numeric"
              maxLength={9}
              icon={buscandoCep ? Loader2 : Search}
              hint={buscandoCep ? 'Buscando endereço…' : 'Digite o CEP para preencher o endereço'}
              value={form.cep}
              onChange={onCepChange}
              onBlur={(e) => buscarCep(e.target.value)}
            />
            <Input label="Logradouro" placeholder="Rua / Avenida" value={form.logradouro} onChange={(e) => setForm({ ...form, logradouro: e.target.value })} />
            <Input ref={numeroRef} label="Número" value={form.numero} onChange={(e) => setForm({ ...form, numero: e.target.value })} />
            <Input label="Complemento" value={form.complemento} onChange={(e) => setForm({ ...form, complemento: e.target.value })} />
            <Input label="Bairro" value={form.bairro} onChange={(e) => setForm({ ...form, bairro: e.target.value })} />
            <Input label="Cidade" value={form.cidade} onChange={(e) => setForm({ ...form, cidade: e.target.value })} />
            <Select label="UF" value={form.uf} onChange={(e) => setForm({ ...form, uf: e.target.value })}>
              <option value="">—</option>
              {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
            </Select>

            <Input label="Telefone" icon={Phone} value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} />
            <Input label="E-mail" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input label="Capacidade (alunos)" type="number" min={1} value={form.capacidade} onChange={(e) => setForm({ ...form, capacidade: e.target.value })} />
            <Input label="Abre às" type="time" value={form.abre_as} onChange={(e) => setForm({ ...form, abre_as: e.target.value })} />
            <Input label="Fecha às" type="time" value={form.fecha_as} onChange={(e) => setForm({ ...form, fecha_as: e.target.value })} />
            <Select label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUS_GERAL.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>

            <div className="span-2 col" style={{ gap: 12 }}>
              <Switch
                label="Esta é a filial matriz da academia"
                checked={form.is_matriz}
                onChange={(e) => setForm({ ...form, is_matriz: e.target.checked })}
              />
              <Switch
                label="Mostrar esta unidade na vitrine e no mapa públicos"
                checked={form.no_mapa}
                onChange={(e) => setForm({ ...form, no_mapa: e.target.checked })}
              />

              <div className="col" style={{ gap: 6 }}>
                <div className="row" style={{ gap: 10 }}>
                  {form.latitude && form.longitude ? (
                    <Badge tom={precisaoGeo?.precisao === 'aproximada' ? 'warn' : 'ok'}>
                      <MapPin size={11} /> {Number(form.latitude).toFixed(5)}, {Number(form.longitude).toFixed(5)}
                    </Badge>
                  ) : (
                    <span className="small dim">
                      O ponto no mapa é gerado do endereço ao salvar.
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={MapPinned}
                    loading={localizando}
                    onClick={localizarNoMapa}
                    disabled={!temEndereco(form)}
                  >
                    Atualizar localização
                  </Button>
                </div>

                {precisaoGeo && (
                  <span className="small dim">
                    Localização {PRECISAO_GEO[precisaoGeo.precisao]}
                    {precisaoGeo.rotulo ? ` · ${precisaoGeo.rotulo}` : ''}
                  </span>
                )}
              </div>
            </div>
          </div>
        </form>
      </Modal>
    </div>
  )
}
