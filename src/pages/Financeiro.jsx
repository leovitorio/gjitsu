import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  BadgeDollarSign,
  Check,
  DollarSign,
  Plus,
  Receipt,
  Settings2,
  TrendingUp,
  TriangleAlert,
  Trash2,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import ControleMensalidades from '../components/ControleMensalidades'
import Caixa from '../components/Caixa'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { FORMAS_PAGAMENTO, FORMA_PAGAMENTO_LABEL, PERIODICIDADES, STATUS_GERAL } from '../lib/constants'
import { competencia, data, hojeISO, limpar, moeda, numero } from '../lib/format'
import {
  Alert,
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
  Switch,
  TableWrap,
  Textarea,
} from '../components/ui'

export default function Financeiro() {
  const { profile, role } = useAuth()
  // permissões da academia carregada
  const { academiaId, academia, papel, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  // o papel da ACADEMIA, não o global: um professor promovido pela direção
  // continua com `profiles.role` = ALUNO, e veria a tela no modo aluno
  const aluno = (papel ?? role) === 'ALUNO'
  // a direção abre direto no controle: é o que ela consulta todo dia
  const [aba, setAba] = useState(aluno ? 'mensalidades' : 'controle')
  const [carregando, setCarregando] = useState(true)
  // dia de corte da academia (academias.dia_vencimento)
  const [diaCorte, setDiaCorte] = useState(10)
  const [modalCorte, setModalCorte] = useState(null)
  const [salvandoCorte, setSalvandoCorte] = useState(false)
  const [mensalidades, setMensalidades] = useState([])
  const [planos, setPlanos] = useState([])
  // sem a aba de contratos, isto serve só para avisar quantos usam um plano
  const [contratos, setContratos] = useState([])
  const [modalPlano, setModalPlano] = useState(null)
  const [baixa, setBaixa] = useState(null)

  /*
   * Mensalidades e contratos são de uma FILIAL, não da academia — então o
   * recorte vem em dois passos: primeiro as unidades da academia carregada,
   * depois o financeiro delas.
   */
  const carregar = useCallback(async () => {
    /*
     * Sem academia carregada, a tela ainda serve a quem só PAGA: o responsável
     * que inscreveu um filho e não treina em lugar nenhum. Aqui o recorte é
     * pela pessoa — eu e meus dependentes — e não pela unidade.
     */
    if (!academiaId) {
      setPlanos([]); setContratos([])
      setCarregando(true)

      const { data: deps } = await supabase
        .from('profiles')
        .select('id')
        .eq('responsavel_id', profile?.id ?? '')

      const pessoas = [profile?.id, ...(deps ?? []).map((d) => d.id)].filter(Boolean)

      const { data: minhas } = pessoas.length
        ? await supabase
            .from('mensalidades')
            .select('*, aluno:profiles(nome), filial:filiais(nome)')
            .in('aluno_id', pessoas)
            .order('competencia', { ascending: false })
            .order('vencimento')
            .limit(200)
        : { data: [] }

      setMensalidades(minhas ?? [])
      setCarregando(false)
      return
    }
    setCarregando(true)

    const { data: unidades } = await supabase
      .from('filiais')
      .select('id')
      .eq('academia_id', academiaId)

    const ids = (unidades ?? []).map((f) => f.id)

    const [m, p, c, a] = await Promise.all([
      supabase
        .from('mensalidades')
        .select('*, aluno:profiles(nome), filial:filiais(nome)')
        .in('filial_id', ids)
        .order('competencia', { ascending: false })
        .order('vencimento')
        .limit(300),
      supabase.from('planos').select('*').eq('academia_id', academiaId).order('valor'),
      // só o que o aviso de exclusão de plano precisa saber
      supabase.from('contratos').select('id, plano_id, status').in('filial_id', ids).limit(500),
      // sem a coluna (schema ainda não rodado) o dia 10 continua valendo
      supabase.from('academias').select('dia_vencimento').eq('id', academiaId).maybeSingle(),
    ])

    if (m.error) toastErro(traduzErro(m.error))
    setMensalidades(m.data ?? [])
    setPlanos(p.data ?? [])
    setContratos(c.data ?? [])
    setDiaCorte(a.data?.dia_vencimento ?? 10)
    setCarregando(false)
  }, [academiaId, profile?.id, toastErro])

  useEffect(() => { carregar() }, [carregar])

  // trocou de academia e o papel mudou: cada lado tem aba que o outro não tem
  useEffect(() => {
    if (aluno && aba === 'controle') setAba('mensalidades')
    // 'mensalidades' virou aba só do aluno — a direção acompanha pelo controle
    else if (!aluno && aba === 'mensalidades') setAba('controle')
  }, [aluno, aba])

  async function salvarCorte() {
    const dia = Number(modalCorte.dia)
    if (!(dia >= 1 && dia <= 28)) {
      return toastErro('O dia de vencimento vai de 1 a 28 — os dias 29, 30 e 31 não existem em todo mês.')
    }
    setSalvandoCorte(true)
    const { data: ajustadas, error } = await supabase.rpc('definir_vencimento_academia', {
      p_academia: academiaId,
      p_dia: dia,
      p_aplicar: modalCorte.aplicar,
    })
    setSalvandoCorte(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(
      modalCorte.aplicar
        ? `Vencimento no dia ${dia}. ${numero(ajustadas)} mensalidade(s) em aberto ajustada(s).`
        : `Vencimento no dia ${dia} para os próximos meses marcados.`,
    )
    setModalCorte(null)
    carregar()
  }

  const resumo = useMemo(() => {
    const mesAtual = hojeISO().slice(0, 7)
    const doMes = mensalidades.filter((m) => String(m.competencia).slice(0, 7) === mesAtual)
    return {
      recebido: doMes.filter((m) => m.status === 'PAGA').reduce((s, m) => s + Number(m.valor_pago || m.valor), 0),
      previsto: doMes.reduce((s, m) => s + Number(m.valor), 0),
      atrasadas: mensalidades.filter((m) => m.status === 'ATRASADA').length,
      atrasadoValor: mensalidades.filter((m) => m.status === 'ATRASADA').reduce((s, m) => s + Number(m.valor), 0),
    }
  }, [mensalidades])

  async function salvarPlano(e) {
    e.preventDefault()
    const payload = limpar({
      // o plano é da academia carregada, que é a que a tela está mostrando
      academia_id: academiaId,
      nome: modalPlano.nome,
      descricao: modalPlano.descricao,
      valor: Number(modalPlano.valor) || 0,
      periodicidade: modalPlano.periodicidade,
      aulas_semana: modalPlano.aulas_semana === '' ? null : Number(modalPlano.aulas_semana),
      status: modalPlano.status,
    })

    const { error } = modalPlano.id
      ? await supabase.from('planos').update(payload).eq('id', modalPlano.id)
      : await supabase.from('planos').insert(payload)

    if (error) return toastErro(traduzErro(error))
    sucesso(modalPlano.id ? 'Plano atualizado.' : 'Plano criado.')
    setModalPlano(null)
    carregar()
  }

  async function excluirPlano(p) {
    const emUso = contratos.filter((c) => c.plano_id === p.id && c.status === 'ATIVA').length
    const ok = await confirmar({
      titulo: 'Excluir este plano?',
      item: `${p.nome} — ${moeda(p.valor)}`,
      mensagem: emUso
        ? `Há ${numero(emUso)} contrato(s) ativo(s) usando este plano. O banco vai recusar a exclusão enquanto eles existirem.`
        : 'As mensalidades já geradas continuam válidas; apenas o plano deixa de ser oferecido.',
      tom: emUso ? 'warn' : 'danger',
      confirmar: 'Excluir plano',
    })
    if (!ok) return

    const { error } = await supabase.from('planos').delete().eq('id', p.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Plano excluído.')
    carregar()
  }

  async function darBaixa(e) {
    e.preventDefault()
    const { error } = await supabase
      .from('mensalidades')
      .update({
        pago_em: baixa.pago_em,
        valor_pago: Number(baixa.valor_pago),
        forma_pagamento: baixa.forma_pagamento,
      })
      .eq('id', baixa.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Pagamento registrado.')
    setBaixa(null)
    carregar()
  }

  /*
   * A direção acompanha tudo pelo Controle de mensalidades — a tabela solta de
   * mensalidades e a de contratos saíram da tela. O aluno continua com as
   * próprias cobranças, porque o Controle não é exibido para ele.
   */
  const abas = aluno
    ? [{ valor: 'mensalidades', label: 'Minhas mensalidades' }, { valor: 'planos', label: 'Planos' }]
    : [
        { valor: 'controle', label: 'Controle de mensalidades' },
        { valor: 'caixa', label: 'Caixa' },
        { valor: 'planos', label: 'Planos' },
      ]

  return (
    <div className="page">
      <div className="page-head">
        {pode('gerenciarFinanceiro') && academiaId && (
          <div className="page-actions">
            <Button icon={Settings2} onClick={() => setModalCorte({ dia: diaCorte, aplicar: false })}>
              Vencimento: dia {diaCorte}
            </Button>
            <Button variant="primary" icon={Plus} onClick={() => setModalPlano({ nome: '', descricao: '', valor: '', periodicidade: 'MENSAL', aulas_semana: '', status: 'ATIVO' })}>
              Novo plano
            </Button>
          </div>
        )}
      </div>

      {/* sem academia: só as cobranças da própria pessoa e dos dependentes */}
      {!academiaId && mensalidades.length === 0 && (
        <EscolhaAcademia acao="administrar o financeiro" />
      )}

      {!academiaId && mensalidades.length > 0 && (
        <Card>
          <CardHead
            title="Minhas cobranças"
            subtitle="Suas mensalidades e as de quem você é responsável"
          />
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Aluno</th>
                  <th>Competência</th>
                  <th className="num">Valor</th>
                  <th>Vencimento</th>
                  <th>Situação</th>
                </tr>
              </thead>
              <tbody>
                {mensalidades.map((m) => (
                  <tr key={m.id}>
                    <td data-label="Aluno">{m.aluno?.nome || '—'}</td>
                    <td data-label="Competência">{competencia(m.competencia)}</td>
                    <td data-label="Valor" className="num">{moeda(m.valor)}</td>
                    <td data-label="Vencimento">{data(m.vencimento)}</td>
                    <td data-label="Situação"><StatusBadge status={m.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      {academiaId && (
      <>
      {!aluno && (
        <div className="grid grid-stats">
          <Stat label="Recebido no mês" value={moeda(resumo.recebido)} icon={TrendingUp} tom="ok" foot={competencia(hojeISO())} />
          <Stat label="Previsto no mês" value={moeda(resumo.previsto)} icon={BadgeDollarSign} tom="accent" foot="Soma das competências do mês" />
          <Stat label="Em atraso" value={moeda(resumo.atrasadoValor)} icon={TriangleAlert} tom={resumo.atrasadas ? 'danger' : 'ok'} foot={`${numero(resumo.atrasadas)} cobrança(s)`} />
        </div>
      )}

      <div className="row">
        <div className="segmented">
          {abas.map((a) => (
            <button key={a.valor} className={aba === a.valor ? 'active' : ''} onClick={() => setAba(a.valor)}>
              {a.label}
            </button>
          ))}
        </div>
      </div>

      {carregando ? (
        <Loading texto="Carregando financeiro…" />
      ) : aba === 'controle' && !aluno ? (
        <ControleMensalidades academiaId={academiaId} diaCorte={diaCorte} />
      ) : aba === 'caixa' && !aluno ? (
        <Caixa academiaId={academiaId} podeGerir={pode('gerenciarFinanceiro')} />
      ) : aba === 'mensalidades' ? (
        <Card>
          {/* só o aluno chega nesta aba, então a mensagem é sempre a dele */}
          {mensalidades.length === 0 ? (
            <Empty icon={Receipt} title="Nenhuma mensalidade">
              Quando a sua academia lançar as suas cobranças, elas aparecem aqui.
            </Empty>
          ) : (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    {!aluno && <th>Aluno</th>}
                    <th>Competência</th>
                    <th>Vencimento</th>
                    <th className="num">Valor</th>
                    <th>Status</th>
                    <th>Pagamento</th>
                    {pode('gerenciarFinanceiro') && <th className="actions">Ações</th>}
                  </tr>
                </thead>
                <tbody>
                  {mensalidades.map((m) => (
                    <tr key={m.id}>
                      {!aluno && (
                        <td data-label="Aluno">
                          <div className="person-name">{m.aluno?.nome || '—'}</div>
                          <div className="person-meta">{m.filial?.nome}</div>
                        </td>
                      )}
                      <td data-label="Competência" style={{ textTransform: 'capitalize' }}>{competencia(m.competencia)}</td>
                      <td data-label="Vencimento">{data(m.vencimento)}</td>
                      <td data-label="Valor" className="num">{moeda(m.valor)}</td>
                      <td data-label="Status"><StatusBadge status={m.status} /></td>
                      <td data-label="Pagamento">
                        {m.pago_em
                          ? `${data(m.pago_em)} · ${FORMA_PAGAMENTO_LABEL[m.forma_pagamento] || '—'}`
                          : '—'}
                      </td>
                      {pode('gerenciarFinanceiro') && (
                        <td data-label="Ações" className="actions">
                          {m.status !== 'PAGA' && (
                            <Button
                              size="sm"
                              icon={Check}
                              onClick={() => setBaixa({ id: m.id, pago_em: hojeISO(), valor_pago: m.valor, forma_pagamento: 'PIX' })}
                            >
                              Baixar
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </Card>
      ) : (
        <div className="grid grid-cards">
          {planos.length === 0 ? (
            <Card style={{ gridColumn: '1 / -1' }}>
              <Empty icon={DollarSign} title="Nenhum plano cadastrado">
                Crie planos com valor e periodicidade para contratar os alunos.
              </Empty>
            </Card>
          ) : (
            planos.map((p) => (
              <Card key={p.id} className="card-pad col" hover>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 650, fontSize: '1rem' }}>{p.nome}</div>
                    <div className="small dim">{p.periodicidade.toLowerCase()}{p.aulas_semana ? ` · ${p.aulas_semana}x por semana` : ''}</div>
                  </div>
                  <StatusBadge status={p.status} />
                </div>
                <div style={{ fontSize: '1.7rem', fontWeight: 700, letterSpacing: '-0.03em' }}>{moeda(p.valor)}</div>
                {p.descricao && <p className="small muted">{p.descricao}</p>}
                {pode('gerenciarPlanos') && (
                  <div className="row" style={{ gap: 8, marginTop: 'auto', paddingTop: 6 }}>
                    <Button size="sm" onClick={() => setModalPlano({ ...p, valor: String(p.valor), aulas_semana: p.aulas_semana ?? '' })}>Editar</Button>
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluirPlano(p)} style={{ color: '#fca5a5' }}>Excluir</Button>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}
      </>
      )}

      {/* --------------------------- Modal plano --------------------------- */}
      <Modal
        open={Boolean(modalPlano)}
        onClose={() => setModalPlano(null)}
        title={modalPlano?.id ? 'Editar plano' : 'Novo plano'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalPlano(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvarPlano}>Salvar</Button>
          </>
        }
      >
        {modalPlano && (
          <form className="modal-body" onSubmit={salvarPlano}>
            <div className="form-grid">
              <Input label="Nome do plano" span2 required value={modalPlano.nome} onChange={(e) => setModalPlano({ ...modalPlano, nome: e.target.value })} />
              <Input label="Valor (R$)" type="number" step="0.01" min="0" required value={modalPlano.valor} onChange={(e) => setModalPlano({ ...modalPlano, valor: e.target.value })} />
              <Select label="Periodicidade" value={modalPlano.periodicidade} onChange={(e) => setModalPlano({ ...modalPlano, periodicidade: e.target.value })}>
                {PERIODICIDADES.map((p) => <option key={p} value={p}>{p}</option>)}
              </Select>
              <Input label="Aulas por semana" type="number" min="1" max="7" value={modalPlano.aulas_semana} onChange={(e) => setModalPlano({ ...modalPlano, aulas_semana: e.target.value })} />
              <Select label="Status" value={modalPlano.status} onChange={(e) => setModalPlano({ ...modalPlano, status: e.target.value })}>
                {STATUS_GERAL.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>
              <Textarea label="Descrição" span2 rows={2} value={modalPlano.descricao ?? ''} onChange={(e) => setModalPlano({ ...modalPlano, descricao: e.target.value })} />
            </div>
          </form>
        )}
      </Modal>

      {/* -------------------------- Modal baixa ---------------------------- */}
      <Modal
        open={Boolean(baixa)}
        onClose={() => setBaixa(null)}
        title="Registrar pagamento"
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaixa(null)}>Cancelar</Button>
            <Button variant="primary" icon={Check} onClick={darBaixa}>Confirmar</Button>
          </>
        }
      >
        {baixa && (
          <form className="modal-body" onSubmit={darBaixa}>
            <div className="form-grid">
              <Input label="Data do pagamento" type="date" value={baixa.pago_em} onChange={(e) => setBaixa({ ...baixa, pago_em: e.target.value })} />
              <Input label="Valor pago" type="number" step="0.01" value={baixa.valor_pago} onChange={(e) => setBaixa({ ...baixa, valor_pago: e.target.value })} />
              <Select label="Forma de pagamento" span2 value={baixa.forma_pagamento} onChange={(e) => setBaixa({ ...baixa, forma_pagamento: e.target.value })}>
                {FORMAS_PAGAMENTO.map((f) => <option key={f} value={f}>{FORMA_PAGAMENTO_LABEL[f]}</option>)}
              </Select>
            </div>
          </form>
        )}
      </Modal>

      {/* ------------------------ Modal dia de corte ------------------------ */}
      <Modal
        open={Boolean(modalCorte)}
        onClose={() => setModalCorte(null)}
        title="Dia de vencimento"
        subtitle="A data de corte das mensalidades desta academia."
        largura={480}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalCorte(null)}>Cancelar</Button>
            <Button variant="primary" icon={Check} loading={salvandoCorte} onClick={salvarCorte}>Salvar</Button>
          </>
        }
      >
        {modalCorte && (
          <form className="modal-body" onSubmit={(e) => { e.preventDefault(); salvarCorte() }}>
            <Input
              label="As mensalidades vencem todo dia"
              type="number"
              min={1}
              max={28}
              value={modalCorte.dia}
              hint="De 1 a 28 — os dias 29, 30 e 31 não existem em todo mês."
              onChange={(e) => setModalCorte({ ...modalCorte, dia: e.target.value })}
            />
            <Switch
              label="Aplicar também às mensalidades em aberto"
              checked={modalCorte.aplicar}
              onChange={(e) => setModalCorte({ ...modalCorte, aplicar: e.target.checked })}
            />
            <Alert tom="info" icon={Receipt}>
              Passado o dia de vencimento, o mês sem pagamento aparece <b>em atraso</b> no controle de
              mensalidades. Os meses marcados como pagos já nascem com este dia.
              {!modalCorte.aplicar && ' As cobranças que já existem mantêm o vencimento que têm.'}
            </Alert>
          </form>
        )}
      </Modal>

    </div>
  )
}

