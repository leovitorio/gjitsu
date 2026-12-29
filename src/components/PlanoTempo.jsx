import { ETAPA_TREINO_MAP } from '../lib/constants'

/*
 * Peças visuais do planejamento compartilhadas entre telas: o editor
 * (Planejamento) e a leitura da semana (Calendário) desenham a mesma barra.
 */

export const DESCANSO = { label: 'Descanso', cor: '#64748b' }

const somar = (itens) => (itens ?? []).reduce((s, i) => s + (Number(i.minutos) || 0), 0)

/**
 * Barra do tempo: uma faixa por item, NA ORDEM da aula — é a linha do tempo
 * vista de cima, e não um resumo agrupado por etapa.
 */
export function BarraTempo({ duracao, itens }) {
  const lista = itens ?? []
  const total = somar(lista)
  // estourando, a régua passa a ser o próprio total: as faixas continuam
  // proporcionais e o trilho vermelho mostra que passou do horário
  const base = Math.max(duracao || 0, total, 1)
  const estourou = duracao > 0 && total > duracao

  return (
    <div className={`plano-barra${estourou ? ' estourou' : ''}`} title={`${total} de ${duracao} min`}>
      {lista.map((item, i) => {
        const min = Number(item.minutos) || 0
        if (!min) return null
        const info = item.descanso ? DESCANSO : ETAPA_TREINO_MAP[item.etapa]
        return (
          <span
            key={item.chave ?? i}
            style={{ width: `${(min / base) * 100}%`, background: info?.cor ?? DESCANSO.cor }}
            title={`${info?.label ?? 'Item'}: ${min} min`}
          />
        )
      })}
    </div>
  )
}
