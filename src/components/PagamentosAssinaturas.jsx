import { useMemo, useState } from 'react'
import { BadgeDollarSign, RefreshCw, Trash2 } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { competencia, data as fmtData, dataHora, hojeISO, moeda, numero } from '../lib/format'
import { FORMA, PERIODO, mesDe, situacaoPagamento, verificarPix } from '../lib/assinatura'
import { Badge, Button, Card, CardHead, Empty, SelectMenu, TableWrap } from './ui'

const FILTROS = [
  { value: '', label: 'Todas as situações' },
  { value: 'PAGO', label: 'Pagos' },
  { value: 'PENDENTE', label: 'Aguardando' },
  { value: 'DEVOLVIDO', label: 'Devolvidos' },
]

/** Tudo o que entrou (ou foi cobrado) pela assinatura, mês a mês — visão do ADM. */
export default function PagamentosAssinaturas({ pagamentos, aoMudar }) {
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [filtro, setFiltro] = useState('')
  const [mes, setMes] = useState(() => hojeISO().slice(0, 7))
  const [conferindo, setConferindo] = useState(false)

  const quando = (p) => p.pago_em ?? p.created_at
  const meses = useMemo(
    () => [...new Set([hojeISO().slice(0, 7), ...pagamentos.map((p) => mesDe(quando(p)))])].sort().reverse(),
    [pagamentos],
  )
  const doMes = pagamentos.filter((p) => !mes || mesDe(quando(p)) === mes)
  const pagos = doMes.filter((p) => p.status === 'PAGO')
  const total = pagos.reduce((t, p) => t + Number(p.valor), 0)
  const visiveis = doMes.filter((p) => !filtro || p.status === filtro)
  const pendentes = pagamentos.filter((p) => p.status === 'PENDENTE' && p.mp_id)

  async function conferir() {
    setConferindo(true)
    const r = await Promise.allSettled(pendentes.slice(0, 20).map((p) => verificarPix(p.id)))
    setConferindo(false)
    const novos = r.filter((x) => x.value?.status === 'PAGO').length
    const falhou = r.find((x) => x.status === 'rejected')
    if (falhou) toastErro(falhou.reason.message)
    else sucesso(novos ? `${novos} pagamento(s) confirmado(s).` : 'Nenhum pagamento novo.')
    aoMudar()
  }

  async function excluir(p) {
    const ok = await confirmar({
      titulo: 'Excluir este registro?',
      item: `${p.pessoa?.nome ?? 'Conta excluída'} · ${moeda(p.valor)}`,
      mensagem: 'O pagamento sai da lista e a validade da assinatura volta ao que era antes dele.',
      tom: 'danger',
      confirmar: 'Excluir',
    })
    if (!ok) return
    const { data, error } = await supabase.rpc('excluir_pagamento_assinatura', { p_id: p.id })
    if (error) return toastErro(traduzErro(error))
    sucesso(data.validade_voltou ? 'Registro excluído e validade restaurada.' : 'Registro excluído. A validade já tinha mudado depois dele: confira a assinatura.')
    aoMudar()
  }

  return (
    <Card>
      <CardHead title={`Recebido: ${moeda(total)}`} subtitle={`${numero(pagos.length)} pagamento(s) ${mes ? `em ${competencia(`${mes}-01`)}` : 'no total'}`}>
        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
          <SelectMenu value={mes} onChange={(e) => setMes(e.target.value)} aria-label="Mês"
            options={[...meses.map((m) => ({ value: m, label: competencia(`${m}-01`) })), { value: '', label: 'Todos os meses' }]} />
          <SelectMenu value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar pagamentos" options={FILTROS} />
          {pendentes.length > 0 && <Button size="sm" icon={RefreshCw} loading={conferindo} onClick={conferir}>Conferir pendentes</Button>}
        </div>
      </CardHead>
      {visiveis.length === 0 ? (
        <Empty icon={BadgeDollarSign} title={pagamentos.length ? 'Nada neste filtro' : 'Nenhum pagamento ainda'}>
          {pagamentos.length ? 'Escolha outro mês ou outra situação.' : 'O Pix que os donos gerarem em Minha assinatura e o que você registrar no Controle aparecem aqui.'}
        </Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead><tr><th>Cliente</th><th>Plano</th><th>Valor</th><th>Data</th><th>Situação</th><th className="actions">Ações</th></tr></thead>
            <tbody>
              {visiveis.map((p) => {
                const s = situacaoPagamento(p)
                return (
                  <tr key={p.id}>
                    <td data-label="Cliente">
                      <div className="truncate">{p.pessoa?.nome ?? 'Conta excluída'}</div>
                      <div className="small dim truncate">{p.pessoa?.email}</div>
                    </td>
                    <td data-label="Plano">{p.plano_nome} · {PERIODO[p.periodo].toLowerCase()}</td>
                    <td data-label="Valor">{moeda(p.valor)}<div className="small dim">{FORMA[p.forma]}</div></td>
                    <td data-label="Data">{p.forma === 'MERCADO_PAGO' ? dataHora(quando(p)) : fmtData(p.pago_em)}</td>
                    <td data-label="Situação">
                      <Badge tom={s.tom}>{s.label}</Badge>
                      {p.status === 'PAGO' && p.valida_ate && <div className="small dim">vale até {fmtData(p.valida_ate)}</div>}
                    </td>
                    <td data-label="Ações" className="actions">
                      {p.forma === 'MERCADO_PAGO' ? <span className="dim">—</span> : (
                        <div className="row-tight" style={{ justifyContent: 'flex-end' }}><button type="button" className="icon-btn" aria-label="Excluir registro" title="Excluir registro" onClick={() => excluir(p)}><Trash2 size={15} /></button></div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </Card>
  )
}
