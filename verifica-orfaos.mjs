/*
 * Procura identificadores usados e nunca definidos em src/.
 *
 * O esbuild do Vite não faz análise de escopo: um `academiaFiltro` que sobrou
 * de uma refatoração compila sem reclamar e só quebra na tela, em runtime.
 * Este script varre o AST e denuncia antes.
 *
 *   node verifica-orfaos.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from '@babel/parser'

const GLOBAIS = new Set([
  'window', 'document', 'navigator', 'location', 'history', 'console', 'fetch',
  'localStorage', 'sessionStorage', 'setTimeout', 'clearTimeout', 'setInterval',
  'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'alert',
  'confirm', 'prompt', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number',
  'Boolean', 'Date', 'RegExp', 'Error', 'Promise', 'Map', 'Set', 'WeakMap',
  'WeakSet', 'Symbol', 'Intl', 'URL', 'URLSearchParams', 'FormData', 'Blob',
  'File', 'FileReader', 'Image', 'AbortController', 'IntersectionObserver',
  'ResizeObserver', 'CustomEvent', 'Event', 'structuredClone', 'queueMicrotask',
  'isNaN', 'isFinite', 'parseInt', 'parseFloat', 'encodeURIComponent',
  'decodeURIComponent', 'globalThis', 'process', 'import', 'crypto', 'atob', 'btoa',
  'undefined', 'NaN', 'Infinity', 'arguments',
])

function arquivos(dir) {
  const saida = []
  for (const nome of readdirSync(dir)) {
    const caminho = join(dir, nome)
    if (statSync(caminho).isDirectory()) saida.push(...arquivos(caminho))
    else if (/\.(jsx?|mjs)$/.test(nome)) saida.push(caminho)
  }
  return saida
}

let problemas = 0

for (const arquivo of arquivos('src')) {
  const codigo = readFileSync(arquivo, 'utf8')
  const ast = parse(codigo, {
    sourceType: 'module',
    plugins: ['jsx', 'classProperties', 'optionalChaining', 'nullishCoalescingOperator'],
  })

  const definidos = new Set(GLOBAIS)
  const usados = []

  // 1) tudo o que o arquivo define ou importa, em qualquer escopo
  const declara = (no) => {
    if (!no) return
    if (no.type === 'Identifier') definidos.add(no.name)
    else if (no.type === 'ObjectPattern') no.properties.forEach((p) => declara(p.value ?? p.argument))
    else if (no.type === 'ArrayPattern') no.elements.forEach((e) => e && declara(e))
    else if (no.type === 'AssignmentPattern') declara(no.left)
    else if (no.type === 'RestElement') declara(no.argument)
  }

  const percorrer = (no, pai) => {
    if (!no || typeof no.type !== 'string') return

    switch (no.type) {
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
      case 'ImportSpecifier':
        definidos.add(no.local.name)
        break
      case 'VariableDeclarator':
        declara(no.id)
        break
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (no.id) definidos.add(no.id.name)
        no.params.forEach(declara)
        break
      case 'ClassDeclaration':
        if (no.id) definidos.add(no.id.name)
        break
      case 'CatchClause':
        declara(no.param)
        break
      case 'LabeledStatement':
        definidos.add(no.label.name)
        break
      case 'Identifier': {
        const chave = pai?.tipo
        // ignora nomes que não são referências a variáveis
        if (chave === 'property' || chave === 'key' || chave === 'label') break
        usados.push(no)
        break
      }
      default:
        break
    }

    for (const [campo, valor] of Object.entries(no)) {
      if (campo === 'loc' || campo === 'leadingComments' || campo === 'trailingComments') continue

      const filhos = Array.isArray(valor) ? valor : [valor]
      for (const filho of filhos) {
        if (!filho || typeof filho.type !== 'string') continue

        // property de a.b (sem computed), chave de objeto, nome de label
        const ehPropriedade =
          (no.type === 'MemberExpression' && campo === 'property' && !no.computed) ||
          (no.type === 'OptionalMemberExpression' && campo === 'property' && !no.computed) ||
          ((no.type === 'ObjectProperty' || no.type === 'ObjectMethod') && campo === 'key' && !no.computed) ||
          (no.type === 'ClassMethod' && campo === 'key' && !no.computed) ||
          (no.type === 'JSXAttribute' && campo === 'name') ||
          // `import { pode as podeAcao }`: só `podeAcao` é uma variável local
          (no.type === 'ImportSpecifier' && campo === 'imported') ||
          (no.type === 'ExportSpecifier' && campo === 'exported') ||
          (campo === 'label')

        percorrer(filho, { tipo: ehPropriedade ? 'property' : campo })
      }
    }
  }

  percorrer(ast.program, null)

  // 2) o que sobrou: usado e nunca definido
  const orfaos = new Map()
  for (const no of usados) {
    if (definidos.has(no.name)) continue
    if (/^[A-Z_$]+$/.test(no.name)) continue
    if (!orfaos.has(no.name)) orfaos.set(no.name, no.loc?.start.line)
  }

  for (const [nome, linha] of orfaos) {
    console.log(`${arquivo}:${linha}  ${nome}`)
    problemas += 1
  }
}

console.log(problemas === 0 ? 'OK: nenhum identificador orfao em src' : `${problemas} identificador(es) orfao(s)`)
process.exit(problemas === 0 ? 0 : 1)
