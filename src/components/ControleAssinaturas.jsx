import { useMemo, useState } from 'react'
import { BadgeDollarSign, CalendarClock, CreditCard, MessageCircle, Pencil, Plus, Search, Trash2, TrendingUp, TriangleAlert, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { data as fmtData, hojeISO, linkWhatsapp, moeda, numero, primeiroNome } from '../lib/format'
import { AVISAR_COM, FORMAS_MANUAIS, PERIODO, diasParaVencer, mesDe, ultimoDia, valorDigitado } from '../lib/assinatura'
import { Alert, Avatar, Badge, Button, Card, Empty, Input, Modal, Select, SelectMenu, Stat, TableWrap } from './ui'

/*
 * O controle das mensalidades do GJITSU: quem está em dia, quem vai vencer e
 * quem atrasou, com a ação ao lado — cobrar, registrar o que veio por fora ou
 * acertar a assinatura. Quem precisa de atenção vem primeiro.
 */
const ORDEM = ['ATRASADA', 'VENCENDO', 'SEM_DATA', 'EM_DIA', 'FORA']

function cobranca(a) {
  if (a.status === 'SUSPENSA') return { tipo: 'FORA', label: 'Suspensa' }
  if (a.status === 'CANCELADA') return { tipo: 'FORA', label: 'Cancelada' }
  const dias = diasParaVencer(a.valida_ate)
  if (dias == null) return { tipo: 'SEM_DATA', label: 'Sem vencimento', tom: 'info' }
  if (a.bloqueada) return { tipo: 'ATRASADA', label: `Bloqueada · ${-dias} dias`, tom: 'danger' }
  if (dias < 0) return { tipo: 'ATRASADA', label: dias === -1 ? 'Atrasada 1 dia' : `Atrasada ${-dias} dias`, tom: 'danger' }
  if (dias <= AVISAR_COM) return { tipo: 'VENCENDO', label: dias === 0 ? 'Vence hoje' : dias === 1 ? 'Vence amanhã' : `Vence em ${dias} dias`, tom: 'warn' }
  return { tipo: 'EM_DIA', label: 'Em dia', tom: 'ok' }
}

const FILTROS = [
  { value: '', label: 'Todas' },
  { value: 'ATRASADA', label: 'Atrasadas' },
  { value: 'VENCENDO', label: `Vencem em até ${AVISAR_COM} dias` },
  { value: 'EM_DIA', label: 'Em dia' },
  { value: 'SEM_DATA', label: 'Sem vencimento' },
  { value: 'FORA', label: 'Suspensas ou canceladas' },
]

function textoCobranca(a, tipo) {
  const limite = ultimoDia(a.bloqueia_em)
  const quando = tipo !== 'ATRASADA' ? `vence em ${fmtData(a.valida_ate)}`
    : `venceu em ${fmtData(a.valida_ate)}` + (a.bloqueada ? ', e a academia está só para consulta até o pagamento'
      : limite ? `. Pague até ${fmtData(limite)} para o acesso não ser bloqueado` : '')
  const link = `${window.location.origin}${import.meta.env.BASE_URL}assinatura`
  return `Olá, ${primeiroNome(a.nome)}! Sua assinatura do GJITSU${a.plano_nome ? ` (plano ${a.plano_nome})` : ''} ${quando}. Para pagar com Pix, é só abrir: ${link}`
}

export default function ControleAssinaturas({ assinaturas, pagamentos, aoCriar, aoEditar, aoRemover, aoMudar }) {
  const { sucesso, erro: toastErro } = useToast()
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('')
  const [baixa, setBaixa] = useState(null)
  const [salvando, setSalvando] = useState(false)

  const linhas = useMemo(() => {
    const ultimo = new Map()
    // o avulso é dinheiro à parte: não conta como mensalidade paga
    for (const p of pagamentos) if (p.status === 'PAGO' && p.periodo !== 'AVULSO' && !ultimo.has(p.user_id)) ultimo.set(p.user_id, p)
    return assinaturas
      .map((a) => {
        const pago = ultimo.get(a.user_id)
        // quem paga por ano rende um doze avos por mês
        const mensal = pago?.periodo === 'ANUAL' && a.valor_anual > 0 ? a.valor_anual / 12 : Number(a.valor_mensal ?? a.valor_anual / 12) || 0
        return { ...a, pago, mensal, cob: cobranca(a) }
      })
      .sort((x, y) =>
        ORDEM.indexOf(x.cob.tipo) - ORDEM.indexOf(y.cob.tipo)
        || (x.valida_ate ?? '').localeCompare(y.valida_ate ?? '')
        || (x.nome ?? '').localeCompare(y.nome ?? ''))
  }, [assinaturas, pagamentos])

  const t = useMemo(() => {
    const de = (tipo) => linhas.filter((l) => l.cob.tipo === tipo)
    const soma = (l) => l.reduce((s, x) => s + x.mensal, 0)
    const cobradas = [...de('EM_DIA'), ...de('VENCENDO'), ...de('ATRASADA')]
    const mes = hojeISO().slice(0, 7)
    const noMes = pagamentos.filter((p) => p.status === 'PAGO' && mesDe(p.pago_em) === mes)
    return {
      previsto: soma(cobradas),
      cobradas: cobradas.length,
      recebido: noMes.reduce((s, p) => s + Number(p.valor), 0),
      recebidos: noMes.length,
      atrasadas: de('ATRASADA').length,
      emAtraso: soma(de('ATRASADA')),
      vencendo: de('VENCENDO').length,
      aVencer: soma(de('VENCENDO')),
      semData: de('SEM_DATA').length,
      semPlano: linhas.filter((l) => l.cob.tipo !== 'FORA' && !l.plano_id).length,
    }
  }, [linhas, pagamentos])

  const termo = busca.trim().toLowerCase()
  const visiveis = linhas.filter((l) =>
    (!filtro || l.cob.tipo === filtro)
    && (!termo || [l.nome, l.email, l.plano_nome, l.academias_nomes].filter(Boolean).join(' ').toLowerCase().includes(termo)))

  const abrirBaixa = (l) => setBaixa({
    linha: l, periodo: 'MENSAL', valor: String(l.valor_mensal ?? '').replace('.', ','), pago_em: hojeISO(), forma: 'PIX',
  })
  const mudarPeriodo = (periodo) => setBaixa((b) => ({
    ...b, periodo, valor: String((periodo === 'ANUAL' ? b.linha.valor_anual : b.linha.valor_mensal) ?? '').replace('.', ','),
  }))

  async function registrar(e) {
    e?.preventDefault()
    const valor = valorDigitado(baixa.valor)
    if (!(valor > 0)) return toastErro('Informe o valor pago.')
    setSalvando(true)
    const { data, error } = await supabase.rpc('registrar_pagamento_assinatura', {
      p_user: baixa.linha.user_id, p_periodo: baixa.periodo, p_valor: valor, p_pago_em: baixa.pago_em || null, p_forma: baixa.forma,
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(`Pagamento registrado. A assinatura vale até ${fmtData(data.valida_ate)}.`)
    setBaixa(null)
    aoMudar()
  }

  return (
    <>
      <div className="grid grid-stats">
        <Stat label="Recebido no mês" value={moeda(t.recebido)} icon={BadgeDollarSign} tom="ok" foot={`${numero(t.recebidos)} pagamento(s)`} />
        <Stat label="Previsto por mês" value={moeda(t.previsto)} icon={TrendingUp} tom="accent" foot={`${numero(t.cobradas)} assinatura(s) com vencimento`} />
        <Stat label="Atrasadas" value={numero(t.atrasadas)} icon={TriangleAlert} tom={t.atrasadas ? 'danger' : 'ok'} foot={t.atrasadas ? `${moeda(t.emAtraso)} por mês` : 'Ninguém em atraso'} />
        <Stat label={`Vencem em ${AVISAR_COM} dias`} value={numero(t.vencendo)} icon={CalendarClock} tom={t.vencendo ? 'warn' : 'ok'} foot={t.vencendo ? `${moeda(t.aVencer)} por mês` : 'Nenhuma'} />
      </div>

      {(t.semData > 0 || t.semPlano > 0) && (
        <Alert tom="warn" icon={CreditCard}>
          {t.semData > 0 && <><b>{numero(t.semData)} assinatura(s) sem vencimento</b> não estão sendo cobradas. Para começar, toque em Editar e preencha “Válida até”. </>}
          {t.semPlano > 0 && <><b>{numero(t.semPlano)} sem plano</b>: sem ele não há preço, e o dono não consegue gerar o Pix.</>}
        </Alert>
      )}

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 220, maxWidth: 380 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar por nome, academia ou plano…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <SelectMenu style={{ maxWidth: 260 }} value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar assinaturas" options={FILTROS} />
        <Badge>{numero(visiveis.length)} assinatura(s)</Badge>
      </div>

      <Card>
        {visiveis.length === 0 ? (
          <Empty icon={Users} title={linhas.length ? 'Nada encontrado' : 'Nenhuma assinatura ainda'}
            action={!linhas.length ? <Button variant="primary" icon={Plus} onClick={aoCriar}>Cadastrar a primeira</Button> : null}>
            {linhas.length ? 'Tente outro termo ou filtro.' : 'Cadastre os donos de academia que assinam o GJITSU.'}
          </Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead><tr><th>Cliente</th><th>Plano</th><th>Vencimento</th><th>Último pagamento</th><th className="actions">Ações</th></tr></thead>
              <tbody>
                {visiveis.map((l) => {
                  const whats = ['ATRASADA', 'VENCENDO'].includes(l.cob.tipo) ? linkWhatsapp(l.telefone, textoCobranca(l, l.cob.tipo)) : null
                  return (
                    <tr key={l.id}>
                      <td data-label="Cliente">
                        <div className="person">
                          <Avatar nome={l.nome} url={l.avatar_url} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div className="person-name truncate">{l.nome}</div>
                            <div className="person-meta truncate">{l.academias_nomes ?? l.email}</div>
                          </div>
                        </div>
                      </td>
                      <td data-label="Plano">
                        <div>{l.plano_nome ?? <span className="dim">Sem plano</span>}{l.valor_mensal > 0 && ` · ${moeda(l.valor_mensal)}/mês`}</div>
                        <div className="small dim">
                          {numero(l.academias_usadas)} de {numero(l.max_academias)} academia(s) · {numero(l.filiais_usadas)} de {numero(l.max_filiais)} unidade(s)
                        </div>
                      </td>
                      <td data-label="Vencimento">
                        <Badge tom={l.cob.tom}>{l.cob.label}</Badge>
                        {l.valida_ate && <div className="small dim">{fmtData(l.valida_ate)}{l.status === 'TESTE' && ' · em teste'}</div>}
                      </td>
                      <td data-label="Último pagamento">
                        {l.pago ? <>{moeda(l.pago.valor)}<div className="small dim">{fmtData(l.pago.pago_em)} · {PERIODO[l.pago.periodo].toLowerCase()}</div></> : <span className="dim">Nenhum</span>}
                      </td>
                      <td data-label="Ações" className="actions">
                        <div className="row-tight" style={{ gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                          {whats && (
                            <a className="btn btn-sm" href={whats} target="_blank" rel="noreferrer"><MessageCircle size={14} /> Cobrar</a>
                          )}
                          <Button size="sm" icon={BadgeDollarSign} onClick={() => abrirBaixa(l)}>Registrar</Button>
                          <button type="button" className="icon-btn" aria-label={`Editar assinatura de ${l.nome}`} title="Editar" onClick={() => aoEditar(l)}><Pencil size={15} /></button>
                          <button type="button" className="icon-btn" aria-label={`Remover assinatura de ${l.nome}`} title="Remover" onClick={() => aoRemover(l)}><Trash2 size={15} /></button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      <Modal
        open={Boolean(baixa)}
        onClose={() => setBaixa(null)}
        title="Registrar pagamento"
        subtitle={baixa?.linha.nome}
        largura={520}
        footer={
          <>
            <Button variant="ghost" onClick={() => setBaixa(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={registrar}>Registrar</Button>
          </>
        }
      >
        {baixa && (
          <form className="modal-body" onSubmit={registrar}>
            <p className="small dim" style={{ marginBottom: 12 }}>
              Só para o que foi pago por fora: dinheiro, Pix direto ou transferência. O Pix gerado no app entra sozinho.
            </p>
            <div className="form-grid">
              <Select label="Período" value={baixa.periodo} onChange={(e) => mudarPeriodo(e.target.value)}
                options={Object.entries(PERIODO).map(([value, label]) => ({ value, label }))} />
              <Input label="Valor pago (R$)" inputMode="decimal" value={baixa.valor} onChange={(e) => setBaixa({ ...baixa, valor: e.target.value })} />
              <Input label="Data do pagamento" type="date" max={hojeISO()} value={baixa.pago_em} onChange={(e) => setBaixa({ ...baixa, pago_em: e.target.value })} />
              <Select label="Forma" value={baixa.forma} onChange={(e) => setBaixa({ ...baixa, forma: e.target.value })} options={FORMAS_MANUAIS} />
            </div>
            <Alert tom="info" icon={CalendarClock}>
              {!baixa.linha.valida_ate
                ? 'Esta assinatura não tem vencimento. Ao registrar, ela passa a vencer todo dia 5.'
                : `O vencimento atual é ${fmtData(baixa.linha.valida_ate)}. O próximo cai no mesmo dia do mês, mesmo que o pagamento tenha atrasado.`}
            </Alert>
          </form>
        )}
      </Modal>
    </>
  )
}
