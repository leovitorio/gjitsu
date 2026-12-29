/* Roda a função catraca-push com o banco simulado. */
let ok = 0, ruim = 0; const conf = (n, a, b) => JSON.stringify(a) === JSON.stringify(b) ? ok++ : (ruim++, console.log('FALHOU', n, a, b))
let app; globalThis.Deno = { env: { get: (k) => ({ SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'sr' })[k] }, serve: (f) => { app = f } }
const T = 'a'.repeat(32), chamadas = []; let caiu = false
globalThis.fetch = async (u, o) => { chamadas.push([o.method, String(u), JSON.parse(o.body)]); return caiu ? new Response('x', { status: 500 }) : Response.json(String(u).includes('eq.' + T + '&') ? [{ id: 1 }] : []) }
console.error = () => {}
await import('../supabase/functions/catraca-push/index.ts')
const agora = Math.floor(Date.now() / 1000), pede = (c, method = 'GET') => app(new Request('http://f/catraca-push/' + c, { method, body: method === 'POST' ? '{}' : undefined }))
let r = await pede(`${T}/${agora + 60}/push?deviceId=1&uuid=2`); const j = await r.json()
conf('manda a mensagem', [r.status, j.transactions[0].endpoint, j.transactions[0].transactionid], [200, 'message_to_screen', '1'])
conf('anota só o contato', [chamadas[0][0], Object.keys(chamadas[0][2])], ['PATCH', ['nuvem_contato_em']])
r = await pede(`${T}/${agora - 5}/push`); conf('teste vencido não manda nada', [r.status, await r.text()], [200, ''])
conf('resultado', (await pede(`${T}/${agora}/result`, 'POST')).status, 200)
conf('token desconhecido', (await pede(`${'b'.repeat(32)}/${agora + 60}/push`)).status, 404)
const n = chamadas.length
for (const c of [`x/${agora}/push`, `${T}/abc/push`, `${T}/${agora}/outra`, `${T}&x=1/${agora}/push`, '']) conf('recusa ' + c, (await pede(c)).status, 404)
conf('nem chega ao banco', chamadas.length, n)
caiu = true; conf('banco fora', (await pede(`${T}/${agora + 60}/push`)).status, 500)
console.log(`catraca-push: ${ok} ok, ${ruim} falhas`)
process.exit(ruim ? 1 : 0)
