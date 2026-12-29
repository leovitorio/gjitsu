import { TIPO_TREINO_MAP } from '../lib/constants'
import { duracao, hora } from '../lib/format'

/*
 * O card de um treino, o mesmo em Horários e no Calendário.
 *
 * A hora de início é o que se procura na grade, então ela é a maior coisa do
 * card; o resto desce em ordem de uso. Com `onClick` o card inteiro é um botão.
 *
 *   tipo    KIMONO | NOGI, ou null quando as unidades têm tipos diferentes
 *   linhas  [{ icon, texto, title }] — unidade, professor, nível…
 *   tags    [{ texto, tom }] — só o que foge do comum
 *   acoes   botões do canto (editar/remover)
 */
const minutos = (t) => {
  const [h, m] = String(t ?? '0:0').split(':').map(Number)
  return h * 60 + (m || 0)
}

export default function TreinoCard({ inicio, fim, tipo, linhas = [], tags = [], acoes, agora, onClick, children }) {
  const Tag = onClick ? 'button' : 'div'
  const min = minutos(fim) - minutos(inicio)

  return (
    <Tag
      {...(onClick ? { type: 'button', onClick } : {})}
      className={`treino${agora ? ' agora' : ''}${onClick ? ' treino-botao' : ''}`}
    >
      <span className="treino-topo">
        <span className="treino-hora">
          <b>{hora(inicio)}</b>
          <span>até {hora(fim)}{min > 0 ? ` · ${duracao(min)}` : ''}</span>
        </span>
        {acoes && <span className="treino-acoes">{acoes}</span>}
      </span>

      <span className="treino-tags">
        {agora && <span className="treino-tag tom-agora">Agora</span>}
        <span className={`treino-tag tipo-${tipo ?? 'MISTO'}`}>
          <i />{tipo ? TIPO_TREINO_MAP[tipo]?.label ?? tipo : 'Kimono e No-Gi'}
        </span>
        {tags.map((t) => (
          <span key={t.texto} className={`treino-tag${t.tom ? ` tom-${t.tom}` : ''}`}>{t.texto}</span>
        ))}
      </span>

      {linhas.length > 0 && (
        <span className="treino-linhas">
          {linhas.map(({ icon: Icon, texto, title }) => (
            <span key={texto} title={title ?? texto}>
              <Icon size={13} /><span className="truncate">{texto}</span>
            </span>
          ))}
        </span>
      )}

      {children && <span className="treino-pe">{children}</span>}
    </Tag>
  )
}

/** O cabeçalho do dia: com a data (Calendário) ou só o nome (Horários). */
export function DiaCab({ label, numero, total }) {
  return (
    <div className="grade-cab">
      {numero && <span className="grade-num">{numero}</span>}
      <span className="grade-dia">
        <b>{label}</b>
        {total > 0 && <span>{total} {total === 1 ? 'treino' : 'treinos'}</span>}
      </span>
    </div>
  )
}
