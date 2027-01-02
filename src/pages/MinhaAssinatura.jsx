import { useCallback, useEffect, useState } from 'react'
import { Building2, CreditCard, Lock, MapPin, QrCode } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAoVivo } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { data as fmtData, dataHora, hojeISO, moeda, numero } from '../lib/format'
import { PERIODO, buscarPix, diasParaVencer, emAberto, gerarPix, nomeCobranca, situacaoPagamento, ultimoDia, verificarPix } from '../lib/assinatura'
import PixModal from '../components/PixModal'
import { Alert, Badge, Button, Card, CardHead, Empty, Loading, TableWrap } from '../components/ui'

/*
 * A assinatura do GJITSU vista por quem paga: o dono da academia.
 *
 * Ele escolhe mensal ou anual e recebe o Pix; o valor quem define é o banco,
 * pelo plano. As cobranças avulsas, que o ADM cria, também se pagam aqui.
 */

function situacao(a) {
  if (a.status === 'SUSPENSA') return { label: 'Suspensa', tom: 'warn' }
  if (a.status === 'CANCELADA') return { label: 'Cancelada' }
  if (a.bloqueada) return { label: 'Bloqueada', tom: 'danger' }
  if (!a.vigente) return { label: 'Vencida', tom: 'danger' }
  return a.status === 'TESTE' ? { label: 'Em teste', tom: 'info' } : { label: 'Em dia', tom: 'ok' }
}

/** Por que não dá para pagar agora; nulo quando dá. */
function impedimento(a, plano) {
  if (a.status === 'SUSPENSA' || a.status === 'CANCELADA') return 'Fale com o administrador do sistema para reativar a sua assinatura.'
  if (!a.valida_ate) return 'Sua assinatura não tem vencimento: não há nada a pagar.'
  if (!plano) return 'Sua assinatura está sem plano definido. Fale com o administrador do sistema.'
  if (!(plano.valor_mensal > 0) && !(plano.valor_anual > 0)) return 'Seu plano está sem preço. Fale com o administrador do sistema.'
  return null
}

export default function MinhaAssinatura() {
  const { profile } = useAuth()
  const { recarregar } = useAcademia()
  const { erro: toastErro } = useToast()
  const [dados, setDados] = useState(null) // { assinatura, plano, pagamentos }
  const [gerando, setGerando] = useState(null)
  const [pix, setPix] = useState(null)
  const [validaAte, setValidaAte] = useState(null) // a nova, depois de confirmado

  const carregar = useCallback(async () => {
    const [a, p] = await Promise.all([
      supabase.from('vw_assinaturas').select('*').eq('user_id', profile.id).maybeSingle(),
      supabase.from('assinatura_pagamentos')
        .select('id,created_at,plano_nome,periodo,descricao,valor,status,mp_id,pago_em,expira_em,valida_ate')
        .eq('user_id', profile.id).neq('status', 'ERRO').order('created_at', { ascending: false }).limit(24),
    ])
    if (a.error || p.error) {
      toastErro(traduzErro(a.error || p.error))
      setDados((d) => d ?? { assinatura: null, plano: null, pagamentos: [] })
      return []
    }
    const plano = a.data?.plano_id
      ? (await supabase.from('planos_sistema').select('*').eq('id', a.data.plano_id).maybeSingle()).data
      : null
    setDados({ assinatura: a.data ?? null, plano, pagamentos: p.data ?? [] })
    return p.data ?? []
  }, [profile.id, toastErro])

  // ao abrir, confere o que ficou pendente: a pessoa pode ter pago com a tela fechada
  useEffect(() => {
    let vivo = true
    carregar().then(async (lista) => {
      const pendentes = lista.filter((p) => p.status === 'PENDENTE').slice(0, 3)
      const r = await Promise.all(pendentes.map((p) => verificarPix(p.id).catch(() => null)))
      if (vivo && r.some((x) => x && x.status !== 'PENDENTE')) {
        carregar()
        recarregar()
      }
    })
    return () => { vivo = false }
  }, [carregar, recarregar])

  useAoVivo(carregar, ['assinaturas', 'assinatura_pagamentos'])

  function aoPagar(ate) {
    setValidaAte(ate ?? null)
    carregar()
    recarregar()
  }

  /** Mostra um Pix: o novo do período escolhido ou o de uma cobrança em aberto. */
  async function pagar(qual, buscar) {
    setGerando(qual)
    try {
      setValidaAte(null)
      setPix(await buscar(qual))
      carregar()
    } catch (e) {
      toastErro(e.code ? traduzErro(e) : e.message)
    }
    setGerando(null)
  }

  if (!dados) return <div className="page"><Loading texto="Carregando sua assinatura…" altura={320} /></div>
  const { assinatura: a, plano, pagamentos } = dados

  const avulsas = pagamentos.filter((p) => p.periodo === 'AVULSO' && emAberto(p))

  if (!a && !pagamentos.length) {
    return (
      <div className="page">
        <Card>
          <Empty icon={CreditCard} title="Você não tem uma assinatura">
            A assinatura do GJITSU é de quem tem academia. Fale com o administrador do sistema.
          </Empty>
        </Card>
      </div>
    )
  }

  const s = a && situacao(a)
  const dias = a && diasParaVencer(a.valida_ate)
  const motivo = a && impedimento(a, plano)
  const limite = ultimoDia(a?.bloqueia_em)
  const economia = plano?.valor_mensal > 0 && plano?.valor_anual > 0 ? plano.valor_mensal * 12 - plano.valor_anual : 0

  return (
    <div className="page">
      {avulsas.length > 0 && (
        <Card>
          <CardHead title={avulsas.length > 1 ? 'Cobranças em aberto' : 'Cobrança em aberto'} subtitle="À parte da sua assinatura" />
          <div className="card-body col" style={{ gap: 12 }}>
            {avulsas.map((p) => (
              <div key={p.id} className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <b style={{ overflowWrap: 'anywhere' }}>{p.descricao}</b>
                  <div className="small dim">{moeda(p.valor)} · pague até {dataHora(p.expira_em)}</div>
                </div>
                <Button variant="primary" icon={QrCode} loading={gerando === p.id} disabled={Boolean(gerando)} onClick={() => pagar(p.id, buscarPix)}>Pagar</Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {a && (
      <Card className="card-pad col" style={{ gap: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 10 }}>
          <b style={{ fontSize: '1.1rem' }}>{a.plano_nome ? `Plano ${a.plano_nome}` : 'Assinatura do GJITSU'}</b>
          <Badge tom={s.tom}>{s.label}</Badge>
        </div>
        <div className="small row-tight" style={{ gap: 14, flexWrap: 'wrap' }}>
          <span className="row-tight" style={{ gap: 4 }}><Building2 size={14} /> {numero(a.academias_usadas)} de {numero(a.max_academias)} academia(s)</span>
          <span className="row-tight" style={{ gap: 4 }}><MapPin size={14} /> {numero(a.filiais_usadas)} de {numero(a.max_filiais)} unidade(s)</span>
        </div>
        <p>
          {dias == null ? 'Sem vencimento.' : (
            <>
              {dias < 0 ? 'Venceu em ' : 'Vale até '}<b>{fmtData(a.valida_ate)}</b>
              {dias === 0 && ' (hoje)'}{dias === 1 && ' (amanhã)'}{dias > 1 && dias <= 30 && ` (faltam ${dias} dias)`}.
            </>
          )}
        </p>
      </Card>
      )}

      {a?.bloqueada ? (
        <Alert tom="error" icon={Lock}>
          Sua academia está <b>só para consulta</b>: você e a equipe veem tudo, mas não alteram nada. Os alunos continuam
          fazendo check-in.{!motivo && ' O acesso volta sozinho assim que o Pix for pago.'}
        </Alert>
      ) : dias < 0 && limite && (
        <Alert tom="error" icon={CreditCard}>
          Pague {limite === hojeISO() ? <b>hoje</b> : <>até <b>{fmtData(limite)}</b></>} para o acesso não ser bloqueado.
        </Alert>
      )}
      {motivo && <Alert tom="info" icon={CreditCard}>{motivo}</Alert>}
      {a && !motivo && (
        <Card>
          <CardHead title="Pagar com Pix" subtitle="O dia do vencimento continua o mesmo" />
          <div className="card-body grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
            {['MENSAL', 'ANUAL'].map((p) => {
              const valor = p === 'MENSAL' ? plano.valor_mensal : plano.valor_anual
              if (!(valor > 0)) return null
              return (
                <Card key={p} className="card-pad col" style={{ gap: 8 }}>
                  <div className="small dim">{PERIODO[p]}</div>
                  <b style={{ fontSize: '1.4rem' }}>{moeda(valor)}</b>
                  <div className="small dim">
                    Passa a valer até {fmtData(p === 'MENSAL' ? a.renova_mensal : a.renova_anual)}
                    {p === 'ANUAL' && economia > 0 && ` · economia de ${moeda(economia)}`}
                  </div>
                  <Button variant="primary" icon={QrCode} loading={gerando === p} disabled={Boolean(gerando)} onClick={() => pagar(p, gerarPix)}>
                    Gerar Pix
                  </Button>
                </Card>
              )
            })}
          </div>
        </Card>
      )}

      {pagamentos.length > 0 && (
        <Card>
          <CardHead title="Pagamentos" />
          <TableWrap>
            <table className="table">
              <thead><tr><th>Data</th><th>Referente a</th><th>Valor</th><th>Situação</th></tr></thead>
              <tbody>
                {pagamentos.map((p) => {
                  const st = situacaoPagamento(p)
                  return (
                    <tr key={p.id}>
                      <td data-label="Data">{dataHora(p.pago_em ?? p.created_at)}</td>
                      <td data-label="Referente a">{nomeCobranca(p)}</td>
                      <td data-label="Valor">{moeda(p.valor)}</td>
                      <td data-label="Situação">
                        <Badge tom={st.tom}>{st.label}</Badge>
                        {p.status === 'PAGO' && p.valida_ate && <div className="small dim">vale até {fmtData(p.valida_ate)}</div>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        </Card>
      )}

      <PixModal pix={pix} onClose={() => setPix(null)} aoPagar={aoPagar}>
        <p>
          Recebemos o seu pagamento. Obrigado!
          {validaAte && <><br />Sua assinatura vale até <b>{fmtData(validaAte)}</b>.</>}
        </p>
      </PixModal>
    </div>
  )
}
