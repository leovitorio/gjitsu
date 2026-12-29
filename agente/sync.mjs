/*
 * Agente de catraca GJITSU × Control iD
 * -------------------------------------
 * Roda na REDE LOCAL da academia (onde a catraca é alcançável). Ele é GUIADO
 * PELA TELA: lê as catracas cadastradas em `catracas` (IP, senha, academia,
 * sentido) — a tela é a fonte da verdade. Atende
 * SÓ as catracas da academia indicada em `academiaId` no config.json. A cada ciclo, para cada catraca ativa:
 *   1. lê no GJITSU os alunos ATIVOS da academia e quem está em dia;
 *   2. cadastra/atualiza cada aluno na catraca (nome + foto para o facial);
 *   3. libera quem está em dia e bloqueia quem está em atraso;
 *   4. escreve de volta `ultima_sync_em`, o resultado e `ultimo_contato_at`.
 * O botão "Sincronizar agora" da tela grava `sync_solicitado_em`; o agente vê
 * e roda na hora, sem esperar o intervalo.
 *
 * É server-side: usa a SERVICE ROLE KEY (ignora a RLS, lê todos os alunos e a
 * senha do equipamento). Guarde o config.json com cuidado.
 *
 * Uso:
 *   node sync.mjs academias   → lista as academias (id e nome)
 *   node sync.mjs once         → roda UM ciclo e sai
 *   node sync.mjs              → roda em laço (honra o botão e o intervalo)
 */
import { readFileSync } from 'node:fs'

const cfg = JSON.parse(readFileSync(new URL('./config.json', import.meta.url)))
const SB = cfg.supabaseUrl.replace(/\/+$/, '')
const SBH = {
  apikey: cfg.serviceKey,
  Authorization: `Bearer ${cfg.serviceKey}`,
  'Content-Type': 'application/json',
}
// Cada agente atende SÓ a academia do seu config.json: outra academia pode ter
// uma catraca com o mesmo IP local, e os comandos dela não são para esta rede.
const DA_ACADEMIA = `&academia_id=eq.${encodeURIComponent(cfg.academiaId || '')}`
const INTERVALO = (cfg.intervaloSegundos || 60) * 1000
const POLL = 10_000 // de quanto em quanto o laço verifica pedidos do botão
const ACAO_VALIDADE = 2 * 60_000 // pedido de botão mais velho que isso é descartado
const ACAO_POLL = 1_000           // de quanto em quanto o laço dos botões olha o banco
                                  // (e rearma a liberação do acesso contínuo)
const MENS_POLL = 3_000           // de quanto em quanto procura mensalidade lançada/alterada
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)

/* ----------------------------- Supabase -------------------------------- */
async function sbGet(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: SBH })
  if (!r.ok) throw new Error(`Supabase GET ${path}: ${r.status} ${await r.text()}`)
  return r.json()
}
async function sbPatch(path, body) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method: 'PATCH', headers: { ...SBH, Prefer: 'return=minimal' }, body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`Supabase PATCH ${path}: ${r.status} ${await r.text()}`)
}
async function sbRpc(fn, body) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: SBH, body: JSON.stringify(body) })
  if (!r.ok) throw new Error(`Supabase RPC ${fn}: ${r.status} ${await r.text()}`)
  return r.json()
}

/* ----------------------------- Catraca --------------------------------- */
async function cat(ip, cmd, body, sessao) {
  const url = `http://${ip}/${cmd}.fcgi${sessao ? `?session=${sessao}` : ''}`
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const txt = await r.text()
  if (!r.ok) throw new Error(`Catraca ${cmd}: ${r.status} ${txt}`)
  return txt ? JSON.parse(txt) : {}
}
async function login(c) {
  const r = await cat(c.ip, 'login', { login: c.login, password: c.senha })
  if (!r.session) throw new Error('Login na catraca não devolveu sessão.')
  return r.session
}
async function acharUsuario(c, s, registration) {
  const r = await cat(c.ip, 'load_objects', {
    object: 'users', fields: ['id', 'registration', 'end_time'], where: { users: { registration } },
  }, s)
  return (r.users && r.users[0]) || null
}
async function criarUsuario(c, s, registration, nome, endTime) {
  const r = await cat(c.ip, 'create_objects', {
    object: 'users', values: [{ registration, name: nome, begin_time: 0, end_time: endTime }],
  }, s)
  return r.ids && r.ids[0]
}
async function atualizarValidade(c, s, registration, endTime) {
  await cat(c.ip, 'modify_objects', { object: 'users', values: [{ end_time: endTime }], where: { users: { registration } } }, s)
}
async function removerUsuario(c, s, registration) {
  // tira o membro da Lista de Usuários da catraca (e, com ele, o facial)
  await cat(c.ip, 'destroy_objects', { object: 'users', where: { users: { registration } } }, s)
}
async function garantirGrupo(c, s, deviceUserId) {
  try { await cat(c.ip, 'create_objects', { object: 'user_groups', values: [{ user_id: deviceUserId, group_id: 1 }] }, s) } catch {}
}
async function enviarFotoCatraca(c, s, deviceUserId, base64) {
  // `timestamp` (epoch em segundos) é obrigatório — sem ele o equipamento recusa
  const r = await cat(c.ip, 'user_set_image_list',
    { user_images: [{ user_id: deviceUserId, image: base64, timestamp: Math.floor(Date.now() / 1000) }] }, s)
  const ok = r?.results?.[0]?.success
  if (ok === false) throw new Error(r?.results?.[0]?.errors?.[0]?.message || 'foto recusada pelo facial')
}

/* ------------------------- Comandos dos botões ------------------------- */
// Modo de operação da catraca (iDBlock Next → sec_box.catra_default_fsm):
//   0 = ambos controlados · 1 = ambos LIBERADOS (acesso livre)
//   2 = anti-horário liberado · 3 = horário liberado (ex.: saída livre)
async function lerFsm(c, s) {
  try {
    const r = await cat(c.ip, 'get_configuration', { sec_box: ['catra_default_fsm'] }, s)
    return r?.sec_box?.catra_default_fsm ?? null
  } catch { return null }
}
async function escreverFsm(c, s, valor) {
  await cat(c.ip, 'set_configuration', { sec_box: { catra_default_fsm: String(valor) } }, s)
}

// Os botões liberam SEMPRE nos dois sentidos (allow=both / fsm=1).
//
// LIBERAR_UMA: um giro, para qualquer lado (visitante / novo aluno).
// ABRIR_CONTINUO: grava fsm=1 (ambos liberados). O primário só repassa a
//   configuração ao controlador da catraca a cada catra_config_sync_period, então
//   um allow=both vai junto: libera NA HORA enquanto o repasse não chega.
// FECHAR_CONTINUO: restaura o estado normal guardado quando ligou (fsm_normal).
//   Sem ele, "0" — ambos controlados. Nunca "3": com catra_side_to_enter=0 o
//   giro horário é a ENTRADA, e restaurar 3 deixaria a entrada livre.
async function comandar(c, s, acao) {
  if (acao === 'LIBERAR_UMA') {
    await cat(c.ip, 'execute_actions', { actions: [{ action: 'catra', parameters: 'allow=both' }] }, s)
    return { resultado: 'Liberação avulsa enviada (os dois sentidos).', continuo: c.acesso_continuo === true }
  }
  if (acao === 'ABRIR_CONTINUO') {
    const atual = await lerFsm(c, s)
    // guarda o estado normal (o que não é "livre") para restaurar depois
    const normal = atual && atual !== '1' ? atual : (c.fsm_normal || '0')
    await escreverFsm(c, s, '1')
    try { await cat(c.ip, 'execute_actions', { actions: [{ action: 'catra', parameters: 'allow=both' }] }, s) } catch {}
    return { resultado: 'Acesso contínuo ligado (os dois sentidos liberados).', continuo: true, fsmNormal: normal }
  }
  if (acao === 'FECHAR_CONTINUO') {
    await escreverFsm(c, s, c.fsm_normal || '0')
    return { resultado: 'Acesso contínuo desligado (controle normal).', continuo: false }
  }
  throw new Error('ação desconhecida: ' + acao)
}

/* ------------------- Passagens (access_logs) → presença ---------------- */
// resolve o id do usuário no equipamento → registration (= id do aluno no GJITSU)
async function registrationDeId(c, s, deviceId, cache) {
  if (cache.has(deviceId)) return cache.get(deviceId)
  let reg = null
  try {
    const r = await cat(c.ip, 'load_objects',
      { object: 'users', fields: ['id', 'registration'], where: { users: { id: deviceId } } }, s)
    reg = r.users?.[0]?.registration || null
  } catch {}
  cache.set(deviceId, reg)
  return reg
}
// Lê os registros de acesso novos (desde o cursor) e, para cada passagem de um
// aluno nosso, chama registrar_passagem_catraca. Na 1ª vez só marca o ponto de
// partida (não gera presença retroativa do histórico do equipamento).
// OBS: a consulta de access_logs (campos/limite) pode precisar de ajuste fino no
// equipamento real — não deu para validar fora da rede.
async function lerPassagens(c, s) {
  const cursor = Number(c.ultimo_log_id || 0)
  const r = await cat(c.ip, 'load_objects',
    { object: 'access_logs', fields: ['id', 'time', 'event', 'user_id'], order: ['id'], limit: 1000 }, s)
  const logs = (r.access_logs || [])
    .filter((l) => Number(l.id) > cursor)
    .sort((a, b) => Number(a.id) - Number(b.id))
  if (!logs.length) return { novoCursor: cursor, presencas: 0 }

  const maxId = Math.max(...logs.map((l) => Number(l.id)))
  if (!cursor) return { novoCursor: maxId, presencas: 0, inicial: true } // 1ª ativação: só marca

  const cache = new Map()
  let presencas = 0
  for (const l of logs) {
    const uid = Number(l.user_id)
    if (!uid) continue
    const reg = await registrationDeId(c, s, uid, cache)
    if (!reg) continue
    try {
      await sbRpc('registrar_passagem_catraca', {
        p_catraca: c.id,
        p_aluno: reg,
        p_quando: new Date(Number(l.time) * 1000).toISOString(),
        p_device_event: Number(l.id),
      })
      presencas++
    } catch (e) { log(`  passagem ${l.id}: ${e.message}`) }
  }
  return { novoCursor: maxId, presencas }
}

/* --------------------- GJITSU → dados dos membros ---------------------- */
// TODOS os membros ATIVOS da academia (alunos, mestres, professores, ADM).
// Só o ALUNO é liberado conforme a mensalidade; os demais passam sempre.
async function membrosDaAcademia(academiaId) {
  const rows = await sbGet(
    `academia_membros?select=user_id,role,profiles(nome,avatar_url)` +
    `&academia_id=eq.${academiaId}&status=eq.ATIVO`,
  )
  return rows.map((r) => ({
    id: r.user_id,
    role: r.role,
    nome: (r.profiles?.nome || '').trim() || 'Membro',
    avatar: r.profiles?.avatar_url || null,
  }))
}
// ---------------------------------------------------------------------------
// Quem está EM DIA — a mesma regra do selo "Em dia" da coluna Mensalidade da
// lista de alunos (SituacaoMensalidade em src/pages/Alunos.jsx):
//   * matrícula trancada .................................. não passa
//   * algum mês vencido em aberto (não suspenso) .......... não passa
//   * mês corrente PAGO ou ISENTO, ou pago adiantado
//     (alguma mensalidade paga de competência >= mês atual)  passa
//   * o resto — "A vencer", "Sem lançamento no mês",
//     "Sem mensalidade" ...................................... não passa
// Três consultas por academia, em vez de uma chamada por aluno.
// "Hoje" é o de Brasília, como no banco.
// ---------------------------------------------------------------------------
async function alunosEmDia(academiaId) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }) // AAAA-MM-DD
  const mes = hoje.slice(0, 8) + '01'
  const daAcademia = `filiais!inner(academia_id)&filiais.academia_id=eq.${academiaId}`

  const [pagos, vencidas, trancados] = await Promise.all([
    sbGet(`mensalidades?select=aluno_id,${daAcademia}&status=in.(PAGA,ISENTA)&competencia=gte.${mes}`),
    sbGet(`mensalidades?select=aluno_id,${daAcademia}&status=in.(PENDENTE,ATRASADA)&suspensa=eq.false&vencimento=lt.${hoje}`),
    sbGet(`contratos?select=aluno_id,${daAcademia}&status=eq.TRANCADA`),
  ])
  const fora = new Set([...vencidas, ...trancados].map((r) => r.aluno_id))
  return new Set(pagos.map((r) => r.aluno_id).filter((id) => !fora.has(id)))
}

async function baixarFoto(avatar) {
  if (!avatar) return null
  try {
    // o bucket `avatares` é privado: a URL `/object/public/...` dá 400.
    // Extraímos o caminho depois de /avatares/ e baixamos pelo endpoint
    // AUTENTICADO com a service key.
    const m = String(avatar).match(/\/avatares\/(.+)$/)
    const caminho = m ? m[1] : String(avatar).replace(/^avatares\//, '')
    const url = `${SB}/storage/v1/object/avatares/${caminho}`
    const r = await fetch(url, { headers: { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` } })
    if (!r.ok) return null
    const buf = Buffer.from(await r.arrayBuffer())
    if (buf.length === 0 || buf.length > 1_000_000) return null
    return buf.toString('base64')
  } catch { return null }
}

/* ----------------------- Sincronismo de UMA catraca -------------------- */
async function sincronizar(c, sExistente) {
  const s = sExistente || await login(c)
  const membros = await membrosDaAcademia(c.academia_id)
  // se a consulta falhar, o sincronismo para aqui: sem saber quem está em dia,
  // é melhor não mexer na catraca do que retirar todo mundo dela
  const emDiaSet = await alunosEmDia(c.academia_id)
  let liberados = 0, bloqueados = 0, removidos = 0, semFoto = 0, novos = 0, fotos = 0, erros = 0
  let mensalidade = 0

  for (const a of membros) {
    try {
      // Só entra na catraca quem tem FOTO cadastrada; e, sendo ALUNO, com a
      // mensalidade EM DIA (mestre/professor/ADM não têm mensalidade).
      // Quem não cumprir é RETIRADO da lista de usuários da catraca.
      const temFoto = !!a.avatar
      const emDia = a.role === 'ALUNO' ? emDiaSet.has(a.id) : true
      const deveEntrar = temFoto && emDia
      const u = await acharUsuario(c, s, a.id)

      if (!deveEntrar) {
        if (u) { await removerUsuario(c, s, a.id); removidos++; log(`  retirado da catraca: ${a.nome}${emDia ? ' (sem foto)' : ' (mensalidade não está em dia)'}`) }
        if (!temFoto) semFoto++
        if (!emDia) mensalidade++
        bloqueados++
        continue
      }

      let deviceId
      if (!u) { deviceId = await criarUsuario(c, s, a.id, a.nome, 0); novos++ }
      else { deviceId = u.id; if (Number(u.end_time) !== 0) await atualizarValidade(c, s, a.id, 0) }
      await garantirGrupo(c, s, deviceId)
      if (cfg.enviarFoto !== false && !u) {
        const b64 = await baixarFoto(a.avatar)
        if (b64) { try { await enviarFotoCatraca(c, s, deviceId, b64); fotos++ } catch {} }
      }
      liberados++
    } catch (e) { erros++; log(`  erro no membro ${a.nome}: ${e.message}`) }
  }

  const resultado = { liberados, bloqueados, mensalidade, removidos, semFoto, novos, fotos, erros, membros: membros.length }
  // escreve de volta para a tela (só quando a catraca veio do banco)
  if (c.id) {
    try {
      await sbPatch(`catracas?id=eq.${c.id}`, {
        ultima_sync_em: new Date().toISOString(),
        ultimo_contato_at: new Date().toISOString(),
        ultima_sync_resultado: resultado,
      })
    } catch (e) { log('  aviso: não consegui gravar o status na tela:', e.message) }
  }
  log(`[${c.nome || c.ip}] ${JSON.stringify(resultado)}`)
  return resultado
}

/* ------------------------- Catracas a sincronizar ---------------------- */
// Da tela (banco). Se não houver nenhuma e o config tiver uma catraca avulsa,
// usa ela (modo de teste, sem escrever status de volta).
async function catracasDoBanco() {
  const base =
    'catracas?select=id,nome,academia_id,filial_id,ip,login,senha,sentido,ativo,' +
    'gerar_presenca,ultimo_log_id,acao_solicitada,acao_solicitada_em,acesso_continuo,' +
    'sync_solicitado_em,ultima_sync_em'
  try {
    // com fsm_normal; se o banco ainda não tem a coluna (schema antigo), sem ela
    try {
      return await sbGet(base.replace('acesso_continuo,', 'acesso_continuo,fsm_normal,') + '&ativo=eq.true' + DA_ACADEMIA)
    } catch {
      return await sbGet(base + '&ativo=eq.true' + DA_ACADEMIA)
    }
  } catch (e) {
    log('aviso: não consegui ler catracas do banco (schema aplicado?):', e.message)
    return []
  }
}
function catracaDoConfig() {
  if (!cfg.academiaId || !cfg.catraca?.ip) return null
  return {
    id: null, nome: 'config.json', academia_id: cfg.academiaId,
    ip: cfg.catraca.ip, login: cfg.catraca.login || 'admin', senha: cfg.catraca.senha || '',
    sentido: cfg.catraca.sentido || 'clockwise',
  }
}

/* ------------------------------- Modos --------------------------------- */
async function umCiclo() {
  let cats = await catracasDoBanco()
  if (!cats.length) { const f = catracaDoConfig(); if (f) cats = [f] }
  if (!cats.length) { log('Nenhuma catraca para sincronizar (cadastre na tela ou preencha o config).'); return }
  for (const c of cats) { try { await sincronizar(c) } catch (e) { log(`[${c.nome || c.ip}] falha: ${e.message}`) } }
}

// Academias com mensalidade mexida desde o último sincronismo. Quem marca é o
// lacoMensalidades; quem sincroniza é SEMPRE o laco — um só, para dois
// sincronismos nunca mexerem na mesma catraca ao mesmo tempo.
const mensalidadeMudou = new Set()
let acordado = false   // pediram para não esperar o POLL
let despertar = null   // encerra a espera em curso
function acordarLaco() { acordado = true; if (despertar) despertar() }
async function esperar(ms) {
  if (!acordado) {
    await new Promise((r) => {
      const t = setTimeout(r, ms)
      despertar = () => { clearTimeout(t); r() }
    })
    despertar = null
  }
  acordado = false
}

// "Retrato" do financeiro da academia: quantas linhas há e quando a última foi
// alterada. Lançar, dar baixa, editar, excluir e trancar mudam um dos dois.
async function retrato(tabela, academiaId) {
  const r = await fetch(
    `${SB}/rest/v1/${tabela}?select=updated_at,filiais!inner(academia_id)` +
    `&filiais.academia_id=eq.${academiaId}&order=updated_at.desc&limit=1`,
    { headers: { ...SBH, Prefer: 'count=exact' } },
  )
  if (!r.ok) throw new Error(`Supabase ${tabela}: ${r.status} ${await r.text()}`)
  const total = (r.headers.get('content-range') || '').split('/')[1]
  const [ultima] = await r.json()
  return `${total}|${ultima?.updated_at || ''}`
}

// Lançou a mensalidade, a catraca atualiza sozinha: sem esperar o intervalo e
// sem clicar em "Sincronizar".
async function lacoMensalidades() {
  const visto = new Map() // academia_id -> último retrato
  for (;;) {
    try {
      const cats = await sbGet('catracas?select=academia_id&ativo=eq.true' + DA_ACADEMIA)
      for (const ac of new Set(cats.map((c) => c.academia_id))) {
        const atual = (await Promise.all([retrato('mensalidades', ac), retrato('contratos', ac)])).join(' ')
        const antes = visto.get(ac)
        visto.set(ac, atual)
        // a 1ª leitura é só o ponto de partida: o laco já sincroniza ao iniciar
        if (antes !== undefined && antes !== atual) { mensalidadeMudou.add(ac); acordarLaco() }
      }
    } catch (e) { log('Falha ao verificar mensalidades:', e.message) }
    await new Promise((r) => setTimeout(r, MENS_POLL))
  }
}

async function laco() {
  const ultimoRun = new Map()      // id|ip -> epoch do último sync completo
  const ultimoPedido = new Map()   // id -> sync_solicitado_em já atendido
  let ultimoPulso = 0              // quando avisou a tela que está vivo
  for (;;) {
    try {
      let cats = await catracasDoBanco()
      if (!cats.length) { const f = catracaDoConfig(); if (f) cats = [f] }
      // retirado ANTES de sincronizar: o que for lançado durante o sincronismo
      // marca de novo e gera outro em seguida
      const mudaram = new Set(mensalidadeMudou)
      mensalidadeMudou.clear()
      const agora = Date.now()
      // pulsação: a tela mostra "agente offline" quando ultimo_contato_at envelhece
      if (agora - ultimoPulso >= 60_000) {
        ultimoPulso = agora
        for (const c of cats) {
          if (c.id) { try { await sbPatch(`catracas?id=eq.${c.id}`, { ultimo_contato_at: new Date().toISOString() }) } catch {} }
        }
      }
      for (const c of cats) {
        const chave = c.id || c.ip
        const venceuIntervalo = agora - (ultimoRun.get(chave) || 0) >= INTERVALO
        const pediram = c.sync_solicitado_em && c.sync_solicitado_em !== ultimoPedido.get(c.id)
        const mudou = mudaram.has(c.academia_id)
        const lePassagens = Boolean(c.id) && c.gerar_presenca !== false

        if (!venceuIntervalo && !pediram && !mudou && !lePassagens) continue

        let s
        try { s = await login(c) } catch (e) { log(`[${c.nome || c.ip}] login falhou: ${e.message}`); if (mudou) mensalidadeMudou.add(c.academia_id); continue }

        // 2) presença pelas passagens (a cada verificação)
        if (lePassagens) {
          try {
            const r = await lerPassagens(c, s)
            if (r && r.novoCursor !== Number(c.ultimo_log_id || 0)) {
              await sbPatch(`catracas?id=eq.${c.id}`, {
                ultimo_log_id: r.novoCursor, ultimo_contato_at: new Date().toISOString(),
              })
              if (r.presencas) log(`[${c.nome || c.ip}] ${r.presencas} passagem(ns) → presença`)
            }
          } catch (e) { log(`[${c.nome || c.ip}] passagens: ${e.message}`) }
        }

        // 3) sincronismo de usuários (intervalo, botão ou mensalidade lançada),
        //    reaproveitando a sessão
        if (venceuIntervalo || pediram || mudou) {
          if (mudou) log(`[${c.nome || c.ip}] mensalidade alterada: sincronizando`)
          if (pediram) { log(`[${c.nome || c.ip}] sincronismo pedido pela tela`); ultimoPedido.set(c.id, c.sync_solicitado_em) }
          try { await sincronizar(c, s) } catch (e) { log(`[${c.nome || c.ip}] falha: ${e.message}`) }
          ultimoRun.set(chave, Date.now())
        }
      }
    } catch (e) { log('Falha no laço:', e.message) }
    await esperar(POLL)
  }
}

/* ----------------------- Laço RÁPIDO dos botões ----------------------- */
// Separado do laço de sincronismo de propósito: um sincronismo com muitos alunos
// leva segundos, e o visitante não pode ficar esperando na catraca por isso.
// A consulta só traz catraca com pedido pendente — barata o bastante para rodar
// a cada ACAO_POLL. A sessão da catraca é reaproveitada (login só quando cai).
const sessoes = new Map() // id -> session
async function sessao(c, nova = false) {
  if (!nova && sessoes.has(c.id)) return sessoes.get(c.id)
  const s = await login(c)
  sessoes.set(c.id, s)
  return s
}
async function liberarAmbos(c) {
  const corpo = { actions: [{ action: 'catra', parameters: 'allow=both' }] }
  try { await cat(c.ip, 'execute_actions', corpo, await sessao(c)) }
  catch { await cat(c.ip, 'execute_actions', corpo, await sessao(c, true)) } // sessão expirada
}
async function executarAcao(c) {
  const idade = Date.now() - Date.parse(c.acao_solicitada_em)
  // Pedido velho não é executado: se o agente ficou desligado, girar a catraca
  // minutos depois do clique abriria a passagem para ninguém.
  if (idade > ACAO_VALIDADE) {
    log(`[${c.nome || c.ip}] ${c.acao_solicitada} ignorado: pedido de ${Math.round(idade / 60000)} min atrás`)
    await sbPatch(`catracas?id=eq.${c.id}&acao_solicitada_em=eq.${encodeURIComponent(c.acao_solicitada_em)}`, {
      acao_solicitada: null,
      acao_executada_em: new Date().toISOString(),
      acao_resultado: 'Pedido expirado: o agente estava desligado quando você clicou. Clique de novo.',
      ultimo_contato_at: new Date().toISOString(),
    })
    return
  }
  let r
  try {
    try { r = await comandar(c, await sessao(c), c.acao_solicitada) }
    catch { r = await comandar(c, await sessao(c, true), c.acao_solicitada) } // sessão expirada: refaz o login
  } catch (e) {
    log(`[${c.nome || c.ip}] ${c.acao_solicitada} falhou: ${e.message}`)
    await sbPatch(`catracas?id=eq.${c.id}`, {
      acao_solicitada: null, acao_executada_em: new Date().toISOString(), acao_resultado: 'ERRO: ' + e.message,
    })
    return
  }
  log(`[${c.nome || c.ip}] ${c.acao_solicitada}: ${r.resultado} (${idade} ms após o clique)`)
  const patch = {
    acao_solicitada: null,
    acao_executada_em: new Date().toISOString(),
    acao_resultado: r.resultado,
    acesso_continuo: r.continuo,
    ultimo_contato_at: new Date().toISOString(),
  }
  if (r.fsmNormal !== undefined) patch.fsm_normal = r.fsmNormal
  // só limpa o pedido que foi executado: se outro clique chegou nesse meio-tempo,
  // ele continua pendente para a próxima volta
  const filtro = `catracas?id=eq.${c.id}&acao_solicitada_em=eq.${encodeURIComponent(c.acao_solicitada_em)}`
  try { await sbPatch(filtro, patch) }
  catch (e2) {
    if (!('fsm_normal' in patch)) throw e2
    delete patch.fsm_normal // banco sem a coluna (schema antigo)
    await sbPatch(filtro, patch)
  }
}
async function lacoAcoes() {
  for (;;) {
    try {
      const cats = await sbGet(
        'catracas?select=id,nome,ip,login,senha,acao_solicitada,acao_solicitada_em,acesso_continuo,fsm_normal' +
        '&ativo=eq.true&or=(acao_solicitada.not.is.null,acesso_continuo.eq.true)' + DA_ACADEMIA,
      )
      for (const c of cats) {
        if (c.acao_solicitada && c.acao_solicitada_em) {
          try { await executarAcao(c) } catch (e) { log(`[${c.nome || c.ip}] ação: ${e.message}`) }
          continue // o estado de acesso_continuo mudou: a próxima volta já lê o novo
        }
        // ACESSO CONTÍNUO = allow=both rearmado a cada volta.
        // Nesta catraca o fsm=1 é aceito pela configuração mas NÃO solta o giro;
        // o comando direto solta. Cada allow vale até uma passagem (ou
        // catra_timeout), então reenviar a cada ACAO_POLL mantém os dois
        // sentidos livres. Se o agente cair, a catraca volta sozinha ao
        // controle normal — falha segura, em vez de ficar aberta.
        if (c.acesso_continuo) {
          try { await liberarAmbos(c) } catch (e) { log(`[${c.nome || c.ip}] contínuo: ${e.message}`) }
        }
      }
    } catch (e) { log('Falha no laço de ações:', e.message) }
    await new Promise((r) => setTimeout(r, ACAO_POLL))
  }
}

async function listarAcademias() {
  const rows = await sbGet('academias?select=id,nome,status&order=nome')
  console.log('\nAcademias no GJITSU:\n')
  for (const a of rows) console.log(`  ${a.id}  ${a.nome}  (${a.status})`)
  console.log('')
}

const modo = process.argv[2]
;(async () => {
  try {
    if (modo === 'academias') return void (await listarAcademias())
    if (!/^[0-9a-f-]{36}$/i.test(cfg.academiaId || '')) {
      throw new Error('Preencha o academiaId no config.json (veja: node sync.mjs academias).')
    }
    if (modo === 'once') return void (await umCiclo())
    log('Agente iniciado. Verificando a cada', POLL / 1000, 's; sync completo a cada', INTERVALO / 1000, 's.')
    log('Botões da tela verificados a cada', ACAO_POLL / 1000, 's.')
    log('Mensalidades verificadas a cada', MENS_POLL / 1000, 's.')
    await Promise.all([laco(), lacoAcoes(), lacoMensalidades()])
  } catch (e) { console.error('ERRO:', e.message); process.exit(1) }
})()
