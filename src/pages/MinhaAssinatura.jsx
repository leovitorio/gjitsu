import { useCallback, useEffect, useRef, useState } from 'react'
import { Building2, CheckCircle2, Copy, CreditCard, MapPin, QrCode } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { data as fmtData, dataHora, moeda, numero } from '../lib/format'
import { PERIODO, diasParaVencer, gerarPix, situacaoPagamento, verificarPix } from '../lib/assinatura'
import { Alert, Badge, Button, Card, CardHead, Empty, Loading, Modal, TableWrap } from '../components/ui'

/*
 * A assinatura do GJITSU vista por quem paga: o dono da academia.
 *
 * Ele escolhe mensal ou anual e recebe o Pix; o valor quem define é o banco,
 * pelo plano. Enquanto o Pix está na tela perguntamos se já caiu — e o aviso do
 * Mercado Pago faz o mesmo por fora, então fechar a tela não perde nada.
 */
const PERGUNTAR_A_CADA = 5000

function situacao(a) {
  if (a.status === 'SUSPENSA') return { label: 'Suspensa', tom: 'warn' }
  if (a.status === 'CANCELADA') return { label: 'Cancelada' }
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
  const { sucesso, erro: toastErro } = useToast()
  const [dados, setDados] = useState(null) // { assinatura, plano, pagamentos }
  const [gerando, setGerando] = useState(null)
  const [pix, setPix] = useState(null)
  const [pago, setPago] = useState(null) // validade nova, depois de confirmado

  const carregar = useCallback(async () => {
    const [a, p] = await Promise.all([
      supabase.from('vw_assinaturas').select('*').eq('user_id', profile.id).maybeSingle(),
      supabase.from('assinatura_pagamentos')
        .select('id,created_at,plano_nome,periodo,valor,status,pago_em,expira_em,valida_ate')
        .eq('user_id', profile.id).neq('status', 'ERRO').order('created_at', { ascending: false }).limit(24),
    ])
    if (a.error || p.error) toastErro(traduzErro(a.error || p.error))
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

  const aoPagar = useRef(null)
  useEffect(() => {
    aoPagar.current = (validaAte) => {
      setPago(validaAte ?? true)
      carregar()
      recarregar()
    }
  }, [carregar, recarregar])

  const pixId = pix && !pago ? pix.id : null
  useEffect(() => {
    if (!pixId) return undefined
    let vivo = true
    let t
    const perguntar = async () => {
      // em segundo plano (no app do banco) não gasta rede; na volta, pergunta
      const r = document.hidden ? null : await verificarPix(pixId).catch(() => null)
      if (!vivo) return
      if (r?.status === 'PAGO') return aoPagar.current(r.valida_ate)
      t = setTimeout(perguntar, PERGUNTAR_A_CADA)
    }
    const voltou = () => {
      if (document.hidden) return
      clearTimeout(t)
      t = setTimeout(perguntar, 300)
    }
    t = setTimeout(perguntar, PERGUNTAR_A_CADA)
    document.addEventListener('visibilitychange', voltou)
    return () => {
      vivo = false
      clearTimeout(t)
      document.removeEventListener('visibilitychange', voltou)
    }
  }, [pixId])

  async function pagar(periodo) {
    setGerando(periodo)
    try {
      setPago(null)
      setPix(await gerarPix(periodo))
      carregar()
    } catch (e) {
      toastErro(e.message)
    }
    setGerando(null)
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(pix.copia_cola)
      sucesso('Código Pix copiado.')
    } catch {
      toastErro('Não consegui copiar — selecione o código e copie.')
    }
  }

  if (!dados) return <div className="page"><Loading texto="Carregando sua assinatura…" altura={320} /></div>
  const { assinatura: a, plano, pagamentos } = dados

  if (!a) {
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

  const s = situacao(a)
  const dias = diasParaVencer(a.valida_ate)
  const motivo = impedimento(a, plano)
  const economia = plano?.valor_mensal > 0 && plano?.valor_anual > 0 ? plano.valor_mensal * 12 - plano.valor_anual : 0

  return (
    <div className="page">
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

      {motivo ? <Alert tom="info" icon={CreditCard}>{motivo}</Alert> : (
        <Card>
          <CardHead title="Pagar com Pix" subtitle={dias < 0 ? 'O novo período começa hoje' : 'O novo período soma ao que ainda falta'} />
          <div className="card-body grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))' }}>
            {['MENSAL', 'ANUAL'].map((p) => {
              const valor = p === 'MENSAL' ? plano.valor_mensal : plano.valor_anual
              if (!(valor > 0)) return null
              return (
                <Card key={p} className="card-pad col" style={{ gap: 8 }}>
                  <div className="small dim">{PERIODO[p]}</div>
                  <b style={{ fontSize: '1.4rem' }}>{moeda(valor)}</b>
                  <div className="small dim">
                    {p === 'MENSAL' ? 'Mais 1 mês' : economia > 0 ? `Mais 1 ano · economia de ${moeda(economia)}` : 'Mais 1 ano'}
                  </div>
                  <Button variant="primary" icon={QrCode} loading={gerando === p} disabled={Boolean(gerando)} onClick={() => pagar(p)}>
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
              <thead><tr><th>Data</th><th>Plano</th><th>Valor</th><th>Situação</th></tr></thead>
              <tbody>
                {pagamentos.map((p) => {
                  const st = situacaoPagamento(p)
                  return (
                    <tr key={p.id}>
                      <td data-label="Data">{dataHora(p.pago_em ?? p.created_at)}</td>
                      <td data-label="Plano">{p.plano_nome} · {PERIODO[p.periodo].toLowerCase()}</td>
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

      <Modal
        open={Boolean(pix)}
        onClose={() => setPix(null)}
        title={pago ? 'Pagamento confirmado' : 'Pague com Pix'}
        subtitle={pix && `Plano ${pix.plano} · ${PERIODO[pix.periodo].toLowerCase()} · ${moeda(pix.valor)}`}
        largura={440}
        footer={
          <>
            <Button variant={pago ? 'primary' : 'ghost'} onClick={() => setPix(null)}>Fechar</Button>
            {!pago && <Button variant="primary" icon={Copy} onClick={copiar}>Copiar código</Button>}
          </>
        }
      >
        {pix && (
          <div className="modal-body col" style={{ gap: 14, alignItems: 'center', textAlign: 'center' }}>
            {pago ? (
              <>
                <CheckCircle2 size={56} style={{ color: 'var(--ok, #1f9d55)' }} />
                <p role="status">
                  Recebemos o seu pagamento. Obrigado!
                  {typeof pago === 'string' && <><br />Sua assinatura vale até <b>{fmtData(pago)}</b>.</>}
                </p>
              </>
            ) : (
              <>
                {pix.qr_base64 && (
                  <img
                    src={`data:image/png;base64,${pix.qr_base64}`}
                    alt="QR Code do Pix"
                    style={{ width: 'min(240px, 100%)', background: '#fff', padding: 10, borderRadius: 12 }}
                  />
                )}
                <p className="small">No app do seu banco, escolha <b>Pix</b> e leia o QR Code, ou use o <b>Pix copia e cola</b>.</p>
                <textarea
                  className="input small" readOnly rows={3} value={pix.copia_cola} aria-label="Código Pix copia e cola"
                  onFocus={(e) => e.target.select()} style={{ width: '100%', resize: 'none', wordBreak: 'break-all' }}
                />
                <p className="small dim" role="status">
                  Aguardando o pagamento… A confirmação aparece aqui sozinha.
                  {pix.expira_em && <><br />Este Pix vale até {dataHora(pix.expira_em)}.</>}
                </p>
              </>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
