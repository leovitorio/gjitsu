/* Formatadores pt-BR. */

const moedaFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
const numeroFmt = new Intl.NumberFormat('pt-BR')

export const moeda = (v) => moedaFmt.format(Number(v || 0))
export const numero = (v) => numeroFmt.format(Number(v || 0))

/** '2026-09-05' ou ISO → 05/09/2026 (sem deslocamento de fuso para datas puras) */
export function data(v, opcoes) {
  if (!v) return '—'
  const d = typeof v === 'string' && v.length === 10 ? new Date(`${v}T12:00:00`) : new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', opcoes)
}

export function dataHora(v) {
  if (!v) return '—'
  const d = new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
}

/** '19:30:00' → '19:30' */
export const hora = (v) => (v ? String(v).slice(0, 5) : '—')

/** 45 → '45 min' · 95 → '1h35' */
export function duracao(min) {
  const m = Math.max(0, Math.round(Number(min) || 0))
  return m >= 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}` : `${m} min`
}

/** Data de hoje no formato aceito por <input type="date"> */
export function hojeISO() {
  const d = new Date()
  const off = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - off).toISOString().slice(0, 10)
}

/** Primeiro dia do mês corrente, ISO. */
export function competenciaAtual() {
  return `${hojeISO().slice(0, 7)}-01`
}

/** '2026-09-01' → 'set/2026' */
export function competencia(v) {
  if (!v) return '—'
  const d = new Date(`${String(v).slice(0, 10)}T12:00:00`)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '')
}

export function iniciais(nome) {
  const partes = String(nome || '?')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (!partes.length) return '?'
  if (partes.length === 1) return partes[0].slice(0, 2).toUpperCase()
  return (partes[0][0] + partes[partes.length - 1][0]).toUpperCase()
}

export function primeiroNome(nome) {
  return String(nome || '').trim().split(/\s+/)[0] || 'você'
}

/** '11999998888' → '(11) 99999-8888' */
export function telefone(v) {
  const d = String(v || '').replace(/\D/g, '')
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return v || '—'
}

export function cpf(v) {
  const d = String(v || '').replace(/\D/g, '')
  if (d.length !== 11) return v || '—'
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`
}

export function cnpj(v) {
  const d = String(v || '').replace(/\D/g, '')
  if (d.length !== 14) return v || '—'
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

export function endereco(f) {
  if (!f) return '—'
  const linha = [f.logradouro, f.numero].filter(Boolean).join(', ')
  const cidade = [f.bairro, f.cidade && f.uf ? `${f.cidade}/${f.uf}` : f.cidade].filter(Boolean).join(' · ')
  return [linha, cidade].filter(Boolean).join(' — ') || '—'
}

/** Diferença amigável: 'hoje', 'há 3 dias', 'em 5 dias' */
export function relativo(v) {
  if (!v) return '—'
  const d = typeof v === 'string' && v.length === 10 ? new Date(`${v}T12:00:00`) : new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  const dias = Math.round((d.setHours(12, 0, 0, 0) - new Date().setHours(12, 0, 0, 0)) / 86400000)
  if (dias === 0) return 'hoje'
  if (dias === 1) return 'amanhã'
  if (dias === -1) return 'ontem'
  return dias > 0 ? `em ${dias} dias` : `há ${Math.abs(dias)} dias`
}

export const somenteDigitos = (v) => String(v || '').replace(/\D/g, '')

/**
 * Link do WhatsApp a partir de um telefone brasileiro, com mensagem opcional.
 * Null quando o número não tem dígitos suficientes. Usado pelo mapa e pela
 * vitrine — os dois botões de "falar com a unidade".
 */
export function linkWhatsapp(tel, texto) {
  const d = somenteDigitos(tel)
  if (d.length < 10) return null
  const completo = d.length <= 11 ? `55${d}` : d
  return `https://wa.me/${completo}${texto ? `?text=${encodeURIComponent(texto)}` : ''}`
}

/** '01001000' → '01001-000' (aplica enquanto digita) */
export function mascaraCep(v) {
  const d = somenteDigitos(v).slice(0, 8)
  return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d
}

/** Distância em km entre dois pontos (fórmula de Haversine). */
export function distanciaKm(a, b) {
  if (!a || !b) return null
  const R = 6371
  const rad = (g) => (g * Math.PI) / 180

  const dLat = rad(b.latitude - a.latitude)
  const dLon = rad(b.longitude - a.longitude)
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2

  return 2 * R * Math.asin(Math.sqrt(s))
}

/** 0.8 → '800 m' · 12.4 → '12,4 km' */
export function distancia(km) {
  if (km == null) return null
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km < 10) return `${km.toFixed(1).replace('.', ',')} km`
  return `${Math.round(km)} km`
}

/* ------------------------- Endereço → coordenadas ------------------------ */

const espera = (ms) => new Promise((r) => setTimeout(r, ms))

// caixa que envolve o Brasil: descarta resultado que caiu em outro país
const BRASIL = { latMin: -34.2, latMax: 5.5, lonMin: -74.2, lonMax: -32.3 }

/** Quanto o ponto é confiável. Ordem: exata › via › aproximada. */
export const PRECISAO_GEO = {
  exata: 'no número do endereço',
  via: 'na rua informada',
  aproximada: 'aproximada (bairro ou cidade)',
}
const ordemPrecisao = { aproximada: 1, via: 2, exata: 3 }

/**
 * Uma consulta ao Nominatim. Devolve o ponto validado ou null.
 * `place_rank` diz o nível do que foi encontrado: 30 = número da casa,
 * 26 = via, abaixo disso é bairro, cidade ou região.
 */
async function consultarNominatim(params) {
  const query = new URLSearchParams({
    format: 'jsonv2',
    limit: '1',
    countrycodes: 'br',
    'accept-language': 'pt-BR',
    ...params,
  })

  const resposta = await fetch(`https://nominatim.openstreetmap.org/search?${query}`, {
    headers: { Accept: 'application/json' },
  })
  if (!resposta.ok) throw new Error('Falha ao localizar o endereço.')

  const achado = (await resposta.json())?.[0]
  if (!achado) return null

  const latitude = Number(achado.lat)
  const longitude = Number(achado.lon)
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null
  if (latitude < BRASIL.latMin || latitude > BRASIL.latMax) return null
  if (longitude < BRASIL.lonMin || longitude > BRASIL.lonMax) return null

  const rank = Number(achado.place_rank ?? 0)

  return {
    latitude: Number(latitude.toFixed(7)),
    longitude: Number(longitude.toFixed(7)),
    precisao: rank >= 30 ? 'exata' : rank >= 26 ? 'via' : 'aproximada',
    rotulo: achado.display_name ?? '',
  }
}

/**
 * Converte um endereço em coordenadas (Nominatim/OpenStreetMap).
 * Devolve { latitude, longitude, precisao, rotulo } ou null.
 *
 * Vai tentando do mais específico para o mais genérico e para assim que
 * alcança a rua — a consulta estruturada (street/city/state) acerta muito
 * mais que o texto livre, que costuma cair no centro da cidade.
 */
export async function geocodificar({ logradouro, numero, bairro, cidade, uf, cep }) {
  const rua = [logradouro, numero].filter(Boolean).join(', ')
  const cepFmt = somenteDigitos(cep).length === 8 ? mascaraCep(cep) : ''
  const tentativas = []

  if (rua && cidade) tentativas.push({ street: rua, city: cidade, state: uf, postalcode: cepFmt })
  if (rua && cidade) tentativas.push({ street: rua, city: cidade, state: uf })
  if (numero && logradouro && cidade) tentativas.push({ street: logradouro, city: cidade, state: uf })
  if (logradouro && cidade) {
    tentativas.push({ q: [rua, bairro, cidade, uf, 'Brasil'].filter(Boolean).join(', ') })
  }
  if (cepFmt) tentativas.push({ postalcode: cepFmt })
  if (cidade) tentativas.push({ city: cidade, state: uf })

  if (!tentativas.length) return null

  let melhor = null
  let falhaDeRede = null

  for (const [i, params] of tentativas.entries()) {
    // o Nominatim pede no máximo ~1 consulta por segundo
    if (i > 0) await espera(1100)

    let achado = null
    try {
      achado = await consultarNominatim(
        Object.fromEntries(Object.entries(params).filter(([, v]) => v)),
      )
    } catch (e) {
      // uma tentativa que falhou não derruba as seguintes
      falhaDeRede = e
      continue
    }

    if (!achado) continue
    // rua ou melhor já serve; abaixo disso seguimos procurando algo melhor
    if (achado.precisao !== 'aproximada') return achado
    if (!melhor || ordemPrecisao[achado.precisao] > ordemPrecisao[melhor.precisao]) melhor = achado
  }

  if (!melhor && falhaDeRede) throw falhaDeRede
  return melhor
}

/**
 * Consulta o ViaCEP e devolve o endereço, ou null se o CEP não existir.
 * Lança em caso de falha de rede, para a tela distinguir os dois casos.
 */
export async function buscarEnderecoPorCep(cep) {
  const limpo = somenteDigitos(cep)
  if (limpo.length !== 8) return null

  const resposta = await fetch(`https://viacep.com.br/ws/${limpo}/json/`)
  if (!resposta.ok) throw new Error('Falha ao consultar o CEP.')

  const dados = await resposta.json()
  if (dados.erro) return null

  return {
    cep: mascaraCep(limpo),
    logradouro: dados.logradouro || '',
    complemento: dados.complemento || '',
    bairro: dados.bairro || '',
    cidade: dados.localidade || '',
    uf: dados.uf || '',
  }
}

/** Remove chaves vazias antes de enviar ao banco (evita erro em colunas date/numeric). */
export function limpar(obj) {
  const saida = {}
  for (const [k, v] of Object.entries(obj)) {
    saida[k] = v === '' ? null : v
  }
  return saida
}
