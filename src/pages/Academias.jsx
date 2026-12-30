import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, Check, CreditCard, MapPin, Pencil, Plus, Search, Trash2, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { MODALIDADES, STATUS_GERAL } from '../lib/constants'
import { cnpj as fmtCnpj, data, numero, limpar } from '../lib/format'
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
  StatusBadge,
  Switch,
  Textarea,
} from '../components/ui'

const VAZIO = {
  nome: '',
  cnpj: '',
  // é aqui que as modalidades da academia são definidas: Horário, Planejamento
  // e Técnicas só oferecem o que foi marcado neste modal
  modalidades: ['JIU_JITSU'],
  descricao: '',
  telefone: '',
  email: '',
  site: '',
  fundada_em: '',
  status: 'ATIVO',
  // trava do check-in por inadimplência: nasce desligada, como no banco
  bloquear_checkin_inadimplente: false,
}

export default function Academias() {
  const { profile, recarregarPerfil } = useAuth()
  const {
    academiaId,
    academias,
    definir,
    podeCriarAcademia,
    cotaAcademias: cota,
    recarregar: recarregarAcademias,
  } = useAcademia()
  // assinante no limite ou com a assinatura fora do ar: o botão fica, travado,
  // e o motivo aparece — o banco recusaria do mesmo jeito (tg_academia_limite)
  const travadoPlano = Boolean(cota && !cota.adm && !cota.pode)
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [lista, setLista] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [modal, setModal] = useState(null) // null | 'nova' | objeto
  const [form, setForm] = useState(VAZIO)
  const [salvando, setSalvando] = useState(false)

  const buscar = useCallback(async (vale) => {
    const { data: rows, error } = await supabase
      .from('vw_academias')
      .select('*')
      .order('created_at', { ascending: false })
    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    setLista(rows ?? [])
    setCarregando(false)
  }, [toastErro])

  const carregar = useCarga(buscar, ['academias', 'filiais', 'academia_membros', 'assinaturas'], setCarregando)

  function abrirNova() {
    setForm(VAZIO)
    setModal('nova')
  }

  function abrirEdicao(a) {
    setForm({
      nome: a.nome ?? '',
      cnpj: a.cnpj ?? '',
      modalidades: a.modalidades?.length ? a.modalidades : ['JIU_JITSU'],
      descricao: a.descricao ?? '',
      telefone: a.telefone ?? '',
      email: a.email ?? '',
      site: a.site ?? '',
      fundada_em: a.fundada_em ?? '',
      status: a.status ?? 'ATIVO',
      bloquear_checkin_inadimplente: Boolean(a.bloquear_checkin_inadimplente),
    })
    setModal(a)
  }

  async function salvar(e) {
    e.preventDefault()
    setSalvando(true)

    const payload = limpar({ ...form })
    let error
    let criada = null
    let salvou = true

    if (modal === 'nova') {
      const r = await supabase
        .from('academias')
        .insert({ ...payload, dono_id: profile.id })
        .select('id')
        .maybeSingle()
      error = r.error
      criada = r.data
    } else {
      // `.select()` no fim, como já se faz em TreinoLivre: um UPDATE barrado
      // pela RLS volta SEM erro e SEM linha. Sem isto a tela dizia "Academia
      // atualizada." e nada tinha mudado — e era impossível distinguir isso de
      // um campo que não grava. A trava do check-in é o caso que expôs o
      // problema: o interruptor voltava desligado sem nenhuma mensagem.
      const r = await supabase.from('academias').update(payload).eq('id', modal.id).select('id')
      error = r.error
      salvou = (r.data?.length ?? 0) > 0
    }

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    if (!salvou) {
      return toastErro(
        'O banco recusou a alteração desta academia. Editar é permitido à direção — ADM ou mestre da academia.',
      )
    }

    sucesso(modal === 'nova' ? 'Academia criada com a filial Matriz.' : 'Academia atualizada.')
    setModal(null)
    await Promise.all([carregar(), recarregarPerfil(), recarregarAcademias()])

    // acabou de criar: já deixa carregada, que é o que se quer em seguida
    if (criada?.id) definir(criada.id)
  }

  async function excluir(a) {
    const ok = await confirmar({
      titulo: 'Excluir esta academia?',
      item: a.nome,
      mensagem: 'A exclusão é definitiva e não pode ser desfeita.',
      consequencias: [
        `${numero(a.total_filiais)} filial(is) e a grade de horários de cada uma`,
        'Aulas e todo o histórico de presença',
        'Planos e mensalidades da academia',
        `${numero(a.total_alunos)} aluno(s) e ${numero(a.total_equipe)} membro(s) perdem o vínculo`,
      ],
      confirmar: 'Excluir academia',
      // apaga a rede inteira em cascata: o nome digitado é a trava
      digitar: a.nome,
    })
    if (!ok) return

    const { error } = await supabase.from('academias').delete().eq('id', a.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Academia excluída.')
    // o contexto precisa saber: se a excluída era a carregada, ele se resolve
    await Promise.all([carregar(), recarregarAcademias()])
  }

  /*
   * Cada card é uma academia diferente, então a permissão é avaliada com o
   * papel do usuário NAQUELA academia — não no papel global nem no da academia
   * carregada. Um mestre ADM de uma rede pode ser só aluno em outra.
   */
  const papelEm = (id) => academias.find((a) => a.id === id)?.papel ?? null
  const podeEditar = (a) => ['ADM', 'MESTRE_ADM', 'MESTRE'].includes(papelEm(a.id))
  const podeExcluir = (a) => ['ADM', 'MESTRE_ADM'].includes(papelEm(a.id))

  const filtrada = lista.filter((a) =>
    [a.nome, a.cnpj, a.modalidade, a.dono_nome].filter(Boolean).join(' ').toLowerCase().includes(busca.toLowerCase()),
  )

  return (
    <div className="page">
      <div className="page-head">
        <div>
          {cota?.assinante && (
            <p className="small dim">
              Plano {cota.plano ?? 'personalizado'} · {numero(cota.usadas)} de {numero(cota.max)} academia(s) ·{' '}
              {numero(cota.filiais_usadas ?? 0)} de {numero(cota.max_filiais)} unidade(s) para distribuir
              {cota.valida_ate ? ` · em vigor até ${data(cota.valida_ate)}` : ''}
            </p>
          )}
        </div>
        <div className="page-actions">
          {podeCriarAcademia && (
            <Button
              variant="primary"
              icon={Plus}
              onClick={abrirNova}
              disabled={travadoPlano}
              title={travadoPlano ? cota.motivo : undefined}
            >
              Nova academia
            </Button>
          )}
        </div>
      </div>

      {travadoPlano && <Alert tom="warn" icon={CreditCard}>{cota.motivo}</Alert>}

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 240, maxWidth: 380 }}>
          <Search size={16} />
          <input
            className="input"
            placeholder="Buscar por nome, CNPJ ou responsável…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        <Badge>{numero(filtrada.length)} registro(s)</Badge>
      </div>

      {carregando ? (
        <Loading texto="Carregando academias…" />
      ) : filtrada.length === 0 ? (
        <Card>
          <Empty
            icon={Building2}
            title={lista.length ? 'Nada encontrado' : 'Nenhuma academia cadastrada'}
            action={
              podeCriarAcademia && !lista.length ? (
                <Button variant="primary" icon={Plus} onClick={abrirNova} disabled={travadoPlano}>
                  Criar a primeira academia
                </Button>
              ) : null
            }
          >
            {lista.length
              ? 'Tente outro termo de busca.'
              : 'Ao criar uma academia você vira o responsável e a filial "Matriz" é gerada automaticamente.'}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cards">
          {filtrada.map((a) => {
            const ativa = a.id === academiaId
            return (
            <Card key={a.id} className={`card-pad col${ativa ? ' academia-ativa' : ''}`} hover>
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <span
                  className="brand-mark"
                  style={{ background: `linear-gradient(140deg, ${a.cor_tema || '#e5342a'}, #18181b)` }}
                >
                  {a.nome.slice(0, 2).toUpperCase()}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="truncate" style={{ fontWeight: 650, fontSize: '1rem' }}>{a.nome}</div>
                  <div className="small dim truncate">{a.modalidade} · {fmtCnpj(a.cnpj)}</div>
                </div>
                <StatusBadge status={a.status} />
              </div>

              {/* É AQUI que se escolhe a academia em que o app está trabalhando:
                  o toggle troca o contexto de filiais, horários, técnicas e
                  planejamento. Só uma fica ativa por vez. */}
              <div className={`academia-toggle${ativa ? ' on' : ''}`}>
                <Switch
                  checked={ativa}
                  onChange={() => definir(ativa ? '' : a.id)}
                  aria-label={ativa ? `${a.nome} está carregada` : `Carregar ${a.nome}`}
                />
                <div style={{ minWidth: 0 }}>
                  <div className="small" style={{ fontWeight: 570 }}>
                    {ativa ? 'Academia carregada' : 'Carregar esta academia'}
                  </div>
                  <div className="small dim">
                    {ativa
                      ? 'As telas de configuração estão mostrando os dados dela.'
                      : 'Ativar troca o contexto de filiais, horários e treinos.'}
                  </div>
                </div>
                {ativa && <Check size={16} style={{ color: 'var(--brand-2)', flex: 'none' }} />}
              </div>

              {a.descricao && <p className="small muted">{a.descricao}</p>}

              <div className="row" style={{ gap: 8 }}>
                <Badge tom="accent"><MapPin size={12} /> {numero(a.total_filiais)} filiais</Badge>
                <Badge tom="ok"><Users size={12} /> {numero(a.total_alunos)} alunos</Badge>
                <Badge tom="info">{numero(a.total_equipe)} na equipe</Badge>
              </div>

              <div className="small dim">
                Responsável: {a.dono_nome || '—'} · desde {data(a.created_at)}
              </div>

              <div className="row" style={{ gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                {/* as filiais são sempre as da academia carregada, então o
                    atalho ativa esta antes de navegar */}
                <Link to="/filiais" className="btn btn-sm" onClick={() => definir(a.id)}>
                  <MapPin size={14} /> Filiais
                </Link>
                {podeEditar(a) && (
                  <Button size="sm" variant="ghost" icon={Pencil} onClick={() => abrirEdicao(a)}>
                    Editar
                  </Button>
                )}
                {podeExcluir(a) && (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluir(a)} style={{ color: '#fca5a5' }}>
                    Excluir
                  </Button>
                )}
              </div>
            </Card>
            )
          })}
        </div>
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal === 'nova' ? 'Nova academia' : 'Editar academia'}
        subtitle={modal === 'nova' ? 'A filial "Matriz" é criada junto automaticamente.' : modal?.nome}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando}>
              {modal === 'nova' ? 'Criar academia' : 'Salvar alterações'}
            </Button>
          </>
        }
      >
        <form className="modal-body" onSubmit={salvar}>
          <div className="form-grid">
            <Input
              label="Nome da academia"
              span2
              required
              placeholder="Ex.: Gracie Jiu-Jitsu Centro"
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
            />
            <Input label="CNPJ" placeholder="00.000.000/0001-00" value={form.cnpj} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} />
            <div className="field span-2">
              <label className="field-label">Modalidades</label>
              <div className="chips">
                {MODALIDADES.map((m) => {
                  const on = form.modalidades.includes(m.valor)
                  return (
                    <button
                      key={m.valor}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      onClick={() => setForm({
                        ...form,
                        // desmarcar a última é recusado: a academia precisa de
                        // pelo menos uma, e o banco recusaria do mesmo jeito
                        modalidades: on
                          ? (form.modalidades.length > 1
                              ? form.modalidades.filter((v) => v !== m.valor)
                              : form.modalidades)
                          : [...form.modalidades, m.valor],
                      })}
                    >
                      {on && <Check size={13} />}
                      {m.label}
                    </button>
                  )
                })}
              </div>
              <div className="small dim" style={{ marginTop: 6 }}>
                O que a academia oferece. Define as opções de Horário, Planejamento e Técnicas.
              </div>
            </div>
            <Input label="Telefone" placeholder="(11) 3333-0000" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value })} />
            <Input label="E-mail" type="email" placeholder="contato@academia.com" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            <Input label="Site" placeholder="https://" value={form.site} onChange={(e) => setForm({ ...form, site: e.target.value })} />
            <Input label="Fundada em" type="date" value={form.fundada_em} onChange={(e) => setForm({ ...form, fundada_em: e.target.value })} />
            <Select label="Status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUS_GERAL.map((s) => <option key={s} value={s}>{s}</option>)}
            </Select>
            <Textarea
              label="Descrição"
              span2
              rows={3}
              placeholder="Um resumo da academia, história, linhagem…"
              value={form.descricao}
              onChange={(e) => setForm({ ...form, descricao: e.target.value })}
            />
          </div>

          {/* Trava que atinge a pessoa na porta do tatame: fica no fim, fora da
              grade de campos, e vem com o aviso do que ela causa. */}
          <Switch
            label="Só quem está em dia faz check-in"
            checked={form.bloquear_checkin_inadimplente}
            onChange={(e) => setForm({ ...form, bloquear_checkin_inadimplente: e.target.checked })}
          />
          <Alert tom="warn" icon={CreditCard}>
            Ligada, quem tem <b>mensalidade vencida</b> não consegue marcar presença — e vê o mês
            em atraso na mensagem. Enquanto o vencimento não chega, ninguém é barrado, e quem não
            tem mensalidade cadastrada segue livre. <b>Ligue só se os pagamentos forem lançados em
            dia</b>: quem pagou na recepção e ainda não foi lançado seria barrado sem ter culpa.
          </Alert>
        </form>
      </Modal>
    </div>
  )
}
