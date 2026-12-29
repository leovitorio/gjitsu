/*
 * Import coletivo de técnicas por planilha (.xlsx).
 *
 * A planilha é um atalho para o cadastro um-a-um: Etapa, Nome, Descrição e
 * Modalidades. Etapa e Modalidades vêm com lista suspensa; Status não entra na
 * planilha — toda técnica importada nasce ATIVA (a pessoa inativa depois, no
 * app, se precisar). A validação repete as regras da tabela `tecnicas`.
 *
 * O ExcelJS é carregado sob demanda (`import()` dinâmico): só quem abre o import
 * paga o custo dele, e o bundle inicial não cresce. Usamos o ExcelJS (e não o
 * SheetJS) porque o modelo precisa de cor no cabeçalho, listas suspensas e abrir
 * numa aba específica — coisas que o build grátis do SheetJS não escreve.
 */
import { ETAPAS_TREINO, MODALIDADES, MODALIDADE_MAP, STATUS_GERAL } from './constants'
import { carregar } from './carregar'

/** minúsculas, sem acento, sem espaços nas pontas — para casar cabeçalho e valor. */
const norm = (v) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim()
    .toLowerCase()

/** Carrega o ExcelJS sob demanda, lidando com os dois formatos de export. */
async function carregarExcelJS() {
  const ns = await carregar(() => import('exceljs'))
  return ns?.default?.Workbook ? ns.default : ns
}

/* ------------------------------ Dicionários ------------------------------ */

// cabeçalho da planilha → campo da tabela. Aceita singular/plural e variações.
const CABECALHOS = {
  etapa: 'etapa',
  nome: 'nome',
  descricao: 'descricao',
  descricoes: 'descricao',
  modalidade: 'modalidades',
  modalidades: 'modalidades',
  status: 'status',
}

// texto da célula → enum de etapa. Aceita o rótulo (Aquecimento) e o valor (AQUECIMENTO).
const ETAPA_POR_TEXTO = (() => {
  const m = {}
  for (const e of ETAPAS_TREINO) {
    m[norm(e.valor)] = e.valor
    m[norm(e.label)] = e.valor
  }
  return m
})()

// texto da célula → enum de modalidade. Cobre rótulo, valor e apelidos comuns.
const MODALIDADE_POR_TEXTO = (() => {
  const m = {}
  for (const x of MODALIDADES) {
    m[norm(x.valor)] = x.valor
    m[norm(x.label)] = x.valor
    m[norm(x.curto)] = x.valor
  }
  m['jiujitsu'] = 'JIU_JITSU'
  m['jiu jitsu'] = 'JIU_JITSU'
  m['bjj'] = 'JIU_JITSU'
  return m
})()

const STATUS_POR_TEXTO = Object.fromEntries(STATUS_GERAL.map((s) => [norm(s), s]))

const LABEL_ETAPAS = ETAPAS_TREINO.map((e) => e.label).join(', ')
const LABEL_MODALIDADES = MODALIDADES.map((m) => m.label).join(', ')

/** Nome das colunas na planilha-modelo, na ordem. */
export const COLUNAS_MODELO = ['Etapa', 'Nome', 'Descrição', 'Modalidades']

/* ------------------------------- Modelo --------------------------------- */

// cores do app (--brand, --brand gradiente, --brand-soft) em ARGB para o Excel
const COR = {
  brand: 'FFE5342A',
  brandDark: 'FF7A1610',
  branco: 'FFFFFFFF',
  soft: 'FFFCE9E8',
  texto: 'FF18181B',
  linha: 'FFE4E4E7',
  dim: 'FF8B8B93',
}

const preenche = (argb) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const BORDA = {
  top: { style: 'thin', color: { argb: COR.linha } },
  bottom: { style: 'thin', color: { argb: COR.linha } },
  left: { style: 'thin', color: { argb: COR.linha } },
  right: { style: 'thin', color: { argb: COR.linha } },
}

/**
 * Gera e baixa a planilha-modelo. A aba "Técnicas" traz só o cabeçalho (nas
 * cores do app) e as listas suspensas de Etapa e Modalidades já prontas; a aba
 * "Instruções" explica cada coluna e traz exemplos — e é nela que o arquivo
 * abre.
 */
export async function baixarModeloTecnicas(academia) {
  const wb = await montarModeloTecnicas(academia)
  const buffer = await wb.xlsx.writeBuffer()
  baixar(buffer, 'modelo-tecnicas.xlsx')
}

/** Monta o workbook do modelo (sem baixar) — separado para poder ser testado. */
export async function montarModeloTecnicas(academia) {
  const ExcelJS = await carregarExcelJS()

  const dela = academia?.modalidades?.length ? academia.modalidades : ['JIU_JITSU']
  const labelsModalidade = dela.map((v) => MODALIDADE_MAP[v]?.label).filter(Boolean)
  if (!labelsModalidade.length) labelsModalidade.push('Jiu-Jitsu')
  const modExemplo = labelsModalidade[0]
  const labelsEtapa = ETAPAS_TREINO.map((e) => e.label)

  const wb = new ExcelJS.Workbook()
  wb.creator = 'GJITSU'
  wb.created = new Date()

  /* ---------------------------- aba Técnicas ---------------------------- */
  const ws = wb.addWorksheet('Técnicas', { views: [{ state: 'frozen', ySplit: 1 }] })
  ws.columns = [
    { header: 'Etapa', width: 16 },
    { header: 'Nome', width: 34 },
    { header: 'Descrição', width: 48 },
    { header: 'Modalidades', width: 24 },
  ]
  const cab = ws.getRow(1)
  cab.height = 26
  cab.eachCell((cell) => {
    cell.fill = preenche(COR.brand)
    cell.font = { bold: true, color: { argb: COR.branco }, size: 11 }
    cell.alignment = { vertical: 'middle', horizontal: 'left' }
    cell.border = BORDA
  })

  // listas suspensas já prontas numa boa faixa de linhas
  const listaEtapa = `"${labelsEtapa.join(',')}"`
  const listaModal = `"${labelsModalidade.join(',')}"`
  for (let r = 2; r <= 501; r++) {
    ws.getCell(`A${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [listaEtapa],
      showErrorMessage: true,
      errorStyle: 'stop',
      errorTitle: 'Etapa',
      error: `Escolha uma da lista: ${LABEL_ETAPAS}.`,
    }
    // Modalidades aceita mais de uma (separadas por vírgula), então a lista é só
    // um atalho — não bloqueia quem digita duas.
    ws.getCell(`D${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [listaModal],
      showErrorMessage: false,
      showInputMessage: true,
      promptTitle: 'Modalidades',
      prompt: 'Escolha uma na lista. Para mais de uma, separe por vírgula.',
    }
  }

  /* --------------------------- aba Instruções --------------------------- */
  const info = wb.addWorksheet('Instruções')
  info.columns = [{ width: 16 }, { width: 14 }, { width: 74 }]

  const titulo = info.addRow(['Como preencher a planilha'])
  info.mergeCells(`A${titulo.number}:C${titulo.number}`)
  titulo.height = 32
  Object.assign(info.getCell(`A${titulo.number}`), {
    fill: preenche(COR.brandDark),
    font: { bold: true, color: { argb: COR.branco }, size: 15 },
    alignment: { vertical: 'middle', horizontal: 'left' },
  })

  const sub = info.addRow(['Preencha uma técnica por linha na aba "Técnicas". Só Etapa e Nome são obrigatórios.'])
  info.mergeCells(`A${sub.number}:C${sub.number}`)
  sub.height = 24
  Object.assign(info.getCell(`A${sub.number}`), {
    fill: preenche(COR.soft),
    font: { color: { argb: COR.texto }, size: 10 },
    alignment: { vertical: 'middle', horizontal: 'left', wrapText: true },
  })

  info.addRow([])

  // tabela: o que vai em cada coluna
  const cabGuia = info.addRow(['Coluna', 'Obrigatória?', 'O que preencher'])
  cabGuia.height = 20
  cabGuia.eachCell((cell) => {
    cell.fill = preenche(COR.brand)
    cell.font = { bold: true, color: { argb: COR.branco } }
    cell.alignment = { vertical: 'middle', horizontal: 'left' }
    cell.border = BORDA
  })

  const guia = [
    ['Etapa', 'Sim', `Escolha na lista: ${LABEL_ETAPAS}.`],
    ['Nome', 'Sim', 'Nome da técnica (mínimo 2 letras). Não pode repetir dentro da mesma etapa.'],
    ['Descrição', 'Não', 'Detalhes, pontos de atenção, progressão. Pode deixar em branco.'],
    ['Modalidades', 'Não', `Escolha na lista. Para mais de uma, separe por vírgula. Em branco usa ${modExemplo}.`],
  ]
  guia.forEach((l, i) => {
    const row = info.addRow(l)
    row.eachCell((cell, col) => {
      cell.fill = preenche(i % 2 ? COR.branco : COR.soft)
      cell.font = { color: { argb: COR.texto }, bold: col === 2 }
      cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true }
      cell.border = BORDA
    })
  })

  info.addRow([])
  const nota = info.addRow(['Todas as técnicas entram como ATIVAS. Para inativar alguma, edite-a depois no app.'])
  info.mergeCells(`A${nota.number}:C${nota.number}`)
  Object.assign(info.getCell(`A${nota.number}`), {
    font: { italic: true, color: { argb: COR.dim } },
    alignment: { wrapText: true },
  })

  info.addRow([])
  const cabEx = info.addRow(['Exemplo'])
  info.mergeCells(`A${cabEx.number}:C${cabEx.number}`)
  Object.assign(info.getCell(`A${cabEx.number}`), {
    font: { bold: true, color: { argb: COR.brand }, size: 12 },
  })

  const exHead = info.addRow(['Etapa', 'Nome', 'Modalidades'])
  exHead.eachCell((cell) => {
    cell.fill = preenche(COR.brand)
    cell.font = { bold: true, color: { argb: COR.branco } }
    cell.alignment = { vertical: 'middle', horizontal: 'left' }
    cell.border = BORDA
  })
  const exemplos = [
    ['Técnica', 'Armlock da guarda fechada', modExemplo],
    ['Aquecimento', 'Quedas de ukemi', modExemplo],
    ['Sparring', 'Rola posicional a partir da montada', modExemplo],
  ]
  exemplos.forEach((l, i) => {
    const row = info.addRow(l)
    row.eachCell((cell) => {
      cell.fill = preenche(i % 2 ? COR.branco : COR.soft)
      cell.font = { color: { argb: COR.texto } }
      cell.alignment = { vertical: 'middle', horizontal: 'left' }
      cell.border = BORDA
    })
  })

  // abre direto na aba Instruções (índice 1: Técnicas é a 0)
  wb.views = [{ activeTab: 1 }]

  return wb
}

/** Dispara o download de um buffer .xlsx no navegador. */
function baixar(buffer, nome) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

/* ----------------------------- Leitura ---------------------------------- */

/** Lê a 1ª aba do arquivo e devolve as linhas como objetos pelo cabeçalho. */
async function lerLinhas(file) {
  const ExcelJS = await carregarExcelJS()
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(await file.arrayBuffer())
  const ws = wb.worksheets[0]
  if (!ws) return []

  const cabecalhos = []
  ws.getRow(1).eachCell((cell, col) => {
    cabecalhos[col] = String(cell.text ?? '').trim()
  })

  const linhas = []
  // começa na 2 (a 1 é o cabeçalho) e vai até a última linha com conteúdo. O
  // índice no array é r-2, de modo que o número da linha na prévia bate com o
  // da planilha.
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const obj = {}
    for (let c = 1; c < cabecalhos.length; c++) {
      const h = cabecalhos[c]
      if (!h) continue
      obj[h] = String(row.getCell(c).text ?? '').trim()
    }
    linhas.push(obj)
  }
  return linhas
}

/** Mapeia um objeto-linha cru (chaves = cabeçalho) para os campos conhecidos. */
function mapearCampos(linha) {
  const out = { etapa: '', nome: '', descricao: '', modalidades: '', status: '' }
  for (const [chave, valor] of Object.entries(linha)) {
    const campo = CABECALHOS[norm(chave)]
    if (campo && !out[campo]) out[campo] = String(valor ?? '').trim()
  }
  return out
}

/** Quebra "Jiu-Jitsu, Judô" em ['JIU_JITSU','JUDO']; ignora o que não reconhece. */
function parseModalidades(texto) {
  const partes = String(texto ?? '')
    .split(/[,;/|]+/)
    .map((p) => p.trim())
    .filter(Boolean)
  const valores = []
  const invalidas = []
  for (const p of partes) {
    const v = MODALIDADE_POR_TEXTO[norm(p)]
    if (v) {
      if (!valores.includes(v)) valores.push(v)
    } else {
      invalidas.push(p)
    }
  }
  return { valores, invalidas }
}

/**
 * Processa o arquivo e devolve um relatório por linha, pronto para a prévia.
 *
 * @param file arquivo .xlsx escolhido
 * @param existentes técnicas já cadastradas (de vw_tecnicas): [{etapa, nome}]
 * @param modalidadePadrao modalidade usada quando a célula vem vazia
 * @returns { linhas: [{ numero, status, erro, origem, dados }], totalLidas }
 *   status: 'ok' | 'duplicada' | 'erro'
 */
export async function processarArquivo(file, { existentes = [], modalidadePadrao = 'JIU_JITSU' } = {}) {
  const cruas = await lerLinhas(file)

  // chave etapa|nome (sem acento/caixa) do que já existe e do que já veio no arquivo
  const chave = (etapa, nome) => `${etapa}|${norm(nome)}`
  const jaNoBanco = new Set(existentes.map((t) => chave(t.etapa, t.nome)))
  const jaNoArquivo = new Set()

  const linhas = cruas.map((bruta, i) => {
    const numero = i + 2 // +1 do cabeçalho, +1 porque a 1ª linha de dados é a 2
    const campos = mapearCampos(bruta)
    const origem = campos.nome || '(sem nome)'

    // linha totalmente vazia: ignora em silêncio
    if (!campos.etapa && !campos.nome && !campos.descricao && !campos.modalidades && !campos.status) {
      return null
    }

    const etapa = ETAPA_POR_TEXTO[norm(campos.etapa)]
    if (!campos.etapa) return { numero, status: 'erro', erro: 'Etapa em branco.', origem, dados: null }
    if (!etapa) return { numero, status: 'erro', erro: `Etapa inválida ("${campos.etapa}"). Use: ${LABEL_ETAPAS}.`, origem, dados: null }

    const nome = campos.nome.trim()
    if (nome.length < 2) return { numero, status: 'erro', erro: 'Nome em branco ou muito curto.', origem, dados: null }

    const { valores, invalidas } = parseModalidades(campos.modalidades)
    if (invalidas.length) {
      return { numero, status: 'erro', erro: `Modalidade não reconhecida: ${invalidas.join(', ')}. Use: ${LABEL_MODALIDADES}.`, origem, dados: null }
    }
    const modalidades = valores.length ? valores : [modalidadePadrao]

    let status = 'ATIVO'
    if (campos.status) {
      status = STATUS_POR_TEXTO[norm(campos.status)]
      if (!status) return { numero, status: 'erro', erro: `Status inválido ("${campos.status}"). Use: ${STATUS_GERAL.join(', ')}.`, origem, dados: null }
    }

    const k = chave(etapa, nome)
    if (jaNoBanco.has(k)) return { numero, status: 'duplicada', erro: 'Já existe no acervo.', origem, dados: null }
    if (jaNoArquivo.has(k)) return { numero, status: 'duplicada', erro: 'Repetida na própria planilha.', origem, dados: null }
    jaNoArquivo.add(k)

    return {
      numero,
      status: 'ok',
      erro: null,
      origem: nome,
      dados: { etapa, nome, descricao: campos.descricao.trim() || null, status, modalidades },
    }
  })

  const validas = linhas.filter(Boolean)
  return { linhas: validas, totalLidas: validas.length }
}
