import { FAIXA_MAP } from './constants'

/*
 * O desenho da faixa amarrada, em SVG.
 *
 * É UMA tira só: sai da ponta esquerda, passa pelo nó, dá a volta na cintura e
 * termina na ponta da tarja. Cada trecho visível tem o contorno (`forma`), o
 * caminho do tecido dentro dele (`fio`) e a direção da largura (`n`): costura,
 * listra e blocos seguem o fio, e por isso continuam de um trecho para o outro.
 *
 * Sai como endereço de imagem, e não como elementos na página: uma lista com
 * 300 alunos repete poucas combinações de faixa e grau, e cada uma é desenhada
 * uma vez só.
 */
const TRECHOS = {
  // entra por baixo das laterais da frente: sem fresta, a volta é uma peça só
  avesso: { forma: 'M148 122Q148 84 205 64Q262 46 330 42Q400 35 500 35L1050 37Q1240 43 1318 74Q1358 94 1358 122L1350 172L1185 196Q1120 168 1050 168L430 167Q350 168 322 186L176 172Z', fio: 'M150 190Q230 103 430 101L1060 103Q1270 104 1370 190', n: [0, 1] },
  frenteEsq: { forma: 'M205 66Q133 84 133 125L133 240Q143 288 400 374L640 440L640 285Q480 238 330 182Q166 146 163 110Q166 86 205 66Z', fio: 'M126 172C160 262 380 300 660 372', n: [0, 1] },
  frenteDir: { forma: 'M1318 76Q1370 98 1370 140L1370 245Q1352 306 1080 383L860 440L860 312Q1000 265 1180 190Q1340 152 1343 116Q1342 92 1318 76Z', fio: 'M1378 172C1330 262 1080 310 850 382', n: [0, 1] },
  pontaEsq: { forma: 'M76 556Q330 420 604 274L745 385Q560 480 170 704Q156 712 148 698L72 566Q70 560 76 556Z', fio: 'M100 640L690 318', n: [.48, .88] },
  baixo: { forma: 'M622 446L740 380L780 430L716 494Q700 497 686 489L634 459Q622 452 622 446Z', fio: 'M590 494L770 400', n: [.46, .89] },
  pontaDir: { forma: 'M860 292L1010 357L1416 543Q1436 553 1430 572L1386 676Q1372 697 1346 688L1230 632L850 440Z', fio: 'M860 366L1420 627', n: [-.42, .9] },
  cima: { forma: 'M580 264Q581 253 600 245L714 191Q733 183 743 196L760 222Q750 300 736 389Q640 342 602 287Q580 274 580 264Z', fio: 'M598 206Q670 300 790 352', n: [-.62, .78] },
  abraca: { forma: 'M746 202Q750 194 762 200L876 262Q892 271 893 290L892 316L878 420Q876 438 860 444L724 494Q710 496 713 486L735 390Q748 300 754 236Q752 216 746 202Z', fio: 'M806 190Q838 320 778 500', n: [1, 0] },
}

const COR_DESCONHECIDA = '#64748b'

function desenhar(faixa, graus, leve) {
  const info = FAIXA_MAP[faixa]
  const [cor, cor2] = info?.cores ?? [info?.cor ?? COR_DESCONHECIDA]
  const teto = info?.graus ?? 4
  const coral = String(faixa).startsWith('CORAL')
  const escura = faixa === 'PRETA'

  const risco = (d, c, w, op = 1, extra = '') =>
    `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-opacity="${op}" ${extra}/>`
  // no tamanho de lista, costura e desfoque viram borrão: ficam de fora
  const costuras = leve ? [] : [-68, -51, -34, -17, 0, 17, 34, 51, 68]
  const defs = [
    '<linearGradient id="g" gradientUnits="userSpaceOnUse" x1="133" x2="1370" y1="0" y2="0"><stop offset="0" stop-opacity=".34"/><stop offset=".1" stop-opacity="0"/><stop offset=".9" stop-opacity="0"/><stop offset="1" stop-opacity=".34"/></linearGradient>',
  ]
  if (!leve) {
    defs.push(
      '<filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="7"/></filter>',
      '<filter id="s" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="11"/></filter>',
    )
  }

  const tecido = ({ fio, n: [x, y] }) => {
    const em = (k) => `transform="translate(${(x * k).toFixed(1)} ${(y * k).toFixed(1)})"`
    // infantil: listra no meio; coral: blocos alternados
    const segunda = !cor2
      ? ''
      : coral
        ? risco(fio, cor2, 210, 1, 'stroke-dasharray="320 320" stroke-dashoffset="120"')
        : risco(fio, cor2, 42)
    // cada costura é um sulco: linha escura e, logo abaixo, o brilho do gomo
    return segunda + costuras.map((k) =>
      risco(fio, '#000', 5, escura ? 0.3 : 0.06, em(k - 1)) +
      risco(fio, '#000', 1.7, escura ? 0.75 : 0.24, em(k)) +
      risco(fio, '#fff', 2.4, escura ? 0.15 : 0.34, em(k + 3))).join('')
  }
  const sombra = (d, w, op = 0.45) =>
    leve ? risco(d, '#000', w, op * 0.45) : risco(d, '#000', w, op, 'filter="url(#s)"')
  const cobre = (nome, preenche, op = 1) => `<path d="${TRECHOS[nome].forma}" fill="${preenche}" fill-opacity="${op}"/>`
  const trecho = (nome, extra) => {
    const t = TRECHOS[nome]
    defs.push(`<clipPath id="${nome}"><path d="${t.forma}"/></clipPath>`)
    const volume = leve
      ? risco(t.forma, '#000', 26, escura ? 0.25 : 0.1)
      : risco(t.forma, '#000', 18, escura ? 0.5 : 0.24, 'filter="url(#b)"')
    // onde há preto — a faixa preta inteira e a ponta com a tarja — o contorno
    // escuro some no tema escuro, e a faixa parece cortada: ali ele é claro
    const claro = escura || nome === 'pontaDir'
    const borda = risco(t.forma, claro ? '#7d828b' : '#000', leve ? (claro ? 14 : 9) : claro ? 4 : 2.4, claro ? 0.95 : 0.32)
    return `${cobre(nome, cor)}<g clip-path="url(#${nome})">${tecido(t)}${extra}${volume}${borda}</g>`
  }

  // a tarja e os graus são medidos ao longo do fio da ponta (comprimento = 1000)
  const INI = 205
  const FIM = 765
  const passo = (FIM - INI) / (teto + 1)
  const tira = teto > 4 ? 36 : 46
  const pedaco = (de, tam, c, op = 1) =>
    risco(TRECHOS.pontaDir.fio, c, 220, op, `pathLength="1000" stroke-dasharray="0 ${de} ${tam} 3000"`)
  // o 1º grau fica do lado da ponta e os seguintes entram em direção ao nó
  const tiras = Array.from({ length: graus }, (_, k) => FIM - passo * (k + 1) - tira / 2)
    .map((de) => pedaco(de - 3, tira + 6, '#000', 0.28) + pedaco(de, tira, '#fafafa'))
    .join('')
  const tarja = pedaco(INI - 3, FIM - INI + 6, '#000', 0.3) + pedaco(INI, FIM - INI, escura ? '#c81e1e' : '#171717') + tiras

  const corpo =
    trecho('avesso', cobre('avesso', '#000', escura ? 0.3 : 0.12) + cobre('avesso', 'url(#g)')) +
    trecho('frenteEsq', cobre('frenteEsq', 'url(#g)') + sombra('M380 385L620 262', 34)) +
    trecho('frenteDir', cobre('frenteDir', 'url(#g)') + sombra('M880 300L1100 398', 30)) +
    trecho('baixo', sombra('M640 430L760 370', 34)) +
    trecho('pontaDir', tarja + sombra('M892 280L866 450', 34)) +
    trecho('pontaEsq', sombra('M590 270Q640 345 745 392', 32)) +
    trecho('cima', sombra('M766 215L740 395', 22, 0.4)) +
    trecho('abraca', '')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="56 20 1390 700" width="1390" height="700"><defs>${defs.join('')}</defs><g style="filter:drop-shadow(0 0 ${leve ? 5 : 2}px rgba(255,255,255,${escura ? 0.5 : 0.35}))">${corpo}</g></svg>`
}

const prontas = new Map()

/** Endereço (data:) da imagem da faixa. `leve` é a versão para tamanhos pequenos. */
export function imagemFaixa(faixa, graus = 0, leve = false) {
  // o teto de graus é da própria faixa: 4 nas coloridas, 6 na preta, 1 na coral
  const n = Math.min(Math.max(Number(graus) || 0, 0), FAIXA_MAP[faixa]?.graus ?? 4)
  const chave = `${faixa}|${n}|${leve}`
  if (!prontas.has(chave)) prontas.set(chave, `data:image/svg+xml,${encodeURIComponent(desenhar(faixa, n, leve))}`)
  return prontas.get(chave)
}
