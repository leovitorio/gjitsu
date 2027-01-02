/*
 * Roda o schema.sql num banco de teste e confere quem recebe cada notificação,
 * as permissões e que rodar o arquivo de novo não apaga nada.
 * É a trava do workflow "Atualizar banco": se falhar, o banco real não é tocado.
 */
import { banco } from './base.mjs'
import fs from 'fs'
import os from 'os'
import path from 'path'
const ORIG = new URL('../sql/schema.sql', import.meta.url)
const tmp = path.join(os.tmpdir(), 'gjitsu-schema-teste.sql')
// o relógio do teste pode cair fora das 8h-21h: abre a janela só na cópia
fs.writeFileSync(tmp, fs.readFileSync(ORIG, 'utf8').replace('between 8 and 20', 'between 0 and 23'))
const db = await banco(tmp)
let ok = 0, ruim = 0
const conf = (nome, a, b) => { const x = JSON.stringify(a), y = JSON.stringify(b); x === y ? ok++ : (ruim++, console.log('FALHOU', nome, '\n  veio', x, '\n  era ', y)) }
const q = async (s, p) => (await db.query(s, p)).rows
const como = (id) => q(`select set_config('app.uid', $1, false)`, [id ?? ''])
const P = {}
const pessoa = async (n) => {
  const id = (await q(`insert into auth.users(email, raw_user_meta_data) values ($1, jsonb_build_object('nome',$2::text)) returning id`, [n + '@x.x', n + ' Silva']))[0].id
  await q(`insert into profiles(id,nome,email) values ($1,$2,$3) on conflict (id) do update set nome=excluded.nome`, [id, n + ' Silva', n + '@x.x'])
  P[n] = id; return id
}
for (const n of ['adm','dono','mestre','prof','prof2','aluno','aluno2','pai','filho','outro','semapp']) await pessoa(n)
const nome = (id) => Object.keys(P).find(k => P[k] === id)
await db.exec(`alter table profiles disable trigger user`)
await q(`update profiles set responsavel_id=$1 where id=$2`, [P.pai, P.filho])
await db.exec(`alter table academias disable trigger user; alter table filiais disable trigger user; alter table academia_membros disable trigger user; alter table membros disable trigger user; alter table mensalidades disable trigger user`)
const ac = (await q(`insert into academias(nome,slug,dono_id) values('GB','gb',$1) returning id`, [P.dono]).catch(() => q(`insert into academias(nome,dono_id) values('GB',$1) returning id`, [P.dono])))[0].id
const ac2 = (await q(`insert into academias(nome,slug,dono_id) values('Outra','outra',$1) returning id`, [P.outro]).catch(() => q(`insert into academias(nome,dono_id) values('Outra',$1) returning id`, [P.outro])))[0].id
const [f1, f2] = [ (await q(`insert into filiais(academia_id,nome) values($1,'U1') returning id`,[ac]))[0].id, (await q(`insert into filiais(academia_id,nome) values($1,'U2') returning id`,[ac]))[0].id ]
const m = (u, r, f, a = ac) => q(`insert into academia_membros(academia_id,user_id,role,filial_id) values($1,$2,$3,$4) on conflict (academia_id,user_id) do update set role=excluded.role, filial_id=excluded.filial_id, status='ATIVO'`, [a, P[u], r, f])
await m('dono','MESTRE_ADM',null); await m('mestre','MESTRE',f1); await m('prof','PROFESSOR',f1); await m('prof2','PROFESSOR',f2)
await m('aluno','ALUNO',f1); await m('aluno2','ALUNO',f2); await m('filho','ALUNO',f1); await m('semapp','ALUNO',f1); await m('outro','ALUNO',null,ac2)

const k1 = 'B'.padEnd(87, 'a'), k2 = 'c'.repeat(22)
const insc = async (n, ep = `https://fcm.googleapis.com/fcm/send/${n}`) => { await como(P[n]); await q(`select salvar_inscricao_push($1,$2,$3,'Android')`, [ep, k1, k2]); await como() }
for (const n of Object.keys(P)) if (n !== 'semapp') await insc(n)
const novos = async () => { const r = await q(`select user_id, titulo, corpo, url from notificacoes_fila where enviada_em is null order by created_at`); await q('delete from notificacoes_fila'); return r }
const quem = (r) => r.map(x => nome(x.user_id)).sort()
const pings = async () => { const n = (await q('select count(*)::int c from net.pedidos'))[0].c; await q('delete from net.pedidos'); return n }
await novos(); await pings()

// avisos
const aviso = (extra = {}) => { const o = { academia_id: ac, titulo: 'Feriado', mensagem: 'Sem aula', autor_id: P.mestre, ...extra }; const k = Object.keys(o); return q(`insert into avisos(${k}) values(${k.map((_, i) => '$' + (i + 1))}) returning id`, Object.values(o)) }
let id = (await aviso())[0].id
let r = await novos(); conf('aviso todos', quem(r), ['aluno','aluno2','dono','filho','pai','prof','prof2']); conf('aviso texto', r[0].corpo, 'GB: Sem aula'); conf('um ping só', await pings(), 1)
await aviso({ destino: 'ALUNOS' }); conf('aviso alunos', quem(await novos()), ['aluno','aluno2','filho','pai'])
await aviso({ destino: 'EQUIPE' }); conf('aviso equipe', quem(await novos()), ['dono','prof','prof2'])
await aviso({ filial_id: f2 }); conf('aviso unidade', quem(await novos()), ['aluno2','prof2'])
await aviso({ ativo: false }).then(async x => { conf('inativo', await novos(), []); await q('update avisos set ativo=true where id=$1', [x[0].id]); conf('reativado', (await novos()).length, 7) })
const prog = (await aviso({ publicado_em: new Date(Date.now() + 864e5).toISOString() }))[0].id
conf('programado espera', await novos(), [])
await q(`update avisos set publicado_em=now()-interval '1 hour' where id<>$1`, [prog]); await q(`delete from avisos where id<>$1`, [prog]); await novos()
await db.exec('alter table avisos disable trigger trg_notificar'); await q(`update avisos set publicado_em=now()-interval '2 hours' where id=$1`, [prog]); await db.exec('alter table avisos enable trigger trg_notificar')
await pings(); await q('select rotina_notificacoes()'); conf('programado: um ping', await pings(), 1); conf('programado saiu', (await q('select count(*)::int c from notificacoes_fila where enviada_em is null'))[0].c, 7); conf('quem não ativou recebe só no sininho', (await q('select user_id from notificacoes_fila where enviada_em is not null')).map(x => nome(x.user_id)), ['semapp'])
await q('select rotina_notificacoes()'); conf('não repete', (await novos()).length, 7)
await pings(); await q('select rotina_notificacoes()'); await novos(); await pings()
await q('delete from avisos')
const hoje = (await q(`select (now() at time zone 'America/Sao_Paulo')::date::text d`))[0].d, dia = +hoje.slice(8)
await db.exec('alter table avisos disable trigger trg_notificar')
await aviso({ recorrente: true, dia_inicio: dia, dia_fim: dia, titulo: 'Rec' }); await aviso({ recorrente: true, dia_inicio: dia > 1 ? dia - 1 : 1, dia_fim: dia > 1 ? dia : 5, titulo: 'Rec2' })
await db.exec('alter table avisos enable trigger trg_notificar')
await q('select rotina_notificacoes()'); r = await novos(); conf('recorrente só no 1º dia', [...new Set(r.map(x => x.titulo))], dia > 1 ? ['Rec'] : ['Rec','Rec2'])
await q('delete from avisos')

// pessoais
await como(P.prof)
await q(`insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'segredo do aluno')`, [ac, P.filho, P.prof]); r = await novos()
conf('feedback', quem(r), ['filho','pai']); conf('feedback sem conteúdo', r.some(x => x.corpo.includes('segredo')), false); conf('nome do dependente', r.find(x => nome(x.user_id) === 'pai').corpo.startsWith('filho: '), true)
await db.exec('alter table graduacoes disable trigger user; alter table graduacoes enable trigger trg_notificar')
await q(`insert into graduacoes(aluno_id,academia_id,faixa,concedida_por) values($1,$2,'AZUL',$3)`, [P.aluno, ac, P.prof]); conf('graduação', quem(await novos()), ['aluno'])
await q(`insert into graduacoes(aluno_id,academia_id,faixa,concedida_por) values($1,$2,'AZUL',$1)`, [P.aluno2, ac]); conf('declarada', await novos(), [])
await q(`insert into graduacoes(aluno_id,academia_id,faixa,concedida_por,data) values($1,$2,'BRANCA',$3,'2020-01-01')`, [P.aluno2, ac, P.prof]); conf('histórico antigo', await novos(), [])
await como(P.outro)
await db.exec('alter table solicitacoes disable trigger user; alter table solicitacoes enable trigger trg_notificar')
const so = (await q(`insert into solicitacoes(academia_id,filial_id,user_id) values($1,$2,$3) returning id`, [ac, f1, P.outro]))[0].id; r = await novos()
conf('solicitação', quem(r), ['dono','mestre']); conf('texto solicitação', r[0].corpo, 'outro Silva quer entrar em GB.')
await como(P.mestre); await q(`update solicitacoes set status='APROVADA' where id=$1`, [so]); r = await novos(); conf('aprovada', [quem(r), r[0].titulo], [['outro'], 'Entrada aprovada'])
await como()
await db.exec('alter table aulas_experimentais disable trigger user; alter table aulas_experimentais enable trigger trg_notificar')
await q(`insert into aulas_experimentais(academia_id,filial_id,data,hora_inicio,nome,telefone,consentimento_em) values($1,$2,'2027-01-05','19:30','Bia','11',now())`, [ac, f1]); r = await novos()
conf('experimental', quem(r), ['dono','mestre','prof']); conf('texto exp', r[0].corpo, 'Bia marcou para 05/01 às 19:30 em GB.')
await como(P.aluno); await db.exec('alter table pedidos_loja disable trigger user; alter table pedidos_loja enable trigger trg_notificar')
const pe = (await q(`insert into pedidos_loja(academia_id,user_id,produto_nome,preco_unitario) values($1,$2,'Kimono',300) returning id`, [ac, P.aluno]))[0].id; conf('pedido', quem(await novos()), ['dono','mestre'])
await como(P.mestre); await q(`update pedidos_loja set pago=true where id=$1`, [pe]); conf('pago não avisa', await novos(), [])
await q(`update pedidos_loja set status='CONFIRMADO' where id=$1`, [pe]); r = await novos(); conf('confirmado', [quem(r), r[0].titulo], [['aluno'], 'Pedido confirmado']); await como()

// mensalidades
const mens = (u, d, st = 'PENDENTE', susp = false) => q(`insert into mensalidades(aluno_id,filial_id,competencia,valor,vencimento,status,suspensa) values($1,$2,date_trunc('month',$3::date)::date,150,$3::date,$4,$5)`, [P[u], f1, d, st, susp])
const menos = (n) => new Date(Date.parse(hoje) - n * 864e5).toISOString().slice(0, 10)
await mens('filho', hoje); await mens('aluno', menos(3), 'ATRASADA'); await mens('aluno2', menos(1)); await mens('prof', hoje, 'PAGA'); await mens('prof2', hoje, 'PENDENTE', true)
await pings(); await q('select rotina_notificacoes()'); r = await novos()
conf('mensalidade', r.map(x => nome(x.user_id) + '|' + x.titulo).sort(), ['aluno|Mensalidade em aberto','filho|Mensalidade vence hoje','pai|Mensalidade vence hoje']); conf('sem valor', r.some(x => x.corpo.includes('150')), false); conf('mensalidades num ping só', await pings(), 1)
await q('delete from mensalidades')

// fila, retentativa e permissões
await como(P.aluno); conf('teste', (await q('select testar_notificacao() t'))[0].t, true); await q('select testar_notificacao()'); await como()
let l = await q('select * from pegar_notificacoes(10)'); conf('lote', [l.length, l[0].endpoint], [1, 'https://fcm.googleapis.com/fcm/send/aluno']); conf('lote vazio', (await q('select * from pegar_notificacoes(10)')).length, 0)
for (const n of [1, 1, 0]) { await q('select devolver_notificacoes($1)', [[l[0].id]]); conf('retentativa', (await q('select * from pegar_notificacoes(10)')).length, n) }
await pings(); await q(`update notificacoes_fila set enviada_em=null, tentativas=1, created_at=now()-interval '5 minutes'`); await q('select rotina_notificacoes()'); conf('rotina repete', await pings(), 1); await novos()
await como(P.aluno2); const salva = async () => (await q(`select salvar_inscricao_push('https://fcm.googleapis.com/fcm/send/novo',$1,$2) n`, [k1, k2]))[0].n; conf('inscrição nova', [await salva(), await salva()], [true, false]); await q(`select remover_inscricao_push('https://fcm.googleapis.com/fcm/send/novo')`); await como()
await insc('aluno2', 'https://fcm.googleapis.com/fcm/send/aluno'); conf('aparelho troca de dono', (await q(`select user_id from push_inscricoes where endpoint like '%/aluno'`)).map(x => nome(x.user_id)), ['aluno2'])
const falha = async (nome_, s, p) => { let e = false; try { await q(s, p) } catch { e = true } conf(nome_, e, true) }
await como(P.aluno)
for (const ep of ['http://fcm.googleapis.com/x','https://evil.com/fcm.googleapis.com/','https://evilgoogleapis.com/x','https://10.0.0.1/','https://a@evil.com/'])
  await falha('endpoint ' + ep, 'select salvar_inscricao_push($1,$2,$3)', [ep, k1, k2])
for (const ep of ['https://web.push.apple.com/Qx','https://updates.push.services.mozilla.com/wpush/v2/x','https://wns2-bn1p.notify.windows.com/w/?token=x']) { await q('select salvar_inscricao_push($1,$2,$3)', [ep, k1, k2]); ok++ }
for (const papel of ['authenticated','anon']) { await db.exec(`set role ${papel}`)
  for (const s of ['select * from push_config','select * from push_inscricoes','select * from notificacoes_fila','select * from pegar_notificacoes(1)','select disparar_notificacoes()','select rotina_notificacoes()',`select notificar(array[]::uuid[],'a','b','c','d')`,`select notificar_aviso(gen_random_uuid())`]) await falha(papel + ' ' + s, s)
  if (papel === 'authenticated') { await q('select testar_notificacao()'); ok++ } else await falha('anon testar', 'select testar_notificacao()')
  await db.exec('reset role') }
await db.exec('set role service_role'); await q('select segredo from push_config'); await q('select * from pegar_notificacoes(1)'); ok += 2; await db.exec('reset role'); await como()

// a direção vê o contato direto da catraca, mas nunca a senha dela
await db.exec('set role authenticated'); await q('select nuvem_contato_em, token_agente from catracas'); ok++
await falha('senha da catraca', 'select senha from catracas'); await db.exec('reset role')

// ---- lista de graduação e certificados
{
  await db.exec('alter table graduacoes enable trigger user'); await q('delete from graduacoes'); await q('delete from certificado_config'); await novos()
  const dia = async (n) => (await q("select ((now() at time zone 'America/Sao_Paulo')::date + $1::int)::text d", [n]))[0].d
  const tela = async (n) => { await db.exec('reset role'); await como(P[n]); await db.exec('set role authenticated') }, dono = async () => { await db.exec('reset role'); await como() }
  const recusa = async (n, trecho, s, p) => { let e = ''; try { await q(s, p) } catch (x) { e = x.message } conf('lista: ' + n, (e && e.includes(trecho)) || e || 'passou', true) }
  const nova = (d, t = 'Graduação de verão', a = ac) => q('insert into graduacao_listas(academia_id,titulo,data) values($1,$2,$3) returning id', [a, t, d]).then(x => x[0].id)
  const item = (l, u, f, g = 0) => q('insert into graduacao_lista_itens(lista_id,aluno_id,faixa,graus) values($1,$2,$3,$4) returning id', [l, P[u], f, g]).then(x => x[0].id)
  const vai = (l, u, v) => q('select responder_graduacao($1,$2,$3)', [l, P[u], v]), efetiva = async (l) => (await q('select efetivar_lista_graduacao($1) n', [l]))[0].n
  await tela('aluno'); await recusa('aluno não cria', 'security', 'insert into graduacao_listas(academia_id,titulo,data) values($1,$2,current_date)', [ac, 'Minha'])
  await tela('outro'); await recusa('de fora não cria', 'security', 'insert into graduacao_listas(academia_id,titulo,data) values($1,$2,current_date)', [ac, 'Minha'])
  await tela('prof'); await recusa('efetivação não é da tela', 'permission', 'insert into graduacao_listas(academia_id,titulo,data,efetivada_em) values($1,$2,current_date,now())', [ac, 'X1']); const L = await nova(await dia(5)); await dono()
  let r = await novos(); conf('a academia toda é convidada', quem(r), ['aluno', 'aluno2', 'dono', 'filho', 'mestre', 'pai', 'prof2']); conf('texto do convite', [r[0].titulo, r.find(x => nome(x.user_id) === 'aluno').corpo, r.find(x => nome(x.user_id) === 'pai').corpo.startsWith('filho: ')], ['Dia de graduação', 'Graduação de verão, ' + (await dia(5)).split('-').reverse().slice(0, 2).join('/') + '. Confirme sua presença no app.', true])
  await tela('prof'); await item(L, 'aluno', 'AZUL'); await item(L, 'filho', 'CINZA_BRANCA'); const i2 = await item(L, 'aluno2', 'BRANCA', 2); await q('delete from graduacao_lista_itens where aluno_id=$1', [P.aluno]); await item(L, 'aluno', 'AZUL'); /* tirar e pôr de novo não repete o aviso */ await recusa('professor não dá preta', 'security', 'insert into graduacao_lista_itens(lista_id,aluno_id,faixa) values($1,$2,$3)', [L, P.prof2, 'PRETA']); await recusa('aluno de fora', 'security', 'insert into graduacao_lista_itens(lista_id,aluno_id,faixa) values($1,$2,$3)', [L, P.outro, 'AZUL']); await recusa('grau demais', 'vai até', 'update graduacao_lista_itens set graus=5 where id=$1', [i2])
  await recusa('data futura', 'Efetive no dia', 'select efetivar_lista_graduacao($1)', [L]); await dono(); r = await novos(); conf('quem entra na lista é avisado', [quem(r), r[0].titulo, r.find(x => nome(x.user_id) === 'aluno').corpo], [['aluno', 'aluno2', 'filho', 'pai'], 'Você está na lista de graduação', 'Graduação de verão, ' + (await dia(5)).split('-').reverse().slice(0, 2).join('/') + '. Confirme sua presença no app.']); conf('o aviso não diz a faixa', r.some(x => /azul|cinza|branca|grau\b/i.test(x.titulo + x.corpo)), false)
  await tela('aluno'); conf('aluno não vê a lista', [(await q('select * from graduacao_listas')).length, (await q('select * from graduacao_lista_itens')).length, (await q('select * from certificado_config')).length], [0, 0, 0]); r = await q('select * from meus_convites_graduacao()'); conf('convite do aluno', [r.length, r[0].proprio, r[0].academia, r[0].vai, 'faixa' in r[0]], [1, true, 'GB', null, false])
  conf('nem na exportação', (await q('select meus_dados() d'))[0].d.listas_graduacao, [])
  await vai(L, 'aluno', true); conf('confirmou', (await q('select vai from meus_convites_graduacao()'))[0].vai, true); await recusa('não responde por outro', 'não está mais aberto', 'select responder_graduacao($1,$2,true)', [L, P.aluno2]); await recusa('nem direto na tabela', 'permission', 'insert into graduacao_presencas(lista_id,user_id,vai) values($1,$2,true)', [L, P.aluno2])
  await tela('pai'); r = await q('select * from meus_convites_graduacao()'); conf('convite do dependente', r.map(x => [nome(x.user_id), x.proprio]), [['filho', false]]); await vai(L, 'filho', true); await tela('outro'); conf('outra academia não é convidada', await q('select * from meus_convites_graduacao()'), [])
  await tela('prof'); await vai(L, 'aluno2', false); conf('equipe vê as respostas', (await q('select user_id, vai from graduacao_presencas')).map(x => nome(x.user_id) + x.vai).sort(), ['aluno2false', 'alunotrue', 'filhotrue']); await vai(L, 'aluno2', null); conf('volta a sem resposta', (await q('select * from graduacao_presencas')).length, 2)
  // reenviar a quem não respondeu (aluno e filho já responderam)
  await dono(); await novos(); await tela('aluno'); await recusa('aluno não reenvia', 'não encontrada', 'select lembrar_graduacao($1)', [L]); await tela('prof'); r = (await q('select lembrar_graduacao($1) j', [L]))[0].j; const faltam = (await q("select user_id from academia_membros where academia_id=$1 and status='ATIVO'", [ac])).map(x => nome(x.user_id)).filter(n => !['aluno', 'filho', 'prof'].includes(n)).sort()
  await dono(); let av = await novos(); conf('reenvia só a quem falta', [quem(av), av[0].titulo], [faltam.filter(n => n !== 'semapp'), 'Você vai à graduação?']); conf('conta quem não tem notificação', r, { sem_resposta: faltam.length, avisados: faltam.length - 1 }); await tela('prof'); await recusa('não repete em seguida', 'poucos minutos', 'select lembrar_graduacao($1)', [L]); await recusa('a hora não é da tela', 'permission', 'update graduacao_listas set lembrete_em=null where id=$1', [L])
  await dono(); await q('update graduacao_listas set lembrete_em=null'); await q('insert into graduacao_presencas(lista_id,user_id,vai) select $1, user_id, true from academia_membros where academia_id=$2 on conflict do nothing', [L, ac]); await tela('prof'); await recusa('todos responderam', 'Todos já responderam', 'select lembrar_graduacao($1)', [L]); await dono(); await q('delete from graduacao_presencas where user_id<>$1 and user_id<>$2', [P.aluno, P.filho]); await tela('prof')
  await q('update graduacao_listas set titulo=$1 where id=$2', ['Graduação 2026', L]); await dono(); conf('mudar o nome não avisa', [(await novos()).length, (await q('select * from graduacao_presencas')).length], [0, 2])
  await tela('prof'); await q('update graduacao_listas set data=$1 where id=$2', [await dia(0), L]); await dono(); r = await novos(); conf('mudar a data convida de novo', [r[0].titulo, (await q('select * from graduacao_presencas')).length], ['A graduação mudou de data', 0])
  await tela('aluno2'); await vai(L, 'aluno2', false); await tela('aluno'); await recusa('aluno não efetiva', 'não encontrada', 'select efetivar_lista_graduacao($1)', [L])
  // um problema segura a lista inteira
  await tela('prof'); await q("insert into graduacoes(aluno_id,academia_id,faixa,data,concedida_por) values($1,$2,'CINZA_BRANCA',current_date-9,$3)", [P.filho, ac, P.prof]); await recusa('já tem', 'filho Silva: já tem esta graduação', 'select efetivar_lista_graduacao($1)', [L]); conf('nada foi gravado', (await q('select * from graduacoes')).length, 1)
  await q('update graduacao_lista_itens set graus=1 where aluno_id=$1', [P.filho]); await dono(); await novos(); await tela('prof'); conf('efetiva junto, sem quem não foi', await efetiva(L), 2); r = await q('select aluno_id, faixa, graus, observacao, concedida_por from graduacoes where graus=1 or faixa=$1 order by faixa', ['AZUL']); conf('graduações', r.map(x => [nome(x.aluno_id), x.faixa, x.graus, x.observacao, nome(x.concedida_por)]), [['filho', 'CINZA_BRANCA', 1, 'Graduação 2026', 'prof'], ['aluno', 'AZUL', 0, 'Graduação 2026', 'prof']])
  r = await q('select aluno_id, faixa_anterior, graduacao_id is not null g from graduacao_lista_itens'); conf('de onde veio', r.map(x => [nome(x.aluno_id), x.faixa_anterior, x.g]).sort(), [['aluno', null, true], ['aluno2', null, false], ['filho', 'CINZA_BRANCA', true]]); conf('faixa do perfil', (await q('select faixa, graus from profiles where id=$1', [P.filho]))[0], { faixa: 'CINZA_BRANCA', graus: 1 })
  await recusa('uma vez só', 'já foi efetivada', 'select efetivar_lista_graduacao($1)', [L]); await q('delete from graduacao_listas where id=$1', [L]); await q('delete from graduacao_lista_itens'); conf('efetivada não se apaga', [(await q('select * from graduacao_listas')).length, (await q('select * from graduacao_lista_itens')).length], [1, 3]); await recusa('nem recebe mais gente', 'security', 'insert into graduacao_lista_itens(lista_id,aluno_id,faixa) values($1,$2,$3)', [L, P.semapp, 'AZUL'])
  await dono(); r = await novos(); conf('avisa os graduados', [quem(r), r[0].corpo.includes('certificado')], [['aluno', 'filho', 'pai'], true])
  // certificado
  const gs = (await q('select id from graduacoes order by created_at')).map(x => x.id), cert = () => q('select * from certificados($1)', [gs])
  await tela('prof'); await recusa('config é da direção', 'security', 'insert into certificado_config(academia_id,assinante) values($1,$2)', [ac, 'Eu']); await tela('mestre'); await q('insert into certificado_config(academia_id,cargo,cidade) values($1,$2,$3) on conflict (academia_id) do update set cargo=excluded.cargo', [ac, 'Faixa preta', 'São Paulo']); await recusa('assinatura só imagem', 'check', "update certificado_config set assinatura='http://x'", [])
  await tela('aluno'); r = await cert(); conf('aluno só tem o dele', r.map(x => [x.aluno, x.faixa, x.academia, x.assinante, x.cargo, x.cidade]), [['aluno Silva', 'AZUL', 'GB', 'prof Silva', 'Faixa preta', 'São Paulo']]); await tela('pai'); conf('responsável tem os do filho', (await cert()).length, 2); await tela('aluno2'); conf('nem o dos outros', await cert(), []); await tela('prof2'); conf('equipe tem todos', (await cert()).length, 3); await tela('outro'); conf('outra academia não', await cert(), [])
  await dono(); await q('update filiais set logo_url=$1 where id=$2', ['https://x/logo.png', f2]); await tela('aluno'); conf('logo da unidade', (await cert())[0].logo_url, 'https://x/logo.png'); await dono(); await q('update filiais set logo_url=null')
  await q("update academia_membros set status='INATIVO' where user_id=$1", [P.aluno]); await tela('aluno'); conf('quem saiu mantém o seu', (await cert()).length, 1); await dono(); await q("update academia_membros set status='ATIVO' where user_id=$1", [P.aluno])
  // graduar em nome de academia alheia: prof também é da "Outra" como aluno, e o aluno dele treina lá
  await m('aluno', 'ALUNO', null, ac2); await tela('prof'); await recusa('certificado em nome de outra academia', 'security', "insert into graduacoes(aluno_id,academia_id,faixa,concedida_por) values($1,$2,'AZUL',$3)", [P.aluno, ac2, P.prof]); await dono(); await q('delete from academia_membros where academia_id=$1 and user_id=$2', [ac2, P.aluno])
  await tela('prof'); const L2 = await nova(await dia(-3)); const i3 = await item(L2, 'semapp', 'AZUL'); await item(L2, 'aluno2', 'ROXA'); await recusa('dia passado não reenvia', 'já passou', 'select lembrar_graduacao($1)', [L2]); await dono(); conf('lista de dia passado não avisa', await novos(), []); await q('delete from graduacao_lista_itens where lista_id=$1', [L2]); await tela('prof'); await recusa('vazia', 'não tem ninguém', 'select efetivar_lista_graduacao($1)', [L2]); await q('delete from graduacao_listas where id=$1', [L2]); conf('aberta se apaga', (await q('select * from graduacao_listas')).length, 1)
  await tela('aluno'); conf('exportação', (await q('select meus_dados() d'))[0].d.listas_graduacao.length, 1)
  await dono(); await db.exec('set role anon'); await recusa('anônimo', 'permission', 'select * from certificados($1)', [gs]); await dono(); await q('delete from graduacao_listas'); await q('delete from graduacoes'); await db.exec('alter table graduacoes disable trigger user; alter table graduacoes enable trigger trg_notificar'); await novos()
}

// ---- cobrança da assinatura por Pix
{
  const hoje = (await q(`select (now() at time zone 'America/Sao_Paulo')::date::text d`))[0].d
  const mais = async (d, i) => (await q('select ($1::date + $2::interval)::date::text d', [d, i]))[0].d
  const valida = async () => (await q('select valida_ate::text v, status s from assinaturas where user_id=$1', [P.dono]))[0]
  const recusa = async (n, trecho, s, p) => { let e = ''; try { await q(s, p) } catch (x) { e = x.message } conf('cobrança: ' + n, e.includes(trecho) || e, true) }
  const abre = async (per = 'MENSAL', u = P.dono) => (await q('select cobranca_abrir($1,$2) j', [u, per]))[0].j
  const grava = (id, mp) => q(`select cobranca_gravar($1,$2,'000201','aW1n', now()+interval '1 day')`, [id, mp])
  const paga = async (id, mp, v = 79) => (await q('select cobranca_confirmar($1,$2,$3,now()) j', [id, mp, v]))[0].j
  const pl = (await q(`select id from planos_sistema where nome='Inicial'`))[0].id
  const ciclo = async (v, per, dia) => (await q('select ate::text a from assinatura_ciclo($1,$2,$3)', [v, per, dia]))[0].a
  for (const [v, per, dia, ate] of [
    ['2027-01-05', 'MENSAL', '2027-01-03', '2027-02-05'], ['2027-01-05', 'MENSAL', '2027-01-05', '2027-02-05'], ['2027-01-05', 'MENSAL', '2027-01-08', '2027-02-05'],
    ['2027-01-05', 'MENSAL', '2027-02-04', '2027-02-05'], ['2027-01-05', 'MENSAL', '2027-02-05', '2027-03-05'], ['2027-01-05', 'MENSAL', '2027-04-20', '2027-05-05'],
    ['2027-03-05', 'MENSAL', '2027-01-08', '2027-04-05'], ['2027-01-05', 'ANUAL', '2027-01-10', '2028-01-05'], ['2027-01-31', 'MENSAL', '2027-01-31', '2027-02-28'],
    [null, 'MENSAL', '2027-01-02', '2027-02-05'], [null, 'MENSAL', '2027-01-20', '2027-02-05'], [null, 'MENSAL', '2027-01-21', '2027-03-05'], [null, 'ANUAL', '2026-12-25', '2028-01-05'],
  ]) conf(`ciclo ${v} ${per} pago em ${dia}`, await ciclo(v, per, dia), ate)
  await q('delete from assinaturas where user_id=$1', [P.dono])
  await recusa('sem assinatura', 'não tem uma assinatura', 'select cobranca_abrir($1,$2)', [P.dono, 'MENSAL'])
  await q(`insert into assinaturas(user_id,plano_id,status) values($1,$2,'TESTE')`, [P.dono, pl])
  await recusa('sem vencimento', 'não há nada a pagar', 'select cobranca_abrir($1,$2)', [P.dono, 'MENSAL'])
  const v0 = await mais(hoje, '10 days'); await q('update assinaturas set valida_ate=$1 where user_id=$2', [v0, P.dono])
  await recusa('período inválido', 'mensal ou anual', 'select cobranca_abrir($1,$2)', [P.dono, 'DIARIO'])
  let c = await abre(); conf('valor vem do plano', [c.nova, c.valor, c.plano, c.email], [true, 79, 'Inicial', 'dono@x.x']); await grava(c.id, '111')
  conf('reaproveita o Pix', [(await abre()).id === c.id, (await abre()).nova], [true, false]); conf('anual é outra', (await abre('ANUAL')).valor, 790)
  await recusa('valor menor', 'menor que', 'select cobranca_confirmar($1,$2,$3,now())', [c.id, '111', 78.99])
  await recusa('outro pagamento', 'não é o da cobrança', 'select cobranca_confirmar($1,$2,$3,now())', [c.id, '999', 79]); conf('recusado não renova', (await valida()).v, v0)
  await novos(); const v1 = await mais(v0, '1 month'); conf('confirma', await paga(c.id, '111'), { ok: true, repetido: false, valida_ate: v1 })
  conf('soma ao que faltava e ativa', await valida(), { v: v1, s: 'ATIVA' }); conf('aviso repetido', (await paga(c.id, '111')).repetido, true); conf('conta uma vez só', (await valida()).v, v1)
  const av = await novos(); conf('avisa quem pagou', av.some(x => x.user_id === P.dono && x.titulo === 'Pagamento confirmado'), true); conf('avisa o ADM', av.filter(x => x.titulo === 'Assinatura paga').length, (await q(`select count(*)::int c from profiles where role='ADM'`))[0].c)
  await q('update assinaturas set valida_ate=$1::date-40 where user_id=$2', [hoje, P.dono]); c = await abre('ANUAL'); await paga(c.id, '222', 790); conf('atrasado: o vencimento não anda', (await valida()).v, await ciclo(await mais(hoje, '-40 days'), 'ANUAL', hoje))
  c = await abre(); await grava(c.id, '333'); await q('select cobranca_encerrar($1,$2)', [c.id, 'EXPIRADO']); const va = (await valida()).v; await paga(c.id, '333'); conf('pago depois de vencido também vale', (await valida()).v, await mais(va, '1 month'))
  await q('select cobranca_encerrar($1,$2)', [c.id, 'EXPIRADO']); conf('pago não vira expirado', (await q('select status from assinatura_pagamentos where id=$1', [c.id]))[0].status, 'PAGO')
  await q('select cobranca_encerrar($1,$2)', [c.id, 'DEVOLVIDO']); conf('devolvido', [(await q('select status from assinatura_pagamentos where id=$1', [c.id]))[0].status, (await paga(c.id, '333')).repetido], ['DEVOLVIDO', true])
  c = await abre(); await q(`update assinaturas set status='SUSPENSA' where user_id=$1`, [P.dono]); await paga(c.id, '444'); conf('suspensa continua suspensa', (await valida()).s, 'SUSPENSA'); await recusa('suspensa', 'suspensa', 'select cobranca_abrir($1,$2)', [P.dono, 'MENSAL'])
  await q('update assinaturas set status=$1, valida_ate=current_date, plano_id=null, max_academias=1, max_filiais=1 where user_id=$2', ['ATIVA', P.dono]); await recusa('sem plano', 'sem plano', 'select cobranca_abrir($1,$2)', [P.dono, 'MENSAL'])
  // registro manual do ADM
  const reg = (v = 79, dia = hoje, per = 'MENSAL', forma = 'DINHEIRO') => q('select registrar_pagamento_assinatura($1,$2,$3,$4,$5) j', [P.dono, per, v, dia, forma]).then(x => x[0].j)
  await db.exec('alter table profiles disable trigger user'); await q(`update profiles set role='ADM' where id=$1`, [P.adm])
  await db.exec('set role authenticated'); await como(P.dono); await recusa('dono não registra', 'Só o administrador', 'select registrar_pagamento_assinatura($1,$2,$3,$4,$5)', [P.dono, 'MENSAL', 1, hoje, 'PIX']); await falha('renovar é interna', `select assinatura_renovar('${P.dono}','MENSAL',current_date,true)`); await como(P.adm)
  await q('update assinaturas set valida_ate=null where user_id=$1', [P.dono]); const r1 = await reg(); conf('manual começa a contar, no dia 5', [r1.valida_ate, (await valida()).v, r1.valida_ate.slice(8)], [await ciclo(null, 'MENSAL', hoje), await ciclo(null, 'MENSAL', hoje), '05'])
  const r2 = await reg(790, hoje, 'ANUAL', 'PIX'); conf('manual soma', r2.valida_ate, await mais(r1.valida_ate, '1 year')); conf('exclui e volta', [(await q('select excluir_pagamento_assinatura($1) j', [r2.id]))[0].j.validade_voltou, (await valida()).v], [true, r1.valida_ate])
  await q('update assinaturas set valida_ate=$1 where user_id=$2', [await mais(hoje, '90 days'), P.dono]); conf('validade editada não volta', [(await q('select excluir_pagamento_assinatura($1) j', [r1.id]))[0].j.validade_voltou, (await valida()).v], [false, await mais(hoje, '90 days')])
  await q('update assinaturas set valida_ate=$1::date-20 where user_id=$2', [hoje, P.dono]); const ontem = await mais(hoje, '-5 days'); conf('atrasado: soma ao vencimento', (await reg(79, ontem)).valida_ate, await mais(await mais(hoje, '-20 days'), '1 month'))
  for (const [n, t, a] of [['futuro', 'futuro', [79, await mais(hoje, '1 day')]], ['valor zero', 'valor pago', [0]], ['forma', 'forma de pagamento', [79, hoje, 'MENSAL', 'MERCADO_PAGO']]]) { let e = ''; await reg(...a).catch(x => { e = x.message }); conf('manual recusa ' + n, e.includes(t) || e, true) }
  const doMp = (await q(`select id from assinatura_pagamentos where forma='MERCADO_PAGO' and status='PAGO' limit 1`))[0].id; await recusa('não exclui o do Mercado Pago', 'não pode ser excluído', 'select excluir_pagamento_assinatura($1)', [doMp])
  // avulsa: só da função, em nome de um ADM, e sem tocar na validade
  await falha('avulsa não é da tela', `select cobranca_abrir_avulsa('${P.adm}',null,'Zé',10,'Camiseta')`); await como(); await db.exec('reset role')
  const av1 = (u, n, v = 35.5, d = 'Camiseta do evento', adm = P.adm) => q('select cobranca_abrir_avulsa($1,$2,$3,$4,$5) j', [adm, u, n, v, d]).then(x => x[0].j), vAntes = (await valida()).v
  for (const [n, t, a] of [['quem não é ADM', 'Só o administrador', [null, 'Zé', 10, 'Camiseta', P.dono]], ['avulsa sem valor', 'valor', [null, 'Zé', 0]], ['avulsa sem descrição', 'Descreva', [null, 'Zé', 10, ' a ']]]) { let e = ''; await av1(...a).catch(x => { e = x.message }); conf('avulsa recusa ' + n, e.includes(t) || e, true) }
  await novos(); let z = await av1(P.dono, 'ignorado'); conf('avulsa de cliente', [z.valor, z.nome, z.email], [35.5, 'dono Silva', 'dono@x.x']); await grava(z.id, 'av1'); conf('cliente é avisado', (await novos()).filter(x => x.user_id === P.dono).map(x => [x.titulo, x.corpo]), [['Nova cobrança do GJITSU', 'Camiseta do evento: R$ 35,50. Pague com Pix em Minha assinatura.']])
  conf('avulsa paga', await paga(z.id, 'av1', 35.5), { ok: true, repetido: false, valida_ate: null }); conf('não mexe na validade', (await valida()).v, vAntes); const na = await novos(); conf('avisos da avulsa', [na.find(x => x.user_id === P.dono)?.corpo, na.find(x => x.user_id === P.adm)?.titulo], ['Recebemos R$ 35,50 (Camiseta do evento).', 'Pix avulso recebido'])
  z = await av1(null, '  Zé  '); await grava(z.id, 'av2'); conf('sem conta: ninguém a avisar', (await novos()).length, 0); await q('select cobranca_encerrar($1,$2)', [z.id, 'CANCELADO']); await q('select cobranca_encerrar($1,$2)', [z.id, 'EXPIRADO']); conf('cancelada fica cancelada', (await q('select status, pagador_nome from assinatura_pagamentos where id=$1', [z.id]))[0], { status: 'CANCELADO', pagador_nome: 'Zé' })
  await paga(z.id, 'av2', 35.5); conf('paga antes do cancelamento chegar', (await novos()).find(x => x.user_id === P.adm)?.corpo, 'Zé pagou R$ 35,50 (Camiseta do evento).')
  await db.exec('set role authenticated'); await como(P.adm)
  const vw = (await q('select telefone, valor_mensal::float vm, academias_nomes from vw_assinaturas where user_id=$1', [P.dono]))[0]; conf('painel tem valor e academia', [vw.vm, vw.academias_nomes], [null, 'GB'])
  await como(); await db.exec('reset role')
  // lembretes
  await q('update assinaturas set plano_id=$1 where user_id=$2', [pl, P.dono]); await novos()
  const prazo = (d) => q("select to_char($1::date+$2::int,'DD/MM') d", [hoje, d]).then((x) => x[0].d)
  for (const [d, t] of [[7, null], [3, null], [2, 'vence em 2 dias, ' + await prazo(2)], [1, 'vence amanhã, ' + await prazo(1)], [0, 'vence hoje'], [-1, 'Pague até ' + await prazo(4)], [-2, 'venceu em ' + await prazo(-2)], [-3, 'Pague até ' + await prazo(2)], [-4, 'Pague até ' + await prazo(1)], [-5, 'Sem o pagamento de hoje'], [-6, 'só para consulta'], [-7, null]]) { await q('update assinaturas set valida_ate=$1::date+$2::int where user_id=$3', [hoje, d, P.dono]); await q('select rotina_notificacoes()'); await q('select rotina_notificacoes()'); const r = (await novos()).filter(x => x.url === '/assinatura'); conf('lembrete ' + d, [r.length, t ? r[0]?.corpo.includes(t) : true], [t ? 1 : 0, true]) }
  // quem vê e quem mexe
  await db.exec('set role authenticated'); await como(P.dono); const minhas = await q('select user_id from assinatura_pagamentos'); conf('vê as próprias', [minhas.length > 0, minhas.every(x => x.user_id === P.dono)], [true, true])
  await como(P.aluno); conf('não vê as dos outros', (await q('select 1 from assinatura_pagamentos')).length, 0); await como(P.dono)
  for (const s of [`select cobranca_confirmar('${c.id}','1',999,now())`, `select cobranca_abrir('${P.dono}','MENSAL')`, `select cobranca_encerrar('${c.id}','ERRO')`, `select cobranca_gravar('${c.id}','1','','',now())`, `update assinatura_pagamentos set status='PAGO'`, 'delete from assinatura_pagamentos', `insert into assinatura_pagamentos(plano_nome,periodo,valor) values('x','MENSAL',1)`]) await falha('dono não pode: ' + s.slice(0, 45), s)
  await como(); await db.exec('reset role'); await novos(); await pings()
}

// ---- abertura, sininho e tempo real
{
  const tela = async (n) => { await db.exec('reset role'); await como(P[n]); await db.exec('set role authenticated') }, dono = async () => { await db.exec('reset role'); await como() }
  const sino = () => q('select * from minhas_notificacoes()'), canais = async () => { await dono(); const r = await q('select topic, payload, private from realtime.messages order by topic'); await q('delete from realtime.messages'); return r }
  const so = (r) => r.map((x) => x.topic + ' ' + x.payload.t).sort(), n1 = (x) => 'pessoa:' + P[x]
  await dono(); await q('delete from notificacoes_fila'); await pings(); await canais()

  // o sininho é de todos; o celular, só de quem ativou
  await q(`select notificar(array[$1,$2]::uuid[],'Oi','Corpo','/perfil','prova:1')`, [P.semapp, P.aluno]); conf('uma chamada de envio', await pings(), 1); conf('chegada avisa o aparelho', so(await canais()), [n1('aluno') + ' notificacoes_fila', n1('semapp') + ' notificacoes_fila'].sort())
  await q(`select notificar(array[$1]::uuid[],'Oi','Corpo','/','prova:2')`, [P.semapp]); conf('sem aparelho ativado não chama o envio', await pings(), 0)
  await tela('semapp'); conf('sininho sem ativar', (await sino()).map((x) => [x.tipo, x.titulo, x.lida]), [['prova', 'Oi', false], ['prova', 'Oi', false]])
  await tela('aluno'); conf('cada um vê o seu', (await sino()).length, 1); await q('select testar_notificacao()'); conf('o teste não entra no sininho', (await sino()).length, 1)
  await q('select marcar_notificacoes_lidas()'); conf('marca como lida', (await sino())[0].lida, true); await tela('semapp'); conf('só as próprias', (await sino()).every((x) => !x.lida), true)
  await falha('fila fechada', 'select * from notificacoes_fila')

  // ler na tela também apaga a bolinha do sininho, só de quem leu
  await dono(); const av = (await aviso({ titulo: 'Sininho' }))[0].id, fb = (await q(`insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'prova do sininho') returning id`, [ac, P.aluno, P.prof]))[0].id
  const lida = async (n, alvo) => { await tela(n); return (await sino()).filter((x) => x.alvo === alvo).map((x) => x.lida) }
  conf('aviso novo no sininho', [await lida('aluno', av), await lida('aluno2', av)], [[false], [false]]); conf('feedback novo no sininho', await lida('aluno', fb), [false])
  await tela('aluno'); await q('select confirmar_leitura_aviso($1)', [av]); conf('aviso lido', [await lida('aluno', av), await lida('aluno2', av), await lida('aluno', fb)], [[true], [false], [false]])
  await tela('aluno'); await q('select marcar_feedbacks_lidos()'); conf('feedback lido', await lida('aluno', fb), [true])
  await dono(); await q('delete from avisos where id=$1', [av]); await q('delete from feedbacks where id=$1', [fb]); await q("delete from notificacoes_fila where split_part(chave,':',2) in ($1,$2)", [av, fb])

  // abrir_app é a soma das funções que a tela chamaria
  for (const n of ['dono', 'prof', 'aluno', 'pai', 'outro', 'adm']) { await tela(n); const a = (await q('select abrir_app() a'))[0].a, j = async (f, um) => JSON.parse(JSON.stringify((await q(um ? `select to_jsonb(${f}()) v` : `select coalesce(jsonb_agg(to_jsonb(x)),'[]') v from ${f}() x`))[0].v))
    for (const [f, um] of [['meu_perfil', 1], ['cota_academias', 1], ['minhas_academias_detalhe'], ['meus_avisos_pendentes'], ['minhas_pendencias'], ['meus_feedbacks_novos'], ['meus_convites_graduacao'], ['minhas_notificacoes']]) conf(`abrir_app ${n} ${f}`, a[f], await j(f, um)) }
  await tela('dono'); { const v = (await q(`select count(*)::int todos, count(*) filter (where role='ALUNO')::int alunos, count(*) filter (where faixa='PRETA')::int pretas, count(*) filter (where mensalidades_vencidas>0)::int pendentes from vw_alunos where academia_id=$1`, [ac]))[0]; conf('resumo dos alunos', (await q('select resumo_alunos($1) r', [ac]))[0].r, v); conf('havia alunos', v.alunos > 2, true) }

  // quem escuta o quê
  const ouve = async (n, c) => { await tela(n); return (await q('select pode_ouvir($1) p', [c]))[0].p }
  for (const [n, c, r] of [['aluno', n1('aluno'), true], ['aluno', n1('aluno2'), false], ['adm', n1('aluno'), false], ['aluno', 'academia:' + ac, true], ['aluno', 'equipe:' + ac, false], ['prof', 'equipe:' + ac, true], ['dono', 'equipe:' + ac, true], ['outro', 'academia:' + ac, false], ['prof', 'equipe:' + ac2, false], ['adm', 'equipe:' + ac2, true], ['adm', 'sistema:app', true], ['dono', 'sistema:app', false], ['aluno', 'qualquer', false], ['aluno', '', false]]) conf(`${n} em ${c.split(':')[0]}`, await ouve(n, c), r)
  await dono(); await canais(); await q(`select avisar_canais(array[$1],'x')`, [n1('aluno')]); for (const [n, c, r] of [['aluno', n1('aluno'), 1], ['aluno2', n1('aluno'), 0]]) { await tela(n); await q(`select set_config('realtime.topic',$1,false)`, [c]); conf('entrada no canal: ' + n, (await q('select 1 from realtime.messages')).length, r) }
  await falha('aparelho não manda aviso', `insert into realtime.messages(topic,event,payload,extension) values('x','mudou','{}','broadcast')`); await falha('nem pela função', `select avisar_canais(array['x'],'y')`)

  // o que cada mudança avisa
  await dono(); await canais(); await db.exec('alter table presencas disable trigger user; alter table presencas enable trigger trg_ao_vivo_insert; alter table presencas enable trigger trg_ao_vivo_delete; alter table presencas enable trigger trg_ao_vivo_update')
  const aula = (await q(`insert into aulas(filial_id,data,hora_inicio,hora_fim) values($1,current_date,'10:00','11:00') returning id`, [f1]))[0].id; await canais()
  await q(`insert into presencas(aula_id,aluno_id,presente) values($1,$2,true),($1,$3,true)`, [aula, P.aluno, P.filho]); let m = await canais()
  conf('check-in avisa a equipe, a pessoa e o responsável', so(m), ['equipe:' + ac, n1('aluno'), n1('filho'), n1('pai')].map((x) => x + ' presencas').sort()); conf('só o nome da tabela, em canal privado', m.every((x) => x.private && Object.keys(x.payload).join() === 't'), true)
  await q('update presencas set aprovada_em=now() where aula_id=$1', [aula]); conf('aprovar em lote: um aviso por canal', (await canais()).length, 4); await q('update presencas set aprovada_em=now() where false'); conf('nada mudou, nada avisa', (await canais()).length, 0); await q('delete from presencas where aula_id=$1', [aula]); conf('excluir também avisa', (await canais()).length, 4)
  await q('update profiles set ultimo_acesso=now()'); conf('entrar no app não avisa ninguém', (await canais()).length, 0)
  await db.exec('alter table profiles enable trigger trg_ao_vivo_update'); await q('update profiles set ultimo_acesso=now()'); conf('mesmo com o gatilho ligado', (await canais()).length, 0)
  await q(`update profiles set nome='Prof Novo' where id=$1`, [P.prof]); conf('nome do professor chega aos alunos', so(await canais()), ['academia:' + ac, 'equipe:' + ac, n1('prof')].map((x) => x + ' profiles').sort()); await q(`update profiles set nome='prof Silva' where id=$1`, [P.prof]); await canais()
  await q(`update profiles set graus=2 where id=$1`, [P.aluno]); conf('grau do aluno é da equipe', so(await canais()), ['equipe:' + ac, n1('aluno')].map((x) => x + ' profiles').sort())
  await q(`insert into horarios(filial_id,dia_semana,hora_inicio,hora_fim) values($1,1,'06:00','07:00')`, [f2]); conf('grade vai para todos', so(await canais()), ['academia:' + ac + ' horarios'])

  // tempo real quebrado não impede nada
  await db.exec('alter table realtime.messages rename to quebrada'); await q(`insert into horarios(filial_id,dia_semana,hora_inicio,hora_fim) values($1,2,'06:00','07:00')`, [f2]); conf('erro no tempo real não bloqueia', (await q(`select count(*)::int c from horarios where filial_id=$1 and hora_inicio='06:00'`, [f2]))[0].c, 2); await db.exec('alter table realtime.quebrada rename to messages')
  for (const [papel, f] of ['abrir_app()', 'minhas_notificacoes()', 'marcar_notificacoes_lidas()', `resumo_alunos('${ac}')`, `pode_ouvir('x')`, 'meus_feedbacks_novos()'].map((f) => ['anon', f])) { await db.exec('set role ' + papel); await falha(papel + ' ' + f, 'select ' + f); await db.exec('reset role') }
  await q('delete from notificacoes_fila'); await pings(); await canais()
}

// um erro na notificação nunca derruba o que a pessoa fez
await db.exec('alter table notificacoes_fila rename to fila_quebrada'); await aviso({ titulo: 'Vai mesmo assim' }); conf('erro não bloqueia', (await q(`select count(*)::int c from avisos where titulo='Vai mesmo assim'`))[0].c, 1); await db.exec('alter table fila_quebrada rename to notificacoes_fila')
// ---- assinatura em atraso: a academia fica só para consulta
{
  const dono = async () => { await db.exec('reset role'); await como() }, tela = async (n) => { await dono(); await como(P[n]); await db.exec('set role authenticated') }
  const hoje = (await q(`select (now() at time zone 'America/Sao_Paulo')::date::text d`))[0].d, pl = (await q(`select id from planos_sistema where nome='Inicial'`))[0].id
  const poe = async (dias, status = 'ATIVA', plano = pl) => { await dono(); await q('update assinaturas set valida_ate=$1::date+$2::int, status=$3, plano_id=$4, max_academias=1, max_filiais=9 where user_id=$5', [hoje, dias, status, plano, P.dono]) }
  const erro = async (s, p) => { await db.exec('begin'); try { await q(s, p); return 'passou' } catch (x) { return x.message.startsWith('Alterações bloqueadas') ? 'bloqueou' : x.message } finally { await db.exec('rollback') } }
  await dono(); await db.exec('alter table profiles disable trigger user'); await q(`update profiles set role='ADM' where id=$1`, [P.adm])
  const gat = await q("select tgrelid::regclass::text t, tgname g from pg_trigger where tgname like 'trg_assinatura_%'"); conf('três gatilhos por tabela, um na academia', gat.length, 36 * 3 - 2)
  for (const { t, g } of gat) await db.exec(`alter table ${t} enable trigger ${g}`)
  const hr = (await q(`insert into horarios(filial_id,dia_semana,hora_inicio,hora_fim) values($1,extract(dow from $2::date)::int,'00:00','23:59') returning id`, [f1, hoje]))[0].id
  await q(`update academias set bloquear_checkin_inadimplente=false`); const pr = (await q(`insert into produtos(academia_id,nome,preco,estoque) values($1,'Kimono',300,5) returning id`, [ac]))[0].id

  const aviso_ = ["insert into avisos(academia_id,titulo,mensagem) values($1,'Oi','Teste do bloqueio')", [ac]], grade = ["insert into horarios(filial_id,dia_semana,hora_inicio,hora_fim) values($1,2,'06:00','07:00')", [f1]]
  for (const [d, st, plano, r] of [[30, 'ATIVA', pl, 'passou'], [0, 'ATIVA', pl, 'passou'], [-5, 'ATIVA', pl, 'passou'], [-6, 'ATIVA', pl, 'bloqueou'], [-40, 'TESTE', pl, 'bloqueou'], [-40, 'ATIVA', null, 'passou'], [30, 'SUSPENSA', pl, 'bloqueou'], [30, 'CANCELADA', null, 'bloqueou']]) {
    await poe(d, st, plano); await tela('dono'); conf(`dono grava: ${d} ${st} ${plano ? 'com plano' : 'sem plano'}`, await erro(...grade), r)
    conf(`cota: ${d} ${st}`, (await q('select cota_academias() c'))[0].c.bloqueada, r === 'bloqueou'); conf(`seletor: ${d} ${st}`, (await q('select so_consulta s from minhas_academias_detalhe() where academia_id=$1', [ac]))[0].s, r === 'bloqueou')
  }

  // vencida e sem pagar
  await poe(-6)
  for (const [n, s] of [['dono', true], ['mestre', true], ['prof', true], ['aluno', false], ['adm', false]]) { await tela(n); conf('só consulta: ' + n, (await q('select so_consulta s from minhas_academias_detalhe() where academia_id=$1', [ac]))[0].s, s) }
  for (const [n, s] of [['dono', aviso_], ['mestre', aviso_], ['prof', ["insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'muito bem')", [ac, P.aluno, P.prof]]]]) { await tela(n); conf(n + ' não grava', await erro(...s), 'bloqueou'); conf(n + ' continua vendo', (await q('select count(*)::int c from vw_alunos where academia_id=$1', [ac]))[0].c > 2, true) }
  await tela('mestre'); conf('mexe no próprio cadastro', await erro("update profiles set telefone='11999990000' where id=$1", [P.mestre]), 'passou')
  await tela('adm'); conf('ADM grava', await erro(...aviso_), 'passou')
  // toda tabela da gestão recusa quando a linha é da academia
  await dono(); const alvo = [...new Set(gat.map((x) => x.t))].sort()
  const um = async (s, ...p) => (await q(s + ' returning id', p))[0].id, hj = hoje
  const plano = await um("insert into planos(academia_id,nome,valor) values($1,'Mensal',100)", ac), ct = await um('insert into contratos(aluno_id,plano_id,filial_id) values($1,$2,$3)', P.aluno, plano, f1)
  await q("insert into mensalidades(aluno_id,filial_id,competencia,valor,vencimento) values($1,$2,'2020-01-01',100,'2020-01-10') on conflict do nothing", [P.aluno, f1]); await um("insert into lancamentos(academia_id,tipo,descricao,valor,competencia) values($1,'SAIDA','Luz',10,'2020-01-01')", ac)
  await um("insert into trancamentos(contrato_id,aluno_id,academia_id,inicio) values($1,$2,$3,$4)", ct, P.aluno, ac, hj); const catr = await um("insert into catracas(academia_id,nome,ip) values($1,'Porta','10.0.0.9')", ac)
  const aula = await um("insert into aulas(filial_id,data,hora_inicio,hora_fim) values($1,'2020-01-02','10:00','11:00')", f1); await um('insert into presencas(aula_id,aluno_id) values($1,$2)', aula, P.aluno); await um("insert into tecnicas(academia_id,etapa,nome) values($1,(enum_range(null::etapa_treino))[1],'Armlock')", ac)
  await um("insert into graduacoes(aluno_id,academia_id,faixa) values($1,$2,'AZUL')", P.aluno, ac); const lst = await um("insert into graduacao_listas(academia_id,titulo,data) values($1,'Prova',$2)", ac, hj); await q('insert into graduacao_presencas(lista_id,user_id,vai) values($1,$2,true) on conflict do nothing', [lst, P.aluno])
  let cheias = 0; for (const t of alvo) { const col = (await q("select column_name c from information_schema.columns where table_schema='public' and table_name=$1 and is_generated='NEVER' and column_name<>'id' order by ordinal_position limit 1", [t]))[0].c, tem = (await q(`select count(*)::int c from ${t}`))[0].c
    await como(P.dono); const r = await erro(`update ${t} set ${col}=${col}`); conf('protege ' + t, r === 'bloqueou' || (!tem && r === 'passou') || r, true); if (r === 'bloqueou') cheias++; await como() }
  conf('a maioria foi testada com dados', cheias >= 15 || cheias, true)

  // o que não para
  await tela('aluno'); conf('aluno faz check-in', await erro('select fazer_checkin($1)', [hr]), 'passou'); conf('aluno pede na loja', await erro('select pedir_produto($1)', [pr]), 'passou')
  await tela('pai'); conf('check-in do dependente', await erro('select fazer_checkin($1,null,$2)', [hr, P.filho]), 'passou'); await tela('prof'); conf('professor treina', await erro('select fazer_checkin($1)', [hr]), 'passou')
  conf('professor encerra a conta', await erro("select excluir_minha_conta('EXCLUIR')"), 'passou'); await tela('dono'); conf('dono exclui a academia', await erro('delete from academias where id=$1', [ac]), 'passou')
  await dono(); conf('catraca e rotinas gravam', await erro(...grade), 'passou')
  // quem também é equipe de outra academia segue nela
  await q("insert into academia_membros(academia_id,user_id,role) values($1,$2,'PROFESSOR') on conflict (academia_id,user_id) do update set role='PROFESSOR'", [ac2, P.prof]); await tela('prof')
  conf('a outra academia não sente', [await erro("insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'muito bem')", [ac2, P.outro, P.prof]), await erro("insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'muito bem')", [ac, P.aluno, P.prof])], ['passou', 'bloqueou'])
  await dono(); await q('delete from academia_membros where academia_id=$1 and user_id=$2', [ac2, P.prof])

  // pagou, voltou
  const c = (await q('select cobranca_abrir($1,$2) j', [P.dono, 'MENSAL']))[0].j; await q('delete from realtime.messages'); const v = (await q("select cobranca_confirmar($1,'pg-volta',$2,now()) j", [c.id, c.valor]))[0].j.valida_ate
  conf('o vencimento fica no mesmo dia', v.slice(8), (await q('select ($1::date-6)::text d', [hoje]))[0].d.slice(8)); conf('a equipe é avisada na hora', (await q("select count(*)::int c from realtime.messages where topic=$1 and payload->>'t'='assinaturas'", ['equipe:' + ac]))[0].c, 1)
  await tela('prof'); conf('pagou, voltou', [await erro("insert into feedbacks(academia_id,aluno_id,autor_id,mensagem) values($1,$2,$3,'muito bem')", [ac, P.aluno, P.prof]), (await q('select so_consulta s from minhas_academias_detalhe() where academia_id=$1', [ac]))[0].s], ['passou', false])
  await tela('dono'); conf('a tela sabe até quando vale', (await q('select bloqueada b, renova_mensal::text r from vw_assinaturas where user_id=$1', [P.dono]))[0], { b: false, r: (await q("select (($1::date)+interval '1 month')::date::text d", [v]))[0].d })
  await falha('lista de bloqueadas é interna', 'select minhas_academias_bloqueadas()'); await dono()
}

// rodar o arquivo de novo, como acontece a cada atualização, não pode apagar nada
const contar = async () => { const o = {}; for (const { t } of await q(`select tablename t from pg_tables where schemaname='public' order by 1`)) o[t] = (await q(`select count(*)::int c from public."${t}"`))[0].c; return o }
const segredo = async () => (await q('select segredo from push_config'))[0].segredo
const antes = await contar(), seg = await segredo()
await db.exec(fs.readFileSync(tmp, 'utf8'))
const depois = await contar()
for (const k of Object.keys(antes)) conf('linhas de ' + k, (depois[k] ?? -1) >= antes[k], true)
conf('mantém o segredo', await segredo(), seg)
conf('havia o que conferir', Object.values(antes).filter(Boolean).length > 10, true)

console.log(`banco: ${ok} ok, ${ruim} falhas`)
process.exit(ruim ? 1 : 0)
