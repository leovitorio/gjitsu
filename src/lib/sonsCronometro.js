import { useCallback, useEffect, useMemo, useRef } from 'react'

/*
 * Os sons do cronômetro: campainha dupla para COMEÇAR, alarme para ACABAR.
 *
 * Os dois são SINTETIZADOS na hora, pela Web Audio. Nenhum arquivo: um mp3
 * teria de ser baixado e cacheado, e no meio do treino — ginásio sem rede,
 * celular no modo avião — simplesmente não tocaria.
 *
 * Eles são de famílias opostas de propósito. O início é metal ressonante, que
 * canta; o fim é um bipe eletrônico grave e quadrado, que corta. No meio do
 * rola, de olhos no parceiro, quem distingue "vai" de "acabou" é o ouvido, não
 * a tela — e dois metais parecidos arruinariam isso.
 *
 * Cada som é uma função `tocar(ctx, t0, reg, v)`:
 *   ctx — o AudioContext;
 *   t0  — o INSTANTE no relógio do áudio em que ele deve soar. É isto que
 *         permite agendar a fase inteira de uma vez: o navegador estrangula
 *         timers em aba de segundo plano, mas o relógio do áudio segue firme;
 *   reg — registra o nó criado, para que uma pausa consiga silenciá-lo antes
 *         da hora;
 *   v   — multiplicador de volume (o fim do treino repete o som mais baixo).
 */

/* ----------------------------- primitivas ------------------------------- */

/** Envelope com ataque e queda exponenciais: sem ele, o corte seco vira clique. */
function envelope(ctx, t0, dur, vol, ataque = 0.012) {
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t0)
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t0 + ataque)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)
  return g
}

/** Um tom. */
function tom(ctx, t0, reg, { freq, dur = 0.2, tipo = 'sine', vol = 0.3, ataque }) {
  const osc = ctx.createOscillator()
  osc.type = tipo
  osc.frequency.setValueAtTime(freq, t0)

  const g = envelope(ctx, t0, dur, vol, ataque)
  osc.connect(g).connect(ctx.destination)
  osc.start(t0)
  osc.stop(t0 + dur + 0.03)
  reg(osc)
}

/** Ruído filtrado: é o que dá o "tsss" da batida da campainha. */
function ruido(ctx, t0, reg, { dur = 0.2, vol = 0.3, freq = 1400, q = 0.8 }) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate)
  const dados = buffer.getChannelData(0)
  for (let i = 0; i < dados.length; i++) {
    dados[i] = (Math.random() * 2 - 1) * (1 - i / dados.length)
  }

  const src = ctx.createBufferSource()
  src.buffer = buffer

  const filtro = ctx.createBiquadFilter()
  filtro.type = 'bandpass'
  filtro.frequency.setValueAtTime(freq, t0)
  filtro.Q.setValueAtTime(q, t0)

  const g = ctx.createGain()
  g.gain.setValueAtTime(Math.max(0.0002, vol), t0)
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur)

  src.connect(filtro).connect(g).connect(ctx.destination)
  src.start(t0)
  reg(src)
}

/*
 * Metal batido.
 *
 * Um oscilador só soaria como bipe. Metal tem parciais que NÃO são múltiplos
 * exatos do fundamental (é isso que separa um sino de uma nota) e um
 * decaimento desigual: as agudas morrem primeiro. A desafinação leve por
 * parcial produz o batimento que é o "cantar" do metal depois da pancada.
 */
const SINO = [
  { r: 1, g: 1, d: 1.6 },
  { r: 2.76, g: 0.5, d: 1.1 },
  { r: 5.4, g: 0.28, d: 0.7 },
  { r: 8.9, g: 0.14, d: 0.4 },
]

function badalada(ctx, t0, reg, { base, vol }) {
  for (const p of SINO) {
    const osc = ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(base * p.r * (1 + (p.r % 0.37) * 0.004), t0)

    const g = envelope(ctx, t0, p.d, vol * p.g, 0.008)
    osc.connect(g).connect(ctx.destination)
    osc.start(t0)
    osc.stop(t0 + p.d + 0.05)
    reg(osc)
  }

  ruido(ctx, t0, reg, { dur: 0.08, vol: vol * 0.5, freq: 3600 })
}

/* -------------------------------- sons ---------------------------------- */

/** Início do round: dois toques de sino, em seguida. */
export const SOM_INICIO = {
  nome: 'Campainha dupla',
  tocar: (ctx, t0, reg, v = 1) => {
    badalada(ctx, t0, reg, { base: 880, vol: 0.3 * v })
    badalada(ctx, t0 + 0.22, reg, { base: 880, vol: 0.26 * v })
  },
}

/** Fim do round: duas notas graves alternadas, três vezes. */
export const SOM_FIM = {
  nome: 'Alarme',
  tocar: (ctx, t0, reg, v = 1) => {
    for (let i = 0; i < 3; i++) {
      tom(ctx, t0 + i * 0.3, reg, { freq: 320, dur: 0.14, tipo: 'square', vol: 0.2 * v })
      tom(ctx, t0 + i * 0.3 + 0.15, reg, { freq: 240, dur: 0.14, tipo: 'square', vol: 0.2 * v })
    }
  },
}

/* ------------------------------ o motor --------------------------------- */
/*
 * O AudioContext só nasce no primeiro gesto do usuário: navegador nenhum deixa
 * uma página tocar som sem isso.
 */
export function useSons(ligado) {
  const ctxRef = useRef(null)
  const pendentesRef = useRef([])

  const contexto = useCallback(() => {
    if (!ctxRef.current) {
      const AC = window.AudioContext || window.webkitAudioContext
      if (!AC) return null
      // iPhone: sem isto a chave de silencioso emudece o cronômetro inteiro
      // (Safari 17+; nos anteriores a propriedade não existe e nada muda)
      try { if (navigator.audioSession) navigator.audioSession.type = 'playback' } catch { /* ignora */ }
      ctxRef.current = new AC()
    }
    // 'suspended', ou 'interrupted' no iOS (ligação, app em segundo plano)
    if (ctxRef.current.state !== 'running') ctxRef.current.resume()?.catch?.(() => {})
    return ctxRef.current
  }, [])

  // o iOS suspende o áudio quando o app sai de vista; na volta, retoma — sem
  // isto os bipes da contagem seguinte não tocariam
  useEffect(() => {
    const voltar = () => {
      const ctx = ctxRef.current
      if (document.visibilityState === 'visible' && ctx && ctx.state !== 'running') {
        ctx.resume()?.catch?.(() => {})
      }
    }
    document.addEventListener('visibilitychange', voltar)
    return () => document.removeEventListener('visibilitychange', voltar)
  }, [])

  const registrar = useCallback((no) => {
    pendentesRef.current.push(no)
    no.onended = () => {
      pendentesRef.current = pendentesRef.current.filter((o) => o !== no)
    }
  }, [])

  /** Um som, agora ou daqui a `atraso` segundos. */
  const tocar = useCallback(
    (def, atraso = 0, volume = 1) => {
      if (!ligado || !def) return
      const ctx = contexto()
      if (!ctx) return
      def.tocar(ctx, ctx.currentTime + Math.max(0, atraso), registrar, volume)
    },
    [contexto, ligado, registrar],
  )

  /** Um tom solto — é o que a contagem regressiva usa. */
  const tomSolto = useCallback(
    (freq, dur, { atraso = 0, volume = 0.3, tipo = 'sine' } = {}) => {
      if (!ligado) return
      const ctx = contexto()
      if (!ctx) return
      tom(ctx, ctx.currentTime + Math.max(0, atraso), registrar, { freq, dur, vol: volume, tipo })
    },
    [contexto, ligado, registrar],
  )

  /** Silencia o que ainda não tocou (pausa, pulo, zerar). */
  const cancelar = useCallback(() => {
    for (const no of pendentesRef.current) {
      try { no.stop() } catch { /* já terminou */ }
    }
    pendentesRef.current = []
  }, [])

  const vibrar = useCallback((padrao) => {
    if (ligado && navigator.vibrate) navigator.vibrate(padrao)
  }, [ligado])

  /*
   * O objeto é memorizado de propósito. Ele entra nas dependências de quase
   * todo useCallback da tela — recriado a cada render, derrubaria e remontaria
   * o intervalo do cronômetro dez vezes por segundo.
   */
  return useMemo(() => ({
    /** desperta o áudio no gesto do usuário (exigência dos navegadores) */
    despertar: contexto,
    cancelar,
    vibrar,
    tocar,
    /** contagem para COMEÇAR: agudo e curto */
    bip: (atraso) => tomSolto(880, 0.14, { atraso }),
    /*
     * Contagem para ACABAR (os últimos 5 segundos do round). Timbre diferente
     * do bip de largada de propósito: no meio do rola, de olhos no parceiro,
     * é o ouvido que precisa distinguir "vai começar" de "está acabando".
     */
    tique: (atraso) => tomSolto(587, 0.1, { atraso, volume: 0.24, tipo: 'square' }),
  }), [contexto, cancelar, vibrar, tocar, tomSolto])
}
