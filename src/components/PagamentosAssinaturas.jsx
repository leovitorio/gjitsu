import { useCallback, useEffect, useMemo, useState } from 'react'
import { BadgeDollarSign, RefreshCw } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { data as fmtData, dataHora, hojeISO, moeda } from '../lib/format'
import { PERIODO, situacaoPagamento, verificarPix } from '../lib/assinatura'
import { Badge, Button, Card, CardHead, Empty, SelectMenu, TableWrap } from './ui'

const FILTROS = [
  { value: '', label: 'Todos' },
  { value: 'PAGO', label: 'Pagos' },
  { value: 'PENDENTE', label: 'Aguardando' },
  { value: 'DEVOLVIDO', label: 'Devolvidos' },
]
const mesDe = (iso) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)

/** O que entrou pela assinatura — visão do ADM. `aoMudar`: a validade de alguém andou. */
export default function PagamentosAssinaturas({ aoMudar }) {
  const { sucesso, erro: toastErro } = useToast()
  const [lista, setLista] = useState(null)
  const [filtro, setFiltro] = useState('')
  const [conferindo, setConferindo] = useState(false)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase
      .from('assinatura_pagamentos')
      .select('id,created_at,plano_nome,periodo,valor,status,mp_id,pago_em,expira_em,valida_ate,pessoa:profiles(nome,email)')
      .neq('status', 'ERRO').order('created_at', { ascending: false }).limit(200)
    if (error) toastErro(traduzErro(error))
    setLista(data ?? [])
  }, [toastErro])
  useEffect(() => { carregar() }, [carregar])

  const recebidoNoMes = useMemo(() => {
    const mes = hojeISO().slice(0, 7)
    return (lista ?? []).filter((p) => p.status === 'PAGO' && mesDe(p.pago_em) === mes).reduce((t, p) => t + Number(p.valor), 0)
  }, [lista])

  const visiveis = (lista ?? []).filter((p) => !filtro || p.status === filtro)
  const pendentes = (lista ?? []).filter((p) => p.status === 'PENDENTE' && p.mp_id)

  async function conferir() {
    setConferindo(true)
    const r = await Promise.allSettled(pendentes.slice(0, 20).map((p) => verificarPix(p.id)))
    setConferindo(false)
    const pagos = r.filter((x) => x.value?.status === 'PAGO').length
    const falhou = r.find((x) => x.status === 'rejected')
    if (falhou) toastErro(falhou.reason.message)
    else sucesso(pagos ? `${pagos} pagamento(s) confirmado(s).` : 'Nenhum pagamento novo.')
    carregar()
    if (pagos) aoMudar?.()
  }

  if (!lista) return null
  return (
    <Card>
      <CardHead title="Pagamentos por Pix" subtitle={`Recebido neste mês: ${moeda(recebidoNoMes)}`}>
        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
          <SelectMenu value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Filtrar pagamentos" options={FILTROS} />
          {pendentes.length > 0 && <Button size="sm" icon={RefreshCw} loading={conferindo} onClick={conferir}>Conferir pendentes</Button>}
        </div>
      </CardHead>
      {visiveis.length === 0 ? (
        <Empty icon={BadgeDollarSign} title={lista.length ? 'Nada encontrado' : 'Nenhum pagamento ainda'}>
          {lista.length ? 'Tente outro filtro.' : 'Quando um dono de academia gerar um Pix em Minha assinatura, ele aparece aqui.'}
        </Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead><tr><th>Usuário</th><th>Plano</th><th>Valor</th><th>Data</th><th>Situação</th></tr></thead>
            <tbody>
              {visiveis.map((p) => {
                const s = situacaoPagamento(p)
                return (
                  <tr key={p.id}>
                    <td data-label="Usuário">
                      <div className="truncate">{p.pessoa?.nome ?? 'Conta excluída'}</div>
                      <div className="small dim truncate">{p.pessoa?.email}</div>
                    </td>
                    <td data-label="Plano">{p.plano_nome} · {PERIODO[p.periodo].toLowerCase()}</td>
                    <td data-label="Valor">{moeda(p.valor)}</td>
                    <td data-label="Data">{dataHora(p.pago_em ?? p.created_at)}</td>
                    <td data-label="Situação">
                      <Badge tom={s.tom}>{s.label}</Badge>
                      {p.status === 'PAGO' && p.valida_ate && <div className="small dim">vale até {fmtData(p.valida_ate)}</div>}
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
