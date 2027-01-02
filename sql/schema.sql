-- ============================================================================
-- GJITSU · Sistema de Gestão de Academias
-- Banco: PostgreSQL 15+ (Supabase)
-- Arquivo único e re-executável (idempotente). Rode inteiro no SQL Editor.
-- ============================================================================
-- MODELO: Academia → Filial → Horário → Aula → Presença
--         O aluno pertence à FILIAL (não existe turma).
--         Academia → Técnica (aquecimento | técnica | sparring)
--         Academia → Planejamento → Itens (técnica/descanso + minutos)
--                    Planejamento ⇄ Horários (N:N, exclusivo por período)
-- ============================================================================
-- Sumário
--   00. Extensões
--   01. Remoção do modelo antigo de turmas  ⚠ DESTRUTIVO
--   02. Tipos (ENUMs)
--   03. Tabelas
--   04. Índices
--   05. Funções utilitárias / de segurança
--   06. Triggers
--   07. Views de apoio (+ security_invoker, para que respeitem a RLS)
--   08. RLS — habilitação
--   09. RLS — policies
--   10. Grants (nada para anon; views e funções só para authenticated)
--   11. Storage (buckets e policies das fotos)
--   12. LGPD (consentimento, dado sensível, direitos do titular, retenção)
--   13. Trava do check-in por inadimplência
--   14. Notificações no celular (push)
--   15. Cobrança da assinatura por Pix (Mercado Pago)
--   16. Listas de graduação e certificados
--   17. Abertura rápida, sininho e tempo real
-- ============================================================================


-- ============================================================================
-- 00. EXTENSÕES
-- ============================================================================
create extension if not exists "pgcrypto" with schema extensions;
create extension if not exists "unaccent" with schema extensions;


-- ============================================================================
-- 01. REMOÇÃO DO MODELO ANTIGO DE TURMAS
--
-- ⚠ DESTRUTIVO. O conceito de turma saiu do sistema: o horário agora pertence
-- diretamente à filial e o aluno é vinculado à filial. Estas tabelas deixam de
-- existir, junto com os dados que continham:
--   turmas, turma_horarios, matriculas  → substituídas por public.horarios
--   aulas, presencas                    → recriadas apontando para filial/horário
--
-- Se você tem histórico de presença em produção, faça o backup ANTES de rodar.
--
-- A ORDEM AQUI IMPORTA:
--   1) as views saem primeiro — elas travam o DROP/ALTER das colunas abaixo;
--   2) depois as tabelas, o que já leva junto as policies delas;
--   3) por último as funções, porque as policies dependiam delas.
-- ============================================================================

-- 1) views (recriadas na seção 07). Precisam sair porque `create or replace view`
--    não aceita mudança de nome/ordem de coluna, e várias mudaram.
drop view if exists public.vw_turmas        cascade;
drop view if exists public.vw_horarios      cascade;
drop view if exists public.vw_alunos        cascade;
drop view if exists public.vw_filiais       cascade;
drop view if exists public.vw_academias     cascade;
drop view if exists public.vw_planos_treino cascade;
drop view if exists public.vw_plano_horarios cascade;
drop view if exists public.vw_tecnicas      cascade;
drop view if exists public.vw_membros_academia cascade;
drop view if exists public.vw_usuarios_sistema cascade;
drop view if exists public.vw_presencas       cascade;
drop view if exists public.vw_avisos          cascade;
drop view if exists public.vw_assinaturas     cascade;

-- 2) tabelas do modelo antigo (o cascade remove as policies que as usavam)
drop table if exists public.matriculas     cascade;
drop table if exists public.turma_horarios cascade;
drop table if exists public.turmas         cascade;

-- `aulas` e `presencas` continuam existindo no modelo novo — só precisam ser
-- recriadas se ainda estiverem no formato antigo (aulas.turma_id). Sem esta
-- condição, cada nova execução do schema apagaria o histórico de presença.
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'aulas' and column_name = 'turma_id'
  ) then
    raise notice 'Modelo antigo detectado: recriando aulas e presencas (histórico anterior será perdido).';
    drop table if exists public.presencas cascade;
    drop table if exists public.aulas     cascade;
  end if;
end
$$;

-- 3) funções antigas. `abrir_aula` tem a mesma assinatura (uuid, date) da nova,
--    mas com o parâmetro renomeado (p_turma → p_horario), e o Postgres não
--    permite renomear parâmetro em `create or replace` — daí o drop explícito.
drop function if exists public.filial_da_turma(uuid) cascade;
drop function if exists public.abrir_aula(uuid, date) cascade;

-- 4) o convite por CÓDIGO deu lugar ao LINK de convite + solicitação de
--    participação aprovada pela academia (seções 03.13 e 03.14).
drop function if exists public.usar_convite(text) cascade;
drop table    if exists public.convites cascade;

-- 5) funções que retornam TABLE: `create or replace` não aceita mudança no
--    conjunto de colunas de saída ("cannot change return type"). Como
--    `meus_treinos_hoje` ganhou a coluna `principal`, ela precisa cair antes.
--    `meus_treinos_hoje` foi substituída por `meus_treinos_abertos`: a janela
--    do check-in passou a ir até o dia seguinte, então a lista não é mais só
--    a de hoje (seção 05).
drop function if exists public.meus_treinos_hoje() cascade;
drop function if exists public.meus_treinos_abertos() cascade;
drop function if exists public.meus_treinos_abertos(uuid) cascade;
drop function if exists public.tempo_treino(uuid, uuid, date) cascade;
-- a lista do Check-in Class ganhou a MODALIDADE: mudou o conjunto de colunas
-- de saída, e `create or replace` recusa isso ("cannot change return type")
drop function if exists public.minhas_aulas_para_registrar() cascade;
drop function if exists public.mapa_filiais() cascade;
drop function if exists public.vitrine_filiais() cascade;
drop function if exists public.vitrine_grade(uuid) cascade;
drop function if exists public.agendar_aula_experimental(uuid, date, text, text, text, text, text, boolean) cascade;
drop function if exists public.meus_dependentes() cascade;
drop function if exists public.meus_avisos_pendentes() cascade;
drop function if exists public.marketplace() cascade;
drop function if exists public.treinos_livres_publicos() cascade;

-- 5.1) o check-in ganhou a data do treino (`p_data`) e, depois, o aluno
--      (`p_aluno`, para o responsável marcar presença do dependente). Um
--      parâmetro com DEFAULT cria uma SOBRECARGA em vez de substituir, e a
--      chamada antiga continuaria valendo — ambígua para o PostgREST. Por isso
--      todas as assinaturas anteriores caem aqui.
drop function if exists public.fazer_checkin(uuid) cascade;
drop function if exists public.fazer_checkin(uuid, date) cascade;
drop function if exists public.cancelar_checkin(uuid) cascade;
drop function if exists public.cancelar_checkin(uuid, date) cascade;
drop function if exists public.solicitar_participacao(text, text) cascade;
-- a janela do check-in passou a contar da HORA de início do treino (24 horas
-- a partir dela), e não mais do dia: a função ganhou a hora e a assinatura
-- antiga, só com a data, cai para não sobrar como sobrecarga
drop function if exists public.checkin_aberto(date) cascade;

-- 5.2) a unidade do aluno passou a ser definida pela DIREÇÃO, não por ele
--      mesmo. A função saiu inteira: quem grava é a tela, direto no vínculo,
--      e um trigger espelha no perfil (seções 05 e 06).
drop function if exists public.definir_filial_principal(uuid) cascade;
drop function if exists public.definir_filial_principal(uuid, uuid) cascade;

-- 6) o planejamento grava plano + itens numa transação só; se a assinatura
--    mudar, `create or replace` não daria conta (parâmetro renomeado).
--    A primeira versão prendia o plano a UMA filial e UM horário; a atual
--    recebe a academia, o período e a lista de horários.
drop function if exists public.salvar_plano_treino(uuid, uuid, uuid, date, text, text, text, jsonb) cascade;
drop function if exists public.salvar_plano_treino(uuid, uuid, date, date, text, text, text, uuid[], jsonb) cascade;

-- 7) o plano deixou de ter filial própria (agora ela vem dos horários ligados).
--    O cascade leva junto as policies que usavam este helper — elas são
--    recriadas na seção 09 com public.academia_do_plano.
drop function if exists public.filial_do_plano(uuid) cascade;

-- 7.1) o painel passou a receber a academia selecionada na tela. Acrescentar
--      parâmetro cria uma SOBRECARGA em vez de substituir, e aí a chamada sem
--      argumento continuaria valendo — por isso a versão antiga cai aqui.
drop function if exists public.dashboard_resumo() cascade;

-- 7.2) o papel deixou de ser global e passou a ser POR ACADEMIA (03.4.1).
--      Estas funções mudaram de corpo e de sentido; as que retornam TABLE não
--      aceitam `create or replace` com outro conjunto de colunas.
drop function if exists public.minhas_academias() cascade;
drop function if exists public.minhas_academias_detalhe() cascade;

-- 7.3) receber_mensalidade ganhou a VIGÊNCIA (p_competencia): o mês que está
--      sendo pago deixou de ser sempre o do recebimento. Parâmetro novo com
--      DEFAULT cria SOBRECARGA em vez de substituir, e o PostgREST recusaria
--      a chamada por não saber qual das duas usar ("Could not choose the best
--      candidate function"). A assinatura anterior cai aqui.
drop function if exists public.receber_mensalidade(uuid, uuid, uuid, date, numeric, public.forma_pagamento, text) cascade;
--      E de novo, pelo mesmo motivo: ela passou a aceitar `p_substitui`, para
--      que EDITAR seja desfazer e refazer numa transação só. A assinatura de
--      oito parâmetros (a da vigência, criada nesta mesma leva) também cai.
drop function if exists public.receber_mensalidade(uuid, uuid, uuid, date, numeric, date, public.forma_pagamento, text) cascade;

-- 8) as policies antigas de planos_treino citam filial_id NA PRÓPRIA POLICY, e
--    o Postgres recusa remover uma coluna da qual uma policy depende — era o
--    erro 2BP01 ao rodar a migração de 03.16.1. Elas voltam na seção 09,
--    baseadas na academia.
--    O bloco é guardado: `drop policy if exists` ignora a policy ausente, mas
--    ainda exige que a TABELA exista (instalação nova não tem nenhuma delas).
do $$
begin
  if to_regclass('public.planos_treino') is not null then
    execute 'drop policy if exists planos_treino_select on public.planos_treino';
    execute 'drop policy if exists planos_treino_write  on public.planos_treino';
  end if;
end
$$;


-- ============================================================================
-- 02. TIPOS (ENUMs)
-- ============================================================================
do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role') then
    create type public.user_role as enum ('ADM','MESTRE','PROFESSOR','INSTRUTOR','ALUNO');
  end if;

  if not exists (select 1 from pg_type where typname = 'status_geral') then
    create type public.status_geral as enum ('ATIVO','INATIVO','PENDENTE','SUSPENSO');
  end if;

  -- As 20 graduações da IBJJF, na ordem. As faixas de duas cores são as do
  -- infantil; o teto de graus de cada uma vive em public.max_graus (seção 05).
  if not exists (select 1 from pg_type where typname = 'faixa') then
    create type public.faixa as enum (
      'BRANCA',
      'CINZA_BRANCA','CINZA','CINZA_PRETA',
      'AMARELA_BRANCA','AMARELA','AMARELA_PRETA',
      'LARANJA_BRANCA','LARANJA','LARANJA_PRETA',
      'VERDE_BRANCA','VERDE','VERDE_PRETA',
      'AZUL','ROXA','MARROM','PRETA',
      'CORAL_PRETA','CORAL_BRANCA','VERMELHA'
    );
  end if;

  if not exists (select 1 from pg_type where typname = 'status_matricula') then
    create type public.status_matricula as enum ('ATIVA','TRANCADA','CANCELADA','CONCLUIDA');
  end if;

  if not exists (select 1 from pg_type where typname = 'status_mensalidade') then
    create type public.status_mensalidade as enum ('PENDENTE','PAGA','ATRASADA','CANCELADA','ISENTA');
  end if;

  if not exists (select 1 from pg_type where typname = 'periodicidade') then
    create type public.periodicidade as enum ('MENSAL','TRIMESTRAL','SEMESTRAL','ANUAL','AVULSO');
  end if;

  if not exists (select 1 from pg_type where typname = 'status_aula') then
    create type public.status_aula as enum ('AGENDADA','REALIZADA','CANCELADA');
  end if;

  if not exists (select 1 from pg_type where typname = 'forma_pagamento') then
    create type public.forma_pagamento as enum ('PIX','DINHEIRO','CARTAO_CREDITO','CARTAO_DEBITO','BOLETO','TRANSFERENCIA','OUTRO');
  end if;

  if not exists (select 1 from pg_type where typname = 'sexo') then
    create type public.sexo as enum ('M','F','OUTRO','NAO_INFORMADO');
  end if;

  if not exists (select 1 from pg_type where typname = 'tipo_treino') then
    create type public.tipo_treino as enum ('KIMONO','NOGI');
  end if;

  if not exists (select 1 from pg_type where typname = 'publico_treino') then
    create type public.publico_treino as enum ('MASCULINO','FEMININO','MISTO');
  end if;

  if not exists (select 1 from pg_type where typname = 'status_solicitacao') then
    create type public.status_solicitacao as enum ('PENDENTE','APROVADA','RECUSADA','CANCELADA');
  end if;

  -- as três etapas de um treino, na ordem em que acontecem
  if not exists (select 1 from pg_type where typname = 'etapa_treino') then
    create type public.etapa_treino as enum ('AQUECIMENTO','TECNICA','SPARRING');
  end if;

  -- o caminho de uma aula experimental, do pedido na vitrine ao tatame.
  -- Tipo NOVO (create type), não ADD VALUE: os rótulos já podem ser usados
  -- nesta mesma transação — a restrição da seção 02.1 é só para ADD VALUE.
  if not exists (select 1 from pg_type where typname = 'status_experimental') then
    create type public.status_experimental as enum ('PENDENTE','CONFIRMADA','COMPARECEU','FALTOU','CANCELADA');
  end if;
end
$$;


-- ---------------------------------------------------------------------------
-- 02.1 Perfil MESTRE_ADM (dono de rede)
--
-- Hierarquia: ADM (gestor do sistema, acesso global) › MESTRE_ADM (cria e
-- administra as PRÓPRIAS academias) › MESTRE (dirige uma academia) ›
-- PROFESSOR › INSTRUTOR › ALUNO.
--
-- Statement próprio e fora de bloco: `ALTER TYPE ... ADD VALUE` não pode ter o
-- novo rótulo USADO na mesma transação. Por isso todo lugar que compara com
-- 'MESTRE_ADM' está dentro de função plpgsql (corpo avaliado só na execução),
-- nunca direto numa policy.
-- ---------------------------------------------------------------------------
alter type public.user_role add value if not exists 'MESTRE_ADM' after 'ADM';


-- ---------------------------------------------------------------------------
-- 02.2 As faixas do infantil e a divisão da coral
--
-- O enum nasceu com 11 faixas e a graduação da IBJJF tem 20: as coloridas do
-- infantil vêm em pares (cinza/branca, cinza, cinza/preta, e assim por diante)
-- e a coral se divide em vermelha/preta e vermelha/branca.
--
-- 'CORAL' vira 'CORAL_PRETA' por RENAME: o rótulo muda de nome mantendo o mesmo
-- valor, então quem já estava com faixa coral continua correto sem UPDATE.
-- O bloco é guardado porque numa base nova o rótulo já nasce com o nome certo.
--
-- Os ADD VALUE são statements próprios e fora de bloco, pela mesma razão do
-- MESTRE_ADM acima: o rótulo novo não pode ser USADO na transação que o criou.
-- Nenhum deles é usado aqui — quem compara com eles é função plpgsql, avaliada
-- só na execução.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_enum e
     join pg_type t on t.oid = e.enumtypid
    where t.typname = 'faixa' and e.enumlabel = 'CORAL'
  ) then
    alter type public.faixa rename value 'CORAL' to 'CORAL_PRETA';
  end if;
end
$$;

alter type public.faixa add value if not exists 'CINZA_BRANCA'   before 'CINZA';
alter type public.faixa add value if not exists 'CINZA_PRETA'    after  'CINZA';
alter type public.faixa add value if not exists 'AMARELA_BRANCA' before 'AMARELA';
alter type public.faixa add value if not exists 'AMARELA_PRETA'  after  'AMARELA';
alter type public.faixa add value if not exists 'LARANJA_BRANCA' before 'LARANJA';
alter type public.faixa add value if not exists 'LARANJA_PRETA'  after  'LARANJA';
alter type public.faixa add value if not exists 'VERDE_BRANCA'   before 'VERDE';
alter type public.faixa add value if not exists 'VERDE_PRETA'    after  'VERDE';
alter type public.faixa add value if not exists 'CORAL_BRANCA'   after  'CORAL_PRETA';


-- ============================================================================
-- 03. TABELAS
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 03.1 profiles — espelho de auth.users com os dados de domínio
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id              uuid primary key references auth.users (id) on delete cascade,
  nome            text        not null default '',
  email           text,
  telefone        text,
  cpf             text,
  data_nascimento date,
  sexo            public.sexo not null default 'NAO_INFORMADO',
  avatar_url      text,
  role            public.user_role   not null default 'ALUNO',
  academia_id     uuid,
  filial_id       uuid,
  faixa           public.faixa,
  graus           smallint    not null default 0 check (graus between 0 and 6),
  peso_kg         numeric(5,2),
  altura_cm       smallint,
  contato_emergencia          text,
  observacoes     text,
  status          public.status_geral not null default 'ATIVO',
  ultimo_acesso   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint profiles_cpf_key unique (cpf)
);

comment on table  public.profiles is 'Perfil de domínio de cada usuário autenticado.';
comment on column public.profiles.role is 'ADM | MESTRE | PROFESSOR | INSTRUTOR | ALUNO';
comment on column public.profiles.filial_id is 'Filial onde a pessoa treina ou trabalha. É por aqui que o aluno entra na chamada.';

-- ---------------------------------------------------------------------------
-- 03.1.1 Migração: contato de emergência em campo único
--        (antes: contato_emergencia_nome + contato_emergencia_telefone)
-- ---------------------------------------------------------------------------
-- Statement próprio, FORA do bloco plpgsql: uma coluna criada e usada dentro
-- do mesmo bloco não é enxergada pelo UPDATE seguinte. E como o banco pode ser
-- antigo, este ALTER precisa vir ANTES de qualquer COMMENT sobre a coluna.
alter table public.profiles add column if not exists contato_emergencia text;

comment on column public.profiles.contato_emergencia is 'Quem avisar em caso de emergência: nome e telefone no mesmo campo.';
comment on column public.profiles.observacoes is 'Restrição para o treino: o que o professor precisa EVITAR (não o diagnóstico). Dado sensível — exige consentimento e tem teto de 300 caracteres (tg_profiles_dado_sensivel).';

do $$
declare
  v_tem_nome boolean;
  v_tem_tel  boolean;
begin
  select exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles'
                    and column_name = 'contato_emergencia_nome') into v_tem_nome;

  select exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'profiles'
                    and column_name = 'contato_emergencia_telefone') into v_tem_tel;

  -- o UPDATE vai por EXECUTE: um SQL estático citando coluna que pode não
  -- existir quebraria na hora do parse, mesmo dentro de um IF que não roda.
  if v_tem_nome and v_tem_tel then
    execute $x$
      update public.profiles
         set contato_emergencia = nullif(btrim(concat_ws(' · ',
               nullif(btrim(contato_emergencia_nome), ''),
               nullif(btrim(contato_emergencia_telefone), ''))), '')
       where contato_emergencia is null
    $x$;
  elsif v_tem_nome then
    execute $x$
      update public.profiles set contato_emergencia = nullif(btrim(contato_emergencia_nome), '')
       where contato_emergencia is null
    $x$;
  elsif v_tem_tel then
    execute $x$
      update public.profiles set contato_emergencia = nullif(btrim(contato_emergencia_telefone), '')
       where contato_emergencia is null
    $x$;
  end if;

  if v_tem_nome then alter table public.profiles drop column contato_emergencia_nome; end if;
  if v_tem_tel  then alter table public.profiles drop column contato_emergencia_telefone; end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 03.1.2 Dependentes — o filho que treina e o pai que administra
--
-- Quem inscreve a criança é o responsável, e ele não necessariamente treina.
-- O dependente é um PERFIL COMO OUTRO QUALQUER, só que sem conta de acesso:
-- presença, graduação, vínculo com academia, extrato de treino e mensalidade
-- são todos chaveados por profiles.id. Uma tabela paralela de "dependentes"
-- obrigaria a duplicar cada uma dessas partes.
--
-- Para isso, duas mudanças em profiles:
--   1) `id` deixa de ser obrigatoriamente um usuário do Auth — ganha default
--      próprio, porque o dependente não tem login;
--   2) a FK para auth.users cai, e no lugar dela entra um trigger de exclusão
--      (06) que preserva o comportamento antigo: apagou a conta, apagou o
--      perfil.
--
-- LIMITE CONHECIDO: se o dependente crescer e criar a própria conta, ela nasce
-- como um perfil novo — o histórico dele não migra sozinho.
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists responsavel_id uuid references public.profiles (id) on delete cascade;
alter table public.profiles alter column id set default gen_random_uuid();

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'profiles_id_fkey') then
    alter table public.profiles drop constraint profiles_id_fkey;
  end if;
end
$$;

comment on column public.profiles.responsavel_id is 'Quem administra este perfil. Preenchido = dependente (sem conta de acesso própria).';

-- ---------------------------------------------------------------------------
-- 03.1.3 A marca da exclusão pedida pelo titular (LGPD, art. 18, VI)
--
-- Exclusão de verdade apagaria junto o que a academia é OBRIGADA a guardar —
-- mensalidade recebida, lançamento de caixa, nota do mês (art. 16, I). Então o
-- que se apaga é a PESSOA: nome, e-mail, telefone, CPF, nascimento, foto e
-- tudo o mais some da linha, que fica como casca anônima sustentando o
-- histórico contábil. Esta coluna é o carimbo de quando isso aconteceu.
--
-- Vive aqui, e não na seção 12, porque a trigger tg_auth_user_removido (seção
-- 06) a consulta: perfil anonimizado não é apagado quando a conta do Auth cai.
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists anonimizado_em timestamptz;

comment on column public.profiles.anonimizado_em is 'Quando o titular pediu a exclusão e os dados pessoais foram apagados (LGPD, art. 18, VI). Nulo = perfil normal.';

-- ---------------------------------------------------------------------------
-- 03.2 academias
-- ---------------------------------------------------------------------------
create table if not exists public.academias (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  slug        text not null,
  cnpj        text,
  modalidade  text not null default 'Jiu-Jitsu',
  descricao   text,
  logo_url    text,
  cor_tema    text default '#e5342a',
  dono_id     uuid references public.profiles (id) on delete set null,
  telefone    text,
  email       text,
  site        text,
  fundada_em  date,
  status      public.status_geral not null default 'ATIVO',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint academias_slug_key unique (slug),
  constraint academias_cnpj_key unique (cnpj),
  constraint academias_nome_check check (char_length(btrim(nome)) >= 2)
);

comment on table public.academias is 'Academia (matriz da rede). Criada por ADM ou MESTRE.';

-- ---------------------------------------------------------------------------
-- 03.2.1 As modalidades da academia — A ORIGEM DE TUDO
--
-- É no modal da academia que se escolhe o que ela oferece, e é esta lista que
-- Horário, Planejamento e Técnicas oferecem como opção. Sem isto, cada tela
-- mostraria as três sempre, inclusive numa academia que só dá Jiu-Jitsu.
--
-- A coluna antiga `modalidade` (texto livre) continua existindo porque a
-- Vitrine e o Mapa a mostram como selo — mas ela deixa de ser digitada e passa
-- a ser DERIVADA desta lista pelo trigger `academia_modalidades_label`. Assim
-- as duas nunca divergem, e nenhuma tela pública precisou mudar.
-- ---------------------------------------------------------------------------
alter table public.academias add column if not exists modalidades text[] not null default '{JIU_JITSU}';
alter table public.academias drop constraint if exists academias_modalidades_check;
alter table public.academias add  constraint academias_modalidades_check
  check (cardinality(modalidades) >= 1
         and modalidades <@ array['JIU_JITSU','JUDO','MMA']::text[]);

-- Bancos que já existiam trazem a escolha no texto livre ("Jiu-Jitsu e Judô").
-- A leitura é estável: depois da migração o trigger reescreve `modalidade` a
-- partir da lista, e reler esse texto devolve exatamente a mesma lista.
-- Texto fora das três (ex.: "Muay Thai") não tem para onde ir e vira Jiu-Jitsu.
update public.academias
   set modalidades = coalesce(
         nullif(array_remove(array[
           case when modalidade ~* 'jiu|jj'  then 'JIU_JITSU' end,
           case when modalidade ~* 'jud'     then 'JUDO'      end,
           case when modalidade ~* 'mma'     then 'MMA'       end
         ], null), '{}'),
         array['JIU_JITSU']::text[])
 where modalidades = array['JIU_JITSU']::text[];

comment on column public.academias.modalidades is 'O que a academia oferece. Define as opções de Horário, Planejamento e Técnicas.';
comment on column public.academias.modalidade  is 'Selo da Vitrine/Mapa. DERIVADO de modalidades pelo trigger: não escreva aqui.';

-- Dia de corte das mensalidades: passado ele, o mês sem pagamento está em
-- atraso. É o padrão dos contratos novos e dos meses marcados como pagos no
-- controle de mensalidades. De 1 a 28, porque 29, 30 e 31 não existem em todo
-- mês. Quem muda é a direção, por public.definir_vencimento_academia.
alter table public.academias add column if not exists dia_vencimento smallint not null default 10;
alter table public.academias drop constraint if exists academias_dia_vencimento_check;
alter table public.academias add  constraint academias_dia_vencimento_check check (dia_vencimento between 1 and 28);

comment on column public.academias.dia_vencimento is 'Dia de corte (vencimento) das mensalidades da academia, de 1 a 28.';

-- ---------------------------------------------------------------------------
-- 03.2.2 Liberação do check-in pela mensalidade
--
-- Ligada, esta chave impede o check-in de quem tem mensalidade VENCIDA (a
-- regra mora em public.aluno_em_dia e a trava, em public.fazer_checkin).
--
-- Nasce DESLIGADA, e isso é deliberado: bloquear presença é uma trava que
-- atinge a pessoa na porta do tatame, e quem paga em dia mas ainda não teve o
-- pagamento LANÇADO seria barrado injustamente. Rodar este arquivo não pode
-- trancar ninguém de surpresa — ligar é decisão consciente da direção, no
-- modal da academia.
-- ---------------------------------------------------------------------------
alter table public.academias add column if not exists bloquear_checkin_inadimplente boolean not null default false;

comment on column public.academias.bloquear_checkin_inadimplente is 'Ligada, só faz check-in quem está em dia (sem mensalidade vencida). Nasce desligada.';

-- ---------------------------------------------------------------------------
-- 03.3 filiais
-- ---------------------------------------------------------------------------
create table if not exists public.filiais (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  nome           text not null,
  is_matriz      boolean not null default false,
  cep            text,
  logradouro     text,
  numero         text,
  complemento    text,
  bairro         text,
  cidade         text,
  uf             char(2),
  telefone       text,
  email          text,
  responsavel_id uuid references public.profiles (id) on delete set null,
  capacidade     integer check (capacidade is null or capacidade > 0),
  abre_as        time,
  fecha_as       time,
  status         public.status_geral not null default 'ATIVO',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint filiais_nome_por_academia_key unique (academia_id, nome)
);

-- Coordenadas, logo e visibilidade no mapa público (ALTER antes dos COMMENT,
-- porque em bancos criados nas versões anteriores estas colunas não existem).
alter table public.filiais add column if not exists latitude  numeric(10,7);
alter table public.filiais add column if not exists longitude numeric(10,7);
alter table public.filiais add column if not exists no_mapa   boolean not null default true;
alter table public.filiais add column if not exists logo_url  text;

comment on table  public.filiais is 'Unidade física de uma academia. Uma academia tem N filiais.';
comment on column public.filiais.no_mapa is 'Se a unidade aparece nas vitrines públicas: o mapa (com coordenadas) e o catálogo de academias em /vitrine.';
comment on column public.filiais.logo_url is 'Logo própria da unidade. Sem ela, usa-se a da academia e, por fim, a do app.';
comment on column public.filiais.latitude is 'Preenchida pela geocodificação do endereço (OpenStreetMap).';

-- FKs de profiles que dependem de academias/filiais (criadas depois das tabelas)
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_academia_id_fkey') then
    alter table public.profiles
      add constraint profiles_academia_id_fkey
      foreign key (academia_id) references public.academias (id) on delete set null;
  end if;

  if not exists (select 1 from pg_constraint where conname = 'profiles_filial_id_fkey') then
    alter table public.profiles
      add constraint profiles_filial_id_fkey
      foreign key (filial_id) references public.filiais (id) on delete set null;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 03.4 membros — vínculo usuário x filial (um usuário pode atuar em N filiais)
-- ---------------------------------------------------------------------------
create table if not exists public.membros (
  id           uuid primary key default gen_random_uuid(),
  filial_id    uuid not null references public.filiais (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  role         public.user_role not null default 'ALUNO',
  matricula    text,
  data_entrada date not null default current_date,
  data_saida   date,
  status       public.status_geral not null default 'ATIVO',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint membros_filial_user_key unique (filial_id, user_id),
  constraint membros_datas_check check (data_saida is null or data_saida >= data_entrada)
);

comment on table public.membros is 'Vínculo de um usuário com uma filial e o papel exercido nela.';

-- ---------------------------------------------------------------------------
-- 03.4.1 academia_membros — a MESMA pessoa em VÁRIAS academias
--
-- O papel deixou de ser global: alguém pode ser aluno numa academia, professor
-- em outra e dono de rede numa terceira. É esta tabela que responde "qual é o
-- meu papel AQUI", e é ela que define de quais academias a pessoa participa.
--
-- `profiles.role` continua existindo, mas com outro sentido: é o papel do
-- SISTEMA (só ADM importa) e o padrão de quem ainda não tem vínculo nenhum.
-- `profiles.academia_id` vira apenas a última academia usada.
-- ---------------------------------------------------------------------------
create table if not exists public.academia_membros (
  id          uuid primary key default gen_random_uuid(),
  academia_id uuid not null references public.academias (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  role        public.user_role not null default 'ALUNO',
  filial_id   uuid references public.filiais (id) on delete set null,
  status      public.status_geral not null default 'ATIVO',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint academia_membros_unico unique (academia_id, user_id)
);

comment on table  public.academia_membros is 'Participação de um usuário numa academia, com o papel que ele exerce NELA.';
comment on column public.academia_membros.role is 'Papel nesta academia. O da tabela profiles é só o do sistema (ADM) e o padrão.';
comment on column public.academia_membros.filial_id is 'Unidade principal da pessoa DENTRO desta academia.';

-- ---------------------------------------------------------------------------
-- 03.4.2 Migração: o vínculo único de profiles vira o primeiro membership
-- ---------------------------------------------------------------------------
do $$
begin
  -- 1) o que estava em profiles (uma academia por pessoa)
  --    ADM é papel de sistema; dentro de uma academia ele entra como dono.
  insert into public.academia_membros (academia_id, user_id, role, filial_id, status)
  select p.academia_id, p.id,
         case when p.role = 'ADM' then 'MESTRE_ADM'::public.user_role else p.role end,
         p.filial_id, p.status
    from public.profiles p
   where p.academia_id is not null
  on conflict (academia_id, user_id) do nothing;

  -- 2) vínculos de filial que ainda não tinham correspondente na academia
  insert into public.academia_membros (academia_id, user_id, role, filial_id, status)
  select distinct on (f.academia_id, m.user_id)
         f.academia_id, m.user_id, m.role, m.filial_id, m.status
    from public.membros m
    join public.filiais f on f.id = m.filial_id
   order by f.academia_id, m.user_id, m.created_at
  on conflict (academia_id, user_id) do nothing;

  -- 3) quem é dono da academia manda nela, independente do que veio acima
  insert into public.academia_membros (academia_id, user_id, role)
  select a.id, a.dono_id, 'MESTRE_ADM'
    from public.academias a
   where a.dono_id is not null
  on conflict (academia_id, user_id)
    do update set role = 'MESTRE_ADM', status = 'ATIVO';
end
$$;

-- ---------------------------------------------------------------------------
-- 03.5 horarios — grade semanal da FILIAL (substitui turmas + turma_horarios)
-- ---------------------------------------------------------------------------
create table if not exists public.horarios (
  id            uuid primary key default gen_random_uuid(),
  filial_id     uuid not null references public.filiais (id) on delete cascade,
  descricao     text,
  dia_semana    smallint not null check (dia_semana between 0 and 6), -- 0=domingo
  hora_inicio   time not null,
  hora_fim      time not null,
  tipo          public.tipo_treino not null default 'KIMONO',
  publico       public.publico_treino not null default 'MISTO',
  nivel         text not null default 'Todos',
  faixa_etaria  text not null default 'Adulto',
  status        public.status_geral not null default 'ATIVO',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint horarios_intervalo_check check (hora_fim > hora_inicio),
  constraint horarios_slot_key unique (filial_id, dia_semana, hora_inicio)
);

-- Mesma regra do contato de emergência: os ALTER vêm antes dos COMMENT, porque
-- em bancos criados nas versões anteriores estas colunas ainda não existem.
alter table public.horarios add column if not exists tipo    public.tipo_treino    not null default 'KIMONO';
alter table public.horarios add column if not exists publico public.publico_treino not null default 'MISTO';
-- Nasce DESLIGADO: quem abre um horário para aula experimental é a academia.
-- Nem todo treino serve para quem nunca pisou no tatame (competição, avançado).
alter table public.horarios add column if not exists aceita_experimental boolean not null default false;

-- ---------------------------------------------------------------------------
-- 03.5.3 MODALIDADE — Jiu-Jitsu, Judô e MMA
--
-- A academia pode oferecer as três, e elas podem acontecer NO MESMO HORÁRIO
-- (salas diferentes, professores diferentes). Por isso a modalidade entra na
-- CHAVE DO SLOT: sem ela, `horarios_slot_key` proibiria o segundo treino das
-- 19h de segunda na mesma unidade.
--
-- Um horário tem UMA modalidade — é a grade daquela modalidade, e é por ela
-- que o aluno marca presença e o professor registra a aula dada. Planejamento
-- (03.16) e técnica (03.15) aceitam VÁRIAS: o mesmo aquecimento serve a mais
-- de uma.
--
-- `text` com check, e não enum: a lista cresce (boxe, muay thai), e as seções
-- 02.1 e 02.2 mostram o preço de mexer em enum dentro deste arquivo.
-- ---------------------------------------------------------------------------
alter table public.horarios add column if not exists modalidade text not null default 'JIU_JITSU';
alter table public.horarios drop constraint if exists horarios_modalidade_check;
alter table public.horarios add  constraint horarios_modalidade_check
  check (modalidade in ('JIU_JITSU','JUDO','MMA'));

-- bancos criados antes disto vêm com a chave de três colunas: ela é trocada
-- pela de quatro, e o drop antes do add mantém o arquivo re-executável
alter table public.horarios drop constraint if exists horarios_slot_key;
alter table public.horarios add  constraint horarios_slot_key
  unique (filial_id, dia_semana, hora_inicio, modalidade);

create index if not exists idx_horarios_modalidade on public.horarios (modalidade);

comment on table  public.horarios is 'Treino recorrente de uma filial num dia da semana e faixa de horário.';
comment on column public.horarios.modalidade is 'JIU_JITSU, JUDO ou MMA. Entra na chave do slot: a mesma unidade pode ter modalidades simultâneas.';
comment on column public.horarios.dia_semana is '0=Dom, 1=Seg, 2=Ter, 3=Qua, 4=Qui, 5=Sex, 6=Sáb';
comment on column public.horarios.tipo is 'KIMONO (gi) ou NOGI (sem kimono).';
comment on column public.horarios.publico is 'Público do treino: MASCULINO, FEMININO ou MISTO.';
comment on column public.horarios.aceita_experimental is 'Se este horário aparece para agendamento de aula experimental na vitrine pública.';

-- ---------------------------------------------------------------------------
-- 03.5.1 horario_professores — um treino pode ter vários professores
-- ---------------------------------------------------------------------------
create table if not exists public.horario_professores (
  horario_id   uuid not null references public.horarios (id) on delete cascade,
  professor_id uuid not null references public.profiles (id) on delete cascade,
  principal    boolean not null default false,
  created_at   timestamptz not null default now(),
  primary key (horario_id, professor_id)
);

comment on table public.horario_professores is 'Professores/instrutores que conduzem o treino. Vários por horário.';

-- ---------------------------------------------------------------------------
-- 03.5.2 Migração de bancos criados na versão anterior de `horarios`
--        (professor único + capacidade). Idempotente.
-- ---------------------------------------------------------------------------
do $$
begin
  -- professor_id (1:1) → horario_professores (N:N)
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'horarios' and column_name = 'professor_id'
  ) then
    insert into public.horario_professores (horario_id, professor_id, principal)
    select id, professor_id, true from public.horarios where professor_id is not null
    on conflict do nothing;

    alter table public.horarios drop column professor_id;
  end if;

  -- capacidade e cor deixaram de ser controladas
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'horarios' and column_name = 'capacidade'
  ) then
    alter table public.horarios drop column capacidade;
  end if;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'horarios' and column_name = 'cor'
  ) then
    alter table public.horarios drop column cor;
  end if;

  -- o treino não tem mais nome próprio: é identificado por dia, horário,
  -- tipo (Kimono/No-Gi), público e nível.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'horarios' and column_name = 'nome'
  ) then
    alter table public.horarios drop column nome;
  end if;
  -- `tipo` e `publico` são garantidos logo após o create table, acima
end
$$;

-- ---------------------------------------------------------------------------
-- 03.6 aulas — ocorrência concreta de um horário numa data
-- ---------------------------------------------------------------------------
create table if not exists public.aulas (
  id           uuid primary key default gen_random_uuid(),
  filial_id    uuid not null references public.filiais (id) on delete cascade,
  horario_id   uuid references public.horarios (id) on delete set null,
  data         date not null default current_date,
  hora_inicio  time,
  hora_fim     time,
  titulo       text,
  instrutor_id uuid references public.profiles (id) on delete set null,
  conteudo     text,
  observacoes  text,
  status       public.status_aula not null default 'AGENDADA',
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint aulas_slot_key unique (filial_id, data, hora_inicio)
);

comment on table  public.aulas is 'Aula de um dia. Nasce de um horário da grade ou avulsa (horario_id nulo).';

-- ---------------------------------------------------------------------------
-- A aula concreta herda a MODALIDADE do horário (03.5.3).
--
-- Ela entra na chave do slot pelo mesmo motivo da grade — e aqui o risco é
-- maior: Judô e Jiu-Jitsu às 19h na mesma unidade são DUAS aulas, e com a
-- chave antiga (filial, data, hora) as duas caíam na mesma linha. O aluno de
-- Judô marcaria presença na aula de Jiu-Jitsu, e o Check-in Class pagaria a
-- aula errada.
-- ---------------------------------------------------------------------------
alter table public.aulas add column if not exists modalidade text not null default 'JIU_JITSU';
alter table public.aulas drop constraint if exists aulas_modalidade_check;
alter table public.aulas add  constraint aulas_modalidade_check
  check (modalidade in ('JIU_JITSU','JUDO','MMA'));

alter table public.aulas drop constraint if exists aulas_slot_key;
alter table public.aulas add  constraint aulas_slot_key
  unique (filial_id, data, hora_inicio, modalidade);

comment on column public.aulas.modalidade is 'Copiada do horário quando a aula é aberta. Está na chave do slot, junto de filial, data e hora.';

-- ---------------------------------------------------------------------------
-- 03.7 presencas — chamada
-- ---------------------------------------------------------------------------
create table if not exists public.presencas (
  id             uuid primary key default gen_random_uuid(),
  aula_id        uuid not null references public.aulas (id) on delete cascade,
  aluno_id       uuid not null references public.profiles (id) on delete cascade,
  presente       boolean not null default true,
  justificativa  text,
  checkin_em     timestamptz not null default now(),
  registrado_por uuid references public.profiles (id) on delete set null,
  constraint presencas_aula_aluno_key unique (aula_id, aluno_id)
);

-- ---------------------------------------------------------------------------
-- 03.7.1 Aprovação da presença — o check-in vira registro definitivo
--
-- Quem marca é o aluno, e enquanto ninguém conferiu ele pode desmarcar: errou
-- o treino, marcou pelo filho errado, desistiu. Depois que o professor aprova,
-- a presença deixa de ser dele: nem ele nem o responsável mexem mais, e só o
-- professor (para cima) exclui.
--
-- `aprovada_em` nulo = pendente. É por este campo que a tela de aprovação
-- separa o que ainda precisa de conferência.
-- ---------------------------------------------------------------------------
alter table public.presencas add column if not exists aprovada_em  timestamptz;
alter table public.presencas add column if not exists aprovada_por uuid references public.profiles (id) on delete set null;

comment on column public.presencas.aprovada_em is 'Quando a presença foi conferida. Nulo = pendente, e nesse estado o aluno ainda pode desmarcar.';
comment on column public.presencas.aprovada_por is 'Quem aprovou. Professor para cima; o instrutor lança presença mas não aprova.';

-- ---------------------------------------------------------------------------
-- 03.8 graduacoes — histórico de faixas/graus
-- ---------------------------------------------------------------------------
create table if not exists public.graduacoes (
  id            uuid primary key default gen_random_uuid(),
  aluno_id      uuid not null references public.profiles (id) on delete cascade,
  academia_id   uuid references public.academias (id) on delete set null,
  faixa         public.faixa not null,
  graus         smallint not null default 0 check (graus between 0 and 6),
  data          date not null default current_date,
  concedida_por uuid references public.profiles (id) on delete set null,
  observacao    text,
  created_at    timestamptz not null default now()
);

comment on table public.graduacoes is 'Histórico de graduação. A faixa atual também é espelhada em profiles.';

-- ---------------------------------------------------------------------------
-- 03.9 planos
-- ---------------------------------------------------------------------------
create table if not exists public.planos (
  id            uuid primary key default gen_random_uuid(),
  academia_id   uuid not null references public.academias (id) on delete cascade,
  nome          text not null,
  descricao     text,
  valor         numeric(10,2) not null check (valor >= 0),
  periodicidade public.periodicidade not null default 'MENSAL',
  aulas_semana  smallint,
  status        public.status_geral not null default 'ATIVO',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint planos_nome_por_academia_key unique (academia_id, nome)
);

-- ---------------------------------------------------------------------------
-- 03.10 contratos — aluno x plano
-- ---------------------------------------------------------------------------
create table if not exists public.contratos (
  id             uuid primary key default gen_random_uuid(),
  aluno_id       uuid not null references public.profiles (id) on delete cascade,
  plano_id       uuid not null references public.planos (id) on delete restrict,
  filial_id      uuid not null references public.filiais (id) on delete cascade,
  data_inicio    date not null default current_date,
  data_fim       date,
  dia_vencimento smallint not null default 10 check (dia_vencimento between 1 and 28),
  desconto       numeric(10,2) not null default 0 check (desconto >= 0),
  status         public.status_matricula not null default 'ATIVA',
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint contratos_datas_check check (data_fim is null or data_fim >= data_inicio)
);

-- ---------------------------------------------------------------------------
-- 03.11 mensalidades
-- ---------------------------------------------------------------------------
create table if not exists public.mensalidades (
  id              uuid primary key default gen_random_uuid(),
  contrato_id     uuid references public.contratos (id) on delete cascade,
  aluno_id        uuid not null references public.profiles (id) on delete cascade,
  filial_id       uuid not null references public.filiais (id) on delete cascade,
  competencia     date not null,                      -- sempre dia 1 do mês de referência
  valor           numeric(10,2) not null check (valor >= 0),
  vencimento      date not null,
  pago_em         date,
  valor_pago      numeric(10,2) check (valor_pago is null or valor_pago >= 0),
  forma_pagamento public.forma_pagamento,
  status          public.status_mensalidade not null default 'PENDENTE',
  observacao      text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint mensalidades_competencia_key unique (aluno_id, competencia, contrato_id)
);

-- ---------------------------------------------------------------------------
-- 03.11.1 O RECEBIMENTO que escreveu esta linha
--
-- Um pagamento trimestral toca TRÊS meses. Sem saber quais, editar ou excluir
-- a entrada no caixa seria adivinhação: apagar a linha que aparece na lista
-- deixaria os dois meses seguintes pagos por um dinheiro que não existe mais.
--
-- `recebimento_id` é o grupo: todas as linhas escritas por uma mesma chamada
-- de public.receber_mensalidade carregam o mesmo id. É por ele que se desfaz
-- o recebimento inteiro, e é o que torna a edição possível — editar é desfazer
-- e refazer na mesma transação.
--
-- `plano_id` é o instantâneo do que foi cobrado. Sem ele não dá para reabrir o
-- modal de edição sabendo a periodicidade: a mensalidade só conhece o
-- CONTRATO, e quem paga sem contrato não teria plano nenhum de volta.
-- ---------------------------------------------------------------------------
alter table public.mensalidades add column if not exists recebimento_id uuid;
alter table public.mensalidades add column if not exists plano_id uuid references public.planos (id) on delete set null;

comment on column public.mensalidades.recebimento_id is 'Agrupa as linhas escritas por um mesmo recebimento. É por ele que o caixa desfaz ou edita a entrada de mensalidade.';
comment on column public.mensalidades.plano_id is 'O plano cobrado neste recebimento. Instantâneo: serve para reabrir a edição sabendo a periodicidade.';

-- desfazer um recebimento busca todas as linhas do grupo: é o acesso que
-- precisa ser rápido, e ele é sempre por id de grupo
create index if not exists idx_mensalidades_recebimento
  on public.mensalidades (recebimento_id)
  where recebimento_id is not null;

-- ---------------------------------------------------------------------------
-- 03.12 avisos — mural
-- ---------------------------------------------------------------------------
create table if not exists public.avisos (
  id          uuid primary key default gen_random_uuid(),
  academia_id uuid not null references public.academias (id) on delete cascade,
  filial_id   uuid references public.filiais (id) on delete cascade,
  titulo      text not null,
  mensagem    text not null,
  fixado      boolean not null default false,
  autor_id    uuid references public.profiles (id) on delete set null,
  publicado_em timestamptz not null default now(),
  expira_em   timestamptz,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 03.12.1 Avisos com período, recorrência e confirmação de leitura
--
-- O aviso vale de `publicado_em` a `expira_em` (sem fim = até ser desligado).
-- Recorrente: dentro desse período, só entre os dias `dia_inicio` e `dia_fim`
-- de cada mês — o lembrete de vencimento na primeira semana, por exemplo.
-- Enquanto está no ar, aparece em pop-up para cada integrante até ele
-- confirmar a leitura (03.12.2).
-- ---------------------------------------------------------------------------
alter table public.avisos add column if not exists ativo      boolean     not null default true;
alter table public.avisos add column if not exists recorrente boolean     not null default false;
alter table public.avisos add column if not exists dia_inicio smallint;
alter table public.avisos add column if not exists dia_fim    smallint;
alter table public.avisos add column if not exists destino    text        not null default 'TODOS';
alter table public.avisos add column if not exists updated_at timestamptz not null default now();

alter table public.avisos drop constraint if exists avisos_destino_check;
alter table public.avisos add  constraint avisos_destino_check check (destino in ('TODOS','ALUNOS','EQUIPE'));

alter table public.avisos drop constraint if exists avisos_recorrencia_check;
alter table public.avisos add  constraint avisos_recorrencia_check check (
  not recorrente or (dia_inicio between 1 and 31 and dia_fim between 1 and 31)
);

-- `not valid`: avisos antigos não são reavaliados; a regra vale para o que
-- for gravado daqui em diante
alter table public.avisos drop constraint if exists avisos_periodo_check;
alter table public.avisos add  constraint avisos_periodo_check
  check (expira_em is null or expira_em > publicado_em) not valid;

comment on table  public.avisos is 'Avisos da academia. No ar, aparecem em pop-up para cada integrante até a confirmação de leitura.';
comment on column public.avisos.publicado_em is 'Início do período em que o aviso vale.';
comment on column public.avisos.expira_em is 'Fim do período. Nulo = sem prazo, até ser desligado.';
comment on column public.avisos.recorrente is 'Repete todo mês, só entre dia_inicio e dia_fim (dentro do período).';
comment on column public.avisos.destino is 'TODOS, ALUNOS ou EQUIPE — quem recebe o pop-up.';

-- ---------------------------------------------------------------------------
-- 03.12.2 aviso_leituras — quem confirmou a leitura de cada aviso
--
-- `ciclo` separa as ocorrências do aviso recorrente: confirmar o lembrete de
-- setembro não pode calar o de outubro. No aviso comum o ciclo é fixo
-- (2000-01-01): uma confirmação e pronto. Quem calcula é public.aviso_ciclo.
-- ---------------------------------------------------------------------------
create table if not exists public.aviso_leituras (
  aviso_id uuid        not null references public.avisos (id) on delete cascade,
  user_id  uuid        not null references public.profiles (id) on delete cascade,
  ciclo    date        not null default date '2000-01-01',
  lido_em  timestamptz not null default now(),
  primary key (aviso_id, user_id, ciclo)
);

comment on table public.aviso_leituras is 'Confirmações de leitura dos avisos. Uma por pessoa e por ciclo (mês, no aviso recorrente).';

-- ---------------------------------------------------------------------------
-- 03.13 convite_links — link público de entrada, por academia
--
-- A academia gera quantos links quiser (um geral, um por filial, um por
-- campanha). O link pode ser ativado, inativado ou excluído a qualquer momento.
-- Quem abre o link não entra direto: ele SOLICITA participação (03.14).
-- ---------------------------------------------------------------------------
create table if not exists public.convite_links (
  id          uuid primary key default gen_random_uuid(),
  academia_id uuid not null references public.academias (id) on delete cascade,
  filial_id   uuid references public.filiais (id) on delete set null,
  titulo      text not null default 'Convite',
  token       text not null default encode(extensions.gen_random_bytes(8), 'hex'),
  role        public.user_role not null default 'ALUNO',
  status      public.status_geral not null default 'ATIVO',
  expira_em   timestamptz,
  max_usos    integer check (max_usos is null or max_usos > 0),
  usos        integer not null default 0,
  criado_por  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint convite_links_token_key unique (token)
);

comment on table  public.convite_links is 'Link público de convite de uma academia. ATIVO/INATIVO, com validade e limite de usos opcionais.';
comment on column public.convite_links.filial_id is 'Unidade sugerida ao solicitante; ele pode trocar depois no perfil.';

-- ---------------------------------------------------------------------------
-- 03.14 solicitacoes — pedidos de participação, aprovados pela academia
-- ---------------------------------------------------------------------------
create table if not exists public.solicitacoes (
  id           uuid primary key default gen_random_uuid(),
  academia_id  uuid not null references public.academias (id) on delete cascade,
  filial_id    uuid references public.filiais (id) on delete set null,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  link_id      uuid references public.convite_links (id) on delete set null,
  role         public.user_role not null default 'ALUNO',
  mensagem     text,
  status       public.status_solicitacao not null default 'PENDENTE',
  decidido_por uuid references public.profiles (id) on delete set null,
  decidido_em  timestamptz,
  motivo       text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint solicitacoes_unica_key unique (academia_id, user_id)
);

comment on table public.solicitacoes is 'Pedido de entrada numa academia. O mestre ou professor aprova/recusa, individual ou em lote.';

-- ---------------------------------------------------------------------------
-- 03.15 tecnicas — acervo da academia, separado por etapa do treino
--
-- Cada academia mantém o próprio repertório: aquecimentos, técnicas e formatos
-- de sparring. É daqui que o planejamento (03.16) monta a aula.
-- ---------------------------------------------------------------------------
create table if not exists public.tecnicas (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  etapa          public.etapa_treino not null,
  nome           text not null,
  descricao      text,
  posicao        text,
  nivel          text not null default 'Todos',
  faixa_minima   public.faixa,
  duracao_padrao smallint check (duracao_padrao is null or (duracao_padrao > 0 and duracao_padrao <= 300)),
  video_url      text,
  status         public.status_geral not null default 'ATIVO',
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint tecnicas_nome_check check (char_length(btrim(nome)) >= 2),
  constraint tecnicas_nome_por_etapa_key unique (academia_id, etapa, nome)
);

comment on table  public.tecnicas is 'Repertório da academia: o que pode entrar num treino, por etapa.';
comment on column public.tecnicas.etapa is 'AQUECIMENTO, TECNICA ou SPARRING.';
comment on column public.tecnicas.duracao_padrao is 'Minutos sugeridos ao incluir no planejamento. Só uma sugestão: o tempo real é definido no plano.';

-- A mesma técnica serve a mais de uma modalidade — uma queda vale no Judô e no
-- MMA, um aquecimento vale nas três. Por isso aqui é LISTA, e não uma coluna
-- só como no horário. O índice GIN sustenta o filtro por modalidade (`&&`).
alter table public.tecnicas add column if not exists modalidades text[] not null default '{JIU_JITSU}';
alter table public.tecnicas drop constraint if exists tecnicas_modalidades_check;
alter table public.tecnicas add  constraint tecnicas_modalidades_check
  check (cardinality(modalidades) >= 1
         and modalidades <@ array['JIU_JITSU','JUDO','MMA']::text[]);

create index if not exists idx_tecnicas_modalidades on public.tecnicas using gin (modalidades);

comment on column public.tecnicas.modalidades is 'Em quais modalidades a técnica serve. Pelo menos uma; a mesma técnica pode valer para várias.';

-- ---------------------------------------------------------------------------
-- 03.16 planos_treino — o planejamento, aplicado a um ou vários horários
--
-- O plano é da ACADEMIA e vale por um PERÍODO (data_inicio → data_fim). Os
-- horários em que ele será aplicado ficam em plano_horarios (03.16.1), o que
-- permite montar um treino e usá-lo em várias unidades e dias.
--
-- A regra inversa vale sempre: um horário não tem dois planejamentos ao mesmo
-- tempo. Períodos que não se cruzam são permitidos — é assim que se prepara o
-- plano do mês seguinte sem apagar o atual (trigger em 06).
-- ---------------------------------------------------------------------------
create table if not exists public.planos_treino (
  id          uuid primary key default gen_random_uuid(),
  academia_id uuid references public.academias (id) on delete cascade,
  data_inicio date not null default current_date,
  data_fim    date not null default current_date,
  titulo      text,
  objetivo    text,
  observacoes text,
  status      public.status_geral not null default 'ATIVO',
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 03.16.1 Migração do modelo anterior (plano preso a UMA filial e UM horário)
-- ---------------------------------------------------------------------------
alter table public.planos_treino add column if not exists academia_id uuid references public.academias (id) on delete cascade;
alter table public.planos_treino add column if not exists data_inicio date;
alter table public.planos_treino add column if not exists data_fim    date;

create table if not exists public.plano_horarios (
  plano_id   uuid not null references public.planos_treino (id) on delete cascade,
  horario_id uuid not null references public.horarios (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (plano_id, horario_id)
);

do $$
declare
  v_orfaos integer;
begin
  -- academia: vinha indiretamente, pela filial do plano
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'planos_treino' and column_name = 'filial_id') then
    execute $x$
      update public.planos_treino p
         set academia_id = f.academia_id
        from public.filiais f
       where f.id = p.filial_id and p.academia_id is null
    $x$;
  end if;

  -- a data única virou período
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'planos_treino' and column_name = 'data') then
    execute $x$
      update public.planos_treino
         set data_inicio = coalesce(data_inicio, data, current_date),
             data_fim    = coalesce(data_fim, data, current_date + 30)
    $x$;
  end if;

  update public.planos_treino
     set data_inicio = coalesce(data_inicio, current_date),
         data_fim    = coalesce(data_fim, current_date + 30)
   where data_inicio is null or data_fim is null;

  -- o horário único virou lista
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'planos_treino' and column_name = 'horario_id') then
    execute $x$
      insert into public.plano_horarios (plano_id, horario_id)
      select id, horario_id from public.planos_treino where horario_id is not null
      on conflict do nothing
    $x$;
    alter table public.planos_treino drop column horario_id;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'planos_treino' and column_name = 'filial_id') then
    alter table public.planos_treino drop column filial_id;
  end if;

  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'planos_treino' and column_name = 'data') then
    alter table public.planos_treino drop column data;
  end if;

  -- plano sem academia não é exibível por ninguém (a filial de origem sumiu)
  select count(*) into v_orfaos from public.planos_treino where academia_id is null;
  if v_orfaos > 0 then
    raise notice 'Removendo % planejamento(s) sem academia de origem.', v_orfaos;
    delete from public.planos_treino where academia_id is null;
  end if;
end
$$;

alter table public.planos_treino alter column academia_id set not null;
alter table public.planos_treino alter column data_inicio set not null;
alter table public.planos_treino alter column data_inicio set default current_date;
alter table public.planos_treino alter column data_fim    set not null;
alter table public.planos_treino alter column data_fim    set default current_date;

alter table public.planos_treino drop constraint if exists planos_treino_periodo_check;
alter table public.planos_treino add  constraint planos_treino_periodo_check check (data_fim >= data_inicio);

comment on table  public.planos_treino is 'Planejamento de treino: técnicas, descansos e tempos, aplicado a um ou vários horários por um período.';
comment on column public.planos_treino.data_inicio is 'A partir de quando o plano vale nos horários ligados a ele.';
comment on column public.planos_treino.data_fim is 'Data limite: até quando o plano fica atribuído àqueles horários.';
comment on table  public.plano_horarios is 'Horários em que o plano será aplicado. Um horário não aceita dois planos com períodos que se cruzam.';

-- O mesmo planejamento pode ser aplicado em modalidades diferentes: por isso
-- LISTA, como nas técnicas. É uma etiqueta do plano — quem de fato decide onde
-- ele vale são os horários ligados a ele (plano_horarios), e cada horário já
-- tem a sua modalidade.
alter table public.planos_treino add column if not exists modalidades text[] not null default '{JIU_JITSU}';
alter table public.planos_treino drop constraint if exists planos_treino_modalidades_check;
alter table public.planos_treino add  constraint planos_treino_modalidades_check
  check (cardinality(modalidades) >= 1
         and modalidades <@ array['JIU_JITSU','JUDO','MMA']::text[]);

create index if not exists idx_planos_treino_modalidades on public.planos_treino using gin (modalidades);

comment on column public.planos_treino.modalidades is 'Modalidades a que o planejamento se aplica. Pelo menos uma.';

-- ---------------------------------------------------------------------------
-- 03.17 plano_itens — a linha do tempo do treino
--
-- Cada item é uma técnica, uma atividade livre ou um DESCANSO, com o tempo
-- reservado e a posição (`ordem`) na sequência da aula.
--
-- `etapa` é nula só em descanso: é assim que se registra a pausa ENTRE etapas.
-- Um descanso dentro de uma etapa mantém a etapa preenchida.
-- ---------------------------------------------------------------------------
create table if not exists public.plano_itens (
  id         uuid primary key default gen_random_uuid(),
  plano_id   uuid not null references public.planos_treino (id) on delete cascade,
  tecnica_id uuid references public.tecnicas (id) on delete set null,
  etapa      public.etapa_treino,
  descanso   boolean not null default false,
  descricao  text,
  minutos    smallint not null check (minutos > 0 and minutos <= 300),
  ordem      smallint not null default 0,
  observacao text,
  created_at timestamptz not null default now()
);

-- migração: nas versões anteriores não havia descanso e a etapa era obrigatória
alter table public.plano_itens add column if not exists descanso boolean not null default false;
alter table public.plano_itens alter column etapa drop not null;

alter table public.plano_itens drop constraint if exists plano_itens_conteudo_check;
alter table public.plano_itens add  constraint plano_itens_conteudo_check check (
  case
    when descanso then tecnica_id is null
    else etapa is not null
         and (tecnica_id is not null or nullif(btrim(descricao), '') is not null)
  end
);

comment on table  public.plano_itens is 'Item do planejamento: técnica, atividade livre ou descanso, com o tempo reservado.';
comment on column public.plano_itens.descanso is 'Pausa. Pode ficar entre etapas (etapa nula) ou entre técnicas de uma etapa.';
comment on column public.plano_itens.ordem is 'Posição na sequência da aula. É o que o arrastar-e-soltar da tela grava.';

-- ---------------------------------------------------------------------------
-- 03.18 aulas.plano_id — qual planejamento foi aplicado naquela aula
--
-- Fica aqui, e não em 03.6, porque a referência exige que planos_treino já
-- exista. É gravado quando a aula é aberta (public.abrir_aula) ou no primeiro
-- check-in do dia, e é o que liga a presença ao conteúdo treinado.
-- ---------------------------------------------------------------------------
alter table public.aulas add column if not exists plano_id uuid references public.planos_treino (id) on delete set null;

comment on column public.aulas.plano_id is 'Planejamento aplicado nesta aula. Define o que entra na apuração de tempo de cada aluno.';

-- ---------------------------------------------------------------------------
-- 03.19 presenca_tecnicas — o extrato de treino do aluno
--
-- A cada presença confirmada, o conteúdo planejado para aquela aula vira uma
-- linha por atividade: quanto tempo, em qual técnica, em qual etapa. É o que
-- responde, na hora da graduação, "quanto tempo este aluno treinou passagem
-- de guarda?".
--
-- É um INSTANTÂNEO, de propósito: `nome` guarda o nome da técnica no dia do
-- treino e a FK cai para nulo se ela for excluída depois. Reescrever o
-- planejamento no mês seguinte não pode reescrever o histórico de ninguém.
--
-- Descanso não entra: pausa não é tempo de treino.
-- ---------------------------------------------------------------------------
create table if not exists public.presenca_tecnicas (
  id          uuid primary key default gen_random_uuid(),
  presenca_id uuid not null references public.presencas (id) on delete cascade,
  aluno_id    uuid not null references public.profiles (id) on delete cascade,
  academia_id uuid references public.academias (id) on delete set null,
  tecnica_id  uuid references public.tecnicas (id) on delete set null,
  etapa       public.etapa_treino,
  nome        text not null,
  minutos     smallint not null check (minutos > 0 and minutos <= 300),
  data        date not null default current_date,
  created_at  timestamptz not null default now()
);

comment on table  public.presenca_tecnicas is 'Tempo apurado por atividade em cada presença. Base do histórico de treino do aluno.';
comment on column public.presenca_tecnicas.nome is 'Nome da técnica no dia do treino. Preserva o histórico se a técnica for renomeada ou excluída.';
comment on column public.presenca_tecnicas.aluno_id is 'Redundante com presencas.aluno_id, e de propósito: é por ele que se consulta o extrato do aluno.';

-- ---------------------------------------------------------------------------
-- 03.20 aulas_experimentais — o pedido feito pela vitrine pública
--
-- Quem pede ainda não tem conta: é um visitante. Por isso o pedido não é um
-- perfil nem uma presença — é um contato, com o treino que ele escolheu.
--
-- Ninguém insere direto nesta tabela (não há policy de INSERT): o único
-- caminho é agendar_aula_experimental, que valida o horário, a data e o
-- contato. Hora e tipo são INSTANTÂNEOS: se a grade mudar depois, o pedido
-- continua dizendo o que foi prometido à pessoa.
-- ---------------------------------------------------------------------------
create table if not exists public.aulas_experimentais (
  id               uuid primary key default gen_random_uuid(),
  academia_id      uuid not null references public.academias (id) on delete cascade,
  filial_id        uuid not null references public.filiais (id) on delete cascade,
  horario_id       uuid references public.horarios (id) on delete set null,
  data             date not null,
  hora_inicio      time not null,
  hora_fim         time,
  tipo             public.tipo_treino,
  nome             text not null,
  telefone         text not null,
  -- só os dígitos: é por eles que se reconhece o mesmo telefone digitado de
  -- jeitos diferentes, "(11) 99999-0000" e "11999990000"
  telefone_digitos text generated always as (regexp_replace(telefone, '\D', '', 'g')) stored,
  email            text,
  experiencia      text,
  mensagem         text,
  status           public.status_experimental not null default 'PENDENTE',
  -- LGPD: o visitante autorizou o contato, e quando
  consentimento_em timestamptz not null,
  tratado_por      uuid references public.profiles (id) on delete set null,
  tratado_em       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint aulas_experimentais_nome_check check (char_length(btrim(nome)) between 2 and 120),
  constraint aulas_experimentais_experiencia_check
    check (experiencia is null or experiencia in ('NUNCA','JA_TREINOU','TREINA'))
);

comment on table  public.aulas_experimentais is 'Pedidos de aula experimental feitos pela vitrine pública. Inserção só pela função agendar_aula_experimental.';
comment on column public.aulas_experimentais.consentimento_em is 'Quando o visitante autorizou a academia a contatá-lo (LGPD).';

-- ---------------------------------------------------------------------------
-- 03.21 produtos — a loja da academia
--
-- A direção publica o que vende (kimono, faixa, rash guard, suplemento…) e os
-- integrantes reservam pelo app. Não há pagamento online: o pedido é uma
-- reserva, e pagamento e retirada a academia combina direto com a pessoa.
--
-- `estoque` nulo = sem controle. Com número, cada pedido desconta e o pedido
-- cancelado devolve (pedir_produto e tg_pedido_loja). `fotos`: até 4 URLs do
-- bucket `produtos`; a primeira é a capa.
-- ---------------------------------------------------------------------------
create table if not exists public.produtos (
  id                uuid primary key default gen_random_uuid(),
  academia_id       uuid not null references public.academias (id) on delete cascade,
  nome              text not null,
  descricao         text,
  categoria         text not null default 'OUTRO',
  preco             numeric(10,2) not null check (preco >= 0),
  preco_promocional numeric(10,2) check (preco_promocional is null or preco_promocional >= 0),
  tamanhos          text[] not null default '{}',
  estoque           integer check (estoque is null or estoque >= 0),
  fotos             text[] not null default '{}',
  destaque          boolean not null default false,
  ativo             boolean not null default true,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint produtos_nome_check check (char_length(btrim(nome)) between 2 and 120),
  constraint produtos_promo_check check (preco_promocional is null or preco_promocional < preco),
  constraint produtos_fotos_check check (cardinality(fotos) <= 4),
  constraint produtos_categoria_check
    check (categoria in ('KIMONO','FAIXA','RASHGUARD','VESTUARIO','ACESSORIO','SUPLEMENTO','OUTRO'))
);

comment on table  public.produtos is 'Loja da academia: produtos publicados pela direção para os integrantes reservarem.';
comment on column public.produtos.estoque is 'Nulo = sem controle de estoque. Com número, o pedido desconta e o cancelamento devolve.';
comment on column public.produtos.fotos is 'Até 4 URLs públicas do bucket produtos; a primeira é a capa.';

-- ---------------------------------------------------------------------------
-- 03.22 pedidos_loja — a reserva de um produto por um integrante
--
-- Nome e preço são INSTANTÂNEOS: se o produto mudar de preço ou sair da loja
-- depois, o pedido continua dizendo o que foi combinado. Ninguém insere direto
-- (não há policy de INSERT): o caminho é public.pedir_produto.
-- ---------------------------------------------------------------------------
create table if not exists public.pedidos_loja (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  produto_id     uuid references public.produtos (id) on delete set null,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  produto_nome   text not null,
  preco_unitario numeric(10,2) not null check (preco_unitario >= 0),
  tamanho        text,
  quantidade     smallint not null default 1 check (quantidade between 1 and 20),
  observacao     text,
  status         text not null default 'PENDENTE',
  pago           boolean not null default false,
  tratado_por    uuid references public.profiles (id) on delete set null,
  tratado_em     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint pedidos_loja_status_check check (status in ('PENDENTE','CONFIRMADO','ENTREGUE','CANCELADO'))
);

comment on table  public.pedidos_loja is 'Reservas feitas na loja da academia. Criadas só por public.pedir_produto.';
comment on column public.pedidos_loja.status is 'PENDENTE (aguardando a academia), CONFIRMADO (separado), ENTREGUE ou CANCELADO.';

-- Encomenda: sem estoque suficiente, o pedido não é recusado — vira encomenda.
-- A academia compra o produto e avisa quando chegar. Como não saiu nada do
-- estoque, cancelar uma encomenda também não devolve nada.
alter table public.pedidos_loja add column if not exists encomenda boolean not null default false;

comment on column public.pedidos_loja.encomenda is 'Pedido feito sem estoque suficiente: a academia providencia o produto. Não mexe no estoque.';

-- o produto da loja também aparece no marketplace público — a menos que a
-- direção desligue (é o opt-out da academia, produto a produto)
alter table public.produtos add column if not exists no_marketplace boolean not null default true;

comment on column public.produtos.no_marketplace is 'Se o produto aparece no marketplace público (/marketplace), além da loja interna.';

-- ---------------------------------------------------------------------------
-- 03.23 anuncios — o marketplace entre as pessoas
--
-- Qualquer usuário do app anuncia o material que quer vender ou doar: um
-- kimono que não serve mais, uma mochila, um rash guard. A página é PÚBLICA
-- (/marketplace), mas a tabela não: o visitante lê por public.marketplace(),
-- que devolve só o que o anúncio mostra — e do vendedor, só o primeiro nome.
--
-- O WhatsApp é informado no próprio anúncio, com a concordância de quem
-- anuncia de que ele fica visível. Não há pagamento pelo app: a conversa e a
-- entrega são entre as pessoas.
-- ---------------------------------------------------------------------------
create table if not exists public.anuncios (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  titulo      text not null,
  descricao   text,
  categoria   text not null default 'OUTRO',
  tipo        text not null default 'VENDA',
  preco       numeric(10,2),
  condicao    text not null default 'USADO',
  tamanho     text,
  cidade      text,
  uf          char(2),
  whatsapp    text not null,
  fotos       text[] not null default '{}',
  status      text not null default 'ATIVO',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint anuncios_titulo_check check (char_length(btrim(titulo)) between 3 and 100),
  constraint anuncios_categoria_check
    check (categoria in ('KIMONO','FAIXA','RASHGUARD','VESTUARIO','ACESSORIO','SUPLEMENTO','OUTRO')),
  constraint anuncios_tipo_check check (tipo in ('VENDA','DOACAO')),
  -- doação não tem preço; venda tem
  constraint anuncios_preco_check check (
    (tipo = 'DOACAO' and preco is null) or (tipo = 'VENDA' and preco is not null and preco >= 0)
  ),
  constraint anuncios_condicao_check check (condicao in ('NOVO','SEMINOVO','USADO')),
  constraint anuncios_status_check check (status in ('ATIVO','PAUSADO','ENCERRADO')),
  constraint anuncios_fotos_check check (cardinality(fotos) <= 4),
  constraint anuncios_whatsapp_check check (char_length(regexp_replace(whatsapp, '\D', '', 'g')) between 10 and 13)
);

comment on table  public.anuncios is 'Marketplace público: material que os usuários vendem ou doam. Leitura pública só por public.marketplace().';
comment on column public.anuncios.whatsapp is 'Contato público do anúncio, informado por quem anuncia.';
comment on column public.anuncios.status is 'ATIVO (no ar), PAUSADO (escondido) ou ENCERRADO (vendido/doado).';

-- ---------------------------------------------------------------------------
-- 03.24 Trancamento e encerramento de matrícula
--
-- O aluno pagou o plano e precisou parar (lesão, viagem, trabalho), ou
-- decidiu parar de vez. Trancar congela a matrícula: as mensalidades em
-- aberto do período ficam SUSPENSAS (não são cobradas) e os meses já pagos
-- para esse período viram CRÉDITO, usado quando ele voltar. Encerrar fecha a
-- matrícula e cancela o que ainda iria vencer.
--
-- `trancamentos` guarda o histórico — é por ele que o controle de
-- mensalidades mostra os meses trancados, mesmo depois da volta.
-- Quem mexe é a direção, pelas funções trancar/reativar/encerrar_matricula.
-- ---------------------------------------------------------------------------
create table if not exists public.trancamentos (
  id               uuid primary key default gen_random_uuid(),
  contrato_id      uuid not null references public.contratos (id) on delete cascade,
  aluno_id         uuid not null references public.profiles (id) on delete cascade,
  academia_id      uuid not null references public.academias (id) on delete cascade,
  inicio           date not null,
  retorno_previsto date,
  fim              date,
  motivo           text,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint trancamentos_datas_check check (
    (retorno_previsto is null or retorno_previsto > inicio) and (fim is null or fim >= inicio)
  )
);

comment on table  public.trancamentos is 'Períodos em que a matrícula ficou trancada. fim nulo = ainda trancada.';

-- mensalidade suspensa (em aberto, não cobrada) ou crédito (paga, esperando a
-- volta) por causa de um trancamento
alter table public.mensalidades add column if not exists suspensa boolean not null default false;
alter table public.contratos    add column if not exists motivo_saida text;

comment on column public.mensalidades.suspensa is 'Afetada por trancamento: em aberto = suspensa (não cobrada); paga = crédito para a volta.';
comment on column public.contratos.motivo_saida is 'Por que a matrícula foi encerrada (informado pela direção).';

-- ---------------------------------------------------------------------------
-- 03.25 treinos_livres — o tatame aberto a quem é de outra academia
--
-- A academia avisa que o tatame estará aberto (o "open mat"): quem treina em
-- outro lugar pode aparecer para rolar. A publicação é PÚBLICA — a página
-- /treino-livre abre sem login —, mas a tabela não: o visitante lê por
-- public.treinos_livres_publicos(), que devolve só o que o cartaz mostraria.
--
-- Uma vez (`UNICO`, no dia `data`) ou toda semana (`SEMANAL`, no dia da
-- semana de `data`, de `data` até `ate` — sem `ate`, até ser despublicado).
-- O endereço é o da unidade (`filial_id`). Publica a direção e o professor
-- (a lista de publicarTreinoLivre em src/lib/constants.js).
-- ---------------------------------------------------------------------------
create table if not exists public.treinos_livres (
  id           uuid primary key default gen_random_uuid(),
  academia_id  uuid not null references public.academias (id) on delete cascade,
  filial_id    uuid not null references public.filiais (id) on delete cascade,
  titulo       text not null default 'Treino livre',
  descricao    text,
  tipo         text not null default 'KIMONO',
  publico      text not null default 'MISTO',
  faixa_minima public.faixa,
  recorrencia  text not null default 'UNICO',
  data         date not null,
  ate          date,
  hora_inicio  time not null,
  hora_fim     time not null,
  valor        numeric(10,2),
  vagas        integer,
  contato      text,
  ativo        boolean not null default true,
  created_by   uuid references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint treinos_livres_titulo_check check (char_length(btrim(titulo)) between 3 and 100),
  constraint treinos_livres_tipo_check check (tipo in ('KIMONO','NOGI','AMBOS')),
  constraint treinos_livres_publico_check check (publico in ('MISTO','MASCULINO','FEMININO')),
  constraint treinos_livres_recorrencia_check check (recorrencia in ('UNICO','SEMANAL')),
  -- só o semanal tem "até", e ele não vem antes do começo
  constraint treinos_livres_ate_check check (ate is null or (recorrencia = 'SEMANAL' and ate >= data)),
  constraint treinos_livres_horas_check check (hora_fim > hora_inicio),
  constraint treinos_livres_valor_check check (valor is null or valor >= 0),
  constraint treinos_livres_vagas_check check (vagas is null or vagas > 0),
  constraint treinos_livres_contato_check check (
    contato is null or char_length(regexp_replace(contato, '\D', '', 'g')) between 10 and 13
  )
);

comment on table  public.treinos_livres is 'Treino livre (open mat): o tatame aberto a visitantes de outras academias. Leitura pública só por public.treinos_livres_publicos().';
comment on column public.treinos_livres.recorrencia is 'UNICO (só no dia `data`) ou SEMANAL (no dia da semana de `data`, de `data` até `ate`).';
comment on column public.treinos_livres.valor is 'Valor por pessoa. Nulo ou zero = gratuito.';
comment on column public.treinos_livres.contato is 'WhatsApp da publicação. Nulo = o telefone da unidade (ou da academia).';

-- ---------------------------------------------------------------------------
-- 03.26 planos_sistema e assinaturas — quem pode criar academias e unidades
--
-- O GJITSU é vendido por assinatura. O PLANO é um CRÉDITO: quantas academias
-- a pessoa pode ter e quantas unidades (filiais) pode abrir no TOTAL,
-- distribuídas entre as academias como ela quiser — 5 numa e 1 na outra, por
-- exemplo. A Matriz de cada academia conta como unidade. A ASSINATURA liga o
-- plano a um usuário, com situação e validade.
--
-- Só quem tem assinatura EM VIGOR (ativa ou em teste, dentro da validade)
-- cria academia e abre unidade — o ADM do sistema é a exceção. Quem cadastra
-- é o ADM, na tela Sistema → Assinaturas (public.definir_assinatura). Os
-- limites próprios da assinatura, quando preenchidos, valem sobre os do
-- plano: é assim que se negocia um caso fora da tabela.
--
-- Vencer, suspender ou cancelar não apaga nem trava nada do que já existe —
-- só impede criar mais. A regra mora no banco (gatilhos em 06), não só na tela.
-- ---------------------------------------------------------------------------
create table if not exists public.planos_sistema (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null,
  descricao     text,
  max_academias integer not null default 1 check (max_academias >= 1),
  max_filiais   integer not null default 1 check (max_filiais >= 1),
  valor_mensal  numeric(10,2) check (valor_mensal is null or valor_mensal >= 0),
  valor_anual   numeric(10,2) check (valor_anual is null or valor_anual >= 0),
  ativo         boolean not null default true,
  ordem         smallint not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint planos_sistema_nome_key unique (nome),
  constraint planos_sistema_nome_check check (char_length(btrim(nome)) >= 2)
);

create table if not exists public.assinaturas (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.profiles (id) on delete cascade,
  plano_id       uuid references public.planos_sistema (id) on delete set null,
  max_academias  integer check (max_academias is null or max_academias >= 1),
  max_filiais    integer check (max_filiais is null or max_filiais >= 1),
  status         text not null default 'ATIVA',
  valida_ate     date,
  observacao     text,
  atualizado_por uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint assinaturas_user_key unique (user_id),
  constraint assinaturas_status_check check (status in ('TESTE','ATIVA','SUSPENSA','CANCELADA'))
);

comment on table  public.planos_sistema is 'Planos de assinatura do GJITSU: um crédito de academias e de unidades no total, que a pessoa distribui entre as academias.';
comment on column public.planos_sistema.max_filiais is 'Unidades (filiais) no total, somando todas as academias da pessoa. A Matriz de cada uma conta.';
comment on table  public.assinaturas is 'Assinatura de um usuário. Só com ela em vigor (ou sendo ADM) se cria academia e unidade.';
comment on column public.assinaturas.max_academias is 'Limite próprio. Preenchido, vale sobre o do plano.';
comment on column public.assinaturas.max_filiais is 'Limite próprio de unidades no total (todas as academias). Preenchido, vale sobre o do plano.';
comment on column public.assinaturas.valida_ate is 'Último dia em vigor. Nulo = sem vencimento.';

-- os planos de partida, só na instalação: depois o catálogo é do ADM (renomear
-- ou apagar um deles não o faz voltar na próxima execução)
insert into public.planos_sistema (nome, descricao, max_academias, max_filiais, valor_mensal, valor_anual, ordem)
select v.nome, v.descricao, v.max_academias, v.max_filiais, v.valor_mensal, v.valor_anual, v.ordem
  from (values
    ('Inicial',  'Uma academia com uma unidade.',                        1,  1,  79.00,  790.00, 1),
    ('Academia', 'Uma academia com até duas unidades.',                  1,  2, 149.00, 1490.00, 2),
    ('Pro',      'Uma academia com até quatro unidades.',                1,  4, 249.00, 2490.00, 3),
    ('Rede',     'Até três academias e 15 unidades para distribuir.',    3, 15, 399.00, 3990.00, 4)
  ) as v(nome, descricao, max_academias, max_filiais, valor_mensal, valor_anual, ordem)
 where not exists (select 1 from public.planos_sistema);

-- o limite de unidades passou de "por academia" a CRÉDITO TOTAL: o plano Rede
-- de partida, se ainda estiver como veio (mesma descrição), vira 3 × 5 = 15.
-- Um plano que o ADM já editou não é tocado.
update public.planos_sistema
   set max_filiais = 15,
       descricao   = 'Até três academias e 15 unidades para distribuir.'
 where nome = 'Rede'
   and descricao = 'Até três academias, com até cinco unidades cada.';

-- ---------------------------------------------------------------------------
-- 03.26.1 Implantação: quem já era dono de academia ou Mestre ADM não perde
-- nada. Ganha uma assinatura ativa, sem plano, com o limite IGUAL ao que já
-- usa (no mínimo 1). Roda só com a tabela vazia — depois, quem entra e sai da
-- lista é o ADM, e uma nova execução do schema não recria ninguém.
--
-- Comparação do papel por texto (`role::text`): 'MESTRE_ADM' foi criado por
-- ALTER TYPE neste mesmo arquivo, e o rótulo não pode ser USADO na transação
-- que o criou (ver 02.1).
-- ---------------------------------------------------------------------------
do $$
declare
  v_n integer;
begin
  if not exists (select 1 from public.assinaturas) then
    insert into public.assinaturas (user_id, max_academias, max_filiais, status, observacao)
    select p.id,
           greatest((select count(*) from public.academias a where a.dono_id = p.id), 1),
           -- o crédito de unidades é o total que a pessoa já tem, somando todas
           greatest((select count(*)
                       from public.filiais f
                       join public.academias a on a.id = f.academia_id
                      where a.dono_id = p.id), 1),
           'ATIVA',
           'Criada na implantação dos planos: mantém o que a pessoa já tinha.'
      from public.profiles p
     where p.role::text <> 'ADM'
       and (p.role::text = 'MESTRE_ADM'
            or exists (select 1 from public.academias a where a.dono_id = p.id))
    on conflict (user_id) do nothing;

    get diagnostics v_n = row_count;
    if v_n > 0 then
      raise notice 'Assinaturas criadas para quem já era dono ou Mestre ADM: %', v_n;
    end if;
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 03.27 graduacao_matriz — quantos check-ins até o próximo grau
--
-- A régua da academia para medir o quanto cada aluno está perto de graduar.
-- É da ACADEMIA: todas as unidades dela seguem o mesmo padrão.
--
-- Cada linha é o requisito para CHEGAR a um passo (faixa + grau), contado
-- desde a graduação anterior:
--   * faixas coloridas, graus 1 a 4 e a entrada na faixa (grau 0): check-ins;
--   * a faixa preta: a ENTRADA (grau 0) é por check-ins, como as outras; os
--     graus 1 a 6 da preta são por TEMPO, em meses.
-- A branca não tem entrada — é onde todo mundo começa. Coral e vermelha
-- ficam fora: são por tempo e por decisão da federação.
--
-- A matriz MEDE, não trava: a graduação continua sendo concedida pelo mestre,
-- que pode graduar antes do tempo quando quiser (public.progresso_graduacao
-- mostra o progresso; public.pode_graduar continua sendo quem autoriza).
-- ---------------------------------------------------------------------------
create table if not exists public.graduacao_matriz (
  academia_id    uuid not null references public.academias (id) on delete cascade,
  faixa          public.faixa not null,
  grau           smallint not null check (grau between 0 and 6),
  checkins       integer check (checkins is null or checkins >= 0),
  meses          integer check (meses is null or meses >= 0),
  atualizado_por uuid references public.profiles (id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (academia_id, faixa, grau),
  -- um passo mede por check-ins OU por tempo, nunca pelos dois
  constraint graduacao_matriz_requisito_check check ((checkins is null) <> (meses is null))
);

comment on table  public.graduacao_matriz is 'Matriz de graduação da academia: o requisito para chegar a cada faixa e grau, contado desde a graduação anterior.';
comment on column public.graduacao_matriz.grau is 'O grau alvo. 0 = a entrada na faixa (a troca de faixa).';
comment on column public.graduacao_matriz.checkins is 'Check-ins na academia desde a graduação anterior. Vale para as coloridas e para a entrada na preta.';
comment on column public.graduacao_matriz.meses is 'Meses desde a graduação anterior. Só nos graus 1 a 6 da faixa preta.';

-- ---------------------------------------------------------------------------
-- 03.28 O CAIXA da academia — entradas, saídas e custos fixos
--
-- As mensalidades já são a receita recorrente (03.11) e continuam onde estão:
-- este é o resto do dinheiro. Entradas avulsas (matrícula, exame de faixa,
-- evento, aluguel do espaço) e saídas de todo tipo — aluguel, folha, energia,
-- material, imposto.
--
-- Cada lançamento é de uma UNIDADE (`filial_id`); sem ela, é da academia
-- inteira (contador, marketing da rede) e aparece só no consolidado — nunca
-- rateado entre as unidades, porque rateio é decisão de gestão, não de
-- sistema.
--
-- `natureza` separa o que não muda com o número de alunos (FIXO: aluguel,
-- folha) do que muda (VARIAVEL: material, comissão). É essa divisão que a
-- projeção usa para dizer quanto a unidade precisa faturar para se pagar.
--
-- O relatório é por CAIXA: conta quando o dinheiro entrou ou saiu (`pago_em`).
-- `competencia` guarda o mês a que o valor se refere, para quem quer olhar
-- por competência; `vencimento` é o que está a pagar.
-- ---------------------------------------------------------------------------

-- O custo que se repete todo mês: o modelo, não o lançamento. Uma vez por mês
-- public.gerar_lancamentos_do_mes transforma cada um destes num lançamento de
-- verdade, com vencimento — e aí ele pode ser pago, adiado ou corrigido sem
-- mexer no modelo.
create table if not exists public.lancamentos_recorrentes (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  filial_id      uuid references public.filiais (id) on delete cascade,
  tipo           text not null default 'SAIDA',
  natureza       text not null default 'FIXO',
  categoria      text not null default 'OUTRO',
  descricao      text not null,
  valor          numeric(12,2) not null check (valor > 0),
  dia_vencimento smallint not null default 10 check (dia_vencimento between 1 and 28),
  inicio         date not null default current_date,
  fim            date,
  ativo          boolean not null default true,
  observacao     text,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint lanc_rec_tipo_check      check (tipo in ('ENTRADA','SAIDA')),
  constraint lanc_rec_natureza_check  check (natureza in ('FIXO','VARIAVEL')),
  constraint lanc_rec_descricao_check check (char_length(btrim(descricao)) between 2 and 120),
  constraint lanc_rec_periodo_check   check (fim is null or fim >= inicio)
);

create table if not exists public.lancamentos (
  id              uuid primary key default gen_random_uuid(),
  academia_id     uuid not null references public.academias (id) on delete cascade,
  filial_id       uuid references public.filiais (id) on delete cascade,
  tipo            text not null,
  natureza        text not null default 'VARIAVEL',
  categoria       text not null default 'OUTRO',
  descricao       text not null,
  valor           numeric(12,2) not null check (valor > 0),
  competencia     date not null,
  vencimento      date,
  pago_em         date,
  forma_pagamento public.forma_pagamento,
  recorrente_id   uuid references public.lancamentos_recorrentes (id) on delete set null,
  observacao      text,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint lancamentos_tipo_check      check (tipo in ('ENTRADA','SAIDA')),
  constraint lancamentos_natureza_check  check (natureza in ('FIXO','VARIAVEL')),
  constraint lancamentos_descricao_check check (char_length(btrim(descricao)) between 2 and 120)
);

-- ---------------------------------------------------------------------------
-- 03.28.0 Evolução das tabelas do caixa
--
-- `create table if not exists` NÃO acrescenta coluna a uma tabela que já
-- existe: num banco criado por uma versão anterior deste arquivo, reexecutar o
-- schema não mudaria nada, e o `insert` de public.pagar_aulas_ministradas —
-- que cita doze colunas — estouraria com "column ... does not exist".
--
-- Por isso cada coluna é garantida à parte, como já se faz em profiles (03.1.1),
-- horarios (03.5.3), aulas e filiais. Em banco novo os ALTER não fazem nada; em
-- banco antigo, consertam a tabela.
-- ---------------------------------------------------------------------------
alter table public.lancamentos add column if not exists filial_id       uuid references public.filiais (id) on delete cascade;
alter table public.lancamentos add column if not exists natureza        text not null default 'VARIAVEL';
alter table public.lancamentos add column if not exists categoria       text not null default 'OUTRO';
alter table public.lancamentos add column if not exists competencia     date;
alter table public.lancamentos add column if not exists vencimento      date;
alter table public.lancamentos add column if not exists pago_em         date;
alter table public.lancamentos add column if not exists forma_pagamento public.forma_pagamento;
alter table public.lancamentos add column if not exists recorrente_id   uuid references public.lancamentos_recorrentes (id) on delete set null;
alter table public.lancamentos add column if not exists observacao      text;
alter table public.lancamentos add column if not exists created_by      uuid references public.profiles (id) on delete set null;
-- de quem é a entrada: hoje, a taxa de MATRÍCULA. A mensalidade não usa esta
-- coluna porque não é lançamento (vive em public.mensalidades)
alter table public.lancamentos add column if not exists aluno_id        uuid references public.profiles (id) on delete set null;

alter table public.lancamentos_recorrentes add column if not exists filial_id      uuid references public.filiais (id) on delete cascade;
alter table public.lancamentos_recorrentes add column if not exists natureza       text not null default 'FIXO';
alter table public.lancamentos_recorrentes add column if not exists categoria      text not null default 'OUTRO';
alter table public.lancamentos_recorrentes add column if not exists dia_vencimento smallint not null default 10;
alter table public.lancamentos_recorrentes add column if not exists inicio         date not null default current_date;
alter table public.lancamentos_recorrentes add column if not exists fim            date;
alter table public.lancamentos_recorrentes add column if not exists ativo          boolean not null default true;
alter table public.lancamentos_recorrentes add column if not exists observacao     text;
alter table public.lancamentos_recorrentes add column if not exists created_by     uuid references public.profiles (id) on delete set null;

-- a competência é obrigatória, mas só dá para exigir isso depois de preencher
-- as linhas antigas que nasceram sem ela
update public.lancamentos
   set competencia = date_trunc('month', coalesce(vencimento, pago_em, current_date)::timestamp)::date
 where competencia is null;

alter table public.lancamentos alter column competencia set not null;

-- o custo fixo do mês entra UMA vez: se o mês já foi gerado, gerar de novo
-- não duplica (a unicidade é do modelo + mês)
create unique index if not exists uq_lancamento_recorrente_mes
  on public.lancamentos (recorrente_id, competencia)
  where recorrente_id is not null;

create index if not exists idx_lancamentos_academia on public.lancamentos (academia_id, competencia desc);
create index if not exists idx_lancamentos_filial   on public.lancamentos (filial_id, competencia desc);
create index if not exists idx_lancamentos_caixa    on public.lancamentos (academia_id, pago_em) where pago_em is not null;
create index if not exists idx_lancamentos_aluno    on public.lancamentos (aluno_id) where aluno_id is not null;
create index if not exists idx_lancamentos_aberto   on public.lancamentos (academia_id, vencimento) where pago_em is null;
create index if not exists idx_lanc_rec_academia    on public.lancamentos_recorrentes (academia_id) where ativo;

comment on table  public.lancamentos is 'Caixa da academia: entradas avulsas e saídas. As mensalidades ficam em public.mensalidades e entram nos relatórios por lá.';
comment on column public.lancamentos.filial_id is 'A unidade do lançamento. Nulo = da academia inteira: entra no consolidado e não é rateado.';
comment on column public.lancamentos.aluno_id is 'De quem é a entrada (taxa de matrícula). Nulo nos demais lançamentos.';
comment on column public.lancamentos.natureza is 'FIXO (não muda com o número de alunos) ou VARIAVEL. É a divisão que a projeção usa.';
comment on column public.lancamentos.pago_em is 'Quando o dinheiro entrou ou saiu. Nulo = ainda a receber/a pagar.';
comment on column public.lancamentos.competencia is 'Mês a que o valor se refere (sempre dia 1).';
comment on table  public.lancamentos_recorrentes is 'Os custos (ou receitas) que se repetem todo mês. Viram lançamento por public.gerar_lancamentos_do_mes.';

-- ---------------------------------------------------------------------------
-- 03.28.1 Bolsista
--
-- A bolsa é um PERCENTUAL do plano: 100% é o bolsista integral, 50% a meia
-- bolsa. Fica no contrato, e não no plano, porque é uma condição da pessoa.
-- O desconto em reais continua existindo e é aplicado DEPOIS da bolsa.
-- ---------------------------------------------------------------------------
alter table public.contratos add column if not exists bolsa_percentual smallint not null default 0;
alter table public.contratos drop constraint if exists contratos_bolsa_check;
alter table public.contratos add  constraint contratos_bolsa_check check (bolsa_percentual between 0 and 100);

comment on column public.contratos.bolsa_percentual is 'Bolsa em % sobre o valor do plano (100 = isento). O desconto em reais é aplicado depois.';

-- ---------------------------------------------------------------------------
-- 03.29 Check-in Class — a aula DADA pelo professor, para ser paga
--
-- O outro lado do check-in: o aluno marca que treinou, o professor marca que
-- deu aula. Cada registro vale um valor combinado com ele, e a soma do mês é
-- o que a academia paga.
--
-- A janela é a MESMA do check-in do aluno (public.checkin_aberto): abre na
-- hora de início do treino e fica 24 horas. Quem deu a aula à noite registra
-- no dia seguinte; quem esqueceu a semana toda fala com a direção.
--
-- O registro nasce PENDENTE e quem decide é o MESTRE ADM (dono da rede) ou o
-- ADM do sistema — o Mestre e o professor registram, mas não aprovam a
-- própria conta. Aprovada, a aula entra no total a pagar; paga, ela guarda o
-- lançamento do caixa que a quitou (03.28) e não entra de novo.
-- ---------------------------------------------------------------------------

-- Quanto vale a aula de cada professor NESTA academia. Por AULA (um valor
-- fixo por aula dada) ou por HORA (o valor é proporcional à duração do
-- treino). Sem linha aqui, a aula é registrada valendo zero — e aparece na
-- tela como "sem valor combinado".
create table if not exists public.professor_valores (
  academia_id    uuid not null references public.academias (id) on delete cascade,
  professor_id   uuid not null references public.profiles (id) on delete cascade,
  tipo           text not null default 'AULA',
  valor          numeric(10,2) not null default 0 check (valor >= 0),
  observacao     text,
  atualizado_por uuid references public.profiles (id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (academia_id, professor_id),
  constraint professor_valores_tipo_check check (tipo in ('AULA','HORA'))
);

comment on table  public.professor_valores is 'Quanto vale a aula de cada professor na academia: valor por AULA ou por HORA.';
comment on column public.professor_valores.tipo is 'AULA = valor fixo por aula dada; HORA = proporcional à duração do treino.';

-- ---------------------------------------------------------------------------
-- 03.29.1 O histórico do combinado
--
-- `professor_valores` guarda só o valor de HOJE: cada alteração sobrescreve a
-- anterior, e ninguém consegue responder "quando passou de 75 para 90, e quem
-- mudou?". Aqui fica cada mudança, com o que valia antes e o que passou a
-- valer.
--
-- Não confundir com o instantâneo de `aulas_ministradas.valor`: aquele congela
-- quanto valeu CADA AULA no dia em que foi registrada, e continua valendo
-- mesmo depois de um reajuste. Este é a linha do tempo do COMBINADO em si.
--
-- Ninguém INSERE aqui pela API: quem grava é o gatilho (seção 06), a cada
-- mudança em professor_valores. Corrigir ou remover uma linha é do MESTRE ADM
-- (o dono da rede, o mesmo que aprova a conta das aulas).
--
-- É uma escolha de GESTÃO, não de auditoria, e vale saber o que ela custa:
-- um histórico que a direção pode editar e apagar não serve como prova contra
-- a própria direção. Serve para o que foi pedido — acompanhar e acertar
-- reajustes.
--
-- Editar uma linha daqui NÃO muda o valor que vale hoje: o combinado atual
-- está em professor_valores, e é o campo do alto do modal.
-- ---------------------------------------------------------------------------
create table if not exists public.professor_valores_hist (
  id             uuid primary key default gen_random_uuid(),
  academia_id    uuid not null references public.academias (id) on delete cascade,
  professor_id   uuid not null references public.profiles (id) on delete cascade,
  tipo           text not null,
  valor          numeric(10,2) not null,
  tipo_anterior  text,
  valor_anterior numeric(10,2),
  observacao     text,
  alterado_por   uuid references public.profiles (id) on delete set null,
  alterado_em    timestamptz not null default now(),
  constraint professor_valores_hist_tipo_check check (tipo in ('AULA','HORA'))
);

comment on table  public.professor_valores_hist is 'Cada mudança no valor combinado com o professor. Inserido só pelo gatilho; o Mestre ADM pode corrigir ou remover uma linha.';
comment on column public.professor_valores_hist.valor_anterior is 'Quanto valia antes desta mudança. Nulo na primeira linha — quando o combinado foi definido.';

create index if not exists idx_profvalhist_professor
  on public.professor_valores_hist (academia_id, professor_id, alterado_em desc);

create table if not exists public.aulas_ministradas (
  id            uuid primary key default gen_random_uuid(),
  academia_id   uuid not null references public.academias (id) on delete cascade,
  filial_id     uuid not null references public.filiais (id) on delete cascade,
  horario_id    uuid references public.horarios (id) on delete set null,
  professor_id  uuid not null references public.profiles (id) on delete cascade,
  data          date not null,
  hora_inicio   time not null,
  hora_fim      time,
  minutos       integer check (minutos is null or minutos > 0),
  valor         numeric(10,2) not null default 0 check (valor >= 0),
  status        text not null default 'PENDENTE',
  decidido_por  uuid references public.profiles (id) on delete set null,
  decidido_em   timestamptz,
  motivo        text,
  observacao    text,
  -- quando foi paga: o lançamento de saída do caixa que quitou esta aula
  lancamento_id uuid references public.lancamentos (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint aulas_ministradas_status_check check (status in ('PENDENTE','APROVADA','RECUSADA')),
  -- a mesma aula não é registrada duas vezes pelo mesmo professor
  constraint aulas_ministradas_unica unique (horario_id, data, professor_id)
);

-- Mesma razão de 03.28.0: `create table if not exists` não acrescenta coluna a
-- uma tabela que já existe. Sem este ALTER, um banco anterior ao caixa ficaria
-- sem `lancamento_id` — e é ele que registra o pagamento e impede a aula de ser
-- paga duas vezes. Fica AQUI, e não na 03.28, porque public.lancamentos precisa
-- existir antes da referência.
alter table public.aulas_ministradas add column if not exists lancamento_id uuid references public.lancamentos (id) on delete set null;

comment on table  public.aulas_ministradas is 'Check-in Class: as aulas que cada professor deu, com o valor combinado. Aprovadas pelo Mestre ADM, viram pagamento.';
comment on column public.aulas_ministradas.valor is 'Instantâneo do combinado no dia: mudar o valor do professor depois não reescreve o que já foi registrado.';
comment on column public.aulas_ministradas.lancamento_id is 'A saída do caixa que pagou esta aula. Preenchido = já paga.';

-- A MODALIDADE da aula dada, copiada do horário no momento do registro — do
-- mesmo jeito que `aulas` faz (03.5.3).
--
-- É cópia, e não uma consulta ao horário, por dois motivos: o horário pode ser
-- editado ou apagado depois (horario_id vira nulo), e o registro do que foi
-- pago precisa dizer o que foi dado NAQUELE dia. Com duas modalidades às 19h,
-- é isto que separa uma linha da outra na tela de aprovação.
alter table public.aulas_ministradas add column if not exists modalidade text not null default 'JIU_JITSU';
alter table public.aulas_ministradas drop constraint if exists aulas_ministradas_modalidade_check;
alter table public.aulas_ministradas add  constraint aulas_ministradas_modalidade_check
  check (modalidade in ('JIU_JITSU','JUDO','MMA'));

comment on column public.aulas_ministradas.modalidade is 'Instantâneo da modalidade do horário no dia do registro.';

create index if not exists idx_aulasmin_academia  on public.aulas_ministradas (academia_id, data desc);
create index if not exists idx_aulasmin_professor on public.aulas_ministradas (professor_id, data desc);
create index if not exists idx_aulasmin_pendentes on public.aulas_ministradas (academia_id) where status = 'PENDENTE';
create index if not exists idx_aulasmin_a_pagar   on public.aulas_ministradas (academia_id, professor_id)
  where status = 'APROVADA' and lancamento_id is null;


-- ---------------------------------------------------------------------------
-- 03.30 feedbacks — o que o professor tem a dizer ao aluno
--
-- Observação sobre desempenho ou comportamento no treino, escrita por quem dá
-- aula e endereçada a UMA pessoa.
--
-- Não confundir com AVISO (03.12): aquele é da academia para todo mundo, vira
-- pop-up e exige confirmação de leitura. Este é conversa particular entre o
-- professor e o aluno — ninguém mais precisa ver, e travar a tela com ele
-- seria constranger a pessoa por algo que é dela.
--
-- `lido_em` nulo = ainda não lido, e é o que acende o sino na barra lateral. O
-- aluno lê em Meu perfil, e é a abertura daquela tela que marca como lido.
--
-- O AUTOR corrige e apaga o que escreveu: um retorno mal formulado faz mais
-- estrago do que nenhum. A direção também, porque responde pelo que é dito aos
-- alunos dela.
-- ---------------------------------------------------------------------------
create table if not exists public.feedbacks (
  id          uuid primary key default gen_random_uuid(),
  academia_id uuid not null references public.academias (id) on delete cascade,
  aluno_id    uuid not null references public.profiles (id) on delete cascade,
  autor_id    uuid references public.profiles (id) on delete set null,
  tipo        text not null default 'DESEMPENHO',
  mensagem    text not null,
  lido_em     timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint feedbacks_tipo_check check (tipo in ('DESEMPENHO','COMPORTAMENTO','ELOGIO','ATENCAO')),
  constraint feedbacks_mensagem_check check (char_length(btrim(mensagem)) between 3 and 2000)
);

comment on table  public.feedbacks is 'Retorno do professor a um aluno sobre desempenho ou comportamento. O aluno lê em Meu perfil.';
comment on column public.feedbacks.lido_em is 'Quando o aluno leu. Nulo = não lido, e é o que acende o alerta na barra lateral. Editar a mensagem ou o tom zera este campo (tg_feedback_editado): a correção é avisada de novo.';
comment on column public.feedbacks.tipo is 'DESEMPENHO, COMPORTAMENTO, ELOGIO ou ATENCAO — define só o tom na tela.';

create index if not exists idx_feedbacks_aluno     on public.feedbacks (aluno_id, created_at desc);
create index if not exists idx_feedbacks_academia  on public.feedbacks (academia_id, created_at desc);
-- "tenho retorno novo?" é perguntado a cada abertura do aplicativo: índice
-- parcial, que encolhe conforme o aluno vai lendo
create index if not exists idx_feedbacks_nao_lidos on public.feedbacks (aluno_id) where lido_em is null;


-- ---------------------------------------------------------------------------
-- 03.31 catracas — controle de acesso físico (Control iD), por academia
--
-- A integração é configurada POR ACADEMIA (e, se houver, por filial): cada uma
-- cadastra a própria catraca com o IP na rede local dela, as credenciais do
-- equipamento e o token que autentica o AGENTE (o programa que roda na rede da
-- academia e conversa com o equipamento — a nuvem não alcança um IP privado).
--
-- O mesmo IP (192.168.0.129, padrão de fábrica) costuma se repetir em todas as
-- academias; quem amarra a catraca à academia certa é o `token_agente`, não o
-- IP. A `senha` é credencial do equipamento: não sai pela API (seção 10), só o
-- agente a lê, pelo service_role.
-- ---------------------------------------------------------------------------
create table if not exists public.catracas (
  id                uuid primary key default gen_random_uuid(),
  academia_id       uuid not null references public.academias (id) on delete cascade,
  filial_id         uuid references public.filiais (id) on delete set null,
  nome              text not null default 'Catraca',
  fabricante        text not null default 'CONTROL_ID',
  modelo            text not null default 'IDBLOCK',
  ip                text not null,
  login             text not null default 'admin',
  senha             text not null default '',
  portal_id         smallint not null default 1,
  -- sentido do giro na liberação (iDBlock): horário, anti-horário ou ambos
  sentido           text not null default 'clockwise',
  -- STANDALONE: a catraca valida local (o agente sincroniza quem está em dia).
  -- ONLINE: a catraca pergunta ao servidor a cada passagem.
  modo              text not null default 'STANDALONE',
  -- a credencial que identifica o aluno no equipamento
  reconhecimento    text not null default 'FACIAL',
  token_agente      text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  ativo             boolean not null default true,
  ultimo_contato_at timestamptz,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint catracas_sentido_check check (sentido in ('clockwise','anticlockwise','both')),
  constraint catracas_modo_check   check (modo in ('STANDALONE','ONLINE')),
  constraint catracas_recon_check  check (reconhecimento in ('FACIAL','CARTAO','DIGITAL')),
  constraint catracas_token_key    unique (token_agente)
);

comment on table  public.catracas is 'Catraca de controle de acesso de uma academia (Control iD). Configurada por academia/filial; o agente na rede local conversa com o equipamento.';
comment on column public.catracas.ip is 'IP da catraca na rede local da academia (ex.: 192.168.0.129). Usado pelo agente, não pela nuvem.';
comment on column public.catracas.senha is 'Senha do equipamento. Não sai pela API (seção 10): só o agente a lê, pelo service_role.';
comment on column public.catracas.token_agente is 'Segredo que o agente usa para se identificar como o desta academia.';
comment on column public.catracas.modo is 'STANDALONE (valida local, agente sincroniza) ou ONLINE (pergunta ao servidor a cada giro).';

create index if not exists idx_catracas_academia on public.catracas (academia_id) where ativo;

-- Sincronismo sob demanda e o retorno do agente.
-- A tela não alcança a catraca (IP local); o botão "Sincronizar agora" só grava
-- o PEDIDO em `sync_solicitado_em`. O agente, na rede da academia, vê o pedido,
-- roda, e escreve de volta `ultima_sync_em`, o `ultima_sync_resultado` (contagens)
-- e `ultimo_contato_at` — é por eles que a tela mostra "última sincronização".
alter table public.catracas add column if not exists sync_solicitado_em    timestamptz;
alter table public.catracas add column if not exists ultima_sync_em        timestamptz;
alter table public.catracas add column if not exists ultima_sync_resultado jsonb;

comment on column public.catracas.sync_solicitado_em is 'Quando a direção pediu um sincronismo pela tela. O agente compara com ultima_sync_em para rodar na hora.';
comment on column public.catracas.ultima_sync_resultado is 'Resumo do último sincronismo do agente: liberados, bloqueados, novos, fotos, erros.';

-- Comandos avulsos da tela (botões).
--   LIBERAR_UMA     → gira a catraca UMA vez (visitante / novo aluno ainda sem
--                     cadastro). Liberação pontual.
--   ABRIR_CONTINUO  → deixa a catraca em ACESSO LIVRE (passa todo mundo) até a
--                     direção desligar. `acesso_continuo` guarda esse estado.
--   FECHAR_CONTINUO → volta ao controle normal.
-- A tela não alcança o IP local: ela só GRAVA o pedido em `acao_solicitada` /
-- `acao_solicitada_em`; o agente, na rede da academia, executa no equipamento e
-- devolve `acao_executada_em` + `acao_resultado` (e atualiza `acesso_continuo`).
alter table public.catracas add column if not exists acao_solicitada    text;
alter table public.catracas add column if not exists acao_solicitada_em timestamptz;
alter table public.catracas add column if not exists acao_executada_em  timestamptz;
alter table public.catracas add column if not exists acao_resultado     text;
alter table public.catracas add column if not exists acesso_continuo    boolean not null default false;
alter table public.catracas drop constraint if exists catracas_acao_check;
alter table public.catracas add  constraint catracas_acao_check
  check (acao_solicitada is null
         or acao_solicitada in ('LIBERAR_UMA','ABRIR_CONTINUO','FECHAR_CONTINUO'));

-- Presença pela catraca: cada passagem vira uma presença pendente de aprovação.
-- `ultimo_log_id` é o cursor do último registro de acesso (access_logs) já lido
-- do equipamento, para o agente processar só o que é novo.
alter table public.catracas add column if not exists gerar_presenca boolean not null default true;
alter table public.catracas add column if not exists ultimo_log_id  bigint;

-- Estado "normal" da catraca (iDBlock Next: sec_box.catra_default_fsm), guardado
-- quando o acesso contínuo é LIGADO, para restaurar o mesmo estado ao desligar
-- (uma academia pode operar com saída livre e entrada controlada, outra com
-- ambas controladas). O agente grava aqui.
alter table public.catracas add column if not exists fsm_normal text;

-- Conexão direta (modo Push): a própria catraca chama a função catraca-push pela
-- internet, sem agente. A função anota aqui cada contato dela.
alter table public.catracas add column if not exists nuvem_contato_em timestamptz;
comment on column public.catracas.nuvem_contato_em is 'Último contato da própria catraca com a função catraca-push (conexão direta, sem agente).';

comment on column public.catracas.acesso_continuo is 'true = catraca em acesso livre (liberada para todos) até a direção desligar. O agente aplica no equipamento.';
comment on column public.catracas.gerar_presenca  is 'Se true, cada passagem na catraca vira uma presença pendente de aprovação.';
comment on column public.catracas.ultimo_log_id   is 'Cursor do último access_log já processado para presença; o agente só lê o que vem depois.';

-- ---------------------------------------------------------------------------
-- 03.31.1 catraca_usuarios — o vínculo aluno ↔ usuário na catraca
--
-- Liga o aluno do GJITSU ao usuário gravado no equipamento (`device_user_id`,
-- devolvido pelo create_objects). Guarda o estado do sincronismo: se a foto já
-- foi enviada para o facial, qual validade (end_time) está aplicada e se ele
-- está liberado — o reflexo de `aluno_em_dia` (03.x) na catraca.
--
-- É o agente quem escreve aqui (pelo service_role); a direção lê na tela de
-- configuração. `liberado` muda quando a mensalidade é paga ou vence.
-- ---------------------------------------------------------------------------
create table if not exists public.catraca_usuarios (
  id                uuid primary key default gen_random_uuid(),
  catraca_id        uuid not null references public.catracas (id) on delete cascade,
  aluno_id          uuid not null references public.profiles (id) on delete cascade,
  device_user_id    bigint,
  liberado          boolean not null default false,
  validade          date,
  foto_sincronizada boolean not null default false,
  status_sync       text not null default 'PENDENTE',
  erro              text,
  sincronizado_em   timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint catraca_usuarios_status_check check (status_sync in ('PENDENTE','SINCRONIZADO','ERRO')),
  constraint catraca_usuarios_unico unique (catraca_id, aluno_id)
);

comment on table  public.catraca_usuarios is 'Vínculo entre o aluno e o usuário dele na catraca, com o estado do sincronismo (foto, validade, liberação).';
comment on column public.catraca_usuarios.device_user_id is 'Id do usuário dentro do equipamento (retorno do create_objects).';
comment on column public.catraca_usuarios.liberado is 'Reflexo de aluno_em_dia na catraca: true = passa; false = barrado.';

create index if not exists idx_catraca_usuarios_catraca on public.catraca_usuarios (catraca_id, status_sync);
create index if not exists idx_catraca_usuarios_aluno   on public.catraca_usuarios (aluno_id);

-- ---------------------------------------------------------------------------
-- 03.31.2 catraca_passagens — cada vez que alguém passa na catraca
--
-- O agente lê os registros de acesso do equipamento e grava aqui UMA linha por
-- passagem de um membro conhecido (idempotente pelo id do evento no aparelho).
--
-- Regra de presença (decidida pela direção):
--   • passou na JANELA de 30 min antes/depois do início de uma aula da filial
--     → a passagem já vira uma PRESENÇA pendente naquela aula (status RESOLVIDA)
--       e aparece sozinha na tela de Aprovação de presenças;
--   • passou FORA de qualquer janela → fica PENDENTE aqui, e o professor escolhe
--     a aula na hora de aprovar (resolver_passagem_catraca), virando presença.
--   • não era treino (visitante) → o professor marca IGNORADA.
-- ---------------------------------------------------------------------------
create table if not exists public.catraca_passagens (
  id              uuid primary key default gen_random_uuid(),
  catraca_id      uuid not null references public.catracas (id)  on delete cascade,
  academia_id     uuid not null references public.academias (id) on delete cascade,
  filial_id       uuid references public.filiais (id)   on delete set null,
  aluno_id        uuid not null references public.profiles (id)  on delete cascade,
  quando          timestamptz not null,
  device_event_id bigint,
  aula_id         uuid references public.aulas (id)     on delete set null,
  presenca_id     uuid references public.presencas (id) on delete set null,
  status          text not null default 'PENDENTE',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint catraca_passagens_status_check check (status in ('PENDENTE','RESOLVIDA','IGNORADA')),
  constraint catraca_passagens_evento_unico unique (catraca_id, device_event_id)
);

comment on table  public.catraca_passagens is 'Cada passagem de um membro na catraca. Vira presença automaticamente se cair na janela de uma aula; senão fica pendente para o professor escolher a aula.';
comment on column public.catraca_passagens.status is 'PENDENTE (aguarda escolha da aula), RESOLVIDA (virou presença) ou IGNORADA (não era treino).';

create index if not exists idx_catraca_passagens_academia on public.catraca_passagens (academia_id, status);
create index if not exists idx_catraca_passagens_aluno    on public.catraca_passagens (aluno_id);
create index if not exists idx_catraca_passagens_quando   on public.catraca_passagens (quando desc);


-- ============================================================================
-- 04. ÍNDICES
-- ============================================================================
create index if not exists idx_profiles_academia      on public.profiles (academia_id);
create index if not exists idx_profiles_filial        on public.profiles (filial_id);
create index if not exists idx_profiles_role          on public.profiles (role);
create index if not exists idx_profiles_nome          on public.profiles (lower(nome));

-- As telas de gestão sempre filtram por academia e ordenam por nome: este é o
-- índice que sustenta a lista de alunos e de usuários numa base grande.
create index if not exists idx_profiles_academia_role on public.profiles (academia_id, role, lower(nome));

-- "quem são os meus dependentes" entra em toda policy de leitura do responsável
create index if not exists idx_profiles_responsavel    on public.profiles (responsavel_id)
  where responsavel_id is not null;

create index if not exists idx_academias_dono         on public.academias (dono_id);
create index if not exists idx_academias_status       on public.academias (status);

create index if not exists idx_filiais_academia       on public.filiais (academia_id);
create index if not exists idx_filiais_responsavel    on public.filiais (responsavel_id);
create index if not exists idx_filiais_cidade         on public.filiais (cidade, uf);
create index if not exists idx_filiais_mapa           on public.filiais (no_mapa)
  where status = 'ATIVO' and latitude is not null;

create index if not exists idx_membros_user           on public.membros (user_id);
create index if not exists idx_membros_filial         on public.membros (filial_id);

-- "quais academias eu participo" e "quem participa desta academia" são as duas
-- perguntas mais frequentes do sistema inteiro: uma por índice.
create index if not exists idx_acmembros_user         on public.academia_membros (user_id, status);
create index if not exists idx_acmembros_academia     on public.academia_membros (academia_id, role);

create index if not exists idx_horarios_filial        on public.horarios (filial_id, dia_semana, hora_inicio);
create index if not exists idx_horarios_dia           on public.horarios (dia_semana) where status = 'ATIVO';
create index if not exists idx_horarios_tipo          on public.horarios (tipo);
create index if not exists idx_horarios_publico       on public.horarios (publico);

create index if not exists idx_horprof_professor      on public.horario_professores (professor_id);

create index if not exists idx_aulas_filial_data      on public.aulas (filial_id, data desc);
create index if not exists idx_aulas_horario          on public.aulas (horario_id, data desc);
create index if not exists idx_aulas_data             on public.aulas (data desc);

create index if not exists idx_presencas_aluno        on public.presencas (aluno_id);
create index if not exists idx_presencas_aula         on public.presencas (aula_id);
-- vw_alunos conta presenças e busca o último check-in por aluno; sem este
-- índice parcial cada linha da lista varre a tabela inteira.
create index if not exists idx_presencas_aluno_data   on public.presencas (aluno_id, checkin_em desc)
  where presente;
-- a tela de aprovação abre sempre no que está pendente: índice parcial, que
-- encolhe conforme a academia vai conferindo
create index if not exists idx_presencas_pendentes    on public.presencas (aula_id)
  where aprovada_em is null;
-- o choque de horário é verificado a cada check-in, por aluno e por dia
create index if not exists idx_presencas_aluno_aula   on public.presencas (aluno_id, aula_id)
  where presente;

create index if not exists idx_graduacoes_aluno       on public.graduacoes (aluno_id, data desc);

create index if not exists idx_planos_academia        on public.planos (academia_id);

create index if not exists idx_contratos_aluno        on public.contratos (aluno_id);
create index if not exists idx_contratos_filial       on public.contratos (filial_id, status);

create index if not exists idx_mensalidades_aluno     on public.mensalidades (aluno_id, competencia desc);
create index if not exists idx_mensalidades_filial    on public.mensalidades (filial_id, status);
create index if not exists idx_mensalidades_venc      on public.mensalidades (vencimento) where status in ('PENDENTE','ATRASADA');

create index if not exists idx_avisos_academia        on public.avisos (academia_id, publicado_em desc);
-- "o que eu ainda não confirmei" é perguntado a cada abertura do app
create index if not exists idx_aviso_leituras_user    on public.aviso_leituras (user_id);

create index if not exists idx_convite_links_academia on public.convite_links (academia_id, status);

create index if not exists idx_tecnicas_academia      on public.tecnicas (academia_id, etapa);
create index if not exists idx_tecnicas_nome          on public.tecnicas (lower(nome));

create index if not exists idx_planos_academia        on public.planos_treino (academia_id, data_inicio desc);
create index if not exists idx_plano_horarios_horario on public.plano_horarios (horario_id);

create index if not exists idx_plano_itens_plano      on public.plano_itens (plano_id, etapa, ordem);
create index if not exists idx_plano_itens_tecnica    on public.plano_itens (tecnica_id);

create index if not exists idx_aulas_plano            on public.aulas (plano_id);

-- o extrato é sempre lido por aluno e recortado por período ("desde a última
-- graduação"), então a data entra no índice
create index if not exists idx_prestec_aluno          on public.presenca_tecnicas (aluno_id, data desc);
create index if not exists idx_prestec_presenca       on public.presenca_tecnicas (presenca_id);
create index if not exists idx_prestec_academia       on public.presenca_tecnicas (academia_id, data desc);
create index if not exists idx_prestec_tecnica        on public.presenca_tecnicas (tecnica_id);

create index if not exists idx_solic_academia         on public.solicitacoes (academia_id, status);
create index if not exists idx_solic_user             on public.solicitacoes (user_id);
create index if not exists idx_solic_pendentes        on public.solicitacoes (academia_id) where status = 'PENDENTE';

-- aulas experimentais: a tela da academia lê por academia e data; o freio
-- contra abuso conta os pedidos em aberto de um mesmo telefone
create index if not exists idx_experimental_academia  on public.aulas_experimentais (academia_id, data desc);
create index if not exists idx_experimental_telefone  on public.aulas_experimentais (telefone_digitos)
  where status in ('PENDENTE','CONFIRMADA');
-- o mesmo telefone não pede duas vezes o mesmo treino no mesmo dia (um pedido
-- cancelado não conta: a pessoa pode pedir de novo)
create unique index if not exists uq_experimental_um_por_treino
  on public.aulas_experimentais (filial_id, data, hora_inicio, telefone_digitos)
  where status <> 'CANCELADA';

-- loja: a vitrine lê os produtos da academia; a direção lista os pedidos em
-- aberto; cada um lista os próprios
create index if not exists idx_produtos_academia      on public.produtos (academia_id, ativo);
create index if not exists idx_pedidos_loja_academia  on public.pedidos_loja (academia_id, status, created_at desc);
create index if not exists idx_pedidos_loja_user      on public.pedidos_loja (user_id, created_at desc);

-- marketplace: a vitrine pública lê os ativos, do mais novo para o mais antigo
create index if not exists idx_anuncios_ativos        on public.anuncios (created_at desc) where status = 'ATIVO';
create index if not exists idx_anuncios_user          on public.anuncios (user_id, status);
create index if not exists idx_produtos_marketplace   on public.produtos (created_at desc) where ativo and no_marketplace;

-- trancamentos: o controle de mensalidades lê por academia; os contratos, o aberto
create index if not exists idx_trancamentos_academia  on public.trancamentos (academia_id, inicio);
create index if not exists idx_trancamentos_contrato  on public.trancamentos (contrato_id) where fim is null;

-- treino livre: a academia lista os dela; a página pública lê os publicados
create index if not exists idx_treinos_livres_academia on public.treinos_livres (academia_id, data desc);
create index if not exists idx_treinos_livres_ativos   on public.treinos_livres (data) where ativo;

-- assinaturas: a tela do ADM conta assinantes por plano (a de user_id já é a
-- chave única)
create index if not exists idx_assinaturas_plano       on public.assinaturas (plano_id);


-- ============================================================================
-- 05. FUNÇÕES UTILITÁRIAS / DE SEGURANÇA
-- ============================================================================

-- Atualiza updated_at automaticamente
create or replace function public.tg_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Papel do usuário logado (SECURITY DEFINER evita recursão nas policies)
create or replace function public.meu_role()
returns public.user_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

-- Academia do usuário logado
create or replace function public.minha_academia()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select academia_id from public.profiles where id = auth.uid();
$$;

-- Filial do usuário logado
create or replace function public.minha_filial()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select filial_id from public.profiles where id = auth.uid();
$$;

-- É administrador global?
create or replace function public.is_adm()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select role = 'ADM' from public.profiles where id = auth.uid()), false);
$$;

-- É equipe em ALGUMA academia? (não-aluno em pelo menos um vínculo)
create or replace function public.is_equipe()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.is_adm() then
    return true;
  end if;

  return exists (
    select 1 from public.academia_membros am
     where am.user_id = auth.uid()
       and am.status = 'ATIVO'
       and am.role in ('MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR')
  );
end;
$$;

-- É dono de rede? (plpgsql: o literal do enum novo não pode ser avaliado
-- na mesma transação do ALTER TYPE que o criou)
create or replace function public.is_mestre_adm()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  select role into v_role from public.profiles where id = auth.uid();
  return v_role = 'MESTRE_ADM';
end;
$$;

-- ---------------------------------------------------------------------------
-- Assinaturas do sistema (03.26): em vigor, limites e cota.
-- ---------------------------------------------------------------------------

-- Em vigor = ativa ou em teste, dentro da validade. "Hoje" é o de Brasília.
create or replace function public.assinatura_vigente(p_status text, p_valida_ate date)
returns boolean
language sql
stable
as $$
  select coalesce(p_status in ('ATIVA','TESTE'), false)
     and (p_valida_ate is null or p_valida_ate >= (now() at time zone 'America/Sao_Paulo')::date);
$$;

-- O primeiro dia bloqueado. Vence num dia, aceita o pagamento por mais 5 e
-- bloqueia no seguinte: vence dia 5, paga até dia 10, bloqueia dia 11. Suspensa
-- ou cancelada pelo ADM bloqueia na hora. Nulo = não bloqueia: sem vencimento, ou
-- sem plano com preço — quem não consegue gerar o Pix não é punido por isso.
create or replace function public.assinatura_bloqueio(p_status text, p_valida_ate date, p_tem_preco boolean)
returns date
language sql
stable
as $$
  select case when p_status in ('SUSPENSA','CANCELADA') then (now() at time zone 'America/Sao_Paulo')::date
              when p_tem_preco then p_valida_ate + 6 end;
$$;

-- O período que um pagamento feito em p_dia compra. O vencimento não anda com
-- o atraso: quem vence dia 5 e paga dia 8 continua vencendo dia 5. Meses
-- inteiros parados não são cobrados — conta a partir do último vencimento já
-- passado. Sem vencimento ainda (o primeiro registro do ADM), vale o dia 5 mais
-- perto do pagamento.
create or replace function public.assinatura_ciclo(
  p_valida_ate date, p_periodo text, p_dia date, out de date, out ate date
)
language plpgsql
immutable
as $$
declare
  v_base  date := coalesce(p_valida_ate, (date_trunc('month', p_dia + 11) + interval '4 days')::date);
  v_meses int  := 0;
begin
  if p_dia > v_base then
    v_meses := extract(year from age(p_dia, v_base)) * 12 + extract(month from age(p_dia, v_base));
  end if;
  de  := (v_base + make_interval(months => v_meses))::date;
  ate := (v_base + make_interval(months => v_meses + case p_periodo when 'ANUAL' then 12 else 1 end))::date;
end;
$$;

-- A assinatura de uma pessoa com os limites já resolvidos: os próprios da
-- assinatura valem sobre os do plano. É peça interna das funções de cota — o
-- execute sai de `authenticated` na seção 10, para ninguém ler pela API o
-- plano dos outros.
create or replace function public.assinatura_de(p_user uuid)
returns table (
  vigente       boolean,
  status        text,
  valida_ate    date,
  plano         text,
  max_academias integer,
  max_filiais   integer
)
language sql
stable
security definer
set search_path = public
as $$
  select public.assinatura_vigente(a.status, a.valida_ate),
         a.status,
         a.valida_ate,
         pl.nome,
         coalesce(a.max_academias, pl.max_academias),
         coalesce(a.max_filiais, pl.max_filiais)
    from public.assinaturas a
    left join public.planos_sistema pl on pl.id = a.plano_id
   where a.user_id = p_user;
$$;

-- O usuário logado tem assinatura em vigor?
create or replace function public.tem_assinatura_vigente()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select s.vigente from public.assinatura_de(auth.uid()) s), false);
$$;

-- Pode criar academias? O ADM do sistema e quem tem assinatura em vigor — o
-- perfil Mestre ADM sozinho não basta mais. É o que a policy de INSERT
-- confere; a VAGA no plano é do gatilho tg_academia_limite, que diz o motivo
-- da recusa em vez do "sem permissão" genérico da RLS.
create or replace function public.pode_criar_academia()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_adm() or public.tem_assinatura_vigente();
$$;

-- ---------------------------------------------------------------------------
-- Cota de academias do usuário logado: pode criar mais uma? Se não, por quê?
--
-- Uma resposta só para o gatilho (que recusa) e para a tela (que mostra o uso
-- e trava o botão): a regra não se repete em dois lugares.
--
-- Criar academia gasta DOIS créditos: uma academia e uma unidade — toda
-- academia nasce com a Matriz (tg_academia_pos_insert). Sem unidade livre, a
-- recusa vem aqui, com o motivo certo, e não da Matriz no meio do caminho.
-- ---------------------------------------------------------------------------
create or replace function public.cota_academias()
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_a      record;
  v_usadas integer;
  v_fil    integer;
  v_max    integer;
  v_maxf   integer;
  v_bloq   date;
begin
  if auth.uid() is null then
    return json_build_object('pode', false, 'motivo', 'Entre na sua conta.');
  end if;

  select count(*)::integer into v_usadas from public.academias where dono_id = auth.uid();

  -- o crédito de unidades é o total: todas as academias da pessoa somadas
  select count(*)::integer into v_fil
    from public.filiais f
    join public.academias a on a.id = f.academia_id
   where a.dono_id = auth.uid();

  if public.is_adm() then
    return json_build_object('adm', true, 'assinante', false, 'pode', true,
                             'usadas', v_usadas, 'filiais_usadas', v_fil);
  end if;

  select * into v_a from public.assinatura_de(auth.uid());
  if not found then
    return json_build_object(
      'adm', false, 'assinante', false, 'pode', false, 'usadas', v_usadas, 'filiais_usadas', v_fil,
      'motivo', 'Criar academias é para quem tem uma assinatura do GJITSU. Fale com o administrador do sistema.'
    );
  end if;

  v_max  := coalesce(v_a.max_academias, 0);
  v_maxf := coalesce(v_a.max_filiais, 0);

  select public.assinatura_bloqueio(s.status, s.valida_ate, greatest(pl.valor_mensal, pl.valor_anual) > 0) into v_bloq
    from public.assinaturas s
    left join public.planos_sistema pl on pl.id = s.plano_id
   where s.user_id = auth.uid();

  return json_build_object(
    'bloqueia_em',    v_bloq,
    'bloqueada',      coalesce(v_bloq <= (now() at time zone 'America/Sao_Paulo')::date, false),
    'adm',            false,
    'assinante',      true,
    'vigente',        v_a.vigente,
    'plano',          v_a.plano,
    'status',         v_a.status,
    'valida_ate',     v_a.valida_ate,
    'max',            v_max,
    'usadas',         v_usadas,
    'max_filiais',    v_maxf,
    'filiais_usadas', v_fil,
    'pode',           v_a.vigente and v_usadas < v_max and v_fil < v_maxf,
    'motivo',         case
                        when not v_a.vigente then
                          'Sua assinatura não está em vigor. Abra Minha assinatura para ver como renovar e voltar a criar academias.'
                        when v_usadas >= v_max then
                          format('Seu plano permite %s academia(s) e você já tem %s. Para criar outra, amplie o plano com o administrador do sistema.', v_max, v_usadas)
                        when v_fil >= v_maxf then
                          format('Toda academia nasce com a unidade Matriz, e as %s unidade(s) do seu plano já estão em uso. Para criar outra academia, amplie o plano com o administrador do sistema.', v_maxf)
                      end
  );
end;
$$;

comment on function public.cota_academias() is 'Se o usuário logado pode criar mais uma academia, o uso do plano e o motivo da recusa.';

-- ---------------------------------------------------------------------------
-- Cota de unidades de uma academia: dá para abrir mais uma?
--
-- Duas condições: quem abre precisa ter assinatura em vigor (só os
-- assinantes criam unidades, não a equipe da academia), e o DONO da academia
-- precisa ter crédito de unidade livre. O crédito é o total do plano, somando
-- as unidades de todas as academias dele — não um teto por academia.
-- Academia do ADM não tem teto.
-- ---------------------------------------------------------------------------
create or replace function public.cota_filiais(p_academia uuid)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dono   uuid;
  v_eu     record;
  v_dele   record;
  v_usadas integer;
  v_total  integer;
  v_max    integer;
begin
  if auth.uid() is null or p_academia is null then
    return json_build_object('pode', false, 'motivo', 'Academia não informada.');
  end if;

  select count(*)::integer into v_usadas from public.filiais where academia_id = p_academia;

  if public.is_adm() then
    return json_build_object('pode', true, 'max', null, 'usadas', v_usadas);
  end if;

  select * into v_eu from public.assinatura_de(auth.uid());
  if not found or not v_eu.vigente then
    return json_build_object(
      'pode', false, 'max', null, 'usadas', v_usadas,
      'motivo', 'Abrir unidades é para quem tem assinatura do GJITSU em vigor. Fale com o administrador do sistema.'
    );
  end if;

  select dono_id into v_dono from public.academias where id = p_academia;

  -- academia do ADM (ou sem dono): sem teto de unidades
  if v_dono is null
     or exists (select 1 from public.profiles where id = v_dono and role::text = 'ADM') then
    return json_build_object('pode', true, 'max', null, 'usadas', v_usadas);
  end if;

  select * into v_dele from public.assinatura_de(v_dono);
  if not found or not v_dele.vigente then
    return json_build_object(
      'pode', false, 'max', null, 'usadas', v_usadas,
      'motivo', 'A assinatura do dono desta academia não está em vigor: não dá para abrir novas unidades.'
    );
  end if;

  -- o crédito é do dono: as unidades de TODAS as academias dele contam
  select count(*)::integer into v_total
    from public.filiais f
    join public.academias a on a.id = f.academia_id
   where a.dono_id = v_dono;

  v_max := coalesce(v_dele.max_filiais, 0);

  return json_build_object(
    'pode',   v_total < v_max,
    'max',    v_max,
    'usadas', v_total,
    'nesta',  v_usadas,
    'motivo', case
                when v_total >= v_max then
                  format('O plano permite %s unidade(s) no total, e todas já estão em uso nas academias do dono. Para abrir outra, amplie o plano com o administrador do sistema.', v_max)
              end
  );
end;
$$;

comment on function public.cota_filiais(uuid) is 'Se dá para abrir mais uma unidade na academia: quem abre precisa de assinatura em vigor e o dono, de crédito de unidade livre (total do plano, somando todas as academias).';

-- ---------------------------------------------------------------------------
-- Cadastra ou altera a assinatura de um usuário — só o ADM do sistema.
--
-- Com a assinatura em vigor, o perfil de sistema da pessoa vira Mestre ADM
-- (dono de rede), se ainda não for: é o papel de quem cria academias.
-- Plano OU limites próprios: sem nenhum dos dois não há o que liberar.
-- ---------------------------------------------------------------------------
create or replace function public.definir_assinatura(
  p_user          uuid,
  p_plano         uuid,
  p_max_academias integer,
  p_max_filiais   integer,
  p_status        text,
  p_valida_ate    date,
  p_observacao    text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if not public.is_adm() then
    raise exception 'Só o administrador do sistema define assinaturas.';
  end if;

  if p_status is null or p_status not in ('TESTE','ATIVA','SUSPENSA','CANCELADA') then
    raise exception 'Situação inválida.';
  end if;

  if (p_max_academias is not null and p_max_academias < 1)
     or (p_max_filiais is not null and p_max_filiais < 1) then
    raise exception 'Os limites precisam ser de pelo menos 1.';
  end if;

  if p_plano is null and (p_max_academias is null or p_max_filiais is null) then
    raise exception 'Escolha um plano ou informe os limites de academias e de unidades.';
  end if;

  if p_plano is not null and not exists (select 1 from public.planos_sistema where id = p_plano) then
    raise exception 'Plano não encontrado.';
  end if;

  select role::text into v_role from public.profiles where id = p_user;
  if not found then
    raise exception 'Usuário não encontrado.';
  end if;
  if v_role = 'ADM' then
    raise exception 'O administrador do sistema não precisa de assinatura: ele não tem limites.';
  end if;

  insert into public.assinaturas
    (user_id, plano_id, max_academias, max_filiais, status, valida_ate, observacao, atualizado_por)
  values
    (p_user, p_plano, p_max_academias, p_max_filiais, p_status, p_valida_ate,
     nullif(btrim(coalesce(p_observacao, '')), ''), auth.uid())
  on conflict (user_id) do update
    set plano_id       = excluded.plano_id,
        max_academias  = excluded.max_academias,
        max_filiais    = excluded.max_filiais,
        status         = excluded.status,
        valida_ate     = excluded.valida_ate,
        observacao     = excluded.observacao,
        atualizado_por = excluded.atualizado_por,
        updated_at     = now();

  if public.assinatura_vigente(p_status, p_valida_ate) and v_role <> 'MESTRE_ADM' then
    update public.profiles set role = 'MESTRE_ADM' where id = p_user;
  end if;

  return json_build_object('ok', true);
end;
$$;

comment on function public.definir_assinatura(uuid, uuid, integer, integer, text, date, text) is 'ADM: cadastra ou altera a assinatura de um usuário; em vigor, o perfil vira Mestre ADM.';

-- Criar academia: só com assinatura em vigor e vaga no plano. O motivo da
-- recusa vem de cota_academias — a mesma resposta que a tela mostra.
create or replace function public.tg_academia_limite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cota json;
begin
  -- sem usuário logado é migração ou rotina server-side; o ADM não tem teto
  if auth.uid() is null or public.is_adm() then
    return new;
  end if;

  v_cota := public.cota_academias();
  if not coalesce((v_cota ->> 'pode')::boolean, false) then
    raise exception '%', coalesce(v_cota ->> 'motivo', 'Sem permissão para criar academias.');
  end if;

  return new;
end;
$$;

-- O selo de texto da Vitrine/Mapa, escrito a partir da lista de modalidades
-- (03.2.1). Fica no banco, e não na tela, para valer em todo caminho de
-- gravação — inclusive numa carga manual.
create or replace function public.tg_academia_modalidades_label()
returns trigger
language plpgsql
as $$
begin
  new.modalidade := coalesce(
    (select string_agg(case m when 'JIU_JITSU' then 'Jiu-Jitsu'
                              when 'JUDO'      then 'Judô'
                              else                  'MMA' end,
                       ', '
                       order by case m when 'JIU_JITSU' then 1
                                       when 'JUDO'      then 2
                                       else                  3 end)
       from unnest(new.modalidades) as m),
    'Jiu-Jitsu');
  return new;
end;
$$;

-- Abrir unidade: quem abre precisa de assinatura em vigor, e a academia, de
-- vaga no plano do dono. Vale também para a Matriz criada junto com a
-- academia (tg_academia_pos_insert) — que sempre cabe, porque criar a
-- academia já exigiu a assinatura.
create or replace function public.tg_filial_limite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cota json;
begin
  if auth.uid() is null or public.is_adm() then
    return new;
  end if;

  v_cota := public.cota_filiais(new.academia_id);
  if not coalesce((v_cota ->> 'pode')::boolean, false) then
    raise exception '%', coalesce(v_cota ->> 'motivo', 'Sem permissão para abrir unidades.');
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Participação em academias — a base de todas as permissões.
--
-- A mesma pessoa pode ser aluno numa academia e professor em outra, então
-- "qual é o meu papel" só faz sentido com a academia em mãos.
-- ---------------------------------------------------------------------------

-- Academias das quais o usuário participa. O ADM do sistema enxerga todas.
create or replace function public.minhas_academias()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
    from public.academias a
   where public.is_adm()
      or a.dono_id = auth.uid()
      or exists (select 1 from public.academia_membros am
                  where am.academia_id = a.id
                    and am.user_id = auth.uid()
                    and am.status = 'ATIVO');
$$;

-- O papel do usuário NESTA academia. Null = ele não participa dela.
-- plpgsql porque compara com 'MESTRE_ADM' (ver a nota da seção 02.1).
create or replace function public.meu_papel(p_academia uuid)
returns public.user_role
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role public.user_role;
begin
  if p_academia is null then
    return null;
  end if;

  -- o gestor do sistema manda em qualquer academia
  if public.is_adm() then
    return 'ADM';
  end if;

  -- quem criou a academia é dono dela, mesmo sem linha em academia_membros
  if exists (select 1 from public.academias where id = p_academia and dono_id = auth.uid()) then
    return 'MESTRE_ADM';
  end if;

  select am.role into v_role
    from public.academia_membros am
   where am.academia_id = p_academia
     and am.user_id = auth.uid()
     and am.status = 'ATIVO';

  return v_role;
end;
$$;

-- Pode administrar a academia informada?
create or replace function public.pode_gerir_academia(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM', 'MESTRE_ADM', 'MESTRE');
end;
$$;

-- Filiais que o usuário logado enxerga: as das academias em que participa,
-- mais aquelas em que tem vínculo direto de unidade.
create or replace function public.minhas_filiais()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select f.id
    from public.filiais f
   where f.academia_id in (select public.minhas_academias())
      or exists (select 1 from public.membros m where m.filial_id = f.id and m.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- As filiais cujo FINANCEIRO eu posso ler.
--
-- `minhas_filiais()` responde "de onde eu participo" — e o aluno participa.
-- Usada nas policies de mensalidades e contratos, ela deixava QUALQUER aluno
-- ler a cobrança de todos os colegas da academia: a tela Financeiro, aberta
-- por um aluno, listava as mensalidades de todo mundo.
--
-- Esta responde "onde eu cuido do dinheiro": a direção e o professor (a mesma
-- lista de verFinanceiro, em src/lib/constants.js), o responsável pela
-- unidade e o ADM. O aluno continua vendo as PRÓPRIAS cobranças e as dos
-- dependentes — isso as policies garantem por aluno_id, não por filial.
--
-- plpgsql, e não sql: compara com 'MESTRE_ADM' (ver a nota da seção 02.1).
-- `setof uuid` para entrar nas policies como InitPlan, calculada uma vez.
-- ---------------------------------------------------------------------------
create or replace function public.filiais_do_financeiro()
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.is_adm() then
    return query select f.id from public.filiais f;
    return;
  end if;

  return query
    select f.id
      from public.filiais f
     where f.responsavel_id = auth.uid()
        or f.academia_id in (
             select a.id from public.academias a where a.dono_id = auth.uid()
             union
             select am.academia_id
               from public.academia_membros am
              where am.user_id = auth.uid()
                and am.status = 'ATIVO'
                and am.role in ('MESTRE_ADM', 'MESTRE', 'PROFESSOR')
           );
end;
$$;

comment on function public.filiais_do_financeiro() is 'Filiais cujo financeiro o usuário lê: direção, professor, responsável da unidade e ADM. Nunca o aluno.';

-- ---------------------------------------------------------------------------
-- As filiais onde eu sou EQUIPE — da direção ao instrutor, nunca o aluno.
--
-- Mesma forma de filiais_do_financeiro (setof, InitPlan), com o instrutor
-- dentro: é quem recebe a pessoa na aula experimental. Serve às policies de
-- dados que são da equipe e não de quem só treina.
-- ---------------------------------------------------------------------------
create or replace function public.filiais_da_equipe()
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if public.is_adm() then
    return query select f.id from public.filiais f;
    return;
  end if;

  return query
    select f.id
      from public.filiais f
     where f.responsavel_id = auth.uid()
        or f.academia_id in (
             select a.id from public.academias a where a.dono_id = auth.uid()
             union
             select am.academia_id
               from public.academia_membros am
              where am.user_id = auth.uid()
                and am.status = 'ATIVO'
                and am.role in ('MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR')
           );
end;
$$;

comment on function public.filiais_da_equipe() is 'Filiais em que o usuário é equipe (direção, professor, instrutor, responsável) ou ADM. Nunca o aluno.';

-- ---------------------------------------------------------------------------
-- As academias onde eu sou EQUIPE — o mesmo recorte de filiais_da_equipe, um
-- nível acima.
--
-- `minhas_academias()` responde "de onde eu participo", e o aluno participa.
-- Esta responde "onde eu respondo pelas pessoas", e é o que a policy de leitura
-- de profiles usa para decidir quem enxerga o CADASTRO de quem: a direção lê o
-- de quem treina na academia dela; um aluno não lê o do colega (LGPD, art. 6º
-- III — nenhum acesso além do necessário).
-- ---------------------------------------------------------------------------
create or replace function public.minhas_academias_equipe()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
    from public.academias a
   where public.is_adm()
      or a.dono_id = auth.uid()
      or exists (select 1 from public.academia_membros am
                  where am.academia_id = a.id
                    and am.user_id = auth.uid()
                    and am.status = 'ATIVO'
                    and am.role in ('MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR'));
$$;

comment on function public.minhas_academias_equipe() is 'Academias em que o usuário é equipe (direção, professor, instrutor) ou ADM. Nunca o aluno.';

-- Dessas, as que estão só para consulta: a assinatura do dono passou do prazo
-- de pagamento, ou o ADM a suspendeu. Vazio para o aluno e para o ADM.
create or replace function public.minhas_academias_bloqueadas()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select a.id
    from public.assinaturas s
    join public.academias a on a.dono_id = s.user_id
    left join public.planos_sistema pl on pl.id = s.plano_id
   where public.assinatura_bloqueio(s.status, s.valida_ate, greatest(pl.valor_mensal, pl.valor_anual) > 0)
         <= (now() at time zone 'America/Sao_Paulo')::date
     and not public.is_adm()
     and a.id in (select public.minhas_academias_equipe());
$$;

comment on function public.minhas_academias_bloqueadas() is 'Academias em que o usuário é equipe e que estão só para consulta, por falta de pagamento da assinatura.';

-- Pode gerir a filial informada?
-- ADM; dono da academia (MESTRE_ADM); MESTRE da academia; responsável pela
-- unidade; ou PROFESSOR lotado nela.
create or replace function public.pode_gerir_filial(p_filial uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_f     public.filiais%rowtype;
  v_papel public.user_role;
begin
  select * into v_f from public.filiais where id = p_filial;
  if not found then
    return false;
  end if;

  if public.pode_gerir_academia(v_f.academia_id) then
    return true;
  end if;

  if v_f.responsavel_id = auth.uid() then
    return true;
  end if;

  -- professor DESTA academia, lotado nesta unidade
  v_papel := public.meu_papel(v_f.academia_id);
  if v_papel = 'PROFESSOR' and exists (
       select 1 from public.academia_membros am
        where am.academia_id = v_f.academia_id and am.user_id = auth.uid()
          and (am.filial_id = v_f.id or exists (
                select 1 from public.membros m
                 where m.filial_id = v_f.id and m.user_id = auth.uid() and m.status = 'ATIVO'))
     ) then
    return true;
  end if;

  return false;
end;
$$;

-- Pode lançar presença na filial? (equipe da academia, incluindo INSTRUTOR)
create or replace function public.pode_lancar_presenca(p_filial uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ac uuid;
begin
  if public.pode_gerir_filial(p_filial) then
    return true;
  end if;

  select academia_id into v_ac from public.filiais where id = p_filial;

  return public.meu_papel(v_ac) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR');
end;
$$;

-- ---------------------------------------------------------------------------
-- Quem confere a presença: do PROFESSOR para cima.
--
-- É deliberadamente mais estreito que pode_lancar_presenca: o instrutor ajuda
-- na aula e pode lançar presença, mas conferir — e, depois de conferida,
-- excluir — é de quem responde pela turma.
-- ---------------------------------------------------------------------------
create or replace function public.pode_aprovar_presenca(p_filial uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ac uuid;
begin
  if p_filial is null then
    return false;
  end if;

  if public.pode_gerir_filial(p_filial) then
    return true;
  end if;

  -- professor da academia, mesmo que lotado em outra unidade dela
  select academia_id into v_ac from public.filiais where id = p_filial;

  return public.meu_papel(v_ac) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR');
end;
$$;

comment on function public.pode_aprovar_presenca(uuid) is 'Quem aprova e exclui presença nesta unidade: professor para cima.';

-- ---------------------------------------------------------------------------
-- Quantos graus cabem numa faixa.
--
-- Coloridas (adulto e infantil): 4. Preta: 6. Coral e vermelha: 1.
-- É a regra da IBJJF, e é o banco quem a garante — a tela só evita oferecer o
-- que seria recusado (o mesmo teto está em FAIXAS, em src/lib/constants.js).
--
-- A comparação é por TEXTO (`p_faixa::text`), não por rótulo do enum. Um rótulo
-- criado na transação corrente não pode ser USADO nela, e esta função é
-- chamada por trigger — inclusive durante as migrações deste próprio arquivo.
-- Como texto, 'CORAL_BRANCA' é só uma string e a restrição não se aplica.
-- ---------------------------------------------------------------------------
create or replace function public.max_graus(p_faixa public.faixa)
returns smallint
language plpgsql
immutable
as $$
begin
  if p_faixa is null then
    return 0;
  end if;

  return case p_faixa::text
           when 'PRETA'        then 6
           when 'CORAL_PRETA'  then 1
           when 'CORAL_BRANCA' then 1
           when 'VERMELHA'     then 1
           else 4
         end;
end;
$$;

comment on function public.max_graus(public.faixa) is 'Teto de graus da faixa: 4 nas coloridas, 6 na preta, 1 na coral e na vermelha.';

-- Recusa grau acima do teto da faixa. Serve a graduacoes e a profiles: as duas
-- têm as colunas `faixa` e `graus`, e o mesmo limite vale nas duas.
create or replace function public.tg_valida_graus()
returns trigger
language plpgsql
as $$
declare
  v_max smallint;
begin
  if new.faixa is null then
    return new;
  end if;

  v_max := public.max_graus(new.faixa);

  if new.graus > v_max then
    raise exception 'A faixa % vai até % grau(s); foram informados %.',
      lower(replace(new.faixa::text, '_', '/')), v_max, new.graus;
  end if;

  return new;
end;
$$;

-- Quem pode conceder a graduação informada?
-- ADM e MESTRE_ADM/MESTRE da academia: qualquer faixa.
-- PROFESSOR: até marrom, e só para aluno de uma unidade que ele acompanha.
create or replace function public.pode_graduar(p_aluno uuid, p_faixa public.faixa)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ac    uuid;
  v_papel public.user_role;
begin
  if public.is_adm() then
    return true;
  end if;

  -- o aluno pode treinar em mais de uma academia: basta que EU tenha o papel
  -- em UMA delas para graduá-lo. A faixa preta continua sendo do mestre.
  for v_ac in
    select am.academia_id from public.academia_membros am
     where am.user_id = p_aluno and am.status = 'ATIVO'
  loop
    v_papel := public.meu_papel(v_ac);

    if v_papel in ('MESTRE_ADM','MESTRE') then
      return true;
    end if;

    -- da preta para cima é do mestre; o professor gradua até a marrom.
    -- Comparação por texto, pela mesma razão de public.max_graus.
    if v_papel = 'PROFESSOR'
       and p_faixa::text not in ('PRETA','CORAL_PRETA','CORAL_BRANCA','VERMELHA') then
      return true;
    end if;
  end loop;

  return false;
end;
$$;

-- Quem gradua em nome DESTA academia. pode_graduar responde pelo aluno, que
-- pode treinar em outra: sem isto, daria para registrar uma graduação (e tirar
-- um certificado) com o nome de uma academia da qual a pessoa não é.
create or replace function public.gradua_na_academia(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce(public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR'), false);
end;
$$;

-- ---------------------------------------------------------------------------
-- O próximo passo de graduação de quem está numa faixa e grau.
--
-- Nas coloridas, o próximo grau até o 4º; do 4º, a próxima faixa (grau 0).
-- Os trilhos:
--   adulto:   branca → azul → roxa → marrom → preta
--   infantil: branca → cinza/branca → cinza → cinza/preta → amarela/branca →
--             … → verde/preta → azul
-- Da branca, quem tem menos de 16 anos segue o infantil (sem data de
-- nascimento, o adulto). Na preta, graus 1 a 6. Coral e vermelha: sem próximo.
--
-- Comparação por texto, pela mesma razão de public.max_graus: os rótulos do
-- infantil foram criados por ALTER TYPE neste mesmo arquivo.
-- ---------------------------------------------------------------------------
create or replace function public.proxima_graduacao(
  p_faixa      public.faixa,
  p_graus      integer,
  p_nascimento date default null
)
returns table (prox_faixa public.faixa, prox_grau smallint)
language plpgsql
stable
as $$
declare
  v_f     text    := coalesce(p_faixa::text, 'BRANCA');
  v_g     integer := coalesce(p_graus, 0);
  v_idade integer;
  v_prox  text;
begin
  if v_f in ('CORAL_PRETA', 'CORAL_BRANCA', 'VERMELHA') then
    return;
  end if;

  if v_f = 'PRETA' then
    if v_g < 6 then
      prox_faixa := 'PRETA';
      prox_grau  := v_g + 1;
      return next;
    end if;
    return;
  end if;

  if v_g < 4 then
    prox_faixa := v_f::public.faixa;
    prox_grau  := v_g + 1;
    return next;
    return;
  end if;

  if p_nascimento is not null then
    v_idade := extract(year from age((now() at time zone 'America/Sao_Paulo')::date, p_nascimento))::integer;
  end if;

  v_prox := case v_f
    when 'BRANCA'         then case when v_idade is not null and v_idade < 16 then 'CINZA_BRANCA' else 'AZUL' end
    when 'CINZA_BRANCA'   then 'CINZA'
    when 'CINZA'          then 'CINZA_PRETA'
    when 'CINZA_PRETA'    then 'AMARELA_BRANCA'
    when 'AMARELA_BRANCA' then 'AMARELA'
    when 'AMARELA'        then 'AMARELA_PRETA'
    when 'AMARELA_PRETA'  then 'LARANJA_BRANCA'
    when 'LARANJA_BRANCA' then 'LARANJA'
    when 'LARANJA'        then 'LARANJA_PRETA'
    when 'LARANJA_PRETA'  then 'VERDE_BRANCA'
    when 'VERDE_BRANCA'   then 'VERDE'
    when 'VERDE'          then 'VERDE_PRETA'
    when 'VERDE_PRETA'    then 'AZUL'
    when 'AZUL'           then 'ROXA'
    when 'ROXA'           then 'MARROM'
    when 'MARROM'         then 'PRETA'
  end;

  if v_prox is null then
    return;
  end if;

  prox_faixa := v_prox::public.faixa;
  prox_grau  := 0;
  return next;
end;
$$;

comment on function public.proxima_graduacao(public.faixa, integer, date) is 'O próximo passo de graduação (faixa e grau) de quem está na faixa e grau informados.';

-- ---------------------------------------------------------------------------
-- O quanto cada integrante da academia está perto do próximo passo.
--
-- Conta os check-ins (presenças) NESTA academia desde a última graduação —
-- sem graduação registrada, desde a entrada na academia — e compara com a
-- matriz. Na preta, compara os meses. `apto` é só um sinal para o mestre: a
-- graduação continua sendo dele, e pode vir antes.
--
-- Quem é equipe da academia vê todos (a lista de Graduação); os demais só
-- recebem a própria linha e as dos dependentes (o Painel do aluno).
-- SECURITY DEFINER porque soma presenças de todo mundo; a regra acima é que
-- decide quem aparece.
-- ---------------------------------------------------------------------------
create or replace function public.progresso_graduacao(p_academia uuid, p_aluno uuid default null)
returns table (
  aluno_id         uuid,
  nome             text,
  avatar_url       text,
  role             public.user_role,
  filial_id        uuid,
  filial_nome      text,
  faixa            public.faixa,
  graus            smallint,
  ultima_graduacao date,
  desde            date,
  checkins         integer,
  meses            integer,
  prox_faixa       public.faixa,
  prox_grau        smallint,
  tipo             text,
  requisito        integer,
  feito            integer,
  percentual       integer,
  apto             boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_equipe boolean;
  v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if auth.uid() is null or p_academia is null then
    return;
  end if;

  v_equipe := coalesce(public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR'), false);

  return query
  with base as (
    select am.user_id                  as uid,
           p.nome                      as b_nome,
           p.avatar_url                as b_avatar,
           am.role                     as b_role,
           am.filial_id                as b_filial,
           f.nome                      as b_filial_nome,
           p.faixa                     as b_faixa,
           p.graus                     as b_graus,
           p.data_nascimento           as b_nasc,
           (select max(g.data) from public.graduacoes g where g.aluno_id = am.user_id) as b_ultima,
           am.created_at::date         as b_entrada
      from public.academia_membros am
      join public.profiles p on p.id = am.user_id
      left join public.filiais f on f.id = am.filial_id
     where am.academia_id = p_academia
       and am.status = 'ATIVO'
       and (p_aluno is null or am.user_id = p_aluno)
       and (v_equipe
            or am.user_id = auth.uid()
            or am.user_id in (select public.meus_dependentes()))
  ),
  calc as (
    select b.*,
           -- de onde a contagem parte: o dia seguinte à última graduação, ou a
           -- entrada na academia para quem nunca teve graduação registrada
           coalesce(b.b_ultima + 1, b.b_entrada) as c_desde,
           (select count(*)::integer
              from public.presencas pr
              join public.aulas au on au.id = pr.aula_id
              join public.filiais fx on fx.id = au.filial_id
             where pr.aluno_id = b.uid
               and pr.presente
               and fx.academia_id = p_academia
               -- a folga de uma semana deixa o índice (aluno, data) descartar o
               -- histórico antigo sem perder check-in lançado depois ou antes da aula
               and pr.checkin_em >= coalesce(b.b_ultima + 1, b.b_entrada) - 7
               and au.data >= coalesce(b.b_ultima + 1, b.b_entrada))                 as c_checkins,
           (extract(year  from age(v_hoje, coalesce(b.b_ultima, b.b_entrada))) * 12
          + extract(month from age(v_hoje, coalesce(b.b_ultima, b.b_entrada))))::integer as c_meses,
           nx.prox_faixa as c_prox_faixa,
           nx.prox_grau  as c_prox_grau
      from base b
      left join lateral public.proxima_graduacao(b.b_faixa, b.b_graus, b.b_nasc) nx on true
  )
  select c.uid,
         c.b_nome,
         c.b_avatar,
         c.b_role,
         c.b_filial,
         c.b_filial_nome,
         c.b_faixa,
         c.b_graus,
         c.b_ultima,
         c.c_desde,
         c.c_checkins,
         c.c_meses,
         c.c_prox_faixa,
         c.c_prox_grau,
         t.t_tipo,
         t.t_req,
         t.t_feito,
         case
           when t.t_req is null then null
           when t.t_req = 0     then 100
           else least(100, (t.t_feito * 100) / t.t_req)
         end::integer,
         coalesce(t.t_req is not null and t.t_feito >= t.t_req, false)
    from calc c
    left join public.graduacao_matriz m
           on m.academia_id = p_academia
          and m.faixa = c.c_prox_faixa
          and m.grau  = c.c_prox_grau
    cross join lateral (
      select case when m.meses is not null then 'TEMPO'
                  when m.checkins is not null then 'CHECKINS' end        as t_tipo,
             coalesce(m.meses, m.checkins)                               as t_req,
             case when m.meses is not null then c.c_meses else c.c_checkins end as t_feito
    ) t
   order by coalesce(t.t_req is not null and t.t_feito >= t.t_req, false) desc,
            case when t.t_req > 0 then (t.t_feito * 100) / t.t_req end desc nulls last,
            c.b_nome;
end;
$$;

comment on function public.progresso_graduacao(uuid, uuid) is 'Progresso de cada integrante até o próximo passo da matriz de graduação: check-ins (ou meses, na preta) desde a última graduação.';

-- ---------------------------------------------------------------------------
-- Grava a matriz de graduação da academia inteira, de uma vez.
--
-- Substitui o que havia: o que vem vazio sai da matriz. Cada passo é validado
-- aqui — a faixa existe na matriz, o grau cabe na faixa, a branca não tem
-- entrada, e os graus da preta vão em meses (os demais, em check-ins).
-- É da direção da academia (a mesma de pode_gerir_academia).
-- ---------------------------------------------------------------------------
create or replace function public.salvar_matriz_graduacao(p_academia uuid, p_itens jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item jsonb;
  v_f    text;
  v_g    integer;
  v_c    integer;
  v_m    integer;
  v_n    integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'A matriz de graduação é da direção da academia.';
  end if;

  delete from public.graduacao_matriz where academia_id = p_academia;

  for v_item in select value from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb))
  loop
    v_f := v_item ->> 'faixa';
    v_g := (v_item ->> 'grau')::integer;
    v_c := nullif(v_item ->> 'checkins', '')::integer;
    v_m := nullif(v_item ->> 'meses', '')::integer;

    if v_f is null or v_g is null
       or v_f in ('CORAL_PRETA', 'CORAL_BRANCA', 'VERMELHA') then
      raise exception 'Passo fora da matriz de graduação: % %.', coalesce(v_f, '?'), coalesce(v_g::text, '?');
    end if;

    if v_g < 0 or v_g > public.max_graus(v_f::public.faixa) or (v_f = 'BRANCA' and v_g = 0) then
      raise exception 'A faixa % não tem o passo %.', lower(replace(v_f, '_', '/')), v_g;
    end if;

    if coalesce(v_c, 0) < 0 or coalesce(v_m, 0) < 0 then
      raise exception 'Os requisitos não podem ser negativos.';
    end if;

    -- os graus da preta são por tempo; o resto, por check-ins
    if v_f = 'PRETA' and v_g >= 1 then
      if v_m is null then continue; end if;
      v_c := null;
    else
      if v_c is null then continue; end if;
      v_m := null;
    end if;

    insert into public.graduacao_matriz (academia_id, faixa, grau, checkins, meses, atualizado_por)
    values (p_academia, v_f::public.faixa, v_g, v_c, v_m, auth.uid());

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

comment on function public.salvar_matriz_graduacao(uuid, jsonb) is 'Direção: grava a matriz de graduação inteira da academia, validando cada passo.';

-- ---------------------------------------------------------------------------
-- Graduação DECLARADA pela própria pessoa — só fora de academia.
--
-- Quem não participa de nenhuma academia não tem mestre para registrar a
-- faixa, e ainda assim treinou e é graduado. Ela mesma informa a faixa, os
-- graus e desde quando. Vira uma linha em graduacoes como outra qualquer (a
-- faixa do perfil continua sendo o espelho da mais recente), marcada pela
-- origem: sem academia e concedida pela própria pessoa. Assim, quando ela
-- entrar numa academia, a direção vê que aquela faixa foi declarada.
--
-- Dentro de uma academia, a graduação volta a ser da academia: as duas
-- funções recusam.
-- ---------------------------------------------------------------------------

-- Fora de academia: sem vínculo ativo e sem ser dono de nenhuma. Peça interna
-- (o execute sai de `authenticated` na seção 10) — a tela usa a lista de
-- academias que já carrega.
create or replace function public.fora_de_academia(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_user is not null
     and not exists (select 1 from public.academia_membros am
                      where am.user_id = p_user and am.status = 'ATIVO')
     and not exists (select 1 from public.academias a where a.dono_id = p_user);
$$;

create or replace function public.declarar_graduacao(
  p_faixa public.faixa,
  p_graus integer,
  p_data  date default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hoje date    := (now() at time zone 'America/Sao_Paulo')::date;
  v_data date    := coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date);
  v_g    integer := coalesce(p_graus, 0);
  v_id   uuid;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.fora_de_academia(auth.uid()) then
    raise exception 'Você participa de uma academia: a sua graduação é registrada por ela.';
  end if;
  if p_faixa is null then
    raise exception 'Escolha a faixa.';
  end if;
  if v_g < 0 or v_g > public.max_graus(p_faixa) then
    raise exception 'A faixa % vai até % grau(s).',
      lower(replace(p_faixa::text, '_', '/')), public.max_graus(p_faixa);
  end if;
  if v_data > v_hoje then
    raise exception 'A data da graduação não pode estar no futuro.';
  end if;

  insert into public.graduacoes (aluno_id, academia_id, faixa, graus, data, concedida_por, observacao)
  values (auth.uid(), null, p_faixa, v_g, v_data, auth.uid(), 'Declarada pela própria pessoa, fora de academia.')
  returning id into v_id;

  return v_id;
end;
$$;

comment on function public.declarar_graduacao(public.faixa, integer, date) is 'Fora de academia: a própria pessoa registra a faixa, os graus e desde quando.';

-- Corrigir um engano: só a graduação que a própria pessoa declarou, e só
-- enquanto ela continua fora de academia. A faixa do perfil volta para a
-- anterior sozinha (tg_graduacao_espelha_profile).
create or replace function public.excluir_graduacao_declarada(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.fora_de_academia(auth.uid()) then
    raise exception 'Você participa de uma academia: corrigir a graduação é com ela.';
  end if;

  delete from public.graduacoes
   where id = p_id
     and aluno_id = auth.uid()
     and academia_id is null
     and concedida_por = auth.uid();

  if not found then
    raise exception 'Só dá para remover uma graduação que você mesmo declarou.';
  end if;
  return true;
end;
$$;

comment on function public.excluir_graduacao_declarada(uuid) is 'Fora de academia: remove uma graduação que a própria pessoa declarou.';

-- ---------------------------------------------------------------------------
-- Dependentes do usuário logado.
--
-- `setof uuid` de propósito: nas policies de leitura ela entra como
-- `aluno_id in (select public.meus_dependentes())`, que o planejador resolve
-- UMA vez por consulta (InitPlan). A forma `sou_responsavel(aluno_id)` seria
-- uma chamada por LINHA — inviável em presencas.
-- ---------------------------------------------------------------------------
create or replace function public.meus_dependentes()
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.profiles where responsavel_id = auth.uid();
$$;

-- Versão para uma pessoa só, usada dentro das funções (não em policy de linha).
create or replace function public.sou_responsavel(p_perfil uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where id = p_perfil and responsavel_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- As academias de UMA PESSOA QUALQUER — não necessariamente a logada.
--
-- `minhas_academias()` responde por auth.uid(); esta responde por um perfil
-- informado, e é o que o check-in precisa: o aluno pode treinar em duas
-- academias, e o dependente pode estar numa academia diferente da do pai.
--
-- `profiles.academia_id` entra na união por compatibilidade: ele é só o
-- contexto padrão, mas quem foi aprovado antes de academia_membros existir
-- ainda pode não ter linha de vínculo.
-- ---------------------------------------------------------------------------
create or replace function public.academias_do_aluno(p_aluno uuid)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select am.academia_id
    from public.academia_membros am
   where am.user_id = p_aluno and am.status = 'ATIVO'
  union
  select p.academia_id
    from public.profiles p
   where p.id = p_aluno and p.academia_id is not null;
$$;

comment on function public.academias_do_aluno(uuid) is 'Academias em que a pessoa informada participa. A mesma pessoa pode treinar em várias.';

-- Eu mesmo ou um dependente meu? É a pergunta que autoriza agir em nome de
-- outra pessoa: check-in, solicitação de participação, leitura do histórico.
create or replace function public.posso_agir_por(p_perfil uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_perfil is not null
     and (p_perfil = auth.uid() or public.sou_responsavel(p_perfil));
$$;

comment on function public.posso_agir_por(uuid) is 'Verdadeiro para o próprio usuário e para os dependentes dele.';

-- Filial de um horário (helper para policies)
create or replace function public.filial_do_horario(p_horario uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select filial_id from public.horarios where id = p_horario;
$$;

-- Filial de uma aula (helper para policies)
create or replace function public.filial_da_aula(p_aula uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select filial_id from public.aulas where id = p_aula;
$$;

-- Duração de um horário, em minutos (base do planejamento)
create or replace function public.duracao_horario(p_horario uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select (extract(epoch from (hora_fim - hora_inicio)) / 60)::integer
    from public.horarios where id = p_horario;
$$;

-- Academia de um planejamento (helper para policies)
create or replace function public.academia_do_plano(p_plano uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select academia_id from public.planos_treino where id = p_plano;
$$;

-- O planejamento que vale para um horário numa data. Null quando o horário
-- está sem plano naquele dia — a aula acontece do mesmo jeito, só não gera
-- apuração de tempo por técnica.
create or replace function public.plano_do_horario(p_horario uuid, p_data date default current_date)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.id
    from public.plano_horarios ph
    join public.planos_treino p on p.id = ph.plano_id
   where ph.horario_id = p_horario
     and p.status = 'ATIVO'
     and p_data between p.data_inicio and p.data_fim
   order by p.data_inicio desc
   limit 1;
$$;

-- ---------------------------------------------------------------------------
-- A janela do check-in: da hora de início do treino até 24 horas depois.
--
-- Antes de o treino começar não há presença a marcar. Depois, quem treinou à
-- noite e só abre o aplicativo no dia seguinte ainda tem até o mesmo horário
-- para registrar — o treino das 19h de segunda aceita check-in das 19h de
-- segunda às 19h de terça. A regra mora aqui, num lugar só, e é usada tanto
-- pela lista de treinos quanto pelo check-in.
--
-- O relógio é o de Brasília, como o da grade: `now()` e `current_date` do
-- banco estão em UTC, e depois das 21h o "hoje" do servidor já seria amanhã.
-- ---------------------------------------------------------------------------
-- `stable`, nunca immutable: depende de now(), que muda a cada chamada (o
-- planejador não pode congelar o resultado num plano em cache).
create or replace function public.checkin_aberto(p_data date, p_hora time)
returns boolean
language sql
stable
as $$
  select p_data is not null
     and p_hora is not null
     and (now() at time zone 'America/Sao_Paulo') >= p_data + p_hora
     and (now() at time zone 'America/Sao_Paulo') <  p_data + p_hora + interval '24 hours';
$$;

comment on function public.checkin_aberto(date, time) is 'Verdadeiro enquanto o treino aceita check-in: da hora de início até 24 horas depois (horário de Brasília).';

-- Quem monta planejamento: a direção e quem dá aula, inclusive o instrutor.
create or replace function public.pode_planejar(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia)
         in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR');
end;
$$;

-- Já existe outro plano ocupando este horário no período?
-- Devolve o título do concorrente (para a mensagem de erro) ou null.
create or replace function public.plano_conflitante(
  p_plano   uuid,
  p_horario uuid,
  p_inicio  date,
  p_fim     date
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(btrim(p.titulo), ''), 'sem título')
    from public.plano_horarios ph
    join public.planos_treino p on p.id = ph.plano_id
   where ph.horario_id = p_horario
     and ph.plano_id is distinct from p_plano
     and daterange(p.data_inicio, p.data_fim, '[]') && daterange(p_inicio, p_fim, '[]')
   limit 1;
$$;

-- Quem mantém o acervo de técnicas da academia.
-- plpgsql: 'MESTRE_ADM' não pode ser avaliado direto numa policy (ver 02.1).
create or replace function public.pode_gerir_tecnicas(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR');
end;
$$;

-- ---------------------------------------------------------------------------
-- As academias do usuário, com o papel dele em cada uma.
--
-- É o que alimenta o seletor de academia da tela: sem isso o app não teria como
-- saber que a mesma pessoa é aluno numa e professor em outra.
-- ---------------------------------------------------------------------------
create or replace function public.minhas_academias_detalhe()
returns table (
  academia_id uuid,
  nome        text,
  logo_url    text,
  papel       public.user_role,
  filial_id   uuid,
  filial_nome text,
  -- vai junto para que toda tela saiba, sem uma consulta a mais, quais
  -- modalidades esta academia oferece (03.2.1)
  modalidades text[],
  -- assinatura do dono vencida além do prazo: a equipe só consulta (seção 18)
  so_consulta boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id,
    a.nome,
    a.logo_url,
    public.meu_papel(a.id),
    am.filial_id,
    f.nome,
    a.modalidades,
    a.id in (select public.minhas_academias_bloqueadas())
  from public.academias a
  left join public.academia_membros am
         on am.academia_id = a.id and am.user_id = auth.uid()
  left join public.filiais f on f.id = am.filial_id
  where a.status = 'ATIVO'
    and a.id in (select public.minhas_academias())
  order by a.nome;
$$;

-- Slug seguro a partir do nome
create or replace function public.gerar_slug(p_texto text)
returns text
language sql
immutable
as $$
  select trim(both '-' from
    regexp_replace(
      lower(extensions.unaccent(coalesce(p_texto, ''))),
      '[^a-z0-9]+', '-', 'g'
    )
  );
$$;

-- Provisiona o perfil no cadastro (sem confirmação de e-mail).
-- Todo cadastro nasce ALUNO. A única exceção é o PRIMEIRO usuário do sistema,
-- que é o gestor do aplicativo e recebe ADM. Perfis são promovidos depois:
-- o ADM promove mestres; cada mestre gerencia os perfis da sua academia.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role public.user_role := 'ALUNO';
begin
  if not exists (select 1 from public.profiles) then
    v_role := 'ADM';
  end if;

  insert into public.profiles (id, nome, email, telefone, role, faixa, status)
  values (
    new.id,
    coalesce(nullif(btrim(new.raw_user_meta_data ->> 'nome'), ''), split_part(coalesce(new.email,''), '@', 1)),
    new.email,
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'telefone','')), ''),
    v_role,
    case when v_role = 'ALUNO' then 'BRANCA'::public.faixa else null end,
    'ATIVO'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

-- Apagou a conta, apaga o perfil. Era o `on delete cascade` da FK para
-- auth.users, que caiu em 03.1.2 para o dependente poder existir sem login.
-- Os dependentes dele vão junto, por cascade de responsavel_id.
--
-- EXCEÇÃO: o perfil já ANONIMIZADO fica. Quem pediu a exclusão pela LGPD
-- (excluir_minha_conta, seção 12) já teve os dados pessoais apagados um
-- instante antes; o que resta da linha é a casca que sustenta o histórico
-- financeiro que a academia é obrigada a guardar (art. 16, I). Apagá-la aqui
-- levaria junto mensalidade paga e lançamento de caixa.
create or replace function public.tg_auth_user_removido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.profiles where id = old.id and anonimizado_em is null;
  return old;
end;
$$;

-- ---------------------------------------------------------------------------
-- Convite por LINK → solicitação → aprovação
-- ---------------------------------------------------------------------------

-- Dados que a página pública do link precisa mostrar. SECURITY DEFINER porque
-- quem abre o link ainda não pertence à academia e não passaria pela RLS.
-- Liberada também ao visitante (seção 10): a tela de cadastro aberta pelo link
-- mostra de qual academia é o convite antes de a pessoa ter conta.
create or replace function public.convite_link_info(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_l public.convite_links%rowtype;
  v_motivo text := null;
begin
  select * into v_l from public.convite_links where token = btrim(p_token);

  if not found then
    return json_build_object('valido', false, 'motivo', 'Link de convite inexistente.');
  end if;

  if v_l.status <> 'ATIVO' then
    v_motivo := 'Este link está inativo. Peça um novo à academia.';
  elsif v_l.expira_em is not null and v_l.expira_em <= now() then
    v_motivo := 'Este link expirou.';
  elsif v_l.max_usos is not null and v_l.usos >= v_l.max_usos then
    v_motivo := 'Este link atingiu o limite de usos.';
  end if;

  return json_build_object(
    'valido',      v_motivo is null,
    'motivo',      v_motivo,
    'academia_id', v_l.academia_id,
    'academia',    (select nome from public.academias where id = v_l.academia_id),
    'filial_id',   v_l.filial_id,
    'filial',      (select nome from public.filiais where id = v_l.filial_id),
    'titulo',      v_l.titulo,
    'role',        v_l.role
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Pedido de entrada na academia do link.
--
-- `p_aluno` é quem vai treinar. Sem ele, o próprio usuário. É assim que o pai
-- inscreve o filho: ele abre o link e escolhe o dependente — a solicitação vai
-- no nome da criança, e é a criança que entra na academia se for aprovada.
-- ---------------------------------------------------------------------------
create or replace function public.solicitar_participacao(
  p_token    text,
  p_mensagem text default null,
  p_aluno    uuid default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_aluno uuid := coalesce(p_aluno, auth.uid());
  v_l     public.convite_links%rowtype;
  v_s     public.solicitacoes%rowtype;
begin
  if v_uid is null then
    raise exception 'Entre na sua conta para solicitar participação.';
  end if;

  if not public.posso_agir_por(v_aluno) then
    raise exception 'Você solicita para você ou para um dependente seu.';
  end if;

  select * into v_l from public.convite_links where token = btrim(p_token);
  if not found then
    raise exception 'Link de convite inexistente.';
  end if;
  if v_l.status <> 'ATIVO' then
    raise exception 'Este link está inativo.';
  end if;
  if v_l.expira_em is not null and v_l.expira_em <= now() then
    raise exception 'Este link expirou.';
  end if;
  if v_l.max_usos is not null and v_l.usos >= v_l.max_usos then
    raise exception 'Este link atingiu o limite de usos.';
  end if;

  -- Quem já é membro ativo não abre pedido de novo (nem gasta um uso do
  -- link): entrou por outro caminho — cadastro direto, outro link — e o
  -- pedido ficaria pendente para sempre na tela da academia.
  if exists (select 1 from public.academia_membros am
              where am.academia_id = v_l.academia_id
                and am.user_id = v_aluno
                and am.status = 'ATIVO') then
    return json_build_object('status', 'APROVADA', 'ja_existia', true,
                             'academia', (select nome from public.academias where id = v_l.academia_id));
  end if;

  select * into v_s
    from public.solicitacoes
   where academia_id = v_l.academia_id and user_id = v_aluno;

  if found and v_s.status = 'PENDENTE' then
    return json_build_object('status', 'PENDENTE', 'ja_existia', true,
                             'academia', (select nome from public.academias where id = v_l.academia_id));
  end if;
  if found and v_s.status = 'APROVADA' then
    return json_build_object('status', 'APROVADA', 'ja_existia', true,
                             'academia', (select nome from public.academias where id = v_l.academia_id));
  end if;

  insert into public.solicitacoes (academia_id, filial_id, user_id, link_id, role, mensagem, status)
  values (v_l.academia_id, v_l.filial_id, v_aluno, v_l.id, v_l.role, nullif(btrim(p_mensagem), ''), 'PENDENTE')
  on conflict (academia_id, user_id) do update
    set filial_id    = excluded.filial_id,
        link_id      = excluded.link_id,
        role         = excluded.role,
        mensagem     = excluded.mensagem,
        status       = 'PENDENTE',
        decidido_por = null,
        decidido_em  = null,
        motivo       = null,
        updated_at   = now();

  update public.convite_links set usos = usos + 1 where id = v_l.id;

  return json_build_object('status', 'PENDENTE', 'ja_existia', false,
                           'academia', (select nome from public.academias where id = v_l.academia_id));
end;
$$;

-- Aprova ou recusa solicitações — uma ou várias de uma vez.
-- Aprovar vincula o usuário à academia, define a filial principal (se ele
-- ainda não tiver uma) e cria o vínculo de membro na unidade.
create or replace function public.decidir_solicitacoes(
  p_ids     uuid[],
  p_aprovar boolean,
  p_motivo  text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_s     public.solicitacoes%rowtype;
  v_role  public.user_role;
  v_total integer := 0;
begin
  if v_uid is null then
    raise exception 'Autentique-se.';
  end if;

  for v_s in
    select * from public.solicitacoes where id = any(p_ids) and status = 'PENDENTE'
  loop
    -- quem decide precisa mandar na academia ou na filial de destino
    if not (
      public.pode_gerir_academia(v_s.academia_id)
      or (v_s.filial_id is not null and public.pode_gerir_filial(v_s.filial_id))
    ) then
      raise exception 'Sem permissão para decidir a solicitação %', v_s.id;
    end if;

    if p_aprovar then
      select role into v_role from public.profiles where id = v_s.user_id;

      -- O vínculo com a academia é o que vale: a pessoa pode já participar de
      -- outras, e entrar aqui não desfaz nenhuma delas.
      insert into public.academia_membros (academia_id, user_id, role, filial_id, status)
      values (v_s.academia_id, v_s.user_id, v_s.role, v_s.filial_id, 'ATIVO')
      on conflict (academia_id, user_id)
        do update set role = excluded.role,
                      filial_id = coalesce(public.academia_membros.filial_id, excluded.filial_id),
                      status = 'ATIVO',
                      updated_at = now();

      -- profiles guarda só o contexto padrão (a última academia aprovada)
      perform set_config('gjiu.bypass_perfil', 'on', true);

      update public.profiles
         set academia_id = coalesce(academia_id, v_s.academia_id),
             filial_id   = coalesce(filial_id, v_s.filial_id),
             role        = case when v_role = 'ADM' then 'ADM' else v_s.role end,
             faixa       = case when v_s.role = 'ALUNO' then coalesce(faixa, 'BRANCA') else faixa end
       where id = v_s.user_id;

      perform set_config('gjiu.bypass_perfil', 'off', true);

      if v_s.filial_id is not null then
        insert into public.membros (filial_id, user_id, role)
        values (v_s.filial_id, v_s.user_id, v_s.role)
        on conflict (filial_id, user_id)
          do update set role = excluded.role, status = 'ATIVO';
      end if;
    end if;

    update public.solicitacoes
       set status       = case when p_aprovar then 'APROVADA' else 'RECUSADA' end::public.status_solicitacao,
           decidido_por = v_uid,
           decidido_em  = now(),
           motivo       = nullif(btrim(p_motivo), ''),
           updated_at   = now()
     where id = v_s.id;

    v_total := v_total + 1;
  end loop;

  return v_total;
end;
$$;

-- ---------------------------------------------------------------------------
-- Remover alguém da academia — da direção.
--
-- Não basta apagar a linha de academia_membros. Sobrariam:
--   * o vínculo de unidade (membros), que continua abrindo a grade e o
--     check-in daquela filial;
--   * o contexto padrão do perfil (academia_id/filial_id) apontando para cá —
--     academias_do_aluno ainda contaria esta academia;
--   * a solicitação APROVADA, que faria o link de convite responder "você já
--     participa" se a pessoa quisesse voltar.
-- Tudo isso sai junto, numa transação só.
--
-- O HISTÓRICO fica: presenças, graduações e mensalidades continuam
-- registrados, e voltam a aparecer se a pessoa retornar.
--
-- Limites: o dono não sai por aqui (a academia ficaria sem dono), ninguém se
-- remove por esta função, e o Mestre não remove um Mestre ADM — a mesma
-- hierarquia de tg_protege_membro. Comparações por texto, pela nota de 02.1.
-- ---------------------------------------------------------------------------
create or replace function public.remover_da_academia(p_membro uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_m     public.academia_membros%rowtype;
  v_papel text;
  v_outra uuid;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_m from public.academia_membros where id = p_membro;
  if not found then
    raise exception 'Integrante não encontrado.';
  end if;

  if not public.pode_gerir_academia(v_m.academia_id) then
    raise exception 'Remover integrantes é da direção da academia.';
  end if;
  if v_m.user_id = auth.uid() then
    raise exception 'Você não remove a si mesmo por aqui.';
  end if;
  if exists (select 1 from public.academias
              where id = v_m.academia_id and dono_id = v_m.user_id) then
    raise exception 'O dono da academia não pode ser removido.';
  end if;

  v_papel := public.meu_papel(v_m.academia_id)::text;
  if v_m.role::text in ('MESTRE_ADM', 'ADM') and v_papel not in ('ADM', 'MESTRE_ADM') then
    raise exception 'Somente o dono da rede remove um Mestre ADM.';
  end if;

  -- os vínculos de unidade desta academia
  delete from public.membros m
   using public.filiais f
   where f.id = m.filial_id
     and f.academia_id = v_m.academia_id
     and m.user_id = v_m.user_id;

  delete from public.academia_membros where id = v_m.id;

  -- o pedido aprovado deixa de valer: pelo link, a pessoa pode pedir de novo
  update public.solicitacoes
     set status       = 'CANCELADA',
         motivo       = 'Removido da academia.',
         decidido_por = auth.uid(),
         decidido_em  = now(),
         updated_at   = now()
   where academia_id = v_m.academia_id
     and user_id = v_m.user_id
     and status in ('PENDENTE', 'APROVADA');

  -- o contexto padrão passa para outra academia ativa da pessoa, ou fica vazio
  select am.academia_id into v_outra
    from public.academia_membros am
   where am.user_id = v_m.user_id and am.status = 'ATIVO'
   order by am.updated_at desc
   limit 1;

  perform set_config('gjiu.bypass_perfil', 'on', true);

  update public.profiles p
     set academia_id = case when p.academia_id = v_m.academia_id then v_outra else p.academia_id end,
         filial_id   = case
                         when p.filial_id in (select f.id from public.filiais f
                                               where f.academia_id = v_m.academia_id)
                           then (select am.filial_id from public.academia_membros am
                                  where am.user_id = v_m.user_id and am.academia_id = v_outra)
                         else p.filial_id
                       end
   where p.id = v_m.user_id;

  perform set_config('gjiu.bypass_perfil', 'off', true);

  return true;
end;
$$;

comment on function public.remover_da_academia(uuid) is 'Direção: tira a pessoa da academia (vínculo, unidades, contexto do perfil e convite aprovado), mantendo o histórico.';

-- ---------------------------------------------------------------------------
-- A unidade do vínculo espelha no contexto padrão do perfil.
--
-- Quem lota o aluno numa unidade é a DIREÇÃO, e ela escreve em
-- academia_membros — não em profiles, que é dado pessoal e recusa a escrita
-- dela. Este trigger mantém `profiles.filial_id` de acordo, que é o que
-- `minha_filial()` e o check-in usam como "sua unidade".
--
-- Participando de várias academias, o padrão é o do vínculo alterado por
-- último. É o sentido do campo: contexto, não verdade absoluta.
-- ---------------------------------------------------------------------------
create or replace function public.tg_membro_espelha_filial()
returns trigger
language plpgsql
security definer
set search_path = public
as $x$
begin
  if new.filial_id is not null then
    update public.profiles
       set filial_id = new.filial_id
     where id = new.user_id
       and filial_id is distinct from new.filial_id;

  -- Tirou a lotação: o contexto do perfil só é limpo se ele apontava PARA
  -- ESTA unidade. Quem participa de duas academias não pode perder a unidade
  -- de uma porque a outra foi esvaziada.
  elsif tg_op = 'UPDATE' and old.filial_id is not null then
    update public.profiles
       set filial_id = null
     where id = new.user_id
       and filial_id = old.filial_id;
  end if;

  return null;
end;
$x$;

-- Bloqueia auto-promoção de papel / troca de academia por usuário comum.
-- ADM é exclusivo do gestor do aplicativo: só quem já é ADM concede ADM.
create or replace function public.tg_protege_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(current_setting('gjiu.bypass_perfil', true), 'off') = 'on' then
    return new;
  end if;

  if public.is_adm() then
    return new;
  end if;

  if new.role = 'ADM' and old.role is distinct from 'ADM' then
    new.role := old.role;
  end if;

  -- A unidade é atribuída pela DIREÇÃO da academia, não escolhida por quem
  -- treina: mexer nela aqui, sem mandar na filial de destino, é revertido em
  -- silêncio — o resto do que a pessoa salvou (nome, telefone) continua valendo.
  if new.filial_id is distinct from old.filial_id
     and not public.pode_gerir_filial(coalesce(new.filial_id, old.filial_id)) then
    new.filial_id := old.filial_id;
  end if;

  if new.role is distinct from old.role
     or new.academia_id is distinct from old.academia_id then
    if not (public.pode_gerir_academia(coalesce(new.academia_id, old.academia_id))) then
      new.role        := old.role;
      new.academia_id := old.academia_id;
    end if;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quem pode conceder qual papel DENTRO da academia.
--
-- O Mestre ADM gerencia o perfil de quem participa da academia dele: mesmo
-- quem entrou como aluno pode ser promovido a instrutor, professor ou mestre.
-- O que ele NÃO faz é criar um ADM (papel do gestor do sistema), e o MESTRE
-- não promove ninguém a Mestre ADM — isso é do dono da rede.
-- ---------------------------------------------------------------------------
create or replace function public.tg_protege_membro()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_papel public.user_role;
begin
  -- sem usuário logado é migração ou rotina server-side (service_role)
  if auth.uid() is null or public.is_adm() then
    return new;
  end if;

  v_papel := public.meu_papel(new.academia_id);

  if v_papel not in ('MESTRE_ADM','MESTRE','PROFESSOR') then
    raise exception 'Só a direção da academia altera os vínculos dela.';
  end if;

  if new.role = 'ADM' then
    raise exception 'O perfil ADM é do gestor do sistema e não pode ser concedido aqui.';
  end if;

  if new.role = 'MESTRE_ADM' and v_papel <> 'MESTRE_ADM' then
    raise exception 'Somente o dono da rede concede o perfil Mestre ADM.';
  end if;

  -- o professor aprova entrada de aluno; promover é da direção
  if v_papel = 'PROFESSOR' and new.role <> 'ALUNO' then
    raise exception 'O professor pode vincular alunos; promover perfis é do mestre.';
  end if;

  return new;
end;
$$;

-- Preenche slug da academia e garante unicidade
create or replace function public.tg_academia_slug()
returns trigger
language plpgsql
as $$
declare
  v_base text;
  v_slug text;
  v_i    integer := 1;
begin
  v_base := nullif(public.gerar_slug(coalesce(new.slug, new.nome)), '');
  if v_base is null then
    v_base := 'academia';
  end if;

  v_slug := v_base;
  while exists (select 1 from public.academias a where a.slug = v_slug and a.id is distinct from new.id) loop
    v_i := v_i + 1;
    v_slug := v_base || '-' || v_i;
  end loop;

  new.slug := v_slug;
  return new;
end;
$$;

-- Ao criar academia, vincula o criador como dono/MESTRE e cria a matriz
create or replace function public.tg_academia_pos_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_filial uuid;
begin
  -- quem cria a academia é dono DELA (pode ser aluno em outra, sem problema)
  if new.dono_id is not null then
    insert into public.academia_membros (academia_id, user_id, role)
    values (new.id, new.dono_id, 'MESTRE_ADM')
    on conflict (academia_id, user_id)
      do update set role = 'MESTRE_ADM', status = 'ATIVO';

    update public.profiles
       set academia_id = coalesce(academia_id, new.id),
           role        = case when role in ('ALUNO','INSTRUTOR','PROFESSOR','MESTRE')
                              then 'MESTRE_ADM'::public.user_role
                              else role end
     where id = new.dono_id;
  end if;

  insert into public.filiais (academia_id, nome, is_matriz, responsavel_id, status)
  values (new.id, 'Matriz', true, new.dono_id, 'ATIVO')
  on conflict (academia_id, nome) do nothing
  returning id into v_filial;

  if v_filial is not null and new.dono_id is not null then
    update public.profiles set filial_id = coalesce(filial_id, v_filial) where id = new.dono_id;

    update public.academia_membros set filial_id = coalesce(filial_id, v_filial)
     where academia_id = new.id and user_id = new.dono_id;

    insert into public.membros (filial_id, user_id, role)
    values (v_filial, new.dono_id, 'MESTRE_ADM')
    on conflict (filial_id, user_id) do nothing;
  end if;

  return new;
end;
$$;

-- Garante uma única matriz por academia
create or replace function public.tg_filial_unica_matriz()
returns trigger
language plpgsql
as $$
begin
  if new.is_matriz then
    update public.filiais
       set is_matriz = false
     where academia_id = new.academia_id
       and id is distinct from new.id
       and is_matriz;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- A faixa do perfil é sempre a da graduação mais recente.
--
-- Recalcula do zero em vez de copiar a linha que acabou de entrar. É o que
-- mantém o espelho correto quando a direção CORRIGE ou EXCLUI uma graduação:
-- apagando a mais recente, o aluno volta para a anterior sozinho; e sem
-- nenhuma sobrando, ele fica sem faixa registrada.
-- ---------------------------------------------------------------------------
create or replace function public.tg_graduacao_espelha_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aluno uuid;
  v_g     public.graduacoes%rowtype;
begin
  -- no DELETE só existe OLD; no INSERT/UPDATE, NEW
  if tg_op = 'DELETE' then
    v_aluno := old.aluno_id;
  else
    v_aluno := new.aluno_id;
  end if;

  select * into v_g
    from public.graduacoes
   where aluno_id = v_aluno
   order by data desc, created_at desc
   limit 1;

  update public.profiles
     set faixa = v_g.faixa,                 -- nulo quando não sobrou nenhuma
         graus = coalesce(v_g.graus, 0)
   where id = v_aluno;

  -- se o aluno mudou de dono numa correção, o perfil antigo também recalcula
  if tg_op = 'UPDATE' and old.aluno_id is distinct from new.aluno_id then
    select * into v_g
      from public.graduacoes
     where aluno_id = old.aluno_id
     order by data desc, created_at desc
     limit 1;

    update public.profiles
       set faixa = v_g.faixa,
           graus = coalesce(v_g.graus, 0)
     where id = old.aluno_id;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Item do planejamento: coerência e encaixe nos horários.
--
-- Roda DEPOIS da gravação e olha o total do plano — o que interessa é o estado
-- final. Como todo minuto é positivo, checar a soma a cada linha equivale a
-- checar o total, e o erro aponta a linha que estourou.
--
-- Com vários horários ligados ao mesmo plano, o teto é o MENOR deles: o treino
-- precisa caber no horário mais curto em que será aplicado.
-- ---------------------------------------------------------------------------
create or replace function public.tg_plano_item_valido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plano public.planos_treino%rowtype;
  v_tec   public.tecnicas%rowtype;
  v_dur   integer;
  v_total integer;
begin
  select * into v_plano from public.planos_treino where id = new.plano_id;
  if not found then
    raise exception 'Planejamento % não encontrado.', new.plano_id;
  end if;

  if new.tecnica_id is not null then
    select * into v_tec from public.tecnicas where id = new.tecnica_id;

    if v_tec.academia_id is distinct from v_plano.academia_id then
      raise exception 'A técnica escolhida pertence a outra academia.';
    end if;

    if v_tec.etapa is distinct from new.etapa then
      raise exception 'A técnica "%" é da etapa %, e foi colocada em %.',
        v_tec.nome, v_tec.etapa, coalesce(new.etapa::text, 'descanso');
    end if;
  end if;

  select min(public.duracao_horario(ph.horario_id)) into v_dur
    from public.plano_horarios ph where ph.plano_id = new.plano_id;

  select coalesce(sum(minutos), 0) into v_total
    from public.plano_itens where plano_id = new.plano_id;

  if v_dur is not null and v_total > v_dur then
    raise exception 'O planejamento soma % min e o treino mais curto tem % min. Reduza os tempos.',
      v_total, v_dur;
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ligar um horário a um plano: o horário precisa estar livre no período e
-- comportar o tempo já planejado.
--
-- A exclusividade é verificada aqui, e não por constraint de exclusão, para
-- que a mensagem diga QUAL plano está ocupando o horário.
-- ---------------------------------------------------------------------------
create or replace function public.tg_plano_horario_valido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plano  public.planos_treino%rowtype;
  v_rival  text;
  v_dur    integer;
  v_total  integer;
begin
  select * into v_plano from public.planos_treino where id = new.plano_id;
  if not found then
    raise exception 'Planejamento % não encontrado.', new.plano_id;
  end if;

  v_rival := public.plano_conflitante(new.plano_id, new.horario_id, v_plano.data_inicio, v_plano.data_fim);
  if v_rival is not null then
    raise exception 'Este horário já está com o planejamento "%" no período escolhido.', v_rival;
  end if;

  v_dur := public.duracao_horario(new.horario_id);

  select coalesce(sum(minutos), 0) into v_total
    from public.plano_itens where plano_id = new.plano_id;

  if v_dur is not null and v_total > v_dur then
    raise exception 'O planejamento soma % min e este horário tem só % min.', v_total, v_dur;
  end if;

  return new;
end;
$$;

-- Mudar o período do plano pode criar conflito nos horários já ligados a ele.
create or replace function public.tg_plano_periodo_livre()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_h     record;
  v_rival text;
begin
  if new.data_inicio = old.data_inicio and new.data_fim = old.data_fim then
    return new;
  end if;

  for v_h in select horario_id from public.plano_horarios where plano_id = new.id loop
    v_rival := public.plano_conflitante(new.id, v_h.horario_id, new.data_inicio, new.data_fim);
    if v_rival is not null then
      raise exception 'O novo período choca com o planejamento "%" em um dos horários.', v_rival;
    end if;
  end loop;

  return new;
end;
$$;

-- Marca mensalidade como PAGA/ATRASADA conforme datas
create or replace function public.tg_mensalidade_status()
returns trigger
language plpgsql
as $$
begin
  if new.pago_em is not null then
    new.status := 'PAGA';
    new.valor_pago := coalesce(new.valor_pago, new.valor);
  elsif new.status not in ('CANCELADA','ISENTA') then
    new.status := case when new.vencimento < current_date then 'ATRASADA'::public.status_mensalidade
                       else 'PENDENTE'::public.status_mensalidade end;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- O que o aluno paga: o plano, menos a bolsa (em %), menos o desconto (em R$).
-- Num lugar só, porque três caminhos precisam do mesmo número — gerar as
-- mensalidades, marcar um mês no controle e projetar o faturamento.
-- ---------------------------------------------------------------------------
create or replace function public.valor_do_contrato(
  p_valor    numeric,
  p_desconto numeric,
  p_bolsa    integer
)
returns numeric
language sql
immutable
as $$
  select greatest(
           round(coalesce(p_valor, 0)
                 * (100 - least(greatest(coalesce(p_bolsa, 0), 0), 100)) / 100.0, 2)
           - coalesce(p_desconto, 0),
           0);
$$;

comment on function public.valor_do_contrato(numeric, numeric, integer) is 'Valor cobrado do aluno: o plano menos a bolsa (%) e menos o desconto (R$).';

-- Gera as mensalidades de um contrato para N competências à frente
create or replace function public.gerar_mensalidades(p_contrato uuid, p_meses integer default 1)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_contrato public.contratos%rowtype;
  v_valor    numeric(10,2);
  v_comp     date;
  v_i        integer;
  v_total    integer := 0;
begin
  select * into v_contrato from public.contratos where id = p_contrato;
  if not found then
    raise exception 'Contrato % não encontrado', p_contrato;
  end if;

  if not public.pode_gerir_filial(v_contrato.filial_id) then
    raise exception 'Sem permissão para gerar mensalidades desta filial';
  end if;

  select public.valor_do_contrato(p.valor, v_contrato.desconto, v_contrato.bolsa_percentual) into v_valor
    from public.planos p where p.id = v_contrato.plano_id;

  for v_i in 0 .. greatest(p_meses, 1) - 1 loop
    v_comp := date_trunc('month', current_date)::date + (v_i || ' month')::interval;

    insert into public.mensalidades (contrato_id, aluno_id, filial_id, competencia, valor, vencimento)
    values (
      v_contrato.id,
      v_contrato.aluno_id,
      v_contrato.filial_id,
      v_comp,
      v_valor,
      v_comp + (v_contrato.dia_vencimento - 1)
    )
    on conflict (aluno_id, competencia, contrato_id) do nothing;

    if found then
      v_total := v_total + 1;
    end if;
  end loop;

  return v_total;
end;
$$;

-- Abre (ou reaproveita) a aula de um horário numa data e devolve o id
create or replace function public.abrir_aula(p_horario uuid, p_data date default current_date)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_horario public.horarios%rowtype;
  v_aula    uuid;
begin
  select * into v_horario from public.horarios where id = p_horario;
  if not found then
    raise exception 'Horário % não encontrado', p_horario;
  end if;

  if not public.pode_lancar_presenca(v_horario.filial_id) then
    raise exception 'Sem permissão para abrir aula nesta filial';
  end if;

  -- a modalidade entra na busca: no mesmo dia, na mesma unidade e na mesma
  -- hora podem existir DUAS aulas (Judô e Jiu-Jitsu), e sem ela a segunda
  -- reaproveitaria a linha da primeira
  select id into v_aula
    from public.aulas
   where filial_id = v_horario.filial_id
     and data = p_data
     and hora_inicio = v_horario.hora_inicio
     and modalidade = v_horario.modalidade
   limit 1;

  if v_aula is null then
    insert into public.aulas (
      filial_id, horario_id, data, hora_inicio, hora_fim, titulo, instrutor_id, status, created_by, plano_id,
      modalidade
    )
    values (
      v_horario.filial_id, v_horario.id, p_data, v_horario.hora_inicio, v_horario.hora_fim,
      case v_horario.tipo when 'KIMONO' then 'Kimono' else 'No-Gi' end,
      coalesce(
        (select hp.professor_id from public.horario_professores hp
          where hp.horario_id = v_horario.id
          order by hp.principal desc limit 1),
        auth.uid()
      ),
      'REALIZADA', auth.uid(),
      public.plano_do_horario(v_horario.id, p_data),
      v_horario.modalidade
    )
    returning id into v_aula;
  else
    -- aula aberta antes de o planejamento existir: o vínculo é preenchido
    -- agora, para que as presenças gerem apuração de tempo
    update public.aulas
       set plano_id = public.plano_do_horario(v_horario.id, p_data)
     where id = v_aula and plano_id is null;
  end if;

  return v_aula;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ninguém treina em dois lugares ao mesmo tempo.
--
-- No mesmo dia o aluno pode marcar quantos treinos quiser — de manhã e à
-- noite, em unidades diferentes, em academias diferentes. O que não existe é
-- presença em horários que se SOBREPÕEM: são duas aulas acontecendo juntas.
--
-- A verificação é por intervalo (`overlaps`), não por hora de início: 19h–20h
-- e 19h30–20h30 são horários diferentes e ainda assim impossíveis. Treinos
-- encostados (19h–20h e 20h–21h) passam, que é o certo — `overlaps` não conta
-- o instante final como sobreposição.
--
-- Mora num trigger, e não dentro do check-in, para valer em todo caminho de
-- gravação: o aluno pelo aplicativo, a equipe corrigindo, uma carga manual.
-- ---------------------------------------------------------------------------
create or replace function public.tg_presenca_sem_choque()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_au    public.aulas%rowtype;
  v_choque record;
  v_nome  text;
begin
  -- falta registrada não ocupa horário nenhum
  if not new.presente then
    return new;
  end if;

  select * into v_au from public.aulas where id = new.aula_id;
  if not found or v_au.hora_inicio is null then
    return new;
  end if;

  select au.hora_inicio, au.hora_fim, f.nome as filial
    into v_choque
    from public.presencas p
    join public.aulas  au on au.id = p.aula_id
    join public.filiais f on f.id  = au.filial_id
   where p.aluno_id = new.aluno_id
     and p.presente
     and p.id  is distinct from new.id
     and au.id is distinct from v_au.id
     and au.data = v_au.data
     and au.hora_inicio is not null
     and (au.hora_inicio,   coalesce(au.hora_fim,   au.hora_inicio   + interval '1 hour'))
         overlaps
         (v_au.hora_inicio, coalesce(v_au.hora_fim, v_au.hora_inicio + interval '1 hour'))
   limit 1;

  if found then
    select nome into v_nome from public.profiles where id = new.aluno_id;

    -- a hora sai por corte de texto ('19:00:00' → '19:00'): to_char não tem
    -- sobrecarga para `time`, e resolver por cast implícito é pedir surpresa
    raise exception '% já tem presença em % das % às % (%). Não dá para treinar em dois horários que se sobrepõem — no mesmo dia, só em horários diferentes.',
      coalesce(nullif(btrim(v_nome), ''), 'Este aluno'),
      to_char(v_au.data, 'DD/MM'),
      substring(v_choque.hora_inicio::text, 1, 5),
      substring(coalesce(v_choque.hora_fim, v_choque.hora_inicio)::text, 1, 5),
      v_choque.filial;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Aprova (ou devolve para pendente) as presenças informadas.
--
-- Em lote de propósito: o professor confere a turma inteira de uma vez, que é
-- como a conferência acontece de verdade — aula por aula, no fim do treino.
--
-- SECURITY DEFINER, com a permissão verificada aqui dentro, unidade por
-- unidade: uma lista pode misturar aulas de filiais diferentes, e cada uma
-- precisa passar pelo seu próprio crivo.
-- ---------------------------------------------------------------------------
create or replace function public.aprovar_presencas(
  p_ids     uuid[],
  p_aprovar boolean default true
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_p     record;
  v_total integer := 0;
begin
  if v_uid is null then
    raise exception 'Autentique-se.';
  end if;

  for v_p in
    select p.id, au.filial_id
      from public.presencas p
      join public.aulas au on au.id = p.aula_id
     where p.id = any(p_ids)
  loop
    if not public.pode_aprovar_presenca(v_p.filial_id) then
      raise exception 'Sem permissão para aprovar presenças desta unidade.';
    end if;

    update public.presencas
       set aprovada_em  = case when p_aprovar then now() else null end,
           aprovada_por = case when p_aprovar then v_uid else null end
     where id = v_p.id;

    v_total := v_total + 1;
  end loop;

  return v_total;
end;
$$;

comment on function public.aprovar_presencas(uuid[], boolean) is 'Aprova em lote as presenças conferidas. Com p_aprovar = false, devolve para pendente.';

-- ---------------------------------------------------------------------------
-- Presença pela catraca
--
-- O AGENTE (service_role) chama registrar_passagem_catraca a cada passagem nova.
-- A função registra a passagem (idempotente pelo id do evento no equipamento) e,
-- se ela cair na janela de 30 min antes/depois do início de uma aula da filial,
-- já cria a presença pendente naquela aula. Fora da janela, fica PENDENTE para o
-- professor escolher a aula com resolver_passagem_catraca.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_passagem_catraca(
  p_catraca      uuid,
  p_aluno        uuid,
  p_quando       timestamptz,
  p_device_event bigint default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cat   public.catracas%rowtype;
  v_local timestamptz;
  v_data  date;
  v_hora  time;
  v_dow   smallint;
  v_h     public.horarios%rowtype;
  v_aula  uuid;
  v_pres  uuid;
  v_pass  uuid;
begin
  select * into v_cat from public.catracas where id = p_catraca;
  if not found then raise exception 'Catraca não encontrada.'; end if;

  -- a integração só vale para membros ativos da academia DESTA catraca
  if not exists (
    select 1 from public.academia_membros am
     where am.user_id = p_aluno
       and am.academia_id = v_cat.academia_id
       and am.status = 'ATIVO'
  ) then
    return null;
  end if;

  v_local := p_quando at time zone 'America/Sao_Paulo';
  v_data  := v_local::date;
  v_hora  := v_local::time;
  v_dow   := extract(dow from v_local)::smallint;

  -- uma linha por passagem; evento repetido (mesmo id do aparelho) não duplica
  insert into public.catraca_passagens
    (catraca_id, academia_id, filial_id, aluno_id, quando, device_event_id)
  values
    (p_catraca, v_cat.academia_id, v_cat.filial_id, p_aluno, p_quando, p_device_event)
  on conflict (catraca_id, device_event_id) do nothing
  returning id into v_pass;

  if v_pass is null then return null; end if;  -- já tínhamos esse evento

  -- aula na janela de 30 min antes/depois do início, na filial da catraca;
  -- havendo mais de uma, a de início mais próximo da passagem
  if v_cat.filial_id is not null then
    select * into v_h
      from public.horarios
     where filial_id  = v_cat.filial_id
       and dia_semana = v_dow
       and status     = 'ATIVO'
       and v_hora between (hora_inicio - interval '30 minutes')
                      and (hora_inicio + interval '30 minutes')
     order by abs(extract(epoch from (v_hora - hora_inicio)))
     limit 1;
  end if;

  -- caiu na janela: resolve/abre a aula e cria a presença pendente
  if v_h.id is not null then
    select id into v_aula
      from public.aulas
     where filial_id = v_cat.filial_id and data = v_data
       and hora_inicio = v_h.hora_inicio and modalidade = v_h.modalidade
     limit 1;

    if v_aula is null then
      insert into public.aulas
        (filial_id, horario_id, data, hora_inicio, hora_fim, titulo, status, created_by, plano_id, modalidade)
      values
        (v_cat.filial_id, v_h.id, v_data, v_h.hora_inicio, v_h.hora_fim,
         case v_h.tipo when 'KIMONO' then 'Kimono' else 'No-Gi' end,
         'REALIZADA', v_cat.created_by, public.plano_do_horario(v_h.id, v_data), v_h.modalidade)
      returning id into v_aula;
    end if;

    -- não mexe em presença já aprovada; não duplica
    select id into v_pres
      from public.presencas where aula_id = v_aula and aluno_id = p_aluno;
    if v_pres is null then
      insert into public.presencas (aula_id, aluno_id, presente, registrado_por)
      values (v_aula, p_aluno, true, v_cat.created_by)
      returning id into v_pres;
    end if;

    update public.catraca_passagens
       set aula_id = v_aula, presenca_id = v_pres, status = 'RESOLVIDA', updated_at = now()
     where id = v_pass;
  end if;

  return v_pass;
end;
$$;

comment on function public.registrar_passagem_catraca(uuid, uuid, timestamptz, bigint) is 'Chamada pelo agente a cada passagem. Registra a passagem e, se cair na janela de 30 min de uma aula, já cria a presença pendente.';

-- O professor escolhe a AULA (pelo horário da grade) de uma passagem pendente
-- que caiu fora da janela; a aula é aberta se ainda não existir, e a passagem
-- vira presença pendente de aprovação na tela normal de presenças.
create or replace function public.resolver_passagem_catraca(
  p_passagem uuid,
  p_horario  uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_pass public.catraca_passagens%rowtype;
  v_h    public.horarios%rowtype;
  v_data date;
  v_aula uuid;
  v_pres uuid;
begin
  if v_uid is null then raise exception 'Autentique-se.'; end if;

  select * into v_pass from public.catraca_passagens where id = p_passagem;
  if not found then raise exception 'Passagem não encontrada.'; end if;
  if v_pass.status <> 'PENDENTE' then
    raise exception 'Esta passagem já foi resolvida.';
  end if;

  select * into v_h from public.horarios where id = p_horario;
  if not found then raise exception 'Horário não encontrado.'; end if;

  if not public.pode_lancar_presenca(v_h.filial_id) then
    raise exception 'Você não pode lançar presença nesta unidade.';
  end if;

  v_data := (v_pass.quando at time zone 'America/Sao_Paulo')::date;

  -- resolve/abre a aula daquele horário no dia da passagem
  select id into v_aula
    from public.aulas
   where filial_id = v_h.filial_id and data = v_data
     and hora_inicio = v_h.hora_inicio and modalidade = v_h.modalidade
   limit 1;

  if v_aula is null then
    insert into public.aulas
      (filial_id, horario_id, data, hora_inicio, hora_fim, titulo, status, created_by, plano_id, modalidade)
    values
      (v_h.filial_id, v_h.id, v_data, v_h.hora_inicio, v_h.hora_fim,
       case v_h.tipo when 'KIMONO' then 'Kimono' else 'No-Gi' end,
       'REALIZADA', v_uid, public.plano_do_horario(v_h.id, v_data), v_h.modalidade)
    returning id into v_aula;
  end if;

  select id into v_pres
    from public.presencas where aula_id = v_aula and aluno_id = v_pass.aluno_id;
  if v_pres is null then
    insert into public.presencas (aula_id, aluno_id, presente, registrado_por)
    values (v_aula, v_pass.aluno_id, true, v_uid)
    returning id into v_pres;
  end if;

  update public.catraca_passagens
     set aula_id = v_aula, presenca_id = v_pres, status = 'RESOLVIDA', updated_at = now()
   where id = p_passagem;

  return v_pres;
end;
$$;

comment on function public.resolver_passagem_catraca(uuid, uuid) is 'O professor escolhe o horário (grade) de uma passagem pendente; abre a aula se preciso e cria a presença pendente de aprovação.';

-- Passagem que não era treino (visitante que entrou pela liberação avulsa, etc.).
create or replace function public.ignorar_passagem_catraca(p_passagem uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_pass   public.catraca_passagens%rowtype;
begin
  if v_uid is null then raise exception 'Autentique-se.'; end if;

  select * into v_pass from public.catraca_passagens where id = p_passagem;
  if not found then raise exception 'Passagem não encontrada.'; end if;

  if not public.pode_lancar_presenca(coalesce(v_pass.filial_id, '00000000-0000-0000-0000-000000000000'::uuid))
     and not public.pode_gerir_academia(v_pass.academia_id) then
    raise exception 'Você não pode alterar passagens desta unidade.';
  end if;

  update public.catraca_passagens
     set status = 'IGNORADA', updated_at = now()
   where id = p_passagem and status = 'PENDENTE';
  return found;
end;
$$;

comment on function public.ignorar_passagem_catraca(uuid) is 'Descarta uma passagem pendente que não corresponde a treino (visitante, liberação avulsa).';

-- ---------------------------------------------------------------------------
-- Apuração de treino: toda presença vira extrato de tempo por técnica.
--
-- Copia o planejamento daquela aula para presenca_tecnicas — uma linha por
-- atividade, com os minutos previstos. É trigger, e não código dentro do
-- check-in, para que nenhum caminho de gravação escape: o check-in do aluno,
-- um ajuste da equipe e uma correção pelo painel geram o mesmo extrato.
--
-- É CÓPIA, não junção: o planejamento do mês que vem pode ser reescrito, e o
-- que o aluno treinou ontem continua valendo o que valia.
-- ---------------------------------------------------------------------------
create or replace function public.tg_presenca_apura_treino()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_aula  public.aulas%rowtype;
  v_plano uuid;
begin
  -- update que não mexe no que importa mantém o extrato como está: ele é o
  -- retrato do dia do treino, não do plano de hoje.
  -- IF aninhado, e não um `and` só: no INSERT o registro OLD não existe, e o
  -- plpgsql não garante avaliação em curto-circuito.
  if tg_op = 'UPDATE' then
    if new.presente = old.presente
       and new.aula_id = old.aula_id
       and exists (select 1 from public.presenca_tecnicas where presenca_id = new.id) then
      return null;
    end if;
  end if;

  delete from public.presenca_tecnicas where presenca_id = new.id;

  -- virou falta: o tempo treinado some junto
  if not new.presente then
    return null;
  end if;

  select * into v_aula from public.aulas where id = new.aula_id;
  if not found then
    return null;
  end if;

  v_plano := coalesce(v_aula.plano_id, public.plano_do_horario(v_aula.horario_id, v_aula.data));

  -- treino sem planejamento: a presença fica registrada, só não há o que apurar
  if v_plano is null then
    return null;
  end if;

  insert into public.presenca_tecnicas
    (presenca_id, aluno_id, academia_id, tecnica_id, etapa, nome, minutos, data)
  select
    new.id,
    new.aluno_id,
    pl.academia_id,
    pi.tecnica_id,
    pi.etapa,
    coalesce(t.nome, nullif(btrim(pi.descricao), ''), 'Atividade'),
    pi.minutos,
    v_aula.data
  from public.plano_itens pi
  join public.planos_treino pl on pl.id = pi.plano_id
  left join public.tecnicas t on t.id = pi.tecnica_id
  where pi.plano_id = v_plano
    and not pi.descanso;   -- descanso não é tempo de treino

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Check-in do próprio aluno.
--
-- Não existe mais "chamada" feita pela equipe: quem marca presença é o aluno.
-- SECURITY DEFINER porque ele precisa criar a `aula` do dia, o que a policy
-- de aulas não permite a um aluno. Todas as validações estão aqui dentro:
-- treino ativo, dentro da janela de check-in, e aluno vinculado àquela filial.
--
-- `p_data` é o dia do treino. Sem ela, hoje (em Brasília). A janela abre na
-- hora de início do treino e fica 24 horas aberta (public.checkin_aberto):
-- quem treinou à noite ainda marca presença no dia seguinte, até o mesmo horário.
--
-- `p_aluno` é quem treinou. Sem ele, o próprio usuário. É por aqui que o pai
-- marca a presença do filho: o dependente não tem login, então alguém precisa
-- marcar por ele. Quem registrou fica em `registrado_por`.
-- ---------------------------------------------------------------------------
create or replace function public.fazer_checkin(
  p_horario uuid,
  p_data    date default null,
  p_aluno   uuid default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid    uuid := auth.uid();
  v_aluno  uuid := coalesce(p_aluno, auth.uid());
  v_data   date := coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date);
  v_h      public.horarios%rowtype;
  v_perfil public.profiles%rowtype;
  v_aula   uuid;
  v_pres   uuid;
  v_aprov  timestamptz;
  v_min    integer;
  v_ac     uuid;
  v_atraso date;
begin
  if v_uid is null then
    raise exception 'Autentique-se para fazer check-in.';
  end if;

  if not public.posso_agir_por(v_aluno) then
    raise exception 'Você marca presença para você ou para um dependente seu.';
  end if;

  select * into v_h from public.horarios where id = p_horario and status = 'ATIVO';
  if not found then
    raise exception 'Treino não encontrado ou inativo.';
  end if;

  -- antes da hora de início, o check-in ainda não abriu
  if (now() at time zone 'America/Sao_Paulo') < v_data + v_h.hora_inicio then
    raise exception 'O check-in deste treino abre às % de %.',
      to_char(v_h.hora_inicio, 'HH24:MI'), to_char(v_data, 'DD/MM');
  end if;

  if not public.checkin_aberto(v_data, v_h.hora_inicio) then
    raise exception 'O check-in deste treino encerrou: ele fica aberto por 24 horas a partir do início do treino.';
  end if;

  if v_h.dia_semana <> extract(dow from v_data)::smallint then
    raise exception 'Este treino não acontece em %.', to_char(v_data, 'DD/MM');
  end if;

  -- daqui em diante o que vale é o perfil de QUEM TREINOU, não o de quem
  -- está com o aplicativo na mão
  select * into v_perfil from public.profiles where id = v_aluno;
  if v_perfil.status <> 'ATIVO' then
    raise exception 'O cadastro de % não está ativo. Procure a recepção.',
      coalesce(nullif(btrim(v_perfil.nome), ''), 'quem vai treinar');
  end if;

  -- O aluno treina principalmente numa filial, mas pode participar do treino
  -- de QUALQUER unidade de QUALQUER academia da qual participe — treinar em
  -- duas academias é comum, e o dependente pode estar numa outra.
  if not exists (
    select 1 from public.filiais f
     where f.id = v_h.filial_id
       and f.academia_id in (select public.academias_do_aluno(v_aluno))
  ) and not exists (
    select 1 from public.membros m
     where m.user_id = v_aluno and m.filial_id = v_h.filial_id and m.status = 'ATIVO'
  ) then
    raise exception 'Este treino é de uma academia da qual % não participa.',
      coalesce(nullif(btrim(v_perfil.nome), ''), 'a pessoa');
  end if;

  -- ---------------------------------------------------------------------
  -- Liberação para marcar presença: só quem está em dia.
  --
  -- Vale apenas se a academia ligou a trava (03.2.2) — desligada, nada muda.
  -- A mensagem diz QUAL mês está em atraso: "você não pode" sem dizer o quê
  -- manda a pessoa para a recepção sem saber o que perguntar.
  --
  -- Fica DEPOIS da checagem de vínculo e ANTES de a aula ser criada: barrar
  -- aqui não deixa rastro nenhum no banco.
  -- ---------------------------------------------------------------------
  select f.academia_id into v_ac from public.filiais f where f.id = v_h.filial_id;

  if coalesce((select a.bloquear_checkin_inadimplente from public.academias a where a.id = v_ac), false)
     and not public.aluno_em_dia(v_ac, v_aluno) then
    select min(m.competencia) into v_atraso
      from public.mensalidades m
      join public.filiais f on f.id = m.filial_id
     where m.aluno_id = v_aluno
       and f.academia_id = v_ac
       and m.status in ('PENDENTE','ATRASADA')
       and not m.suspensa
       and m.vencimento < (now() at time zone 'America/Sao_Paulo')::date;

    raise exception 'O check-in está liberado para quem está em dia, e a mensalidade de % está em atraso. Procure a recepção da academia.',
      to_char(v_atraso, 'MM/YYYY');
  end if;

  -- a modalidade faz parte da identidade da aula: sem ela, o aluno do Judô das
  -- 19h cairia na aula de Jiu-Jitsu das 19h da mesma unidade
  select id into v_aula
    from public.aulas
   where filial_id = v_h.filial_id and data = v_data and hora_inicio = v_h.hora_inicio
     and modalidade = v_h.modalidade
   limit 1;

  if v_aula is null then
    insert into public.aulas (
      filial_id, horario_id, data, hora_inicio, hora_fim, titulo, status, created_by, plano_id,
      modalidade
    )
    values (
      v_h.filial_id, v_h.id, v_data, v_h.hora_inicio, v_h.hora_fim,
      case v_h.tipo when 'KIMONO' then 'Kimono' else 'No-Gi' end,
      'REALIZADA', v_uid,
      public.plano_do_horario(v_h.id, v_data),
      v_h.modalidade
    )
    returning id into v_aula;
  else
    update public.aulas
       set plano_id = public.plano_do_horario(v_h.id, v_data)
     where id = v_aula and plano_id is null;
  end if;

  -- presença já conferida pelo professor é definitiva: marcar de novo não
  -- reabre nada, e refazer o check-in não pode apagar quem aprovou
  select id, aprovada_em into v_pres, v_aprov
    from public.presencas
   where aula_id = v_aula and aluno_id = v_aluno;

  if v_aprov is null then
    -- a presença é do aluno; quem apertou o botão fica em registrado_por
    insert into public.presencas (aula_id, aluno_id, presente, registrado_por)
    values (v_aula, v_aluno, true, v_uid)
    on conflict (aula_id, aluno_id)
      do update set presente = true, checkin_em = now(), registrado_por = v_uid
    returning id into v_pres;
  end if;

  -- o trigger de apuração já rodou: o total abaixo é o tempo que este treino
  -- somou ao histórico do aluno
  select coalesce(sum(minutos), 0) into v_min
    from public.presenca_tecnicas where presenca_id = v_pres;

  return json_build_object(
    'aula_id',     v_aula,
    'presenca_id', v_pres,
    'aluno_id',    v_aluno,
    'data',        v_data,
    'minutos',     v_min,
    'aprovada',    v_aprov is not null,
    'checkin_em',  now()
  );
end;
$$;

-- Desfaz o check-in (o aluno errou o treino, por exemplo). O extrato de tempo
-- daquela presença sai junto, por cascade. `p_aluno` como no fazer_checkin:
-- o responsável desfaz o do dependente.
create or replace function public.cancelar_checkin(
  p_horario uuid,
  p_data    date default null,
  p_aluno   uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_aluno uuid := coalesce(p_aluno, auth.uid());
  v_data  date := coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date);
  v_h     public.horarios%rowtype;
  v_n     integer;
begin
  if v_uid is null then
    raise exception 'Autentique-se para cancelar o check-in.';
  end if;

  if not public.posso_agir_por(v_aluno) then
    raise exception 'Você desfaz o check-in seu ou de um dependente seu.';
  end if;

  select * into v_h from public.horarios where id = p_horario;
  if not found then
    raise exception 'Treino não encontrado.';
  end if;

  if not public.checkin_aberto(v_data, v_h.hora_inicio) then
    raise exception 'Este treino já saiu da janela de check-in (24 horas a partir do início) e não pode mais ser alterado.';
  end if;

  -- conferida pelo professor, a presença sai das mãos do aluno: corrigir um
  -- registro aprovado é da equipe, pela tela de aprovação
  if exists (
    select 1 from public.presencas pr
      join public.aulas au on au.id = pr.aula_id
     where pr.aluno_id = v_aluno
       and au.filial_id = v_h.filial_id
       and au.data = v_data
       and au.hora_inicio = v_h.hora_inicio
       and pr.aprovada_em is not null
  ) then
    raise exception 'Esta presença já foi aprovada pelo professor e não pode mais ser desfeita. Fale com a academia.';
  end if;

  delete from public.presencas pr
   using public.aulas au
   where pr.aula_id = au.id
     and pr.aluno_id = v_aluno
     and au.filial_id = v_h.filial_id
     and au.data = v_data
     and au.hora_inicio = v_h.hora_inicio;

  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Treinos com check-in em aberto: os que começaram há menos de 24 horas.
--
-- Os candidatos são os treinos de hoje e de ontem (em Brasília); quais estão
-- de fato abertos decide public.checkin_aberto, pela hora de início. O treino
-- das 19h de hoje só aparece a partir das 19h, e o de ontem às 19h some às 19h.
--
-- Substitui `meus_treinos_hoje`. Traz também o que estava planejado para cada
-- treino — assim o aluno vê, antes de marcar, o tempo que vai entrar no
-- histórico dele.
--
-- `p_aluno` permite ao responsável ver a grade do dependente: os treinos são
-- os das academias DELE, e `presente` é o check-in DELE. Pedir por alguém que
-- não é seu dependente devolve lista vazia — sem erro, porque isto é leitura.
--
-- A grade cobre TODAS as academias da pessoa. Quem treina em duas vê as duas,
-- e por isso a academia vai no resultado: sem ela, dois treinos das 19h em
-- unidades homônimas seriam indistinguíveis.
-- ---------------------------------------------------------------------------
create or replace function public.meus_treinos_abertos(p_aluno uuid default null)
returns table (
  horario_id    uuid,
  data_treino   date,
  hoje          boolean,
  filial_id     uuid,
  filial_nome   text,
  academia_id   uuid,
  academia_nome text,
  hora_inicio  time,
  hora_fim     time,
  modalidade   text,
  tipo         public.tipo_treino,
  publico      public.publico_treino,
  nivel        text,
  faixa_etaria text,
  professores  text,
  presente     boolean,
  aprovada     boolean,
  conflito     boolean,
  principal    boolean,
  plano_titulo text,
  plano_min    integer,
  plano_itens  integer
)
language sql
stable
security definer
set search_path = public
as $$
  -- de quem é a grade: eu, ou um dependente meu
  with alvo as (
    select case
             when p_aluno is null or p_aluno = auth.uid() then auth.uid()
             when public.sou_responsavel(p_aluno)         then p_aluno
           end as id
  ),
  -- a coluna sai apelidada de propósito: `filial_id` também é nome de coluna
  -- de saída da função, e a referência solta ficaria ambígua
  eu as (
    select p0.filial_id as fil
      from public.profiles p0 where p0.id = (select id from alvo)
  ),
  -- "hoje" é o de Brasília: o current_date do banco é UTC
  agora as (
    select (now() at time zone 'America/Sao_Paulo')::date as hoje
  ),
  -- de onde podem vir treinos abertos: hoje e ontem (a janela é de 24 horas)
  dias as (
    select t.dia from agora, unnest(array[agora.hoje, agora.hoje - 1]) as t(dia)
  )
  select
    h.id,
    dias.dia,
    dias.dia = (select hoje from agora),
    h.filial_id,
    f.nome,
    f.academia_id,
    ac.nome,
    h.hora_inicio,
    h.hora_fim,
    h.modalidade,
    h.tipo,
    h.publico,
    h.nivel,
    h.faixa_etaria,
    (select string_agg(pr.nome, ', ' order by hp.principal desc, pr.nome)
       from public.horario_professores hp
       join public.profiles pr on pr.id = hp.professor_id
      where hp.horario_id = h.id),
    exists (
      select 1
        from public.presencas p
        join public.aulas au on au.id = p.aula_id
       where p.aluno_id = (select id from alvo)
         and p.presente
         and au.filial_id = h.filial_id
         and au.data = dias.dia
         and au.hora_inicio = h.hora_inicio
         and au.modalidade = h.modalidade
    ),
    -- já conferida pelo professor: o botão de desmarcar sai da tela
    exists (
      select 1
        from public.presencas p
        join public.aulas au on au.id = p.aula_id
       where p.aluno_id = (select id from alvo)
         and p.presente
         and p.aprovada_em is not null
         and au.filial_id = h.filial_id
         and au.data = dias.dia
         and au.hora_inicio = h.hora_inicio
         and au.modalidade = h.modalidade
    ),
    -- outro treino do mesmo dia, já marcado, ocupando este mesmo intervalo.
    -- A regra é do banco (tg_presenca_sem_choque); aqui ela vira aviso antes
    -- do clique, em vez de erro depois dele.
    exists (
      select 1
        from public.presencas p2
        join public.aulas au2 on au2.id = p2.aula_id
       where p2.aluno_id = (select id from alvo)
         and p2.presente
         and au2.data = dias.dia
         and au2.hora_inicio is not null
         -- "este mesmo treino" agora inclui a modalidade. Sem isso, marcar o
         -- Judô das 19h faria o card do Jiu-Jitsu das 19h se excluir da
         -- conta e esconder um choque que é real: são duas aulas juntas.
         and not (au2.filial_id = h.filial_id and au2.hora_inicio = h.hora_inicio
                  and au2.modalidade = h.modalidade)
         and (au2.hora_inicio, coalesce(au2.hora_fim, au2.hora_inicio + interval '1 hour'))
             overlaps (h.hora_inicio, h.hora_fim)
    ),
    h.filial_id = (select fil from eu),
    pl.titulo,
    pl.minutos,
    pl.itens
  from dias
  cross join public.horarios h
  join public.filiais  f  on f.id = h.filial_id
  join public.academias ac on ac.id = f.academia_id
  left join lateral (
    select
      nullif(btrim(p.titulo), '')                                  as titulo,
      (coalesce(sum(pi.minutos) filter (where not pi.descanso), 0))::integer as minutos,
      (count(*) filter (where not pi.descanso))::integer            as itens
    from public.planos_treino p
    left join public.plano_itens pi on pi.plano_id = p.id
    where p.id = public.plano_do_horario(h.id, dias.dia)
    group by p.titulo
  ) pl on true
  where h.status = 'ATIVO'
    and f.status = 'ATIVO'
    and ac.status = 'ATIVO'
    and h.dia_semana = extract(dow from dias.dia)::smallint
    -- só o que está dentro da janela: da hora de início até 24 horas depois
    and public.checkin_aberto(dias.dia, h.hora_inicio)
    -- TODAS as academias da pessoa, não só a padrão
    and (
      f.academia_id in (select public.academias_do_aluno((select id from alvo)))
      or exists (select 1 from public.membros m
                  where m.user_id = (select id from alvo)
                    and m.filial_id = h.filial_id and m.status = 'ATIVO')
    )
  order by dias.dia desc,
           (h.filial_id = (select fil from eu)) desc,
           ac.nome,
           h.hora_inicio;
$$;

-- ---------------------------------------------------------------------------
-- Extrato de treino de um aluno, somado por atividade.
--
-- É o que o mestre olha na hora de graduar: quanto tempo em cada técnica, em
-- quantos treinos, e quando foi a última vez. `p_desde` recorta o período —
-- normalmente a data da última graduação.
--
-- SECURITY INVOKER (o padrão), de propósito: a RLS de presenca_tecnicas é que
-- decide: o aluno vê o próprio extrato, a direção vê o de quem treina nela.
-- ---------------------------------------------------------------------------
create or replace function public.tempo_treino(
  p_aluno    uuid,
  p_academia uuid default null,
  p_desde    date default null
)
returns table (
  tecnica_id  uuid,
  tecnica     text,
  etapa       public.etapa_treino,
  minutos     integer,
  vezes       integer,
  ultimo_dia  date
)
language sql
stable
as $$
  select
    pt.tecnica_id,
    coalesce(t.nome, pt.nome),
    pt.etapa,
    (sum(pt.minutos))::integer,
    (count(*))::integer,
    max(pt.data)
  from public.presenca_tecnicas pt
  left join public.tecnicas t on t.id = pt.tecnica_id
  where pt.aluno_id = p_aluno
    and (p_academia is null or pt.academia_id = p_academia)
    and (p_desde   is null or pt.data >= p_desde)
  group by pt.tecnica_id, coalesce(t.nome, pt.nome), pt.etapa
  order by sum(pt.minutos) desc, coalesce(t.nome, pt.nome);
$$;

comment on function public.tempo_treino(uuid, uuid, date) is 'Tempo treinado por técnica, para a decisão de graduação.';

-- ---------------------------------------------------------------------------
-- Mapa PÚBLICO de unidades.
--
-- Junto com vitrine_filiais e vitrine_grade (logo abaixo), é o que o schema
-- expõe ao papel `anon` (ver seção 10).
-- Devolve apenas o que uma academia divulgaria numa placa na porta: nome,
-- endereço, contato e coordenadas. Nada de alunos, equipe ou financeiro.
-- A unidade só entra se estiver ATIVA, marcada como `no_mapa` e geocodificada.
-- ---------------------------------------------------------------------------
create or replace function public.mapa_filiais()
returns table (
  filial_id     uuid,
  filial_nome   text,
  academia_nome text,
  modalidade    text,
  logradouro    text,
  numero        text,
  bairro        text,
  cidade        text,
  uf            char(2),
  cep           text,
  telefone      text,
  abre_as       time,
  fecha_as      time,
  latitude      numeric,
  longitude     numeric,
  logo_url      text,
  aceita_experimental boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    f.id, f.nome, a.nome, a.modalidade,
    f.logradouro, f.numero, f.bairro, f.cidade, f.uf, f.cep,
    f.telefone, f.abre_as, f.fecha_as,
    f.latitude, f.longitude,
    coalesce(f.logo_url, a.logo_url),
    -- tem ao menos um horário aberto para experimental: o botão de agendar
    -- só aparece para quem vai conseguir agendar
    exists (select 1 from public.horarios h
             where h.filial_id = f.id and h.status = 'ATIVO' and h.aceita_experimental)
  from public.filiais f
  join public.academias a on a.id = f.academia_id
  where f.status = 'ATIVO'
    and a.status = 'ATIVO'
    and f.no_mapa
    and f.latitude is not null
    and f.longitude is not null
  order by a.nome, f.nome;
$$;

-- ---------------------------------------------------------------------------
-- Vitrine PÚBLICA de academias — o catálogo de unidades.
--
-- Irmã de mapa_filiais, com duas diferenças:
--   1) não exige coordenadas: unidade sem geocodificação não tem pino no mapa,
--      mas tem lugar na lista — e no começo é a maioria;
--   2) traz a ACADEMIA junto (slug, descrição, site), porque é por ela que se
--      procura: "quais unidades essa academia tem, e onde?".
--
-- Quem aparece segue a MESMA regra do mapa, e ela mora num lugar só: academia
-- e unidade ATIVAS e `no_mapa` ligado. É o opt-in que o dono já deu — a
-- vitrine não publica nada que ele não tenha aceitado publicar.
--
-- Nada de pessoas: nem professor, nem aluno, nem quantos alunos a unidade
-- tem. Sai o que a academia poria numa placa na porta, mais um resumo da
-- grade (quantos treinos, se tem kimono, no-gi, turma feminina).
-- ---------------------------------------------------------------------------
create or replace function public.vitrine_filiais()
returns table (
  filial_id          uuid,
  filial_nome        text,
  is_matriz          boolean,
  logo_url           text,
  academia_id        uuid,
  academia_nome      text,
  academia_slug      text,
  academia_logo      text,
  academia_descricao text,
  academia_site      text,
  modalidade         text,
  fundada_em         date,
  logradouro         text,
  numero             text,
  bairro             text,
  cidade             text,
  uf                 char(2),
  cep                text,
  telefone           text,
  abre_as            time,
  fecha_as           time,
  latitude           numeric,
  longitude          numeric,
  treinos_semana     integer,
  tem_kimono         boolean,
  tem_nogi           boolean,
  tem_feminino       boolean,
  faixas_etarias     text[],
  aceita_experimental boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    f.id, f.nome, f.is_matriz,
    coalesce(f.logo_url, a.logo_url),
    a.id, a.nome, a.slug, a.logo_url, a.descricao, a.site, a.modalidade, a.fundada_em,
    f.logradouro, f.numero, f.bairro, f.cidade, f.uf, f.cep, f.telefone,
    f.abre_as, f.fecha_as, f.latitude, f.longitude,
    coalesce(g.treinos, 0),
    coalesce(g.kimono, false),
    coalesce(g.nogi, false),
    coalesce(g.feminino, false),
    coalesce(g.faixas, '{}'::text[]),
    coalesce(g.experimental, false)
  from public.filiais f
  join public.academias a on a.id = f.academia_id
  -- agregado sem GROUP BY sempre devolve uma linha: unidade sem grade sai com
  -- zero treinos, e não some da vitrine
  left join lateral (
    select
      count(*)::integer                                          as treinos,
      bool_or(h.tipo = 'KIMONO')                                 as kimono,
      bool_or(h.tipo = 'NOGI')                                   as nogi,
      bool_or(h.publico = 'FEMININO')                            as feminino,
      array_agg(distinct h.faixa_etaria order by h.faixa_etaria) as faixas,
      bool_or(h.aceita_experimental)                             as experimental
    from public.horarios h
    where h.filial_id = f.id and h.status = 'ATIVO'
  ) g on true
  where f.status = 'ATIVO'
    and a.status = 'ATIVO'
    and f.no_mapa
  order by a.nome, f.is_matriz desc, f.nome;
$$;

comment on function public.vitrine_filiais() is 'Catálogo público de unidades, com a academia de cada uma. Mesma regra de visibilidade do mapa (no_mapa).';

-- A grade semanal de UMA unidade da vitrine, sem nome de professor.
create or replace function public.vitrine_grade(p_filial uuid)
returns table (
  horario_id   uuid,
  dia_semana   smallint,
  hora_inicio  time,
  hora_fim     time,
  modalidade   text,
  tipo         public.tipo_treino,
  publico      public.publico_treino,
  nivel        text,
  faixa_etaria text,
  aceita_experimental boolean
)
language sql
stable
security definer
set search_path = public
as $$
  -- o id do horário vai junto: é ele que o agendamento de aula experimental
  -- manda de volta (um uuid aleatório, não revela nada)
  select h.id, h.dia_semana, h.hora_inicio, h.hora_fim, h.modalidade,
         h.tipo, h.publico, h.nivel, h.faixa_etaria,
         h.aceita_experimental
    from public.horarios h
    join public.filiais   f on f.id = h.filial_id
    join public.academias a on a.id = f.academia_id
   where h.filial_id = p_filial
     and h.status = 'ATIVO'
     -- a mesma porta da vitrine: sem isto, quem soubesse o id de uma unidade
     -- fora dela leria a grade mesmo assim
     and f.status = 'ATIVO'
     and a.status = 'ATIVO'
     and f.no_mapa
   order by h.dia_semana, h.hora_inicio;
$$;

comment on function public.vitrine_grade(uuid) is 'Grade pública de uma unidade da vitrine. Sem nomes de pessoas.';

-- Mudou a situação do pedido: fica registrado QUEM tratou e quando. No banco,
-- e não na tela, para que nenhum caminho de gravação esqueça de marcar.
create or replace function public.tg_experimental_tratado()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status then
    new.tratado_por := auth.uid();
    new.tratado_em  := now();
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Agenda uma aula experimental — a porta PÚBLICA de aulas_experimentais.
--
-- Chamada da vitrine por qualquer visitante, logado ou não (grant ao anon na
-- seção 10). SECURITY DEFINER porque o visitante não pode inserir na tabela;
-- por isso TUDO é validado aqui dentro, sem confiar em nada que a tela diga:
--
--   * o horário existe, está ativo, é de unidade da vitrine e a academia o
--     abriu para experimental (horarios.aceita_experimental);
--   * a data cai no dia da semana do treino, entre hoje e 30 dias, e o
--     treino de hoje ainda não começou;
--   * nome, telefone com DDD e o consentimento de contato (LGPD).
--
-- E há freios, porque o formulário é aberto: o mesmo telefone não pede o
-- mesmo treino duas vezes, não tem mais de 3 pedidos em aberto, e um treino
-- não recebe mais de 20 pedidos no mesmo dia.
--
-- "Hoje" é o de Brasília, não o do servidor (UTC): às 22h aqui o servidor já
-- está no dia seguinte, e o treino das 19h de amanhã pareceria o de hoje.
-- ---------------------------------------------------------------------------
create or replace function public.agendar_aula_experimental(
  p_horario       uuid,
  p_data          date,
  p_nome          text,
  p_telefone      text,
  p_email         text    default null,
  p_experiencia   text    default null,
  p_mensagem      text    default null,
  p_consentimento boolean default false
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_h       public.horarios%rowtype;
  v_f       public.filiais%rowtype;
  v_a       public.academias%rowtype;
  v_nome    text := nullif(btrim(coalesce(p_nome, '')), '');
  v_tel     text := nullif(btrim(coalesce(p_telefone, '')), '');
  v_digitos text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_email   text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_msg     text := nullif(btrim(coalesce(p_mensagem, '')), '');
  v_hoje    date := (now() at time zone 'America/Sao_Paulo')::date;
  v_agora   time := (now() at time zone 'America/Sao_Paulo')::time;
  v_abertos integer;
  v_no_dia  integer;
  v_id      uuid;
begin
  if not coalesce(p_consentimento, false) then
    raise exception 'Para agendar, autorize a academia a entrar em contato com você.';
  end if;

  if v_nome is null or char_length(v_nome) not between 2 and 120 then
    raise exception 'Informe o seu nome.';
  end if;

  if char_length(v_digitos) not between 10 and 13 then
    raise exception 'Informe um telefone com DDD para a academia confirmar a aula.';
  end if;

  if v_email is not null
     and (char_length(v_email) > 160 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$') then
    raise exception 'O e-mail informado não parece válido.';
  end if;

  if v_msg is not null and char_length(v_msg) > 500 then
    raise exception 'A mensagem pode ter no máximo 500 caracteres.';
  end if;

  if p_experiencia is not null and p_experiencia not in ('NUNCA','JA_TREINOU','TREINA') then
    raise exception 'Experiência inválida.';
  end if;

  select * into v_h from public.horarios where id = p_horario and status = 'ATIVO';
  if not found then
    raise exception 'Este treino não está mais disponível.';
  end if;

  if not v_h.aceita_experimental then
    raise exception 'Este horário não está aberto para aula experimental. Escolha outro.';
  end if;

  select * into v_f from public.filiais   where id = v_h.filial_id;
  select * into v_a from public.academias where id = v_f.academia_id;

  -- a mesma porta da vitrine: só agenda em unidade que a vitrine mostra
  if v_f.status <> 'ATIVO' or v_a.status <> 'ATIVO' or not v_f.no_mapa then
    raise exception 'Esta unidade não está recebendo agendamentos pela vitrine.';
  end if;

  if p_data is null or p_data < v_hoje or p_data > v_hoje + 30 then
    raise exception 'Escolha uma data entre hoje e os próximos 30 dias.';
  end if;

  if extract(dow from p_data)::smallint <> v_h.dia_semana then
    raise exception 'Este treino não acontece no dia escolhido.';
  end if;

  if p_data = v_hoje and v_h.hora_inicio <= v_agora then
    raise exception 'O treino de hoje já começou. Escolha outra data.';
  end if;

  -- freios: o formulário é público
  select count(*) into v_abertos
    from public.aulas_experimentais
   where telefone_digitos = v_digitos
     and status in ('PENDENTE','CONFIRMADA')
     and data >= v_hoje;

  if v_abertos >= 3 then
    raise exception 'Este telefone já tem 3 aulas experimentais em aberto. Aguarde o contato da academia.';
  end if;

  select count(*) into v_no_dia
    from public.aulas_experimentais
   where horario_id = v_h.id
     and data = p_data
     and status in ('PENDENTE','CONFIRMADA');

  if v_no_dia >= 20 then
    raise exception 'Este treino já está com a lista de experimentais cheia neste dia. Escolha outra data.';
  end if;

  begin
    insert into public.aulas_experimentais
      (academia_id, filial_id, horario_id, data, hora_inicio, hora_fim, tipo,
       nome, telefone, email, experiencia, mensagem, consentimento_em)
    values
      (v_a.id, v_f.id, v_h.id, p_data, v_h.hora_inicio, v_h.hora_fim, v_h.tipo,
       v_nome, v_tel, v_email, p_experiencia, v_msg, now())
    returning id into v_id;
  exception when unique_violation then
    raise exception 'Você já pediu esta aula experimental. A academia vai entrar em contato.';
  end;

  return json_build_object(
    'id',          v_id,
    'data',        p_data,
    'hora_inicio', v_h.hora_inicio,
    'hora_fim',    v_h.hora_fim,
    'tipo',        v_h.tipo,
    'filial',      v_f.nome,
    'academia',    v_a.nome
  );
end;
$$;

comment on function public.agendar_aula_experimental(uuid, date, text, text, text, text, text, boolean) is 'Pedido público de aula experimental. Valida horário, data, contato e consentimento; aplica os freios contra abuso.';

-- ---------------------------------------------------------------------------
-- Grava um planejamento inteiro: o plano e todos os itens, de uma vez.
--
-- Salvar item a item pelo cliente exigiria apagar os antigos antes de inserir
-- os novos — e, se o trigger de duração recusasse alguma linha, o plano ficaria
-- vazio. Aqui tudo acontece na mesma transação: qualquer erro desfaz o conjunto.
--
-- SECURITY INVOKER (o padrão) de propósito: as policies de planos_treino e
-- plano_itens continuam valendo para quem chamou.
-- ---------------------------------------------------------------------------
create or replace function public.salvar_plano_treino(
  p_id          uuid,
  p_academia    uuid,
  p_inicio      date,
  p_fim         date,
  p_titulo      text,
  p_objetivo    text,
  p_observacoes text,
  p_horarios    uuid[],
  p_itens       jsonb,
  -- o mesmo planejamento pode valer para mais de uma modalidade. Tem default
  -- porque a assinatura antiga é derrubada na seção 01: não há sobrecarga para
  -- o PostgREST confundir.
  p_modalidades text[] default array['JIU_JITSU']::text[]
)
returns uuid
language plpgsql
as $$
declare
  v_id   uuid := p_id;
  v_item jsonb;
  v_i    integer := 0;
  -- lista vazia vinda da tela não apaga a etiqueta: vira o padrão. Valor
  -- inválido não é conferido aqui — quem barra é o check da tabela.
  v_mod  text[] := coalesce(nullif(p_modalidades, '{}'::text[]), array['JIU_JITSU']::text[]);
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  if coalesce(array_length(p_horarios, 1), 0) = 0 then
    raise exception 'Escolha ao menos um horário para aplicar o planejamento.';
  end if;

  -- Os vínculos que saíram são removidos ANTES de mexer no período: um horário
  -- que deixou o plano não pode barrar a mudança de datas por conflito.
  if v_id is not null then
    delete from public.plano_itens where plano_id = v_id;
    delete from public.plano_horarios
     where plano_id = v_id and horario_id <> all (p_horarios);
  end if;

  if v_id is null then
    insert into public.planos_treino
      (academia_id, data_inicio, data_fim, titulo, objetivo, observacoes, created_by, modalidades)
    values
      (p_academia, p_inicio, p_fim,
       nullif(btrim(p_titulo), ''), nullif(btrim(p_objetivo), ''),
       nullif(btrim(p_observacoes), ''), auth.uid(), v_mod)
    returning id into v_id;
  else
    update public.planos_treino
       set academia_id = p_academia,
           data_inicio = p_inicio,
           data_fim    = p_fim,
           titulo      = nullif(btrim(p_titulo), ''),
           objetivo    = nullif(btrim(p_objetivo), ''),
           observacoes = nullif(btrim(p_observacoes), ''),
           modalidades = v_mod
     where id = v_id;

    if not found then
      raise exception 'Planejamento não encontrado ou sem permissão para editá-lo.';
    end if;
  end if;

  insert into public.plano_horarios (plano_id, horario_id)
  select v_id, h from unnest(p_horarios) as h
  on conflict do nothing;

  for v_item in select value from jsonb_array_elements(coalesce(p_itens, '[]'::jsonb))
  loop
    insert into public.plano_itens
      (plano_id, tecnica_id, etapa, descanso, descricao, minutos, ordem, observacao)
    values (
      v_id,
      nullif(v_item ->> 'tecnica_id', '')::uuid,
      nullif(v_item ->> 'etapa', '')::public.etapa_treino,
      coalesce((v_item ->> 'descanso')::boolean, false),
      nullif(btrim(coalesce(v_item ->> 'descricao', '')), ''),
      (v_item ->> 'minutos')::smallint,
      v_i,
      nullif(btrim(coalesce(v_item ->> 'observacao', '')), '')
    );
    v_i := v_i + 1;
  end loop;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Métricas do painel.
--
-- `p_academia` é a academia carregada na tela. Sem ela, vale a do perfil — e,
-- para o ADM do sistema sem academia própria, o número é global.
--
-- Os totais precisam bater com o que as outras telas mostram: se o usuário
-- escolheu a academia B, o painel não pode continuar somando a academia A.
-- ---------------------------------------------------------------------------
create or replace function public.dashboard_resumo(p_academia uuid default null)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ac     uuid    := coalesce(p_academia, public.minha_academia());
  v_global boolean := v_ac is null and public.is_adm();
begin
  return json_build_object(
    'academias',   (select count(*) from public.academias a
                     where v_global or a.id = v_ac),
    'filiais',     (select count(*) from public.filiais f
                     where f.id in (select public.minhas_filiais())
                       and (v_global or f.academia_id = v_ac)),
    -- alunos e equipe saem do VÍNCULO com a academia, não do perfil: a mesma
    -- pessoa pode ser aluna aqui e professora em outra academia
    'alunos',      (select count(*) from public.academia_membros am
                     where am.role = 'ALUNO' and am.status = 'ATIVO'
                       and (v_global or am.academia_id = v_ac)),
    'equipe',      (select count(*) from public.academia_membros am
                     where am.role in ('MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR')
                       and am.status = 'ATIVO'
                       and (v_global or am.academia_id = v_ac)),
    'horarios',    (select count(*) from public.horarios h
                     join public.filiais f on f.id = h.filial_id
                    where h.filial_id in (select public.minhas_filiais())
                      and h.status = 'ATIVO'
                      and (v_global or f.academia_id = v_ac)),
    'checkins_hoje', (select count(*) from public.presencas pr
                       join public.aulas au on au.id = pr.aula_id
                       join public.filiais f on f.id = au.filial_id
                      where au.data = current_date and pr.presente
                        and au.filial_id in (select public.minhas_filiais())
                        and (v_global or f.academia_id = v_ac)),
    -- Os dois números de dinheiro usam filiais_do_financeiro, não
    -- minhas_filiais: esta função é SECURITY DEFINER e passa por cima da RLS,
    -- então sem isto qualquer aluno leria o faturamento da academia chamando
    -- a RPC direto. Para quem não cuida do financeiro, eles saem zerados.
    'receita_mes', (select coalesce(sum(m.valor_pago), 0) from public.mensalidades m
                     join public.filiais f on f.id = m.filial_id
                    where m.filial_id in (select public.filiais_do_financeiro())
                      and m.status = 'PAGA'
                      and date_trunc('month', m.competencia) = date_trunc('month', current_date)
                      and (v_global or f.academia_id = v_ac)),
    'inadimplentes', (select count(*) from public.mensalidades m
                       join public.filiais f on f.id = m.filial_id
                      where m.filial_id in (select public.filiais_do_financeiro())
                        and m.status in ('PENDENTE','ATRASADA')
                        and m.vencimento < current_date
                        and (v_global or f.academia_id = v_ac))
  );
end;
$$;


-- ---------------------------------------------------------------------------
-- Avisos: está no ar agora? E a qual ciclo pertence a confirmação de hoje?
--
-- "Hoje" é o de Brasília, não o do servidor (UTC): às 22h do dia 7 aqui o
-- servidor já está no dia 8, e o lembrete da primeira semana sairia do ar
-- duas horas antes.
--
-- Dia além do fim do mês (31 em fevereiro) vale como o último dia: "dias 22
-- a 31" cobre a última semana de qualquer mês. Faixa que vira o mês (25 a 5)
-- também vale — os dias 1 a 5 pertencem à ocorrência do mês anterior.
-- ---------------------------------------------------------------------------
create or replace function public.aviso_no_ar(p_a public.avisos)
returns boolean
language plpgsql
stable
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_dia  int  := extract(day from v_hoje)::int;
  v_ult  int  := extract(day from (date_trunc('month', v_hoje::timestamp) + interval '1 month - 1 day'))::int;
  v_ini  int;
  v_fim  int;
begin
  if not p_a.ativo
     or p_a.publicado_em > now()
     or (p_a.expira_em is not null and p_a.expira_em <= now()) then
    return false;
  end if;

  if not p_a.recorrente then
    return true;
  end if;

  v_ini := least(p_a.dia_inicio, v_ult);
  v_fim := least(p_a.dia_fim, v_ult);

  if v_ini <= v_fim then
    return v_dia between v_ini and v_fim;
  end if;
  return v_dia >= v_ini or v_dia <= v_fim;
end;
$$;

comment on function public.aviso_no_ar(public.avisos) is 'Verdadeiro enquanto o aviso deve aparecer: ativo, dentro do período e, se recorrente, nos dias do mês.';

create or replace function public.aviso_ciclo(p_a public.avisos)
returns date
language plpgsql
stable
as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_mes  date := date_trunc('month', v_hoje::timestamp)::date;
begin
  if not p_a.recorrente then
    return date '2000-01-01';
  end if;

  -- faixa que vira o mês: os primeiros dias ainda são a ocorrência anterior
  if p_a.dia_fim < p_a.dia_inicio and extract(day from v_hoje)::int <= p_a.dia_fim then
    return (v_mes - interval '1 month')::date;
  end if;

  return v_mes;
end;
$$;

comment on function public.aviso_ciclo(public.avisos) is 'A ocorrência atual do aviso: o mês, no recorrente; fixa (2000-01-01) no comum.';

-- Academia de um aviso (helper para policies de aviso_leituras)
create or replace function public.academia_do_aviso(p_aviso uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select academia_id from public.avisos where id = p_aviso;
$$;

-- ---------------------------------------------------------------------------
-- Os avisos que o usuário logado ainda precisa confirmar — é o pop-up.
--
-- Entram os avisos no ar das academias em que ele participa, respeitando o
-- público (todos, alunos, equipe) e a unidade, quando o aviso é de uma só.
--
-- O responsável também recebe os avisos das academias dos DEPENDENTES, como
-- se fosse aluno: quem paga a mensalidade do filho é quem precisa do lembrete.
-- Quem escreveu o aviso não recebe o próprio pop-up.
-- ---------------------------------------------------------------------------
create or replace function public.meus_avisos_pendentes()
returns table (
  aviso_id      uuid,
  academia_id   uuid,
  academia_nome text,
  filial_nome   text,
  titulo        text,
  mensagem      text,
  fixado        boolean,
  autor_nome    text,
  publicado_em  timestamptz,
  expira_em     timestamptz,
  recorrente    boolean,
  dia_inicio    smallint,
  dia_fim       smallint,
  ciclo         date
)
language sql
stable
security definer
set search_path = public
as $$
  with minhas as (
    select am.academia_id as ac, am.role as papel, am.filial_id as fil
      from public.academia_membros am
     where am.user_id = auth.uid() and am.status = 'ATIVO'
    union all
    select am.academia_id, 'ALUNO'::public.user_role, am.filial_id
      from public.academia_membros am
     where am.user_id in (select public.meus_dependentes()) and am.status = 'ATIVO'
  )
  select
    a.id, a.academia_id, ac.nome, f.nome, a.titulo, a.mensagem, a.fixado, au.nome,
    a.publicado_em, a.expira_em, a.recorrente, a.dia_inicio, a.dia_fim,
    public.aviso_ciclo(a)
  from public.avisos a
  join public.academias ac on ac.id = a.academia_id
  left join public.filiais f on f.id = a.filial_id
  left join public.profiles au on au.id = a.autor_id
  where a.autor_id is distinct from auth.uid()
    and ac.status = 'ATIVO'
    and public.aviso_no_ar(a)
    and exists (
      select 1 from minhas m
       where m.ac = a.academia_id
         and (a.destino = 'TODOS'
              or (a.destino = 'ALUNOS' and m.papel = 'ALUNO')
              or (a.destino = 'EQUIPE' and m.papel <> 'ALUNO'))
         and (a.filial_id is null
              or m.fil = a.filial_id
              or exists (select 1 from public.membros mb
                          where mb.filial_id = a.filial_id and mb.status = 'ATIVO'
                            and (mb.user_id = auth.uid()
                                 or mb.user_id in (select public.meus_dependentes()))))
    )
    and not exists (
      select 1 from public.aviso_leituras l
       where l.aviso_id = a.id
         and l.user_id = auth.uid()
         and l.ciclo = public.aviso_ciclo(a)
    )
  order by a.fixado desc, a.publicado_em desc;
$$;

comment on function public.meus_avisos_pendentes() is 'Avisos no ar que o usuário logado ainda não confirmou. Alimenta o pop-up.';

-- Confirma a leitura. O ciclo é calculado aqui, não pela tela: a pessoa só
-- confirma o que está na lista de pendentes dela, e na ocorrência de hoje.
create or replace function public.confirmar_leitura_aviso(p_aviso uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a public.avisos%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_a from public.avisos where id = p_aviso;
  if not found then
    raise exception 'Aviso não encontrado.';
  end if;

  -- já confirmado, fora do ar ou de outra academia: nada a registrar
  if not exists (select 1 from public.meus_avisos_pendentes() p where p.aviso_id = p_aviso) then
    return false;
  end if;

  insert into public.aviso_leituras (aviso_id, user_id, ciclo)
  values (p_aviso, auth.uid(), public.aviso_ciclo(v_a))
  on conflict do nothing;

  -- o sininho não conta de novo o que a pessoa acabou de ler
  update public.notificacoes_fila set lida_em = now()
   where user_id = auth.uid() and lida_em is null and chave like 'aviso:' || p_aviso || ':%';

  return true;
end;
$$;

comment on function public.confirmar_leitura_aviso(uuid) is 'Registra a confirmação de leitura do usuário logado, na ocorrência atual do aviso.';

-- ---------------------------------------------------------------------------
-- Controle de mensalidades: marcar (ou desmarcar) um mês como pago.
--
-- É o que a grade do Financeiro chama a cada clique. Funciona com ou sem
-- contrato: quem ainda não tem plano também paga, e a direção só quer anotar
-- "setembro pago". Sem mensalidade no mês, ela nasce já paga — com o valor do
-- contrato ativo; sem contrato, o informado na tela; sem ele, o último cobrado.
-- O vencimento vem do contrato ou, sem ele, do dia de corte da academia.
--
-- Desmarcar devolve a mensalidade do contrato para em aberto (o trigger de
-- status decide entre PENDENTE e ATRASADA); a que nasceu só da marcação é
-- apagada, para não virar uma dívida que ninguém lançou.
--
-- Direção da academia (pode_gerir_academia): a mesma lista de
-- gerenciarFinanceiro em src/lib/constants.js.
-- ---------------------------------------------------------------------------
create or replace function public.marcar_mensalidade(
  p_aluno        uuid,
  p_academia     uuid,
  p_competencia  date,
  p_pago         boolean,
  p_valor_padrao numeric default null,
  p_forma        public.forma_pagamento default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comp     date := date_trunc('month', p_competencia::timestamp)::date;
  v_hoje     date := (now() at time zone 'America/Sao_Paulo')::date;
  v_m        public.mensalidades%rowtype;
  v_c_filial uuid;
  v_c_dia    smallint;
  v_c_valor  numeric(10,2);
  v_filial   uuid;
  v_valor    numeric(10,2);
  v_dia      smallint;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if p_competencia is null then
    raise exception 'Informe o mês.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'Marcar mensalidades é da direção da academia.';
  end if;
  if not exists (select 1 from public.academia_membros am
                  where am.academia_id = p_academia and am.user_id = p_aluno) then
    raise exception 'Esta pessoa não participa desta academia.';
  end if;

  -- a mensalidade do mês nesta academia, em qualquer unidade dela
  select m.* into v_m
    from public.mensalidades m
    join public.filiais f on f.id = m.filial_id
   where m.aluno_id = p_aluno
     and f.academia_id = p_academia
     and m.competencia = v_comp
     and m.status <> 'CANCELADA'
   order by (m.status = 'PAGA') desc, m.contrato_id nulls last, m.created_at
   limit 1;

  if not p_pago then
    if not found then
      return json_build_object('status', null);
    end if;
    if v_m.contrato_id is null then
      delete from public.mensalidades where id = v_m.id;
      return json_build_object('status', null);
    end if;
    update public.mensalidades
       set pago_em = null, valor_pago = null, forma_pagamento = null
     where id = v_m.id
     returning * into v_m;
    return json_build_object('id', v_m.id, 'status', v_m.status);
  end if;

  if found then
    update public.mensalidades
       set pago_em         = coalesce(pago_em, v_hoje),
           valor_pago      = coalesce(valor_pago, valor),
           forma_pagamento = coalesce(p_forma, forma_pagamento)
     where id = v_m.id
     returning * into v_m;
    return json_build_object('id', v_m.id, 'status', v_m.status);
  end if;

  -- sem mensalidade no mês: nasce paga, com o que o contrato ativo disser
  select c.filial_id, c.dia_vencimento,
         public.valor_do_contrato(p.valor, c.desconto, c.bolsa_percentual)
    into v_c_filial, v_c_dia, v_c_valor
    from public.contratos c
    join public.planos  p on p.id = c.plano_id
    join public.filiais f on f.id = c.filial_id
   where c.aluno_id = p_aluno and f.academia_id = p_academia and c.status = 'ATIVA'
   order by c.data_inicio desc
   limit 1;

  v_filial := coalesce(
    v_c_filial,
    (select am.filial_id from public.academia_membros am
      where am.academia_id = p_academia and am.user_id = p_aluno),
    (select f.id from public.filiais f
      where f.academia_id = p_academia order by f.is_matriz desc, f.created_at limit 1)
  );
  if v_filial is null then
    raise exception 'A academia ainda não tem unidade cadastrada.';
  end if;

  v_valor := coalesce(
    v_c_valor,
    p_valor_padrao,
    (select m.valor from public.mensalidades m
       join public.filiais f on f.id = m.filial_id
      where m.aluno_id = p_aluno and f.academia_id = p_academia
      order by m.competencia desc limit 1),
    0
  );
  v_dia := coalesce(v_c_dia, (select a.dia_vencimento from public.academias a where a.id = p_academia), 10);

  insert into public.mensalidades
    (contrato_id, aluno_id, filial_id, competencia, valor, vencimento, pago_em, valor_pago, forma_pagamento)
  values
    (null, p_aluno, v_filial, v_comp, v_valor, v_comp + (v_dia - 1), v_hoje, v_valor, p_forma)
  returning * into v_m;

  return json_build_object('id', v_m.id, 'status', v_m.status);
end;
$$;

comment on function public.marcar_mensalidade(uuid, uuid, date, boolean, numeric, public.forma_pagamento) is 'Controle de mensalidades: marca ou desmarca o mês como pago, com ou sem contrato.';

-- ---------------------------------------------------------------------------
-- O aluno está em dia nesta academia?
--
-- Em dia = nenhuma mensalidade VENCIDA em aberto. Enquanto o vencimento não
-- passou, ele está em dia — atraso é a conta que já venceu e não foi paga.
--
-- A comparação é pela DATA, e não pelo `status` gravado: `tg_mensalidade_status`
-- só recalcula PENDENTE→ATRASADA quando a linha é escrita, então uma
-- mensalidade que venceu ontem continua gravada como PENDENTE até alguém
-- tocá-la. Confiar no status deixaria passar exatamente quem acabou de atrasar.
--
-- A suspensa (trancamento, 03.24) fica de fora: aquele mês não é cobrado.
-- Quem não tem mensalidade nenhuma está em dia — é o caso da equipe e o das
-- academias que não usam o financeiro do aplicativo.
-- ---------------------------------------------------------------------------
create or replace function public.aluno_em_dia(p_academia uuid, p_aluno uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
      from public.mensalidades m
      join public.filiais f on f.id = m.filial_id
     where m.aluno_id = p_aluno
       and f.academia_id = p_academia
       and m.status in ('PENDENTE','ATRASADA')
       and not m.suspensa
       and m.vencimento < (now() at time zone 'America/Sao_Paulo')::date
  );
$$;

comment on function public.aluno_em_dia(uuid, uuid) is 'Verdadeiro quando a pessoa não tem mensalidade vencida em aberto nesta academia. Quem não tem mensalidade está em dia.';

-- ---------------------------------------------------------------------------
-- O que a pessoa deve HOJE — o dela e o de quem ela responde.
--
-- Alimenta o pop-up que aparece ao abrir o aplicativo. Uma linha por pessoa e
-- academia, com quantos meses estão vencidos, desde quando e o total.
--
-- `bloqueia` não é enfeite: é a chave daquela academia (03.2.2), e é ela que
-- decide o TEXTO da tela. Sem esse campo, o pop-up teria de escolher entre
-- avisar sempre que a presença está barrada — mentira nas academias que não
-- ligaram a trava — ou nunca avisar, o que o torna inútil justamente onde a
-- trava existe. Cada academia tem a sua, então a mesma pessoa pode estar
-- barrada numa e não na outra.
--
-- O RESPONSÁVEL entra junto: quem paga a mensalidade da criança é ele, e é ele
-- quem abre o aplicativo. Mesma regra de public.meus_avisos_pendentes.
--
-- "Vencida" é pela DATA, como em public.aluno_em_dia e pelo mesmo motivo: o
-- status gravado só é recalculado quando a linha é escrita, então quem venceu
-- ontem ainda está gravado como PENDENTE. O mês suspenso por trancamento fica
-- de fora — aquele mês não é cobrado.
-- ---------------------------------------------------------------------------
create or replace function public.minhas_pendencias()
returns table (
  aluno_id      uuid,
  aluno_nome    text,
  sou_eu        boolean,
  academia_id   uuid,
  academia_nome text,
  bloqueia      boolean,
  meses         integer,
  desde         date,
  total         numeric
)
language sql
stable
security definer
set search_path = public
as $$
  select m.aluno_id,
         p.nome,
         m.aluno_id = auth.uid(),
         f.academia_id,
         ac.nome,
         ac.bloquear_checkin_inadimplente,
         count(*)::integer,
         min(m.competencia),
         sum(m.valor)
    from public.mensalidades m
    join public.filiais   f  on f.id  = m.filial_id
    join public.academias ac on ac.id = f.academia_id
    join public.profiles  p  on p.id  = m.aluno_id
   where (m.aluno_id = auth.uid()
          or m.aluno_id in (select public.meus_dependentes()))
     and m.status in ('PENDENTE','ATRASADA')
     and not m.suspensa
     and m.vencimento < (now() at time zone 'America/Sao_Paulo')::date
   group by m.aluno_id, p.nome, f.academia_id, ac.nome, ac.bloquear_checkin_inadimplente
   -- quem barra a presença vem primeiro: é a pendência que tranca a pessoa na
   -- porta do tatame hoje à noite
   order by ac.bloquear_checkin_inadimplente desc, min(m.competencia);
$$;

comment on function public.minhas_pendencias() is 'Mensalidades vencidas em aberto do usuário logado e dos dependentes dele, agrupadas por pessoa e academia, com o aviso de se aquela academia barra o check-in. Alimenta o pop-up de pendência.';

-- ---------------------------------------------------------------------------
-- Quem dá retorno ao aluno (03.30): do PROFESSOR para cima.
--
-- O instrutor fica de fora de propósito: ele ajuda na aula e lança presença,
-- mas dizer a alguém como está o desempenho dele é de quem conduz o treino e
-- responde pela evolução da pessoa. É a mesma lista de `graduar` — quem avalia
-- para graduar é quem avalia no dia a dia.
--
-- plpgsql pelo 'MESTRE_ADM' (ver a nota da seção 02.1).
-- ---------------------------------------------------------------------------
create or replace function public.pode_dar_feedback(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR');
end;
$$;

comment on function public.pode_dar_feedback(uuid) is 'Quem escreve feedback para o aluno: direção e professor (o instrutor não).';

-- ---------------------------------------------------------------------------
-- O aluno leu: os feedbacks dele saem do alerta.
--
-- Chamada quando Meu perfil abre — é lá que o retorno é lido, e ler é o que
-- apaga o aviso. SECURITY DEFINER porque a tabela não tem policy de UPDATE
-- para o aluno: ele não escreve nada em feedbacks, nem o próprio "li". Sem
-- isto, marcar como lido exigiria abrir a escrita da tabela para quem só
-- deveria ler.
--
-- `p_aluno` segue o padrão do check-in: sem ele, o próprio usuário; com ele,
-- um dependente — quem abre o aplicativo pela criança é o responsável.
-- ---------------------------------------------------------------------------
create or replace function public.marcar_feedbacks_lidos(p_aluno uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alvo uuid := coalesce(p_aluno, auth.uid());
  v_n    integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.posso_agir_por(v_alvo) then
    raise exception 'Você lê os seus feedbacks ou os de um dependente seu.';
  end if;

  update public.feedbacks
     set lido_em = now()
   where aluno_id = v_alvo
     and lido_em is null;

  get diagnostics v_n = row_count;

  update public.notificacoes_fila n set lida_em = now()
    from public.feedbacks f
   where n.user_id = auth.uid() and n.lida_em is null
     and f.aluno_id = v_alvo and split_part(n.chave, ':', 1) = 'feedback'
     and split_part(n.chave, ':', 2) = f.id::text;

  return v_n;
end;
$$;

comment on function public.marcar_feedbacks_lidos(uuid) is 'Marca como lidos os feedbacks do aluno (ou de um dependente). Chamada ao abrir Meu perfil.';

-- ---------------------------------------------------------------------------
-- Feedback corrigido volta a ser NOVO.
--
-- Editar não é acertar uma vírgula: quem reescreve o retorno está dizendo
-- outra coisa, e o aluno já tinha lido a anterior. Sem isto, a correção ficaria
-- invisível — a pessoa continuaria acreditando no texto que leu da primeira vez.
--
-- Só o CONTEÚDO conta. A condição não é enfeite: `marcar_feedbacks_lidos` é um
-- update nesta mesma tabela, e um gatilho que zerasse `lido_em` em toda escrita
-- desfaria a leitura no instante em que ela fosse registrada — o alerta nunca
-- apagaria. Mudou a mensagem ou o tom, volta a não lido; mudou só o `lido_em`,
-- nada acontece aqui.
-- ---------------------------------------------------------------------------
create or replace function public.tg_feedback_editado()
returns trigger
language plpgsql
as $$
begin
  if new.mensagem is distinct from old.mensagem
     or new.tipo is distinct from old.tipo then
    new.lido_em := null;
  end if;

  return new;
end;
$$;

comment on function public.tg_feedback_editado() is 'Feedback com mensagem ou tom alterados volta a não lido, para o aluno ser avisado da correção.';

-- ---------------------------------------------------------------------------
-- Desfaz um recebimento inteiro — todas as linhas que ele escreveu.
--
-- É o que permite EXCLUIR a entrada de mensalidade no caixa como se exclui
-- qualquer lançamento, e é metade da EDIÇÃO (que é desfazer e refazer na mesma
-- transação). Sem o grupo (03.11.1), apagar a linha visível deixaria os meses
-- cobertos por um trimestral pagos por um dinheiro que não existe mais.
--
-- O id recebido pode ser DUAS coisas, e a função descobre qual:
--   * um GRUPO (recebimento_id), quando o mês foi quitado por aqui — e aí
--     todas as linhas dele são desfeitas juntas;
--   * o ID DE UMA MENSALIDADE paga, quando ela veio por outro caminho: o
--     "Baixar" da aba Mensalidades, o controle, ou um banco anterior a
--     03.11.1. Essas linhas não têm grupo, e sem este segundo caso elas
--     ficariam para sempre sem como ser corrigidas pelo caixa.
-- Um uuid não é as duas coisas ao mesmo tempo: o grupo é procurado primeiro, e
-- só quando ele não existe o id é lido como o da própria linha.
--
-- Cada linha volta ao estado que faz sentido para ela:
--   * SEM contrato, a linha só existia por causa deste pagamento — some junto;
--   * COM contrato, o mês volta a ser devido. O valor anterior foi sobrescrito
--     (os meses cobertos viraram zero) e não é recuperável, então ele é
--     reconstruído pelo contrato: é o mais próximo da verdade que existe aqui.
--
-- O status se recalcula sozinho no gatilho: sem pago_em, o mês volta a
-- PENDENTE — ou ATRASADA, se o vencimento já passou.
-- ---------------------------------------------------------------------------
create or replace function public.excluir_recebimento(p_recebimento uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ac    uuid;
  v_ids   uuid[];
  v_m     record;
  v_valor numeric(10,2);
  v_n     integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if p_recebimento is null then
    raise exception 'Recebimento não informado.';
  end if;

  -- 1) o id é um GRUPO? As linhas dele saem juntas.
  select array_agg(m.id) into v_ids
    from public.mensalidades m
   where m.recebimento_id = p_recebimento;

  -- 2) não é: então é o id de UMA mensalidade paga, sem grupo
  if v_ids is null then
    select array[m.id] into v_ids
      from public.mensalidades m
     where m.id = p_recebimento
       and m.pago_em is not null;
  end if;

  if v_ids is null then
    raise exception 'Este recebimento não existe mais.';
  end if;

  -- a academia sai das próprias linhas: quem chama manda só o id
  select f.academia_id into v_ac
    from public.mensalidades m
    join public.filiais f on f.id = m.filial_id
   where m.id = any(v_ids)
   limit 1;

  if not public.pode_gerir_academia(v_ac) then
    raise exception 'Desfazer um recebimento é da direção da academia.';
  end if;

  for v_m in
    select m.id, m.contrato_id from public.mensalidades m
     where m.id = any(v_ids)
  loop
    if v_m.contrato_id is null then
      delete from public.mensalidades where id = v_m.id;
    else
      select public.valor_do_contrato(p.valor, c.desconto, c.bolsa_percentual)
        into v_valor
        from public.contratos c
        join public.planos p on p.id = c.plano_id
       where c.id = v_m.contrato_id;

      update public.mensalidades
         set pago_em         = null,
             valor_pago      = null,
             forma_pagamento = null,
             valor           = coalesce(v_valor, valor),
             recebimento_id  = null,
             plano_id        = null,
             observacao      = null
       where id = v_m.id;
    end if;

    v_n := v_n + 1;
  end loop;

  return json_build_object('meses', v_n);
end;
$$;

comment on function public.excluir_recebimento(uuid) is 'Desfaz um recebimento de mensalidade: o grupo inteiro (recebimento_id) ou, quando não há grupo, a mensalidade paga informada pelo id. Apaga as linhas que só existiam por causa do pagamento e reabre as do contrato, com o valor reconstruído.';

-- ---------------------------------------------------------------------------
-- Recebeu a mensalidade: quantos meses aquele dinheiro cobre.
--
-- É a entrada de MENSALIDADE do caixa. Ela NÃO vira um lançamento avulso, e
-- isso é essencial: `resumo_financeiro` soma as mensalidades pagas MAIS os
-- lançamentos de entrada. Gravar nos dois lugares contaria o mesmo dinheiro
-- duas vezes e inflaria a receita do mês.
--
-- DUAS DATAS, e elas não são a mesma coisa. `p_pago_em` é quando o dinheiro
-- entrou — é o que o caixa conta no mês. `p_competencia` é a VIGÊNCIA: o mês
-- que está sendo pago. Pagar em agosto a mensalidade de setembro (antecipação)
-- e pagar em setembro a de julho (retroativo, atrasado) são rotina numa
-- academia; tratando as duas como uma só, o mês quitado seria sempre o do
-- caixa e o controle mentiria. Sem vigência informada, vale o mês do
-- recebimento.
--
-- A periodicidade do plano diz quantos meses aquele pagamento cobre, contados
-- A PARTIR DA VIGÊNCIA: o trimestral com vigência em setembro cobre setembro,
-- outubro e novembro — o mês da vigência e dois para a frente.
--
-- O primeiro mês recebe o valor inteiro; os demais entram ZERADOS e já pagos.
-- Zerados porque o dinheiro entrou uma vez só — se cada mês coberto carregasse
-- o valor cheio, a receita do trimestre apareceria triplicada. E já pagos
-- porque é isso que deixa o aluno liberado (public.aluno_em_dia) até o fim da
-- cobertura, sem ninguém precisar marcar mês a mês.
--
-- O VALOR PODE SER ZERO. O bolsista integral paga R$ 0,00 e mesmo assim tem
-- mensalidade: o mês precisa constar como pago, senão ele aparece devendo e,
-- com a trava ligada, é barrado na porta do tatame por uma dívida que não
-- existe. Zero entra no caixa somando zero — não infla receita nenhuma.
-- ---------------------------------------------------------------------------
create or replace function public.receber_mensalidade(
  p_academia   uuid,
  p_aluno      uuid,
  p_plano      uuid,
  p_pago_em    date,
  p_valor      numeric,
  -- o mês que está sendo pago; nulo = o mês do recebimento
  p_competencia date default null,
  p_forma      public.forma_pagamento default null,
  p_observacao text default null,
  -- editar: o recebimento anterior que este substitui
  p_substitui  uuid default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p        public.planos%rowtype;
  v_m        public.mensalidades%rowtype;
  v_meses    integer;
  v_comp     date;
  v_mes      date;
  v_i        integer;
  v_filial   uuid;
  v_contrato uuid;
  v_dia      smallint;
  v_valor    numeric(10,2) := round(coalesce(p_valor, 0), 2);
  v_obs      text := nullif(btrim(coalesce(p_observacao, '')), '');
  v_cobre    text;
  -- o grupo desta gravação: vai em todas as linhas que ela escrever
  v_receb    uuid := gen_random_uuid();
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'Receber mensalidade é da direção da academia.';
  end if;

  if p_pago_em is null then
    raise exception 'Informe a data em que o valor foi recebido: é ela que define o mês da mensalidade.';
  end if;
  -- ZERO é válido, e não é caso de borda: o bolsista integral (100%) tem
  -- mensalidade de R$ 0,00, e o mês dele PRECISA ser registrado — é o registro
  -- que o mantém em dia e libera o check-in (public.aluno_em_dia). Recusar zero
  -- obrigaria a direção a inventar um centavo para conseguir lançar o mês.
  if v_valor < 0 then
    raise exception 'O valor não pode ser negativo.';
  end if;

  select * into v_p from public.planos where id = p_plano and academia_id = p_academia;
  if not found then
    raise exception 'Plano não encontrado nesta academia.';
  end if;

  if not exists (select 1 from public.academia_membros am
                  where am.academia_id = p_academia and am.user_id = p_aluno) then
    raise exception 'Esta pessoa não participa desta academia.';
  end if;

  -- EDITAR é desfazer e refazer, e o desfazer vem DEPOIS de tudo que pode
  -- recusar a gravação: plano inexistente, pessoa de fora, valor zerado. A
  -- transação protegeria de qualquer jeito — um `raise` aqui desfaria o
  -- desfazer —, mas depender disso é deixar a ordem certa por acidente, e
  -- quem ler depois teria de descobrir sozinho que está seguro.
  if p_substitui is not null then
    perform public.excluir_recebimento(p_substitui);
  end if;

  v_meses := case v_p.periodicidade::text
               when 'MENSAL'     then 1
               when 'TRIMESTRAL' then 3
               when 'SEMESTRAL'  then 6
               when 'ANUAL'      then 12
               else 1   -- AVULSO não é recorrente: cobre só o mês recebido
             end;

  -- a vigência manda; sem ela, o mês em que o dinheiro entrou
  v_comp := date_trunc('month', coalesce(p_competencia, p_pago_em)::timestamp)::date;

  -- a unidade e o contrato saem do contrato ATIVO; sem ele, do vínculo com a
  -- academia; por fim, da matriz. Mesma escada de public.marcar_mensalidade.
  select c.id, c.filial_id, c.dia_vencimento
    into v_contrato, v_filial, v_dia
    from public.contratos c
    join public.filiais f on f.id = c.filial_id
   where c.aluno_id = p_aluno and f.academia_id = p_academia and c.status = 'ATIVA'
   order by c.data_inicio desc
   limit 1;

  v_filial := coalesce(
    v_filial,
    (select am.filial_id from public.academia_membros am
      where am.academia_id = p_academia and am.user_id = p_aluno),
    (select f.id from public.filiais f
      where f.academia_id = p_academia order by f.is_matriz desc, f.created_at limit 1)
  );
  if v_filial is null then
    raise exception 'A academia ainda não tem unidade cadastrada.';
  end if;

  v_dia := coalesce(v_dia, (select a.dia_vencimento from public.academias a where a.id = p_academia), 10);

  v_cobre := format('Coberto pelo plano %s (%s) com vigência em %s, recebido em %s.',
                    v_p.nome, lower(v_p.periodicidade::text),
                    to_char(v_comp, 'MM/YYYY'), to_char(p_pago_em, 'DD/MM/YYYY'));

  for v_i in 0 .. v_meses - 1 loop
    v_mes := (v_comp + make_interval(months => v_i))::date;

    -- a mensalidade daquele mês nesta academia, se já existir. A chave única
    -- (aluno, competência, contrato) NÃO protege quando contrato_id é nulo —
    -- no PostgreSQL, nulos são distintos entre si —, então a busca vem antes
    -- do insert, como em marcar_mensalidade.
    select m.* into v_m
      from public.mensalidades m
      join public.filiais f on f.id = m.filial_id
     where m.aluno_id = p_aluno
       and f.academia_id = p_academia
       and m.competencia = v_mes
       and m.status <> 'CANCELADA'
     order by (m.status = 'PAGA') desc, m.contrato_id nulls last, m.created_at
     limit 1;

    if found then
      update public.mensalidades
         set valor           = case when v_i = 0 then v_valor else 0 end,
             pago_em         = p_pago_em,
             valor_pago      = case when v_i = 0 then v_valor else 0 end,
             forma_pagamento = coalesce(p_forma, forma_pagamento),
             -- coberto pelo pagamento: o trancamento daquele mês deixa de valer
             suspensa        = false,
             -- o grupo e o plano: é por eles que este recebimento é desfeito
             -- ou editado depois (03.11.1)
             recebimento_id  = v_receb,
             plano_id        = v_p.id,
             observacao      = case when v_i = 0 then coalesce(v_obs, observacao) else v_cobre end
       where id = v_m.id;
    else
      insert into public.mensalidades
        (contrato_id, aluno_id, filial_id, competencia, valor, vencimento,
         pago_em, valor_pago, forma_pagamento, observacao,
         recebimento_id, plano_id)
      values
        (v_contrato, p_aluno, v_filial, v_mes,
         case when v_i = 0 then v_valor else 0 end,
         v_mes + (v_dia - 1),
         p_pago_em,
         case when v_i = 0 then v_valor else 0 end,
         p_forma,
         case when v_i = 0 then v_obs else v_cobre end,
         v_receb, v_p.id);
    end if;
  end loop;

  return json_build_object(
    'meses',      v_meses,
    'valor',      v_valor,
    'plano',      v_p.nome,
    'de',         v_comp,
    'ate',        (v_comp + make_interval(months => v_meses - 1))::date,
    'recebimento', v_receb
  );
end;
$$;

comment on function public.receber_mensalidade(uuid, uuid, uuid, date, numeric, date, public.forma_pagamento, text, uuid) is 'Caixa: recebe a mensalidade de um aluno por um plano. Grava em mensalidades (nunca em lancamentos, para não contar duas vezes) e cobre os meses da periodicidade a partir da VIGÊNCIA — o primeiro com o valor, os demais zerados e já pagos. A vigência separa antecipação e pagamento retroativo da data do recebimento. Aceita valor zero: é a mensalidade do bolsista integral.';

-- ---------------------------------------------------------------------------
-- Dia de corte da academia. Com `p_aplicar`, ajusta também os contratos
-- ativos e o vencimento das mensalidades em aberto (o trigger de status
-- recalcula quem passa a estar, ou deixa de estar, em atraso). Devolve quantas
-- mensalidades foram ajustadas.
-- ---------------------------------------------------------------------------
create or replace function public.definir_vencimento_academia(
  p_academia uuid,
  p_dia      integer,
  p_aplicar  boolean default false
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'Definir o vencimento é da direção da academia.';
  end if;
  if p_dia is null or p_dia not between 1 and 28 then
    raise exception 'O dia de vencimento vai de 1 a 28 — os dias 29, 30 e 31 não existem em todo mês.';
  end if;

  update public.academias set dia_vencimento = p_dia where id = p_academia;

  if coalesce(p_aplicar, false) then
    update public.contratos c
       set dia_vencimento = p_dia
      from public.filiais f
     where f.id = c.filial_id and f.academia_id = p_academia and c.status = 'ATIVA';

    update public.mensalidades m
       set vencimento = m.competencia + (p_dia - 1)
      from public.filiais f
     where f.id = m.filial_id and f.academia_id = p_academia
       and m.status in ('PENDENTE','ATRASADA');
    get diagnostics v_n = row_count;
  end if;

  return v_n;
end;
$$;

comment on function public.definir_vencimento_academia(uuid, integer, boolean) is 'Define o dia de corte das mensalidades da academia; opcionalmente aplica aos contratos ativos e às mensalidades em aberto.';

-- ---------------------------------------------------------------------------
-- Loja: reservar um produto.
--
-- SECURITY DEFINER porque desconta o estoque (a policy de produtos é só da
-- direção) e porque pedidos_loja não tem policy de INSERT. Por isso tudo é
-- validado aqui: a pessoa participa da academia, o produto está à venda e o
-- tamanho é um dos oferecidos. Sem estoque suficiente o pedido vira
-- encomenda, em vez de ser recusado. `for update` trava a linha do produto:
-- dois pedidos simultâneos não levam a mesma última unidade.
-- ---------------------------------------------------------------------------
create or replace function public.pedir_produto(
  p_produto    uuid,
  p_tamanho    text    default null,
  p_quantidade integer default 1,
  p_observacao text    default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p   public.produtos%rowtype;
  v_qtd integer := coalesce(p_quantidade, 1);
  v_tam text    := nullif(upper(btrim(coalesce(p_tamanho, ''))), '');
  v_obs text    := nullif(btrim(coalesce(p_observacao, '')), '');
  v_id  uuid;
  v_encomenda boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para fazer o pedido.';
  end if;

  select * into v_p from public.produtos where id = p_produto for update;
  if not found or not v_p.ativo then
    raise exception 'Este produto não está mais à venda.';
  end if;

  if v_p.academia_id not in (select public.minhas_academias()) then
    raise exception 'A loja é dos integrantes da academia.';
  end if;

  if v_qtd not between 1 and 20 then
    raise exception 'A quantidade vai de 1 a 20.';
  end if;

  if cardinality(v_p.tamanhos) > 0 then
    if v_tam is null or not (v_tam = any (v_p.tamanhos)) then
      raise exception 'Escolha um dos tamanhos disponíveis.';
    end if;
  else
    v_tam := null;
  end if;

  if v_obs is not null and char_length(v_obs) > 300 then
    raise exception 'A observação pode ter no máximo 300 caracteres.';
  end if;

  -- com estoque, desconta; sem estoque suficiente, vira ENCOMENDA — a
  -- academia providencia o produto, e o estoque não é tocado
  if v_p.estoque is not null then
    if v_p.estoque >= v_qtd then
      update public.produtos set estoque = estoque - v_qtd where id = v_p.id;
    else
      v_encomenda := true;
    end if;
  end if;

  insert into public.pedidos_loja
    (academia_id, produto_id, user_id, produto_nome, preco_unitario, tamanho, quantidade, observacao, encomenda)
  values
    (v_p.academia_id, v_p.id, auth.uid(), v_p.nome,
     coalesce(v_p.preco_promocional, v_p.preco), v_tam, v_qtd, v_obs, v_encomenda)
  returning id into v_id;

  return json_build_object('id', v_id, 'encomenda', v_encomenda);
end;
$$;

comment on function public.pedir_produto(uuid, text, integer, text) is 'Loja: reserva um produto para o usuário logado, validando tamanho e estoque.';

-- O comprador desiste enquanto a academia ainda não tratou o pedido. O
-- estoque volta pelo trigger tg_pedido_loja.
create or replace function public.cancelar_pedido_loja(p_pedido uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  update public.pedidos_loja
     set status = 'CANCELADO'
   where id = p_pedido and user_id = auth.uid() and status = 'PENDENTE';

  if not found then
    raise exception 'Só dá para cancelar enquanto o pedido está aguardando a academia. Fale com a recepção.';
  end if;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- Mudou a situação do pedido: registra quem tratou e, se foi cancelado,
-- devolve a quantidade ao estoque. Cancelado não volta — reabrir exigiria
-- descontar o estoque de novo, e aí o certo é um pedido novo.
-- SECURITY DEFINER: o comprador cancela (pela função acima) sem poder
-- escrever em produtos.
-- ---------------------------------------------------------------------------
create or replace function public.tg_pedido_loja()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status then
    if old.status = 'CANCELADO' then
      raise exception 'Pedido cancelado não volta. Faça um novo pedido.';
    end if;

    new.tratado_por := auth.uid();
    new.tratado_em  := now();

    -- encomenda não saiu do estoque: cancelada, também não volta nada
    if new.status = 'CANCELADO' and new.produto_id is not null and not old.encomenda then
      update public.produtos
         set estoque = estoque + old.quantidade
       where id = new.produto_id and estoque is not null;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Marketplace PÚBLICO: os anúncios das pessoas e os produtos das lojas.
--
-- Junto com as vitrines, é o que o schema expõe ao visitante (seção 10).
-- SECURITY DEFINER porque as duas tabelas são fechadas: sai só o que o item
-- mostra na página. Do anunciante, só o primeiro nome; o contato é o WhatsApp
-- que ele pôs no anúncio. Da loja, o nome da academia e o telefone dela.
--
-- Produto entra se estiver à venda, com o marketplace ligado, com estoque (ou
-- sem controle) e a academia ativa. A cidade é a da unidade matriz.
-- ---------------------------------------------------------------------------
create or replace function public.marketplace()
returns table (
  origem            text,
  item_id           uuid,
  titulo            text,
  descricao         text,
  categoria         text,
  tipo              text,
  preco             numeric,
  preco_promocional numeric,
  condicao          text,
  tamanhos          text[],
  fotos             text[],
  cidade            text,
  uf                text,
  vendedor          text,
  academia_slug     text,
  contato           text,
  publicado_em      timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select x.*
    from (
      select 'ANUNCIO'::text                                              as origem,
             an.id                                                        as item_id,
             an.titulo                                                    as titulo,
             an.descricao                                                 as descricao,
             an.categoria                                                 as categoria,
             an.tipo                                                      as tipo,
             an.preco::numeric                                            as preco,
             null::numeric                                                as preco_promocional,
             an.condicao                                                  as condicao,
             case when an.tamanho is null then '{}'::text[] else array[an.tamanho] end as tamanhos,
             an.fotos                                                     as fotos,
             an.cidade                                                    as cidade,
             an.uf::text                                                  as uf,
             nullif(split_part(btrim(p.nome), ' ', 1), '')                as vendedor,
             null::text                                                   as academia_slug,
             regexp_replace(an.whatsapp, '\D', '', 'g')                   as contato,
             an.created_at                                                as publicado_em
        from public.anuncios an
        join public.profiles p on p.id = an.user_id
       where an.status = 'ATIVO'
         and p.status = 'ATIVO'
      union all
      select 'LOJA'::text,
             pr.id,
             pr.nome,
             pr.descricao,
             pr.categoria,
             'VENDA'::text,
             pr.preco::numeric,
             pr.preco_promocional::numeric,
             'NOVO'::text,
             pr.tamanhos,
             pr.fotos,
             mf.cidade,
             mf.uf::text,
             a.nome,
             a.slug,
             nullif(regexp_replace(coalesce(nullif(btrim(a.telefone), ''), mf.telefone, ''), '\D', '', 'g'), ''),
             pr.created_at
        from public.produtos pr
        join public.academias a on a.id = pr.academia_id
        left join lateral (
          select f.cidade, f.uf, f.telefone
            from public.filiais f
           where f.academia_id = a.id and f.status = 'ATIVO'
           order by f.is_matriz desc, f.created_at
           limit 1
        ) mf on true
       where pr.ativo
         and pr.no_marketplace
         and a.status = 'ATIVO'
         and (pr.estoque is null or pr.estoque > 0)
    ) x
   order by x.publicado_em desc
   limit 1000;
$$;

comment on function public.marketplace() is 'Marketplace público: anúncios ativos das pessoas e produtos das lojas marcados para o marketplace.';

-- Até 20 anúncios ativos por pessoa: o marketplace é aberto, e o freio evita
-- que uma conta só entupa a página. A UF sai sempre em maiúsculas.
create or replace function public.tg_anuncio_limite()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_checar boolean := new.status = 'ATIVO';
begin
  -- reativar um anúncio conta; editar um que já estava no ar, não
  -- (IF aninhado: no INSERT não há OLD)
  if tg_op = 'UPDATE' then
    if old.status = 'ATIVO' then
      v_checar := false;
    end if;
  end if;

  if v_checar and (select count(*) from public.anuncios a
                    where a.user_id = new.user_id and a.status = 'ATIVO'
                      and a.id is distinct from new.id) >= 20 then
    raise exception 'Cada pessoa pode ter até 20 anúncios no ar. Encerre ou pause algum para publicar outro.';
  end if;

  new.uf := upper(nullif(btrim(coalesce(new.uf, '')), ''));
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Treino livre
-- ---------------------------------------------------------------------------

-- Pode publicar treino livre por esta academia? A direção e o professor —
-- quem abre o tatame. plpgsql pelo 'MESTRE_ADM' (ver a nota da seção 02.1).
create or replace function public.pode_publicar_treino_livre(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM', 'MESTRE_ADM', 'MESTRE', 'PROFESSOR');
end;
$$;

-- A unidade tem de ser da academia (sem isto, dava para "abrir o tatame" no
-- endereço de outra), quem publicou é quem está logado, e não se publica um
-- treino de dia único numa data que já passou.
create or replace function public.tg_treino_livre()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.filiais f
                  where f.id = new.filial_id and f.academia_id = new.academia_id) then
    raise exception 'A unidade escolhida não é desta academia.';
  end if;

  new.titulo    := btrim(new.titulo);
  new.descricao := nullif(btrim(coalesce(new.descricao, '')), '');
  new.contato   := nullif(btrim(coalesce(new.contato, '')), '');
  if new.recorrencia = 'UNICO' then
    new.ate := null;
  end if;

  -- IF aninhado: no INSERT não há OLD
  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
    if new.recorrencia = 'UNICO' and new.data < (now() at time zone 'America/Sao_Paulo')::date then
      raise exception 'A data do treino livre já passou.';
    end if;
  else
    new.created_by := old.created_by;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Treino livre PÚBLICO: onde e quando tem tatame aberto.
--
-- Junto com as vitrines e o marketplace, é o que o schema expõe ao visitante
-- (seção 10). SECURITY DEFINER porque a tabela é fechada: sai o que o cartaz
-- mostraria — o treino, a academia e o endereço da unidade —, nada de quem
-- publicou. Publicar é o opt-in: o endereço sai mesmo que a unidade não
-- esteja na vitrine (`na_vitrine` diz se o link "conhecer a academia" existe).
--
-- Cada treino vem com a PRÓXIMA data, no fuso de São Paulo: o de dia único
-- some depois que acaba; o semanal pula para a semana seguinte e some depois
-- do `ate`.
-- ---------------------------------------------------------------------------
create or replace function public.treinos_livres_publicos()
returns table (
  treino_id     uuid,
  titulo        text,
  descricao     text,
  tipo          text,
  publico       text,
  faixa_minima  text,
  recorrencia   text,
  dia_semana    smallint,
  proxima_data  date,
  ate           date,
  hora_inicio   time,
  hora_fim      time,
  valor         numeric,
  vagas         integer,
  academia_nome text,
  academia_slug text,
  academia_logo text,
  filial_id     uuid,
  filial_nome   text,
  logradouro    text,
  numero        text,
  bairro        text,
  cidade        text,
  uf            text,
  cep           text,
  latitude      numeric,
  longitude     numeric,
  contato       text,
  na_vitrine    boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select t.id, t.titulo, t.descricao, t.tipo, t.publico, t.faixa_minima::text,
         t.recorrencia, extract(dow from t.data)::smallint, p.d, t.ate,
         t.hora_inicio, t.hora_fim, t.valor::numeric, t.vagas,
         a.nome, a.slug, coalesce(f.logo_url, a.logo_url),
         f.id, f.nome, f.logradouro, f.numero, f.bairro, f.cidade, f.uf::text, f.cep,
         f.latitude::numeric, f.longitude::numeric,
         nullif(regexp_replace(coalesce(t.contato, nullif(btrim(f.telefone), ''), a.telefone, ''), '\D', '', 'g'), ''),
         f.no_mapa
    from public.treinos_livres t
    join public.filiais   f on f.id = t.filial_id
    join public.academias a on a.id = t.academia_id
    cross join lateral (
      select (now() at time zone 'America/Sao_Paulo')::date as hoje,
             (now() at time zone 'America/Sao_Paulo')::time as agora
    ) n
    -- semanal: o primeiro dia da semana certo a partir de hoje (ou do começo)
    cross join lateral (select greatest(t.data, n.hoje) as base) b
    cross join lateral (
      select b.base + ((extract(dow from t.data)::int - extract(dow from b.base)::int + 7) % 7) as d1
    ) c
    cross join lateral (
      select case
               when t.recorrencia = 'UNICO' then
                 case when t.data > n.hoje or (t.data = n.hoje and t.hora_fim > n.agora) then t.data end
               -- o de hoje já acabou: vale o da semana que vem
               when c.d1 = n.hoje and t.hora_fim <= n.agora then c.d1 + 7
               else c.d1
             end as d
    ) p
   where t.ativo
     and f.status = 'ATIVO'
     and a.status = 'ATIVO'
     and p.d is not null
     and (t.ate is null or p.d <= t.ate)
   order by p.d, t.hora_inicio, a.nome
   limit 500;
$$;

comment on function public.treinos_livres_publicos() is 'Treino livre público: os publicados, cada um com a próxima data, e só o que o cartaz mostraria.';

-- ---------------------------------------------------------------------------
-- Trancar a matrícula.
--
-- A partir de `p_inicio`: o que está em aberto e venceria dali para a frente
-- fica suspenso (não é cobrado); o que já foi pago para esse período vira
-- crédito (continua pago, marcado como suspenso, e é reposicionado na volta).
-- O que venceu antes do início continua devido.
-- ---------------------------------------------------------------------------
create or replace function public.trancar_matricula(
  p_contrato uuid,
  p_inicio   date default null,
  p_retorno  date default null,
  p_motivo   text default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c      public.contratos%rowtype;
  v_ac     uuid;
  v_inicio date := coalesce(p_inicio, (now() at time zone 'America/Sao_Paulo')::date);
  v_susp   integer := 0;
  v_cred   integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_c from public.contratos where id = p_contrato for update;
  if not found then
    raise exception 'Contrato não encontrado.';
  end if;

  select academia_id into v_ac from public.filiais where id = v_c.filial_id;
  if not public.pode_gerir_academia(v_ac) then
    raise exception 'Trancar matrícula é da direção da academia.';
  end if;
  if v_c.status <> 'ATIVA' then
    raise exception 'Só dá para trancar uma matrícula ativa.';
  end if;
  if p_retorno is not null and p_retorno <= v_inicio then
    raise exception 'A volta prevista precisa ser depois do início do trancamento.';
  end if;

  insert into public.trancamentos (contrato_id, aluno_id, academia_id, inicio, retorno_previsto, motivo, created_by)
  values (v_c.id, v_c.aluno_id, v_ac, v_inicio, p_retorno, nullif(btrim(coalesce(p_motivo, '')), ''), auth.uid());

  update public.contratos set status = 'TRANCADA' where id = v_c.id;

  -- em aberto que venceria durante o trancamento: suspensa, não cobrada
  update public.mensalidades
     set status     = 'CANCELADA',
         suspensa   = true,
         observacao = concat_ws(' · ', nullif(observacao, ''), 'Suspensa: matrícula trancada')
   where contrato_id = v_c.id
     and status in ('PENDENTE','ATRASADA')
     and vencimento >= v_inicio;
  get diagnostics v_susp = row_count;

  -- já paga para esse período: vira crédito para quando ele voltar
  update public.mensalidades
     set suspensa   = true,
         observacao = concat_ws(' · ', nullif(observacao, ''), 'Crédito: paga antes do trancamento')
   where contrato_id = v_c.id
     and status = 'PAGA'
     and vencimento >= v_inicio
     and not suspensa;
  get diagnostics v_cred = row_count;

  return json_build_object('suspensas', v_susp, 'creditos', v_cred);
end;
$$;

comment on function public.trancar_matricula(uuid, date, date, text) is 'Tranca a matrícula: suspende o que está em aberto e guarda como crédito o que já foi pago para o período.';

-- ---------------------------------------------------------------------------
-- Reativar: o aluno voltou.
--
-- Os créditos ocupam os primeiros meses livres a partir da volta; o resto do
-- período trancado não é cobrado (as suspensas antigas continuam canceladas).
-- A troca de mês é feita em dois passos: a chave única (aluno, competência,
-- contrato) não aceitaria um crédito "pular" para o mês de outro no meio do
-- caminho. Depois, gerar_mensalidades refaz as próximas cobranças.
-- ---------------------------------------------------------------------------
create or replace function public.reativar_matricula(
  p_contrato uuid,
  p_retorno  date default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c     public.contratos%rowtype;
  v_ac    uuid;
  v_hoje  date := (now() at time zone 'America/Sao_Paulo')::date;
  v_volta date := coalesce(p_retorno, (now() at time zone 'America/Sao_Paulo')::date);
  v_mes   date;
  v_alvo  date;
  v_t     public.trancamentos%rowtype;
  v_cred  record;
  v_n     integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_c from public.contratos where id = p_contrato for update;
  if not found then
    raise exception 'Contrato não encontrado.';
  end if;

  select academia_id into v_ac from public.filiais where id = v_c.filial_id;
  if not public.pode_gerir_academia(v_ac) then
    raise exception 'Reativar matrícula é da direção da academia.';
  end if;
  if v_c.status <> 'TRANCADA' then
    raise exception 'Esta matrícula não está trancada.';
  end if;
  if v_volta > v_hoje then
    raise exception 'A volta ainda não aconteceu: deixe a matrícula trancada com a volta prevista e reative no dia.';
  end if;

  select * into v_t from public.trancamentos
   where contrato_id = v_c.id and fim is null
   order by inicio desc limit 1;
  if found and v_volta < v_t.inicio then
    raise exception 'A volta não pode ser antes do início do trancamento (%).', to_char(v_t.inicio, 'DD/MM/YYYY');
  end if;

  v_mes := date_trunc('month', v_volta::timestamp)::date;

  -- o que estava em aberto ou suspenso da volta em diante sai: os créditos
  -- ocupam os primeiros meses, e gerar_mensalidades refaz os seguintes
  delete from public.mensalidades
   where contrato_id = v_c.id
     and status <> 'PAGA'
     and competencia >= v_mes;

  -- passo 1: os créditos saem da frente (para 1900, em ordem)
  update public.mensalidades m
     set competencia = (date '1900-01-01' + make_interval(months => s.ord))::date
    from (select id, (row_number() over (order by competencia))::int - 1 as ord
            from public.mensalidades
           where contrato_id = v_c.id and status = 'PAGA' and suspensa) s
   where m.id = s.id;

  -- passo 2: cada crédito vai para o próximo mês livre a partir da volta
  v_alvo := v_mes;
  for v_cred in
    select id from public.mensalidades
     where contrato_id = v_c.id and status = 'PAGA' and suspensa
     order by competencia
  loop
    while exists (select 1 from public.mensalidades
                   where contrato_id = v_c.id and competencia = v_alvo) loop
      v_alvo := (v_alvo + interval '1 month')::date;
    end loop;

    update public.mensalidades
       set competencia = v_alvo,
           vencimento  = v_alvo + (v_c.dia_vencimento - 1),
           suspensa    = false,
           observacao  = concat_ws(' · ', nullif(observacao, ''), 'Crédito aplicado na volta')
     where id = v_cred.id;

    v_n    := v_n + 1;
    v_alvo := (v_alvo + interval '1 month')::date;
  end loop;

  update public.contratos set status = 'ATIVA' where id = v_c.id;
  update public.trancamentos set fim = v_volta where contrato_id = v_c.id and fim is null;

  -- as próximas cobranças; os meses já ocupados pelo crédito são pulados
  perform public.gerar_mensalidades(v_c.id, v_n + 3);

  return json_build_object('creditos', v_n);
end;
$$;

comment on function public.reativar_matricula(uuid, date) is 'Reativa a matrícula trancada: aplica os créditos a partir da volta e gera as próximas mensalidades.';

-- ---------------------------------------------------------------------------
-- Encerrar: o aluno parou de treinar.
--
-- A matrícula fecha na data de saída; o que ainda iria vencer é cancelado. O
-- que já foi pago à frente continua pago — a devolução, se houver, é
-- combinada fora do app (a função informa quantos meses são). Opcionalmente,
-- o vínculo com a academia fica inativo.
-- ---------------------------------------------------------------------------
create or replace function public.encerrar_matricula(
  p_contrato uuid,
  p_data     date    default null,
  p_motivo   text    default null,
  p_inativar boolean default false
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c      public.contratos%rowtype;
  v_ac     uuid;
  v_data   date := coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date);
  v_canc   integer := 0;
  v_pagas  integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_c from public.contratos where id = p_contrato for update;
  if not found then
    raise exception 'Contrato não encontrado.';
  end if;

  select academia_id into v_ac from public.filiais where id = v_c.filial_id;
  if not public.pode_gerir_academia(v_ac) then
    raise exception 'Encerrar matrícula é da direção da academia.';
  end if;
  if v_c.status not in ('ATIVA','TRANCADA') then
    raise exception 'Esta matrícula já está encerrada.';
  end if;
  if v_data < v_c.data_inicio then
    raise exception 'A saída não pode ser antes do início do contrato (%).', to_char(v_c.data_inicio, 'DD/MM/YYYY');
  end if;

  update public.contratos
     set status = 'CANCELADA', data_fim = v_data, motivo_saida = nullif(btrim(coalesce(p_motivo, '')), '')
   where id = v_c.id;

  update public.trancamentos set fim = v_data where contrato_id = v_c.id and fim is null;

  update public.mensalidades
     set status     = 'CANCELADA',
         observacao = concat_ws(' · ', nullif(observacao, ''), 'Cancelada: matrícula encerrada')
   where contrato_id = v_c.id
     and status in ('PENDENTE','ATRASADA')
     and vencimento >= v_data;
  get diagnostics v_canc = row_count;

  select count(*) into v_pagas
    from public.mensalidades
   where contrato_id = v_c.id and status = 'PAGA' and (vencimento >= v_data or suspensa);

  if coalesce(p_inativar, false) then
    update public.academia_membros
       set status = 'INATIVO'
     where academia_id = v_ac and user_id = v_c.aluno_id;
  end if;

  return json_build_object('canceladas', v_canc, 'pagas_a_frente', v_pagas);
end;
$$;

comment on function public.encerrar_matricula(uuid, date, text, boolean) is 'Encerra a matrícula: cancela o que venceria depois da saída e, se pedido, inativa o aluno na academia.';

-- ---------------------------------------------------------------------------
-- O CAIXA (03.28): quem lê, quem lança, o que já aconteceu e o que vem.
--
-- Quem LÊ é quem cuida do dinheiro — a direção e o professor, a mesma lista de
-- verFinanceiro. Quem LANÇA é a direção (gerenciarFinanceiro, que é
-- pode_gerir_academia). As funções abaixo são SECURITY DEFINER porque somam
-- dados de todas as unidades; por isso conferem a permissão na primeira linha.
-- ---------------------------------------------------------------------------
create or replace function public.pode_ver_financeiro(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR');
end;
$$;

comment on function public.pode_ver_financeiro(uuid) is 'Quem enxerga o caixa da academia: direção e professor (a mesma lista de verFinanceiro).';

-- A unidade do lançamento tem de ser da academia dele; sem unidade, é da
-- academia inteira. E a competência é sempre o dia 1 do mês.
create or replace function public.tg_lancamento_valido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.filial_id is not null and not exists (
       select 1 from public.filiais f
        where f.id = new.filial_id and f.academia_id = new.academia_id
     ) then
    raise exception 'A unidade escolhida não é desta academia.';
  end if;

  new.descricao := btrim(new.descricao);
  new.categoria := upper(btrim(coalesce(nullif(new.categoria, ''), 'OUTRO')));

  if tg_table_name = 'lancamentos' then
    new.competencia := date_trunc('month', coalesce(new.competencia, new.vencimento, current_date)::timestamp)::date;
    -- entrada não tem natureza fixa/variável: isso é conversa de custo
    if new.tipo = 'ENTRADA' then
      new.natureza := 'VARIAVEL';
    end if;
    -- a pessoa é da academia do lançamento. No update, só se ela MUDOU: quem
    -- já saiu da academia não pode travar a correção de um lançamento antigo
    if new.aluno_id is not null then
      if tg_op = 'INSERT' or new.aluno_id is distinct from (to_jsonb(old) ->> 'aluno_id')::uuid then
        if not exists (select 1 from public.academia_membros am
                        where am.academia_id = new.academia_id and am.user_id = new.aluno_id) then
          raise exception 'A pessoa escolhida não participa desta academia.';
        end if;
      end if;
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.created_by := coalesce(auth.uid(), new.created_by);
  else
    new.created_by := old.created_by;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Os custos fixos do mês viram lançamentos.
--
-- Chamada pela tela ao abrir o mês (e quantas vezes quiser: o índice único
-- recorrente_id + competência impede duplicar). Cada um nasce EM ABERTO, com
-- vencimento no dia do modelo — quem paga marca depois.
-- ---------------------------------------------------------------------------
create or replace function public.gerar_lancamentos_do_mes(
  p_academia    uuid,
  p_competencia date default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mes date := date_trunc('month',
                  coalesce(p_competencia, (now() at time zone 'America/Sao_Paulo')::date)::timestamp)::date;
  v_n   integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'Lançar no caixa é da direção da academia.';
  end if;

  insert into public.lancamentos
    (academia_id, filial_id, tipo, natureza, categoria, descricao, valor,
     competencia, vencimento, recorrente_id, created_by)
  select r.academia_id, r.filial_id, r.tipo, r.natureza, r.categoria, r.descricao, r.valor,
         v_mes, v_mes + (r.dia_vencimento - 1), r.id, auth.uid()
    from public.lancamentos_recorrentes r
   where r.academia_id = p_academia
     and r.ativo
     and r.inicio <= (v_mes + interval '1 month - 1 day')::date
     and (r.fim is null or r.fim >= v_mes)
  on conflict do nothing;

  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

comment on function public.gerar_lancamentos_do_mes(uuid, date) is 'Cria os lançamentos do mês a partir dos custos fixos cadastrados. Rodar de novo não duplica.';

-- ---------------------------------------------------------------------------
-- O resumo do período: o que entrou, o que saiu, o que sobrou — e por unidade.
--
-- Entradas = mensalidades PAGAS no período (a receita recorrente) + os
-- lançamentos de entrada pagos. Saídas = os lançamentos de saída pagos,
-- separados em fixo e variável. `a_receber` e `a_pagar` são o que está em
-- aberto com vencimento dentro do período.
-- ---------------------------------------------------------------------------
create or replace function public.resumo_financeiro(
  p_academia uuid,
  p_de       date,
  p_ate      date,
  p_filial   uuid default null
)
returns json
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mens    numeric := 0;
  v_ent     numeric := 0;
  v_fixo    numeric := 0;
  v_var     numeric := 0;
  v_receber numeric := 0;
  v_pagar   numeric := 0;
begin
  if not public.pode_ver_financeiro(p_academia) then
    raise exception 'O caixa é da direção e dos professores da academia.';
  end if;

  select coalesce(sum(coalesce(m.valor_pago, m.valor)), 0) into v_mens
    from public.mensalidades m
    join public.filiais f on f.id = m.filial_id
   where f.academia_id = p_academia
     and (p_filial is null or m.filial_id = p_filial)
     and m.status = 'PAGA'
     and m.pago_em between p_de and p_ate;

  select coalesce(sum(m.valor), 0) into v_receber
    from public.mensalidades m
    join public.filiais f on f.id = m.filial_id
   where f.academia_id = p_academia
     and (p_filial is null or m.filial_id = p_filial)
     and m.status in ('PENDENTE','ATRASADA')
     and m.vencimento between p_de and p_ate;

  select coalesce(sum(l.valor) filter (where l.tipo = 'ENTRADA'), 0),
         coalesce(sum(l.valor) filter (where l.tipo = 'SAIDA' and l.natureza = 'FIXO'), 0),
         coalesce(sum(l.valor) filter (where l.tipo = 'SAIDA' and l.natureza = 'VARIAVEL'), 0)
    into v_ent, v_fixo, v_var
    from public.lancamentos l
   where l.academia_id = p_academia
     and (p_filial is null or l.filial_id = p_filial)
     and l.pago_em between p_de and p_ate;

  select coalesce(sum(l.valor), 0) into v_pagar
    from public.lancamentos l
   where l.academia_id = p_academia
     and (p_filial is null or l.filial_id = p_filial)
     and l.tipo = 'SAIDA'
     and l.pago_em is null
     and l.vencimento between p_de and p_ate;

  return json_build_object(
    'de',                p_de,
    'ate',               p_ate,
    'mensalidades',      v_mens,
    'entradas_avulsas',  v_ent,
    'entradas',          v_mens + v_ent,
    'saidas_fixas',      v_fixo,
    'saidas_variaveis',  v_var,
    'saidas',            v_fixo + v_var,
    'saldo',             (v_mens + v_ent) - (v_fixo + v_var),
    'a_receber',         v_receber,
    'a_pagar',           v_pagar,
    -- para onde o dinheiro foi, do maior para o menor
    'por_categoria', (
      select coalesce(jsonb_agg(x order by x.total desc), '[]'::jsonb)
        from (
          select l.categoria, l.tipo, sum(l.valor) as total
            from public.lancamentos l
           where l.academia_id = p_academia
             and (p_filial is null or l.filial_id = p_filial)
             and l.pago_em between p_de and p_ate
           group by l.categoria, l.tipo
        ) x
    ),
    -- cada unidade com o próprio resultado; a linha sem unidade é a academia
    'por_filial', (
      select coalesce(jsonb_agg(y order by y.filial_nome nulls first), '[]'::jsonb)
        from (
          select f.id as filial_id,
                 f.nome as filial_nome,
                 coalesce(me.v, 0) + coalesce(en.v, 0) as entradas,
                 coalesce(sa.v, 0)                     as saidas,
                 coalesce(me.v, 0) + coalesce(en.v, 0) - coalesce(sa.v, 0) as saldo
            from public.filiais f
            left join lateral (
              select sum(coalesce(m.valor_pago, m.valor)) as v from public.mensalidades m
               where m.filial_id = f.id and m.status = 'PAGA' and m.pago_em between p_de and p_ate
            ) me on true
            left join lateral (
              select sum(l.valor) as v from public.lancamentos l
               where l.filial_id = f.id and l.tipo = 'ENTRADA' and l.pago_em between p_de and p_ate
            ) en on true
            left join lateral (
              select sum(l.valor) as v from public.lancamentos l
               where l.filial_id = f.id and l.tipo = 'SAIDA' and l.pago_em between p_de and p_ate
            ) sa on true
           where f.academia_id = p_academia
             and (p_filial is null or f.id = p_filial)
          union all
          select null, null,
                 coalesce(sum(l.valor) filter (where l.tipo = 'ENTRADA'), 0),
                 coalesce(sum(l.valor) filter (where l.tipo = 'SAIDA'), 0),
                 coalesce(sum(l.valor) filter (where l.tipo = 'ENTRADA'), 0)
                 - coalesce(sum(l.valor) filter (where l.tipo = 'SAIDA'), 0)
            from public.lancamentos l
           where l.academia_id = p_academia and l.filial_id is null
             and p_filial is null
             and l.pago_em between p_de and p_ate
          having count(*) > 0
        ) y
    )
  );
end;
$$;

comment on function public.resumo_financeiro(uuid, date, date, uuid) is 'Caixa do período: entradas, saídas por natureza, saldo, a receber, a pagar, por categoria e por unidade.';

-- O realizado mês a mês — é o gráfico do caixa.
create or replace function public.fluxo_financeiro(
  p_academia uuid,
  p_meses    integer default 12,
  p_filial   uuid default null
)
returns table (mes date, entradas numeric, saidas numeric, saldo numeric)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_ini  date;
begin
  if not public.pode_ver_financeiro(p_academia) then
    raise exception 'O caixa é da direção e dos professores da academia.';
  end if;

  v_ini := (date_trunc('month', v_hoje::timestamp) - make_interval(months => greatest(coalesce(p_meses, 12), 1) - 1))::date;

  return query
  with linha as (
    select generate_series(v_ini, date_trunc('month', v_hoje::timestamp)::date, interval '1 month')::date as m
  ),
  recebido as (
    select date_trunc('month', me.pago_em::timestamp)::date as m,
           sum(coalesce(me.valor_pago, me.valor)) as v
      from public.mensalidades me
      join public.filiais f on f.id = me.filial_id
     where f.academia_id = p_academia
       and (p_filial is null or me.filial_id = p_filial)
       and me.status = 'PAGA' and me.pago_em >= v_ini
     group by 1
  ),
  caixa as (
    select date_trunc('month', l.pago_em::timestamp)::date as m,
           sum(l.valor) filter (where l.tipo = 'ENTRADA') as ent,
           sum(l.valor) filter (where l.tipo = 'SAIDA')   as sai
      from public.lancamentos l
     where l.academia_id = p_academia
       and (p_filial is null or l.filial_id = p_filial)
       and l.pago_em >= v_ini
     group by 1
  )
  select linha.m,
         coalesce(recebido.v, 0) + coalesce(caixa.ent, 0),
         coalesce(caixa.sai, 0),
         coalesce(recebido.v, 0) + coalesce(caixa.ent, 0) - coalesce(caixa.sai, 0)
    from linha
    left join recebido on recebido.m = linha.m
    left join caixa    on caixa.m    = linha.m
   order by linha.m;
end;
$$;

comment on function public.fluxo_financeiro(uuid, integer, uuid) is 'Entradas, saídas e saldo mês a mês (regime de caixa), incluindo as mensalidades pagas.';

-- ---------------------------------------------------------------------------
-- A projeção: quanto entra nos próximos meses, pelos contratos ATIVOS.
--
-- Cada contrato é cobrado no ritmo do plano — mensal todo mês; trimestral a
-- cada 3 meses a partir do início; semestral a cada 6; anual a cada 12. O
-- avulso não entra: não é receita recorrente. O valor já sai com a bolsa e o
-- desconto aplicados (public.valor_do_contrato).
--
-- Do outro lado, o custo fixo cadastrado e a MÉDIA das saídas variáveis dos
-- últimos três meses — o variável é estimativa, e está dito como tal na tela.
--
-- O REALIZADO SOBREPÕE O PROJETADO. O custo fixo cadastrado é uma estimativa:
-- o aluguel reajusta, a energia varia, a folha oscila com as aulas dadas.
-- Quando o mês daquele custo já foi lançado no caixa (um lançamento com
-- `recorrente_id` apontando para o modelo), é o valor LANÇADO que entra na
-- projeção daquele mês, não o do cadastro. Sem isto, a projeção continuaria
-- repetindo a estimativa mesmo depois de a conta ter chegado, e o mês corrente
-- — o primeiro da tabela, o que mais se olha — fechava com um número que já se
-- sabia errado.
-- ---------------------------------------------------------------------------
create or replace function public.projecao_financeira(
  p_academia uuid,
  p_meses    integer default 6,
  p_filial   uuid default null
)
returns table (
  mes             date,
  contratos       integer,
  receita_prevista numeric,
  custo_fixo      numeric,
  custo_variavel  numeric,
  saldo_previsto  numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_hoje date    := (now() at time zone 'America/Sao_Paulo')::date;
  v_ini  date    := date_trunc('month', (now() at time zone 'America/Sao_Paulo')::timestamp)::date;
  v_var  numeric := 0;
begin
  if not public.pode_ver_financeiro(p_academia) then
    raise exception 'O caixa é da direção e dos professores da academia.';
  end if;

  -- a média do variável dos últimos 3 meses fechados
  select coalesce(round(sum(l.valor) / 3.0, 2), 0) into v_var
    from public.lancamentos l
   where l.academia_id = p_academia
     and (p_filial is null or l.filial_id = p_filial)
     and l.tipo = 'SAIDA' and l.natureza = 'VARIAVEL'
     and l.pago_em >= (v_ini - interval '3 months')::date
     and l.pago_em <  v_ini;

  return query
  with linha as (
    select generate_series(v_ini,
             (v_ini + make_interval(months => greatest(coalesce(p_meses, 6), 1) - 1))::date,
             interval '1 month')::date as m
  ),
  ativos as (
    select c.id,
           c.filial_id,
           date_trunc('month', c.data_inicio::timestamp)::date as ini,
           public.valor_do_contrato(p.valor, c.desconto, c.bolsa_percentual) as valor,
           case p.periodicidade::text
             when 'MENSAL'     then 1
             when 'TRIMESTRAL' then 3
             when 'SEMESTRAL'  then 6
             when 'ANUAL'      then 12
             else 0
           end as passo
      from public.contratos c
      join public.planos  p on p.id = c.plano_id
      join public.filiais f on f.id = c.filial_id
     where f.academia_id = p_academia
       and (p_filial is null or c.filial_id = p_filial)
       and c.status = 'ATIVA'
       and (c.data_fim is null or c.data_fim >= v_hoje)
  ),
  receita as (
    select linha.m,
           count(*)::integer as qtd,
           coalesce(sum(a.valor), 0) as total
      from linha
      join ativos a
        on a.passo > 0
       and linha.m >= a.ini
       and mod((extract(year from age(linha.m, a.ini)) * 12
              + extract(month from age(linha.m, a.ini)))::integer, a.passo) = 0
     group by linha.m
  ),
  fixo as (
    -- `coalesce(re.valor, r.valor)`: o realizado do mês manda; sem ele, a
    -- estimativa do cadastro
    select linha.m, coalesce(sum(coalesce(re.valor, r.valor)), 0) as total
      from linha
      left join public.lancamentos_recorrentes r
        on r.academia_id = p_academia
       and r.ativo
       and r.tipo = 'SAIDA'
       and (p_filial is null or r.filial_id = p_filial)
       and r.inicio <= (linha.m + interval '1 month - 1 day')::date
       and (r.fim is null or r.fim >= linha.m)
      -- o lançamento daquele custo naquele mês, se já existir. O índice único
      -- uq_lancamento_recorrente_mes garante no máximo um; o `limit 1` é só
      -- para o planejador saber disso.
      left join lateral (
        select l.valor
          from public.lancamentos l
         where l.recorrente_id = r.id
           and l.competencia = linha.m
         limit 1
      ) re on true
     group by linha.m
  )
  select linha.m,
         coalesce(receita.qtd, 0),
         coalesce(receita.total, 0),
         coalesce(fixo.total, 0),
         v_var,
         coalesce(receita.total, 0) - coalesce(fixo.total, 0) - v_var
    from linha
    left join receita on receita.m = linha.m
    left join fixo    on fixo.m    = linha.m
   order by linha.m;
end;
$$;

comment on function public.projecao_financeira(uuid, integer, uuid) is 'Projeção por mês: receita dos contratos ativos no ritmo de cada plano, custo fixo (o realizado do mês substitui a estimativa do cadastro) e média do variável.';

-- ---------------------------------------------------------------------------
-- CHECK-IN CLASS (03.29): a aula dada pelo professor, do registro ao pagamento.
--
-- Registra quem dá aula — Mestre ADM, Mestre e professor. Aprova o MESTRE ADM
-- (ou o ADM do sistema): ninguém aprova a própria conta. Paga a direção, e o
-- pagamento vira uma saída no caixa, na categoria PROFESSORES.
-- ---------------------------------------------------------------------------
create or replace function public.pode_registrar_aula(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR');
end;
$$;

comment on function public.pode_registrar_aula(uuid) is 'Quem registra aula dada no Check-in Class: direção e professor (o instrutor não).';

-- Aprovar é do dono da rede. O Mestre dirige a academia, mas a conta de quem
-- dá aula — inclusive a dele — quem confere é quem paga.
create or replace function public.pode_aprovar_aula(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return public.meu_papel(p_academia) in ('ADM','MESTRE_ADM');
end;
$$;

comment on function public.pode_aprovar_aula(uuid) is 'Quem aprova ou recusa uma aula registrada: Mestre ADM (dono da rede) e ADM do sistema.';

-- Quanto vale a aula deste professor. Por hora, proporcional à duração.
create or replace function public.valor_aula_professor(
  p_academia  uuid,
  p_professor uuid,
  p_minutos   integer default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v public.professor_valores%rowtype;
begin
  select * into v from public.professor_valores
   where academia_id = p_academia and professor_id = p_professor;

  if not found then
    return 0;
  end if;
  if v.tipo = 'HORA' then
    return round(v.valor * coalesce(p_minutos, 60) / 60.0, 2);
  end if;
  return v.valor;
end;
$$;

comment on function public.valor_aula_professor(uuid, uuid, integer) is 'O valor de uma aula para este professor: fixo (AULA) ou proporcional à duração (HORA).';

-- ---------------------------------------------------------------------------
-- Toda mudança no combinado vira uma linha no histórico (03.29.1).
--
-- É gatilho, e não código da tela, para que nenhum caminho de gravação escape:
-- a tela, uma correção pelo SQL Editor, uma carga. Salvar sem mudar nada não
-- gera linha — histórico com repetição vira ruído e esconde o que de fato
-- mudou.
--
-- `alterado_por` prefere o que a tela mandou (atualizado_por) e cai para
-- auth.uid(); numa rotina server-side sem usuário, fica nulo em vez de mentir.
-- ---------------------------------------------------------------------------
create or replace function public.tg_professor_valor_hist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE'
     and new.tipo = old.tipo
     and new.valor = old.valor
     and coalesce(new.observacao, '') = coalesce(old.observacao, '') then
    return null;
  end if;

  insert into public.professor_valores_hist
    (academia_id, professor_id, tipo, valor, tipo_anterior, valor_anterior, observacao, alterado_por)
  values
    (new.academia_id, new.professor_id, new.tipo, new.valor,
     case when tg_op = 'UPDATE' then old.tipo  end,
     case when tg_op = 'UPDATE' then old.valor end,
     new.observacao,
     coalesce(new.atualizado_por, auth.uid()));

  return null;
end;
$$;

comment on function public.tg_professor_valor_hist() is 'Grava no histórico cada mudança real do valor combinado com o professor.';

-- ---------------------------------------------------------------------------
-- O professor registra a aula que deu.
--
-- Mesmas regras do check-in do aluno: o treino existe na grade, acontece
-- naquele dia da semana, e a janela vai da hora de início até 24 horas
-- depois. O valor é gravado como INSTANTÂNEO — reajustar o combinado depois
-- não reescreve o que já foi registrado.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_aula_ministrada(
  p_horario    uuid,
  p_data       date default null,
  p_observacao text default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_h      public.horarios%rowtype;
  v_ac     uuid;
  v_data   date := coalesce(p_data, (now() at time zone 'America/Sao_Paulo')::date);
  v_min    integer;
  v_valor  numeric(10,2);
  v_id     uuid;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  select * into v_h from public.horarios where id = p_horario and status = 'ATIVO';
  if not found then
    raise exception 'Treino não encontrado ou inativo.';
  end if;

  select academia_id into v_ac from public.filiais where id = v_h.filial_id;

  if not public.pode_registrar_aula(v_ac) then
    raise exception 'O Check-in Class é de quem dá aula: direção e professores da academia.';
  end if;

  if v_h.dia_semana <> extract(dow from v_data)::smallint then
    raise exception 'Este treino não acontece em %.', to_char(v_data, 'DD/MM');
  end if;

  v_min   := public.duracao_horario(v_h.id);
  v_valor := public.valor_aula_professor(v_ac, auth.uid(), v_min);

  -- ---------------------------------------------------------------------
  -- Recusa equivocada: o registro volta a PENDENTE.
  --
  -- Quem decide é gente, e gente erra: recusou a aula errada, confundiu o
  -- professor, ou recusou por falta de valor combinado e a direção acabou de
  -- combinar. O professor manda de novo e o Mestre ADM olha outra vez.
  --
  -- A janela de 24 horas NÃO se aplica aqui, de propósito: a aula foi
  -- registrada dentro dela, e a recusa quase sempre vem depois — exigir a
  -- janela no reenvio tornaria o recurso inútil. O freio continua sendo a
  -- aprovação: reenviar não paga nada, só devolve a decisão para quem paga.
  -- Aula já paga (lancamento_id) não volta: correção é pelo caixa.
  -- ---------------------------------------------------------------------
  update public.aulas_ministradas
     set status       = 'PENDENTE',
         decidido_por = null,
         decidido_em  = null,
         motivo       = null,
         minutos      = v_min,
         valor        = v_valor,
         -- o horário pode ter mudado de modalidade entre a recusa e o reenvio
         modalidade   = v_h.modalidade,
         observacao   = coalesce(nullif(btrim(coalesce(p_observacao, '')), ''), observacao)
   where horario_id = p_horario
     and data = v_data
     and professor_id = auth.uid()
     and status = 'RECUSADA'
     and lancamento_id is null
  returning id into v_id;

  if v_id is not null then
    return json_build_object('id', v_id, 'valor', v_valor, 'minutos', v_min,
                             'status', 'PENDENTE', 'reenviada', true);
  end if;

  if (now() at time zone 'America/Sao_Paulo') < v_data + v_h.hora_inicio then
    raise exception 'O registro desta aula abre às % de %.',
      to_char(v_h.hora_inicio, 'HH24:MI'), to_char(v_data, 'DD/MM');
  end if;

  if not public.checkin_aberto(v_data, v_h.hora_inicio) then
    raise exception 'O registro desta aula encerrou: ele fica aberto por 24 horas a partir do início do treino. Fale com a direção.';
  end if;

  insert into public.aulas_ministradas
    (academia_id, filial_id, horario_id, professor_id, data, hora_inicio, hora_fim,
     minutos, valor, observacao, modalidade)
  values
    (v_ac, v_h.filial_id, v_h.id, auth.uid(), v_data, v_h.hora_inicio, v_h.hora_fim,
     v_min, v_valor, nullif(btrim(coalesce(p_observacao, '')), ''), v_h.modalidade)
  on conflict (horario_id, data, professor_id) do nothing
  returning id into v_id;

  if v_id is null then
    raise exception 'Você já registrou esta aula.';
  end if;

  return json_build_object('id', v_id, 'valor', v_valor, 'minutos', v_min, 'status', 'PENDENTE');
end;
$$;

comment on function public.registrar_aula_ministrada(uuid, date, text) is 'Check-in Class: o professor registra a aula que deu, dentro da mesma janela de 24 horas do check-in. Aula recusada pode ser reenviada a qualquer tempo — a recusa pode ter sido equivocada.';

-- Aprova ou recusa em lote — do Mestre ADM. Aula já paga não muda de
-- situação: o dinheiro já saiu, e corrigir isso é pelo caixa.
create or replace function public.decidir_aulas_ministradas(
  p_ids     uuid[],
  p_aprovar boolean,
  p_motivo  text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a     record;
  v_total integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;

  for v_a in
    select id, academia_id, lancamento_id
      from public.aulas_ministradas
     where id = any(p_ids)
  loop
    if not public.pode_aprovar_aula(v_a.academia_id) then
      raise exception 'Aprovar aulas é do Mestre ADM da academia.';
    end if;
    if v_a.lancamento_id is not null then
      raise exception 'Esta aula já foi paga: a correção é pelo caixa.';
    end if;

    update public.aulas_ministradas
       set status      = case when p_aprovar then 'APROVADA' else 'RECUSADA' end,
           decidido_por = auth.uid(),
           decidido_em  = now(),
           motivo       = nullif(btrim(coalesce(p_motivo, '')), '')
     where id = v_a.id;

    v_total := v_total + 1;
  end loop;

  return v_total;
end;
$$;

comment on function public.decidir_aulas_ministradas(uuid[], boolean, text) is 'Mestre ADM: aprova ou recusa em lote as aulas registradas pelos professores.';

-- ---------------------------------------------------------------------------
-- Aula já paga não muda mais.
--
-- O Mestre ADM ajusta o valor de UMA aula quando quer — um bônus pelo dia, a
-- correção de um registro (a policy de UPDATE já é só dele). Depois que a aula
-- foi paga, não: o dinheiro saiu no caixa, e mexer aqui faria a folha divergir
-- do lançamento. Correção de aula paga é pelo caixa (03.28).
--
-- É gatilho, e não regra da tela, porque a alteração vem por PostgREST direto
-- — não passa por nenhuma função onde a checagem pudesse morar.
-- ---------------------------------------------------------------------------
create or replace function public.tg_aula_ministrada_paga()
returns trigger
language plpgsql
as $$
begin
  if old.lancamento_id is not null
     and (new.valor         is distinct from old.valor
       or new.status        is distinct from old.status
       or new.lancamento_id is distinct from old.lancamento_id) then
    raise exception 'Esta aula já foi paga: o valor e a situação não mudam mais. A correção é pelo caixa.';
  end if;

  return new;
end;
$$;

comment on function public.tg_aula_ministrada_paga() is 'Trava o valor e a situação da aula depois que ela foi paga.';

-- ---------------------------------------------------------------------------
-- Os treinos que eu ainda posso registrar como aula dada.
--
-- Mesma lógica da lista de check-in do aluno: os treinos de hoje e de ontem,
-- dentro da janela de 24 horas. Aparecem os das academias em que a pessoa dá
-- aula; primeiro aqueles em que ela é a professora da grade.
-- ---------------------------------------------------------------------------
create or replace function public.minhas_aulas_para_registrar()
returns table (
  horario_id    uuid,
  data_treino   date,
  hoje          boolean,
  filial_id     uuid,
  filial_nome   text,
  academia_id   uuid,
  academia_nome text,
  hora_inicio   time,
  hora_fim      time,
  modalidade    text,
  tipo          public.tipo_treino,
  minutos       integer,
  valor         numeric,
  sou_professor boolean,
  registrada    boolean,
  status        text
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if auth.uid() is null then
    return;
  end if;

  return query
  with dias as (
    select d.dia from unnest(array[v_hoje, v_hoje - 1]) as d(dia)
  )
  select h.id,
         dias.dia,
         dias.dia = v_hoje,
         h.filial_id,
         f.nome,
         f.academia_id,
         ac.nome,
         h.hora_inicio,
         h.hora_fim,
         h.modalidade,
         h.tipo,
         public.duracao_horario(h.id),
         public.valor_aula_professor(f.academia_id, auth.uid(), public.duracao_horario(h.id)),
         exists (select 1 from public.horario_professores hp
                  where hp.horario_id = h.id and hp.professor_id = auth.uid()),
         -- recusada não conta como registrada: o treino volta para a lista,
         -- porque a recusa pode ter sido equivocada e o professor reenvia
         am.id is not null and am.status <> 'RECUSADA',
         am.status
    from dias
    cross join public.horarios h
    join public.filiais   f  on f.id = h.filial_id
    join public.academias ac on ac.id = f.academia_id
    left join public.aulas_ministradas am
           on am.horario_id = h.id and am.data = dias.dia and am.professor_id = auth.uid()
   where h.status = 'ATIVO'
     and f.status = 'ATIVO'
     and ac.status = 'ATIVO'
     and h.dia_semana = extract(dow from dias.dia)::smallint
     and public.checkin_aberto(dias.dia, h.hora_inicio)
     and public.pode_registrar_aula(f.academia_id)
   order by dias.dia desc,
            exists (select 1 from public.horario_professores hp
                     where hp.horario_id = h.id and hp.professor_id = auth.uid()) desc,
            h.hora_inicio;
end;
$$;

comment on function public.minhas_aulas_para_registrar() is 'Check-in Class: os treinos de hoje e de ontem que a pessoa ainda pode registrar como aula dada.';

-- ---------------------------------------------------------------------------
-- Quanto cada professor tem a receber no período.
--
-- É a folha do Check-in Class: quantas aulas ele registrou, quantas estão
-- pendentes, aprovadas, recusadas, e quanto já foi pago. `a_pagar` é o que
-- está aprovado e ainda não virou saída no caixa.
-- ---------------------------------------------------------------------------
create or replace function public.resumo_aulas_professores(
  p_academia uuid,
  p_de       date,
  p_ate      date
)
returns table (
  professor_id   uuid,
  nome           text,
  avatar_url     text,
  aulas          integer,
  pendentes      integer,
  aprovadas      integer,
  recusadas      integer,
  valor_pendente numeric,
  valor_aprovado numeric,
  valor_pago     numeric,
  a_pagar        numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
begin
  if not public.pode_ver_financeiro(p_academia) then
    raise exception 'A folha de aulas é da direção da academia.';
  end if;

  return query
  select am.professor_id,
         p.nome,
         p.avatar_url,
         -- a recusada não entra no total, pelo mesmo motivo do card do
         -- professor: não vale dinheiro nem conta como aula dada. Ela continua
         -- à vista na coluna `recusadas`, logo ao lado. Assim o total bate com
         -- a soma de pendentes + aprovadas.
         count(*) filter (where am.status <> 'RECUSADA')::integer,
         count(*) filter (where am.status = 'PENDENTE')::integer,
         count(*) filter (where am.status = 'APROVADA')::integer,
         count(*) filter (where am.status = 'RECUSADA')::integer,
         coalesce(sum(am.valor) filter (where am.status = 'PENDENTE'), 0),
         coalesce(sum(am.valor) filter (where am.status = 'APROVADA'), 0),
         coalesce(sum(am.valor) filter (where am.lancamento_id is not null), 0),
         coalesce(sum(am.valor) filter (where am.status = 'APROVADA' and am.lancamento_id is null), 0)
    from public.aulas_ministradas am
    join public.profiles p on p.id = am.professor_id
   where am.academia_id = p_academia
     and am.data between p_de and p_ate
   group by am.professor_id, p.nome, p.avatar_url
   order by p.nome;
end;
$$;

comment on function public.resumo_aulas_professores(uuid, date, date) is 'Folha do Check-in Class: aulas e valores de cada professor no período, com o que falta pagar. O total de aulas não inclui as recusadas — elas têm coluna própria.';

-- ---------------------------------------------------------------------------
-- Paga as aulas aprovadas: vira uma saída no caixa POR UNIDADE e quita as aulas.
--
-- O pagamento é um lançamento como outro qualquer (03.28), na categoria
-- PROFESSORES — assim ele entra no resultado do mês e no relatório por
-- categoria, sem contabilidade paralela. Cada aula guarda o lançamento que a
-- pagou, então ela não entra de novo no próximo pagamento.
--
-- UMA SAÍDA POR UNIDADE, e não uma só para o mês inteiro. Antes, quando o
-- professor dava aula em duas unidades, o lançamento saía com filial_id NULO
-- ("da academia") — e aí o caixa, que filtra por unidade em todo lugar
-- (resumo_financeiro, por_filial, a lista da tela), escondia essa saída de quem
-- olhava a unidade e deixava a despesa fora do resultado dela. A aula sabe em
-- que unidade foi dada (aulas_ministradas.filial_id é NOT NULL); o dinheiro tem
-- de seguir o mesmo caminho. Agrupando por filial, todo lançamento nasce com
-- unidade e cada uma carrega o próprio custo.
-- ---------------------------------------------------------------------------
create or replace function public.pagar_aulas_ministradas(
  p_academia  uuid,
  p_professor uuid,
  p_de        date,
  p_ate       date,
  p_forma     public.forma_pagamento default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total  numeric(10,2) := 0;
  v_n      integer := 0;
  v_unid   integer := 0;
  v_nome   text;
  v_lanc   uuid;
  v_hoje   date := (now() at time zone 'America/Sao_Paulo')::date;
  u        record;
begin
  if auth.uid() is null then
    raise exception 'Autentique-se.';
  end if;
  if not public.pode_gerir_academia(p_academia) then
    raise exception 'Pagar as aulas é da direção da academia.';
  end if;

  select coalesce(sum(am.valor), 0), count(*)::integer
    into v_total, v_n
    from public.aulas_ministradas am
   where am.academia_id = p_academia
     and am.professor_id = p_professor
     and am.status = 'APROVADA'
     and am.lancamento_id is null
     and am.data between p_de and p_ate;

  if v_n = 0 then
    raise exception 'Não há aulas aprovadas a pagar neste período.';
  end if;
  if v_total <= 0 then
    raise exception 'As aulas aprovadas deste período somam zero: defina o valor por aula do professor antes de pagar.';
  end if;

  select nome into v_nome from public.profiles where id = p_professor;

  -- Uma volta por UNIDADE. O cursor do `for` trabalha sobre a fotografia
  -- tirada quando a consulta abriu, então os `update` de dentro do laço não
  -- mexem no que ainda falta percorrer — e, de todo modo, cada volta só toca
  -- nas aulas da própria unidade.
  for u in
    select am.filial_id            as filial_id,
           sum(am.valor)::numeric(10,2) as total,
           count(*)::integer       as aulas
      from public.aulas_ministradas am
     where am.academia_id = p_academia
       and am.professor_id = p_professor
       and am.status = 'APROVADA'
       and am.lancamento_id is null
       and am.data between p_de and p_ate
     group by am.filial_id
  loop
    -- O pagamento tem DOIS passos, e cada um falha por um motivo diferente. Sem
    -- estes blocos, o erro do Postgres chegava cru na tela ("column ... does not
    -- exist") sem dizer em que ponto do pagamento aconteceu — nem que o dinheiro
    -- não saiu. Agora a mensagem nomeia o passo e mantém a causa original.
    begin
      insert into public.lancamentos
        (academia_id, filial_id, tipo, natureza, categoria, descricao, valor,
         competencia, vencimento, pago_em, forma_pagamento, observacao)
      values
        -- FIXO, e não VARIAVEL: pagar quem dá aula é FOLHA, e a seção 03.28
        -- define folha como custo fixo — o que não muda com o número de alunos,
        -- como o aluguel. O valor oscila mês a mês conforme as aulas dadas, mas
        -- a NATUREZA do custo é fixa: a academia paga professor tendo 10 ou 100
        -- alunos.
        (p_academia, u.filial_id, 'SAIDA', 'FIXO', 'PROFESSORES',
         format('Aulas de %s · %s', coalesce(nullif(btrim(v_nome), ''), 'professor'),
                to_char(p_de, 'MM/YYYY')),
         u.total, date_trunc('month', p_de::timestamp)::date, v_hoje, v_hoje, p_forma,
         format('%s aula(s) do Check-in Class nesta unidade, de %s a %s.', u.aulas,
                to_char(p_de, 'DD/MM/YYYY'), to_char(p_ate, 'DD/MM/YYYY')))
      returning id into v_lanc;
    exception when others then
      raise exception 'O pagamento não foi gravado: o caixa recusou a saída (%). Se a mensagem citar coluna ou tabela, o banco está atrás do aplicativo — rode o sql/schema.sql inteiro no Supabase.', sqlerrm;
    end;

    begin
      update public.aulas_ministradas
         set lancamento_id = v_lanc
       where academia_id = p_academia
         and professor_id = p_professor
         and status = 'APROVADA'
         and lancamento_id is null
         and filial_id = u.filial_id
         and data between p_de and p_ate;
    exception when others then
      raise exception 'A saída entrou no caixa, mas as aulas não foram marcadas como pagas (%). Nada foi gravado: refaça o pagamento depois de rodar o sql/schema.sql.', sqlerrm;
    end;

    v_unid := v_unid + 1;
  end loop;

  return json_build_object('aulas', v_n, 'valor', v_total, 'unidades', v_unid);
end;
$$;

comment on function public.pagar_aulas_ministradas(uuid, uuid, date, date, public.forma_pagamento) is 'Direção: paga as aulas aprovadas do professor no período — vira uma saída no caixa (categoria PROFESSORES) POR UNIDADE, para que cada unidade carregue o próprio custo.';


-- ---------------------------------------------------------------------------
-- A catraca e o aluno são da MESMA academia.
--
-- A integração vale só para os membros da academia que configurou a catraca:
-- ninguém é vinculado a uma catraca de outra academia. Como o agente escreve
-- pelo service_role (que pula a RLS), a garantia mora num trigger, não só na
-- policy.
-- ---------------------------------------------------------------------------
create or replace function public.tg_catraca_usuario_valido()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ac uuid;
begin
  select academia_id into v_ac from public.catracas where id = new.catraca_id;
  if v_ac is null then
    raise exception 'Catraca não encontrada.';
  end if;

  if not exists (
    select 1 from public.academia_membros am
     where am.academia_id = v_ac
       and am.user_id = new.aluno_id
       and am.status = 'ATIVO'
  ) then
    raise exception 'Este aluno não é membro ativo da academia desta catraca.';
  end if;

  return new;
end;
$$;

comment on function public.tg_catraca_usuario_valido() is 'Garante que o aluno vinculado a uma catraca é membro ativo da academia dela.';


-- ============================================================================
-- 06. TRIGGERS
-- ============================================================================
drop trigger if exists set_updated_at on public.profiles;
create trigger set_updated_at before update on public.profiles
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.academias;
create trigger set_updated_at before update on public.academias
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.filiais;
create trigger set_updated_at before update on public.filiais
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.membros;
create trigger set_updated_at before update on public.membros
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.academia_membros;
create trigger set_updated_at before update on public.academia_membros
  for each row execute function public.tg_set_updated_at();

drop trigger if exists protege_membro on public.academia_membros;
create trigger protege_membro before insert or update on public.academia_membros
  for each row execute function public.tg_protege_membro();

-- lotou o aluno numa unidade: o contexto padrão do perfil acompanha
drop trigger if exists membro_espelha_filial on public.academia_membros;
create trigger membro_espelha_filial after insert or update of filial_id on public.academia_membros
  for each row execute function public.tg_membro_espelha_filial();

drop trigger if exists set_updated_at on public.horarios;
create trigger set_updated_at before update on public.horarios
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.aulas;
create trigger set_updated_at before update on public.aulas
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.planos;
create trigger set_updated_at before update on public.planos
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.contratos;
create trigger set_updated_at before update on public.contratos
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.mensalidades;
create trigger set_updated_at before update on public.mensalidades
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.convite_links;
create trigger set_updated_at before update on public.convite_links
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.solicitacoes;
create trigger set_updated_at before update on public.solicitacoes
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.tecnicas;
create trigger set_updated_at before update on public.tecnicas
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.planos_treino;
create trigger set_updated_at before update on public.planos_treino
  for each row execute function public.tg_set_updated_at();

drop trigger if exists plano_item_valido on public.plano_itens;
create trigger plano_item_valido after insert or update on public.plano_itens
  for each row execute function public.tg_plano_item_valido();

drop trigger if exists plano_horario_valido on public.plano_horarios;
create trigger plano_horario_valido before insert or update on public.plano_horarios
  for each row execute function public.tg_plano_horario_valido();

drop trigger if exists plano_periodo_livre on public.planos_treino;
create trigger plano_periodo_livre before update on public.planos_treino
  for each row execute function public.tg_plano_periodo_livre();

-- Cadastro → perfil (roda com a criação do usuário no Auth)
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Conta removida → perfil removido. Substitui a FK que caiu em 03.1.2.
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function public.tg_auth_user_removido();

drop trigger if exists protege_profile on public.profiles;
create trigger protege_profile before update on public.profiles
  for each row execute function public.tg_protege_profile();

drop trigger if exists academia_slug on public.academias;
drop trigger if exists academia_modalidades_label on public.academias;
create trigger academia_modalidades_label before insert or update of modalidades on public.academias
  for each row execute function public.tg_academia_modalidades_label();

create trigger academia_slug before insert or update on public.academias
  for each row execute function public.tg_academia_slug();

drop trigger if exists academia_pos_insert on public.academias;
create trigger academia_pos_insert after insert on public.academias
  for each row execute function public.tg_academia_pos_insert();

drop trigger if exists filial_unica_matriz on public.filiais;
create trigger filial_unica_matriz after insert or update of is_matriz on public.filiais
  for each row execute function public.tg_filial_unica_matriz();

-- ninguém treina em dois horários que se sobrepõem no mesmo dia
drop trigger if exists presenca_sem_choque on public.presencas;
create trigger presenca_sem_choque before insert or update on public.presencas
  for each row execute function public.tg_presenca_sem_choque();

-- toda presença confirmada vira extrato de tempo por técnica
drop trigger if exists presenca_apura_treino on public.presencas;
create trigger presenca_apura_treino after insert or update on public.presencas
  for each row execute function public.tg_presenca_apura_treino();

-- o teto de graus da faixa vale na origem (a graduação) e no espelho (o perfil)
drop trigger if exists valida_graus on public.graduacoes;
create trigger valida_graus before insert or update on public.graduacoes
  for each row execute function public.tg_valida_graus();

drop trigger if exists valida_graus on public.profiles;
create trigger valida_graus before insert or update on public.profiles
  for each row execute function public.tg_valida_graus();

-- também no UPDATE e no DELETE: corrigir ou excluir uma graduação precisa
-- refazer a faixa do perfil, não só registrá-la
drop trigger if exists graduacao_espelha_profile on public.graduacoes;
create trigger graduacao_espelha_profile after insert or update or delete on public.graduacoes
  for each row execute function public.tg_graduacao_espelha_profile();

drop trigger if exists mensalidade_status on public.mensalidades;
create trigger mensalidade_status before insert or update on public.mensalidades
  for each row execute function public.tg_mensalidade_status();

drop trigger if exists set_updated_at on public.aulas_experimentais;
create trigger set_updated_at before update on public.aulas_experimentais
  for each row execute function public.tg_set_updated_at();

-- quem confirmou, quem marcou que a pessoa veio
drop trigger if exists experimental_tratado on public.aulas_experimentais;
create trigger experimental_tratado before update on public.aulas_experimentais
  for each row execute function public.tg_experimental_tratado();

drop trigger if exists set_updated_at on public.avisos;
create trigger set_updated_at before update on public.avisos
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.produtos;
create trigger set_updated_at before update on public.produtos
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.pedidos_loja;
create trigger set_updated_at before update on public.pedidos_loja
  for each row execute function public.tg_set_updated_at();

-- quem tratou o pedido; cancelado devolve o estoque
drop trigger if exists pedido_loja on public.pedidos_loja;
create trigger pedido_loja before update on public.pedidos_loja
  for each row execute function public.tg_pedido_loja();

drop trigger if exists set_updated_at on public.anuncios;
create trigger set_updated_at before update on public.anuncios
  for each row execute function public.tg_set_updated_at();

-- no máximo 20 anúncios no ar por pessoa
drop trigger if exists anuncio_limite on public.anuncios;
create trigger anuncio_limite before insert or update on public.anuncios
  for each row execute function public.tg_anuncio_limite();

drop trigger if exists set_updated_at on public.treinos_livres;
create trigger set_updated_at before update on public.treinos_livres
  for each row execute function public.tg_set_updated_at();

-- a unidade é da academia, quem publicou, data que já passou
drop trigger if exists treino_livre on public.treinos_livres;
create trigger treino_livre before insert or update on public.treinos_livres
  for each row execute function public.tg_treino_livre();

drop trigger if exists set_updated_at on public.planos_sistema;
create trigger set_updated_at before update on public.planos_sistema
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.assinaturas;
create trigger set_updated_at before update on public.assinaturas
  for each row execute function public.tg_set_updated_at();

-- só quem tem assinatura em vigor cria academia, e dentro do limite do plano
drop trigger if exists academia_limite on public.academias;
create trigger academia_limite before insert on public.academias
  for each row execute function public.tg_academia_limite();

-- idem para unidades: assinatura de quem abre e vaga no plano do dono
drop trigger if exists filial_limite on public.filiais;
create trigger filial_limite before insert on public.filiais
  for each row execute function public.tg_filial_limite();

drop trigger if exists set_updated_at on public.graduacao_matriz;
create trigger set_updated_at before update on public.graduacao_matriz
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.lancamentos;
create trigger set_updated_at before update on public.lancamentos
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.lancamentos_recorrentes;
create trigger set_updated_at before update on public.lancamentos_recorrentes
  for each row execute function public.tg_set_updated_at();

-- a unidade é da academia; a competência é o dia 1; quem lançou fica gravado
drop trigger if exists lancamento_valido on public.lancamentos;
create trigger lancamento_valido before insert or update on public.lancamentos
  for each row execute function public.tg_lancamento_valido();

drop trigger if exists lancamento_valido on public.lancamentos_recorrentes;
create trigger lancamento_valido before insert or update on public.lancamentos_recorrentes
  for each row execute function public.tg_lancamento_valido();

drop trigger if exists set_updated_at on public.aulas_ministradas;
create trigger set_updated_at before update on public.aulas_ministradas
  for each row execute function public.tg_set_updated_at();

-- paga é paga: o valor e a situação ficam travados (a correção é pelo caixa)
drop trigger if exists aula_ministrada_paga on public.aulas_ministradas;
create trigger aula_ministrada_paga before update on public.aulas_ministradas
  for each row execute function public.tg_aula_ministrada_paga();

drop trigger if exists set_updated_at on public.professor_valores;
create trigger set_updated_at before update on public.professor_valores
  for each row execute function public.tg_set_updated_at();

-- cada mudança do combinado deixa rastro: quanto era, quanto passou a ser
drop trigger if exists professor_valor_hist on public.professor_valores;
create trigger professor_valor_hist after insert or update on public.professor_valores
  for each row execute function public.tg_professor_valor_hist();

drop trigger if exists set_updated_at on public.feedbacks;
create trigger set_updated_at before update on public.feedbacks
  for each row execute function public.tg_set_updated_at();

-- corrigiu o texto: o aluno é avisado de novo (volta a não lido)
drop trigger if exists feedback_editado on public.feedbacks;
create trigger feedback_editado before update on public.feedbacks
  for each row execute function public.tg_feedback_editado();

drop trigger if exists set_updated_at on public.catracas;
create trigger set_updated_at before update on public.catracas
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.catraca_usuarios;
create trigger set_updated_at before update on public.catraca_usuarios
  for each row execute function public.tg_set_updated_at();

drop trigger if exists set_updated_at on public.catraca_passagens;
create trigger set_updated_at before update on public.catraca_passagens
  for each row execute function public.tg_set_updated_at();

-- o aluno vinculado tem de ser membro da academia da catraca
drop trigger if exists catraca_usuario_valido on public.catraca_usuarios;
create trigger catraca_usuario_valido before insert or update on public.catraca_usuarios
  for each row execute function public.tg_catraca_usuario_valido();

-- ---------------------------------------------------------------------------
-- 06.1 Dados anteriores ao teto por faixa
--
-- Antes, qualquer faixa aceitava até 6 graus. O que passou do teto é rebaixado
-- para o teto — sem isto, o trigger acima recusaria a próxima gravação e a
-- pessoa ficaria sem conseguir salvar o próprio perfil.
-- ---------------------------------------------------------------------------
do $$
declare
  v_n integer;
begin
  update public.graduacoes
     set graus = public.max_graus(faixa)
   where faixa is not null and graus > public.max_graus(faixa);

  get diagnostics v_n = row_count;
  if v_n > 0 then
    raise notice 'Graduações ajustadas ao teto da faixa: %', v_n;
  end if;

  update public.profiles
     set graus = public.max_graus(faixa)
   where faixa is not null and graus > public.max_graus(faixa);

  get diagnostics v_n = row_count;
  if v_n > 0 then
    raise notice 'Perfis ajustados ao teto da faixa: %', v_n;
  end if;
end
$$;


-- ============================================================================
-- 07. VIEWS DE APOIO
--
-- ATENÇÃO: no PostgreSQL uma view é executada com os privilégios do DONO, não
-- de quem consulta. Sem `security_invoker`, estas views passariam por cima da
-- RLS das tabelas base e qualquer usuário autenticado veria os dados de todas
-- as academias. O bloco ao final da seção liga `security_invoker` em todas.
-- ============================================================================
-- Quem participa de cada academia, com o papel NELA. A mesma pessoa aparece
-- uma vez por academia — é isso que torna o multi-vínculo visível na tela.
create or replace view public.vw_membros_academia as
select
  am.id,
  am.academia_id,
  am.user_id,
  am.role,
  am.status,
  am.filial_id,
  am.created_at,
  p.nome,
  p.email,
  p.telefone,
  p.avatar_url,
  p.faixa,
  p.graus,
  p.ultimo_acesso,
  p.status as status_conta,
  a.nome   as academia_nome,
  f.nome   as filial_nome
from public.academia_membros am
join public.profiles  p on p.id = am.user_id
join public.academias a on a.id = am.academia_id
left join public.filiais f on f.id = am.filial_id;

-- ---------------------------------------------------------------------------
-- Todos os usuários do aplicativo — a visão do gestor do sistema.
--
-- Uma linha por PESSOA (não por vínculo), com o resumo das academias de que
-- ela participa. Não tem cláusula de permissão própria: com security_invoker,
-- a RLS de profiles é que decide o que cada um enxerga — o ADM vê todos, os
-- demais só quem compartilha academia com eles.
-- ---------------------------------------------------------------------------
create or replace view public.vw_usuarios_sistema as
select
  p.id,
  p.nome,
  p.email,
  p.telefone,
  p.avatar_url,
  p.role as role_sistema,
  p.status,
  p.faixa,
  p.graus,
  p.created_at,
  p.ultimo_acesso,
  (select count(*) from public.academia_membros am
    where am.user_id = p.id and am.status = 'ATIVO')                as total_academias,
  (select string_agg(a.nome, ', ' order by a.nome)
     from public.academia_membros am
     join public.academias a on a.id = am.academia_id
    where am.user_id = p.id and am.status = 'ATIVO')                as academias,
  (select jsonb_agg(jsonb_build_object('academia', a.nome, 'papel', am.role) order by a.nome)
     from public.academia_membros am
     join public.academias a on a.id = am.academia_id
    where am.user_id = p.id and am.status = 'ATIVO')                as vinculos
from public.profiles p;

-- ---------------------------------------------------------------------------
-- As assinaturas com o uso de cada uma — é o que a tela Sistema → Assinaturas
-- lista. Limites já resolvidos (os próprios valem sobre os do plano), e o uso
-- real: quantas academias a pessoa tem e quantas unidades somando todas elas
-- (o crédito de unidades é total). security_invoker: a RLS de assinaturas
-- deixa só o ADM ver todas.
-- ---------------------------------------------------------------------------
create or replace view public.vw_assinaturas as
select
  a.id,
  a.user_id,
  p.nome,
  p.email,
  p.avatar_url,
  p.telefone,
  p.role as role_sistema,
  a.plano_id,
  pl.nome  as plano_nome,
  pl.valor_mensal,
  pl.valor_anual,
  pl.ativo as plano_ativo,
  a.status,
  a.valida_ate,
  a.observacao,
  a.created_at,
  a.updated_at,
  a.max_academias as max_academias_proprio,
  a.max_filiais   as max_filiais_proprio,
  coalesce(a.max_academias, pl.max_academias) as max_academias,
  coalesce(a.max_filiais, pl.max_filiais)     as max_filiais,
  public.assinatura_vigente(a.status, a.valida_ate) as vigente,
  (select string_agg(x.nome, ', ' order by x.nome) from public.academias x where x.dono_id = a.user_id) as academias_nomes,
  (select count(*) from public.academias x where x.dono_id = a.user_id)::integer as academias_usadas,
  (select count(*)
     from public.filiais f
     join public.academias x on x.id = f.academia_id
    where x.dono_id = a.user_id)::integer                                  as filiais_usadas,
  b.bloqueia_em,
  coalesce(b.bloqueia_em <= b.hoje, false) as bloqueada,
  -- até quando vale se pagar hoje: a tela mostra antes de gerar o Pix
  (public.assinatura_ciclo(a.valida_ate, 'MENSAL', b.hoje)).ate as renova_mensal,
  (public.assinatura_ciclo(a.valida_ate, 'ANUAL',  b.hoje)).ate as renova_anual
from public.assinaturas a
join public.profiles p on p.id = a.user_id
left join public.planos_sistema pl on pl.id = a.plano_id
cross join lateral (
  select (now() at time zone 'America/Sao_Paulo')::date as hoje,
         public.assinatura_bloqueio(a.status, a.valida_ate, greatest(pl.valor_mensal, pl.valor_anual) > 0) as bloqueia_em
) b;

-- ---------------------------------------------------------------------------
-- Quem TREINA em cada academia. Parte do VÍNCULO, não do perfil: quem é aluno
-- aqui pode ser professor em outra academia, e as duas linhas coexistem.
--
-- A view não filtra por papel de propósito. Treinar não é um papel: o dono da
-- academia, o mestre e o professor também são graduados — normalmente pelo
-- mestre deles, de fora. Filtrando por role = 'ALUNO', quem dirige a academia
-- ficava invisível no próprio tatame, sem histórico de faixa e sem apuração de
-- tempo de treino. A coluna `role` vai junto para a tela separar quando quiser.
-- ---------------------------------------------------------------------------
create or replace view public.vw_alunos as
select
  p.id,
  p.nome,
  p.email,
  p.telefone,
  p.avatar_url,          -- a foto identifica o aluno mais rápido que o nome
  p.faixa,
  p.graus,
  am.role,
  am.status,
  am.academia_id,
  am.filial_id,
  a.nome as academia_nome,
  f.nome as filial_nome,
  -- desde quando participa desta academia: no controle de mensalidades, o mês
  -- anterior à entrada não aparece como atraso
  am.created_at as membro_desde,
  fq.total  as total_presencas,
  fq.ultimo as ultimo_checkin,
  fq.mes    as presencas_30d,
  -- -------------------------------------------------------------------------
  -- A MENSALIDADE de quem treina — a coluna "Mensalidade" da lista de alunos.
  --
  -- Tudo recortado pela ACADEMIA DESTA LINHA: a mesma pessoa pode treinar em
  -- duas academias, e o atraso numa não é atraso na outra. (Antes, a contagem
  -- de vencidas somava todas as academias da pessoa.)
  --
  -- "Vencida" segue public.aluno_em_dia: em aberto, não suspensa por
  -- trancamento, com vencimento já passado no relógio de Brasília. É pela
  -- data, e não pelo status gravado, porque o status só é recalculado quando a
  -- linha é escrita.
  --
  -- Quem lê é quem cuida do financeiro: com security_invoker, a RLS de
  -- mensalidades zera estas colunas para o resto (a tela nem as mostra).
  -- -------------------------------------------------------------------------
  (select count(*) from public.mensalidades me
     join public.filiais fm on fm.id = me.filial_id
    where me.aluno_id = p.id and fm.academia_id = am.academia_id
      and me.status in ('PENDENTE','ATRASADA') and not me.suspensa
      and me.vencimento < (now() at time zone 'America/Sao_Paulo')::date)                       as mensalidades_vencidas,
  -- o mês vencido mais antigo: "em atraso desde set/2026"
  (select min(me.competencia) from public.mensalidades me
     join public.filiais fm on fm.id = me.filial_id
    where me.aluno_id = p.id and fm.academia_id = am.academia_id
      and me.status in ('PENDENTE','ATRASADA') and not me.suspensa
      and me.vencimento < (now() at time zone 'America/Sao_Paulo')::date)                       as atraso_desde,
  -- o último mês pago (um trimestral pago adiantado aparece aqui como o 3º mês)
  (select max(me.competencia) from public.mensalidades me
     join public.filiais fm on fm.id = me.filial_id
    where me.aluno_id = p.id and fm.academia_id = am.academia_id
      and me.status = 'PAGA')                                                                    as pago_ate,
  -- a situação do mês corrente, se há mensalidade lançada para ele
  (select me.status::text from public.mensalidades me
     join public.filiais fm on fm.id = me.filial_id
    where me.aluno_id = p.id and fm.academia_id = am.academia_id
      and me.competencia = date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date
      and me.status <> 'CANCELADA'
    order by (me.status = 'PAGA') desc
    limit 1)                                                                                     as mensalidade_mes,
  -- matrícula trancada: os meses do período não são cobrados
  exists (select 1 from public.contratos ct
            join public.filiais fc on fc.id = ct.filial_id
           where ct.aluno_id = p.id and fc.academia_id = am.academia_id
             and ct.status = 'TRANCADA')                                                         as matricula_trancada
from public.academia_membros am
join public.profiles  p on p.id = am.user_id
join public.academias a on a.id = am.academia_id
left join public.filiais f on f.id = am.filial_id
-- os três números de presença numa leitura só
left join lateral (
  select count(*) as total,
         max(pr.checkin_em) as ultimo,
         count(*) filter (where pr.checkin_em >= current_date - 40
                            and exists (select 1 from public.aulas au where au.id = pr.aula_id and au.data >= current_date - 30)) as mes
    from public.presencas pr
   where pr.aluno_id = p.id and pr.presente
) fq on true;

-- ---------------------------------------------------------------------------
-- As presenças com tudo que a conferência precisa numa linha só.
--
-- A tela de aprovação agrupa por AULA — é assim que o professor confere, turma
-- por turma, no fim do treino. Por isso a view traz a aula inteira (dia, hora,
-- unidade) junto de quem marcou, e o total de minutos que aquela presença
-- somou ao histórico do aluno.
-- ---------------------------------------------------------------------------
create or replace view public.vw_presencas as
select
  pr.id,
  pr.aula_id,
  pr.aluno_id,
  pr.presente,
  pr.checkin_em,
  pr.aprovada_em,
  pr.aprovada_por,
  pr.justificativa,
  au.data,
  au.hora_inicio,
  au.hora_fim,
  au.filial_id,
  au.horario_id,
  f.nome        as filial_nome,
  f.academia_id,
  a.nome        as academia_nome,
  h.tipo,
  h.publico,
  p.nome        as aluno_nome,
  p.avatar_url,
  p.faixa,
  p.graus,
  p.responsavel_id,
  quem.nome     as registrado_por_nome,
  aprov.nome    as aprovada_por_nome,
  (select coalesce(sum(pt.minutos), 0)::integer
     from public.presenca_tecnicas pt where pt.presenca_id = pr.id) as minutos
from public.presencas pr
join public.aulas     au on au.id = pr.aula_id
join public.filiais    f on f.id  = au.filial_id
join public.academias  a on a.id  = f.academia_id
join public.profiles   p on p.id  = pr.aluno_id
left join public.horarios h    on h.id     = au.horario_id
left join public.profiles quem on quem.id  = pr.registrado_por
left join public.profiles aprov on aprov.id = pr.aprovada_por;

-- Passagens na catraca, com o nome/foto do aluno — alimenta a tela que o
-- professor usa para escolher a aula das passagens que caíram fora da janela.
create or replace view public.vw_catraca_passagens as
select
  cp.id,
  cp.catraca_id,
  ct.nome        as catraca_nome,
  cp.academia_id,
  cp.filial_id,
  f.nome         as filial_nome,
  cp.aluno_id,
  pr.nome        as aluno_nome,
  pr.avatar_url,
  pr.faixa,
  pr.graus,
  cp.quando,
  cp.status,
  cp.aula_id,
  cp.presenca_id,
  cp.created_at
from public.catraca_passagens cp
join      public.catracas  ct on ct.id = cp.catraca_id
left join public.filiais   f  on f.id  = cp.filial_id
join      public.profiles  pr on pr.id = cp.aluno_id;

-- ---------------------------------------------------------------------------
-- Os avisos com a situação de hoje — é o que a tela de gestão lista.
--
-- `confirmacoes` conta só o ciclo atual: no aviso recorrente, quem confirmou
-- em setembro não conta em outubro. `publico_total` é quem deveria ler (com
-- login, do público e da unidade do aviso, sem o autor); o responsável que
-- confirma pelo filho pode fazer a conta passar dele — é uma estimativa.
-- ---------------------------------------------------------------------------
create or replace view public.vw_avisos as
select
  a.*,
  ac.nome as academia_nome,
  f.nome  as filial_nome,
  au.nome as autor_nome,
  public.aviso_no_ar(a) as no_ar,
  public.aviso_ciclo(a) as ciclo_atual,
  (select count(*) from public.aviso_leituras l
    where l.aviso_id = a.id and l.ciclo = public.aviso_ciclo(a))::integer as confirmacoes,
  (select count(*) from public.academia_membros am
     join public.profiles p on p.id = am.user_id
    where am.academia_id = a.academia_id
      and am.status = 'ATIVO'
      and p.responsavel_id is null
      and am.user_id is distinct from a.autor_id
      and (a.destino = 'TODOS'
           or (a.destino = 'ALUNOS' and am.role = 'ALUNO')
           or (a.destino = 'EQUIPE' and am.role <> 'ALUNO'))
      and (a.filial_id is null or am.filial_id = a.filial_id))::integer as publico_total
from public.avisos a
join public.academias ac on ac.id = a.academia_id
left join public.filiais  f  on f.id  = a.filial_id
left join public.profiles au on au.id = a.autor_id;

create or replace view public.vw_horarios as
select
  h.id,
  h.filial_id,
  h.descricao,
  h.dia_semana,
  h.hora_inicio,
  h.hora_fim,
  h.tipo,
  h.publico,
  h.nivel,
  h.faixa_etaria,
  h.modalidade,
  h.status,
  h.created_at,
  h.aceita_experimental,
  f.nome as filial_nome,
  f.academia_id,
  case h.dia_semana when 0 then 'Domingo' when 1 then 'Segunda' when 2 then 'Terça'
                    when 3 then 'Quarta'  when 4 then 'Quinta'  when 5 then 'Sexta'
                    else 'Sábado' end as dia_nome,
  (select coalesce(array_agg(hp.professor_id order by hp.principal desc), '{}'::uuid[])
     from public.horario_professores hp where hp.horario_id = h.id)   as professores_ids,
  (select string_agg(pr.nome, ', ' order by hp.principal desc, pr.nome)
     from public.horario_professores hp
     join public.profiles pr on pr.id = hp.professor_id
    where hp.horario_id = h.id)                                       as professores,
  (select count(*) from public.aulas au where au.horario_id = h.id)   as total_aulas
from public.horarios h
join public.filiais f on f.id = h.filial_id;

create or replace view public.vw_filiais as
select
  f.*,
  a.nome     as academia_nome,
  a.logo_url as academia_logo_url,
  r.nome     as responsavel_nome,
  (select count(*) from public.horarios h where h.filial_id = f.id and h.status = 'ATIVO')  as total_horarios,
  (select count(*) from public.membros m  where m.filial_id = f.id and m.status = 'ATIVO')  as total_membros,
  (select count(*) from public.profiles p where p.filial_id = f.id and p.role = 'ALUNO' and p.status = 'ATIVO') as total_alunos
from public.filiais f
join public.academias a on a.id = f.academia_id
left join public.profiles r on r.id = f.responsavel_id;

create or replace view public.vw_academias as
select
  a.*,
  d.nome as dono_nome,
  (select count(*) from public.filiais f  where f.academia_id = a.id) as total_filiais,
  (select count(*) from public.profiles p where p.academia_id = a.id and p.role = 'ALUNO') as total_alunos,
  (select count(*) from public.profiles p where p.academia_id = a.id and p.role in ('MESTRE','PROFESSOR','INSTRUTOR')) as total_equipe
from public.academias a
left join public.profiles d on d.id = a.dono_id;

create or replace view public.vw_tecnicas as
select
  t.*,
  a.nome as academia_nome,
  (select count(*) from public.plano_itens pi where pi.tecnica_id = t.id) as total_usos
from public.tecnicas t
join public.academias a on a.id = t.academia_id;

-- Os horários de cada plano, com a unidade e a duração — alimenta a lista de
-- seleção da tela e mostra quais slots já estão comprometidos.
create or replace view public.vw_plano_horarios as
select
  ph.plano_id,
  ph.horario_id,
  p.academia_id,
  p.titulo      as plano_titulo,
  p.data_inicio,
  p.data_fim,
  h.filial_id,
  f.nome        as filial_nome,
  h.dia_semana,
  h.hora_inicio,
  h.hora_fim,
  h.tipo,
  h.publico,
  public.duracao_horario(h.id) as duracao_min
from public.plano_horarios ph
join public.planos_treino p on p.id = ph.plano_id
join public.horarios h on h.id = ph.horario_id
join public.filiais  f on f.id = h.filial_id;

-- O plano com o tempo somado por etapa e o alcance dele: é o que a tela compara
-- com a duração do horário mais curto para dizer se o treino cabe.
create or replace view public.vw_planos_treino as
select
  p.*,
  a.nome as academia_nome,
  coalesce(g.total_horarios, 0)  as total_horarios,
  coalesce(g.total_filiais, 0)   as total_filiais,
  g.duracao_min,
  g.unidades,
  coalesce(i.total_itens, 0)     as total_itens,
  coalesce(i.total_min, 0)       as total_min,
  coalesce(i.aquecimento_min, 0) as aquecimento_min,
  coalesce(i.tecnica_min, 0)     as tecnica_min,
  coalesce(i.sparring_min, 0)    as sparring_min,
  coalesce(i.descanso_min, 0)    as descanso_min,
  coalesce(i.sequencia, '[]'::jsonb) as sequencia,
  autor.nome as autor_nome
from public.planos_treino p
join public.academias a on a.id = p.academia_id
left join lateral (
  select
    count(*)                          as total_horarios,
    count(distinct h.filial_id)       as total_filiais,
    -- o teto do plano é o horário mais curto entre os escolhidos
    min(public.duracao_horario(h.id)) as duracao_min,
    string_agg(distinct f.nome, ', ') as unidades
  from public.plano_horarios ph
  join public.horarios h on h.id = ph.horario_id
  join public.filiais  f on f.id = h.filial_id
  where ph.plano_id = p.id
) g on true
left join lateral (
  select
    count(*)                                                                   as total_itens,
    sum(pi.minutos)                                                            as total_min,
    sum(pi.minutos) filter (where not pi.descanso and pi.etapa = 'AQUECIMENTO') as aquecimento_min,
    sum(pi.minutos) filter (where not pi.descanso and pi.etapa = 'TECNICA')     as tecnica_min,
    sum(pi.minutos) filter (where not pi.descanso and pi.etapa = 'SPARRING')    as sparring_min,
    sum(pi.minutos) filter (where pi.descanso)                                 as descanso_min,
    -- a sequência crua, na ordem da aula: é o que a barra da tela desenha
    jsonb_agg(
      jsonb_build_object('etapa', pi.etapa, 'descanso', pi.descanso, 'minutos', pi.minutos)
      order by pi.ordem
    ) as sequencia
  from public.plano_itens pi
  where pi.plano_id = p.id
) i on true
left join public.profiles autor on autor.id = p.created_by;

-- ---------------------------------------------------------------------------
-- 07.1 Segurança das views: RLS avaliada com o usuário que consulta
--      (requer PostgreSQL 15+; Supabase atual atende)
-- ---------------------------------------------------------------------------
do $$
declare
  v_view text;
begin
  if current_setting('server_version_num')::int >= 150000 then
    foreach v_view in array array[
      'vw_alunos','vw_horarios','vw_filiais','vw_academias',
      'vw_tecnicas','vw_planos_treino','vw_plano_horarios','vw_membros_academia',
      'vw_usuarios_sistema','vw_presencas','vw_avisos','vw_assinaturas',
      'vw_catraca_passagens'
    ] loop
      execute format('alter view public.%I set (security_invoker = on)', v_view);
    end loop;
  else
    raise exception
      'PostgreSQL % não suporta security_invoker em views. Sem ele as views furam a RLS — atualize para 15+ antes de usar em produção.',
      current_setting('server_version');
  end if;
end
$$;

comment on view public.vw_alunos    is 'Quem treina em cada academia — inclusive a direção — com faixa, presenças e pendências. security_invoker: respeita a RLS de profiles.';
comment on view public.vw_horarios  is 'Grade semanal com filial e professor. security_invoker: respeita a RLS de horarios.';
comment on view public.vw_filiais   is 'Filiais com totais de horários e membros. security_invoker: respeita a RLS de filiais.';
comment on view public.vw_academias is 'Academias com totais de filiais, alunos e equipe. security_invoker: respeita a RLS de academias.';
comment on view public.vw_tecnicas   is 'Acervo de técnicas com quantas vezes cada uma já foi planejada.';
comment on view public.vw_planos_treino is 'Planejamentos com o tempo somado por etapa e a duração do horário mais curto em que serão aplicados.';
comment on view public.vw_plano_horarios is 'Horários ocupados por cada planejamento, com unidade e duração.';
comment on view public.vw_membros_academia is 'Quem participa de cada academia e com que papel NELA.';
comment on view public.vw_usuarios_sistema is 'Todos os usuários do aplicativo, com as academias de que participam. Visão do gestor do sistema.';
comment on view public.vw_presencas is 'Presenças com aula, unidade, aluno e situação da aprovação. Alimenta a tela de conferência.';
comment on view public.vw_avisos is 'Avisos com a situação de hoje (no ar, ciclo) e as confirmações de leitura do ciclo atual.';
comment on view public.vw_assinaturas is 'Assinaturas com os limites resolvidos e o uso (academias e unidades). Tela do ADM.';


-- ============================================================================
-- 08. RLS — HABILITAÇÃO
-- ============================================================================
alter table public.profiles     enable row level security;
alter table public.academias    enable row level security;
alter table public.filiais      enable row level security;
alter table public.membros      enable row level security;
alter table public.academia_membros enable row level security;
alter table public.horarios     enable row level security;
alter table public.horario_professores enable row level security;
alter table public.aulas        enable row level security;
alter table public.presencas    enable row level security;
alter table public.presenca_tecnicas enable row level security;
alter table public.graduacoes   enable row level security;
alter table public.planos       enable row level security;
alter table public.contratos    enable row level security;
alter table public.mensalidades enable row level security;
alter table public.avisos        enable row level security;
alter table public.convite_links enable row level security;
alter table public.solicitacoes  enable row level security;
alter table public.tecnicas      enable row level security;
alter table public.planos_treino  enable row level security;
alter table public.plano_horarios enable row level security;
alter table public.plano_itens    enable row level security;
alter table public.aulas_experimentais enable row level security;
alter table public.aviso_leituras enable row level security;
alter table public.produtos       enable row level security;
alter table public.pedidos_loja   enable row level security;
alter table public.anuncios       enable row level security;
alter table public.trancamentos   enable row level security;
alter table public.treinos_livres enable row level security;
alter table public.planos_sistema enable row level security;
alter table public.assinaturas    enable row level security;
alter table public.graduacao_matriz enable row level security;
alter table public.lancamentos      enable row level security;
alter table public.lancamentos_recorrentes enable row level security;
alter table public.aulas_ministradas enable row level security;
alter table public.professor_valores enable row level security;
alter table public.professor_valores_hist enable row level security;
alter table public.feedbacks        enable row level security;
alter table public.catracas         enable row level security;
alter table public.catraca_usuarios enable row level security;
alter table public.catraca_passagens enable row level security;


-- ============================================================================
-- 09. RLS — POLICIES
--
-- DESEMPENHO: nenhuma policy de escrita usa `FOR ALL`.
--
-- No PostgreSQL, o USING de uma policy FOR ALL também vale no SELECT. Como as
-- policies de escrita chamam funções por LINHA (pode_lancar_presenca(filial_id)
-- e afins, que consultam profiles/filiais/membros), um `select` em presencas ou
-- mensalidades acabaria executando essas funções milhões de vezes.
--
-- Separando em INSERT / UPDATE / DELETE, a leitura paga só a policy de SELECT
-- — que compara colunas contra conjuntos calculados uma única vez por consulta
-- (`filial_id in (select public.minhas_filiais())` vira InitPlan).
-- ============================================================================

-- ---------- profiles ----------
-- ---------------------------------------------------------------------------
-- QUEM LÊ O CADASTRO DE QUEM (LGPD, art. 6º III — necessidade)
--
-- A regra antiga era "compartilhamos academia, então eu te vejo". Pela tela
-- isso passava despercebido — a lista mostra nome e foto —, mas a API devolve
-- a LINHA INTEIRA: qualquer aluno logado podia pedir o cadastro de todos os
-- colegas da academia (telefone, e-mail, nascimento, contato de emergência).
-- Colega não administra colega, e o dado não é dele.
--
-- Agora são quatro caminhos, nesta ordem:
--   1. o próprio titular e os dependentes dele;
--   2. o ADM do sistema;
--   3. a EQUIPE lendo quem treina na academia/unidade dela — é o trabalho
--      dela, e é por isso que a direção continua vendo a lista de alunos;
--   4. qualquer integrante lendo a EQUIPE da academia dele — o nome do
--      professor aparece na grade, no aviso, no feedback e na graduação; sem
--      este caminho o aluno passa a ver "—" em todos eles;
--   5. a equipe lendo quem PEDIU para entrar. O solicitante ainda não é
--      membro — o vínculo só nasce na aprovação —, e sem este caminho a tela
--      de Convites listaria pedidos sem nome nem foto, para aprovar às cegas.
--      Quem pediu ofereceu o próprio cadastro ao pedir.
--
-- E o que sobra da linha, mesmo para quem pode lê-la, está limitado por
-- privilégio de COLUNA na seção 10: CPF, nascimento, peso, altura, contato de
-- emergência e observações não saem por consulta nenhuma — só pelas funções
-- auditadas da seção 12.
--
-- Quem mudar isto mude junto public.pode_ver_perfil() (seção 12), que repete a
-- regra para as fotos no Storage. Aqui a forma é INLINE de propósito: a policy
-- roda por LINHA, e `in (select f())` vira InitPlan (ver a nota da seção 09).
-- ---------------------------------------------------------------------------
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    -- o dependente é administrado pelo responsável: ele enxerga sempre
    or responsavel_id = (select auth.uid())
    or (select public.is_adm())
    -- a equipe enxerga quem treina na academia dela
    or exists (
      select 1 from public.academia_membros am
       where am.user_id = public.profiles.id
         and am.academia_id in (select public.minhas_academias_equipe())
    )
    or exists (
      select 1 from public.membros m
       where m.user_id = public.profiles.id
         and m.filial_id in (select public.filiais_da_equipe())
    )
    -- e todo integrante enxerga a equipe da academia em que participa
    or exists (
      select 1 from public.academia_membros am
       where am.user_id = public.profiles.id
         and am.status = 'ATIVO'
         and am.role in ('MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR')
         and am.academia_id in (select public.minhas_academias())
    )
    -- quem pediu para entrar, para a equipe que vai decidir
    or exists (
      select 1 from public.solicitacoes s
       where s.user_id = public.profiles.id
         and s.academia_id in (select public.minhas_academias_equipe())
    )
  );

-- Criar dependente é direito de qualquer usuário: o perfil nasce com
-- responsavel_id apontando para quem o criou.
drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles
  for insert to authenticated
  with check (id = auth.uid() or responsavel_id = auth.uid() or public.is_adm());

-- ---------------------------------------------------------------------------
-- Os DADOS PESSOAIS são de quem os tem.
--
-- Nome, telefone, CPF, nascimento, foto, contato de emergência: só a própria
-- pessoa altera. O dependente é a exceção necessária — ele não tem login, e
-- quem responde por ele é o responsável.
--
-- A direção da academia NÃO edita o cadastro de ninguém. O que ela gerencia é
-- o VÍNCULO (papel, situação e unidade), e isso vive em academia_membros, com
-- policy própria. O ADM do sistema continua podendo agir sobre a conta —
-- bloquear alguém é atribuição dele.
-- ---------------------------------------------------------------------------
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles
  for update to authenticated
  using (id = auth.uid() or responsavel_id = auth.uid() or public.is_adm())
  with check (id = auth.uid() or responsavel_id = auth.uid() or public.is_adm());

-- O responsável remove o próprio dependente; o resto é do ADM.
drop policy if exists profiles_delete on public.profiles;
create policy profiles_delete on public.profiles
  for delete to authenticated
  using (public.is_adm() or responsavel_id = auth.uid());

-- ---------- academias ----------
drop policy if exists academias_select on public.academias;
create policy academias_select on public.academias
  for select to authenticated
  using (
    (select public.is_adm())
    or dono_id = (select auth.uid())
    or id in (select public.minhas_academias())
  );

drop policy if exists academias_insert on public.academias;
create policy academias_insert on public.academias
  for insert to authenticated
  with check (public.pode_criar_academia() and (dono_id = auth.uid() or public.is_adm()));

drop policy if exists academias_update on public.academias;
create policy academias_update on public.academias
  for update to authenticated
  using (public.pode_gerir_academia(id))
  with check (public.pode_gerir_academia(id));

drop policy if exists academias_delete on public.academias;
create policy academias_delete on public.academias
  for delete to authenticated
  using (public.is_adm() or dono_id = auth.uid());

-- ---------- filiais ----------
drop policy if exists filiais_select on public.filiais;
create policy filiais_select on public.filiais
  for select to authenticated
  using (academia_id in (select public.minhas_academias()) or id in (select public.minhas_filiais()));

drop policy if exists filiais_insert on public.filiais;
create policy filiais_insert on public.filiais
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists filiais_update on public.filiais;
create policy filiais_update on public.filiais
  for update to authenticated
  using (public.pode_gerir_academia(academia_id) or public.pode_gerir_filial(id))
  with check (public.pode_gerir_academia(academia_id) or public.pode_gerir_filial(id));

drop policy if exists filiais_delete on public.filiais;
create policy filiais_delete on public.filiais
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- academia_membros ----------
-- É a tabela que diz de quais academias a pessoa participa e com que papel.
-- Quem dirige a academia gerencia os vínculos dela — inclusive promovendo
-- alguém que entrou como aluno. O trigger tg_protege_membro limita até onde.
drop policy if exists academia_membros_select on public.academia_membros;
create policy academia_membros_select on public.academia_membros
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or user_id in (select public.meus_dependentes())
    or academia_id in (select public.minhas_academias())
  );

drop policy if exists academia_membros_insert on public.academia_membros;
create policy academia_membros_insert on public.academia_membros
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

-- Só a DIREÇÃO altera o vínculo — inclusive a unidade em que a pessoa está
-- lotada. A filial do aluno é decisão de organização da academia, não escolha
-- de quem treina. (Sair da academia continua sendo direito dele, no delete.)
drop policy if exists academia_membros_update on public.academia_membros;
create policy academia_membros_update on public.academia_membros
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

-- sair de uma academia é direito de quem participa; tirar alguém é da direção
drop policy if exists academia_membros_delete on public.academia_membros;
create policy academia_membros_delete on public.academia_membros
  for delete to authenticated
  using (user_id = auth.uid() or public.pode_gerir_academia(academia_id));

-- ---------- membros ----------
drop policy if exists membros_select on public.membros;
create policy membros_select on public.membros
  for select to authenticated
  using (user_id = (select auth.uid()) or filial_id in (select public.minhas_filiais()));

drop policy if exists membros_insert on public.membros;
create policy membros_insert on public.membros
  for insert to authenticated
  with check (public.pode_gerir_filial(filial_id));

drop policy if exists membros_update on public.membros;
create policy membros_update on public.membros
  for update to authenticated
  using (public.pode_gerir_filial(filial_id))
  with check (public.pode_gerir_filial(filial_id));

drop policy if exists membros_delete on public.membros;
create policy membros_delete on public.membros
  for delete to authenticated
  using (public.pode_gerir_filial(filial_id));

-- ---------- horarios ----------
-- Todo mundo da filial (inclusive aluno) enxerga a grade; só a gestão altera.
drop policy if exists horarios_select on public.horarios;
create policy horarios_select on public.horarios
  for select to authenticated
  using (filial_id in (select public.minhas_filiais()) or filial_id = (select public.minha_filial()));

drop policy if exists horarios_insert on public.horarios;
create policy horarios_insert on public.horarios
  for insert to authenticated
  with check (public.pode_gerir_filial(filial_id));

drop policy if exists horarios_update on public.horarios;
create policy horarios_update on public.horarios
  for update to authenticated
  using (
    public.pode_gerir_filial(filial_id)
    or exists (select 1 from public.horario_professores hp
                where hp.horario_id = public.horarios.id and hp.professor_id = auth.uid())
  )
  with check (
    public.pode_gerir_filial(filial_id)
    or exists (select 1 from public.horario_professores hp
                where hp.horario_id = public.horarios.id and hp.professor_id = auth.uid())
  );

drop policy if exists horarios_delete on public.horarios;
create policy horarios_delete on public.horarios
  for delete to authenticated
  using (public.pode_gerir_filial(filial_id));

-- ---------- horario_professores ----------
drop policy if exists horprof_select on public.horario_professores;
create policy horprof_select on public.horario_professores
  for select to authenticated
  using (
    professor_id = (select auth.uid())
    or public.filial_do_horario(horario_id) in (select public.minhas_filiais())
    or public.filial_do_horario(horario_id) = (select public.minha_filial())
  );

drop policy if exists horprof_write  on public.horario_professores;
drop policy if exists horprof_insert on public.horario_professores;
drop policy if exists horprof_update on public.horario_professores;
drop policy if exists horprof_delete on public.horario_professores;

create policy horprof_insert on public.horario_professores
  for insert to authenticated
  with check (public.pode_gerir_filial(public.filial_do_horario(horario_id)));

create policy horprof_update on public.horario_professores
  for update to authenticated
  using (public.pode_gerir_filial(public.filial_do_horario(horario_id)))
  with check (public.pode_gerir_filial(public.filial_do_horario(horario_id)));

create policy horprof_delete on public.horario_professores
  for delete to authenticated
  using (public.pode_gerir_filial(public.filial_do_horario(horario_id)));

-- ---------- aulas ----------
drop policy if exists aulas_select on public.aulas;
create policy aulas_select on public.aulas
  for select to authenticated
  using (filial_id in (select public.minhas_filiais()) or filial_id = (select public.minha_filial()));

drop policy if exists aulas_write  on public.aulas;
drop policy if exists aulas_insert on public.aulas;
drop policy if exists aulas_update on public.aulas;
drop policy if exists aulas_delete on public.aulas;

create policy aulas_insert on public.aulas
  for insert to authenticated
  with check (public.pode_lancar_presenca(filial_id));

create policy aulas_update on public.aulas
  for update to authenticated
  using (public.pode_lancar_presenca(filial_id))
  with check (public.pode_lancar_presenca(filial_id));

create policy aulas_delete on public.aulas
  for delete to authenticated
  using (public.pode_lancar_presenca(filial_id));

-- ---------- presencas ----------
-- O check-in é feito pelo próprio aluno, via public.fazer_checkin (SECURITY
-- DEFINER). Estas policies cobrem a leitura e os ajustes da gestão.
drop policy if exists presencas_select on public.presencas;
create policy presencas_select on public.presencas
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    -- o responsável acompanha a frequência do dependente
    or aluno_id in (select public.meus_dependentes())
    -- a consulta fica DENTRO da regra (e não numa função) porque esta é a tabela
    -- que mais cresce: uma chamada de função por check-in lido travava a lista
    -- de alunos de uma academia com um ano de uso
    or exists (
      select 1 from public.aulas a
       where a.id = public.presencas.aula_id
         and a.filial_id in (select public.minhas_filiais())
    )
  );

drop policy if exists presencas_write  on public.presencas;
drop policy if exists presencas_insert on public.presencas;
drop policy if exists presencas_update on public.presencas;
drop policy if exists presencas_delete on public.presencas;

-- ---------------------------------------------------------------------------
-- A presença é do aluno ENQUANTO ninguém conferiu.
--
-- Marcada, ela pode ser desfeita por quem marcou — errou o treino, marcou pelo
-- dependente errado. Depois que o professor aprova, o registro é definitivo:
-- some da alçada do aluno e passa a ser da equipe, e quem exclui é professor
-- para cima (o instrutor lança presença, mas não desfaz o que foi conferido).
--
-- `aprovada_em` é lido da linha ANTIGA no `using` e da NOVA no `with check`;
-- por isso a própria aprovação passa: a linha velha está pendente, e quem
-- aprova satisfaz os dois lados.
-- ---------------------------------------------------------------------------
create policy presencas_insert on public.presencas
  for insert to authenticated
  with check (
    public.posso_agir_por(aluno_id)
    or public.pode_lancar_presenca(public.filial_da_aula(aula_id))
  );

create policy presencas_update on public.presencas
  for update to authenticated
  using (
    (public.posso_agir_por(aluno_id) and aprovada_em is null)
    or public.pode_aprovar_presenca(public.filial_da_aula(aula_id))
    or (public.pode_lancar_presenca(public.filial_da_aula(aula_id)) and aprovada_em is null)
  )
  with check (
    (public.posso_agir_por(aluno_id) and aprovada_em is null)
    or public.pode_aprovar_presenca(public.filial_da_aula(aula_id))
    or (public.pode_lancar_presenca(public.filial_da_aula(aula_id)) and aprovada_em is null)
  );

create policy presencas_delete on public.presencas
  for delete to authenticated
  using (
    (public.posso_agir_por(aluno_id) and aprovada_em is null)
    or public.pode_aprovar_presenca(public.filial_da_aula(aula_id))
  );

-- ---------- presenca_tecnicas ----------
-- O extrato é do aluno: ele vê o próprio, e a academia vê o de quem treina
-- nela. Quem escreve, na prática, é o trigger de apuração (SECURITY DEFINER);
-- as policies de escrita cobrem só a correção manual pela direção.
drop policy if exists presenca_tecnicas_select on public.presenca_tecnicas;
create policy presenca_tecnicas_select on public.presenca_tecnicas
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    or aluno_id in (select public.meus_dependentes())
    or (academia_id is not null and academia_id in (select public.minhas_academias()))
  );

drop policy if exists presenca_tecnicas_insert on public.presenca_tecnicas;
create policy presenca_tecnicas_insert on public.presenca_tecnicas
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists presenca_tecnicas_update on public.presenca_tecnicas;
create policy presenca_tecnicas_update on public.presenca_tecnicas
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists presenca_tecnicas_delete on public.presenca_tecnicas;
create policy presenca_tecnicas_delete on public.presenca_tecnicas
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- graduacoes ----------
drop policy if exists graduacoes_select on public.graduacoes;
create policy graduacoes_select on public.graduacoes
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    or aluno_id in (select public.meus_dependentes())
    or (select public.is_adm())
    or (academia_id is not null and academia_id in (select public.minhas_academias()))
    or exists (select 1 from public.academia_membros am
                where am.user_id = public.graduacoes.aluno_id
                  and am.academia_id in (select public.minhas_academias()))
  );

-- A regra de quem gradua o quê vive em public.pode_graduar (plpgsql).
drop policy if exists graduacoes_insert on public.graduacoes;
create policy graduacoes_insert on public.graduacoes
  for insert to authenticated
  with check (public.pode_graduar(aluno_id, faixa)
              and (academia_id is null or public.gradua_na_academia(academia_id)));

-- Corrigir e excluir o que já foi concedido é da DIREÇÃO da academia (ADM,
-- Mestre ADM, Mestre) — o professor concede até a marrom, mas não reescreve o
-- histórico. O `with check` mantém o limite de quem pode conceder cada faixa,
-- para que uma correção não vire um atalho para conceder uma preta.
drop policy if exists graduacoes_update on public.graduacoes;
create policy graduacoes_update on public.graduacoes
  for update to authenticated
  using (public.is_adm() or public.pode_gerir_academia(academia_id))
  with check (public.pode_graduar(aluno_id, faixa)
              and (academia_id is null or public.gradua_na_academia(academia_id)));

drop policy if exists graduacoes_delete on public.graduacoes;
create policy graduacoes_delete on public.graduacoes
  for delete to authenticated
  using (public.is_adm() or public.pode_gerir_academia(academia_id));

-- ---------- planos ----------
drop policy if exists planos_select on public.planos;
create policy planos_select on public.planos
  for select to authenticated
  using (academia_id in (select public.minhas_academias()));

drop policy if exists planos_write  on public.planos;
drop policy if exists planos_insert on public.planos;
drop policy if exists planos_update on public.planos;
drop policy if exists planos_delete on public.planos;

create policy planos_insert on public.planos
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

create policy planos_update on public.planos
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

create policy planos_delete on public.planos
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- contratos ----------
drop policy if exists contratos_select on public.contratos;
create policy contratos_select on public.contratos
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    -- quem paga é o responsável: ele precisa ver o contrato do dependente
    or aluno_id in (select public.meus_dependentes())
    -- por filial, só quem cuida do financeiro (ver filiais_do_financeiro)
    or filial_id in (select public.filiais_do_financeiro())
  );

drop policy if exists contratos_write  on public.contratos;
drop policy if exists contratos_insert on public.contratos;
drop policy if exists contratos_update on public.contratos;
drop policy if exists contratos_delete on public.contratos;

create policy contratos_insert on public.contratos
  for insert to authenticated
  with check (public.pode_gerir_filial(filial_id));

create policy contratos_update on public.contratos
  for update to authenticated
  using (public.pode_gerir_filial(filial_id))
  with check (public.pode_gerir_filial(filial_id));

create policy contratos_delete on public.contratos
  for delete to authenticated
  using (public.pode_gerir_filial(filial_id));

-- ---------- mensalidades ----------
-- A cobrança é de quem paga e de quem cobra. Por filial entra só quem cuida do
-- financeiro dela; o aluno chega pelas próprias linhas e pelas do dependente.
drop policy if exists mensalidades_select on public.mensalidades;
create policy mensalidades_select on public.mensalidades
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    or aluno_id in (select public.meus_dependentes())
    or filial_id in (select public.filiais_do_financeiro())
  );

drop policy if exists mensalidades_write  on public.mensalidades;
drop policy if exists mensalidades_insert on public.mensalidades;
drop policy if exists mensalidades_update on public.mensalidades;
drop policy if exists mensalidades_delete on public.mensalidades;

create policy mensalidades_insert on public.mensalidades
  for insert to authenticated
  with check (public.pode_gerir_filial(filial_id));

create policy mensalidades_update on public.mensalidades
  for update to authenticated
  using (public.pode_gerir_filial(filial_id))
  with check (public.pode_gerir_filial(filial_id));

create policy mensalidades_delete on public.mensalidades
  for delete to authenticated
  using (public.pode_gerir_filial(filial_id));

-- ---------- avisos ----------
drop policy if exists avisos_select on public.avisos;
create policy avisos_select on public.avisos
  for select to authenticated
  using (
    academia_id in (select public.minhas_academias())
    or filial_id in (select public.minhas_filiais())
  );

drop policy if exists avisos_write  on public.avisos;
drop policy if exists avisos_insert on public.avisos;
drop policy if exists avisos_update on public.avisos;
drop policy if exists avisos_delete on public.avisos;

-- Publicar é da DIREÇÃO (ADM, Mestre ADM, Mestre): o aviso vira pop-up que
-- trava a tela de todo mundo até a confirmação. A mesma lista de
-- publicarAviso em src/lib/constants.js.
create policy avisos_insert on public.avisos
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

create policy avisos_update on public.avisos
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

create policy avisos_delete on public.avisos
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- aviso_leituras ----------
-- Cada um vê as próprias confirmações; a direção vê as da academia (quem já
-- leu). Confirmar passa por confirmar_leitura_aviso, que calcula o ciclo: não
-- há INSERT direto. Apagar é da direção — é o "pedir nova confirmação".
drop policy if exists aviso_leituras_select on public.aviso_leituras;
create policy aviso_leituras_select on public.aviso_leituras
  for select to authenticated
  using (user_id = (select auth.uid()) or public.pode_gerir_academia(public.academia_do_aviso(aviso_id)));

drop policy if exists aviso_leituras_delete on public.aviso_leituras;
create policy aviso_leituras_delete on public.aviso_leituras
  for delete to authenticated
  using (public.pode_gerir_academia(public.academia_do_aviso(aviso_id)));

-- ---------- convite_links ----------
-- Quem abre o link não lê a tabela: usa public.convite_link_info (definer).
drop policy if exists convite_links_select on public.convite_links;
create policy convite_links_select on public.convite_links
  for select to authenticated
  using (public.pode_gerir_academia(academia_id) or (filial_id is not null and public.pode_gerir_filial(filial_id)));

drop policy if exists convite_links_write  on public.convite_links;
drop policy if exists convite_links_insert on public.convite_links;
drop policy if exists convite_links_update on public.convite_links;
drop policy if exists convite_links_delete on public.convite_links;

create policy convite_links_insert on public.convite_links
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id) or (filial_id is not null and public.pode_gerir_filial(filial_id)));

create policy convite_links_update on public.convite_links
  for update to authenticated
  using (public.pode_gerir_academia(academia_id) or (filial_id is not null and public.pode_gerir_filial(filial_id)))
  with check (public.pode_gerir_academia(academia_id) or (filial_id is not null and public.pode_gerir_filial(filial_id)));

create policy convite_links_delete on public.convite_links
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id) or (filial_id is not null and public.pode_gerir_filial(filial_id)));

-- ---------- solicitacoes ----------
-- O solicitante acompanha o próprio pedido; a gestão vê os da academia.
-- Criar/decidir passa pelas funções solicitar_participacao e decidir_solicitacoes.
drop policy if exists solicitacoes_select on public.solicitacoes;
create policy solicitacoes_select on public.solicitacoes
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or user_id in (select public.meus_dependentes())
    or public.pode_gerir_academia(academia_id)
    or (filial_id is not null and public.pode_gerir_filial(filial_id))
  );

drop policy if exists solicitacoes_update on public.solicitacoes;
create policy solicitacoes_update on public.solicitacoes
  for update to authenticated
  using (
    public.pode_gerir_academia(academia_id)
    or (filial_id is not null and public.pode_gerir_filial(filial_id))
  )
  with check (
    public.pode_gerir_academia(academia_id)
    or (filial_id is not null and public.pode_gerir_filial(filial_id))
  );

-- O próprio solicitante pode desistir enquanto está pendente.
drop policy if exists solicitacoes_delete on public.solicitacoes;
create policy solicitacoes_delete on public.solicitacoes
  for delete to authenticated
  using (
    (status = 'PENDENTE'
      and (user_id = auth.uid() or user_id in (select public.meus_dependentes())))
    or public.pode_gerir_academia(academia_id)
  );


-- ---------- tecnicas ----------
-- Todo mundo da academia consulta o acervo (o aluno também: é o conteúdo do
-- treino). Manter é da direção e dos professores.
drop policy if exists tecnicas_select on public.tecnicas;
create policy tecnicas_select on public.tecnicas
  for select to authenticated
  using (academia_id in (select public.minhas_academias()));

drop policy if exists tecnicas_write  on public.tecnicas;
drop policy if exists tecnicas_insert on public.tecnicas;
drop policy if exists tecnicas_update on public.tecnicas;
drop policy if exists tecnicas_delete on public.tecnicas;

create policy tecnicas_insert on public.tecnicas
  for insert to authenticated
  with check (public.pode_gerir_tecnicas(academia_id));

create policy tecnicas_update on public.tecnicas
  for update to authenticated
  using (public.pode_gerir_tecnicas(academia_id))
  with check (public.pode_gerir_tecnicas(academia_id));

create policy tecnicas_delete on public.tecnicas
  for delete to authenticated
  using (public.pode_gerir_tecnicas(academia_id));

-- ---------- planos_treino ----------
-- Quem é da academia enxerga o plano (o aluno também: é a aula dele);
-- quem dá aula escreve.
drop policy if exists planos_treino_select on public.planos_treino;
create policy planos_treino_select on public.planos_treino
  for select to authenticated
  using (academia_id in (select public.minhas_academias()));

drop policy if exists planos_treino_write  on public.planos_treino;
drop policy if exists planos_treino_insert on public.planos_treino;
drop policy if exists planos_treino_update on public.planos_treino;
drop policy if exists planos_treino_delete on public.planos_treino;

create policy planos_treino_insert on public.planos_treino
  for insert to authenticated
  with check (public.pode_planejar(academia_id));

create policy planos_treino_update on public.planos_treino
  for update to authenticated
  using (public.pode_planejar(academia_id))
  with check (public.pode_planejar(academia_id));

create policy planos_treino_delete on public.planos_treino
  for delete to authenticated
  using (public.pode_planejar(academia_id));

-- ---------- plano_horarios ----------
-- Ligar um plano a um horário exige mandar no plano E na unidade do horário.
drop policy if exists plano_horarios_select on public.plano_horarios;
create policy plano_horarios_select on public.plano_horarios
  for select to authenticated
  using (
    public.academia_do_plano(plano_id) in (select public.minhas_academias())
    or public.filial_do_horario(horario_id) in (select public.minhas_filiais())
  );

drop policy if exists plano_horarios_write  on public.plano_horarios;
drop policy if exists plano_horarios_insert on public.plano_horarios;
drop policy if exists plano_horarios_update on public.plano_horarios;
drop policy if exists plano_horarios_delete on public.plano_horarios;

create policy plano_horarios_insert on public.plano_horarios
  for insert to authenticated
  with check (
    public.pode_planejar(public.academia_do_plano(plano_id))
    and public.pode_lancar_presenca(public.filial_do_horario(horario_id))
  );

create policy plano_horarios_update on public.plano_horarios
  for update to authenticated
  using (
    public.pode_planejar(public.academia_do_plano(plano_id))
    and public.pode_lancar_presenca(public.filial_do_horario(horario_id))
  )
  with check (
    public.pode_planejar(public.academia_do_plano(plano_id))
    and public.pode_lancar_presenca(public.filial_do_horario(horario_id))
  );

create policy plano_horarios_delete on public.plano_horarios
  for delete to authenticated
  using (
    public.pode_planejar(public.academia_do_plano(plano_id))
    and public.pode_lancar_presenca(public.filial_do_horario(horario_id))
  );

-- ---------- plano_itens ----------
drop policy if exists plano_itens_select on public.plano_itens;
create policy plano_itens_select on public.plano_itens
  for select to authenticated
  using (public.academia_do_plano(plano_id) in (select public.minhas_academias()));

drop policy if exists plano_itens_write  on public.plano_itens;
drop policy if exists plano_itens_insert on public.plano_itens;
drop policy if exists plano_itens_update on public.plano_itens;
drop policy if exists plano_itens_delete on public.plano_itens;

create policy plano_itens_insert on public.plano_itens
  for insert to authenticated
  with check (public.pode_planejar(public.academia_do_plano(plano_id)));

create policy plano_itens_update on public.plano_itens
  for update to authenticated
  using (public.pode_planejar(public.academia_do_plano(plano_id)))
  with check (public.pode_planejar(public.academia_do_plano(plano_id)));

create policy plano_itens_delete on public.plano_itens
  for delete to authenticated
  using (public.pode_planejar(public.academia_do_plano(plano_id)));

-- ---------- aulas_experimentais ----------
-- São dados de contato de quem ainda não é aluno: a equipe da unidade lê e
-- trata (confirma, marca quem veio); o aluno não enxerga. Não há policy de
-- INSERT de propósito — o único caminho de entrada é agendar_aula_experimental.
-- Excluir é da direção: é o que atende a um pedido de remoção dos dados.
drop policy if exists aulas_experimentais_select on public.aulas_experimentais;
create policy aulas_experimentais_select on public.aulas_experimentais
  for select to authenticated
  using (filial_id in (select public.filiais_da_equipe()));

drop policy if exists aulas_experimentais_update on public.aulas_experimentais;
create policy aulas_experimentais_update on public.aulas_experimentais
  for update to authenticated
  using (filial_id in (select public.filiais_da_equipe()))
  with check (filial_id in (select public.filiais_da_equipe()));

drop policy if exists aulas_experimentais_delete on public.aulas_experimentais;
create policy aulas_experimentais_delete on public.aulas_experimentais
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- produtos ----------
-- Quem participa da academia vê o que está à venda; a direção vê também o que
-- tirou da loja, e é a única que publica, edita e exclui (a mesma lista de
-- gerenciarLoja em src/lib/constants.js).
drop policy if exists produtos_select on public.produtos;
create policy produtos_select on public.produtos
  for select to authenticated
  using (
    academia_id in (select public.minhas_academias())
    and (ativo or public.pode_gerir_academia(academia_id))
  );

drop policy if exists produtos_insert on public.produtos;
create policy produtos_insert on public.produtos
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists produtos_update on public.produtos;
create policy produtos_update on public.produtos
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists produtos_delete on public.produtos;
create policy produtos_delete on public.produtos
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- pedidos_loja ----------
-- Cada um vê os próprios pedidos; a direção vê e trata os da academia. Não há
-- INSERT: o caminho é pedir_produto. O comprador cancela por
-- cancelar_pedido_loja; mudar o pedido direto é da direção.
drop policy if exists pedidos_loja_select on public.pedidos_loja;
create policy pedidos_loja_select on public.pedidos_loja
  for select to authenticated
  using (user_id = (select auth.uid()) or public.pode_gerir_academia(academia_id));

drop policy if exists pedidos_loja_update on public.pedidos_loja;
create policy pedidos_loja_update on public.pedidos_loja
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists pedidos_loja_delete on public.pedidos_loja;
create policy pedidos_loja_delete on public.pedidos_loja
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- anuncios ----------
-- A tabela é de quem anuncia: cada um lê e mexe só nos próprios. O público lê
-- pelo marketplace(), que não expõe o resto do perfil. O ADM do sistema
-- remove anúncio impróprio.
drop policy if exists anuncios_select on public.anuncios;
create policy anuncios_select on public.anuncios
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_adm()));

drop policy if exists anuncios_insert on public.anuncios;
create policy anuncios_insert on public.anuncios
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists anuncios_update on public.anuncios;
create policy anuncios_update on public.anuncios
  for update to authenticated
  using (user_id = auth.uid() or public.is_adm())
  with check (user_id = auth.uid() or public.is_adm());

drop policy if exists anuncios_delete on public.anuncios;
create policy anuncios_delete on public.anuncios
  for delete to authenticated
  using (user_id = auth.uid() or public.is_adm());

-- ---------- trancamentos ----------
-- O aluno (e o responsável) vê os próprios; quem cuida do financeiro da
-- academia vê os dela. Escrever é só pelas funções trancar/reativar/encerrar.
drop policy if exists trancamentos_select on public.trancamentos;
create policy trancamentos_select on public.trancamentos
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    or aluno_id in (select public.meus_dependentes())
    or exists (select 1 from public.filiais f
                where f.academia_id = public.trancamentos.academia_id
                  and f.id in (select public.filiais_do_financeiro()))
  );


-- ---------- treinos_livres ----------
-- O público lê por treinos_livres_publicos(). Na tabela, quem participa da
-- academia vê os dela; publicar, editar e excluir é da direção e do
-- professor (a mesma lista de publicarTreinoLivre em src/lib/constants.js).
drop policy if exists treinos_livres_select on public.treinos_livres;
create policy treinos_livres_select on public.treinos_livres
  for select to authenticated
  using (academia_id in (select public.minhas_academias()));

drop policy if exists treinos_livres_insert on public.treinos_livres;
create policy treinos_livres_insert on public.treinos_livres
  for insert to authenticated
  with check (public.pode_publicar_treino_livre(academia_id));

drop policy if exists treinos_livres_update on public.treinos_livres;
create policy treinos_livres_update on public.treinos_livres
  for update to authenticated
  using (public.pode_publicar_treino_livre(academia_id))
  with check (public.pode_publicar_treino_livre(academia_id));

drop policy if exists treinos_livres_delete on public.treinos_livres;
create policy treinos_livres_delete on public.treinos_livres
  for delete to authenticated
  using (public.pode_publicar_treino_livre(academia_id));


-- ---------- planos_sistema ----------
-- O catálogo é visível a quem está logado (a pessoa vê o nome do próprio
-- plano); criar, mudar e apagar é do ADM do sistema.
drop policy if exists planos_sistema_select on public.planos_sistema;
create policy planos_sistema_select on public.planos_sistema
  for select to authenticated
  using (true);

drop policy if exists planos_sistema_insert on public.planos_sistema;
create policy planos_sistema_insert on public.planos_sistema
  for insert to authenticated
  with check (public.is_adm());

drop policy if exists planos_sistema_update on public.planos_sistema;
create policy planos_sistema_update on public.planos_sistema
  for update to authenticated
  using (public.is_adm())
  with check (public.is_adm());

drop policy if exists planos_sistema_delete on public.planos_sistema;
create policy planos_sistema_delete on public.planos_sistema
  for delete to authenticated
  using (public.is_adm());

-- ---------- assinaturas ----------
-- Cada um vê a própria; o ADM vê e mexe em todas. O caminho normal de escrita
-- é definir_assinatura (que também ajusta o perfil); remover é direto.
drop policy if exists assinaturas_select on public.assinaturas;
create policy assinaturas_select on public.assinaturas
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_adm()));

drop policy if exists assinaturas_insert on public.assinaturas;
create policy assinaturas_insert on public.assinaturas
  for insert to authenticated
  with check (public.is_adm());

drop policy if exists assinaturas_update on public.assinaturas;
create policy assinaturas_update on public.assinaturas
  for update to authenticated
  using (public.is_adm())
  with check (public.is_adm());

drop policy if exists assinaturas_delete on public.assinaturas;
create policy assinaturas_delete on public.assinaturas
  for delete to authenticated
  using (public.is_adm());

-- ---------- graduacao_matriz ----------
-- Quem participa da academia vê a régua (o aluno também: é o caminho dele);
-- mudar é da direção. O caminho normal é salvar_matriz_graduacao.
drop policy if exists graduacao_matriz_select on public.graduacao_matriz;
create policy graduacao_matriz_select on public.graduacao_matriz
  for select to authenticated
  using (academia_id in (select public.minhas_academias()));

drop policy if exists graduacao_matriz_insert on public.graduacao_matriz;
create policy graduacao_matriz_insert on public.graduacao_matriz
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists graduacao_matriz_update on public.graduacao_matriz;
create policy graduacao_matriz_update on public.graduacao_matriz
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists graduacao_matriz_delete on public.graduacao_matriz;
create policy graduacao_matriz_delete on public.graduacao_matriz
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- lancamentos e lancamentos_recorrentes ----------
-- O caixa não é de quem treina: lê quem cuida do dinheiro (direção e
-- professor, a mesma lista de verFinanceiro) e escreve a direção. O aluno não
-- enxerga nada daqui — as cobranças DELE continuam em mensalidades.
drop policy if exists lancamentos_select on public.lancamentos;
create policy lancamentos_select on public.lancamentos
  for select to authenticated
  using (public.pode_ver_financeiro(academia_id));

drop policy if exists lancamentos_insert on public.lancamentos;
create policy lancamentos_insert on public.lancamentos
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists lancamentos_update on public.lancamentos;
create policy lancamentos_update on public.lancamentos
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists lancamentos_delete on public.lancamentos;
create policy lancamentos_delete on public.lancamentos
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

drop policy if exists lanc_rec_select on public.lancamentos_recorrentes;
create policy lanc_rec_select on public.lancamentos_recorrentes
  for select to authenticated
  using (public.pode_ver_financeiro(academia_id));

drop policy if exists lanc_rec_insert on public.lancamentos_recorrentes;
create policy lanc_rec_insert on public.lancamentos_recorrentes
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists lanc_rec_update on public.lancamentos_recorrentes;
create policy lanc_rec_update on public.lancamentos_recorrentes
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists lanc_rec_delete on public.lancamentos_recorrentes;
create policy lanc_rec_delete on public.lancamentos_recorrentes
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- aulas_ministradas (Check-in Class) ----------
-- Cada professor vê as PRÓPRIAS aulas e o próprio valor; a direção vê as de
-- todo mundo. Não há policy de INSERT: o caminho é registrar_aula_ministrada,
-- que confere a janela de 24 horas. Decidir é do Mestre ADM (pode_aprovar_aula);
-- e, como no check-in do aluno, o professor desfaz o registro enquanto
-- ninguém aprovou.
drop policy if exists aulas_ministradas_select on public.aulas_ministradas;
create policy aulas_ministradas_select on public.aulas_ministradas
  for select to authenticated
  using (professor_id = (select auth.uid()) or public.pode_gerir_academia(academia_id));

drop policy if exists aulas_ministradas_update on public.aulas_ministradas;
create policy aulas_ministradas_update on public.aulas_ministradas
  for update to authenticated
  using (public.pode_aprovar_aula(academia_id))
  with check (public.pode_aprovar_aula(academia_id));

drop policy if exists aulas_ministradas_delete on public.aulas_ministradas;
create policy aulas_ministradas_delete on public.aulas_ministradas
  for delete to authenticated
  using (
    (professor_id = auth.uid() and status = 'PENDENTE' and lancamento_id is null)
    or public.pode_aprovar_aula(academia_id)
  );

-- ---------- professor_valores ----------
-- O combinado é entre a academia e o professor: ele vê o dele, a direção vê e
-- define todos.
drop policy if exists professor_valores_select on public.professor_valores;
create policy professor_valores_select on public.professor_valores
  for select to authenticated
  using (professor_id = (select auth.uid()) or public.pode_gerir_academia(academia_id));

drop policy if exists professor_valores_insert on public.professor_valores;
create policy professor_valores_insert on public.professor_valores
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists professor_valores_update on public.professor_valores;
create policy professor_valores_update on public.professor_valores
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists professor_valores_delete on public.professor_valores;
create policy professor_valores_delete on public.professor_valores
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- professor_valores_hist ----------
-- Quem enxerga o valor enxerga como ele chegou até aqui: o professor o dele, a
-- direção o de todos.
--
-- Não há policy de INSERT: quem grava é o gatilho (SECURITY DEFINER, roda como
-- dono), e assim nenhuma linha entra aqui sem ter havido uma mudança de fato.
-- Corrigir e remover é do MESTRE ADM — pode_aprovar_aula é a mesma dupla que
-- decide a conta das aulas (ADM do sistema e dono da rede); o Mestre e o
-- professor não reescrevem o histórico.
drop policy if exists professor_valores_hist_select on public.professor_valores_hist;
create policy professor_valores_hist_select on public.professor_valores_hist
  for select to authenticated
  using (professor_id = (select auth.uid()) or public.pode_gerir_academia(academia_id));

drop policy if exists professor_valores_hist_update on public.professor_valores_hist;
create policy professor_valores_hist_update on public.professor_valores_hist
  for update to authenticated
  using (public.pode_aprovar_aula(academia_id))
  with check (public.pode_aprovar_aula(academia_id));

drop policy if exists professor_valores_hist_delete on public.professor_valores_hist;
create policy professor_valores_hist_delete on public.professor_valores_hist
  for delete to authenticated
  using (public.pode_aprovar_aula(academia_id));


-- ---------- feedbacks ----------
-- O retorno é endereçado a UMA pessoa: o aluno lê o dele, e o responsável lê o
-- do dependente. A equipe que dá aula vê os da academia — quem vai escrever
-- precisa saber o que já foi dito, para não repetir nem contradizer o colega.
--
-- Não há policy de UPDATE para o aluno, e é de propósito: ele não escreve nada
-- aqui, nem o próprio "li". Marcar como lido passa por
-- public.marcar_feedbacks_lidos (SECURITY DEFINER).
drop policy if exists feedbacks_select on public.feedbacks;
create policy feedbacks_select on public.feedbacks
  for select to authenticated
  using (
    aluno_id = (select auth.uid())
    or aluno_id in (select public.meus_dependentes())
    or public.pode_dar_feedback(academia_id)
  );

-- quem assina é quem escreve: o autor não pode ser outra pessoa
drop policy if exists feedbacks_insert on public.feedbacks;
create policy feedbacks_insert on public.feedbacks
  for insert to authenticated
  with check (public.pode_dar_feedback(academia_id) and autor_id = auth.uid());

-- corrigir e apagar é de quem escreveu; a direção também, porque responde pelo
-- que a academia diz aos alunos dela
drop policy if exists feedbacks_update on public.feedbacks;
create policy feedbacks_update on public.feedbacks
  for update to authenticated
  using (autor_id = auth.uid() or public.pode_gerir_academia(academia_id))
  with check (autor_id = auth.uid() or public.pode_gerir_academia(academia_id));

drop policy if exists feedbacks_delete on public.feedbacks;
create policy feedbacks_delete on public.feedbacks
  for delete to authenticated
  using (autor_id = auth.uid() or public.pode_gerir_academia(academia_id));

-- ---------- catracas ----------
-- A integração é da academia: só a DIREÇÃO dela lê e configura a catraca. O
-- aluno não enxerga nada daqui. O agente usa o service_role (pula a RLS).
drop policy if exists catracas_select on public.catracas;
create policy catracas_select on public.catracas
  for select to authenticated
  using (public.pode_gerir_academia(academia_id));

drop policy if exists catracas_insert on public.catracas;
create policy catracas_insert on public.catracas
  for insert to authenticated
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists catracas_update on public.catracas;
create policy catracas_update on public.catracas
  for update to authenticated
  using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop policy if exists catracas_delete on public.catracas;
create policy catracas_delete on public.catracas
  for delete to authenticated
  using (public.pode_gerir_academia(academia_id));

-- ---------- catraca_usuarios ----------
-- Visível e editável só pela direção da academia dona da catraca; o trigger
-- catraca_usuario_valido ainda garante que o aluno é membro dela. O agente
-- (service_role) é quem sincroniza na prática.
drop policy if exists catraca_usuarios_select on public.catraca_usuarios;
create policy catraca_usuarios_select on public.catraca_usuarios
  for select to authenticated
  using (exists (select 1 from public.catracas c
                  where c.id = catraca_id and public.pode_gerir_academia(c.academia_id)));

drop policy if exists catraca_usuarios_insert on public.catraca_usuarios;
create policy catraca_usuarios_insert on public.catraca_usuarios
  for insert to authenticated
  with check (exists (select 1 from public.catracas c
                       where c.id = catraca_id and public.pode_gerir_academia(c.academia_id)));

drop policy if exists catraca_usuarios_update on public.catraca_usuarios;
create policy catraca_usuarios_update on public.catraca_usuarios
  for update to authenticated
  using (exists (select 1 from public.catracas c
                  where c.id = catraca_id and public.pode_gerir_academia(c.academia_id)))
  with check (exists (select 1 from public.catracas c
                       where c.id = catraca_id and public.pode_gerir_academia(c.academia_id)));

drop policy if exists catraca_usuarios_delete on public.catraca_usuarios;
create policy catraca_usuarios_delete on public.catraca_usuarios
  for delete to authenticated
  using (exists (select 1 from public.catracas c
                  where c.id = catraca_id and public.pode_gerir_academia(c.academia_id)));

-- ---------- catraca_passagens ----------
-- A direção da academia e o professor da unidade leem as passagens. A escrita é
-- só pelo agente (service_role) e pelas funções resolver/ignorar (definer): não
-- há policy de insert/update/delete para o usuário comum de propósito.
drop policy if exists catraca_passagens_select on public.catraca_passagens;
create policy catraca_passagens_select on public.catraca_passagens
  for select to authenticated
  using (public.pode_gerir_academia(academia_id)
         or public.pode_lancar_presenca(filial_id));


-- ============================================================================
-- 10. GRANTS
-- Regra: nada para o visitante anônimo. Só usuário autenticado, e sempre
-- filtrado pela RLS (inclusive nas views, graças ao security_invoker).
-- ============================================================================
grant usage on schema public to anon, authenticated;

-- Tabelas: só authenticated. A RLS decide quais linhas.
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;

-- ---------------------------------------------------------------------------
-- AS COLUNAS SENSÍVEIS DE profiles NÃO SAEM PELA API (LGPD, arts. 6º III e 11)
--
-- A RLS é por LINHA: ela decide se eu enxergo você, não QUANTO de você. Só que
-- "observações" guarda lesão, restrição e alergia — dado de SAÚDE, art. 11 —, e
-- do lado dela moram CPF, nascimento, peso, altura e o contato de emergência.
-- Liberar a linha para a direção da academia é legítimo; liberar essas seis
-- colunas em qualquer `select` que alguém monte, não.
--
-- A solução do PostgreSQL para isso é privilégio de COLUNA: revogado o SELECT
-- do papel `authenticated`, nenhuma consulta pela API as devolve — nem para o
-- próprio titular. Elas passam a sair por duas funções da seção 12:
--   meu_perfil()             o titular (e, nos dependentes, o responsável);
--   ficha_sensivel(pessoa)   a equipe, com o acesso REGISTRADO em acessos_dados.
--
-- Três consequências, todas desejadas:
--   * `select('*')` em profiles passa a falhar — por isso o app carrega o
--     próprio perfil por meu_perfil() (src/lib/auth.jsx);
--   * as views da seção 07 não tocam nessas colunas (conferido: nenhuma usa);
--   * UPDATE e INSERT continuam liberados — quem edita é o dono do dado, e a
--     policy de escrita é que diz quem é.
--
-- A FORMA IMPORTA. `revoke select (coluna)` depois de um GRANT de tabela não
-- faz nada: no PostgreSQL o privilégio de tabela é independente do de coluna, e
-- quem tem SELECT na tabela lê todas as colunas. O caminho certo é derrubar o
-- SELECT da TABELA e devolvê-lo coluna a coluna — é o que está abaixo, e é por
-- isso que a lista precisa ser mantida à mão: coluna nova em profiles só é
-- legível pela API depois de entrar aqui.
--
-- O GRANT genérico logo acima devolve o SELECT da tabela a cada execução do
-- arquivo, e este bloco o tira de novo — a ordem entre os dois é que importa.
-- ---------------------------------------------------------------------------
revoke select on public.profiles from authenticated;
grant  select (
         id, nome, email, telefone, sexo, avatar_url, role, academia_id,
         filial_id, faixa, graus, status, responsavel_id, ultimo_acesso,
         anonimizado_em, created_at, updated_at
       ) on public.profiles to authenticated;

-- A SENHA do equipamento não sai pela API, pela mesma lógica do perfil: a RLS
-- já limita as linhas à academia que a direção gerencia, mas a credencial em si
-- não precisa voltar para a tela — quem a usa é o agente, pelo service_role.
-- O `token_agente` continua legível: a direção o copia para configurar o agente.
revoke select on public.catracas from authenticated;
grant  select (
         id, academia_id, filial_id, nome, fabricante, modelo, ip, login,
         portal_id, sentido, modo, reconhecimento, token_agente, ativo,
         ultimo_contato_at, sync_solicitado_em, ultima_sync_em, ultima_sync_resultado,
         acao_solicitada, acao_solicitada_em, acao_executada_em, acao_resultado,
         acesso_continuo, gerar_presenca, ultimo_log_id, fsm_normal, nuvem_contato_em,
         created_by, created_at, updated_at
       ) on public.catracas to authenticated;

-- Passagens na catraca: a tela só lê (a escrita é do agente/funções).
revoke all on public.catraca_passagens from public, anon;
grant  select on public.catraca_passagens to authenticated;

-- Views: leitura apenas, e apenas para autenticados.
revoke all on public.vw_alunos, public.vw_horarios, public.vw_filiais, public.vw_academias,
              public.vw_tecnicas, public.vw_planos_treino, public.vw_plano_horarios,
              public.vw_membros_academia, public.vw_usuarios_sistema, public.vw_presencas,
              public.vw_avisos, public.vw_assinaturas, public.vw_catraca_passagens
       from public, anon;
grant  select on public.vw_alunos, public.vw_horarios, public.vw_filiais, public.vw_academias,
                 public.vw_tecnicas, public.vw_planos_treino, public.vw_plano_horarios,
                 public.vw_membros_academia, public.vw_usuarios_sistema, public.vw_presencas,
                 public.vw_avisos, public.vw_assinaturas, public.vw_catraca_passagens
       to authenticated, service_role;

-- Funções: por padrão o Postgres concede EXECUTE a PUBLIC — revogamos e
-- devolvemos só a authenticated. As SECURITY DEFINER validam permissão dentro.
-- service_role permanece com acesso para rotinas administrativas (server-side).
revoke execute on all functions in schema public from public, anon;
grant  execute on all functions in schema public to authenticated, service_role;

-- a assinatura com limites de QUALQUER pessoa: peça interna das funções de
-- cota (SECURITY DEFINER, que rodam como dono e continuam podendo chamá-la).
-- Pela API, cada um consulta a própria cota por cota_academias().
revoke execute on function public.assinatura_de(uuid) from authenticated;
-- idem: se uma pessoa QUALQUER participa de academia. Quem usa são as funções
-- de graduação declarada, que rodam como dono.
revoke execute on function public.fora_de_academia(uuid) from authenticated;

-- Nada é exposto ao papel anônimo em nenhuma tabela.
revoke all on all tables in schema public from anon;

-- Exceções deliberadas: as vitrines públicas (o mapa e o catálogo em
-- /vitrine). As três são SECURITY DEFINER e devolvem só o que a academia
-- poria na porta — nome, endereço, telefone, grade sem professor — das
-- unidades ativas que optaram por aparecer (`no_mapa`).
grant execute on function public.mapa_filiais() to anon;
grant execute on function public.vitrine_filiais() to anon;
grant execute on function public.vitrine_grade(uuid) to anon;
-- o pedido de aula experimental: a única ESCRITA aberta ao visitante, e toda
-- validada dentro da função (a tabela continua fechada para o anon)
grant execute on function public.agendar_aula_experimental(uuid, date, text, text, text, text, text, boolean) to anon;
-- o link de convite aberto por quem ainda não tem conta: a tela de cadastro
-- mostra de qual academia é o convite. Só responde a quem tem o token (16
-- hexadecimais) e devolve o que o próprio link já anuncia — academia, unidade,
-- perfil. Solicitar participação continua exigindo login.
grant execute on function public.convite_link_info(text) to anon;
-- o marketplace público: anúncios ativos e produtos das lojas marcados para
-- ele, com só o que a página mostra (as tabelas continuam fechadas)
grant execute on function public.marketplace() to anon;
-- o treino livre: onde tem tatame aberto a visitantes, com só o que o cartaz
-- mostraria (a tabela continua fechada)
grant execute on function public.treinos_livres_publicos() to anon;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant execute on functions to authenticated;
alter default privileges in schema public
  revoke execute on functions from public;


-- ============================================================================
-- 11. STORAGE — fotos de perfil e logos das unidades
--
-- `avatares`: bucket FECHADO. Leitura só de quem já pode ler aquele cadastro,
--             por URL assinada; escrita só na própria pasta
--             avatares/<user_id>/arquivo.jpg
-- `logos`:    leitura pública (o mapa é aberto), escrita para quem administra
--             a filial dona da pasta: logos/<filial_id>/arquivo.png
--
-- POR QUE O AVATAR SAIU DO PÚBLICO (LGPD, arts. 14 e 46)
-- Bucket público significa: quem tiver a URL vê a foto, para sempre, sem login
-- e sem passar por RLS nenhuma. Em `produtos`, `anuncios` e `logos` isso é o
-- desejado — são a vitrine. Em `avatares` não: ali estão rostos, e entre eles
-- os das CRIANÇAS cadastradas como dependentes. O melhor interesse do menor
-- (art. 14) não convive com um link permanente e anônimo para a foto dele.
-- Fechado o bucket, o app passa a pedir uma URL ASSINADA (src/lib/fotos.js),
-- que vale uma hora e só é emitida a quem a policy abaixo autoriza.
--
-- Se o seu usuário do SQL Editor não for dono de storage.objects, o bloco
-- avisa em vez de abortar o schema; nesse caso crie os buckets pelo painel
-- (Storage → New bucket) — `avatares` PRIVADO, os outros três públicos — e
-- aplique as policies por lá.
-- ============================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatares', 'avatares', false, 2097152,
        array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('logos', 'logos', true, 2097152,
        array['image/jpeg','image/png','image/webp','image/svg+xml'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- fotos dos produtos da loja: produtos/<academia_id>/arquivo.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('produtos', 'produtos', true, 2097152,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- fotos dos anúncios do marketplace: anuncios/<user_id>/arquivo.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('anuncios', 'anuncios', true, 2097152,
        array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public             = excluded.public,
      file_size_limit    = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- A pasta do avatar é a PESSOA, não a conta.
--
-- O dependente tem foto como qualquer um, e a pasta dele é o id do perfil —
-- que não é um usuário do Auth. Comparar a pasta com auth.uid() bastava
-- enquanto todo perfil tinha login; agora quem responde pelo dependente também
-- escreve na pasta dele.
--
-- Cast protegido: nome de pasta inválido não derruba a policy, apenas nega.
-- ---------------------------------------------------------------------------
create or replace function public.pode_gerir_pasta_avatar(p_pasta text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  begin
    v_id := p_pasta::uuid;
  exception when others then
    return false;
  end;

  return v_id = auth.uid() or public.sou_responsavel(v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Posso LER o cadastro desta pessoa?
--
-- A mesma regra da policy profiles_select (seção 09), em forma de função —
-- aqui ela é chamada uma vez por ARQUIVO, não por linha de uma listagem, e a
-- clareza vale mais que o InitPlan. É o que decide quem consegue assinar a URL
-- da foto de alguém.
--
-- QUEM MUDAR UMA, MUDE A OUTRA. A duplicação é consciente: a policy precisa
-- ficar inline por desempenho (a lista de alunos a executa por linha), e o
-- Storage precisa de uma função (a policy dele não enxerga public.profiles
-- como linha corrente).
--
-- Cast protegido: nome de pasta inválido não derruba a policy, apenas nega.
-- ---------------------------------------------------------------------------
create or replace function public.pode_ver_perfil(p_perfil uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_perfil is not null and (
    p_perfil = auth.uid()
    or public.is_adm()
    or exists (select 1 from public.profiles p
                where p.id = p_perfil and p.responsavel_id = auth.uid())
    or exists (select 1 from public.academia_membros am
                where am.user_id = p_perfil
                  and am.academia_id in (select public.minhas_academias_equipe()))
    or exists (select 1 from public.membros m
                where m.user_id = p_perfil
                  and m.filial_id in (select public.filiais_da_equipe()))
    or exists (select 1 from public.academia_membros am
                where am.user_id = p_perfil
                  and am.status = 'ATIVO'
                  and am.role in ('MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR')
                  and am.academia_id in (select public.minhas_academias()))
    or exists (select 1 from public.solicitacoes s
                where s.user_id = p_perfil
                  and s.academia_id in (select public.minhas_academias_equipe()))
  );
$$;

comment on function public.pode_ver_perfil(uuid) is 'Se o usuário logado pode ler o cadastro da pessoa informada. Espelha a policy profiles_select; usada pelo Storage para liberar a foto.';

-- A mesma pergunta, a partir do nome da PASTA do bucket de avatares.
create or replace function public.pode_ver_pasta_avatar(p_pasta text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  begin
    v_id := p_pasta::uuid;
  exception when others then
    return false;
  end;
  return public.pode_ver_perfil(v_id);
end;
$$;

-- A pasta é o id da filial. Cast protegido: nome de pasta inválido não derruba
-- a policy, apenas nega o acesso.
create or replace function public.pode_gerir_pasta_logo(p_pasta text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  begin
    v_id := p_pasta::uuid;
  exception when others then
    return false;
  end;
  return public.pode_gerir_filial(v_id);
end;
$$;

-- A pasta é o id da academia: quem publica produto é a direção dela.
create or replace function public.pode_gerir_pasta_produto(p_pasta text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  begin
    v_id := p_pasta::uuid;
  exception when others then
    return false;
  end;
  return public.pode_gerir_academia(v_id);
end;
$$;

do $$
begin
  -- a foto de perfil segue a mesma regra do cadastro: quem pode ler a pessoa
  -- consegue assinar a URL da foto dela. A policy antiga (leitura para o mundo)
  -- sai pelo nome antigo, para que reexecutar o arquivo num banco velho feche
  -- o bucket de verdade.
  execute 'drop policy if exists avatares_leitura_publica on storage.objects';
  execute 'drop policy if exists avatares_leitura on storage.objects';
  execute $p$
    create policy avatares_leitura on storage.objects
      for select to authenticated
      using (bucket_id = 'avatares'
             and public.pode_ver_pasta_avatar((storage.foldername(name))[1]))
  $p$;

  -- a pasta é a pessoa: a própria, ou um dependente dela
  execute 'drop policy if exists avatares_envio on storage.objects';
  execute $p$
    create policy avatares_envio on storage.objects
      for insert to authenticated
      with check (bucket_id = 'avatares'
                  and public.pode_gerir_pasta_avatar((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists avatares_atualizacao on storage.objects';
  execute $p$
    create policy avatares_atualizacao on storage.objects
      for update to authenticated
      using (bucket_id = 'avatares'
             and public.pode_gerir_pasta_avatar((storage.foldername(name))[1]))
      with check (bucket_id = 'avatares'
                  and public.pode_gerir_pasta_avatar((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists avatares_remocao on storage.objects';
  execute $p$
    create policy avatares_remocao on storage.objects
      for delete to authenticated
      using (bucket_id = 'avatares'
             and public.pode_gerir_pasta_avatar((storage.foldername(name))[1]))
  $p$;

  -- logos das unidades: qualquer um lê (o mapa é público), só a gestão escreve
  execute 'drop policy if exists logos_leitura_publica on storage.objects';
  execute $p$
    create policy logos_leitura_publica on storage.objects
      for select to public
      using (bucket_id = 'logos')
  $p$;

  execute 'drop policy if exists logos_envio on storage.objects';
  execute $p$
    create policy logos_envio on storage.objects
      for insert to authenticated
      with check (bucket_id = 'logos'
                  and public.pode_gerir_pasta_logo((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists logos_atualizacao on storage.objects';
  execute $p$
    create policy logos_atualizacao on storage.objects
      for update to authenticated
      using (bucket_id = 'logos'
             and public.pode_gerir_pasta_logo((storage.foldername(name))[1]))
      with check (bucket_id = 'logos'
                  and public.pode_gerir_pasta_logo((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists logos_remocao on storage.objects';
  execute $p$
    create policy logos_remocao on storage.objects
      for delete to authenticated
      using (bucket_id = 'logos'
             and public.pode_gerir_pasta_logo((storage.foldername(name))[1]))
  $p$;
  -- fotos da loja: qualquer um lê (bucket público), só a direção escreve
  execute 'drop policy if exists produtos_leitura_publica on storage.objects';
  execute $p$
    create policy produtos_leitura_publica on storage.objects
      for select to public
      using (bucket_id = 'produtos')
  $p$;

  execute 'drop policy if exists produtos_envio on storage.objects';
  execute $p$
    create policy produtos_envio on storage.objects
      for insert to authenticated
      with check (bucket_id = 'produtos'
                  and public.pode_gerir_pasta_produto((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists produtos_atualizacao on storage.objects';
  execute $p$
    create policy produtos_atualizacao on storage.objects
      for update to authenticated
      using (bucket_id = 'produtos'
             and public.pode_gerir_pasta_produto((storage.foldername(name))[1]))
      with check (bucket_id = 'produtos'
                  and public.pode_gerir_pasta_produto((storage.foldername(name))[1]))
  $p$;

  execute 'drop policy if exists produtos_remocao on storage.objects';
  execute $p$
    create policy produtos_remocao on storage.objects
      for delete to authenticated
      using (bucket_id = 'produtos'
             and public.pode_gerir_pasta_produto((storage.foldername(name))[1]))
  $p$;
  -- fotos dos anúncios: qualquer um lê; cada pessoa escreve só na pasta dela
  execute 'drop policy if exists anuncios_leitura_publica on storage.objects';
  execute $p$
    create policy anuncios_leitura_publica on storage.objects
      for select to public
      using (bucket_id = 'anuncios')
  $p$;

  execute 'drop policy if exists anuncios_envio on storage.objects';
  execute $p$
    create policy anuncios_envio on storage.objects
      for insert to authenticated
      with check (bucket_id = 'anuncios' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;

  execute 'drop policy if exists anuncios_atualizacao on storage.objects';
  execute $p$
    create policy anuncios_atualizacao on storage.objects
      for update to authenticated
      using (bucket_id = 'anuncios' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'anuncios' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;

  execute 'drop policy if exists anuncios_remocao on storage.objects';
  execute $p$
    create policy anuncios_remocao on storage.objects
      for delete to authenticated
      using (bucket_id = 'anuncios' and (storage.foldername(name))[1] = auth.uid()::text)
  $p$;
exception when insufficient_privilege or undefined_table then
  raise notice 'Sem permissão para criar policies em storage.objects. Crie os buckets pelo painel do Supabase: "avatares" PRIVADO; "logos", "produtos" e "anuncios" públicos.';
end
$$;


-- ============================================================================
-- 12. LGPD — CONSENTIMENTO, DADO SENSÍVEL, DIREITOS DO TITULAR E RETENÇÃO
--
-- Seção autocontida, como a 11: tipos, tabelas, funções, triggers, RLS,
-- policies e grants no mesmo lugar. Trata de um assunto só, e quem precisar
-- auditar a conformidade lê um bloco em vez de caçar pedaços em nove seções.
--
-- O QUE A LEI PEDE E ONDE ESTÁ:
--   art. 6º III (necessidade) ..... policy profiles_select (09) + privilégio
--                                   de coluna (10) + ficha_sensivel (12.3)
--   art. 7º I e 11 (consentimento)  consentimentos + registrar_consentimento
--   art. 8º §5 (revogação) ........ revogar_consentimento — que também APAGA
--                                   o dado que o consentimento sustentava
--   art. 9º (transparência) ....... página /privacidade no app; a versão do
--                                   termo aceito fica em consentimentos.versao
--   art. 11 (dado de saúde) ....... trigger tg_profiles_dado_sensivel
--   art. 14 (criança) ............. autorização do RESPONSÁVEL, específica e
--                                   destacada, exigida em salvar_dependente
--   art. 15 e 16 (fim do trato) ... expurgar_dados_vencidos
--   art. 18 (direitos do titular) . meus_dados (acesso e portabilidade),
--                                   excluir_minha_conta (eliminação),
--                                   meus_consentimentos, meus_acessos
--   art. 37 (registro das operações) acessos_dados — mas só em parte: esta
--                                   tabela registra os ACESSOS a dado
--                                   sensível. O registro das ATIVIDADES de
--                                   tratamento (o que se coleta, para quê,
--                                   com que base legal, por quanto tempo) é
--                                   documento, não tabela: vive no texto da
--                                   página /privacidade, e é de quem opera
--                                   mantê-lo verdadeiro.
--   art. 46 (segurança) ........... RLS + bucket de avatares fechado (11)
--
-- O QUE ESTA SEÇÃO NÃO RESOLVE, porque não é código: nomear o encarregado,
-- publicar o contato dele e manter o texto da política no ar. O app tem o
-- lugar (src/lib/constants.js → CONTROLADOR) e a página (/privacidade); o
-- conteúdo é de quem opera o sistema.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 12.1 Tipos e tabelas
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'finalidade_dado') then
    -- TERMOS ...... uso do aplicativo: a política de privacidade e os termos
    -- DADOS_SAUDE . lesões, restrições e alergias (art. 11)
    -- IMAGEM ...... a foto de rosto guardada no bucket de avatares
    -- COMUNICACAO . contato de quem ainda não é aluno (aula experimental)
    create type public.finalidade_dado as enum ('TERMOS','DADOS_SAUDE','IMAGEM','COMUNICACAO');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- A PROVA do consentimento: quem autorizou o quê, em que versão e quando.
--
-- Consentimento sem registro não vale nada numa fiscalização — o ônus de
-- provar que houve é do controlador (art. 8º §2). Por isso a versão vai junto:
-- quando o texto da política muda, o aceite anterior não cobre o novo, e o app
-- volta a perguntar.
--
-- `titular_id` é de quem é o dado; `quem_aceitou` é quem clicou. Nos
-- dependentes os dois diferem, e é exatamente essa diferença que documenta o
-- art. 14 — foi o responsável quem autorizou, pela criança.
-- ---------------------------------------------------------------------------
create table if not exists public.consentimentos (
  id           uuid primary key default gen_random_uuid(),
  titular_id   uuid not null references public.profiles (id) on delete cascade,
  quem_aceitou uuid references public.profiles (id) on delete set null,
  finalidade   public.finalidade_dado not null,
  versao       text not null,
  aceito_em    timestamptz not null default now(),
  revogado_em  timestamptz,
  origem       text,
  constraint consentimentos_versao_check check (char_length(btrim(versao)) between 1 and 40)
);

comment on table  public.consentimentos is 'Registro de consentimento por finalidade e versão do termo (LGPD, art. 8º §2). Escrita só pelas funções desta seção.';
comment on column public.consentimentos.titular_id   is 'De quem é o dado. No dependente, a criança.';
comment on column public.consentimentos.quem_aceitou is 'Quem autorizou. No dependente, o responsável (art. 14).';
comment on column public.consentimentos.versao       is 'Versão do texto aceito. Texto novo, aceite novo.';
comment on column public.consentimentos.origem       is 'Onde o aceite foi dado: CADASTRO, PERFIL, DEPENDENTE, EXPERIMENTAL.';

-- uma autorização vigente por finalidade; o histórico fica nas revogadas
create unique index if not exists uq_consentimento_vigente
  on public.consentimentos (titular_id, finalidade)
  where revogado_em is null;

create index if not exists idx_consentimentos_titular
  on public.consentimentos (titular_id, finalidade, aceito_em desc);

-- ---------------------------------------------------------------------------
-- O registro de quem OLHOU o dado sensível de outra pessoa (art. 37).
--
-- Não é auditoria de tudo — seria ruído e mais dado pessoal guardado à toa. É
-- só o que a lei chama de operação relevante: a equipe abrindo a ficha de
-- saúde de um aluno, o titular exportando os próprios dados, e a exclusão.
-- O titular consulta isso em Meu perfil: é o outro lado da transparência.
-- ---------------------------------------------------------------------------
create table if not exists public.acessos_dados (
  id         bigint generated always as identity primary key,
  titular_id uuid references public.profiles (id) on delete cascade,
  quem_id    uuid references public.profiles (id) on delete set null,
  operacao   text not null,
  detalhe    text,
  em         timestamptz not null default now()
);

comment on table public.acessos_dados is 'Registro das operações sensíveis sobre dado pessoal: leitura de ficha, exportação e exclusão (LGPD, art. 37).';

create index if not exists idx_acessos_titular on public.acessos_dados (titular_id, em desc);

-- ---------------------------------------------------------------------------
-- 12.2 Consentimento: consultar, registrar e revogar
-- ---------------------------------------------------------------------------
create or replace function public.consentimento_vigente(
  p_titular    uuid,
  p_finalidade public.finalidade_dado
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select c.versao
    from public.consentimentos c
   where c.titular_id = p_titular
     and c.finalidade = p_finalidade
     and c.revogado_em is null
   limit 1;
$$;

comment on function public.consentimento_vigente(uuid, public.finalidade_dado) is 'A versão do termo em vigor para esta pessoa e finalidade, ou nulo se não há autorização.';

-- ---------------------------------------------------------------------------
-- Registrar a autorização. Só o titular — ou quem responde por ele — autoriza.
--
-- Versão nova revoga a anterior e entra no lugar: o histórico fica, e o que
-- vale é sempre a linha sem `revogado_em`. Reaceitar a MESMA versão não faz
-- nada, para que abrir a tela duas vezes não vire duas linhas.
-- ---------------------------------------------------------------------------
create or replace function public.registrar_consentimento(
  p_finalidade public.finalidade_dado,
  p_versao     text,
  p_titular    uuid default null,
  p_origem     text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_titular uuid := coalesce(p_titular, auth.uid());
  v_versao  text := nullif(btrim(coalesce(p_versao, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para autorizar o uso dos dados.';
  end if;
  if v_versao is null then
    raise exception 'Informe a versão do termo que está sendo aceito.';
  end if;
  if v_titular is distinct from auth.uid() and not public.sou_responsavel(v_titular) then
    raise exception 'Só o titular, ou quem responde por ele, autoriza o uso dos dados.';
  end if;

  if public.consentimento_vigente(v_titular, p_finalidade) is not distinct from v_versao then
    return;
  end if;

  update public.consentimentos
     set revogado_em = now()
   where titular_id = v_titular
     and finalidade = p_finalidade
     and revogado_em is null;

  insert into public.consentimentos (titular_id, quem_aceitou, finalidade, versao, origem)
  values (v_titular, auth.uid(), p_finalidade, v_versao,
          nullif(btrim(coalesce(p_origem, '')), ''));
end;
$$;

comment on function public.registrar_consentimento(public.finalidade_dado, text, uuid, text) is 'Grava a autorização do titular (ou do responsável, pelo dependente) para uma finalidade, na versão informada.';

-- ---------------------------------------------------------------------------
-- Revogar (art. 8º §5) — e APAGAR o que a autorização sustentava.
--
-- Revogação que deixa o dado no banco é teatro. Quem tira a autorização de
-- saúde tem as observações apagadas na mesma transação; quem tira a de imagem
-- fica sem foto, inclusive o arquivo no Storage. É o art. 16: fim da
-- finalidade, fim do dado.
--
-- TERMOS não se revoga por aqui: sem eles não há como usar o app, e o caminho
-- é excluir_minha_conta. A função avisa em vez de deixar a conta num limbo.
-- ---------------------------------------------------------------------------
create or replace function public.revogar_consentimento(
  p_finalidade public.finalidade_dado,
  p_titular    uuid default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_titular uuid := coalesce(p_titular, auth.uid());
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para revogar uma autorização.';
  end if;
  if v_titular is distinct from auth.uid() and not public.sou_responsavel(v_titular) then
    raise exception 'Só o titular, ou quem responde por ele, revoga a autorização.';
  end if;
  if p_finalidade = 'TERMOS' then
    raise exception 'Os termos de uso não podem ser revogados isoladamente: sem eles a conta não funciona. Use a exclusão da conta.';
  end if;

  update public.consentimentos
     set revogado_em = now()
   where titular_id = v_titular
     and finalidade = p_finalidade
     and revogado_em is null;

  if p_finalidade = 'DADOS_SAUDE' then
    update public.profiles set observacoes = null where id = v_titular;
  elsif p_finalidade = 'IMAGEM' then
    update public.profiles set avatar_url = null where id = v_titular;
    begin
      delete from storage.objects
       where bucket_id = 'avatares'
         and (storage.foldername(name))[1] = v_titular::text;
    exception when others then
      raise notice 'Foto removida do cadastro; o arquivo no Storage precisa ser apagado à mão.';
    end;
  end if;
end;
$$;

comment on function public.revogar_consentimento(public.finalidade_dado, uuid) is 'Revoga a autorização e elimina o dado que ela sustentava (LGPD, arts. 8º §5 e 16).';

-- ---------------------------------------------------------------------------
-- 12.3 Dado sensível: a trava e as portas
-- ---------------------------------------------------------------------------
-- A TRAVA. Saúde e imagem não entram no banco sem autorização registrada —
-- nem por tela, nem por API, nem por engano nosso. É a garantia que faz o
-- consentimento valer: sem ela, a regra viveria só no JavaScript.
--
-- No INSERT a exigência é a mesma, e é de propósito: o cadastro do dependente
-- passa por salvar_dependente, que grava a pessoa primeiro, registra a
-- autorização e só então escreve a observação — tudo na mesma transação.
-- ---------------------------------------------------------------------------
create or replace function public.tg_profiles_dado_sensivel()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_obs_mudou  boolean;
  v_foto_mudou boolean;
begin
  -- OLD só existe no UPDATE. A comparação fica aqui, e não dentro do `if`
  -- junto de `TG_OP`, porque o OR do SQL não promete avaliar da esquerda para
  -- a direita: no INSERT, tocar em `old.observacoes` derruba a gravação com
  -- "record old is not assigned yet".
  if TG_OP = 'INSERT' then
    v_obs_mudou  := true;
    v_foto_mudou := true;
  else
    v_obs_mudou  := coalesce(old.observacoes, '') is distinct from coalesce(new.observacoes, '');
    v_foto_mudou := coalesce(old.avatar_url, '')  is distinct from coalesce(new.avatar_url, '');
  end if;

  if v_obs_mudou
     and nullif(btrim(coalesce(new.observacoes, '')), '') is not null
     and public.consentimento_vigente(new.id, 'DADOS_SAUDE') is null then
    raise exception 'Informação de saúde (lesão, restrição, alergia) só pode ser registrada com autorização expressa de quem é dono dela. Marque a autorização no formulário.';
  end if;

  -- ---------------------------------------------------------------------
  -- TETO DE 300 CARACTERES — minimização (art. 6º III), não frescura.
  --
  -- O campo existe para o professor saber o que EVITAR no treino, e isso cabe
  -- numa linha: "joelho direito, evitar quedas". Campo largo convida
  -- diagnóstico, medicação e histórico familiar — dado sensível a mais, com a
  -- mesma finalidade atendida. O teto é a forma de a pergunta delimitar a
  -- resposta.
  --
  -- A checagem fica AQUI, e não num `check constraint`, por dois motivos: a
  -- mensagem sai legível em vez de "violates check constraint", e ela só vale
  -- quando o texto MUDA — um cadastro antigo mais longo não trava a edição do
  -- telefone da pessoa, só precisa ser encurtado quando alguém for mexer nele.
  -- ---------------------------------------------------------------------
  if v_obs_mudou and char_length(coalesce(new.observacoes, '')) > 300 then
    raise exception 'A restrição para o treino cabe em 300 caracteres (foram %). Escreva o que o professor precisa EVITAR — não o diagnóstico nem a medicação.',
      char_length(new.observacoes);
  end if;

  if v_foto_mudou
     and new.responsavel_id is not null
     and nullif(btrim(coalesce(new.avatar_url, '')), '') is not null
     and public.consentimento_vigente(new.id, 'IMAGEM') is null then
    raise exception 'A foto de um dependente só pode ser guardada com a autorização do responsável.';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_dado_sensivel on public.profiles;
create trigger profiles_dado_sensivel
before insert or update on public.profiles
for each row execute function public.tg_profiles_dado_sensivel();

-- ---------------------------------------------------------------------------
-- PORTA 1 — o próprio cadastro, inteiro.
--
-- Substitui o `select *` que o app fazia em profiles: com o privilégio de
-- coluna da seção 10, aquele select passou a falhar (e devia mesmo). Aqui o
-- titular recebe tudo o que é dele, mais a academia, a unidade e o estado dos
-- consentimentos — que a tela usa para saber se precisa pedir o aceite da
-- versão nova do termo.
-- ---------------------------------------------------------------------------
create or replace function public.meu_perfil()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select to_jsonb(p)
         || jsonb_build_object(
              'academia', (select jsonb_build_object('id', a.id, 'nome', a.nome,
                                                     'slug', a.slug, 'logo_url', a.logo_url)
                             from public.academias a where a.id = p.academia_id),
              'filial',   (select jsonb_build_object('id', f.id, 'nome', f.nome)
                             from public.filiais f where f.id = p.filial_id),
              'consentimentos', (select coalesce(jsonb_object_agg(c.finalidade::text, c.versao), '{}'::jsonb)
                                   from public.consentimentos c
                                  where c.titular_id = p.id and c.revogado_em is null)
            )
    from public.profiles p
   where p.id = auth.uid();
$$;

comment on function public.meu_perfil() is 'O cadastro completo do usuário logado, com academia, unidade e consentimentos vigentes.';

-- ---------------------------------------------------------------------------
-- PORTA 2 — os dependentes, para quem responde por eles.
--
-- Mesma ideia: o responsável precisa do nascimento e das observações de saúde
-- do filho, e é ele quem as escreveu. Vai junto o estado de cada autorização,
-- para o formulário já abrir marcado no que foi autorizado.
-- ---------------------------------------------------------------------------
create or replace function public.meus_dependentes_detalhe()
returns table (
  id                   uuid,
  nome                 text,
  data_nascimento      date,
  sexo                 public.sexo,
  observacoes          text,
  faixa                public.faixa,
  graus                smallint,
  avatar_url           text,
  academia_id          uuid,
  academia_nome        text,
  consentimento_saude  text,
  consentimento_imagem text
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.nome, p.data_nascimento, p.sexo, p.observacoes, p.faixa, p.graus,
         p.avatar_url, p.academia_id,
         (select a.nome from public.academias a where a.id = p.academia_id),
         public.consentimento_vigente(p.id, 'DADOS_SAUDE'),
         public.consentimento_vigente(p.id, 'IMAGEM')
    from public.profiles p
   where p.responsavel_id = auth.uid()
   order by p.nome;
$$;

comment on function public.meus_dependentes_detalhe() is 'Os dependentes do usuário logado, com os campos sensíveis que só o responsável lê.';

-- ---------------------------------------------------------------------------
-- PORTA 3 — a ficha sensível de outra pessoa, para a EQUIPE, COM REGISTRO.
--
-- O professor tem motivo legítimo para saber da lesão no joelho e de quem
-- ligar numa emergência (art. 7º VII e IX — proteção da vida e interesse
-- legítimo). O que não pode é esse acesso ser invisível: toda leitura de ficha
-- alheia vira linha em acessos_dados, e o titular vê essa lista no perfil dele.
--
-- Titular e responsável passam sem registro: ninguém precisa de trilha para
-- ler o próprio dado.
-- ---------------------------------------------------------------------------
create or replace function public.ficha_sensivel(p_pessoa uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p     public.profiles%rowtype;
  v_proprio boolean;
begin
  if auth.uid() is null or p_pessoa is null then
    raise exception 'Entre na sua conta.';
  end if;

  select * into v_p from public.profiles where id = p_pessoa;
  if not found then
    raise exception 'Pessoa não encontrada.';
  end if;

  v_proprio := (p_pessoa = auth.uid()) or public.sou_responsavel(p_pessoa);

  if not v_proprio
     and not public.is_adm()
     and not exists (select 1 from public.academia_membros am
                      where am.user_id = p_pessoa
                        and am.academia_id in (select public.minhas_academias_equipe()))
     and not exists (select 1 from public.membros m
                      where m.user_id = p_pessoa
                        and m.filial_id in (select public.filiais_da_equipe())) then
    raise exception 'Você não tem permissão para ver a ficha desta pessoa.';
  end if;

  if not v_proprio then
    insert into public.acessos_dados (titular_id, quem_id, operacao, detalhe)
    values (p_pessoa, auth.uid(), 'FICHA_SENSIVEL',
            'Leitura da ficha de saúde e contato de emergência');
  end if;

  return jsonb_build_object(
    'id',                 v_p.id,
    'nome',               v_p.nome,
    'cpf',                v_p.cpf,
    'data_nascimento',    v_p.data_nascimento,
    'peso_kg',            v_p.peso_kg,
    'altura_cm',          v_p.altura_cm,
    'contato_emergencia', v_p.contato_emergencia,
    'observacoes',        v_p.observacoes,
    'registrado',         not v_proprio
  );
end;
$$;

comment on function public.ficha_sensivel(uuid) is 'Ficha de saúde e emergência de um integrante, para a equipe da academia. Toda leitura de terceiro é registrada em acessos_dados.';

-- ---------------------------------------------------------------------------
-- Cadastrar ou editar um dependente, com a autorização na mesma transação.
--
-- É o caminho único da tela Meus dependentes. Existe por causa da ordem: o
-- consentimento aponta para o perfil, que ainda não existe quando o formulário
-- é salvo pela primeira vez. Aqui a pessoa nasce sem a observação, a
-- autorização é registrada, e só então a observação entra — e a trava da 12.3
-- aprova.
--
-- Desmarcar a autorização revoga e apaga o que havia. O responsável decide.
-- ---------------------------------------------------------------------------
create or replace function public.salvar_dependente(
  p_nome            text,
  p_nascimento      date    default null,
  p_sexo            public.sexo default 'NAO_INFORMADO',
  p_observacoes     text    default null,
  p_id              uuid    default null,
  p_aut_saude       boolean default false,
  p_aut_imagem      boolean default false,
  p_versao_termo    text    default '1'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id   uuid := p_id;
  v_nome text := nullif(btrim(coalesce(p_nome, '')), '');
  v_obs  text := nullif(btrim(coalesce(p_observacoes, '')), '');
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta.';
  end if;
  if v_nome is null then
    raise exception 'Informe o nome do dependente.';
  end if;
  if v_id is not null and not public.sou_responsavel(v_id) then
    raise exception 'Este dependente não é seu.';
  end if;
  if v_obs is not null and not p_aut_saude then
    raise exception 'Para registrar lesões, restrições ou alergias é preciso autorizar o uso dessa informação de saúde.';
  end if;

  if v_id is null then
    insert into public.profiles (nome, data_nascimento, sexo, responsavel_id, role, faixa, status)
    values (v_nome, p_nascimento, coalesce(p_sexo, 'NAO_INFORMADO'), auth.uid(),
            'ALUNO', 'BRANCA', 'ATIVO')
    returning id into v_id;
  else
    update public.profiles
       set nome            = v_nome,
           data_nascimento = p_nascimento,
           sexo            = coalesce(p_sexo, 'NAO_INFORMADO')
     where id = v_id;
  end if;

  if p_aut_saude then
    perform public.registrar_consentimento('DADOS_SAUDE', p_versao_termo, v_id, 'DEPENDENTE');
  elsif public.consentimento_vigente(v_id, 'DADOS_SAUDE') is not null then
    perform public.revogar_consentimento('DADOS_SAUDE', v_id);
  end if;

  if p_aut_imagem then
    perform public.registrar_consentimento('IMAGEM', p_versao_termo, v_id, 'DEPENDENTE');
  elsif public.consentimento_vigente(v_id, 'IMAGEM') is not null then
    perform public.revogar_consentimento('IMAGEM', v_id);
  end if;

  -- depois da autorização, nunca antes: é a trava da 12.3 que manda
  update public.profiles set observacoes = v_obs where id = v_id;

  return v_id;
end;
$$;

comment on function public.salvar_dependente(text, date, public.sexo, text, uuid, boolean, boolean, text) is 'Cadastra ou edita um dependente, registrando na mesma transação as autorizações de saúde e imagem (LGPD, arts. 11 e 14).';

-- ---------------------------------------------------------------------------
-- 12.4 Direitos do titular (art. 18)
-- ---------------------------------------------------------------------------
-- O que foi autorizado, por mim e pelos meus dependentes.
create or replace function public.meus_consentimentos()
returns table (
  titular_id   uuid,
  titular_nome text,
  finalidade   public.finalidade_dado,
  versao       text,
  aceito_em    timestamptz,
  revogado_em  timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select c.titular_id, p.nome, c.finalidade, c.versao, c.aceito_em, c.revogado_em
    from public.consentimentos c
    join public.profiles p on p.id = c.titular_id
   where c.titular_id = auth.uid()
      or c.titular_id in (select public.meus_dependentes())
   order by c.revogado_em nulls first, c.aceito_em desc;
$$;

comment on function public.meus_consentimentos() is 'As autorizações dadas pelo titular e pelos dependentes dele, vigentes e revogadas.';

-- Quem olhou os meus dados (art. 18, I e II — e o outro lado do art. 37).
create or replace function public.meus_acessos()
returns table (
  em          timestamptz,
  operacao    text,
  detalhe     text,
  quem        text,
  titular     text
)
language sql
stable
security definer
set search_path = public
as $$
  select ad.em, ad.operacao, ad.detalhe,
         coalesce(q.nome, 'Removido'),
         t.nome
    from public.acessos_dados ad
    left join public.profiles q on q.id = ad.quem_id
    left join public.profiles t on t.id = ad.titular_id
   where ad.titular_id = auth.uid()
      or ad.titular_id in (select public.meus_dependentes())
   order by ad.em desc
   limit 200;
$$;

comment on function public.meus_acessos() is 'As últimas leituras e operações sobre os dados do titular e dos dependentes dele.';

-- ---------------------------------------------------------------------------
-- ACESSO E PORTABILIDADE (art. 18, II e V): tudo o que o sistema guarda sobre
-- a pessoa, em JSON, num pedido só.
--
-- Inclui os dependentes: quem responde por eles responde também pelos dados
-- deles. A exportação é uma operação sensível — leva dado de saúde junto — e
-- por isso ela mesma vira linha em acessos_dados.
-- ---------------------------------------------------------------------------
create or replace function public.meus_dados()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_eu  uuid := auth.uid();
  v_ids uuid[];
  v_out jsonb;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta.';
  end if;

  select array_agg(x) into v_ids
    from (select v_eu as x union select id from public.profiles where responsavel_id = v_eu) s;

  insert into public.acessos_dados (titular_id, quem_id, operacao, detalhe)
  values (v_eu, v_eu, 'EXPORTACAO', 'Download dos próprios dados');

  select jsonb_build_object(
    'gerado_em',       now(),
    'titular',         (select to_jsonb(p) from public.profiles p where p.id = v_eu),
    'dependentes',     (select coalesce(jsonb_agg(to_jsonb(p)), '[]'::jsonb)
                          from public.profiles p where p.responsavel_id = v_eu),
    'consentimentos',  (select coalesce(jsonb_agg(to_jsonb(c)), '[]'::jsonb)
                          from public.consentimentos c where c.titular_id = any(v_ids)),
    'vinculos',        (select coalesce(jsonb_agg(to_jsonb(am)), '[]'::jsonb)
                          from public.academia_membros am where am.user_id = any(v_ids)),
    'unidades',        (select coalesce(jsonb_agg(to_jsonb(m)), '[]'::jsonb)
                          from public.membros m where m.user_id = any(v_ids)),
    'presencas',       (select coalesce(jsonb_agg(to_jsonb(pr)), '[]'::jsonb)
                          from public.presencas pr where pr.aluno_id = any(v_ids)),
    'graduacoes',      (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb)
                          from public.graduacoes g where g.aluno_id = any(v_ids)),
    -- só as efetivadas: antes disso a faixa é surpresa
    'listas_graduacao', (select coalesce(jsonb_agg(to_jsonb(gi)), '[]'::jsonb)
                          from public.graduacao_lista_itens gi
                          join public.graduacao_listas gl on gl.id = gi.lista_id
                         where gi.aluno_id = any(v_ids) and gl.efetivada_em is not null),
    'presencas_graduacao', (select coalesce(jsonb_agg(to_jsonb(gp)), '[]'::jsonb)
                          from public.graduacao_presencas gp where gp.user_id = any(v_ids)),
    'contratos',       (select coalesce(jsonb_agg(to_jsonb(ct)), '[]'::jsonb)
                          from public.contratos ct where ct.aluno_id = any(v_ids)),
    'mensalidades',    (select coalesce(jsonb_agg(to_jsonb(me)), '[]'::jsonb)
                          from public.mensalidades me where me.aluno_id = any(v_ids)),
    'matriculas',      (select coalesce(jsonb_agg(jsonb_build_object(
                                 'descricao', la.descricao, 'valor', la.valor, 'competencia', la.competencia,
                                 'vencimento', la.vencimento, 'pago_em', la.pago_em,
                                 'forma_pagamento', la.forma_pagamento)), '[]'::jsonb)
                          from public.lancamentos la where la.aluno_id = any(v_ids)),
    'pedidos_loja',    (select coalesce(jsonb_agg(to_jsonb(pe)), '[]'::jsonb)
                          from public.pedidos_loja pe where pe.user_id = any(v_ids)),
    'anuncios',        (select coalesce(jsonb_agg(to_jsonb(an)), '[]'::jsonb)
                          from public.anuncios an where an.user_id = any(v_ids)),
    'feedbacks',       (select coalesce(jsonb_agg(to_jsonb(fb)), '[]'::jsonb)
                          from public.feedbacks fb where fb.aluno_id = any(v_ids)),
    'solicitacoes',    (select coalesce(jsonb_agg(to_jsonb(so)), '[]'::jsonb)
                          from public.solicitacoes so where so.user_id = any(v_ids)),
    'leituras_aviso',  (select coalesce(jsonb_agg(to_jsonb(al)), '[]'::jsonb)
                          from public.aviso_leituras al where al.user_id = any(v_ids)),
    'notificacoes',    (select coalesce(jsonb_agg(jsonb_build_object(
                                 'titulo', nf.titulo, 'texto', nf.corpo, 'enviada_em', nf.created_at)), '[]'::jsonb)
                          from public.notificacoes_fila nf where nf.user_id = any(v_ids)),
    'acessos_aos_dados', (select coalesce(jsonb_agg(to_jsonb(ac)), '[]'::jsonb)
                          from public.acessos_dados ac where ac.titular_id = any(v_ids))
  ) into v_out;

  return v_out;
end;
$$;

comment on function public.meus_dados() is 'Exportação completa dos dados do titular e dos dependentes dele, em JSON (LGPD, art. 18, II e V).';

-- ---------------------------------------------------------------------------
-- ELIMINAÇÃO (art. 18, VI) — o que se apaga é a PESSOA, não o histórico
-- contábil.
--
-- Apagar a linha levaria junto mensalidade recebida e lançamento de caixa, que
-- a academia é obrigada a guardar (art. 16, I — cumprimento de obrigação
-- legal). Então o perfil é ANONIMIZADO: nome, e-mail, telefone, CPF,
-- nascimento, peso, altura, contato de emergência, observações de saúde e foto
-- somem — do banco e do Storage —, os vínculos são encerrados, e sobra uma
-- casca sem pessoa dentro sustentando o que é da contabilidade.
--
-- Os dependentes vão junto: quem responde por eles é quem está saindo.
--
-- Dono de academia não sai por aqui. A academia tem alunos, financeiro e
-- equipe; sumir com o dono deixaria tudo órfão. A função recusa e diz o que
-- fazer — transferir ou excluir a academia primeiro.
--
-- A conta do Auth é removida no fim, se o banco permitir: é o que corta o
-- acesso. Quando não permitir (o dono de auth.users é outro papel), o perfil
-- já está anonimizado e inativo, e a resposta avisa para a administração
-- concluir. A trigger tg_auth_user_removido (seção 06) sabe não apagar um
-- perfil anonimizado.
-- ---------------------------------------------------------------------------
create or replace function public.excluir_minha_conta(p_confirmacao text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_eu      uuid := auth.uid();
  v_ids     uuid[];
  v_pastas  text[];
  v_deps    integer;
  v_auth    boolean := true;
begin
  if v_eu is null then
    raise exception 'Entre na sua conta.';
  end if;
  if upper(btrim(coalesce(p_confirmacao, ''))) <> 'EXCLUIR' then
    raise exception 'Para confirmar a exclusão, escreva EXCLUIR.';
  end if;
  if exists (select 1 from public.academias a where a.dono_id = v_eu) then
    raise exception 'Você é dono de uma ou mais academias. Transfira a propriedade ou exclua as academias antes de encerrar a conta.';
  end if;

  select array_agg(x) into v_ids
    from (select v_eu as x union select id from public.profiles where responsavel_id = v_eu) s;

  select count(*) into v_deps from public.profiles where responsavel_id = v_eu;

  insert into public.acessos_dados (titular_id, quem_id, operacao, detalhe)
  values (v_eu, v_eu, 'EXCLUSAO', 'Exclusão pedida pelo titular; dados pessoais anonimizados');

  -- encerra os vínculos: a academia deixa de ter esta pessoa na lista
  update public.academia_membros set status = 'INATIVO' where user_id = any(v_ids);
  update public.membros           set status = 'INATIVO' where user_id = any(v_ids);

  -- o que é só da pessoa e não tem retenção legal sai inteiro
  delete from public.anuncios      where user_id   = any(v_ids);
  delete from public.solicitacoes  where user_id   = any(v_ids);
  delete from public.feedbacks     where aluno_id  = any(v_ids);
  delete from public.push_inscricoes   where user_id = any(v_ids);
  delete from public.notificacoes_fila where user_id = any(v_ids);

  -- as autorizações ficam como prova de que houve consentimento, mas encerradas
  update public.consentimentos set revogado_em = coalesce(revogado_em, now())
   where titular_id = any(v_ids);

  v_pastas := array(select unnest(v_ids)::text);

  begin
    delete from storage.objects
     where bucket_id = 'avatares'
       and (storage.foldername(name))[1] = any (v_pastas);
  exception when others then
    raise notice 'Fotos não removidas do Storage; apague a pasta do usuário à mão.';
  end;

  update public.profiles
     set nome               = 'Titular removido',
         email              = null,
         telefone           = null,
         cpf                = null,
         data_nascimento    = null,
         peso_kg            = null,
         altura_cm          = null,
         contato_emergencia = null,
         observacoes        = null,
         avatar_url         = null,
         sexo               = 'NAO_INFORMADO',
         status             = 'INATIVO',
         anonimizado_em     = now()
   where id = any(v_ids);

  begin
    delete from auth.users where id = v_eu;
  exception when others then
    v_auth := false;
  end;

  return jsonb_build_object(
    'ok',              true,
    'dependentes',     v_deps,
    'acesso_removido', v_auth,
    'mensagem',        case when v_auth
                         then 'Conta encerrada e dados pessoais apagados.'
                         else 'Dados pessoais apagados e conta bloqueada. A remoção do login será concluída pela administração.'
                       end
  );
end;
$$;

comment on function public.excluir_minha_conta(text) is 'Exclusão pedida pelo titular: anonimiza o perfil e os dependentes, encerra vínculos e remove a conta de acesso (LGPD, art. 18, VI, com a ressalva do art. 16, I).';

-- ---------------------------------------------------------------------------
-- 12.5 Retenção e expurgo (arts. 15 e 16)
--
-- Dado pessoal tem prazo. Os que este sistema guarda e não têm dono logado
-- para pedir a remoção são os do VISITANTE — quem pediu uma aula experimental
-- pela vitrine e deixou nome, telefone e e-mail. Passado o tempo de resposta
-- razoável, o contato perdeu a finalidade e sai.
--
-- PRAZOS, e por quê:
--   aulas_experimentais  12 meses após a data da aula — o pedido virou aluno
--                        ou virou nada; em nenhum dos casos o telefone serve
--   acessos_dados        24 meses — é registro de acesso, não histórico eterno
--   solicitacoes         12 meses depois de recusada ou cancelada
--
-- NÃO expurga presença, graduação, mensalidade nem contrato: esses são do
-- aluno e da contabilidade, e saem pela exclusão da conta.
--
-- Como agendar: com pg_cron ligado no projeto,
--   select cron.schedule('expurgo-lgpd', '0 4 * * 0', $c$select public.expurgar_dados_vencidos()$c$);
-- Sem ele, o ADM roda pela tela Sistema → Usuários.
-- ---------------------------------------------------------------------------
create or replace function public.expurgar_dados_vencidos()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_exp integer := 0;
  v_sol integer := 0;
  v_log integer := 0;
begin
  if not public.is_adm() then
    raise exception 'Só o gestor do sistema executa o expurgo.';
  end if;

  delete from public.aulas_experimentais
   where data < current_date - interval '12 months';
  get diagnostics v_exp = row_count;

  delete from public.solicitacoes
   where status in ('RECUSADA', 'CANCELADA')
     and coalesce(decidido_em, created_at) < now() - interval '12 months';
  get diagnostics v_sol = row_count;

  delete from public.acessos_dados
   where em < now() - interval '24 months';
  get diagnostics v_log = row_count;

  return jsonb_build_object(
    'aulas_experimentais', v_exp,
    'solicitacoes',        v_sol,
    'acessos_dados',       v_log,
    'em',                  now()
  );
end;
$$;

comment on function public.expurgar_dados_vencidos() is 'Elimina os dados pessoais que passaram do prazo de retenção (LGPD, arts. 15 e 16). Só o ADM.';

-- ---------------------------------------------------------------------------
-- 12.6 RLS, policies e grants desta seção
--
-- As duas tabelas nasceram DEPOIS dos grants da seção 10, então os privilégios
-- vêm explícitos aqui. Escrita: nenhuma policy — o caminho é sempre uma das
-- funções acima, que validam quem é quem.
-- ---------------------------------------------------------------------------
alter table public.consentimentos enable row level security;
alter table public.acessos_dados  enable row level security;

-- O titular lê os próprios e os dos dependentes. A equipe da academia lê os
-- dos integrantes dela — é dela o ônus de provar o consentimento numa
-- fiscalização (art. 8º §2).
drop policy if exists consentimentos_select on public.consentimentos;
create policy consentimentos_select on public.consentimentos
  for select to authenticated
  using (
    titular_id = (select auth.uid())
    or (select public.is_adm())
    or titular_id in (select public.meus_dependentes())
    or exists (
      select 1 from public.academia_membros am
       where am.user_id = public.consentimentos.titular_id
         and am.academia_id in (select public.minhas_academias_equipe())
    )
  );

-- O registro de acesso é do titular. Nem a academia o lê: ele existe para
-- mostrar à pessoa quem olhou o dado dela.
drop policy if exists acessos_dados_select on public.acessos_dados;
create policy acessos_dados_select on public.acessos_dados
  for select to authenticated
  using (
    titular_id = (select auth.uid())
    or (select public.is_adm())
    or titular_id in (select public.meus_dependentes())
  );

-- leitura e mais nada: o `alter default privileges` da seção 10 daria
-- insert/update/delete a toda tabela nova, e aqui isso não é desejado.
revoke all    on public.consentimentos, public.acessos_dados from public, anon, authenticated;
grant  select on public.consentimentos, public.acessos_dados to authenticated;
grant  all    on public.consentimentos, public.acessos_dados to service_role;

-- As funções desta seção: nada para o visitante, execução para quem tem conta.
revoke execute on function
  public.consentimento_vigente(uuid, public.finalidade_dado),
  public.registrar_consentimento(public.finalidade_dado, text, uuid, text),
  public.revogar_consentimento(public.finalidade_dado, uuid),
  public.meu_perfil(),
  public.meus_dependentes_detalhe(),
  public.ficha_sensivel(uuid),
  public.salvar_dependente(text, date, public.sexo, text, uuid, boolean, boolean, text),
  public.meus_consentimentos(),
  public.meus_acessos(),
  public.meus_dados(),
  public.excluir_minha_conta(text),
  public.expurgar_dados_vencidos(),
  public.pode_ver_perfil(uuid),
  public.pode_ver_pasta_avatar(text),
  public.minhas_academias_equipe()
from public, anon;

grant execute on function
  public.registrar_consentimento(public.finalidade_dado, text, uuid, text),
  public.revogar_consentimento(public.finalidade_dado, uuid),
  public.meu_perfil(),
  public.meus_dependentes_detalhe(),
  public.ficha_sensivel(uuid),
  public.salvar_dependente(text, date, public.sexo, text, uuid, boolean, boolean, text),
  public.meus_consentimentos(),
  public.meus_acessos(),
  public.meus_dados(),
  public.excluir_minha_conta(text),
  public.expurgar_dados_vencidos()
to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- As funções que as POLICIES chamam precisam de EXECUTE para authenticated.
--
-- Expressão de policy roda com o privilégio de QUEM CONSULTA, não do dono da
-- tabela: sem estes dois grants, a policy de profiles e a do bucket de
-- avatares falhariam com "permission denied for function" — e o efeito seria
-- um app sem lista de alunos e sem fotos, por um motivo invisível na tela.
--   minhas_academias_equipe .. profiles_select e consentimentos_select
--   pode_ver_pasta_avatar .... policy avatares_leitura (seção 11)
-- ---------------------------------------------------------------------------
grant execute on function
  public.minhas_academias_equipe(),
  public.pode_ver_pasta_avatar(text)
to authenticated, service_role;

-- consentimento_vigente e pode_ver_perfil não: quem as usa são as funções
-- acima e a pode_ver_pasta_avatar, todas SECURITY DEFINER — rodam como dono e
-- continuam podendo chamá-las. Pela API, ninguém pergunta ao banco o que outra
-- pessoa autorizou.
--
-- O REVOKE é necessário: o `alter default privileges` da seção 10 já concedeu
-- execute a `authenticated` em toda função nova deste schema. Sem tirar aqui,
-- as duas nasceriam abertas — e a segunda responde, para qualquer pessoa
-- logada, se ela pode ver o cadastro de qualquer outra.
revoke execute on function
  public.consentimento_vigente(uuid, public.finalidade_dado),
  public.pode_ver_perfil(uuid)
from authenticated;

grant execute on function
  public.consentimento_vigente(uuid, public.finalidade_dado),
  public.pode_ver_perfil(uuid)
to service_role;


-- ============================================================================
-- 13. TRAVA DO CHECK-IN POR INADIMPLÊNCIA — LIGADA
--
-- A coluna academias.bloquear_checkin_inadimplente nasce DESLIGADA (seção
-- 03.2.2), para que rodar este arquivo não tranque ninguém de surpresa. Esta
-- seção existe porque a direção JÁ decidiu: a trava fica ligada.
--
-- Sem ela, nada bloqueia — nem a tela, nem o banco. Foi exatamente esse o
-- motivo de o botão "Marcar presença" continuar habilitado para quem estava
-- em atraso: o código estava certo, a chave é que estava desligada.
--
-- O EFEITO é real e atinge a pessoa na porta do tatame: quem tem mês vencido
-- em aberto não marca presença. Quem pagou na recepção e ainda NÃO teve o
-- recebimento lançado é barrado junto — então os lançamentos precisam estar
-- em dia.
--
-- PARA DESLIGAR: apague esta seção e rode uma vez
--   update public.academias set bloquear_checkin_inadimplente = false;
-- Enquanto ela estiver aqui, toda execução deste arquivo religa a trava.
--
-- O `where` deixa a linha intacta quando já está ligada: rodar de novo não
-- reescreve nada nem dispara gatilho à toa.
-- ============================================================================
update public.academias
   set bloquear_checkin_inadimplente = true
 where bloquear_checkin_inadimplente is distinct from true;


-- ============================================================================
-- 14. NOTIFICAÇÕES NO CELULAR (Web Push)
--
-- O caminho de uma notificação, inclusive com o app fechado:
--   1) algo acontece (aviso publicado, pedido na loja…) e um gatilho escreve
--      uma linha por pessoa em notificacoes_fila;
--   2) o banco chama a função `enviar-notificacoes` (Edge Function) pelo pg_net;
--   3) ela pega a fila, cifra cada mensagem e entrega ao serviço do navegador
--      (Google, Apple, Mozilla), que acorda o aparelho.
-- O que depende do relógio (aviso programado, mensalidade vencendo) entra pela
-- rotina_notificacoes, chamada pelo pg_cron a cada 10 minutos.
--
-- Todo mundo recebe no sininho do app (seção 17); para o celular vai só a de quem
-- ativou as notificações em algum aparelho. E notificação
-- é acessório: todo gatilho daqui engole o próprio erro, para nunca impedir a
-- publicação do aviso ou o registro do pedido.
--
-- NADA A COPIAR À MÃO: o segredo entre o banco e a função nasce aqui, e as
-- chaves do Web Push são criadas pela própria função no primeiro uso.
-- ============================================================================

do $$
begin
  create extension if not exists pg_net;
exception when others then
  raise notice 'pg_net indisponível: as notificações não serão enviadas. (%)', sqlerrm;
end $$;

create table if not exists public.push_config (
  id            boolean primary key default true check (id),
  url           text not null default 'https://spuyovrogqcuslgudhcy.supabase.co/functions/v1/enviar-notificacoes',
  segredo       text not null default encode(extensions.gen_random_bytes(32), 'hex'),
  chave_publica text,
  chave_privada jsonb,
  created_at    timestamptz not null default now()
);
insert into public.push_config (id) values (true) on conflict (id) do nothing;

comment on table public.push_config is 'Uma linha só, privada: endereço e segredo da função de envio e as chaves do Web Push.';

create table if not exists public.push_inscricoes (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  aparelho   text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_inscricoes_user_idx on public.push_inscricoes (user_id);

comment on table public.push_inscricoes is 'Aparelhos em que cada pessoa ativou as notificações.';

create table if not exists public.notificacoes_fila (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles (id) on delete cascade,
  titulo     text not null,
  corpo      text not null,
  url        text not null default '/',
  -- o que aconteceu: a mesma pessoa não é notificada duas vezes da mesma coisa
  chave      text not null,
  tentativas smallint not null default 0,
  enviada_em timestamptz,
  created_at timestamptz not null default now(),
  constraint notificacoes_fila_unica unique (user_id, chave)
);
create index if not exists notificacoes_fila_pendentes_idx
  on public.notificacoes_fila (created_at) where enviada_em is null;
-- o que o serviço de push respondeu quando recusou, para dar para investigar
alter table public.notificacoes_fila add column if not exists erro text;
-- O sininho do app lê esta mesma tabela. O que já existia quando a coluna
-- nasceu entra como lido: o contador começa do zero.
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'notificacoes_fila' and column_name = 'lida_em') then
    alter table public.notificacoes_fila add column lida_em timestamptz;
    update public.notificacoes_fila set lida_em = created_at;
  end if;
end $$;
create index if not exists notificacoes_fila_user_idx on public.notificacoes_fila (user_id, created_at desc);

comment on table public.notificacoes_fila is 'Notificações de cada pessoa nos últimos 60 dias: o sininho do app e a fila de envio ao celular.';

-- Ninguém lê estas tabelas pela API: a tela usa as duas RPCs abaixo, e a função
-- de envio entra como service_role. O REVOKE é necessário por causa do
-- `alter default privileges` da seção 10.
alter table public.push_config       enable row level security;
alter table public.push_inscricoes   enable row level security;
alter table public.notificacoes_fila enable row level security;
revoke all on public.push_config, public.push_inscricoes, public.notificacoes_fila from public, anon, authenticated;
grant  all on public.push_config, public.push_inscricoes, public.notificacoes_fila to service_role;

-- ---------------------------------------------------------------------------
-- 14.1 O que a tela chama
-- ---------------------------------------------------------------------------
-- O endereço vem do navegador, e é para ele que a função vai mandar a
-- mensagem: só passam os serviços de push conhecidos.
--
-- Devolve true quando o aparelho ainda não estava aqui. Para quem já tinha
-- ativado, isso quer dizer que o envio o retirou por estar morto, e o app se
-- inscreve de novo. O DROP é porque o tipo devolvido mudou.
drop function if exists public.salvar_inscricao_push(text, text, text, text);
create or replace function public.salvar_inscricao_push(
  p_endpoint text, p_p256dh text, p_auth text, p_aparelho text default null
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nova boolean;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta.';
  end if;
  if length(p_endpoint) > 2000
     or p_endpoint !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|google\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/'
     or p_p256dh !~ '^[A-Za-z0-9_-]{80,100}$'
     or p_auth   !~ '^[A-Za-z0-9_-]{16,40}$' then
    raise exception 'Este navegador não é compatível com as notificações.';
  end if;

  v_nova := not exists (select 1 from public.push_inscricoes where endpoint = p_endpoint and user_id = auth.uid());

  -- o aparelho é de quem entrou por último nele
  insert into public.push_inscricoes (user_id, endpoint, p256dh, auth, aparelho)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_aparelho, 60))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        aparelho = excluded.aparelho, updated_at = now();

  -- dez aparelhos por pessoa bastam; os mais antigos saem
  delete from public.push_inscricoes
   where id in (select id from public.push_inscricoes
                 where user_id = auth.uid() order by updated_at desc offset 10);
  return v_nova;
end;
$$;

create or replace function public.remover_inscricao_push(p_endpoint text)
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.push_inscricoes where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Uma notificação para si mesmo, no máximo uma por minuto.
create or replace function public.testar_notificacao()
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.push_inscricoes where user_id = auth.uid()) then
    return false;
  end if;
  insert into public.notificacoes_fila (user_id, titulo, corpo, url, chave)
  values (auth.uid(), 'Notificações ativadas', 'É assim que os avisos do GJITSU vão chegar neste aparelho.', '/perfil',
          'teste:' || to_char(now(), 'YYYYMMDDHH24MI'))
  on conflict (user_id, chave) do nothing;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 14.2 A fila
-- ---------------------------------------------------------------------------
-- Chama a função de envio. O pg_net só dispara depois do commit, então a linha
-- da fila já está visível quando a função chega.
create or replace function public.disparar_notificacoes()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_c public.push_config%rowtype;
begin
  select * into v_c from public.push_config;
  perform net.http_post(
    url     := v_c.url,
    body    := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-segredo', v_c.segredo)
  );
exception when others then
  raise warning 'Notificações não disparadas: %', sqlerrm;
end;
$$;

create or replace function public.tg_fila_disparar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- a rotina põe muita gente de uma vez e chama a função uma vez só, no fim
  if coalesce(current_setting('gjitsu.em_lote', true), '') <> 'sim' and exists (select 1 from novas where enviada_em is null) then
    perform public.disparar_notificacoes();
  end if;
  return null;
end;
$$;

drop trigger if exists trg_fila_disparar on public.notificacoes_fila;
create trigger trg_fila_disparar
  after insert on public.notificacoes_fila
  referencing new table as novas
  for each statement execute function public.tg_fila_disparar();

-- Põe na fila. Quem provocou o evento não recebe a notificação dele mesmo.
-- p_responsavel: o assunto é da pessoa (graduação, feedback, mensalidade), e
-- quem responde por ela recebe junto, com o nome do dependente na frente.
create or replace function public.notificar(
  p_usuarios uuid[], p_titulo text, p_corpo text, p_url text, p_chave text,
  p_responsavel boolean default false
)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.notificacoes_fila (user_id, titulo, corpo, url, chave, enviada_em)
  select distinct on (x.quem, x.chave) x.quem, left(p_titulo, 80), left(x.corpo, 180), p_url, x.chave,
         -- sem aparelho ativado não há o que enviar: fica só no sininho
         case when not exists (select 1 from public.push_inscricoes i where i.user_id = x.quem) then now() end
    from (
      select u as quem, p_corpo as corpo, p_chave as chave from unnest(p_usuarios) u
      union all
      select p.responsavel_id, split_part(btrim(p.nome), ' ', 1) || ': ' || p_corpo, p_chave || ':' || p.id
        from public.profiles p
       where p_responsavel and p.id = any (p_usuarios) and p.responsavel_id is not null
    ) x
   where x.quem is distinct from auth.uid()
     and exists (select 1 from public.profiles p where p.id = x.quem)
  on conflict (user_id, chave) do nothing;
$$;

-- Quem cuida da academia: dono e direção; com a unidade, também o responsável
-- por ela. p_equipe acrescenta professores e instrutores (os da unidade, ou os
-- que não têm unidade definida).
create or replace function public.quem_cuida(p_academia uuid, p_filial uuid, p_equipe boolean)
returns uuid[]
language sql
stable
security definer
set search_path = public
as $$
  select array_agg(distinct q) from (
    select dono_id as q from public.academias where id = p_academia
    union
    select responsavel_id from public.filiais where id = p_filial
    union
    select am.user_id
      from public.academia_membros am
     where am.academia_id = p_academia and am.status = 'ATIVO'
       and (am.role::text in ('MESTRE_ADM', 'MESTRE')
            or (p_equipe and am.role::text in ('PROFESSOR', 'INSTRUTOR')
                and (p_filial is null or am.filial_id is null or am.filial_id = p_filial
                     or exists (select 1 from public.membros mb
                                 where mb.filial_id = p_filial and mb.user_id = am.user_id and mb.status = 'ATIVO'))))
  ) s where q is not null;
$$;

-- O aviso vai para o MESMO público do pop-up (ver meus_avisos_pendentes), menos
-- quem já confirmou a leitura desta ocorrência.
create or replace function public.notificar_aviso(p_aviso uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a    public.avisos%rowtype;
  v_nome text;
  v_quem uuid[];
begin
  select * into v_a from public.avisos where id = p_aviso;
  if not found or not public.aviso_no_ar(v_a) then
    return;
  end if;
  select nome into v_nome from public.academias where id = v_a.academia_id and status = 'ATIVO';
  if not found then
    return;
  end if;

  select array_agg(distinct s.quem) into v_quem
    from (
      select am.user_id as membro, am.user_id as quem, am.role::text as papel, am.filial_id as fil
        from public.academia_membros am
       where am.academia_id = v_a.academia_id and am.status = 'ATIVO'
      union all
      select am.user_id, p.responsavel_id, 'ALUNO', am.filial_id
        from public.academia_membros am
        join public.profiles p on p.id = am.user_id and p.responsavel_id is not null
       where am.academia_id = v_a.academia_id and am.status = 'ATIVO'
    ) s
   where s.quem is distinct from v_a.autor_id
     and (v_a.destino = 'TODOS'
          or (v_a.destino = 'ALUNOS' and s.papel = 'ALUNO')
          or (v_a.destino = 'EQUIPE' and s.papel <> 'ALUNO'))
     and (v_a.filial_id is null
          or s.fil = v_a.filial_id
          or exists (select 1 from public.membros mb
                      where mb.filial_id = v_a.filial_id and mb.user_id = s.membro and mb.status = 'ATIVO'))
     and not exists (select 1 from public.aviso_leituras l
                      where l.aviso_id = v_a.id and l.user_id = s.quem
                        and l.ciclo = public.aviso_ciclo(v_a));

  perform public.notificar(v_quem, v_a.titulo, v_nome || ': ' || v_a.mensagem, '/',
                           'aviso:' || v_a.id || ':' || public.aviso_ciclo(v_a));
end;
$$;

-- ---------------------------------------------------------------------------
-- 14.3 Os eventos
--
-- O texto aparece na tela bloqueada: por isso o feedback, a graduação e a
-- mensalidade dizem que há algo a ver, sem o conteúdo nem o valor.
-- ---------------------------------------------------------------------------
create or replace function public.tg_notificar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome     text;
  v_academia text;
begin
  if tg_table_name = 'avisos' then
    if tg_op = 'INSERT' then
      perform public.notificar_aviso(new.id);
    elsif public.aviso_no_ar(new) and not public.aviso_no_ar(old) then
      perform public.notificar_aviso(new.id);
    end if;
    return null;
  end if;

  select nome into v_academia from public.academias where id = new.academia_id;

  if tg_table_name = 'feedbacks' then
    perform public.notificar(array[new.aluno_id], 'Novo feedback do professor',
      'Há um retorno sobre o treino para ler no perfil.', '/perfil', 'feedback:' || new.id, true);

  elsif tg_table_name = 'graduacoes' then
    -- só a que alguém concedeu agora: nem a declarada pela própria pessoa, nem
    -- o histórico antigo lançado depois
    if new.concedida_por is not null and new.concedida_por <> new.aluno_id
       and new.data >= current_date - 30 then
      perform public.notificar(array[new.aluno_id], 'Nova graduação registrada',
        'Parabéns! Veja a faixa e baixe o certificado no perfil.', '/perfil', 'graduacao:' || new.id, true);
    end if;

  elsif tg_table_name = 'solicitacoes' then
    if new.status = 'PENDENTE' and (tg_op = 'INSERT' or old.status <> 'PENDENTE') then
      select nome into v_nome from public.profiles where id = new.user_id;
      perform public.notificar(public.quem_cuida(new.academia_id, new.filial_id, false), 'Pedido de entrada',
        v_nome || ' quer entrar em ' || v_academia || '.', '/convites',
        'solicitacao:' || new.id || ':' || extract(epoch from now())::bigint);
    elsif tg_op = 'UPDATE' and old.status = 'PENDENTE' and new.status in ('APROVADA', 'RECUSADA') then
      perform public.notificar(array[new.user_id],
        case when new.status = 'APROVADA' then 'Entrada aprovada' else 'Pedido não aprovado' end,
        case when new.status = 'APROVADA' then 'O acesso a ' || v_academia || ' já está liberado no app.'
             else 'O pedido para entrar em ' || v_academia || ' não foi aprovado.' end,
        '/', 'decisao:' || new.id || ':' || extract(epoch from now())::bigint, true);
    end if;

  elsif tg_table_name = 'aulas_experimentais' then
    perform public.notificar(public.quem_cuida(new.academia_id, new.filial_id, true), 'Nova aula experimental',
      new.nome || ' marcou para ' || to_char(new.data, 'DD/MM') || ' às ' || to_char(new.hora_inicio, 'HH24:MI')
        || ' em ' || v_academia || '.',
      '/experimentais', 'experimental:' || new.id);

  elsif tg_table_name = 'pedidos_loja' then
    if tg_op = 'INSERT' then
      select nome into v_nome from public.profiles where id = new.user_id;
      perform public.notificar(public.quem_cuida(new.academia_id, null, false), 'Novo pedido na loja',
        v_nome || ' pediu ' || new.quantidade || 'x ' || new.produto_nome || '.', '/loja/pedidos', 'pedido:' || new.id);
    elsif new.status is distinct from old.status and new.status <> 'PENDENTE' then
      perform public.notificar(array[new.user_id],
        case new.status when 'CONFIRMADO' then 'Pedido confirmado'
                        when 'ENTREGUE'   then 'Pedido entregue'
                        else 'Pedido cancelado' end,
        new.produto_nome || ' · ' || v_academia, '/loja/meus-pedidos', 'pedido:' || new.id || ':' || new.status);
    end if;
  end if;

  return null;
exception when others then
  raise warning 'Notificação de % não registrada: %', tg_table_name, sqlerrm;
  return null;
end;
$$;

drop trigger if exists trg_notificar on public.avisos;
create trigger trg_notificar after insert or update on public.avisos
  for each row execute function public.tg_notificar();
drop trigger if exists trg_notificar on public.feedbacks;
create trigger trg_notificar after insert on public.feedbacks
  for each row execute function public.tg_notificar();
drop trigger if exists trg_notificar on public.graduacoes;
create trigger trg_notificar after insert on public.graduacoes
  for each row execute function public.tg_notificar();
drop trigger if exists trg_notificar on public.solicitacoes;
create trigger trg_notificar after insert or update on public.solicitacoes
  for each row execute function public.tg_notificar();
drop trigger if exists trg_notificar on public.aulas_experimentais;
create trigger trg_notificar after insert on public.aulas_experimentais
  for each row execute function public.tg_notificar();
drop trigger if exists trg_notificar on public.pedidos_loja;
create trigger trg_notificar after insert or update on public.pedidos_loja
  for each row execute function public.tg_notificar();

-- ---------------------------------------------------------------------------
-- 14.4 O que depende do relógio — das 8h às 21h, para não acordar ninguém
--
--   aviso programado   no dia em que entra no ar
--   aviso recorrente   no primeiro dia de cada ocorrência
--   mensalidade        no dia do vencimento e, se seguir em aberto, 3 dias depois
--   assinatura GJITSU  nos 2 dias antes, no dia e todo dia depois, até o do
--                      bloqueio (ao dono, o Mestre ADM que paga)
-- ---------------------------------------------------------------------------
create or replace function public.rotina_notificacoes()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agora timestamp := now() at time zone 'America/Sao_Paulo';
  v_hoje  date := v_agora::date;
  v_ult   int  := extract(day from (date_trunc('month', v_agora) + interval '1 month - 1 day'))::int;
  r       record;
begin
  perform set_config('gjitsu.em_lote', 'sim', true);
  delete from public.notificacoes_fila where created_at < now() - interval '60 days';

  if extract(hour from v_agora) between 8 and 20 then
    for r in
      select a.id from public.avisos a
       where public.aviso_no_ar(a)
         and case when a.recorrente
                  then extract(day from v_hoje)::int = least(a.dia_inicio, v_ult)
                  else a.publicado_em > now() - interval '1 day' end
    loop
      perform public.notificar_aviso(r.id);
    end loop;

    for r in
      select m.id, m.aluno_id, m.vencimento, ac.nome as academia
        from public.mensalidades m
        join public.filiais f    on f.id = m.filial_id
        join public.academias ac on ac.id = f.academia_id and ac.status = 'ATIVO'
       where m.status in ('PENDENTE', 'ATRASADA') and not m.suspensa and m.valor > 0
         and m.vencimento in (v_hoje, v_hoje - 3)
    loop
      if r.vencimento = v_hoje then
        perform public.notificar(array[r.aluno_id], 'Mensalidade vence hoje',
          'A mensalidade de ' || r.academia || ' vence hoje.', '/perfil', 'mensalidade:' || r.id || ':hoje', true);
      else
        perform public.notificar(array[r.aluno_id], 'Mensalidade em aberto',
          'A mensalidade de ' || r.academia || ' venceu em ' || to_char(r.vencimento, 'DD/MM')
            || '. Se já pagou, fale com a recepção.', '/perfil', 'mensalidade:' || r.id || ':aberta', true);
      end if;
    end loop;

    -- só quem tem plano com preço: é quem consegue gerar o Pix
    for r in
      select s.user_id, s.valida_ate, s.valida_ate - v_hoje as dias, to_char(s.valida_ate + 5, 'DD/MM') as prazo
        from public.assinaturas s
        join public.planos_sistema pl on pl.id = s.plano_id
       where s.status in ('ATIVA', 'TESTE')
         and coalesce(pl.valor_mensal, pl.valor_anual, 0) > 0
         and s.valida_ate between v_hoje - 6 and v_hoje + 2
    loop
      perform public.notificar(array[r.user_id],
        case when r.dias >= 0  then 'Assinatura do GJITSU'
             when r.dias = -6  then 'Acesso bloqueado'
             when r.dias = -5  then 'Último dia para pagar a assinatura'
             else 'Assinatura vencida' end,
        case when r.dias = 2   then 'Sua assinatura vence em 2 dias, ' || to_char(r.valida_ate, 'DD/MM')
             when r.dias = 1   then 'Sua assinatura vence amanhã, ' || to_char(r.valida_ate, 'DD/MM')
             when r.dias = 0   then 'Sua assinatura vence hoje'
             when r.dias = -6  then 'Sua assinatura não foi paga, e a academia está só para consulta. O acesso volta assim que o pagamento cair'
             when r.dias = -5  then 'Sua assinatura venceu em ' || to_char(r.valida_ate, 'DD/MM') || '. Sem o pagamento de hoje, o acesso é bloqueado amanhã'
             else 'Sua assinatura venceu em ' || to_char(r.valida_ate, 'DD/MM') || '. Pague até ' || r.prazo || ' para o acesso não ser bloqueado' end
          || '. Gere o Pix em Minha assinatura.',
        '/assinatura', 'assinatura:' || r.valida_ate || ':' || (r.valida_ate - v_hoje));
    end loop;
  end if;

  perform set_config('gjitsu.em_lote', '', true);

  -- uma chamada para tudo o que entrou agora e para o que ficou para trás (a
  -- função estava fora do ar)
  if exists (select 1 from public.notificacoes_fila
              where enviada_em is null and tentativas < 3
                and created_at > now() - interval '12 hours') then
    perform public.disparar_notificacoes();
  end if;
end;
$$;

do $$
begin
  create extension if not exists pg_cron;
  perform cron.schedule('gjitsu-notificacoes', '*/10 * * * *', 'select public.rotina_notificacoes()');
exception when others then
  raise notice 'pg_cron indisponível: sem avisos programados nem lembrete de mensalidade no celular. (%)', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 14.5 O que a função de envio chama
-- ---------------------------------------------------------------------------
-- Entrega um lote e já o marca como enviado; `skip locked` impede que duas
-- execuções ao mesmo tempo mandem a mesma linha. `nova` = aparelho ativado há
-- menos de uma hora: a função insiste antes de dá-lo por morto.
drop function if exists public.pegar_notificacoes(integer);
create or replace function public.pegar_notificacoes(p_limite integer default 100)
returns table (id uuid, titulo text, corpo text, url text, inscricao_id uuid, endpoint text, p256dh text, auth text, nova boolean)
language sql
security definer
set search_path = public
as $$
  with lote as (
    update public.notificacoes_fila n
       set enviada_em = now(), tentativas = n.tentativas + 1
     where n.id in (select f.id from public.notificacoes_fila f
                     where f.enviada_em is null and f.tentativas < 3
                       and f.created_at > now() - interval '12 hours'
                     order by f.created_at limit p_limite
                     for update skip locked)
    returning n.id, n.user_id, n.titulo, n.corpo, n.url
  )
  select l.id, l.titulo, l.corpo, l.url, i.id, i.endpoint, i.p256dh, i.auth, i.created_at > now() - interval '1 hour'
    from lote l join public.push_inscricoes i on i.user_id = l.user_id;
$$;

-- Falha passageira do serviço: volta para a fila (a rotina tenta de novo).
create or replace function public.devolver_notificacoes(p_ids uuid[])
returns void
language sql
security definer
set search_path = public
as $$
  update public.notificacoes_fila set enviada_em = null where id = any (p_ids);
$$;

revoke execute on function
  public.disparar_notificacoes(),
  public.tg_fila_disparar(),
  public.tg_notificar(),
  public.notificar(uuid[], text, text, text, text, boolean),
  public.quem_cuida(uuid, uuid, boolean),
  public.notificar_aviso(uuid),
  public.rotina_notificacoes(),
  public.pegar_notificacoes(integer),
  public.devolver_notificacoes(uuid[])
from public, anon, authenticated;
revoke execute on function
  public.salvar_inscricao_push(text, text, text, text),
  public.remover_inscricao_push(text),
  public.testar_notificacao()
from public, anon;

grant execute on function
  public.salvar_inscricao_push(text, text, text, text),
  public.remover_inscricao_push(text),
  public.testar_notificacao()
to authenticated;
grant execute on function
  public.pegar_notificacoes(integer),
  public.devolver_notificacoes(uuid[])
to service_role;


-- ============================================================================
-- 15. COBRANÇA DA ASSINATURA POR PIX (Mercado Pago)
-- ----------------------------------------------------------------------------
-- O dono da academia gera o Pix em "Minha assinatura"; o dinheiro cai na conta
-- do Mercado Pago do administrador; confirmado o pagamento, a validade avança
-- sozinha. Quem conversa com o Mercado Pago é a função cobranca-pix
-- (supabase/functions), com o Access Token guardado nos segredos dela — nunca
-- no banco nem na tela.
--
-- O valor sai SEMPRE do plano, aqui no banco: a tela só escolhe entre mensal e
-- anual. E nenhuma das funções que mexem em cobrança é chamada pela tela: só
-- pela função, como service_role, depois de perguntar ao Mercado Pago.
--
-- Assinatura sem vencimento (valida_ate nulo) não tem o que cobrar: a cobrança
-- de cada um começa quando o ADM põe a data em Sistema → Assinaturas.
-- ============================================================================
create table if not exists public.assinatura_pagamentos (
  id          uuid primary key default gen_random_uuid(),
  -- a conta pode ser excluída; o registro do dinheiro fica
  user_id     uuid references public.profiles (id) on delete set null,
  plano_id    uuid references public.planos_sistema (id) on delete set null,
  plano_nome  text not null,
  periodo     text not null check (periodo in ('MENSAL','ANUAL')),
  valor       numeric(10,2) not null check (valor > 0),
  status      text not null default 'PENDENTE'
              check (status in ('PENDENTE','PAGO','EXPIRADO','ERRO','DEVOLVIDO')),
  mp_id       text unique,
  copia_cola  text,
  qr_base64   text,
  expira_em   timestamptz,
  pago_em     timestamptz,
  -- o período que este pagamento comprou
  valida_de   date,
  valida_ate  date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists assinatura_pagamentos_user_idx on public.assinatura_pagamentos (user_id, created_at desc);

-- MERCADO_PAGO = Pix gerado no app; as outras são registradas à mão pelo ADM
alter table public.assinatura_pagamentos add column if not exists forma text not null default 'MERCADO_PAGO';
alter table public.assinatura_pagamentos add column if not exists validade_anterior date;
alter table public.assinatura_pagamentos add column if not exists registrado_por uuid references public.profiles (id) on delete set null;
alter table public.assinatura_pagamentos drop constraint if exists assinatura_pagamentos_forma_check;
alter table public.assinatura_pagamentos add  constraint assinatura_pagamentos_forma_check
  check (forma in ('MERCADO_PAGO','PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO'));

-- AVULSO = cobrança à parte, criada pelo ADM: tem descrição e não mexe na
-- validade. Pode ser de um assinante (user_id) ou de qualquer pessoa.
alter table public.assinatura_pagamentos add column if not exists descricao    text;
alter table public.assinatura_pagamentos add column if not exists pagador_nome text;
alter table public.assinatura_pagamentos drop constraint if exists assinatura_pagamentos_periodo_check;
alter table public.assinatura_pagamentos add  constraint assinatura_pagamentos_periodo_check
  check (periodo in ('MENSAL','ANUAL','AVULSO'));
alter table public.assinatura_pagamentos drop constraint if exists assinatura_pagamentos_status_check;
alter table public.assinatura_pagamentos add  constraint assinatura_pagamentos_status_check
  check (status in ('PENDENTE','PAGO','EXPIRADO','CANCELADO','ERRO','DEVOLVIDO'));

comment on table  public.assinatura_pagamentos is 'Pagamentos da assinatura do GJITSU: o Pix gerado no app (escrito pela função cobranca-pix) e os registrados pelo ADM.';
comment on column public.assinatura_pagamentos.validade_anterior is 'A validade antes deste pagamento: é para onde ela volta se um registro manual for excluído.';
comment on column public.assinatura_pagamentos.mp_id is 'Número do pagamento no Mercado Pago.';

drop trigger if exists set_updated_at on public.assinatura_pagamentos;
create trigger set_updated_at before update on public.assinatura_pagamentos
  for each row execute function public.tg_set_updated_at();

-- cada um vê as próprias cobranças; o ADM vê todas; ninguém escreve pela API
alter table public.assinatura_pagamentos enable row level security;
revoke all on public.assinatura_pagamentos from public, anon, authenticated;
grant  select on public.assinatura_pagamentos to authenticated;
grant  all on public.assinatura_pagamentos to service_role;
drop policy if exists assinatura_pagamentos_select on public.assinatura_pagamentos;
create policy assinatura_pagamentos_select on public.assinatura_pagamentos
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_adm()));

-- ---------------------------------------------------------------------------
-- Abre uma cobrança. Um Pix igual que ainda vale é devolvido em vez de criar
-- outro: tocar duas vezes no botão não gera duas cobranças.
-- ---------------------------------------------------------------------------
create or replace function public.cobranca_abrir(p_user uuid, p_periodo text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a     public.assinaturas%rowtype;
  v_pl    public.planos_sistema%rowtype;
  v_p     public.assinatura_pagamentos%rowtype;
  v_pes   record;
  v_valor numeric(10,2);
  v_nova  boolean := false;
begin
  if p_periodo is null or p_periodo not in ('MENSAL','ANUAL') then
    raise exception 'Escolha mensal ou anual.';
  end if;

  -- trava a assinatura: dois toques ao mesmo tempo entram um de cada vez
  select * into v_a from public.assinaturas where user_id = p_user for update;
  if not found then
    raise exception 'Você não tem uma assinatura do GJITSU. Fale com o administrador do sistema.';
  end if;
  if v_a.status in ('SUSPENSA','CANCELADA') then
    raise exception 'Sua assinatura está %. Fale com o administrador do sistema.', lower(v_a.status);
  end if;
  if v_a.valida_ate is null then
    raise exception 'Sua assinatura não tem vencimento: não há nada a pagar.';
  end if;
  if v_a.valida_ate > current_date + 400 then
    raise exception 'Sua assinatura já está paga até %.', to_char(v_a.valida_ate, 'DD/MM/YYYY');
  end if;

  select * into v_pl from public.planos_sistema where id = v_a.plano_id;
  if not found then
    raise exception 'Sua assinatura está sem plano definido. Fale com o administrador do sistema.';
  end if;
  v_valor := case p_periodo when 'MENSAL' then v_pl.valor_mensal else v_pl.valor_anual end;
  if coalesce(v_valor, 0) <= 0 then
    raise exception 'O plano % não tem preço %. Fale com o administrador do sistema.', v_pl.nome, lower(p_periodo);
  end if;

  select * into v_p from public.assinatura_pagamentos
   where user_id = p_user and status = 'PENDENTE' and periodo = p_periodo
     and plano_id = v_pl.id and valor = v_valor
     and copia_cola is not null and expira_em > now() + interval '10 minutes'
   order by created_at desc limit 1;

  if not found then
    if (select count(*) from public.assinatura_pagamentos
         where user_id = p_user and periodo <> 'AVULSO' and created_at > now() - interval '1 hour') >= 10 then
      raise exception 'Muitas cobranças em pouco tempo. Tente de novo mais tarde.';
    end if;
    insert into public.assinatura_pagamentos (user_id, plano_id, plano_nome, periodo, valor)
    values (p_user, v_pl.id, v_pl.nome, p_periodo, v_valor)
    returning * into v_p;
    v_nova := true;
  end if;

  select nome, email into v_pes from public.profiles where id = p_user;
  return json_build_object(
    'nova', v_nova, 'id', v_p.id, 'plano', v_p.plano_nome, 'periodo', v_p.periodo, 'valor', v_p.valor,
    'copia_cola', v_p.copia_cola, 'qr_base64', v_p.qr_base64, 'expira_em', v_p.expira_em,
    'nome', v_pes.nome, 'email', v_pes.email);
end;
$$;

-- ---------------------------------------------------------------------------
-- Cobrança avulsa: valor e descrição livres, só do ADM. p_adm é quem pediu — a
-- função cobranca-pix conferiu o login dele, e o papel é conferido aqui.
-- ---------------------------------------------------------------------------
create or replace function public.cobranca_abrir_avulsa(
  p_adm uuid, p_user uuid, p_nome text, p_valor numeric, p_descricao text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p     public.assinatura_pagamentos%rowtype;
  v_nome  text := nullif(btrim(p_nome), '');
  v_email text;
  v_desc  text := btrim(coalesce(p_descricao, ''));
begin
  if not exists (select 1 from public.profiles where id = p_adm and role = 'ADM') then
    raise exception 'Só o administrador do sistema gera cobranças avulsas.';
  end if;
  if p_valor is null or round(p_valor, 2) <= 0 then
    raise exception 'Informe o valor da cobrança.';
  end if;
  if char_length(v_desc) < 3 or char_length(v_desc) > 120 then
    raise exception 'Descreva a cobrança (de 3 a 120 letras).';
  end if;
  if p_user is not null then
    select nome, email into v_nome, v_email from public.profiles where id = p_user;
    if not found then
      raise exception 'Cliente não encontrado.';
    end if;
  end if;

  insert into public.assinatura_pagamentos
    (user_id, plano_nome, periodo, valor, descricao, pagador_nome, registrado_por)
  values (p_user, 'Avulso', 'AVULSO', round(p_valor, 2), v_desc, v_nome, p_adm)
  returning * into v_p;

  return json_build_object('nova', true, 'id', v_p.id, 'periodo', 'AVULSO', 'valor', v_p.valor,
    'descricao', v_p.descricao, 'nome', v_nome, 'email', v_email);
end;
$$;

-- O que o Mercado Pago devolveu ao criar o Pix. O assinante é avisado da
-- cobrança avulsa; da mensalidade não, porque foi ele mesmo quem gerou.
create or replace function public.cobranca_gravar(
  p_id uuid, p_mp_id text, p_copia_cola text, p_qr_base64 text, p_expira_em timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.assinatura_pagamentos%rowtype;
begin
  update public.assinatura_pagamentos
     set mp_id = p_mp_id, copia_cola = p_copia_cola, qr_base64 = p_qr_base64, expira_em = p_expira_em
   where id = p_id and status = 'PENDENTE'
  returning * into v_p;

  if v_p.periodo = 'AVULSO' and v_p.user_id is not null then
    begin
      perform public.notificar(array[v_p.user_id], 'Nova cobrança do GJITSU',
        v_p.descricao || ': R$ ' || replace(v_p.valor::text, '.', ',') || '. Pague com Pix em Minha assinatura.',
        '/assinatura', 'cobranca:' || p_id || ':nova');
    exception when others then
      raise warning 'Cobrança % sem notificação: %', p_id, sqlerrm;
    end;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Avança a validade por um período pago em p_dia. Serve ao Pix e ao registro
-- manual. Quem paga antes não perde os dias que faltam; quem paga atrasado
-- continua vencendo no mesmo dia do mês (public.assinatura_ciclo). Suspensa ou
-- cancelada continua assim: a situação é do ADM.
--
-- p_iniciar: assinatura sem vencimento passa a ter um, contado de p_dia. Só o
-- registro manual faz isso — é o ADM quem decide começar a cobrar alguém.
-- ---------------------------------------------------------------------------
create or replace function public.assinatura_renovar(
  p_user uuid, p_periodo text, p_dia date, p_iniciar boolean,
  out anterior date, out de date, out ate date
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_a public.assinaturas%rowtype;
begin
  select * into v_a from public.assinaturas where user_id = p_user for update;
  if not found or (v_a.valida_ate is null and not p_iniciar) then
    return;
  end if;

  anterior := v_a.valida_ate;
  select c.de, c.ate into de, ate from public.assinatura_ciclo(v_a.valida_ate, p_periodo, p_dia) c;
  update public.assinaturas
     set valida_ate = ate,
         status     = case when status = 'TESTE' then 'ATIVA' else status end
   where id = v_a.id;

  -- o mesmo que definir_assinatura faz: em vigor, a pessoa é dona de rede
  if v_a.status in ('ATIVA','TESTE') then
    perform set_config('gjiu.bypass_perfil', 'on', true);
    update public.profiles set role = 'MESTRE_ADM'
     where id = p_user and role::text not in ('ADM','MESTRE_ADM');
    perform set_config('gjiu.bypass_perfil', 'off', true);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pagamento aprovado: avança a validade. Pode ser chamada quantas vezes for (o
-- Mercado Pago repete os avisos, e a tela também pergunta): só a primeira conta.
-- ---------------------------------------------------------------------------
create or replace function public.cobranca_confirmar(
  p_id uuid, p_mp_id text, p_valor numeric, p_pago_em timestamptz
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p     public.assinatura_pagamentos%rowtype;
  v_r     record;
  v_nome  text;
begin
  select * into v_p from public.assinatura_pagamentos where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'motivo', 'cobrança não encontrada');
  end if;
  if v_p.status in ('PAGO','DEVOLVIDO') then
    return json_build_object('ok', true, 'repetido', true, 'valida_ate', v_p.valida_ate);
  end if;
  if v_p.mp_id is not null and v_p.mp_id <> p_mp_id then
    raise exception 'o pagamento % não é o da cobrança %', p_mp_id, p_id;
  end if;
  if p_valor is null or p_valor < v_p.valor then
    raise exception 'valor pago (%) menor que o da cobrança (%)', p_valor, v_p.valor;
  end if;

  -- a avulsa é dinheiro à parte: não compra tempo de assinatura
  if v_p.periodo = 'AVULSO' then
    select null::date as anterior, null::date as de, null::date as ate into v_r;
  else
    select * into v_r from public.assinatura_renovar(v_p.user_id, v_p.periodo,
      (coalesce(p_pago_em, now()) at time zone 'America/Sao_Paulo')::date, false);
  end if;

  update public.assinatura_pagamentos
     set status = 'PAGO', mp_id = p_mp_id, pago_em = coalesce(p_pago_em, now()),
         validade_anterior = v_r.anterior, valida_de = v_r.de, valida_ate = v_r.ate
   where id = p_id;

  -- avisar é cortesia: um erro aqui não pode desfazer o pagamento
  begin
    select nome into v_nome from public.profiles where id = v_p.user_id;
    if v_p.periodo = 'AVULSO' and v_p.user_id is not null then
      perform public.notificar(array[v_p.user_id], 'Pagamento confirmado',
        'Recebemos R$ ' || replace(v_p.valor::text, '.', ',') || ' (' || v_p.descricao || ').',
        '/assinatura', 'cobranca:' || p_id || ':paga');
    elsif v_r.ate is not null then
      perform public.notificar(array[v_p.user_id], 'Pagamento confirmado',
        'Sua assinatura do GJITSU vale até ' || to_char(v_r.ate, 'DD/MM/YYYY') || '.',
        '/assinatura', 'cobranca:' || p_id || ':paga');
    end if;
    perform public.notificar(
      (select array_agg(id) from public.profiles where role = 'ADM'),
      case when v_p.periodo = 'AVULSO' then 'Pix avulso recebido' else 'Assinatura paga' end,
      coalesce(v_nome, v_p.pagador_nome, 'Alguém') || ' pagou R$ ' || replace(v_p.valor::text, '.', ',')
        || ' (' || coalesce(v_p.descricao, v_p.plano_nome || ', ' || lower(v_p.periodo)) || ').'
        || case when v_r.ate is null and v_p.periodo <> 'AVULSO' then ' A validade não mudou: confira a assinatura.' else '' end,
      '/sistema/assinaturas', 'cobranca:' || p_id || ':recebida');
  exception when others then
    raise warning 'Pagamento % sem notificação: %', p_id, sqlerrm;
  end;

  return json_build_object('ok', true, 'repetido', false, 'valida_ate', v_r.ate);
end;
$$;

-- ---------------------------------------------------------------------------
-- A cobrança acabou sem pagamento (EXPIRADO, CANCELADO, ERRO) ou o dinheiro voltou
-- (DEVOLVIDO). Devolução não mexe na validade sozinha: o ADM é avisado e decide.
-- ---------------------------------------------------------------------------
create or replace function public.cobranca_encerrar(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.assinatura_pagamentos%rowtype;
begin
  if p_status in ('EXPIRADO','CANCELADO','ERRO') then
    update public.assinatura_pagamentos set status = p_status where id = p_id and status = 'PENDENTE';
  elsif p_status = 'DEVOLVIDO' then
    update public.assinatura_pagamentos set status = 'DEVOLVIDO'
     where id = p_id and status <> 'DEVOLVIDO' returning * into v_p;
    if found then
      begin
        perform public.notificar(
          (select array_agg(id) from public.profiles where role = 'ADM'), 'Pagamento devolvido',
          'Um Pix de R$ ' || replace(v_p.valor::text, '.', ',') || ' ('
            || coalesce((select nome from public.profiles where id = v_p.user_id), v_p.pagador_nome, 'conta excluída')
            || ') foi devolvido.' || case when v_p.periodo = 'AVULSO' then '' else ' Confira a validade da assinatura.' end,
          '/sistema/assinaturas', 'cobranca:' || p_id || ':devolvida');
      exception when others then
        raise warning 'Devolução % sem notificação: %', p_id, sqlerrm;
      end;
    end if;
  else
    raise exception 'Situação inválida.';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- O ADM registra um pagamento que não passou pelo app (dinheiro, Pix direto).
-- ---------------------------------------------------------------------------
create or replace function public.registrar_pagamento_assinatura(
  p_user uuid, p_periodo text, p_valor numeric, p_pago_em date, p_forma text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_pl public.planos_sistema%rowtype;
  v_r  record;
begin
  if not public.is_adm() then
    raise exception 'Só o administrador do sistema registra pagamentos.';
  end if;
  if p_periodo is null or p_periodo not in ('MENSAL','ANUAL') then
    raise exception 'Escolha mensal ou anual.';
  end if;
  if p_valor is null or p_valor <= 0 then
    raise exception 'Informe o valor pago.';
  end if;
  if p_forma is null or p_forma not in ('PIX','DINHEIRO','TRANSFERENCIA','CARTAO','OUTRO') then
    raise exception 'Escolha a forma de pagamento.';
  end if;
  if p_pago_em is null or p_pago_em > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A data do pagamento não pode ser no futuro.';
  end if;
  if not exists (select 1 from public.assinaturas where user_id = p_user) then
    raise exception 'Esta pessoa não tem assinatura.';
  end if;

  select pl.* into v_pl from public.planos_sistema pl
    join public.assinaturas a on a.plano_id = pl.id where a.user_id = p_user;
  select * into v_r from public.assinatura_renovar(p_user, p_periodo, p_pago_em, true);

  insert into public.assinatura_pagamentos
    (user_id, plano_id, plano_nome, periodo, valor, status, forma, registrado_por,
     pago_em, validade_anterior, valida_de, valida_ate)
  values
    (p_user, v_pl.id, coalesce(v_pl.nome, 'Sem plano'), p_periodo, p_valor, 'PAGO', p_forma, auth.uid(),
     (p_pago_em + time '12:00') at time zone 'America/Sao_Paulo', v_r.anterior, v_r.de, v_r.ate)
  returning id into v_id;

  begin
    perform public.notificar(array[p_user], 'Pagamento confirmado',
      'Sua assinatura do GJITSU vale até ' || to_char(v_r.ate, 'DD/MM/YYYY') || '.',
      '/assinatura', 'cobranca:' || v_id || ':paga');
  exception when others then
    raise warning 'Pagamento % sem notificação: %', v_id, sqlerrm;
  end;

  return json_build_object('ok', true, 'id', v_id, 'valida_ate', v_r.ate);
end;
$$;

-- Registro manual feito por engano: sai da lista, e a validade volta ao que era
-- — a menos que já tenha mudado depois (outro pagamento, ou o ADM a editou).
create or replace function public.excluir_pagamento_assinatura(p_id uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p      public.assinatura_pagamentos%rowtype;
  v_voltou boolean;
begin
  if not public.is_adm() then
    raise exception 'Só o administrador do sistema exclui pagamentos.';
  end if;
  select * into v_p from public.assinatura_pagamentos where id = p_id for update;
  if not found then
    raise exception 'Pagamento não encontrado.';
  end if;
  if v_p.forma = 'MERCADO_PAGO' then
    raise exception 'Este pagamento veio do Mercado Pago e não pode ser excluído.';
  end if;

  update public.assinaturas set valida_ate = v_p.validade_anterior
   where user_id = v_p.user_id and valida_ate = v_p.valida_ate;
  v_voltou := found;
  delete from public.assinatura_pagamentos where id = p_id;
  return json_build_object('ok', true, 'validade_voltou', v_voltou);
end;
$$;

-- estas duas são da tela do ADM (a permissão é conferida dentro)
revoke execute on function
  public.registrar_pagamento_assinatura(uuid, text, numeric, date, text),
  public.excluir_pagamento_assinatura(uuid)
from public, anon;
grant execute on function
  public.registrar_pagamento_assinatura(uuid, text, numeric, date, text),
  public.excluir_pagamento_assinatura(uuid)
to authenticated;

-- peça interna: ninguém a chama pela API
revoke execute on function public.assinatura_renovar(uuid, text, date, boolean) from public, anon, authenticated;

-- a seção 10 libera tudo para authenticated; estas são só da função cobranca-pix
revoke execute on function
  public.cobranca_abrir(uuid, text),
  public.cobranca_abrir_avulsa(uuid, uuid, text, numeric, text),
  public.cobranca_gravar(uuid, text, text, text, timestamptz),
  public.cobranca_confirmar(uuid, text, numeric, timestamptz),
  public.cobranca_encerrar(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.cobranca_abrir(uuid, text),
  public.cobranca_abrir_avulsa(uuid, uuid, text, numeric, text),
  public.cobranca_gravar(uuid, text, text, text, timestamptz),
  public.cobranca_confirmar(uuid, text, numeric, timestamptz),
  public.cobranca_encerrar(uuid, text)
to service_role;


-- ============================================================================
-- 16. LISTA DE GRADUAÇÃO E CERTIFICADOS
--
-- A equipe monta a LISTA (quem vai graduar e para qual faixa). Ao criá-la, a
-- academia INTEIRA é convidada a confirmar presença — quem gradua e quem vai
-- assistir. Quem entra na lista recebe também o aviso de que está nela, sem
-- dizer a faixa, que é surpresa. No dia ela é
-- EFETIVADA: todas as graduações entram no histórico de uma vez, ou nenhuma.
--
-- O certificado não é guardado: é desenhado no aparelho com os dados da
-- graduação. Por isso toda graduação concedida por uma academia tem o seu, com
-- ou sem lista. A que a pessoa declarou sozinha não tem.
-- ============================================================================
create table if not exists public.graduacao_listas (
  id            uuid primary key default gen_random_uuid(),
  academia_id   uuid not null references public.academias (id) on delete cascade,
  titulo        text not null check (char_length(btrim(titulo)) between 2 and 80),
  data          date not null,
  local         text check (char_length(local) <= 120),
  criado_por    uuid default auth.uid() references public.profiles (id) on delete set null,
  efetivada_em  timestamptz,
  efetivada_por uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now()
);
alter table public.graduacao_listas add column if not exists lembrete_em timestamptz; -- último reenvio (16.2)
create index if not exists graduacao_listas_academia_idx on public.graduacao_listas (academia_id, data desc);

create table if not exists public.graduacao_lista_itens (
  id             uuid primary key default gen_random_uuid(),
  lista_id       uuid not null references public.graduacao_listas (id) on delete cascade,
  aluno_id       uuid not null references public.profiles (id) on delete cascade,
  faixa          public.faixa not null,
  graus          smallint not null default 0 check (graus between 0 and 6),
  faixa_anterior public.faixa,
  graus_anterior smallint,
  graduacao_id   uuid references public.graduacoes (id) on delete set null,
  created_at     timestamptz not null default now(),
  constraint graduacao_lista_itens_unico unique (lista_id, aluno_id)
);
create index if not exists graduacao_lista_itens_aluno_idx on public.graduacao_lista_itens (aluno_id);

-- Sem linha = ainda não respondeu.
create table if not exists public.graduacao_presencas (
  lista_id      uuid not null references public.graduacao_listas (id) on delete cascade,
  user_id       uuid not null references public.profiles (id) on delete cascade,
  vai           boolean not null,
  respondido_em timestamptz not null default now(),
  primary key (lista_id, user_id)
);
create index if not exists graduacao_presencas_user_idx on public.graduacao_presencas (user_id);

create table if not exists public.certificado_config (
  academia_id   uuid primary key references public.academias (id) on delete cascade,
  assinante     text check (char_length(assinante) <= 80),
  cargo         text check (char_length(cargo) <= 80),
  cidade        text check (char_length(cidade) <= 80),
  assinatura    text check (assinatura like 'data:image/png;base64,%' and char_length(assinatura) <= 400000),
  updated_at    timestamptz not null default now()
);

comment on table  public.graduacao_listas is 'Lista de graduação da academia. efetivada_em nulo = ainda aberta.';
comment on table  public.graduacao_lista_itens is 'Quem gradua em cada lista e para qual faixa.';
comment on table  public.graduacao_presencas is 'Quem da academia confirmou (ou não) presença no dia da graduação.';
comment on column public.graduacao_lista_itens.graduacao_id is 'A graduação criada ao efetivar; nula na lista aberta e em quem não participou.';
comment on table  public.certificado_config is 'Quem assina o certificado de graduação da academia. A assinatura é uma imagem pequena, guardada aqui (e não num endereço público) para ninguém copiar.';

-- ---------------------------------------------------------------------------
-- 16.1 Quem pode o quê (plpgsql: ver a nota da seção 02.1 sobre MESTRE_ADM)
-- ---------------------------------------------------------------------------
create or replace function public.ve_lista_graduacao(p_academia uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  return coalesce(public.meu_papel(p_academia) in ('ADM','MESTRE_ADM','MESTRE','PROFESSOR','INSTRUTOR'), false);
end;
$$;

-- Lista aberta, pessoa que gradua, aluno desta academia e faixa que ela pode dar.
create or replace function public.pode_listar(p_lista uuid, p_aluno uuid, p_faixa public.faixa)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ac uuid;
begin
  select academia_id into v_ac from public.graduacao_listas where id = p_lista and efetivada_em is null;
  return v_ac is not null
     and public.gradua_na_academia(v_ac)
     and exists (select 1 from public.academia_membros am
                  where am.academia_id = v_ac and am.user_id = p_aluno and am.status = 'ATIVO')
     and public.pode_graduar(p_aluno, p_faixa);
end;
$$;

-- tirar alguém da lista não depende da faixa nem de a pessoa ainda ser membro
create or replace function public.pode_montar_lista(p_lista uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.graduacao_listas l
                  where l.id = p_lista and l.efetivada_em is null and public.gradua_na_academia(l.academia_id));
$$;

alter table public.graduacao_listas      enable row level security;
alter table public.graduacao_lista_itens enable row level security;
alter table public.graduacao_presencas   enable row level security;
alter table public.certificado_config    enable row level security;

-- As colunas da efetivação não são da tela: só a função 16.3 escreve nelas.
revoke all on public.graduacao_listas, public.graduacao_lista_itens, public.graduacao_presencas, public.certificado_config from public, anon, authenticated;
grant select, delete on public.graduacao_listas, public.graduacao_lista_itens to authenticated;
grant insert (academia_id, titulo, data, local), update (titulo, data, local) on public.graduacao_listas to authenticated;
grant select on public.graduacao_presencas to authenticated; -- escreve quem responde (16.2)
grant insert (lista_id, aluno_id, faixa, graus), update (faixa, graus) on public.graduacao_lista_itens to authenticated;
grant select, insert, update on public.certificado_config to authenticated;
grant all on public.graduacao_listas, public.graduacao_lista_itens, public.graduacao_presencas, public.certificado_config to service_role;

drop policy if exists graduacao_listas_select on public.graduacao_listas;
create policy graduacao_listas_select on public.graduacao_listas
  for select to authenticated using (public.ve_lista_graduacao(academia_id));
drop policy if exists graduacao_listas_insert on public.graduacao_listas;
create policy graduacao_listas_insert on public.graduacao_listas
  for insert to authenticated with check (public.gradua_na_academia(academia_id));
drop policy if exists graduacao_listas_update on public.graduacao_listas;
create policy graduacao_listas_update on public.graduacao_listas
  for update to authenticated using (efetivada_em is null and public.gradua_na_academia(academia_id));
drop policy if exists graduacao_listas_delete on public.graduacao_listas;
create policy graduacao_listas_delete on public.graduacao_listas
  for delete to authenticated using (efetivada_em is null and public.gradua_na_academia(academia_id));

-- lê o item quem lê a lista dele. O aluno não: ele usa meus_convites_graduacao,
-- que não conta se ele vai graduar
drop policy if exists graduacao_lista_itens_select on public.graduacao_lista_itens;
create policy graduacao_lista_itens_select on public.graduacao_lista_itens
  for select to authenticated using (lista_id in (select id from public.graduacao_listas));
drop policy if exists graduacao_lista_itens_insert on public.graduacao_lista_itens;
create policy graduacao_lista_itens_insert on public.graduacao_lista_itens
  for insert to authenticated with check (public.pode_listar(lista_id, aluno_id, faixa));
drop policy if exists graduacao_lista_itens_update on public.graduacao_lista_itens;
create policy graduacao_lista_itens_update on public.graduacao_lista_itens
  for update to authenticated using (public.pode_montar_lista(lista_id))
  with check (public.pode_listar(lista_id, aluno_id, faixa));
drop policy if exists graduacao_lista_itens_delete on public.graduacao_lista_itens;
create policy graduacao_lista_itens_delete on public.graduacao_lista_itens
  for delete to authenticated using (public.pode_montar_lista(lista_id));

drop policy if exists graduacao_presencas_select on public.graduacao_presencas;
create policy graduacao_presencas_select on public.graduacao_presencas
  for select to authenticated using (lista_id in (select id from public.graduacao_listas));

drop policy if exists certificado_config_select on public.certificado_config;
create policy certificado_config_select on public.certificado_config
  for select to authenticated using (public.gradua_na_academia(academia_id));
drop policy if exists certificado_config_insert on public.certificado_config;
create policy certificado_config_insert on public.certificado_config
  for insert to authenticated with check (public.pode_gerir_academia(academia_id));
drop policy if exists certificado_config_update on public.certificado_config;
create policy certificado_config_update on public.certificado_config
  for update to authenticated using (public.pode_gerir_academia(academia_id))
  with check (public.pode_gerir_academia(academia_id));

drop trigger if exists valida_graus on public.graduacao_lista_itens;
create trigger valida_graus before insert or update on public.graduacao_lista_itens
  for each row execute function public.tg_valida_graus();
drop trigger if exists set_updated_at on public.certificado_config;
create trigger set_updated_at before update on public.certificado_config
  for each row execute function public.tg_set_updated_at();

-- ---------------------------------------------------------------------------
-- 16.2 O convite: criou a lista, a academia toda é avisada e responde
-- ---------------------------------------------------------------------------
create or replace function public.tg_lista_convidar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_mudou boolean := tg_op = 'UPDATE';
begin
  -- outra data é outro compromisso: as respostas de antes não valem
  if v_mudou then
    delete from public.graduacao_presencas where lista_id = new.id;
  end if;
  -- lista lançada depois do dia não convida ninguém
  if new.data < (now() at time zone 'America/Sao_Paulo')::date then
    return null;
  end if;
  begin
    perform public.notificar(
      (select array_agg(user_id) from public.academia_membros where academia_id = new.academia_id and status = 'ATIVO'),
      case when v_mudou then 'A graduação mudou de data' else 'Dia de graduação' end,
      new.titulo || ', ' || to_char(new.data, 'DD/MM') || '. Confirme sua presença no app.',
      '/', 'convite-graduacao:' || new.id || ':' || extract(epoch from now())::bigint, true);
  exception when others then
    raise warning 'Lista % sem notificação: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists lista_convidar on public.graduacao_listas;
create trigger lista_convidar after insert on public.graduacao_listas
  for each row execute function public.tg_lista_convidar();
drop trigger if exists lista_mudou_data on public.graduacao_listas;
create trigger lista_mudou_data after update of data on public.graduacao_listas
  for each row when (old.data is distinct from new.data)
  execute function public.tg_lista_convidar();

-- Entrou na lista: a pessoa é avisada, um aviso por gravação e não um por
-- aluno. Tirar e pôr de novo não avisa outra vez (a chave é a mesma).
create or replace function public.tg_lista_item_avisar()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_r record;
begin
  for v_r in
    select l.id, l.titulo, l.data, p.user_id is not null as respondeu, array_agg(n.aluno_id) as alunos
      from novos n
      join public.graduacao_listas l on l.id = n.lista_id
      left join public.graduacao_presencas p on p.lista_id = n.lista_id and p.user_id = n.aluno_id
     where l.data >= (now() at time zone 'America/Sao_Paulo')::date
     group by 1, 2, 3, 4
  loop
    perform public.notificar(v_r.alunos, 'Você está na lista de graduação',
      v_r.titulo || ', ' || to_char(v_r.data, 'DD/MM') || '.'
        || case when v_r.respondeu then '' else ' Confirme sua presença no app.' end,
      '/', 'lista-graduacao:' || v_r.id || ':' || v_r.data, true);
  end loop;
  return null;
exception when others then
  raise warning 'Lista sem notificação aos incluídos: %', sqlerrm;
  return null;
end;
$$;

drop trigger if exists lista_item_avisar on public.graduacao_lista_itens;
create trigger lista_item_avisar after insert on public.graduacao_lista_itens
  referencing new table as novos
  for each statement execute function public.tg_lista_item_avisar();

-- Reenvia o convite a quem ainda não respondeu. Devolve quantos faltam
-- responder e quantos deles o aviso alcança (os outros não ligaram as
-- notificações): sem isso, a equipe acharia que todos receberam.
create or replace function public.lembrar_graduacao(p_lista uuid)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_l     public.graduacao_listas%rowtype;
  v_ids   uuid[];
  v_chega integer;
begin
  select * into v_l from public.graduacao_listas where id = p_lista for update;
  if not found or not public.gradua_na_academia(v_l.academia_id) then
    raise exception 'Lista de graduação não encontrada.';
  end if;
  if v_l.efetivada_em is not null then
    raise exception 'Esta lista já foi efetivada.';
  end if;
  if v_l.data < (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A data desta graduação já passou. Corrija a data para avisar as pessoas.';
  end if;
  if v_l.lembrete_em > now() - interval '10 minutes' then
    raise exception 'O aviso foi reenviado há poucos minutos. Espere um pouco para mandar outro.';
  end if;

  -- quem está reenviando não recebe o próprio aviso
  select array_agg(am.user_id),
         count(*) filter (where exists (
           select 1 from public.push_inscricoes i
            where i.user_id in (am.user_id, p.responsavel_id) and i.user_id is distinct from auth.uid()))
    into v_ids, v_chega
    from public.academia_membros am
    join public.profiles p on p.id = am.user_id
   where am.academia_id = v_l.academia_id and am.status = 'ATIVO' and am.user_id is distinct from auth.uid()
     and not exists (select 1 from public.graduacao_presencas r where r.lista_id = p_lista and r.user_id = am.user_id);
  if v_ids is null then
    raise exception 'Todos já responderam.';
  end if;

  perform public.notificar(v_ids, 'Você vai à graduação?',
    v_l.titulo || ', ' || to_char(v_l.data, 'DD/MM') || '. Falta confirmar sua presença no app.',
    '/', 'convite-graduacao:' || p_lista || ':' || extract(epoch from now())::bigint, true);
  update public.graduacao_listas set lembrete_em = now() where id = p_lista;
  return json_build_object('sem_resposta', cardinality(v_ids), 'avisados', v_chega);
end;
$$;

create or replace function public.meus_convites_graduacao()
returns table (lista_id uuid, user_id uuid, nome text, proprio boolean, titulo text, data date, local text, academia text, vai boolean)
language sql
stable
security definer
set search_path = public
as $$
  select l.id, p.id, p.nome, p.id = auth.uid(), l.titulo, l.data, l.local, a.nome, r.vai
    from public.graduacao_listas l
    join public.academias a on a.id = l.academia_id
    join public.academia_membros am on am.academia_id = l.academia_id and am.status = 'ATIVO'
    join public.profiles p on p.id = am.user_id
    left join public.graduacao_presencas r on r.lista_id = l.id and r.user_id = p.id
   where (p.id = auth.uid() or p.responsavel_id = auth.uid())
     and l.efetivada_em is null
     and l.data >= (now() at time zone 'America/Sao_Paulo')::date
   order by l.data, p.id <> auth.uid(), p.nome;
$$;

-- Responde a própria pessoa, o responsável por ela ou a equipe que monta a
-- lista (quem avisou de boca). p_vai nulo volta a "sem resposta".
create or replace function public.responder_graduacao(p_lista uuid, p_user uuid, p_vai boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.graduacao_listas l
      join public.academia_membros am on am.academia_id = l.academia_id and am.status = 'ATIVO'
     where l.id = p_lista and l.efetivada_em is null and am.user_id = p_user
       and (p_user = auth.uid() or public.sou_responsavel(p_user) or public.gradua_na_academia(l.academia_id))
  ) then
    raise exception 'Este convite não está mais aberto.';
  end if;

  if p_vai is null then
    delete from public.graduacao_presencas where lista_id = p_lista and user_id = p_user;
  else
    insert into public.graduacao_presencas (lista_id, user_id, vai) values (p_lista, p_user, p_vai)
    on conflict (lista_id, user_id) do update set vai = excluded.vai, respondido_em = now();
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 16.3 Efetivar: todas as graduações da lista, juntas ou nenhuma
-- ---------------------------------------------------------------------------
create or replace function public.efetivar_lista_graduacao(p_lista uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_l     public.graduacao_listas%rowtype;
  v_i     record;
  v_id    uuid;
  v_n     integer := 0;
  v_erros text[]  := '{}';
begin
  select * into v_l from public.graduacao_listas where id = p_lista for update;
  if not found or not public.gradua_na_academia(v_l.academia_id) then
    raise exception 'Lista de graduação não encontrada.';
  end if;
  if v_l.efetivada_em is not null then
    raise exception 'Esta lista já foi efetivada.';
  end if;
  if v_l.data > (now() at time zone 'America/Sao_Paulo')::date then
    raise exception 'A graduação está marcada para %. Efetive no dia ou mude a data da lista.', to_char(v_l.data, 'DD/MM/YYYY');
  end if;

  for v_i in
    select i.*, p.nome, p.faixa as atual, coalesce(p.graus, 0) as graus_atuais,
           (select max(g.data) from public.graduacoes g where g.aluno_id = i.aluno_id) as ultima
      from public.graduacao_lista_itens i
      join public.profiles p on p.id = i.aluno_id
     where i.lista_id = p_lista
       and not exists (select 1 from public.graduacao_presencas r
                        where r.lista_id = p_lista and r.user_id = i.aluno_id and not r.vai)
     order by p.nome
  loop
    if not public.pode_listar(p_lista, v_i.aluno_id, v_i.faixa) then
      v_erros := v_erros || (v_i.nome || ': saiu da academia ou você não pode conceder esta faixa');
    elsif v_i.atual = v_i.faixa and v_i.graus_atuais = v_i.graus then
      v_erros := v_erros || (v_i.nome || ': já tem esta graduação');
    elsif v_i.ultima > v_l.data then
      v_erros := v_erros || (v_i.nome || ': tem uma graduação mais nova, de ' || to_char(v_i.ultima, 'DD/MM/YYYY'));
    else
      insert into public.graduacoes (aluno_id, academia_id, faixa, graus, data, concedida_por, observacao)
      values (v_i.aluno_id, v_l.academia_id, v_i.faixa, v_i.graus, v_l.data, auth.uid(), v_l.titulo)
      returning id into v_id;
      update public.graduacao_lista_itens
         set graduacao_id = v_id, faixa_anterior = v_i.atual, graus_anterior = v_i.graus_atuais
       where id = v_i.id;
      v_n := v_n + 1;
    end if;
  end loop;

  -- a exceção desfaz o que já entrou
  if cardinality(v_erros) > 0 then
    raise exception 'Nada foi gravado. Acerte a lista: %.', array_to_string(v_erros[1:5], '; ')
      || case when cardinality(v_erros) > 5 then ' e mais ' || (cardinality(v_erros) - 5) else '' end;
  end if;
  if v_n = 0 then
    raise exception 'A lista não tem ninguém para graduar.';
  end if;

  update public.graduacao_listas set efetivada_em = now(), efetivada_por = auth.uid() where id = p_lista;
  return v_n;
end;
$$;

comment on function public.efetivar_lista_graduacao(uuid) is 'Registra de uma vez as graduações da lista, menos as de quem avisou que não vai.';

-- ---------------------------------------------------------------------------
-- 16.4 O que vai escrito no certificado
--
-- Para o graduado, o responsável dele e a equipe da academia. Quem saiu da
-- academia continua com direito ao seu.
-- ---------------------------------------------------------------------------
create or replace function public.certificados(p_ids uuid[])
returns table (id uuid, aluno text, faixa public.faixa, graus smallint, data date,
               academia text, logo_url text, cor text, assinante text, cargo text, cidade text, assinatura text)
language sql
stable
security definer
set search_path = public
as $$
  select g.id, p.nome, g.faixa, g.graus, g.data, a.nome,
         -- a logo costuma estar só na unidade: vale a da primeira
         coalesce(a.logo_url, (select f.logo_url from public.filiais f
                                where f.academia_id = a.id and f.logo_url is not null
                                order by f.created_at limit 1)), a.cor_tema,
         coalesce(nullif(btrim(c.assinante), ''), m.nome), c.cargo, c.cidade, c.assinatura
    from public.graduacoes g
    join public.profiles p on p.id = g.aluno_id
    join public.academias a on a.id = g.academia_id
    left join public.profiles m on m.id = g.concedida_por
    left join public.certificado_config c on c.academia_id = g.academia_id
   where g.id = any (p_ids)
     and (g.aluno_id = auth.uid()
          or g.aluno_id in (select public.meus_dependentes())
          or public.ve_lista_graduacao(g.academia_id));
$$;

revoke execute on function
  public.ve_lista_graduacao(uuid),
  public.pode_listar(uuid, uuid, public.faixa),
  public.pode_montar_lista(uuid),
  public.meus_convites_graduacao(),
  public.responder_graduacao(uuid, uuid, boolean),
  public.efetivar_lista_graduacao(uuid),
  public.lembrar_graduacao(uuid),
  public.certificados(uuid[])
from public, anon, authenticated;
grant execute on function
  public.ve_lista_graduacao(uuid),
  public.pode_listar(uuid, uuid, public.faixa),
  public.pode_montar_lista(uuid),
  public.meus_convites_graduacao(),
  public.responder_graduacao(uuid, uuid, boolean),
  public.efetivar_lista_graduacao(uuid),
  public.lembrar_graduacao(uuid),
  public.certificados(uuid[])
to authenticated;


-- ============================================================================
-- 17. ABERTURA RÁPIDA, SININHO E TEMPO REAL
--
-- 17.1 abrir_app: tudo o que o app precisa para abrir, numa ida só ao servidor.
-- 17.2 o sininho: o histórico das notificações de cada pessoa.
-- 17.3 tempo real: quando uma tabela muda, o banco avisa os aparelhos abertos.
--      O aviso diz SÓ o nome da tabela, nunca o conteúdo: cada tela busca de
--      novo o que mostra, e a RLS continua decidindo o que cada um vê.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 17.1 Abertura
-- ---------------------------------------------------------------------------
create or replace function public.meus_feedbacks_novos()
returns table (id uuid, tipo text, mensagem text, created_at timestamptz, autor json)
language sql
stable
security definer
set search_path = public
as $$
  select f.id, f.tipo::text, f.mensagem, f.created_at,
         case when p.id is not null then json_build_object('nome', p.nome) end
    from public.feedbacks f
    left join public.profiles p on p.id = f.autor_id
   where f.aluno_id = auth.uid() and f.lido_em is null
   order by f.created_at desc;
$$;

create or replace function public.minhas_notificacoes(p_limite integer default 30)
returns table (id uuid, tipo text, alvo text, titulo text, corpo text, url text, criada_em timestamptz, lida boolean)
language sql
stable
security definer
set search_path = public
as $$
  select n.id, split_part(n.chave, ':', 1), split_part(n.chave, ':', 2), n.titulo, n.corpo, n.url, n.created_at, n.lida_em is not null
    from public.notificacoes_fila n
   where n.user_id = auth.uid() and n.chave not like 'teste:%'
   order by n.created_at desc
   limit least(greatest(coalesce(p_limite, 30), 1), 100);
$$;

create or replace function public.marcar_notificacoes_lidas()
returns void
language sql
security definer
set search_path = public
as $$
  update public.notificacoes_fila set lida_em = now()
   where user_id = auth.uid() and lida_em is null;
$$;

-- Cada parte é a MESMA função que a tela chama sozinha: nada é recalculado
-- aqui, então a abertura não pode discordar do que vem depois.
create or replace function public.abrir_app()
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'meu_perfil',               public.meu_perfil(),
    'cota_academias',           public.cota_academias(),
    'minhas_academias_detalhe', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.minhas_academias_detalhe() x),
    'meus_avisos_pendentes',    (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.meus_avisos_pendentes() x),
    'minhas_pendencias',        (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.minhas_pendencias() x),
    'meus_feedbacks_novos',     (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.meus_feedbacks_novos() x),
    'meus_convites_graduacao',  (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.meus_convites_graduacao() x),
    'minhas_notificacoes',      (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from public.minhas_notificacoes() x)
  );
$$;

-- Os quatro cartões da tela de Alunos numa consulta (eram quatro).
create or replace function public.resumo_alunos(p_academia uuid)
returns json
language sql
stable
set search_path = public
as $$
  select json_build_object(
    'todos',     count(*),
    'alunos',    count(*) filter (where am.role = 'ALUNO'),
    'pretas',    count(*) filter (where p.faixa = 'PRETA'),
    'pendentes', count(*) filter (where exists (
                   select 1 from public.mensalidades me
                     join public.filiais fm on fm.id = me.filial_id
                    where me.aluno_id = am.user_id and fm.academia_id = am.academia_id
                      and me.status in ('PENDENTE','ATRASADA') and not me.suspensa
                      and me.vencimento < (now() at time zone 'America/Sao_Paulo')::date)))
    from public.academia_membros am
    join public.profiles p on p.id = am.user_id
   where am.academia_id = p_academia;
$$;

-- ---------------------------------------------------------------------------
-- 17.3 Tempo real (Supabase Realtime, canais privados)
--
--   pessoa:<id>     o que é da pessoa ou de quem ela responde
--   academia:<id>   o que todo integrante vê (grade, avisos, loja, treinos)
--   equipe:<id>     o que só a equipe vê (alunos, caixa, presenças, pedidos)
--   sistema:app     assinaturas, para o ADM
-- ---------------------------------------------------------------------------
create or replace function public.pode_ouvir(p_canal text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case split_part(p_canal, ':', 1)
    when 'pessoa'   then split_part(p_canal, ':', 2) = auth.uid()::text
    when 'academia' then exists (select 1 from public.minhas_academias() x where x::text = split_part(p_canal, ':', 2))
    when 'equipe'   then exists (select 1 from public.minhas_academias_equipe() x where x::text = split_part(p_canal, ':', 2))
    when 'sistema'  then public.is_adm()
    else false end;
$$;

create or replace function public.avisar_canais(p_canais text[], p_tabela text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c text;
begin
  foreach c in array coalesce(p_canais, '{}') loop
    perform realtime.send(jsonb_build_object('t', p_tabela), 'mudou', c, true);
  end loop;
end;
$$;

-- Um gatilho só para todas as tabelas: os argumentos dizem o alcance, como
-- chegar à academia e de quem é a linha. É por COMANDO, não por linha: aprovar
-- 200 presenças gera um aviso para a equipe, não 200.
--
-- É acessório: um erro aqui nunca pode impedir a gravação.
create or replace function public.tg_ao_vivo()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_canais text[];
begin
  execute 'select array_agg(distinct s.c) from (select null::text as c'
    || case when tg_argv[1] <> '' then
         format(' union select %L || (%s)::text from mudadas m', tg_argv[0] || ':', tg_argv[1]) else '' end
    || case when tg_argv[2] <> '' then
         format(' union select ''pessoa:'' || q.quem::text
                    from (select distinct (%s) as id from mudadas m) x
                    cross join lateral (select x.id as quem
                                        union all
                                        select p.responsavel_id from public.profiles p where p.id = x.id) q', tg_argv[2]) else '' end
    || ') s where s.c is not null'
    into v_canais;
  perform public.avisar_canais(v_canais, tg_table_name::text);
  return null;
exception when others then
  raise warning 'Tempo real: % não avisada: %', tg_table_name, sqlerrm;
  return null;
end;
$$;

-- O perfil muda a cada login (último acesso): só interessa o que aparece nas telas.
create or replace function public.tg_ao_vivo_perfis()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_canais text[];
begin
  with mudou as (
    select n.id, n.responsavel_id
      from novas n join velhas v on v.id = n.id
     where (n.nome, n.email, n.telefone, n.avatar_url, n.faixa, n.graus, n.role, n.status, n.academia_id, n.filial_id, n.responsavel_id)
           is distinct from
           (v.nome, v.email, v.telefone, v.avatar_url, v.faixa, v.graus, v.role, v.status, v.academia_id, v.filial_id, v.responsavel_id)
  )
  select array_agg(distinct s.c) into v_canais from (
    select 'pessoa:' || id as c from mudou
    union select 'pessoa:' || responsavel_id from mudou
    union select 'equipe:' || am.academia_id from mudou join public.academia_membros am on am.user_id = mudou.id
    -- o aluno vê o nome de quem dá aula na grade
    union select 'academia:' || am.academia_id from mudou join public.academia_membros am on am.user_id = mudou.id and am.role <> 'ALUNO'
  ) s where s.c is not null;
  perform public.avisar_canais(v_canais, 'profiles');
  return null;
exception when others then
  raise warning 'Tempo real: profiles não avisada: %', sqlerrm;
  return null;
end;
$$;

do $$
declare
  r record;
  e text;
  v_filial   constant text := '(select f.academia_id from public.filiais f where f.id = m.filial_id)';
  v_horario  constant text := '(select f.academia_id from public.horarios h join public.filiais f on f.id = h.filial_id where h.id = m.horario_id)';
  v_aula     constant text := '(select f.academia_id from public.aulas a join public.filiais f on f.id = a.filial_id where a.id = m.aula_id)';
  v_plano    constant text := '(select pt.academia_id from public.planos_treino pt where pt.id = m.plano_id)';
  v_lista    constant text := '(select l.academia_id from public.graduacao_listas l where l.id = m.lista_id)';
begin
  for r in
    select * from (values
      ('academias',               'academia', 'm.id',          'm.dono_id'),
      ('filiais',                 'academia', 'm.academia_id', ''),
      ('horarios',                'academia', v_filial,        ''),
      ('horario_professores',     'academia', v_horario,       ''),
      ('avisos',                  'academia', 'm.academia_id', ''),
      ('tecnicas',                'academia', 'm.academia_id', ''),
      ('planos_treino',           'academia', 'm.academia_id', ''),
      ('plano_horarios',          'academia', v_plano,         ''),
      ('plano_itens',             'academia', v_plano,         ''),
      ('produtos',                'academia', 'm.academia_id', ''),
      ('graduacao_matriz',        'academia', 'm.academia_id', ''),
      ('graduacao_listas',        'academia', 'm.academia_id', ''),
      ('academia_membros',        'equipe',   'm.academia_id', 'm.user_id'),
      ('membros',                 'equipe',   v_filial,        'm.user_id'),
      ('aviso_leituras',          'equipe',   '(select a.academia_id from public.avisos a where a.id = m.aviso_id)', 'm.user_id'),
      ('presencas',               'equipe',   v_aula,          'm.aluno_id'),
      ('graduacoes',              'equipe',   'm.academia_id', 'm.aluno_id'),
      ('graduacao_lista_itens',   'equipe',   v_lista,         ''),
      ('graduacao_presencas',     'equipe',   v_lista,         'm.user_id'),
      ('certificado_config',      'equipe',   'm.academia_id', ''),
      ('planos',                  'equipe',   'm.academia_id', ''),
      ('contratos',               'equipe',   v_filial,        'm.aluno_id'),
      ('mensalidades',            'equipe',   v_filial,        'm.aluno_id'),
      ('trancamentos',            'equipe',   'm.academia_id', 'm.aluno_id'),
      ('lancamentos',             'equipe',   'm.academia_id', ''),
      ('lancamentos_recorrentes', 'equipe',   'm.academia_id', ''),
      ('convite_links',           'equipe',   'm.academia_id', ''),
      ('solicitacoes',            'equipe',   'm.academia_id', 'm.user_id'),
      ('aulas_experimentais',     'equipe',   'm.academia_id', ''),
      ('pedidos_loja',            'equipe',   'm.academia_id', 'm.user_id'),
      ('aulas_ministradas',       'equipe',   'm.academia_id', 'm.professor_id'),
      ('professor_valores',       'equipe',   'm.academia_id', 'm.professor_id'),
      ('professor_valores_hist',  'equipe',   'm.academia_id', 'm.professor_id'),
      ('feedbacks',               'equipe',   'm.academia_id', 'm.aluno_id'),
      ('catraca_passagens',       'equipe',   'm.academia_id', ''),
      ('assinaturas',             'sistema',  '''app''',       'm.user_id'),
      ('assinatura_pagamentos',   'sistema',  '''app''',       'm.user_id'),
      ('notificacoes_fila',       '',         '',              'm.user_id')
    ) v(tabela, alcance, academia, pessoa)
  loop
    -- na fila de notificações só a chegada interessa: o envio também atualiza a linha
    foreach e in array case when r.tabela = 'notificacoes_fila' then array['insert'] else array['insert', 'update', 'delete'] end loop
      execute format('drop trigger if exists trg_ao_vivo_%s on public.%I', e, r.tabela);
      execute format('create trigger trg_ao_vivo_%s after %s on public.%I referencing %s table as mudadas
                        for each statement execute function public.tg_ao_vivo(%L, %L, %L)',
                     e, e, r.tabela, case e when 'delete' then 'old' else 'new' end, r.alcance, r.academia, r.pessoa);
    end loop;
  end loop;
end $$;

drop trigger if exists trg_ao_vivo_update on public.profiles;
create trigger trg_ao_vivo_update after update on public.profiles
  referencing old table as velhas new table as novas
  for each statement execute function public.tg_ao_vivo_perfis();

-- Quem pode escutar cada canal é conferido na entrada. Sem policy de INSERT:
-- nenhum aparelho consegue mandar aviso, só o banco.
do $$
begin
  drop policy if exists gjitsu_ao_vivo on realtime.messages;
  create policy gjitsu_ao_vivo on realtime.messages
    for select to authenticated
    using (extension = 'broadcast' and (select public.pode_ouvir((select realtime.topic()))));
exception when others then
  raise notice 'Realtime indisponível: as telas se atualizam ao voltar para elas. (%)', sqlerrm;
end $$;

revoke execute on function
  public.meus_feedbacks_novos(),
  public.minhas_notificacoes(integer),
  public.marcar_notificacoes_lidas(),
  public.abrir_app(),
  public.resumo_alunos(uuid),
  public.pode_ouvir(text),
  public.avisar_canais(text[], text),
  public.tg_ao_vivo(),
  public.tg_ao_vivo_perfis()
from public, anon, authenticated;
grant execute on function
  public.meus_feedbacks_novos(),
  public.minhas_notificacoes(integer),
  public.marcar_notificacoes_lidas(),
  public.abrir_app(),
  public.resumo_alunos(uuid),
  public.pode_ouvir(text)
to authenticated;


-- ============================================================================
-- 18. ASSINATURA EM ATRASO: A ACADEMIA FICA SÓ PARA CONSULTA
-- ----------------------------------------------------------------------------
-- Passado o prazo (public.assinatura_bloqueio), o dono e a equipe continuam
-- vendo tudo, mas não gravam nada da gestão. Pagou, volta na hora: nada é
-- apagado nem muda de situação.
--
-- Não param: o aluno (check-in, pedidos, convites, perfil), a catraca (grava
-- sem usuário logado), o que cada um da equipe faz por si (o próprio check-in,
-- a própria leitura) e o ADM do sistema.
--
-- O cadastro das pessoas (profiles) fica de fora: só a própria pessoa, o
-- responsável e o ADM o alteram.
--
-- É por COMANDO, como o tempo real: uma consulta por gravação, não por linha. E
-- é gatilho, não policy, para alcançar também as funções SECURITY DEFINER e
-- para dizer o motivo, em vez de "sem permissão".
-- ============================================================================
create or replace function public.recusar_sem_assinatura()
returns void
language plpgsql
as $$
begin
  raise exception 'Alterações bloqueadas: a assinatura do GJITSU desta academia não está em dia. Assim que for regularizada, tudo volta a funcionar.';
end;
$$;

-- argumentos: como chegar à academia e, se houver, de quem é a linha (a da
-- própria pessoa ou de um dependente passa)
create or replace function public.tg_assinatura_bloqueio()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bloqueadas uuid[];
  v_achou      boolean;
begin
  if auth.uid() is null then
    return null;
  end if;
  v_bloqueadas := array(select public.minhas_academias_bloqueadas());
  if cardinality(v_bloqueadas) = 0 then
    return null;
  end if;

  execute format('select exists (select 1 from mudadas m where (%s) = any ($1)', tg_argv[0])
    || case when tg_argv[1] <> '' then
         format(' and (%1$s) is distinct from auth.uid() and (%1$s) not in (select public.meus_dependentes())', tg_argv[1]) else '' end
    || ')'
    into v_achou using v_bloqueadas;
  if v_achou then
    perform public.recusar_sem_assinatura();
  end if;
  return null;
end;
$$;

do $$
declare
  r record;
  e text;
  v_filial   constant text := '(select f.academia_id from public.filiais f where f.id = m.filial_id)';
  v_horario  constant text := '(select f.academia_id from public.horarios h join public.filiais f on f.id = h.filial_id where h.id = m.horario_id)';
  v_aula     constant text := '(select f.academia_id from public.aulas a join public.filiais f on f.id = a.filial_id where a.id = m.aula_id)';
  v_plano    constant text := '(select pt.academia_id from public.planos_treino pt where pt.id = m.plano_id)';
  v_lista    constant text := '(select l.academia_id from public.graduacao_listas l where l.id = m.lista_id)';
  v_catraca  constant text := '(select c.academia_id from public.catracas c where c.id = m.catraca_id)';
begin
  for r in
    select * from (values
      ('academias',               'm.id',          ''),
      ('filiais',                 'm.academia_id', ''),
      ('horarios',                v_filial,        ''),
      ('horario_professores',     v_horario,       ''),
      ('avisos',                  'm.academia_id', ''),
      ('tecnicas',                'm.academia_id', ''),
      ('planos_treino',           'm.academia_id', ''),
      ('plano_horarios',          v_plano,         ''),
      ('plano_itens',             v_plano,         ''),
      ('produtos',                'm.academia_id', ''),
      ('graduacao_matriz',        'm.academia_id', ''),
      ('graduacao_listas',        'm.academia_id', ''),
      ('graduacao_lista_itens',   v_lista,         ''),
      ('graduacao_presencas',     v_lista,         'm.user_id'),
      ('graduacoes',              'm.academia_id', 'm.aluno_id'),
      ('certificado_config',      'm.academia_id', ''),
      ('academia_membros',        'm.academia_id', 'm.user_id'),
      ('membros',                 v_filial,        'm.user_id'),
      ('solicitacoes',            'm.academia_id', 'm.user_id'),
      ('convite_links',           'm.academia_id', ''),
      ('presencas',               v_aula,          'm.aluno_id'),
      ('feedbacks',               'm.academia_id', 'm.aluno_id'),
      ('planos',                  'm.academia_id', ''),
      ('contratos',               v_filial,        ''),
      ('mensalidades',            v_filial,        ''),
      ('trancamentos',            'm.academia_id', ''),
      ('lancamentos',             'm.academia_id', ''),
      ('lancamentos_recorrentes', 'm.academia_id', ''),
      ('pedidos_loja',            'm.academia_id', 'm.user_id'),
      ('aulas_experimentais',     'm.academia_id', ''),
      ('aulas_ministradas',       'm.academia_id', ''),
      ('professor_valores',       'm.academia_id', ''),
      ('professor_valores_hist',  'm.academia_id', ''),
      ('catracas',                'm.academia_id', ''),
      ('catraca_usuarios',        v_catraca,       ''),
      ('catraca_passagens',       'm.academia_id', '')
    ) v(tabela, academia, pessoa)
  loop
    foreach e in array array['insert', 'update', 'delete'] loop
      execute format('drop trigger if exists trg_assinatura_%s on public.%I', e, r.tabela);
      -- apagar a academia inteira continua sendo direito do dono
      continue when r.tabela = 'academias' and e <> 'update';
      execute format('create trigger trg_assinatura_%s after %s on public.%I referencing %s table as mudadas
                        for each statement execute function public.tg_assinatura_bloqueio(%L, %L)',
                     e, e, r.tabela, case e when 'delete' then 'old' else 'new' end, r.academia, r.pessoa);
    end loop;
  end loop;
end $$;

-- O dono recebe o aviso de tempo real no canal dele; a equipe, no da academia:
-- o pagamento caiu, a faixa some da tela de todos.
create or replace function public.tg_ao_vivo_assinatura()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.avisar_canais(
    (select array_agg(distinct 'equipe:' || a.id) from mudadas m join public.academias a on a.dono_id = m.user_id), 'assinaturas');
  return null;
exception when others then
  raise warning 'Tempo real: equipe não avisada da assinatura: %', sqlerrm;
  return null;
end;
$$;
drop trigger if exists trg_ao_vivo_equipe on public.assinaturas;
create trigger trg_ao_vivo_equipe after update on public.assinaturas
  referencing new table as mudadas
  for each statement execute function public.tg_ao_vivo_assinatura();

revoke execute on function
  public.minhas_academias_bloqueadas(),
  public.recusar_sem_assinatura(),
  public.tg_assinatura_bloqueio(),
  public.tg_ao_vivo_assinatura()
from public, anon, authenticated;


-- Conferência da seção 13, e a última coisa que este arquivo mostra: todas as academias
-- devem sair com bloqueia = true.
select nome as academia,
       bloquear_checkin_inadimplente as bloqueia
  from public.academias
 order by nome;


-- ============================================================================
-- FIM DO SCHEMA
-- Sem seeds: o banco nasce vazio. O primeiro usuário cadastrado no app
-- recebe automaticamente o papel ADM (ver public.handle_new_user).
-- ============================================================================
