/*
 * Atualiza o Supabase a partir deste computador: npm run supabase
 *
 *   1) testa o schema.sql num banco em memória e as funções com serviços simulados
 *   2) aplica o schema.sql no banco de verdade, tudo ou nada
 *   3) publica as funções enviar-notificacoes, catraca-push e cobranca-pix
 *   4) confere se tudo está respondendo
 *
 * npm run supabase -- --conferir   só olha, não muda nada
 *
 * Precisa de SUPABASE_ACCESS_TOKEN no .env. O token nunca é mostrado.
 */
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const REF = 'spuyovrogqcuslgudhcy'
const URL_PROJETO = `https://${REF}.supabase.co`
const RAIZ = fileURLToPath(new URL('..', import.meta.url))

/** Linhas de cada tabela, para comparar antes e depois. */
const CONTAGEM = `select tablename::text as tabela,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::bigint as linhas
  from pg_tables where schemaname = 'public'`

/*
 * Vários comandos num pedido só formam UMA transação: qualquer erro desfaz tudo.
 * A última parte é a trava: se alguma tabela sumiu ou perdeu linhas, dá erro de
 * propósito, e o banco volta a ser o que era.
 */
export const montar = (schema) => `
set local lock_timeout = '20s';
set local client_min_messages = error;
create temp table gjitsu_antes on commit drop as ${CONTAGEM};
${schema}
do $trava$
declare v text;
begin
  select string_agg(a.tabela || ' (' || a.linhas || ' -> ' || coalesce(d.linhas::text, 'sumiu') || ')', ', ')
    into v
    from gjitsu_antes a left join (${CONTAGEM}) d using (tabela)
   where coalesce(d.linhas, -1) < a.linhas;
  if v is not null then
    raise exception 'Nada foi alterado: a atualização apagaria registros em %', v;
  end if;
end $trava$;
select 'ok' as resultado;
`

function lerEnv(nome) {
  const arquivo = RAIZ + '.env'
  const linha = existsSync(arquivo) && readFileSync(arquivo, 'utf8').split(/\r?\n/).find((l) => l.startsWith(`${nome}=`))
  return linha ? linha.slice(nome.length + 1).trim().replace(/^(["'])(.*)\1$/, '$2') : ''
}

async function principal() {
  const token = lerEnv('SUPABASE_ACCESS_TOKEN')
  if (!token) throw new Error('Falta o SUPABASE_ACCESS_TOKEN no arquivo .env.')
  const sql = async (query, extra = {}) => {
    const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, ...extra }),
    })
    const t = await r.text()
    if (!r.ok) throw new Error(`Supabase respondeu ${r.status}: ${t.slice(0, 600)}`)
    return JSON.parse(t)
  }
  const contar = async () => Object.fromEntries((await sql(CONTAGEM, { read_only: true })).map((l) => [l.tabela, Number(l.linhas)]))

  const antes = await contar()
  console.log(`Banco acessível: ${Object.keys(antes).length} tabelas, ${Object.values(antes).reduce((a, b) => a + b, 0)} registros.`)

  if (!process.argv.includes('--conferir')) {
    for (const t of ['banco', 'funcao', 'push', 'cobranca']) execSync(`npm run --silent ${t} --prefix testes`, { cwd: RAIZ, stdio: 'inherit' })

    await sql(montar(readFileSync(RAIZ + 'sql/schema.sql', 'utf8')))
    const depois = await contar()
    console.log(`Banco atualizado: ${Object.keys(depois).length} tabelas. Novas: ${Object.keys(depois).filter((t) => !(t in antes)).join(', ') || 'nenhuma'}.`)

    execSync(`npx --yes supabase@3.8.0 functions deploy enviar-notificacoes catraca-push cobranca-pix --remote=${REF} --no-verify-jwt --use-api --yes`, {
      cwd: RAIZ, stdio: 'inherit', env: { ...process.env, SUPABASE_ACCESS_TOKEN: token },
    })
  }

  const [b] = await sql(`select to_regprocedure('public.testar_notificacao()') is not null as notificacoes,
    (select count(*) from pg_extension where extname in ('pg_net', 'pg_cron'))::int as extensoes`, { read_only: true })
  const f = `${URL_PROJETO}/functions/v1/enviar-notificacoes`
  const g = await fetch(f), chave = g.ok ? (await g.json()).chave : null
  console.log(`Notificações no banco: ${b.notificacoes ? 'sim' : 'NÃO'} | pg_net e pg_cron: ${b.extensoes} de 2`)
  console.log(`Função de envio: ${chave ? 'respondendo' : `NÃO (${g.status})`} | sem o segredo ela recusa: ${(await (await fetch(f, { method: 'POST' })).text()).includes('não autorizado') ? 'sim' : 'NÃO'}`)
  // token bem formado, mas de nenhuma catraca: passa pelo banco e tem de ser recusado
  const c = await fetch(`${URL_PROJETO}/functions/v1/catraca-push/${'0'.repeat(32)}/${Math.floor(Date.now() / 1000)}/push`)
  console.log(`Função da catraca: ${c.status === 404 && (await c.text()) === 'nao encontrado' ? 'respondendo' : `NÃO (${c.status})`}`)
  // sem login tem de recusar; um aviso sem número de pagamento é aceito e ignorado
  const p = await Promise.all(['gerar', 'aviso'].map((r) => fetch(`${URL_PROJETO}/functions/v1/cobranca-pix/${r}`, { method: 'POST' }).then((x) => x.status)))
  console.log(`Função do Pix: ${p.join() === '401,200' ? 'respondendo' : `NÃO (${p})`}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  principal().catch((e) => { console.error(e.message); process.exitCode = 1 })
}
