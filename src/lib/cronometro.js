/*
 * O treino do cronômetro que sobrevive a fechar o app ou recarregar a página.
 *
 * O que se guarda não é um tempo correndo, é um PONTO: a fase, o round e o
 * INSTANTE em que a fase termina. Com isso e a configuração, dá para saber em
 * que pé o treino está a qualquer momento — nada precisa ficar rodando.
 */
export const PARADO = 'PARADO'
export const PREPARO = 'PREPARO'
export const ROUND = 'ROUND'
export const DESCANSO = 'DESCANSO'
export const FIM = 'FIM'

const CHAVE = 'gjiu.cronometro.treino'
const MINUTO = 60 * 1000
// quem reabre pouco depois ainda vê que o treino acabou; no dia seguinte, não
const VALE_FIM = 30 * MINUTO
// pausa esquecida de ontem não volta
const VALE_PAUSA = 12 * 60 * MINUTO

/** A fase depois desta, começando em `desde`. */
export function seguinte({ fase, round }, cfg, desde) {
  const ate = (seg) => desde + seg * 1000
  if (fase === PREPARO || fase === DESCANSO) return { fase: ROUND, round, fim: ate(cfg.round) }
  if (round >= cfg.rounds) return { fase: FIM, round, fim: desde }
  // sem descanso configurado entra uma preparação curta: todo round começa
  // com a contagem de 3 segundos
  return cfg.descanso > 0
    ? { fase: DESCANSO, round: round + 1, fim: ate(cfg.descanso) }
    : { fase: PREPARO, round: round + 1, fim: ate(3) }
}

/** Avança pelas fases que já passaram, até a que vale em `agora`. */
export function alcancar(estado, cfg, agora) {
  let e = estado
  while (e.fase !== FIM && e.fim <= agora) e = seguinte(e, cfg, e.fim)
  return e
}

export function guardarTreino(treino) {
  try { localStorage.setItem(CHAVE, JSON.stringify({ ...treino, em: Date.now() })) } catch { /* navegação privada */ }
}

export function esquecerTreino() {
  try { localStorage.removeItem(CHAVE) } catch { /* idem */ }
}

/** O treino em andamento, já no ponto de agora; null quando não há. */
export function lerTreino(agora = Date.now()) {
  try {
    const t = JSON.parse(localStorage.getItem(CHAVE) || 'null')
    const c = t?.cfg
    if (!t || ![PREPARO, ROUND, DESCANSO, FIM].includes(t.fase)
        || ![t.round, t.fim, c?.rounds, c?.round, c?.descanso, c?.preparo].every(Number.isFinite)) return null

    if (t.pausado) return agora - t.em < VALE_PAUSA && Number.isFinite(t.congelado) ? t : null

    const e = alcancar({ fase: t.fase, round: t.round, fim: t.fim }, c, agora)
    if (e.fase === FIM && agora - e.fim > VALE_FIM) return null
    return { ...e, cfg: c, pausado: false }
  } catch {
    return null
  }
}
