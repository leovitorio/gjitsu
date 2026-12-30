import { useCallback, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { FAIXA_MAP } from '../lib/constants'
import { data as fmtData, numero } from '../lib/format'
import { Badge, Belt, Loading, Progress } from './ui'

/*
 * O quanto falta para o próximo passo da matriz de graduação.
 *
 * `linha` é uma linha de public.progresso_graduacao. É só medida: quem gradua
 * é o mestre, e ele pode graduar antes — "pronto" é um sinal, não uma regra.
 */

/** 'AZUL', 0 → 'Faixa azul' · 'AZUL', 3 → '3º grau da azul' */
export function rotuloPasso(faixa, grau) {
  const nome = (FAIXA_MAP[faixa]?.label ?? faixa ?? '').toLowerCase()
  return Number(grau) === 0 ? `Faixa ${nome}` : `${grau}º grau da ${nome}`
}

export function ProgressoGraduacao({ linha }) {
  if (!linha) return null

  if (!linha.prox_faixa) {
    return <div className="small dim">Sem próximo passo por grau nesta faixa.</div>
  }

  const tempo = linha.tipo === 'TEMPO'
  const unidade = tempo ? 'meses' : 'check-ins'
  const falta = linha.requisito != null ? Math.max(0, linha.requisito - linha.feito) : null
  const referencia = linha.ultima_graduacao
    ? `desde a graduação de ${fmtData(linha.ultima_graduacao)}`
    : `desde a entrada na academia (${fmtData(linha.desde)})`

  return (
    <div className="col" style={{ gap: 6, minWidth: 0 }}>
      <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="small">Próximo:</span>
        <Belt faixa={linha.prox_faixa} graus={linha.prox_grau} comTexto={false} />
        <b className="small">{rotuloPasso(linha.prox_faixa, linha.prox_grau)}</b>
        {linha.apto && <Badge tom="ok">Pronto para graduar</Badge>}
      </div>

      {linha.tipo ? (
        <>
          <Progress valor={linha.feito} max={linha.requisito || 1} />
          <div className="small dim">
            {numero(linha.feito)} de {numero(linha.requisito)} {unidade} {referencia}
            {falta > 0 ? ` · faltam ${numero(falta)}` : ''}
          </div>
        </>
      ) : (
        <div className="small dim">
          A matriz da academia ainda não tem requisito para este passo · {numero(linha.checkins)} check-ins{' '}
          {referencia}
        </div>
      )}
    </div>
  )
}

/**
 * Busca e mostra o progresso de UMA pessoa. `vazio` é o que aparece quando
 * não há linha (a pessoa não participa da academia, ou o schema é antigo).
 */
export function ProgressoDoAluno({ academiaId, alunoId, vazio = null }) {
  const [linha, setLinha] = useState(undefined)

  const buscar = useCallback(async (vale) => {
    if (!academiaId || !alunoId) return setLinha(null)
    const { data, error } = await supabase.rpc('progresso_graduacao', { p_academia: academiaId, p_aluno: alunoId })
    if (vale({ error })) setLinha(error ? null : data?.[0] ?? null)
  }, [academiaId, alunoId])
  const mostrar = useCallback(() => setLinha(undefined), [])
  useCarga(buscar, ['presencas', 'graduacoes', 'graduacao_matriz', 'academia_membros'], mostrar)

  if (linha === undefined) return <Loading texto="Calculando o progresso…" altura={70} />
  if (!linha) return vazio
  return <ProgressoGraduacao linha={linha} />
}
