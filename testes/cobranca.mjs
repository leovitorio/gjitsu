/* Roda a função cobranca-pix com o banco e o Mercado Pago simulados. */
let ok = 0, ruim = 0; const conf = (n, a, b) => JSON.stringify(a) === JSON.stringify(b) ? ok++ : (ruim++, console.log('FALHOU', n, JSON.stringify(a), JSON.stringify(b)))
const env = { SUPABASE_URL: 'https://db', SUPABASE_SERVICE_ROLE_KEY: 'sr', MERCADOPAGO_ACCESS_TOKEN: 'TOKEN-MP' }
let app; globalThis.Deno = { env: { get: (k) => env[k] }, serve: (f) => { app = f } }
console.error = () => {}; console.log = ((l) => (...a) => String(a[0]).startsWith('pagamento de teste') || l(...a))(console.log)
const ID = '11111111-2222-4333-8444-555555555555', EU = 'aaaaaaaa-0000-4000-8000-000000000001', J = (o, s = 200) => new Response(o === undefined ? null : JSON.stringify(o), { status: s })
let cancela = () => J({ status: 'cancelled' }); let rpcs = [], mp = [], abrir, criar, pagamentos, linha, papel
const zera = () => { rpcs = []; mp = []; papel = 'MESTRE_ADM'; abrir = () => J({ nova: true, id: ID, plano: 'Inicial', periodo: 'MENSAL', valor: 79, nome: 'Ana Maria', email: 'ana@x.x' }); criar = () => J({ id: 123, status: 'pending', date_of_expiration: '2026-12-30T10:00:00.000-04:00', point_of_interaction: { transaction_data: { qr_code: '000201PIX', qr_code_base64: 'aW1n' } } }, 201); pagamentos = {}; linha = { status: 'PENDENTE', valida_ate: null, mp_id: '123', user_id: EU } }
globalThis.fetch = async (u, o = {}) => {
  u = String(u); const b = o.body ? JSON.parse(o.body) : undefined
  if (u.startsWith('https://db/auth/')) return o.headers.Authorization === 'Bearer eu' ? J({ id: EU }) : J({}, 401)
  if (u.includes('/rpc/')) { const n = u.split('/rpc/')[1]; rpcs.push([n, b]); if (n === 'cobranca_abrir') return abrir(); if (n === 'cobranca_abrir_avulsa') return b.p_adm === EU && papel === 'ADM' ? J({ nova: true, id: ID, periodo: 'AVULSO', valor: b.p_valor, descricao: b.p_descricao, nome: b.p_nome, email: b.p_user ? 'cli@x.x' : null }) : J({ code: 'P0001', message: 'Só o administrador do sistema gera cobranças avulsas.' }, 400); if (n === 'cobranca_encerrar' && linha.status === 'PENDENTE') linha.status = b.p_status; if (n === 'cobranca_confirmar') Object.assign(linha, { status: 'PAGO', valida_ate: '2027-01-29' }); return n === 'cobranca_confirmar' ? J({ ok: true }) : J(undefined, 204) }
  if (u.includes('/profiles?')) return J([{ role: papel }])
  if (u.includes('/assinatura_pagamentos?')) return J(u.includes('user_id=eq.') && !u.includes(linha.user_id) ? [] : [linha])
  if (u.startsWith('https://api.mercadopago.com/')) { mp.push([o.method ?? 'GET', u, b, o.headers]); if (o.method === 'POST') return criar(); if (o.method === 'PUT') return cancela(); const p = pagamentos[u.split('/').pop()]; return p === 'cai' ? J({}, 500) : p ? J(p) : J({}, 404) }
  throw Error('endereço inesperado ' + u)
}
await import('../supabase/functions/cobranca-pix/index.ts')
const pede = (rota, corpo, auth = 'Bearer eu', method = 'POST') => app(new Request('https://f/cobranca-pix/' + rota, { method, headers: { authorization: auth, 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(corpo ?? {}) : undefined }))
const nomes = () => rpcs.map((r) => r[0])

zera(); let r = await pede('gerar', { periodo: 'MENSAL' }), j = await r.json(); const [, , corpo, cab] = mp[0]
conf('gera', [r.status, j.copia_cola, j.valor, j.qr_base64], [200, '000201PIX', 79, 'aW1n']); conf('não devolve dados a mais', [j.email, j.nome, JSON.stringify(j).includes('TOKEN')], [undefined, undefined, false])
conf('pedido ao MP', [corpo.transaction_amount, corpo.payment_method_id, corpo.external_reference, corpo.notification_url, corpo.payer], [79, 'pix', ID, 'https://db/functions/v1/cobranca-pix/aviso', { email: 'ana@x.x', first_name: 'Ana' }])
conf('chave e token', [cab['X-Idempotency-Key'], cab.Authorization], [ID, 'Bearer TOKEN-MP']); conf('formato da validade', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/.test(corpo.date_of_expiration), true)
conf('quem paga é o logado', rpcs[0][1], { p_user: EU, p_periodo: 'MENSAL' }); conf('grava', rpcs[1], ['cobranca_gravar', { p_id: ID, p_mp_id: '123', p_copia_cola: '000201PIX', p_qr_base64: 'aW1n', p_expira_em: '2026-12-30T10:00:00.000-04:00' }])
zera(); abrir = () => J({ nova: false, id: ID, copia_cola: 'velho', valor: 79 }); j = await (await pede('gerar', { periodo: 'MENSAL' })).json(); conf('reaproveita sem chamar o MP', [j.copia_cola, mp.length], ['velho', 0])
zera(); r = await pede('gerar', {}, 'Bearer outro'); conf('sem login', [r.status, rpcs.length, mp.length], [401, 0, 0])
zera(); abrir = () => J({ code: 'P0001', message: 'Sua assinatura não tem vencimento: não há nada a pagar.' }, 400); r = await pede('gerar', { periodo: 'MENSAL' }); conf('motivo do banco chega à tela', [r.status, (await r.json()).erro, mp.length], [400, 'Sua assinatura não tem vencimento: não há nada a pagar.', 0])
zera(); abrir = () => J({ code: '42501', message: 'permission denied segredo' }, 403); r = await pede('gerar', {}); conf('erro interno não vaza', [r.status, (await r.text()).includes('segredo')], [500, false])
zera(); criar = () => J({ message: 'bad token' }, 401); r = await pede('gerar', { periodo: 'MENSAL' }); conf('MP recusa', [r.status, nomes()], [502, ['cobranca_abrir', 'cobranca_encerrar']])
zera(); env.MERCADOPAGO_ACCESS_TOKEN = ''; r = await pede('gerar', { periodo: 'MENSAL' }); conf('sem token configurado', [r.status, rpcs.length], [503, 0]); env.MERCADOPAGO_ACCESS_TOKEN = 'TOKEN-MP'

const pg = (x = {}) => ({ id: 123, status: 'approved', live_mode: true, external_reference: ID, transaction_amount: 79, currency_id: 'BRL', date_approved: '2026-12-29T10:00:00.000-04:00', ...x })
const avisa = async (p, c = { type: 'payment', data: { id: '123' } }, q = '') => { zera(); if (p) pagamentos[123] = p; const x = await pede('aviso' + q, c, ''); return [x.status, nomes()] }
conf('aprovado', await avisa(pg()), [200, ['cobranca_confirmar']]); conf('valor é o do MP', rpcs[0][1], { p_id: ID, p_mp_id: '123', p_valor: 79, p_pago_em: '2026-12-29T10:00:00.000-04:00' })
conf('pelo endereço', await avisa(pg(), {}, '?type=payment&data.id=123'), [200, ['cobranca_confirmar']]); conf('formato antigo', await avisa(pg(), {}, '?topic=payment&id=123'), [200, ['cobranca_confirmar']])
conf('aviso forjado', await avisa(null, { type: 'payment', data: { id: '123' }, status: 'approved', external_reference: ID }), [200, []]); conf('pendente', await avisa(pg({ status: 'pending' })), [200, []])
conf('cancelado', await avisa(pg({ status: 'cancelled' })), [200, ['cobranca_encerrar']]); conf('devolvido', [await avisa(pg({ status: 'refunded' })), rpcs[0][1].p_status], [[200, ['cobranca_encerrar']], 'DEVOLVIDO'])
conf('de outra venda', await avisa(pg({ external_reference: 'pedido-9' })), [200, []]); conf('de teste', await avisa(pg({ live_mode: false })), [200, []]); conf('outra moeda', (await avisa(pg({ currency_id: 'USD' })))[0], 500)
conf('MP fora: pede de novo', await avisa('cai'), [500, []]); conf('outro assunto', [await avisa(pg(), { type: 'merchant_order', data: { id: '123' } }), mp.length], [[200, []], 0]); conf('id estranho', [await avisa(pg(), { type: 'payment', data: { id: '../x' } }), mp.length], [[200, []], 0])

zera(); pagamentos[123] = pg(); j = await (await pede('verificar', { id: ID })).json(); conf('verificar confirma', j, { status: 'PAGO', valida_ate: '2027-01-29' }); mp = []; await pede('verificar', { id: ID }); conf('já pago não consulta', mp.length, 0)
zera(); linha.user_id = 'outra-pessoa'; r = await pede('verificar', { id: ID }); conf('cobrança dos outros', [r.status, mp.length], [404, 0]); papel = 'ADM'; pagamentos[123] = pg({ status: 'pending' }); conf('ADM confere qualquer uma', (await (await pede('verificar', { id: ID })).json()).status, 'PENDENTE')
// avulso
const av = { valor: 35.5, descricao: 'Camiseta', nome: 'Zé da Silva', dias: 7 }
zera(); r = await pede('avulso', av); conf('avulso só do ADM', [r.status, (await r.json()).erro, mp.length], [400, 'Só o administrador do sistema gera cobranças avulsas.', 0])
zera(); papel = 'ADM'; r = await pede('avulso', av); j = await r.json(); conf('avulso', [r.status, j.valor, j.descricao, j.copia_cola], [200, 35.5, 'Camiseta', '000201PIX']); conf('avulso no MP', [mp[0][2].transaction_amount, mp[0][2].description, mp[0][2].payer], [35.5, 'GJITSU - Camiseta', { email: 'pagador@gjitsu.com.br', first_name: 'Zé' }]); conf('vale 7 dias', Math.round((Date.parse(mp[0][2].date_of_expiration) - Date.now()) / 864e5), 7)
zera(); papel = 'ADM'; await pede('avulso', { ...av, user_id: 'u9', email: 'outro@x.x' }); conf('cliente usa o próprio e-mail', mp[0][2].payer.email, 'cli@x.x'); zera(); papel = 'ADM'; await pede('avulso', { ...av, email: 'ze@x.x' }); conf('e-mail informado', mp[0][2].payer.email, 'ze@x.x')
zera(); papel = 'ADM'; conf('validade estranha', (await pede('avulso', { ...av, dias: 90 })).status, 400); conf('e-mail inválido', (await pede('avulso', { ...av, email: 'abc' })).status, 400); conf('nada criado', rpcs.length, 0); conf('avulso sem login', (await pede('avulso', av, 'x')).status, 401)
zera(); conf('cancelar só do ADM', [(await pede('cancelar', { id: ID })).status, mp.length], [403, 0]); papel = 'ADM'; j = await (await pede('cancelar', { id: ID })).json(); conf('cancela', [j.status, mp[0][0], mp[0][2]], ['CANCELADO', 'PUT', { status: 'cancelled' }])
zera(); papel = 'ADM'; cancela = () => J({}, 400); pagamentos[123] = pg(); conf('pago no meio do caminho', (await (await pede('cancelar', { id: ID })).json()).status, 'PAGO'); zera(); papel = 'ADM'; pagamentos[123] = pg({ status: 'pending' }); conf('MP não cancelou', [(await pede('cancelar', { id: ID })).status, linha.status], [502, 'PENDENTE'])

zera(); conf('id inválido', (await pede('verificar', { id: 'x&y' })).status, 400); conf('rota', (await pede('nada')).status, 404); conf('método', (await pede('gerar', null, '', 'GET')).status, 405); conf('options', (await pede('gerar', null, '', 'OPTIONS')).status, 204)
console.log(`cobranca-pix: ${ok} ok, ${ruim} falhas`)
process.exit(ruim ? 1 : 0)
