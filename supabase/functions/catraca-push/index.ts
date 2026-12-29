/*
 * catraca-push — a catraca (Control iD, modo Push) fala direto com o GJITSU.
 *
 * O equipamento chama, de tempos em tempos, o endereço gravado nele e acrescenta
 * a rota:
 *   GET  …/catraca-push/<token>/<até>/push     "há algo para eu fazer?"
 *   POST …/catraca-push/<token>/<até>/result   o resultado do que mandamos
 *
 * <token> é o token_agente da catraca (32 hexadecimais): diz qual é e é o que
 * protege a função — a catraca não envia login do Supabase, então ela é publicada
 * com "Verify JWT" desligado. <até> é o fim do teste, em segundos: depois dele a
 * função não manda mais nada, para um teste interrompido não deixar a mensagem
 * repetindo na entrada da academia.
 *
 * POR ENQUANTO é só o teste de conexão: mostra uma mensagem na tela da catraca e
 * anota `nuvem_contato_em`. Não lê nem devolve dados de alunos.
 */

/** Anota o contato; diz se o token é de uma catraca que existe. */
async function anotarContato(token: string) {
  const chave = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/catracas?token_agente=eq.${token}&select=id`, {
    method: 'PATCH',
    headers: {
      apikey: chave, Authorization: `Bearer ${chave}`,
      'Content-Type': 'application/json', Prefer: 'return=representation',
    },
    body: JSON.stringify({ nuvem_contato_em: new Date().toISOString() }),
  })
  if (!r.ok) throw new Error(`banco ${r.status}: ${(await r.text()).slice(0, 200)}`)
  return (await r.json()).length === 1
}

const naoEncontrado = () => new Response('nao encontrado', { status: 404 })

Deno.serve(async (req) => {
  const [token, ate, rota] = new URL(req.url).pathname.split('/').filter(Boolean).slice(-3)
  if (!/^[0-9a-f]{32}$/.test(token ?? '') || !/^\d{10}$/.test(ate ?? '')) return naoEncontrado()

  try {
    if (req.method === 'GET' && rota === 'push') {
      if (!(await anotarContato(token))) return naoEncontrado()
      if (Date.now() / 1000 > Number(ate)) return new Response(null, { status: 200 })
      return Response.json({
        transactions: [{
          transactionid: '1', // texto: o equipamento recusa número
          verb: 'POST',
          endpoint: 'message_to_screen',
          body: { message: 'GJITSU conectado!', timeout: 5000 },
          contentType: 'application/json',
        }],
      })
    }
    if (req.method === 'POST' && rota === 'result') {
      await req.body?.cancel()
      return new Response(null, { status: 200 })
    }
  } catch (e) {
    console.error((e as Error).message)
    return new Response('erro', { status: 500 })
  }
  return naoEncontrado()
})
