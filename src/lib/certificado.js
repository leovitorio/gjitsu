import { FAIXA_MAP } from './constants'
import { carregar } from './carregar'
import { imagemFaixa } from './faixa'
import fonteNome from '../assets/fontes/GreatVibes.ttf?url'
import fonteTexto from '../assets/fontes/Cormorant.ttf?url'
import fonteForte from '../assets/fontes/CormorantNegrito.ttf?url'
import fonteTitulo from '../assets/fontes/Cinzel.ttf?url'

/*
 * O certificado de graduação, em A4 deitado.
 *
 * O desenho é um só (`desenhar`, em milímetros) e sai por dois "pincéis": o
 * canvas, para a prévia na tela, e o jsPDF, para o arquivo. No PDF o texto é
 * vetor com a fonte embutida, que é o que a gráfica precisa.
 *
 * Este módulo é carregado sob demanda: só quem abre um certificado baixa as
 * fontes e a biblioteca de PDF.
 */
const L = 297
const A = 210
/** O que sobra além do corte, para a gráfica aparar sem deixar borda branca. */
export const SANGRIA = 3

const FONTES = { nome: fonteNome, texto: fonteTexto, forte: fonteForte, titulo: fonteTitulo }
const TINTA = '#17181c'
const SUAVE = '#5b5f68'
const PT = 25.4 / 72 // 1 ponto em mm

/* ------------------------------ os recursos ------------------------------ */

const guardados = new Map()
const lembrar = (chave, criar) => {
  if (!guardados.has(chave)) {
    const p = criar()
    guardados.set(chave, p)
    p.catch(() => guardados.delete(chave)) // sem rede agora não é sem rede para sempre
  }
  return guardados.get(chave)
}

const bytesDaFonte = (f) =>
  lembrar(`fonte:${f}`, async () => {
    const r = await fetch(FONTES[f])
    if (!r.ok) throw new Error('Não consegui carregar as letras do certificado. Verifique sua internet.')
    return r.arrayBuffer()
  })

const abrirImagem = (src) =>
  new Promise((resolve, reject) => {
    const i = new Image()
    i.onload = () => resolve(i)
    i.onerror = () => reject(new Error('Imagem não carregou.'))
    i.src = src
  })

/** Passa a imagem para JPEG sobre branco, que é o papel: abre em qualquer gráfica. */
async function preparar(src, maximo) {
  const img = await abrirImagem(src)
  // SVG sem tamanho próprio vem com 0
  const larg = img.naturalWidth || 800
  const alt = img.naturalHeight || 800
  const k = Math.min(1, maximo / Math.max(larg, alt))
  const c = document.createElement('canvas')
  c.width = Math.round(larg * k)
  c.height = Math.round(alt * k)
  const x = c.getContext('2d')
  x.fillStyle = '#fff'
  x.fillRect(0, 0, c.width, c.height)
  x.drawImage(img, 0, 0, c.width, c.height)
  return { canvas: c, dados: c.toDataURL('image/jpeg', 0.94), prop: c.width / c.height }
}

const imagemDaFaixa = (faixa, graus) => lembrar(`faixa:${faixa}|${graus}`, () => preparar(imagemFaixa(faixa, graus), 1390))

/** A logo vem de outro endereço: baixada antes, o canvas pode lê-la. Sem ela, o certificado sai igual. */
const imagemDaLogo = (url) =>
  lembrar(`logo:${url}`, async () => {
    const r = await fetch(url)
    if (!r.ok) throw new Error('Logo indisponível.')
    const local = URL.createObjectURL(await r.blob())
    try {
      return await preparar(local, 1200)
    } finally {
      URL.revokeObjectURL(local)
    }
  })

async function recursos(d) {
  const [faixa, logo, assinatura] = await Promise.all([
    imagemDaFaixa(d.faixa, d.graus),
    d.logo_url ? imagemDaLogo(d.logo_url).catch(() => null) : null,
    d.assinatura ? preparar(d.assinatura, 900).catch(() => null) : null,
  ])
  return { faixa, logo, assinatura }
}

/* ------------------------------- o desenho ------------------------------- */

/** As fontes cobrem o português; letra de outro alfabeto perde só o acento. */
const limpo = (s) =>
  String(s ?? '').normalize('NFC').replace(/[^\u0020-\u00ff–—’“”]/g, (c) => c.normalize('NFD').replace(/[^\u0020-\u007e]/g, '')).trim()

export function dataPorExtenso(iso) {
  const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number)
  return new Date(a, m - 1, d).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
}

function desenhar(p, d, r) {
  const cor = /^#[0-9a-f]{6}$/i.test(d.cor ?? '') ? d.cor : '#e5342a'
  const S = SANGRIA
  const meio = L / 2

  // a moldura vai até a sangria; os cantos levam a cor da academia
  p.poligono([[-S, -S], [L + S, -S], [L + S, A + S], [-S, A + S]], '#ffffff')
  for (const [cx, sx] of [[-S, 1], [L + S, -1]]) {
    for (const [cy, sy] of [[-S, 1], [A + S, -1]]) {
      p.poligono([[cx, cy], [cx + sx * 62, cy], [cx, cy + sy * 62]], TINTA)
      p.poligono([[cx + sx * 66, cy], [cx + sx * 72, cy], [cx, cy + sy * 72], [cx, cy + sy * 66]], cor)
    }
  }
  p.poligono([[9, 9], [L - 9, 9], [L - 9, A - 9], [9, A - 9]], '#ffffff')
  p.quadro(12, 12, L - 24, A - 24, 0.7, cor)
  p.quadro(14, 14, L - 28, A - 28, 0.2, TINTA)

  // reduz a letra até caber, para nome comprido não sair da folha
  const linha = (texto, y, fonte, tam, extra = {}) => {
    const { largura = 210, x = meio, espaco = 0, tinta = TINTA } = extra
    const t = limpo(texto)
    const total = p.medir(t, fonte, tam) + espaco * (t.length - 1)
    const k = Math.min(1, largura / total)
    p.texto(t, x - (total * k) / 2, y, fonte, tam * k, tinta, espaco * k)
    return total * k
  }

  let y = 22
  if (r.logo) {
    const alt = Math.min(27, 70 / r.logo.prop)
    p.imagem(r.logo, meio - (alt * r.logo.prop) / 2, y + (27 - alt) / 2, alt * r.logo.prop, alt)
    y += 27
  } else y += 14
  linha(d.academia, y + 7, 'titulo', 13, { espaco: 0.5, largura: 180 })

  linha('CERTIFICADO', 74, 'titulo', 40, { espaco: 2.2 })
  linha('DE GRADUAÇÃO EM JIU-JITSU', 82, 'titulo', 11, { espaco: 1.3, tinta: cor })

  linha('Certificamos que', 95, 'texto', 17, { tinta: SUAVE })
  const larg = linha(d.aluno, 112, 'nome', 46, { largura: 215 })
  p.traco(meio - Math.max(larg / 2 + 6, 60), 117, meio + Math.max(larg / 2 + 6, 60), 117, 0.35, cor)

  const faixa = FAIXA_MAP[d.faixa]?.label ?? d.faixa
  linha(d.graus > 0 ? `conquistou o ${d.graus}º grau da faixa` : 'conquistou, por mérito e dedicação, a faixa', 126, 'texto', 17, { tinta: SUAVE })
  linha(faixa.toUpperCase(), 136, 'titulo', 22, { espaco: 0.8 })
  const altFaixa = 25
  p.imagem(r.faixa, meio - (altFaixa * r.faixa.prop) / 2, 140, altFaixa * r.faixa.prop, altFaixa)

  // embaixo: onde e quando, à esquerda; quem assina, à direita
  const base = 180
  const [xe, xd, meia] = [82, L - 82, 40]
  if (r.assinatura) {
    const alt = Math.min(17, 62 / r.assinatura.prop)
    p.imagem(r.assinatura, xd - (alt * r.assinatura.prop) / 2, base - alt - 0.6, alt * r.assinatura.prop, alt)
  }
  linha(dataPorExtenso(d.data), base - 2.5, 'forte', 14, { x: xe, largura: 78 })
  for (const x of [xe, xd]) p.traco(x - meia, base, x + meia, base, 0.25, TINTA)
  linha(d.cidade || 'Data', base + 5.5, 'texto', 12, { x: xe, largura: 78, tinta: SUAVE })
  linha(d.assinante || 'Professor responsável', base + 5.5, 'forte', 13, { x: xd, largura: 78 })
  if (d.cargo) linha(d.cargo, base + 10.5, 'texto', 11.5, { x: xd, largura: 78, tinta: SUAVE })
}

/* ------------------------------ os pincéis ------------------------------ */

function pincelCanvas(x) {
  const usar = (fonte, tam) => { x.font = `${tam * PT}px "cert-${fonte}"` }
  return {
    poligono(pts, cor) {
      x.fillStyle = cor
      x.beginPath()
      pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b)))
      x.fill()
    },
    quadro(a, b, l, h, esp, cor) {
      x.strokeStyle = cor
      x.lineWidth = esp
      x.strokeRect(a, b, l, h)
    },
    traco(x1, y1, x2, y2, esp, cor) {
      x.strokeStyle = cor
      x.lineWidth = esp
      x.beginPath()
      x.moveTo(x1, y1)
      x.lineTo(x2, y2)
      x.stroke()
    },
    medir(t, fonte, tam) {
      // mede grande: em letra de 5px o navegador arredonda
      usar(fonte, tam * 20)
      return x.measureText(t).width / 20
    },
    texto(t, a, b, fonte, tam, cor, espaco) {
      x.fillStyle = cor
      if (!espaco) {
        usar(fonte, tam)
        x.fillText(t, a, b)
        return
      }
      for (const c of t) {
        const w = this.medir(c, fonte, tam)
        usar(fonte, tam)
        x.fillText(c, a, b)
        a += w + espaco
      }
    },
    imagem(i, a, b, l, h) { x.drawImage(i.canvas, a, b, l, h) },
  }
}

function pincelPdf(doc, S) {
  const usar = (fonte, tam) => { doc.setFont(fonte, 'normal'); doc.setFontSize(tam) }
  return {
    poligono(pts, cor) {
      doc.setFillColor(cor)
      const [[x0, y0], ...resto] = pts
      let [px, py] = [x0, y0]
      doc.lines(resto.map(([a, b]) => { const v = [a - px, b - py]; px = a; py = b; return v }), x0 + S, y0 + S, [1, 1], 'F', true)
    },
    quadro(a, b, l, h, esp, cor) {
      doc.setDrawColor(cor)
      doc.setLineWidth(esp)
      doc.rect(a + S, b + S, l, h, 'S')
    },
    traco(x1, y1, x2, y2, esp, cor) {
      doc.setDrawColor(cor)
      doc.setLineWidth(esp)
      doc.line(x1 + S, y1 + S, x2 + S, y2 + S)
    },
    medir(t, fonte, tam) { usar(fonte, tam); return doc.getTextWidth(t) },
    texto(t, a, b, fonte, tam, cor, espaco) {
      usar(fonte, tam)
      doc.setTextColor(cor)
      doc.setCharSpace(espaco || 0)
      doc.text(t, a + S, b + S)
      doc.setCharSpace(0)
    },
    // o mesmo conteúdo entra uma vez só no arquivo, mesmo em 200 páginas
    imagem(i, a, b, l, h) { doc.addImage(i.dados, 'JPEG', a + S, b + S, l, h, undefined, 'NONE') },
  }
}

/* -------------------------------- o uso --------------------------------- */

/** Desenha a prévia num <canvas>, já aparada (sem a sangria). */
export async function desenharPrevia(canvas, dados) {
  const [r] = await Promise.all([
    recursos(dados),
    ...Object.keys(FONTES).map((f) =>
      lembrar(`tela:${f}`, async () => {
        const ff = new FontFace(`cert-${f}`, await bytesDaFonte(f))
        document.fonts.add(await ff.load())
      })),
  ])
  const k = canvas.width / L
  const x = canvas.getContext('2d')
  x.setTransform(k, 0, 0, k, 0, 0)
  desenhar(pincelCanvas(x), dados, r)
}

const base64 = (buf) => {
  const b = new Uint8Array(buf)
  let s = ''
  for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768))
  return btoa(s)
}

/**
 * Um PDF com um certificado por página. `sangria`: folha maior que o A4, com a
 * caixa de corte marcada, para a gráfica.
 */
export async function gerarPdf(lista, { sangria = false } = {}) {
  const [{ jsPDF }, ...fontes] = await Promise.all([carregar(() => import('jspdf')), ...Object.keys(FONTES).map(bytesDaFonte)])
  const S = sangria ? SANGRIA : 0
  const folha = [L + 2 * S, A + 2 * S]
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: folha, compress: true, putOnlyUsedFonts: true })
  Object.keys(FONTES).forEach((f, i) => {
    doc.addFileToVFS(`${f}.ttf`, base64(fontes[i]))
    doc.addFont(`${f}.ttf`, f, 'normal')
  })
  doc.setProperties({ title: lista.length === 1 ? `Certificado de ${lista[0].aluno}` : 'Certificados de graduação', creator: 'GJITSU' })

  const p = pincelPdf(doc, S)
  for (const [i, d] of lista.entries()) {
    if (i) doc.addPage(folha, 'landscape')
    if (S) {
      const mm = (v) => v / PT
      const corte = { bottomLeftX: mm(S), bottomLeftY: mm(S), topRightX: mm(L + S), topRightY: mm(A + S) }
      doc.getCurrentPageInfo().pageContext.trimBox = corte
    }
    desenhar(p, d, await recursos(d))
    // devolve a vez à tela: 200 páginas seguidas travariam o celular
    if (i % 5 === 4) await new Promise((ok) => setTimeout(ok))
  }
  return doc.output('blob')
}

const nomeArquivo = (s) =>
  String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()

export async function baixarPdf(lista, { sangria = false, nome } = {}) {
  const blob = await gerarPdf(lista, { sangria })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${nomeArquivo(nome ?? `certificado ${lista[0].aluno} ${lista[0].faixa} ${lista[0].graus || ''}`)}.pdf`
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/* ------------------------------ a assinatura ------------------------------ */

async function lerPixels(dados) {
  const img = await abrirImagem(dados)
  const c = document.createElement('canvas')
  c.width = img.naturalWidth
  c.height = img.naturalHeight
  const x = c.getContext('2d', { willReadFrequently: true })
  x.drawImage(img, 0, 0)
  const q = x.getImageData(0, 0, c.width, c.height)
  // a tinta é o ponto mais distante do branco
  let onde = 0
  let menor = 255
  for (let i = 0; i < q.data.length; i += 4) {
    const m = Math.min(q.data[i], q.data[i + 1], q.data[i + 2])
    if (m < menor) { menor = m; onde = i }
  }
  return { c, x, q, menor, onde }
}

/** A cor da tinta da assinatura guardada, em #rrggbb. */
export async function corDaAssinatura(dados) {
  const { q, onde } = await lerPixels(dados)
  return `#${[0, 1, 2].map((k) => q.data[onde + k].toString(16).padStart(2, '0')).join('')}`
}

/** Troca a cor da tinta e mantém o traço, sem precisar assinar de novo. */
export async function pintarAssinatura(dados, cor) {
  const { c, x, q, menor } = await lerPixels(dados)
  if (menor === 255) return dados
  const tinta = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16))
  for (let i = 0; i < q.data.length; i += 4) {
    const forca = (255 - Math.min(q.data[i], q.data[i + 1], q.data[i + 2])) / (255 - menor)
    for (let k = 0; k < 3; k++) q.data[i + k] = Math.round(255 + (tinta[k] - 255) * forca)
  }
  x.putImageData(q, 0, 0)
  return c.toDataURL('image/png')
}

/**
 * Foto de assinatura no papel → tinta preta sobre branco, recortada. Devolve
 * um PNG pequeno em data URL (é assim que ela fica guardada no banco).
 */
export async function lerAssinatura(arquivo) {
  const local = URL.createObjectURL(arquivo)
  try {
    const img = await abrirImagem(local)
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight))
    const [l, h] = [Math.round(img.naturalWidth * k), Math.round(img.naturalHeight * k)]
    const c = document.createElement('canvas')
    c.width = l
    c.height = h
    const x = c.getContext('2d', { willReadFrequently: true })
    x.fillStyle = '#fff'
    x.fillRect(0, 0, l, h)
    x.drawImage(img, 0, 0, l, h)
    const q = x.getImageData(0, 0, l, h)
    // o papel da foto é cinza: o tom dele (a mediana) vira o branco
    const luz = new Uint8Array(l * h)
    const conta = new Uint32Array(256)
    for (let i = 0; i < luz.length; i++) {
      luz[i] = (q.data[i * 4] * 299 + q.data[i * 4 + 1] * 587 + q.data[i * 4 + 2] * 114) / 1000
      conta[luz[i]]++
    }
    let papel = 0
    for (let soma = 0; soma < luz.length / 2; papel++) soma += conta[papel]
    const claro = papel * 0.8
    const escuro = papel * 0.45
    let [x0, y0, x1, y1] = [l, h, -1, -1]
    for (let i = 0; i < luz.length; i++) {
      const v = Math.max(0, Math.min(255, ((luz[i] - escuro) / (claro - escuro)) * 255))
      q.data[i * 4] = q.data[i * 4 + 1] = q.data[i * 4 + 2] = v
      if (v < 128) {
        const [px, py] = [i % l, Math.floor(i / l)]
        x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py)
      }
    }
    if (x1 < 0) throw new Error('Não encontrei a assinatura na imagem. Use tinta escura em papel branco.')
    x.putImageData(q, 0, 0)
    const [w, a] = [x1 - x0 + 1, y1 - y0 + 1]
    const kk = Math.min(1, 700 / Math.max(w, a))
    const s = document.createElement('canvas')
    s.width = Math.max(1, Math.round(w * kk))
    s.height = Math.max(1, Math.round(a * kk))
    s.getContext('2d').drawImage(c, x0, y0, w, a, 0, 0, s.width, s.height)
    const dados = s.toDataURL('image/png')
    if (dados.length > 400_000) throw new Error('A imagem ficou grande demais. Recorte só a assinatura e envie de novo.')
    return dados
  } finally {
    URL.revokeObjectURL(local)
  }
}
