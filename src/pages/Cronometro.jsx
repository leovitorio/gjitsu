import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Bell,
  LogIn,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { LogoMark } from '../components/Logo'
import { Badge, Button, Card, Input } from '../components/ui'
import { SOM_FIM, SOM_INICIO, useSons } from '../lib/sonsCronometro'
import {
  DESCANSO,
  FIM,
  PARADO,
  PREPARO,
  ROUND,
  alcancar,
  esquecerTreino,
  guardarTreino,
  lerTreino,
  seguinte,
} from '../lib/cronometro'

/*
 * Cronômetro de treino: rounds, descanso e a contagem de 3 segundos.
 *
 * Quatro decisões sustentam o resto do arquivo:
 *
 * 1) O TEMPO VEM DO RELÓGIO, não da soma de ticks. Subtrair 100ms a cada
 *    intervalo acumula erro e para de contar quando o navegador adormece a
 *    aba. Guardamos o INSTANTE do fim da fase e perguntamos ao relógio quanto
 *    falta — errado nunca fica, no máximo desenha um pouco depois.
 *
 * 2) O SOM É AGENDADO, não tocado no tique. Em aba de segundo plano o
 *    navegador estrangula timers para ~1 por segundo: os três bipes sairiam
 *    tortos ou nem sairiam. Ao entrar numa fase, todos os sons dela já são
 *    marcados no relógio do Web Audio, que roda no áudio e ignora isso.
 *    Pausar cancela o que estava agendado; continuar reagenda o que sobrou.
 *
 * 3) A CONTAGEM DE 3 SEGUNDOS NÃO ROUBA TEMPO DO DESCANSO: ela são os três
 *    últimos segundos do próprio descanso. Só quando não há descanso entra
 *    uma preparação curta, para que todo round comece contado.
 *
 * 4) O TREINO CONTINUA com o app fechado ou a página recarregada: o ponto em
 *    que ele está fica guardado (lib/cronometro.js) e, na volta, a tela pula
 *    para onde o relógio mandar. O que não dá é tocar som com o app fechado.
 */

const FASES = {
  [PARADO]: { label: 'Pronto', cor: '#a1a1aa' },
  [PREPARO]: { label: 'Preparar', cor: '#f59e0b' },
  [ROUND]: { label: 'Round', cor: '#e5342a' },
  [DESCANSO]: { label: 'Descanso', cor: '#22c55e' },
  [FIM]: { label: 'Treino concluído', cor: '#22c55e' },
}

const PADRAO = { rounds: 5, round: 300, descanso: 60, preparo: 10 }

const PRESETS = [
  // sem descanso: entre um round e outro entra só a contagem de 3 segundos,
  // pela regra de que nenhum round começa sem ser contado
  { label: '5 × 2min · direto', v: { rounds: 5, round: 120, descanso: 0, preparo: 10 } },
  { label: '5 × 5min · 1min', v: { rounds: 5, round: 300, descanso: 60, preparo: 10 } },
  { label: '6 × 6min · 1min', v: { rounds: 6, round: 360, descanso: 60, preparo: 10 } },
  { label: '10 × 3min · 30s', v: { rounds: 10, round: 180, descanso: 30, preparo: 10 } },
  { label: '8 × 1min · 15s', v: { rounds: 8, round: 60, descanso: 15, preparo: 5 } },
]

const CHAVE = 'gjiu.cronometro'
const CHAVE_SOM = 'gjiu.cronometro.som'

/** 95 → "01:35" */
function relogio(seg) {
  const s = Math.max(0, Math.ceil(seg))
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/* --------------------------- Janela flutuante --------------------------- */
/*
 * Duas APIs para a mesma coisa: a padrão (requestPictureInPicture) e a do
 * Safari (webkitSetPresentationMode) — que é a que o iPhone tem de fato.
 * Estas três funções escondem a diferença do resto da tela.
 */
const emPiP = (v) =>
  Boolean(document.pictureInPictureElement) || v?.webkitPresentationMode === 'picture-in-picture'

function abrirPiP(v) {
  if (!v) return
  if (v.requestPictureInPicture && document.pictureInPictureEnabled) {
    v.requestPictureInPicture().catch(() => { /* recusado: a tela normal segue */ })
  } else if (v.webkitSupportsPresentationMode?.('picture-in-picture')) {
    try { v.webkitSetPresentationMode('picture-in-picture') } catch { /* idem */ }
  }
}

function fecharPiP(v) {
  if (document.pictureInPictureElement) {
    document.exitPictureInPicture().catch(() => {})
  } else if (v?.webkitPresentationMode === 'picture-in-picture') {
    try { v.webkitSetPresentationMode('inline') } catch { /* já fechou */ }
  }
}

export default function Cronometro() {
  // esta tela é pública: quem não está logado a recebe SEM o Layout, e por
  // isso sem menu e sem volta. É o que a faixa do topo resolve.
  const { autenticado } = useAuth()

  // o treino que ficou em andamento da última vez, já no ponto de agora
  const [salvo] = useState(() => lerTreino())

  const [cfg, setCfg] = useState(() => {
    if (salvo) return salvo.cfg
    try {
      return { ...PADRAO, ...JSON.parse(localStorage.getItem(CHAVE) || '{}') }
    } catch {
      return PADRAO
    }
  })
  const [som, setSom] = useState(() => {
    try { return localStorage.getItem(CHAVE_SOM) !== 'nao' } catch { return true }
  })
  const [fase, setFase] = useState(salvo?.fase ?? PARADO)
  const [round, setRound] = useState(salvo?.round ?? 1)
  const [restante, setRestante] = useState(() => {
    if (!salvo) return cfg.round
    if (salvo.pausado) return salvo.congelado
    return Math.max(0, (salvo.fim - Date.now()) / 1000)
  })
  const [pausado, setPausado] = useState(salvo?.pausado ?? false)
  const [flutuando, setFlutuando] = useState(false)

  const sons = useSons(som)

  /*
   * O fim do TREINO repete o alarme três vezes, cada uma mais baixa — é o eco
   * que diz "acabou de vez", sem precisar de um som à parte.
   */
  const tocarFim = useCallback(
    (atraso = 0, triplo = false) => {
      sons.tocar(SOM_FIM, atraso)
      if (triplo) {
        sons.tocar(SOM_FIM, atraso + 0.8, 0.82)
        sons.tocar(SOM_FIM, atraso + 1.6, 0.66)
      }
    },
    [sons],
  )

  // o instante em que a fase corrente termina; é dele que sai o `restante`
  const fimRef = useRef(salvo?.fim ?? 0)
  // quanto sobrava quando pausou, para retomar de onde parou
  const congeladoRef = useRef(salvo?.congelado ?? 0)
  const faseRef = useRef(salvo?.fase ?? PARADO)
  const roundRef = useRef(salvo?.round ?? 1)
  // página recarregada: o navegador só libera o áudio depois de um toque
  const somPresoRef = useRef(false)
  // a próxima transição veio do botão Pular, não do relógio
  const puloRef = useRef(false)
  const travaTelaRef = useRef(null)
  const canvasRef = useRef(null)
  const videoRef = useRef(null)

  useEffect(() => {
    localStorage.setItem(CHAVE, JSON.stringify(cfg))
  }, [cfg])

  useEffect(() => {
    try { localStorage.setItem(CHAVE_SOM, som ? 'sim' : 'nao') } catch { /* navegação privada */ }
  }, [som])

  const rodando = fase !== PARADO && fase !== FIM && !pausado

  /* --------------------- os sons de uma fase inteira -------------------- */
  /*
   * Marcados de uma vez, no começo da fase. `sobra` é quanto falta dela — no
   * início é a fase toda; ao retomar de uma pausa, é o pedaço que restou (e
   * aí os bipes que já passaram não voltam).
   */
  const agendarSons = useCallback(
    (daFase, sobra) => {
      // agendar com o áudio travado faria tudo soar atrasado quando ele abrisse
      if (somPresoRef.current) return
      if (daFase === PREPARO || daFase === DESCANSO) {
        for (const s of [3, 2, 1]) {
          if (sobra - s > 0.05) sons.bip(sobra - s)
        }
        sons.tocar(SOM_INICIO, sobra)
        return
      }

      if (daFase === ROUND) {
        // os cinco últimos segundos avisam que o round está acabando
        for (const s of [5, 4, 3, 2, 1]) {
          if (sobra - s > 0.05) sons.tique(sobra - s)
        }

        // no último round o encerramento já é o toque triplo: um único
        // toque aqui seria a primeira badalada soando duas vezes
        tocarFim(sobra, roundRef.current >= cfg.rounds)
      }
    },
    [cfg.rounds, sons, tocarFim],
  )

  /* --------------------- troca de fase, num lugar só -------------------- */
  /*
   * `limpar` é a diferença entre "a fase acabou sozinha" e "o usuário mexeu".
   *
   * Na troca NATURAL não se cancela nada: a largada do round está agendada
   * para exatamente este instante e, dependendo de quem chega primeiro — o
   * tique (a cada 100 ms) ou o relógio do áudio —, um cancelamento aqui a
   * abortaria no ato de começar. Era por isso que o alerta de início não
   * saía. Cancelar só faz sentido quando o usuário pausa, pula ou zera.
   */
  const irPara = useCallback(
    (e, { limpar = false } = {}) => {
      if (limpar) sons.cancelar()
      faseRef.current = e.fase
      roundRef.current = e.round
      fimRef.current = e.fim
      setFase(e.fase)
      setRound(e.round)
      guardarTreino({ ...e, cfg, pausado: false })

      const sobra = e.fase === FIM ? 0 : Math.max(0, (e.fim - Date.now()) / 1000)
      setRestante(sobra)
      if (e.fase !== FIM) agendarSons(e.fase, sobra)
    },
    [agendarSons, cfg, sons],
  )

  /*
   * O que vem depois da fase que zerou (a ordem está em lib/cronometro.js).
   *
   * Aqui não se toca som: ele já foi agendado quando a fase começou. O que
   * sobra é a vibração, que não dá para marcar no relógio do áudio.
   *
   * A fase nova começa no instante em que a anterior ACABOU, não no do tique:
   * com o celular bloqueado o tique pode vir minutos depois, e aí o treino
   * alcança o relógio em vez de recomeçar atrasado.
   */
  const avancar = useCallback(() => {
    const agora = Date.now()
    const atual = { fase: faseRef.current, round: roundRef.current, fim: fimRef.current }
    // pulou a fase: o som que estava marcado para o fim dela foi cancelado
    // junto, então o aviso da transição sai agora, na mão
    const pulou = puloRef.current
    puloRef.current = false

    const proxima = pulou ? seguinte(atual, cfg, agora) : alcancar(atual, cfg, agora)
    // passou mais de uma fase dormindo: o que estava agendado não vale mais
    const dormiu = !pulou && proxima.fim !== seguinte(atual, cfg, atual.fim).fim

    if (atual.fase === ROUND) {
      sons.vibrar([200, 80, 200])
      // no último round quem encerra é o toque triplo
      if (pulou) tocarFim(0, atual.round >= cfg.rounds)
    } else {
      sons.vibrar([90, 60, 220])
      if (pulou) sons.tocar(SOM_INICIO)
    }

    irPara(proxima, { limpar: dormiu })
  }, [cfg, irPara, sons, tocarFim])

  /*
   * Recarregar com treino em andamento: recarregamos nós. Dá no mesmo na tela,
   * mas o navegador só leva a liberação do áudio adiante quando é a página que
   * se recarrega — na recarga dele o som ficaria mudo até o próximo toque.
   *
   * F5 e Ctrl+R chegam aqui como tecla. O botão do navegador e o puxar da tela
   * não: quem os vê é o service worker (public/sw.js), que pergunta se
   * assumimos. A pergunta vai a todas as abas; só a que acabou de receber o
   * `beforeunload` é a que está sendo recarregada. E só em Chromium
   * (`userAgentData`), onde isto foi verificado.
   */
  const sonsRef = useRef(sons)
  useEffect(() => { sonsRef.current = sons }, [sons])
  const emTreino = fase !== PARADO && fase !== FIM
  useEffect(() => {
    if (!emTreino) return undefined
    let saindoEm = 0
    let indo = false
    const saindo = () => { saindoEm = Date.now() }
    const recarregarNos = () => {
      indo = true
      window.location.reload()
    }
    const recarregar = (e) => {
      const ctrlR = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r'
      const f5 = e.key === 'F5' && !e.ctrlKey
      if (e.shiftKey || e.altKey || !(f5 || ctrlR)) return
      e.preventDefault()
      if (!e.repeat) recarregarNos()
    }
    const responder = (e) => {
      if (e.data?.tipo !== 'gjiu:recarregando') return
      const assume = !indo && Date.now() - saindoEm < 3000 && !!navigator.userAgentData
        && sonsRef.current.despertar()?.state === 'running'
      e.ports[0]?.postMessage(assume)
      if (!assume) return
      indo = true
      // o navegador precisa antes largar a recarga dele, ou ignora a nossa
      setTimeout(recarregarNos, 150)
    }
    const sw = navigator.serviceWorker
    window.addEventListener('keydown', recarregar)
    window.addEventListener('beforeunload', saindo)
    sw?.addEventListener('message', responder)
    return () => {
      window.removeEventListener('keydown', recarregar)
      window.removeEventListener('beforeunload', saindo)
      sw?.removeEventListener('message', responder)
    }
  }, [emTreino])

  // quem nunca ativou as notificações ainda não tem o service worker
  useEffect(() => {
    if (!import.meta.env.PROD) return
    const base = import.meta.env.BASE_URL
    navigator.serviceWorker?.register(`${base}sw.js`, { scope: base }).catch(() => {})
  }, [])

  /* ------------------- voltar a um treino em andamento ------------------ */
  /*
   * A tela já nasce no ponto certo (ver `salvo`); falta o som. Pedimos o áudio
   * na hora, e quem responde é o próprio contexto, passando a `running`: vem
   * liberado quando foi o app que recarregou (ver acima) ou quando o
   * site tem o som permitido no navegador. Onde fica bloqueado, o primeiro toque
   * em qualquer lugar religa; na captura, para vir antes do botão tocado, e com
   * `touchend` porque o iPhone não gera `click` fora deles.
   */
  const agendarRef = useRef(agendarSons)
  useEffect(() => { agendarRef.current = agendarSons }, [agendarSons])
  const pausadoRef = useRef(pausado)
  useEffect(() => { pausadoRef.current = pausado }, [pausado])

  useEffect(() => {
    let ctx = null
    const religar = () => {
      soltar()
      somPresoRef.current = false
      sonsRef.current.despertar()
      sonsRef.current.cancelar()
      const f = faseRef.current
      if (f !== PARADO && f !== FIM && !pausadoRef.current) {
        agendarRef.current(f, Math.max(0, (fimRef.current - Date.now()) / 1000))
      }
    }
    const seLiberou = () => { if (ctx.state === 'running') religar() }
    const gestos = ['click', 'touchend', 'keydown']
    const soltar = () => {
      ctx?.removeEventListener('statechange', seLiberou)
      gestos.forEach((g) => window.removeEventListener(g, religar, true))
    }

    if (salvo && salvo.fase !== FIM) {
      somPresoRef.current = true
      gestos.forEach((g) => window.addEventListener(g, religar, true))
      ctx = sonsRef.current.despertar()
      ctx?.addEventListener('statechange', seLiberou)
      if (ctx) seLiberou()
    }
    return () => {
      soltar()
      // saiu da tela: sem isto, na volta cada aviso tocaria em dobro
      sonsRef.current.cancelar()
    }
  }, [salvo])

  /* ----------------------------- o tique -------------------------------- */
  useEffect(() => {
    if (!rodando) return

    const id = setInterval(() => {
      const falta = (fimRef.current - Date.now()) / 1000
      setRestante(Math.max(0, falta))
      if (falta <= 0) avancar()
    }, 100)

    return () => clearInterval(id)
  }, [rodando, avancar])

  /* ------------------------ janela flutuante ---------------------------- */
  /*
   * Picture-in-Picture por CANVAS + VIDEO, e não a janela de documento
   * (documentPictureInPicture): esta só existe no Chrome/Edge recentes,
   * enquanto o vídeo em PiP funciona também no Safari — inclusive no iPhone,
   * que é onde o cronômetro vai parar na beira do tatame.
   *
   * O canvas é a única fonte da imagem: desenhamos a mesma informação da tela
   * a cada tique, e o navegador transmite isso para a janelinha.
   */
  const desenhar = useCallback(() => {
    const cv = canvasRef.current
    if (!cv) return
    const ctx = cv.getContext('2d')
    const info = FASES[faseRef.current] ?? FASES[PARADO]
    const { width: w, height: h } = cv

    ctx.fillStyle = '#0a0a0b'
    ctx.fillRect(0, 0, w, h)

    // faixa da fase, para reconhecer o estado de longe e de relance
    ctx.fillStyle = info.cor
    ctx.fillRect(0, 0, w, 10)

    ctx.textAlign = 'center'
    ctx.fillStyle = info.cor
    ctx.font = '600 26px system-ui, sans-serif'
    ctx.fillText(info.label.toUpperCase(), w / 2, 62)

    ctx.fillStyle = '#f4f4f5'
    ctx.font = '700 120px ui-monospace, Consolas, monospace'
    ctx.fillText(relogio(restante), w / 2, 175)

    // o round vai grande também aqui: a janelinha é pequena e fica no canto
    // da tela, então o que não for grande não é lido
    if (faseRef.current === FIM) {
      ctx.fillStyle = '#a1a1aa'
      ctx.font = '600 30px system-ui, sans-serif'
      ctx.fillText('treino concluído', w / 2, 220)
    } else {
      ctx.fillStyle = '#f4f4f5'
      ctx.font = '700 36px system-ui, sans-serif'
      const texto = `ROUND ${roundRef.current}/${cfg.rounds}`
      ctx.fillText(pausado ? `${texto} · PAUSADO` : texto, w / 2, 222)
    }

    // barra de progresso da fase
    const total =
      faseRef.current === ROUND ? cfg.round
        : faseRef.current === DESCANSO ? cfg.descanso
          : Math.max(3, Number(cfg.preparo) || 3)
    const feito = total > 0 ? 1 - Math.min(1, Math.max(0, restante) / total) : 0

    ctx.fillStyle = '#26262a'
    ctx.fillRect(40, 240, w - 80, 8)
    ctx.fillStyle = info.cor
    ctx.fillRect(40, 240, (w - 80) * feito, 8)
  }, [cfg.descanso, cfg.preparo, cfg.round, cfg.rounds, pausado, restante])

  useEffect(() => { desenhar() }, [desenhar, fase, round])

  /*
   * `desenhar` muda a cada décimo de segundo (depende do tempo restante).
   * Guardado num ref, ele não contamina as dependências de quem só precisa
   * chamá-lo de vez em quando — sem isso, o efeito que registra os ouvintes
   * de troca de tela se remontaria dez vezes por segundo.
   */
  const desenharRef = useRef(desenhar)
  useEffect(() => { desenharRef.current = desenhar }, [desenhar])

  /** Garante o vídeo vivo e tocando — pré-requisito para qualquer PiP. */
  const prepararVideo = useCallback(async () => {
    const video = videoRef.current
    const cv = canvasRef.current
    if (!video || !cv) return null

    if (!video.srcObject) {
      desenharRef.current()
      // 10 quadros por segundo bastam: o que muda é o dígito dos segundos
      video.srcObject = cv.captureStream(10)
      // pedido ao navegador para abrir a janelinha sozinho quando a aba sai
      // de vista. Onde não existe, o atributo é ignorado sem erro.
      video.autoPictureInPicture = true
      video.setAttribute('autopictureinpicture', '')
    }

    try { await video.play() } catch { /* política de mídia; segue */ }
    return video
  }, [])

  async function alternarFlutuante() {
    const atual = videoRef.current
    if (emPiP(atual)) return fecharPiP(atual)

    // Com o treino rodando o vídeo já está tocando: o pedido sai direto,
    // dentro do toque. O Safari do iPhone recusa a janela pedida depois de um
    // `await` — o gesto do usuário já "passou".
    const video = atual?.srcObject && !atual.paused ? atual : await prepararVideo()
    abrirPiP(video)
  }

  /*
   * Minimizou com o treino rodando → janela flutuante.
   *
   * O vídeo já vai tocando desde a largada: PiP exige mídia ativa, e pedir a
   * janela com o vídeo parado falha em silêncio. Ainda assim a abertura
   * automática depende do navegador — vários só liberam PiP com gesto do
   * usuário, e o pedido aqui é recusado sem barulho. Onde isso acontece, o
   * botão "Janela flutuante" resolve num toque e a janela permanece por cima
   * de qualquer outra tela.
   */
  useEffect(() => {
    if (!rodando) return

    prepararVideo()

    const flutuar = () => {
      if (emPiP(videoRef.current)) return
      abrirPiP(videoRef.current)
    }

    const aoEsconder = () => {
      if (document.visibilityState === 'hidden') flutuar()
    }

    document.addEventListener('visibilitychange', aoEsconder)
    // trocar de janela nem sempre esconde a aba (duas telas, janelas lado a
    // lado): o blur cobre esse caso
    window.addEventListener('blur', flutuar)

    return () => {
      document.removeEventListener('visibilitychange', aoEsconder)
      window.removeEventListener('blur', flutuar)
    }
  }, [rodando, prepararVideo])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const entrou = () => setFlutuando(true)
    const saiu = () => setFlutuando(false)
    // o Safari avisa pela troca de modo de apresentação, não pelos eventos padrão
    const mudouModo = () => setFlutuando(video.webkitPresentationMode === 'picture-in-picture')
    video.addEventListener('enterpictureinpicture', entrou)
    video.addEventListener('leavepictureinpicture', saiu)
    video.addEventListener('webkitpresentationmodechanged', mudouModo)
    return () => {
      video.removeEventListener('enterpictureinpicture', entrou)
      video.removeEventListener('leavepictureinpicture', saiu)
      video.removeEventListener('webkitpresentationmodechanged', mudouModo)
    }
  }, [])

  // saiu do treino: a janelinha não fica órfã na tela
  useEffect(() => {
    if (fase === PARADO && emPiP(videoRef.current)) fecharPiP(videoRef.current)
  }, [fase])

  useEffect(() => {
    const video = videoRef.current
    return () => { if (emPiP(video)) fecharPiP(video) }
  }, [])

  /* Tela acesa enquanto conta: no meio do treino ninguém volta ao celular
     para desbloquear. A API não existe em todo navegador — daí o try. */
  useEffect(() => {
    let cancelado = false

    async function segurar() {
      try {
        if ('wakeLock' in navigator && !travaTelaRef.current) {
          const trava = await navigator.wakeLock.request('screen')
          if (cancelado) trava.release()
          else {
            travaTelaRef.current = trava
            // o sistema solta a trava sozinho quando o app sai de vista
            trava.addEventListener?.('release', () => {
              if (travaTelaRef.current === trava) travaTelaRef.current = null
            })
          }
        }
      } catch {
        /* negado ou sem suporte: o cronômetro funciona igual */
      }
    }

    if (rodando) segurar()
    else if (travaTelaRef.current) {
      travaTelaRef.current.release().catch(() => {})
      travaTelaRef.current = null
    }

    // iPhone (e Chrome): a trava cai ao trocar de app; na volta, pega de novo
    const aoVoltar = () => {
      if (rodando && document.visibilityState === 'visible') segurar()
    }
    document.addEventListener('visibilitychange', aoVoltar)

    return () => {
      cancelado = true
      document.removeEventListener('visibilitychange', aoVoltar)
    }
  }, [rodando])

  useEffect(() => () => {
    if (travaTelaRef.current) travaTelaRef.current.release().catch(() => {})
  }, [])

  /* ------------------------------ comandos ------------------------------ */
  function iniciar() {
    sons.despertar()          // primeiro gesto: é aqui que o áudio é liberado
    setPausado(false)
    puloRef.current = false
    // a preparação do ciclo pode ser mais longa que 3s (tempo de subir no
    // tatame); a contagem em si continua sendo dos 3 últimos segundos
    const preparo = Math.max(3, Number(cfg.preparo) || 3)
    irPara({ fase: PREPARO, round: 1, fim: Date.now() + preparo * 1000 }, { limpar: true })
  }

  function alternarPausa() {
    const guardar = (extra) =>
      guardarTreino({ fase: faseRef.current, round: roundRef.current, fim: fimRef.current, cfg, ...extra })

    if (pausado) {
      fimRef.current = Date.now() + congeladoRef.current * 1000
      setPausado(false)
      guardar({ pausado: false })
      // reagenda só o que sobrava da fase
      agendarSons(faseRef.current, congeladoRef.current)
    } else {
      congeladoRef.current = Math.max(0, (fimRef.current - Date.now()) / 1000)
      sons.cancelar()
      setPausado(true)
      guardar({ pausado: true, congelado: congeladoRef.current })
    }
  }

  function zerar() {
    sons.cancelar()
    esquecerTreino()
    faseRef.current = PARADO
    roundRef.current = 1
    puloRef.current = false
    setFase(PARADO)
    setRound(1)
    setPausado(false)
    setRestante(cfg.round)
  }

  function pular() {
    if (fase === PARADO || fase === FIM) return
    sons.cancelar()
    puloRef.current = true
    fimRef.current = Date.now()   // o tique cuida da transição no próximo ciclo
    setRestante(0)
  }

  function editar(campo, valor) {
    setCfg((c) => ({ ...c, [campo]: Math.max(campo === 'rounds' ? 1 : 0, Number(valor) || 0) }))
  }

  const travado = fase !== PARADO && fase !== FIM
  const info = FASES[fase]

  const total =
    fase === ROUND ? cfg.round
      : fase === DESCANSO ? cfg.descanso
        : Math.max(3, Number(cfg.preparo) || 3)
  const progresso = total > 0 ? 1 - Math.min(1, restante / total) : 0
  // o palco pulsa junto com o que está soando: 3 segundos para começar,
  // 5 para acabar
  const contando =
    restante > 0 &&
    (((fase === PREPARO || fase === DESCANSO) && restante <= 3) ||
      (fase === ROUND && restante <= 5))

  return (
    <div className="page">
      {/* Sem o Layout não há menu nem caminho de volta: esta faixa é a única
          saída da tela para quem chegou sem conta. Logado, o Layout já cuida
          disso e ela não aparece. */}
      {!autenticado && (
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Link to="/" className="row-tight" style={{ gap: 10 }}>
            <LogoMark size={30} />
            <div>
              <div className="brand-name">GJITSU</div>
              <div className="brand-sub">Cronômetro de treino</div>
            </div>
          </Link>

          <div style={{ flex: 1 }} />

          <Link to="/login" className="btn btn-primary">
            <LogIn size={16} /> Entrar
          </Link>
        </div>
      )}

      <div className="page-head">
        <div className="page-actions">
          <Button
            icon={som ? Volume2 : VolumeX}
            onClick={() => { setSom((s) => !s); sons.despertar() }}
          >
            {som ? 'Som ligado' : 'Som desligado'}
          </Button>
          <Button
            icon={PictureInPicture2}
            variant={flutuando ? 'accent' : 'default'}
            onClick={alternarFlutuante}
          >
            {flutuando ? 'Fechar janela' : 'Janela flutuante'}
          </Button>
        </div>
      </div>

      {/* A fonte da imagem da janelinha. Fica fora de vista, mas PRESENTE: um
          display:none faria o navegador parar de pintar o vídeo. */}
      <canvas ref={canvasRef} width={520} height={270} className="crono-fonte" />
      <video ref={videoRef} muted playsInline className="crono-fonte" />

      {/* -------------------------- o palco ------------------------------- */}
      <Card className={`crono-palco${contando ? ' contando' : ''}`} style={{ '--fase': info.cor }}>
        <div className="crono-topo">
          {/* no round a etiqueta seria eco da linha grande logo abaixo; nas
              outras fases ela é a única coisa que diz o que está rolando */}
          {fase !== ROUND && (
            <Badge tom={fase === DESCANSO ? 'ok' : undefined}>{info.label}</Badge>
          )}
          {pausado && <Badge tom="warn">Pausado</Badge>}
          {flutuando && <Badge tom="accent">Em janela flutuante</Badge>}
        </div>

        {/* o round sai da fileira de etiquetas: no meio do treino, de longe,
            ele precisa ser lido junto com o relógio */}
        {travado && (
          <div className="crono-round">
            Round <b>{round}</b> <i>de {cfg.rounds}</i>
          </div>
        )}

        <div className="crono-numero">{relogio(restante)}</div>

        <div className="crono-barra">
          <span style={{ width: `${progresso * 100}%` }} />
        </div>

        <div className="crono-acoes">
          {!travado ? (
            <Button variant="primary" size="lg" icon={Play} onClick={iniciar}>
              {fase === FIM ? 'Treinar de novo' : 'Iniciar treino'}
            </Button>
          ) : (
            <>
              <Button size="lg" icon={pausado ? Play : Pause} onClick={alternarPausa}>
                {pausado ? 'Continuar' : 'Pausar'}
              </Button>
              <Button size="lg" icon={SkipForward} onClick={pular}>Pular</Button>
              <Button size="lg" icon={RotateCcw} onClick={zerar}>Zerar</Button>
            </>
          )}
        </div>

        {fase === FIM && (
          <div className="small dim">
            {cfg.rounds} round(s) de {relogio(cfg.round)} concluídos. Bom treino.
          </div>
        )}
      </Card>

      {/* ------------------------ configuração ---------------------------- */}
      <Card className="card-pad col" style={{ gap: 14 }}>
        <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
          <span className="small dim">Modelos rápidos</span>
          {PRESETS.map((p) => (
            <Button
              key={p.label}
              size="sm"
              disabled={travado}
              onClick={() => { setCfg(p.v); setRestante(p.v.round) }}
            >
              {p.label}
            </Button>
          ))}
        </div>

        {/* os tempos entram em minutos e segundos separados: digitar "300"
            para cinco minutos é um convite ao erro no meio da aula */}
        <div className="form-grid">
          <Input
            label="Rounds"
            type="number"
            min="1"
            max="99"
            value={cfg.rounds}
            disabled={travado}
            onChange={(e) => editar('rounds', e.target.value)}
          />

          <CampoTempo
            label="Tempo do round"
            valor={cfg.round}
            minimo={5}
            travado={travado}
            onChange={(v) => { editar('round', v); if (fase === PARADO) setRestante(v) }}
          />

          <CampoTempo
            label="Descanso entre rounds"
            hint="Os 3 segundos finais são a contagem para o próximo round."
            valor={cfg.descanso}
            minimo={0}
            travado={travado}
            onChange={(v) => editar('descanso', v)}
          />

          <CampoTempo
            label="Preparação do ciclo"
            hint="Tempo para subir no tatame antes do primeiro round."
            valor={cfg.preparo}
            minimo={3}
            travado={travado}
            onChange={(v) => editar('preparo', v)}
          />
        </div>

        <div className="small dim row-tight" style={{ gap: 6, alignItems: 'flex-start' }}>
          <Bell size={12} style={{ marginTop: 3, flex: 'none' }} />
          <span>
            Três bipes agudos nos últimos 3 segundos da preparação e do descanso,{' '}
            <b>campainha dupla</b> na largada, cinco toques nos 5 segundos finais do round e{' '}
            <b>alarme</b> ao encerrar — em três toques no último. Duração total do treino:{' '}
            <b>
              {relogio(
                cfg.preparo +
                  cfg.rounds * cfg.round +
                  Math.max(0, cfg.rounds - 1) * Math.max(cfg.descanso, 3),
              )}
            </b>
          </span>
        </div>
      </Card>
    </div>
  )
}

const doisDigitos = (n) => String(n).padStart(2, '0')

/*
 * O tempo no formato 00:00, mas em DOIS campos.
 *
 * A primeira versão era um campo só com máscara, com os dígitos entrando pela
 * direita como numa calculadora. Ficou impossível de corrigir: a máscara
 * reescreve o valor inteiro a cada tecla, e o cursor volta para o fim — quem
 * quisesse trocar só os minutos tinha que redigitar tudo.
 *
 * Aqui minutos e segundos são campos separados, cada um com o seu cursor, e a
 * moldura em volta é que dá a aparência de um campo só. Dois dígitos nos
 * minutos pulam para os segundos sozinhos; o mínimo e o zero à esquerda são
 * aplicados ao sair, para não atrapalhar quem ainda está digitando.
 */
function CampoTempo({ label, hint, valor, minimo = 0, travado, onChange }) {
  const [min, setMin] = useState(() => doisDigitos(Math.floor(valor / 60)))
  const [seg, setSeg] = useState(() => doisDigitos(valor % 60))
  // o último valor que ESTE campo publicou; distingue "mudou por minha causa"
  // de "mudou por fora" (um preset, por exemplo)
  const meuRef = useRef(valor)
  const segRef = useRef(null)

  useEffect(() => {
    if (valor === meuRef.current) return
    meuRef.current = valor
    setMin(doisDigitos(Math.floor(valor / 60)))
    setSeg(doisDigitos(valor % 60))
  }, [valor])

  function publicar(m, s) {
    const total = (Number(m) || 0) * 60 + Math.min(59, Number(s) || 0)
    meuRef.current = total
    onChange(total)
  }

  function digitarMin(e) {
    const v = e.target.value.replace(/\D/g, '').slice(0, 2)
    setMin(v)
    publicar(v, seg)
    if (v.length === 2) segRef.current?.focus()
  }

  function digitarSeg(e) {
    const v = e.target.value.replace(/\D/g, '').slice(0, 2)
    setSeg(v)
    publicar(min, v)
  }

  function arrumar() {
    const total = Math.max(minimo, meuRef.current)
    meuRef.current = total
    setMin(doisDigitos(Math.floor(total / 60)))
    setSeg(doisDigitos(total % 60))
    onChange(total)
  }

  return (
    <div className="field">
      <label className="field-label">{label}</label>

      <div className={`campo-tempo${travado ? ' travado' : ''}`}>
        <input
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={min}
          disabled={travado}
          aria-label={`${label} — minutos`}
          onChange={digitarMin}
          onFocus={(e) => e.target.select()}
          onBlur={arrumar}
        />
        <span>:</span>
        <input
          ref={segRef}
          type="text"
          inputMode="numeric"
          maxLength={2}
          value={seg}
          disabled={travado}
          aria-label={`${label} — segundos`}
          onChange={digitarSeg}
          onFocus={(e) => e.target.select()}
          onBlur={arrumar}
        />
        <small>min : seg</small>
      </div>

      {hint && <span className="field-hint">{hint}</span>}
    </div>
  )
}
