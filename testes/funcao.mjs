/*
 * Roda a função enviar-notificacoes com banco e serviços de push simulados:
 * chaves, assinatura, cifra e o que acontece em cada resposta.
 */
import crypto from 'node:crypto'
let ok = 0, ruim = 0; const conf = (n, a, b) => JSON.stringify(a) === JSON.stringify(b) ? ok++ : (ruim++, console.log('FALHOU', n, a, b))
let app; globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'sr' })[k] }, serve: (f) => { app = f } }
const cfg = { segredo: 'abc', chave_publica: null, chave_privada: null }
const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys(); const auth = crypto.randomBytes(16)
const p256dh = ecdh.getPublicKey().toString('base64url')
const item = (i, h) => ({ id: 'n' + i, titulo: 'Olá ' + i, corpo: 'Avião às 19h 🥋', url: '/loja', inscricao_id: 'i' + i, endpoint: `https://${h}/x/${i}`, p256dh, auth: auth.toString('base64url') })
let lotes = [], chamadas = [], patches = 0, demora = 0
const relogio = globalThis.setTimeout; globalThis.setTimeout = (f, ms, ...a) => relogio(f, ms >= 3000 ? 1 : ms, ...a)
globalThis.fetch = async (u, o = {}) => {
  u = String(u); const R = (s, b) => new Response(b === undefined ? null : JSON.stringify(b), { status: s })
  if (u.startsWith('http://db')) {
    if (u.includes('push_config')) { if (o.method === 'PATCH') { patches++; if (!cfg.chave_publica) Object.assign(cfg, JSON.parse(o.body)); return R(204) } return R(200, [{ ...cfg }]) }
    if (u.includes('pegar_')) return R(200, lotes.shift() ?? [])
    chamadas.push([o.method, u.replace('http://db/rest/v1/', ''), o.body]); return R(204)
  }
  const h = new URL(u).hostname; chamadas.push(['push', u, o]); if (h === 'demora') return R(++demora < 3 ? 410 : 201, {}); if (h === 'cai') throw new Error('rede'); return R({ ok: 201, morto: 410, cheio: 429, negado: 403 }[h] ?? 201, {})
}
await import('../supabase/functions/enviar-notificacoes/index.ts')
const pede = (m, h) => app(new Request('http://f/', { method: m, headers: h }))
const [a, b] = await Promise.all([pede('GET'), pede('GET')]); const [ka, kb] = [await a.json(), await b.json()]
conf('chave igual em corrida', ka.chave, kb.chave); conf('chave tamanho', Buffer.from(ka.chave, 'base64url').length, 65); conf('cors', a.headers.get('access-control-allow-origin'), '*')
conf('não vaza privada', Object.keys(ka), ['chave'])
conf('sem segredo', (await pede('POST')).status, 401); conf('segredo errado', (await pede('POST', { 'x-segredo': 'x' })).status, 401); conf('options', (await pede('OPTIONS')).status, 204); conf('delete', (await pede('DELETE')).status, 405)
// aparelho recém-ativado: insiste; se continuar morto, aí sim apaga
lotes = [[{ ...item(7, 'demora'), nova: true }]]; await pede('POST', { 'x-segredo': 'abc' }); conf('insiste e não apaga', [chamadas.filter(c => c[0] === 'push').length, chamadas.some(c => c[0] === 'DELETE')], [3, false]); chamadas = []
lotes = [[{ ...item(8, 'morto'), nova: true }]]; await pede('POST', { 'x-segredo': 'abc' }); conf('desiste depois de 3', [chamadas.filter(c => c[0] === 'push').length, chamadas.some(c => c[1] === 'push_inscricoes?id=in.(i8)')], [3, true]); conf('guarda o motivo', JSON.parse(chamadas.find(c => c[0] === 'PATCH')[2]).erro, '410 https://morto {}'); chamadas = []
lotes = [[item(1, 'ok'), item(2, 'morto'), item(3, 'cheio')], [item(4, 'negado'), item(5, 'cai'), item(6, 'ok')]]
conf('envio', (await pede('POST', { 'x-segredo': 'abc' })).status, 202)
conf('limpeza', chamadas.filter(c => c[0] !== 'push' && c[0] !== 'PATCH').map(c => [c[0], c[1], c[2] ?? null]), [['DELETE', 'push_inscricoes?id=in.(i2)', null], ['POST', 'rpc/devolver_notificacoes', '{"p_ids":["n3","n5"]}']])
const env = chamadas.filter(c => c[0] === 'push'); conf('seis envios', env.length, 6)
// decifra como o aparelho faria (implementação separada, com o crypto do Node)
const hk = (s, k, i, n) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n))
for (const [, u, o] of env) {
  const c = Buffer.from(o.body), sal = c.subarray(0, 16), n = c[20], deles = c.subarray(21, 21 + n), corpo = c.subarray(21 + n)
  const ikm = hk(auth, ecdh.computeSecret(deles), Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), deles]), 32)
  const d = crypto.createDecipheriv('aes-128-gcm', hk(sal, ikm, 'Content-Encoding: aes128gcm\0', 16), hk(sal, ikm, 'Content-Encoding: nonce\0', 12))
  d.setAuthTag(corpo.subarray(-16)); const t = Buffer.concat([d.update(corpo.subarray(0, -16)), d.final()]); conf('fim', t.at(-1), 2)
  const m = JSON.parse(t.subarray(0, -1)); conf('texto', [m.corpo, m.url], ['Avião às 19h 🥋', '/loja'])
  const [, jwt, k] = o.headers.Authorization.match(/^vapid t=(.+), k=(.+)$/); const [x, y, s] = jwt.split('.')
  const pub = Buffer.from(k, 'base64url'), key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') } })
  conf('assinatura', crypto.verify('sha256', Buffer.from(x + '.' + y), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')), true); conf('aud', JSON.parse(Buffer.from(y, 'base64url')).aud, new URL(u).origin)
}
console.log(`função: ${ok} ok, ${ruim} falhas`)
process.exit(ruim ? 1 : 0)
