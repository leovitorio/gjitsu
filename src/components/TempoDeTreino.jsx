import { useEffect, useMemo, useState } from 'react'
import { Clock, Timer } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { ETAPAS_TREINO, ETAPA_TREINO_MAP } from '../lib/constants'
import { data, duracao, numero } from '../lib/format'
import { Badge, Card, Empty, Loading } from './ui'

/**
 * Quanto tempo a pessoa treinou, e em quê.
 *
 * Cada check-in copia para `presenca_tecnicas` o que estava planejado naquela
 * aula — técnica por técnica, com o tempo. Aqui isso vira o somatório.
 *
 * Serve aos dois lados: o mestre olhando o aluno antes de graduar, e a própria
 * pessoa acompanhando a preparação para a próxima faixa. Quem dirige a academia
 * também treina, então também tem extrato.
 */
export default function TempoDeTreino({ alunoId, academiaId, ultimaGrad, titulo = 'Tempo de treino apurado' }) {
  const { erro: toastErro } = useToast()
  const [periodo, setPeriodo] = useState('desde')
  const [linhas, setLinhas] = useState(null)
  // o detalhe por técnica fica recolhido: aberto, ele empurra o resto da tela
  const [detalhado, setDetalhado] = useState(false)

  // sem graduação anterior não há o que recortar: o período é a vida toda
  const desde = ultimaGrad && periodo === 'desde' ? ultimaGrad : null

  useEffect(() => {
    let vivo = true
    setLinhas(null)

    supabase
      .rpc('tempo_treino', { p_aluno: alunoId, p_academia: academiaId ?? null, p_desde: desde })
      .then(({ data: apurado, error }) => {
        if (!vivo) return
        if (error) toastErro(traduzErro(error))
        setLinhas(apurado ?? [])
      })

    return () => { vivo = false }
  }, [alunoId, academiaId, desde, toastErro])

  const porEtapa = useMemo(() => {
    const soma = {}
    for (const l of linhas ?? []) soma[l.etapa] = (soma[l.etapa] ?? 0) + Number(l.minutos || 0)
    return soma
  }, [linhas])

  const total = Object.values(porEtapa).reduce((a, b) => a + b, 0)

  return (
    <Card className="card-pad col" style={{ gap: 12 }}>
      <div className="col" style={{ gap: 4 }}>
        <div className="row-tight" style={{ gap: 6, fontWeight: 570 }}>
          <Timer size={15} /> {titulo}
        </div>
        <div className="small dim">
          Somado dos check-ins, atividade por atividade, conforme o planejamento de cada aula.
        </div>

        {/* o recorte de período é um link, e não um Segmented: dentro do modal
            ele ficaria idêntico às abas logo acima, competindo com elas */}
        {ultimaGrad && (
          <button
            className="link-btn small"
            style={{ alignSelf: 'flex-start', marginTop: 2 }}
            onClick={() => setPeriodo((p) => (p === 'desde' ? 'tudo' : 'desde'))}
          >
            {periodo === 'desde'
              ? `Desde a última faixa (${data(ultimaGrad)}) · ver o histórico todo`
              : 'Histórico todo · ver só desde a última faixa'}
          </button>
        )}
      </div>

      {linhas === null ? (
        <Loading altura={90} texto="Somando os treinos…" />
      ) : total === 0 ? (
        <Empty icon={Timer} title="Sem tempo apurado">
          {desde
            ? `Nenhum treino planejado registrado desde ${data(desde)}.`
            : 'A apuração começa no primeiro check-in numa aula que tem planejamento.'}
        </Empty>
      ) : (
        <>
          <div className="row-tight" style={{ gap: 6 }}>
            <Badge tom="ok"><Clock size={11} /> {duracao(total)} no total</Badge>
            {ETAPAS_TREINO.map((e) =>
              porEtapa[e.valor] ? (
                <Badge key={e.valor} tom={e.tom}>
                  {e.label} {duracao(porEtapa[e.valor])}
                </Badge>
              ) : null,
            )}
          </div>

          {/* a mesma barra do planejamento, agora com o realizado */}
          <div className="plano-barra" title={`${total} min no total`}>
            {ETAPAS_TREINO.map((e) =>
              porEtapa[e.valor] ? (
                <span
                  key={e.valor}
                  style={{ width: `${(porEtapa[e.valor] / total) * 100}%`, background: e.cor }}
                  title={`${e.label}: ${duracao(porEtapa[e.valor])}`}
                />
              ) : null,
            )}
          </div>

          <button
            className="link-btn small"
            style={{ alignSelf: 'flex-start' }}
            onClick={() => setDetalhado((v) => !v)}
          >
            {detalhado ? 'Ocultar' : 'Ver'} o tempo por técnica ({numero(linhas.length)})
          </button>

          {detalhado && (
            <div className="list" style={{ maxHeight: 260, overflowY: 'auto' }}>
              {linhas.map((l) => (
                <div className="list-item" key={`${l.etapa}-${l.tecnica_id ?? l.tecnica}`}>
                  <span className="plano-ponto" style={{ background: ETAPA_TREINO_MAP[l.etapa]?.cor }} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="truncate">{l.tecnica}</div>
                    <div className="small dim truncate">
                      {ETAPA_TREINO_MAP[l.etapa]?.label ?? l.etapa} · {numero(l.vezes)} treino(s) ·
                      último em {data(l.ultimo_dia)}
                    </div>
                  </div>
                  <b>{duracao(l.minutos)}</b>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  )
}
