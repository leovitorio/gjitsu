# GJITSU · Gestão de Academias

App de gestão para academias de artes marciais: uma academia (rede) com várias
filiais, grade de horários, chamada, graduações e financeiro — com cinco perfis de acesso.

**Modelo:** `Academia → Filial → Horário → Aula → Presença`. O aluno pertence à
**filial** — não existe turma. Cada horário é **Kimono** ou **No-Gi** e pode ter
vários professores (`horario_professores`).

**Stack:** React 19 + Vite + React Router · CSS puro (design system próprio) ·
Supabase (Postgres + Auth + RLS).

---

## 1. Banco de dados

Abra o **SQL Editor** do projeto Supabase e rode o arquivo inteiro:

```
sql/schema.sql
```

Ele é idempotente — pode ser executado novamente a qualquer momento. Cria tipos,
tabelas, índices, funções, triggers, views, RLS e grants. **Não há seeds**: o banco
nasce vazio.

> ⚠ **A seção 01 é destrutiva.** Ela remove o modelo antigo de turmas
> (`turmas`, `turma_horarios`, `matriculas`) e recria `aulas` e `presencas`, que
> agora apontam para filial/horário. Se você já tem histórico de presença gravado,
> faça backup antes de rodar.

A **seção 11** cria dois buckets públicos de leitura (2 MB, só imagens):

- `avatares` — fotos de perfil; cada pessoa escreve só na própria pasta (`<user_id>/`).
- `logos` — logo das unidades; escreve quem administra a filial dona da pasta
  (`<filial_id>/`), validado por `pode_gerir_pasta_logo()`.

Se o usuário do SQL Editor não tiver permissão sobre `storage.objects`, o bloco emite um
aviso em vez de abortar — nesse caso crie os buckets pelo painel
(**Storage → New bucket**, públicos).

### Logo das unidades

A logo exibida segue uma cascata: **logo da filial → logo da academia → logo do app**.
O componente `LogoFilial` resolve isso em um lugar só, e também cai para a logo do app
se a imagem estiver quebrada. Aparece nos cards de Filiais, na lista do mapa e no popup
de cada pino.

### Técnicas e planejamento de treino

Duas telas novas, ligadas entre si:

**Técnicas** (`/tecnicas`) é o acervo da academia, separado nas três etapas do treino —
**Aquecimento**, **Técnica** e **Sparring** (enum `etapa_treino`). O cadastro é enxuto de
propósito: etapa, nome, descrição e status. Todo mundo da academia consulta; mantêm quem
dirige e os professores (`pode_gerir_tecnicas`).

> A tabela ainda tem as colunas `posicao`, `nivel`, `faixa_minima`, `duracao_padrao` e
> `video_url`, todas opcionais e fora do formulário. Ficaram para não exigir uma migração
> destrutiva; se não forem usadas, podem ser removidas do schema.

**Planejamento** (`/planejamento`) monta a **sequência da aula** — técnicas, atividades
livres e **descansos**, cada um com seu tempo — e a aplica a **vários horários e unidades**
de uma vez, por um **período** (`data_inicio` → `data_fim`, a data limite). Os itens são
reordenados **arrastando pela alça** (só por ela: com a linha inteira arrastável não dá
para selecionar texto nos campos). O tempo planejado e a **barra da sequência** ficam no
cabeçalho do modal, sempre à vista — a barra tem uma faixa por item, na ordem da aula,
colorida pela etapa, e não um resumo agrupado. A técnica de um item continua editável
pelo próprio item, sem precisar removê-lo e incluir outro.

> O arrastar usa HTML5 drag-and-drop, que **não funciona em navegador de celular**. Pelo
> telefone, dá para incluir, editar e remover itens, mas não reordenar.

A regra inversa é garantida no banco: **um horário não aceita dois planejamentos com
períodos que se cruzam**. Períodos que não se cruzam são permitidos de propósito — é assim
que se prepara o ciclo seguinte sem apagar o atual, e é o que o botão **Duplicar** faz:
copia o plano com os mesmos horários, já emendado no dia seguinte ao fim do original.
Na tela, um horário ocupado aparece com cadeado e o nome do plano que o reservou.

O tempo precisa caber no **horário mais curto** entre os escolhidos. A tela bloqueia o
salvamento e o banco recusa de novo (`tg_plano_item_valido` ao gravar itens,
`tg_plano_horario_valido` ao ligar um horário, `tg_plano_periodo_livre` ao mudar as datas).
O primeiro também exige que a técnica seja da mesma academia e da mesma etapa do item.

Gravar passa por `salvar_plano_treino()` — plano, horários e itens numa transação só.
Salvar em partes pelo cliente deixaria o plano meio gravado se um trigger recusasse.

### Graduação: as 20 faixas e o teto de graus

O enum `faixa` tem as 20 graduações da IBJJF, na ordem — incluindo as de duas cores do
infantil (cinza/branca, cinza, cinza/preta, e assim por diante) e a coral dividida em
vermelha/preta e vermelha/branca.

| Faixas | Graus |
|---|:--:|
| Da branca à marrom (16 faixas, incluindo as do infantil) | 4 |
| Preta | 6 |
| Coral (vermelha/preta), coral (vermelha/branca), vermelha | 1 |

O teto é **garantido no banco**, por `max_graus(faixa)` + o trigger `valida_graus` em
`graduacoes` e em `profiles`. A tela apenas não oferece o que seria recusado: trocar a
faixa no formulário rebaixa o grau escolhido, se ele não couber na nova.

**Conceder, corrigir e excluir.** Conceder é do professor para cima (até a marrom; preta e
acima, só a direção). **Corrigir ou excluir uma graduação já registrada é da direção** —
ADM, Mestre ADM e Mestre (`corrigirGraduacao` na matriz de ações, `graduacoes_update` e
`graduacoes_delete` na RLS). O `with check` do update mantém o limite de quem concede cada
faixa, para que uma correção não vire atalho para conceder uma preta.

A faixa do perfil é o espelho da graduação mais recente, e o trigger
`graduacao_espelha_profile` **recalcula do zero** a cada insert, update e delete — em vez de
copiar a linha que entrou. É isso que faz o aluno voltar para a faixa anterior quando a mais
recente é excluída, e ficar sem faixa quando não sobra nenhuma.

> **Migração.** `CORAL` virou `CORAL_PRETA` por `ALTER TYPE ... RENAME VALUE`: o rótulo
> muda de nome mantendo o mesmo valor, então quem já era coral continua correto sem
> `UPDATE`. Quem tinha grau acima do teto novo (a versão anterior aceitava 6 em qualquer
> faixa) é rebaixado para o teto na seção 06.1 — sem isso o trigger recusaria a próxima
> gravação e a pessoa não conseguiria salvar o próprio perfil.

> **Por que a comparação é por texto.** `max_graus` e `pode_graduar` comparam
> `faixa::text`, não o rótulo do enum. Um rótulo criado na transação corrente não pode ser
> *usado* nela, e essas funções rodam por trigger durante as próprias migrações deste
> arquivo. Como texto, `'CORAL_BRANCA'` é só uma string e a restrição não se aplica.

Na interface, `FAIXAS` (em `src/lib/constants.js`) carrega a cor e o teto de cada faixa. As
de duas cores são um gradiente com corte reto na metade, na ordem em que aparecem no nome —
entra direto como `background` da barra, então funciona igual a uma cor sólida. A ponteira
alarga na preta, para os 6 graus caberem no mesmo espaço dos 4.

### Check-in e apuração de tempo de treino

**O check-in abre na hora de início do treino e dura 24 horas.** O treino das 19h de
segunda aceita presença das 19h de segunda às 19h de terça: antes de começar não há o que
marcar, e quem treina à noite ainda registra no dia seguinte. O relógio é o de Brasília
(`America/Sao_Paulo`), não o UTC do banco. A regra mora em `checkin_aberto(data, hora)` —
usada tanto por `fazer_checkin`/`cancelar_checkin` quanto pela lista da tela. A tela mostra
os blocos **Hoje** e **Ontem** (este, com o aviso de que fecha hoje no horário do treino),
cada cartão diz até quando o check-in fica aberto, e a lista se atualiza a cada minuto.
`fazer_checkin(p_horario, p_data)` recebe a data do treino: sem ela, hoje.

> A função `meus_treinos_hoje()` foi substituída por `meus_treinos_abertos()`, que devolve
> só os treinos com a janela aberta e já traz o planejamento de cada um.

**Cada presença vira extrato de tempo.** Ao confirmar presença, o planejamento daquela
aula é copiado para `presenca_tecnicas`: uma linha por atividade, com a técnica, a etapa e
os minutos previstos. Descanso não entra — pausa não é tempo de treino. Quem faz a cópia é
o trigger `presenca_apura_treino` (em `presencas`), e não o código do check-in, para que
nenhum caminho de gravação escape: check-in do aluno, ajuste da equipe ou correção pelo
painel geram o mesmo extrato.

É **cópia, não junção**, de propósito: `nome` guarda o nome da técnica no dia do treino e a
FK cai para nulo se ela for excluída. Reescrever o planejamento do mês que vem não pode
reescrever o histórico de ninguém. Um update que não mexe em `presente` nem na aula
preserva o extrato como está; virar falta apaga as linhas, e desfazer o check-in as leva
junto por cascade.

Qual plano vale para uma aula sai de `plano_do_horario(horario, data)` e fica gravado em
`aulas.plano_id` na abertura da aula — depois disso, mudar o planejamento não mexe no que
já aconteceu. Aula sem planejamento registra presença normalmente, só não gera apuração.

**Onde isso aparece:** na aba *Graduação* do aluno (`/alunos` → Abrir), o mestre vê quanto
tempo o aluno passou em cada atividade, com o recorte **desde a última faixa** ou o
histórico inteiro — é a resposta para "ele já treinou passagem de guarda o suficiente?".
Vem de `tempo_treino(aluno, academia, desde)`, que é **SECURITY INVOKER**: a RLS de
`presenca_tecnicas` é que decide — o aluno vê o próprio extrato, a direção vê o de quem
treina na academia dela. A aba *Frequência* mostra o mesmo dado por aula.

## 2. Desligar a confirmação de e-mail

No painel do Supabase:

**Authentication → Sign In / Providers → Email → desmarque "Confirm email" → Save.**

Sem isso o Supabase cria o usuário mas não devolve sessão, e o cadastro não entra direto.

## 3. Logo

O arquivo da marca fica em `public/logo-mark.png` (já salvo). Ele é usado sem edição
como favicon, ícone da sidebar, tela de entrada e splash — o wordmark "GJITSU" ao lado
é texto. Se o arquivo for removido, o app cai para o texto e continua funcionando.

Para trocar a arte, basta substituir esse arquivo mantendo o nome.

## 4. Rodar o app

```bash
npm install
npm run dev
```

Abre em http://localhost:5173

Variáveis em `.env` (já preenchidas):

```
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
```

### Publicar no Netlify

O `netlify.toml` na raiz já traz tudo: build (`npm run build`), pasta (`dist`), Node 22
e a regra que manda qualquer rota para o `index.html` — sem ela, o link de convite
(`/entrar/<token>`) e o F5 em qualquer tela dariam 404.

1. **Add new site → Import an existing project** e escolha o repositório. Ou, sem
   repositório, rode `npm run build` e arraste a pasta `dist` em **Deploy manually** —
   a regra de rotas vai junto em `public/_redirects`, que o build copia para `dist/`.
   (No deploy manual as variáveis do passo 2 vêm do seu `.env` local, no momento do build.)
2. Em **Site configuration → Environment variables**, crie:
   - `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` (os mesmos do `.env`);
   - `VITE_APP_URL` com o endereço do site, ex.: `https://gjiu.netlify.app` — ou o
     domínio próprio, se configurar um. É o endereço que vai nos links de convite.
3. **Deploys → Trigger deploy**. As variáveis `VITE_*` entram no build: mudou alguma,
   precisa de um deploy novo.
4. No Supabase, **Authentication → URL Configuration → Site URL**: o mesmo endereço do
   site (e em **Redirect URLs**, `https://seu-site.netlify.app/**`).

### iPhone e iPad (iOS)

O app roda no Safari e **se instala na Tela de Início**: abra o site no Safari → botão
**Compartilhar** → **Adicionar à Tela de Início**. Ele passa a abrir em tela cheia, com
ícone próprio, sem a barra do navegador (`public/manifest.webmanifest` + metas da Apple
no `index.html`; ícones `apple-touch-icon.png` 180×180 e `icon-*.png`, opacos — o iOS
pinta de preto o que for transparente). O mesmo vale para o Android ("Instalar app").

**Botão "Instalar o app"** (`src/components/InstalarApp.jsx`): um botão suspenso, no canto
de baixo da tela, aparece só para quem **ainda não instalou**:

- no **Chrome, Edge e Samsung Internet** (Android e computador) ele surge quando o
  navegador avisa que o app pode ser instalado (`beforeinstallprompt` — que não dispara se
  já estiver instalado) e abre o pedido nativo de instalação;
- no **iPhone/iPad**, que não permite instalar por botão, ele abre o passo a passo do
  Safari (Compartilhar → Adicionar à Tela de Início);
- aberto pelo ícone da tela de início, não aparece; o **✕** o esconde por 14 dias.

O **menu lateral** também tem **Instalar o app** (no rodapé, acima do usuário; no celular,
na gaveta do menu) enquanto o app não estiver instalado — inclusive depois de fechar o
botão suspenso. Os dois leem o mesmo estado (`src/lib/instalar.js`). No Chrome, depois de
uma recusa, a opção volta na próxima visita: o navegador só oferece a instalação uma vez
por carregamento da página.

Dentro do app ele fica acima da barra inferior; em navegadores sem instalação (Firefox no
computador, por exemplo) não aparece.

O que foi ajustado para o Safari do iOS:

- **Campos** com 16px no celular (abaixo disso o iOS dá zoom ao focar); data e hora sem
  a aparência nativa que ignorava o estilo do campo.
- **Notch e barra de gestos**: barra inferior, menu lateral e conteúdo respeitam as áreas
  seguras, inclusive com o iPhone deitado.
- **Cronômetro**:
  - toca com a **chave de silencioso ligada** (iOS 17+), porque o Web Audio vai para a
    sessão de reprodução;
  - na volta ao app, o áudio suspenso pelo iOS é retomado;
  - a **janela flutuante** usa a API do Safari (`webkitSetPresentationMode`) e o pedido sai
    direto do toque no botão — o iPhone recusa o que vem depois de uma espera;
  - a **tela acesa** (Wake Lock, iOS 16.4+) é pedida de novo quando se volta ao app.
- **Copiar link** de convite funciona também onde o `navigator.clipboard` não existe.

Limites do iOS que não dependem do app:

- O app instalado tem **armazenamento próprio**: quem já estava logado no Safari entra
  de novo uma vez no app da Tela de Início.
- Link de convite aberto pelo WhatsApp **abre no Safari**, não no app instalado (o iOS
  não entrega links a web apps). O fluxo funciona igual no Safari.
- Com o app em segundo plano o iOS congela a página: o cronômetro **continua certo na
  volta** (conta pelo relógio, não por ticks), mas os bipes do intervalo em que ele esteve
  fora não tocam. A janela flutuante é o jeito de acompanhar com outro app aberto.
- Publicar na **App Store** exigiria empacotar o app (Capacitor) e compilar num Mac com
  Xcode e conta de desenvolvedor Apple.

## 5. Primeiro acesso

1. Clique em **Cadastre-se**. O cadastro pede só nome, e-mail e senha — **telefone é opcional**.
2. O **primeiro usuário criado no sistema vira ADM**: é o gestor do aplicativo
   (regra no trigger `handle_new_user`). **Todos os cadastros seguintes nascem como Aluno.**
3. Como ADM, crie a academia em **Academias → Nova academia** (a filial **Matriz** vem junto)
   e em **Integrantes** promova o dono da academia a **Mestre**.
4. O Mestre cadastra filiais, turmas e horários, e gerencia os perfis da própria academia.
5. Em **Convites → Novo link** sai o link de entrada da academia (veja abaixo).

### Como o convite funciona

Cada academia gera **links de convite** (tela **Convites**), que podem ser ativados,
inativados ou excluídos, com validade e limite de usos opcionais.

1. A academia cria um link e compartilha: `https://.../entrar/<token>`.
2. Quem abre se cadastra (se ainda não tiver conta) e clica em **Solicitar participação** —
   ninguém entra direto.
3. O mestre ou professor vê o pedido em **Convites → Solicitações** e **aprova ou recusa**,
   individualmente ou em lote.
4. Aprovado, o usuário é vinculado à academia com o perfil do link; a filial do link vira a
   sugestão inicial.
5. **O aluno escolhe em Meu perfil a unidade onde treina principalmente** — e pode treinar
   em qualquer outra filial da academia, registrando presença normalmente pelo Check-in.

As funções envolvidas: `convite_link_info()`, `solicitar_participacao()`,
`decidir_solicitacoes()` (aceita lista de ids) e `definir_filial_principal()`.

**O endereço do link** vem de `VITE_APP_URL` no `.env` — o endereço público do app.
Sem ela, o link sai com o endereço de onde foi gerado: em desenvolvimento,
`http://localhost:5173`, que **só abre no computador que gerou**. A tela Convites avisa
quando isso acontece. Para testar no celular da mesma rede, use o endereço "Network" que o
`npm run dev` mostra (o Vite escuta na rede local).

- Quem abre o link sem conta cai no **cadastro**, já com o nome da academia do convite
  (`convite_link_info` é liberada ao visitante; solicitar exige login).
- Depois de criar, o link aparece numa janela com **Copiar**, **Enviar pelo WhatsApp** e
  **Abrir**. Se o navegador bloquear a cópia (app aberto por `http://` fora do localhost),
  o link fica selecionável na janela — o app não diz "copiado" sem ter copiado.
- O **professor** gera link só para a unidade em que dá aula: a regra do banco exige.
- Quem já é membro ativo e abre o link não abre pedido nem gasta um uso.

### Promover o ADM manualmente

Se precisar dar ADM a alguém já cadastrado (ou se o primeiro usuário não foi o gestor),
rode no SQL Editor:

```sql
update public.profiles set role = 'ADM' where email = 'gestor@exemplo.com';
```

Pelo app, só um ADM concede ADM — a policy e o trigger `tg_protege_profile` barram
qualquer outra tentativa.

---

## A academia é o topo da cadeia

Filiais, horários, técnicas e planejamento pertencem a uma academia. O app trabalha sempre
sobre **uma academia selecionada** (`src/lib/academia.jsx`), escolhida no seletor da barra
superior e lembrada em `localStorage`.

**Onde se escolhe:** na tela **Academias**, no *toggle* de cada card ("Carregar esta
academia"). Só uma fica ativa por vez, e o card ativo aparece destacado. O seletor da barra
superior faz a troca rápida sem sair da tela.

- **Uma academia só:** ela é o contexto automaticamente, o seletor não aparece e a barra
  mostra apenas o nome.
- **Mais de uma:** o app **não escolhe por você**. Enquanto nada estiver carregado, as
  telas de configuração mandam escolher em vez de listar — escolher sozinho significaria
  exibir dados de uma academia que você não pediu e, pior, gravar cadastros nela sem que
  você perceba. Feita a escolha, ela fica lembrada.

Criar uma academia já a deixa carregada: é o que se quer fazer em seguida.

Isso não é só organização: **a seleção vira filtro no servidor** (`.eq('academia_id', …)`)
e **cascateia por tudo**. É o que impede uma consulta de crescer junto com o tamanho do
sistema. Trocar a academia recarrega:

| Tela | O que passa a ser da academia carregada |
|---|---|
| Painel | totais, agenda de hoje, avisos e últimos alunos (`dashboard_resumo(p_academia)`) |
| Filiais | unidades e a equipe oferecida como responsável |
| Horários | grade e professores |
| Técnicas | acervo |
| Planejamento | planos, horários, unidades e técnicas |
| Alunos | lista, busca e os totais dos cartões |
| Integrantes | pessoas da academia — mais quem ainda não tem vínculo |
| Convites | links, solicitações e a unidade sugerida |
| Financeiro | mensalidades, contratos e planos das unidades dela |

Mensalidades e contratos pertencem a uma **filial**, não à academia: nesses dois o recorte
vem em dois passos — primeiro as unidades da academia, depois o financeiro delas.

**Os cadastros também respeitam**: criar técnica, planejamento, filial, link de convite ou
plano financeiro grava na academia carregada, nunca na do perfil.

O que **não** segue o seletor, de propósito: Check-in e Meu perfil são do próprio usuário,
e o Mapa é público.

### Desempenho

Três decisões sustentam a escala (30 mil usuários, milhões de presenças):

1. **Nenhuma policy de escrita usa `FOR ALL`.** No PostgreSQL o `USING` de uma policy
   `FOR ALL` também vale no `SELECT` — e essas policies chamam funções por linha
   (`pode_lancar_presenca(filial_id)` e afins, que consultam `profiles`/`filiais`/`membros`).
   Um `select` em `presencas` executaria isso milhões de vezes. Separadas em
   INSERT/UPDATE/DELETE, a leitura paga só a policy de SELECT, que compara colunas contra
   conjuntos calculados **uma vez por consulta** (`filial_id in (select minhas_filiais())`
   vira InitPlan).
2. **Rolagem infinita com busca no servidor** (`src/lib/lista.js`). Alunos e Integrantes
   carregam 40 linhas por vez via `range()`; um `IntersectionObserver` numa sentinela
   busca a próxima página 300px antes do fim. A **busca e os filtros voltaram para o
   servidor** (com debounce de 350ms): procurar alguém não depende de essa pessoa já ter
   sido carregada, e o custo por consulta não cresce com a base. Importa especialmente em
   `vw_alunos`, que calcula presenças e pendências **por linha**.

   Duas consequências de projeto: cada requisição carrega um número de geração, e
   respostas atrasadas de uma busca anterior são descartadas em vez de sobrescrever a
   lista; e os **cartões de total usam consultas `count` próprias**, porque somar a página
   carregada daria um número errado.
3. **Índices para os caminhos reais**: `profiles (academia_id, role, lower(nome))` para as
   listas de gestão e `presencas (aluno_id, checkin_em desc) where presente` para os
   totais da `vw_alunos`.

Ponto de atenção: a busca usa `ilike '%termo%'`, que não aproveita índice de texto. O
recorte por academia segura o custo hoje; numa academia com dezenas de milhares de alunos,
o passo seguinte é um índice trigram (`pg_trgm`) sobre `nome`.

## A mesma pessoa em várias academias

O papel **não é global**: alguém pode ser aluno numa academia, professor em outra e dono de
rede numa terceira. Quem responde "qual é o meu papel aqui" é a tabela
**`academia_membros`** (academia × pessoa × papel × unidade), e é ela que define de quais
academias a pessoa participa.

- `profiles.role` mudou de sentido: agora é o papel do **sistema** (só ADM importa) e o
  padrão de quem ainda não tem vínculo. `profiles.academia_id` virou a última academia usada.
- `meu_papel(academia)` é a função central. O ADM do sistema é ADM em qualquer academia;
  quem criou a academia é `MESTRE_ADM` nela mesmo sem linha na tabela.
- Todas as permissões passaram a derivar dela: `pode_gerir_academia`, `pode_gerir_filial`,
  `pode_lancar_presenca`, `pode_planejar`, `pode_gerir_tecnicas`, `pode_graduar`.
- Na tela, `useAcademia()` expõe `papel` e um `pode()` avaliado com ele. O menu lateral, o
  rótulo do usuário e os botões seguem o papel **na academia carregada**.

**O Mestre ADM gerencia o perfil de quem participa da academia dele**: em *Integrantes*, quem
entrou como aluno pode ser promovido a instrutor, professor ou mestre — e a mudança vale
**só naquela academia**. O trigger `tg_protege_membro` põe os limites: ninguém concede ADM
por ali, só o dono da rede concede Mestre ADM, e o professor pode vincular alunos mas não
promover.

A migração converte o modelo antigo sozinha: o vínculo único de `profiles`, os vínculos de
filial em `membros` e o `dono_id` de cada academia viram linhas de `academia_membros`.

### Usuários do sistema (`/sistema/usuarios`)

A única tela **fora** do recorte por academia, e por isso exclusiva do **ADM**: lista todas
as contas do aplicativo, com as academias de que cada pessoa participa e o papel em cada
uma. É onde se concede o perfil **ADM** e se bloqueia uma conta.

A divisão é proposital: aqui se mexe na **conta** (papel de sistema, situação); o papel
*dentro* de uma academia continua em **Integrantes**, com a academia carregada.

A view `vw_usuarios_sistema` não tem cláusula de permissão própria — com `security_invoker`,
é a RLS de `profiles` que decide: o ADM vê todos, os demais só quem compartilha academia com
eles. A rota é protegida, mas o banco não depende disso.

## Perfis e permissões

Hierarquia:

```
ADM          gestor do sistema, acesso global a tudo
MESTRE_ADM   dono de rede: cria as próprias academias e administra todas elas
MESTRE       dirige uma academia (filiais, graduações, equipe)
PROFESSOR    grade de horários, alunos e graduação até faixa marrom
INSTRUTOR    consulta e acompanha os treinos
ALUNO        própria grade, check-in, graduação e mensalidades
```

O perfil **ADM é exclusivo do gestor do sistema**. Ninguém se cadastra como ADM e nenhum
outro perfil consegue concedê-lo. Quem **cria uma academia** vira `MESTRE_ADM`
automaticamente (trigger `tg_academia_pos_insert`) e passa a mandar em todas as academias
onde é `dono_id`.

### Dependentes: o filho treina, o pai administra

Quem inscreve a criança é o responsável — e ele **não precisa treinar**. O dependente é um
**perfil como outro qualquer, sem conta de acesso**: tem faixa, presença, extrato de tempo e
mensalidade, porque tudo no sistema é chaveado por `profiles.id`. Uma tabela paralela de
"dependentes" obrigaria a duplicar cada uma dessas partes.

Para isso, duas mudanças em `profiles` (seção 03.1.2):

- `responsavel_id` aponta para quem administra o perfil. Preenchido = dependente.
- A FK de `profiles.id` para `auth.users` **caiu**, e `id` ganhou default próprio — o
  dependente não tem login. No lugar da FK entrou o trigger `on_auth_user_deleted`, que
  preserva o comportamento antigo: apagou a conta, apagou o perfil (e os dependentes dele,
  por cascade).

Agir em nome de outra pessoa passa por `posso_agir_por(perfil)` — verdadeiro para você mesmo
e para seus dependentes. É o que autoriza `fazer_checkin(horario, data, **aluno**)`,
`cancelar_checkin` e `solicitar_participacao(token, mensagem, **aluno**)`. Nas policies de
leitura o teste é `aluno_id in (select meus_dependentes())`, e não uma chamada por linha:
`setof uuid` vira InitPlan, avaliado uma vez por consulta.

Na interface: **Meu perfil → Meus dependentes** cadastra, edita e **troca a foto**; o **link
de convite** pergunta para quem é a inscrição; o **Check-in** tem um seletor de pessoa quando
há dependentes; e o **Financeiro**, sem academia carregada, mostra as cobranças da própria
pessoa e as de quem ela responde.

A pasta do avatar no Storage é o **id do perfil**, não o da conta — comparar com `auth.uid()`
bastava enquanto todo perfil tinha login. Quem decide agora é
`pode_gerir_pasta_avatar(pasta)`: a própria pessoa, ou quem responde por ela.

**Cada dependente é um aluno, e a conta é dele.** A presença é gravada com o `aluno_id` do
dependente e o extrato de tempo também; quem apertou o botão fica apenas em
`registrado_por`, sem entrar na contagem de ninguém. Para a academia, ele conta como mais um
aluno — tem vínculo próprio em `academia_membros` e aparece na lista de Alunos como qualquer
outro praticante. O responsável acompanha a mesma contabilização em **Meus dependentes →
ficha**: tempo de treino por técnica, histórico de graduação e frequência.

> **Limite conhecido:** se o dependente crescer e criar a própria conta, ela nasce como um
> perfil novo — o histórico não migra sozinho.

### Treinar em mais de uma academia

O vínculo já era N:N (`academia_membros`), mas o **check-in** olhava só a academia padrão do
perfil — quem treina em duas via a grade de uma. Agora quem responde é
`academias_do_aluno(pessoa)`: todas as academias em que ela participa, e não o campo de
contexto. Vale para o `fazer_checkin` e para `meus_treinos_abertos`, que passou a devolver a
academia de cada treino — sem isso, dois treinos das 19h em unidades homônimas seriam
indistinguíveis. A tela de Check-in só mostra o nome da academia quando há mais de uma.

O mesmo vale para dependentes: cada filho pode treinar numa academia diferente, e a lista em
**Meus dependentes** mostra uma etiqueta por vínculo — não a academia padrão do perfil.

### Vitrine de academias (pública)

`/vitrine` é o catálogo público de unidades, aberto a qualquer pessoa, logada ou não. As
unidades aparecem **agrupadas pela academia principal**, e cada academia tem a sua página
em `/vitrine/:slug` — um link que ela mesma pode divulgar. Busca sem acento (academia,
unidade, bairro, cidade), filtro por cidade e por tipo de treino (Kimono, No-Gi, turma
feminina). O detalhe de cada unidade traz endereço, contato, "agendar aula experimental"
pelo WhatsApp, rota e a **grade semanal**.

- **Quem aparece** segue a mesma regra do mapa, num lugar só: academia e unidade ativas e
  `no_mapa` ligado (em Filiais, "Mostrar esta unidade na vitrine e no mapa públicos"). A
  vitrine não publica nada que o dono não tenha aceitado publicar. A diferença para o mapa
  é que ela **não exige coordenadas** — unidade sem geocodificação não tem pino, mas tem
  lugar na lista.
- **Nada de pessoas.** `vitrine_filiais()` e `vitrine_grade()` são `security definer`,
  liberadas ao `anon`, e devolvem só o que a academia poria na porta. A grade sai **sem
  nome de professor**: é dado de pessoa, não da academia.
- `vitrine_grade` repete o filtro da vitrine. Sem isso, quem soubesse o id de uma unidade
  fora da vitrine leria a grade dela mesmo assim.
- O site da academia é digitado por ela e vira link numa página pública: só sai
  `http(s)`. Um `javascript:` no cadastro seria código rodando no navegador de qualquer
  visitante.
- "Ver no mapa" abre `/mapa?filial=<id>` — o mapa agora aceita esse parâmetro e abre já na
  unidade, com o cartão dela aberto.

### Aula experimental

A academia decide **horário por horário** o que aceita aula experimental: é o switch
"Aceita aula experimental" em Horários (`horarios.aceita_experimental`). Ele **nasce
desligado** — nem todo treino serve para quem nunca pisou no tatame (competição, avançado).

Na vitrine e no mapa, o botão "Agendar aula experimental" só aparece para unidade com ao
menos um horário aberto. O visitante escolhe **entre esses horários o que combina com a
rotina dele**, depois uma das próximas datas daquele treino, e deixa nome, WhatsApp, e-mail
(opcional), experiência e uma mensagem. O consentimento de contato é obrigatório e fica
gravado com a data (`consentimento_em`, LGPD).

- **Ninguém insere direto** em `aulas_experimentais`: não há policy de INSERT. O único
  caminho é `agendar_aula_experimental()`, liberada ao `anon` e `security definer`, que
  valida tudo de novo — horário ativo e aberto para experimental, unidade na vitrine, data
  no dia da semana certo e dentro de 30 dias, treino de hoje ainda não começado, nome,
  telefone com DDD e e-mail.
- **Freios contra abuso**, porque o formulário é aberto: o mesmo telefone não pede o mesmo
  treino duas vezes (índice único parcial sobre os dígitos do telefone), não tem mais de 3
  pedidos em aberto, e um treino recebe no máximo 20 pedidos por dia. Se aparecer spam de
  verdade, o próximo passo é um captcha na frente da função.
- **"Hoje" é o de Brasília**, não o do servidor em UTC — às 22h aqui o servidor já está no
  dia seguinte. No navegador, a data vai montada pelos campos locais, nunca por
  `toISOString()`, pelo mesmo motivo.
- Hora e tipo do treino são **copiados** para o pedido: se a grade mudar, o pedido continua
  dizendo o que foi prometido à pessoa.

A equipe trata os pedidos em **Aulas experimentais**: agrupados por dia ("quem vem
hoje?"), com WhatsApp já escrito conforme a situação (confirmar, lembrar, remarcar),
Confirmar → Veio / Não veio, e Cancelar. Quem tratou e quando fica registrado por trigger.
Ler e tratar é da equipe (`filiais_da_equipe()`, do instrutor à direção); **excluir** apaga
os dados de contato de vez e é da direção — é o que atende a um pedido de remoção.

### O que o aluno enxerga

O aluno tem **Painel, Check-in, Cronômetro, Meu perfil e Mapa**. Horários, Técnicas e
Financeiro são telas de gestão e saíram do perfil dele. O que ele precisava delas já chega
pronto: a grade da unidade e as próprias mensalidades no Painel, os treinos abertos no
Check-in. O INSTRUTOR também deixou de ver o Financeiro — ele nunca esteve em
`verFinanceiro`; só aparecia porque o item de menu não tinha restrição nenhuma.

Três camadas, e esconder do menu é a menos importante:

1. **Menu e rota pela mesma regra.** `quemPode(acao)` (em `constants.js`) devolve a lista
   da matriz de permissões, e tanto o `NAV` quanto a rota usam ela. Antes eram listas
   copiadas à mão.
2. **A rota decide pelo papel da ACADEMIA.** `Protegida` olhava `profiles.role` e o menu
   olhava o papel no vínculo; os dois discordavam. Quem a direção promove a professor
   continua com `profiles.role = 'ALUNO'` (a promoção vive em `academia_membros`) e dava
   de cara com "acesso restrito" ao clicar num item que o próprio menu mostrava.
3. **O banco é que fecha de verdade.** `mensalidades_select` e `contratos_select` liberavam
   `filial_id in minhas_filiais()` — e `minhas_filiais()` inclui as filiais onde a pessoa é
   só aluna. Um aluno abrindo o Financeiro via as mensalidades **de todos os colegas**.
   Agora quem lê por filial é `filiais_do_financeiro()`: direção, professor, responsável da
   unidade e ADM. O aluno segue lendo as próprias linhas e as dos dependentes, por
   `aluno_id`. O mesmo vale para `receita_mes` e `inadimplentes` em `dashboard_resumo`:
   a função é `security definer`, passa por cima da RLS, e sem a troca qualquer aluno
   leria o faturamento da academia chamando a RPC direto.

### Cronômetro de treino

Rounds, descanso e a contagem de 3 segundos com bipe. Três decisões sustentam a tela
(`src/pages/Cronometro.jsx`):

1. **O tempo vem do relógio, não da soma de ticks.** Guardamos o instante do fim da fase e
   perguntamos quanto falta. Subtrair 100 ms por intervalo acumula erro e para de contar
   quando o navegador adormece a aba.
2. **O som é agendado, não tocado no tique.** Em aba de segundo plano o navegador estrangula
   timers para cerca de um por segundo — os três bipes sairiam tortos ou nem sairiam. Ao
   entrar numa fase, todos os sons dela já são marcados no relógio do Web Audio, que roda no
   thread de áudio e ignora esse estrangulamento. Pausar cancela os osciladores pendentes;
   continuar reagenda só o que sobrou. Os tons são gerados na hora: um arquivo de áudio
   precisaria de rede na primeira vez, e o treino acontece offline.
3. **O gongo é sintetizado, não um tom grave.** Metal batido tem parciais que não são
   múltiplos exatos do fundamental — é isso que separa um gongo de uma nota — e um
   decaimento desigual, com as agudas morrendo primeiro. São cinco parciais em razões
   inarmônicas, levemente desafinados entre si (o batimento é o "cantar" do metal), mais um
   estalo curto de ruído filtrado, que é a baqueta tocando o disco. O encerramento do treino
   são três badaladas.
4. **A contagem de 3 segundos não rouba tempo do descanso** — ela são os três últimos
   segundos do próprio descanso. Sem descanso configurado, entra uma preparação de 3 s, para
   que todo round comece contado.

A **janela flutuante** é Picture-in-Picture por canvas + vídeo, não a janela de documento
(`documentPictureInPicture`): esta só existe em Chrome e Edge recentes, enquanto o vídeo em
PiP funciona também no Safari, inclusive no iPhone — que é onde o cronômetro vai parar, na
beira do tatame. O canvas é a única fonte da imagem: o mesmo desenho a cada tique. Ele e o
`<video>` ficam fora de vista **por posição**, nunca com `display: none`, senão o navegador
para de pintar e a janelinha nasce preta. A tela fica acesa por Wake Lock enquanto conta.

Ela tenta abrir **sozinha** quando a aba sai de vista: o vídeo já vai tocando desde a largada
(PiP exige mídia ativa), o elemento leva `autoPictureInPicture`, e há um pedido no
`visibilitychange`/`blur`. Onde o navegador exige gesto do usuário, esse pedido é recusado em
silêncio e o botão resolve num toque — por isso ele continua na tela.

A regra do gesto explica outra coisa: `prepararVideo` é chamado assim que o treino começa, e
não no momento em que a aba some. Pedir PiP com o vídeo parado falha sempre.

### A presença é do aluno até alguém conferir

O check-in é do próprio aluno, e enquanto ninguém conferiu ele pode desfazer — errou o
treino, marcou pelo dependente errado. A **aprovação fecha o registro**: `presencas` ganhou
`aprovada_em` / `aprovada_por`, e a partir daí a presença sai das mãos de quem marcou.

- `cancelar_checkin` recusa desfazer o que já foi aprovado, e `fazer_checkin` não reescreve
  `checkin_em` nem `registrado_por` de uma presença aprovada.
- A policy `presencas_delete` exige `aprovada_em is null` para o aluno e o responsável;
  depois disso, quem exclui é `pode_aprovar_presenca` — **do professor para cima**. É de
  propósito mais estreito que `pode_lancar_presenca`: o instrutor ajuda na aula e lança
  presença, mas não desfaz o que já foi conferido.
- `aprovar_presencas(ids, aprovar)` aprova em lote, verificando a permissão unidade por
  unidade (uma lista pode misturar filiais). Com `aprovar = false`, devolve para pendente.
- A tela **Presenças** agrupa por AULA, que é como a conferência acontece de verdade: o
  professor olha a turma das 19h inteira, não um aluno solto.

O tempo de treino continua sendo apurado no check-in, não na aprovação: uma presença que o
professor nunca conferir não some do histórico do aluno. Quem tira o tempo do histórico é a
exclusão da presença, que apaga o extrato junto.

### Ninguém treina em dois lugares ao mesmo tempo

No mesmo dia o aluno marca quantos treinos quiser — de manhã e à noite, em unidades e até em
academias diferentes. O que não existe é presença em horários que **se sobrepõem**.

A verificação é por intervalo (`overlaps`), não por hora de início: 19h–20h e 19h30–20h30 são
horários diferentes e ainda assim impossíveis; 19h–20h e 20h–21h passam, porque `overlaps`
não conta o instante final como sobreposição. Mora no trigger `presenca_sem_choque`, e não
dentro do check-in, para valer em todo caminho de gravação — o aluno pelo aplicativo, a
equipe corrigindo, uma carga manual. Na tela de check-in a regra aparece **antes** do clique:
`meus_treinos_abertos` devolve `conflito`, e o botão do treino que choca já vem desabilitado.

### A unidade do aluno é a direção que define

Antes o próprio aluno escolhia a filial em que treinava. Isso é decisão de organização da
academia: quem lota alguém numa unidade é a **direção** (ADM, Mestre ADM, Mestre), pela tela
de **Alunos** ou de **Integrantes**.

- `academia_membros_update` deixou de aceitar `user_id = auth.uid()`.
- `tg_protege_profile` reverte a troca de `filial_id` feita por quem não gere aquela filial.
- A função `definir_filial_principal` **saiu**: quem grava é a tela, direto no vínculo, e o
  trigger `membro_espelha_filial` mantém `profiles.filial_id` (o contexto padrão, usado por
  `minha_filial()`) de acordo — a direção não pode escrever em `profiles`, que é dado pessoal.
- Em **Meu perfil**, "Minha unidade" virou informativo: mostra onde a pessoa está lotada e
  lembra que ela pode treinar nas outras unidades normalmente.
- Em **Alunos**, a lotação tem aba própria (**Filial**), com a lista das unidades ativas da
  academia. Ela grava no vínculo (`academia_membros`), como a Situação.

Três armadilhas que essa mudança expôs, e como ficaram resolvidas:

1. **UPDATE recusado pela RLS volta sem erro e sem linha.** A tela dizia "salvo" e nada tinha
   mudado. Agora `Alunos` e `Integrantes` pedem a linha de volta (`.select()`) e tratam
   "nenhuma linha" como o que é: recusa de permissão, com mensagem dizendo de quem é a
   atribuição. Vale como regra para qualquer UPDATE novo neste código.
2. **O contexto do aplicativo é carregado uma vez, na entrada.** `profile` e a lista de
   academias não se atualizam sozinhos, então a unidade nova só apareceria no próximo login.
   `Meu perfil → Minha unidade` passou a ler o vínculo direto do banco a cada visita, e a
   tela de Alunos recarrega o contexto quando quem foi alterado é o próprio usuário.
3. **Tirar a lotação** (Sem unidade) não limpava `profiles.filial_id`. O trigger agora limpa
   — mas só se o perfil apontava para aquela unidade, senão quem participa de duas academias
   perderia a unidade de uma ao esvaziar a outra.

### Enter não salva

Dentro de um `<form>`, o Enter num campo de texto dispara o submit implícito do HTML — e um
formulário de vários campos acaba salvo pela metade porque o dedo escorregou. O guarda vive
no componente `Input` (`src/components/ui.jsx`), por onde passa todo campo do aplicativo, e
os botões `<button type="submit" hidden />` que existiam só para habilitar esse atalho foram
removidos. A exceção declarada é a tela de entrar, onde os campos passam `enviaComEnter` —
num login, o Enter é o que todo mundo espera.

### Dados pessoais são de quem os tem

Nome, telefone, CPF, nascimento, foto e contato de emergência **só a própria pessoa altera**
(ou o responsável, no caso do dependente). A direção da academia **não edita o cadastro de
ninguém**: o que ela gerencia é o **vínculo** — papel, situação e unidade — que vive em
`academia_membros`, com policy própria. O ADM do sistema continua podendo bloquear uma conta,
porque isso é atribuição dele.

Na tela de Alunos, portanto, nome e telefone aparecem apenas para leitura, e o botão salva a
**situação**. A regra é garantida pela RLS (`profiles_update`), não pela tela.

E **ler** também tem limite. A RLS é por linha: ela decide se eu enxergo você, não *quanto*
de você. Por isso `profiles` tem uma segunda camada, de **privilégio de coluna** (seção 10 do
schema): `cpf`, `data_nascimento`, `peso_kg`, `altura_cm`, `contato_emergencia` e
`observacoes` **não saem por consulta nenhuma à API** — nem para o próprio dono. Elas passam
por duas funções, e só:

| Função | Quem usa | O que devolve |
|---|---|---|
| `meu_perfil()` | o próprio titular (e o responsável, pelo dependente) | o cadastro inteiro, com academia, unidade e consentimentos |
| `ficha_sensivel(pessoa)` | a equipe da academia | saúde e contato de emergência — **e registra o acesso** |

Consequência prática: `select('*')` em `profiles` passou a falhar, de propósito. Quem precisa
do próprio cadastro chama `meu_perfil()` (é o que `src/lib/auth.jsx` faz).

E a linha inteira ficou mais fechada: antes, *compartilhar academia* bastava para ler o
cadastro de alguém — qualquer aluno podia pedir à API a lista de colegas com telefone e
e-mail. Agora `profiles_select` libera quatro caminhos: você mesmo, os seus dependentes, a
**equipe** lendo quem treina na academia dela, e qualquer integrante lendo a **equipe** (é o
que faz o nome do professor continuar aparecendo na grade, no aviso e no feedback).
**Aluno não lê aluno.**

> **Treinar não é um papel.** O papel diz o que a pessoa *administra*, não se ela sobe no
> tatame. O dono da academia, o mestre e o professor também são graduados — normalmente
> pelo mestre deles, de fora — e por isso `vw_alunos` **não filtra por `role`**: ela lista
> todo mundo com vínculo ativo na academia, com a coluna `role` junto. A tela de **Alunos**
> mostra o papel ao lado do nome e tem o filtro *Todos que treinam / Só alunos / Só a
> equipe*. Antes disso, um dono de academia faixa-roxa não existia como praticante: ficava
> sem histórico de faixa e sem apuração de tempo de treino. Cada um também acompanha o
> próprio histórico em **Meu perfil → Minha graduação**, qualquer que seja o perfil.

| Ação | ADM | Mestre ADM | Mestre | Professor | Instrutor | Aluno |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| Conceder o perfil ADM | ✅ | — | — | — | — | — |
| Mover usuário entre academias | ✅ | — | — | — | — | — |
| **Criar academias** | ✅ | ✅ | — | — | — | — |
| Promover perfis da academia | ✅ | ✅ | ✅ | — | — | — |
| Criar / editar filiais | ✅ | ✅ | ✅ | — | — | — |
| Gerenciar equipe | ✅ | ✅ | ✅ | — | — | — |
| Criar e editar horários | ✅ | ✅ | ✅ | ✅ | — | — |
| Conceder graduação | ✅ | ✅ | ✅ | ✅¹ | — | — |
| Planos e contratos | ✅ | ✅ | ✅ | — | — | — |
| Marcar a própria presença (check-in) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Ver o próprio painel, a grade e as cobranças | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

¹ Professor gradua até faixa marrom; faixa preta, coral e vermelha só ADM ou Mestre
(regra aplicada também na policy `graduacoes_insert`, no banco).

As permissões existem em dois lugares: no front (`src/lib/constants.js`, para esconder
o que o usuário não pode fazer) e no banco (RLS), que é a barreira que vale.

### Segurança das views

`vw_alunos`, `vw_horarios`, `vw_filiais` e `vw_academias` são criadas com
**`security_invoker = on`**. Sem isso, uma view no Postgres roda com os privilégios do
**dono** e passa por cima da RLS das tabelas base — qualquer usuário autenticado
enxergaria os alunos e o financeiro de todas as academias. Com `security_invoker`, a
consulta é avaliada com o usuário que está pedindo e as policies de
`profiles`/`academias`/`filiais`/`turmas` valem também dentro da view.

Requer **PostgreSQL 15+**; o schema falha com mensagem explícita em versões anteriores,
em vez de criar views inseguras em silêncio.

Nos grants, o papel `anon` não recebe nada — nem tabelas, nem views, nem funções. Como o
Postgres concede `EXECUTE` a `PUBLIC` por padrão em toda função criada, o schema revoga
isso explicitamente e devolve só a `authenticated` e `service_role`.

**Uma exceção deliberada:** `public.mapa_filiais()` recebe `EXECUTE` para `anon`, porque
alimenta o mapa público. Ela é `SECURITY DEFINER` e devolve apenas dados de vitrine —
nome da academia e da unidade, endereço, telefone, horário de funcionamento e
coordenadas — das filiais **ativas** que foram marcadas com `no_mapa`. Nada de alunos,
equipe ou financeiro passa por ali.

## LGPD

O sistema guarda dado de pessoa física — inclusive de **criança** e inclusive de **saúde**.
A adequação à Lei 13.709/2018 vive na **seção 12 do `sql/schema.sql`**, que é autocontida:
tipos, tabelas, funções, triggers, RLS e grants no mesmo bloco.

### Antes de colocar no ar

Preencha `CONTROLADOR` em `src/lib/constants.js`: razão social, CNPJ, endereço, nome do
encarregado (DPO) e o e-mail por onde o titular exerce os direitos. **Nada disso o sistema
adivinha**, e a lei exige que o titular saiba a quem recorrer (arts. 9º e 41). Enquanto
estiver em branco, a página `/privacidade` mostra um aviso no lugar — visível, de propósito.

Suba `TERMOS_VERSAO` sempre que o texto mudar de um jeito que altere o que se faz com o
dado: o app volta a pedir o aceite de todo mundo, e o aceite antigo continua registrado
provando o que valia antes.

### O que foi implementado

| Exigência | Onde |
|---|---|
| Transparência (art. 9º) | página pública `/privacidade`, ligada no rodapé e no cadastro |
| Consentimento com prova (art. 8º §2) | tabela `consentimentos`: titular, quem aceitou, finalidade, **versão** e data |
| Aceite no cadastro | caixa desmarcada em `/login`; sem ela a conta não é criada |
| Aceite de quem já tinha conta | `TermosPopup`, que trava o app até o aceite da versão em vigor |
| Dado de saúde (art. 11) | trigger `tg_profiles_dado_sensivel`: o banco **recusa** gravar restrição sem autorização registrada, e limita o texto a 300 caracteres |
| Criança e adolescente (art. 14) | `salvar_dependente()` exige a autorização do responsável — saúde e imagem separadas — na mesma transação do cadastro |
| Necessidade (art. 6º III) | privilégio de coluna em `profiles` + `profiles_select` mais estreita |
| Registro das operações (art. 37) | tabela `acessos_dados`: toda leitura de ficha sensível de terceiro fica gravada |
| Acesso e portabilidade (art. 18, II e V) | `meus_dados()` → botão *Baixar meus dados*, JSON com tudo, inclusive dos dependentes |
| Revogação (art. 8º §5) e eliminação (art. 16) | `revogar_consentimento()` **apaga o dado junto** — observações de saúde, ou a foto (banco e Storage) |
| Exclusão da conta (art. 18, VI) | `excluir_minha_conta()`: anonimiza o perfil e os dependentes, encerra vínculos e remove o login |
| Retenção (art. 15) | `expurgar_dados_vencidos()`: aula experimental 12 meses, solicitação recusada 12 meses, registro de acesso 24 meses |
| Segurança (art. 46) | RLS, privilégio de coluna e o bucket `avatares` **fechado** |

Tudo o que o titular exerce está em **Meu perfil → Privacidade e dados**: baixar, ver quem
acessou, retirar autorizações e excluir a conta. Sem formulário e sem espera — é o ponto.

### A pergunta delimita a resposta

O campo de saúde chama-se **"Restrições para o treino"**, não "Observações", e cabe em **300
caracteres**. Não é detalhe de redação: campo largo e nome vago convidam diagnóstico, medicação
e histórico familiar — dado sensível a mais, com a mesma finalidade atendida. A finalidade é
conduzir o treino com segurança, então o que o sistema guarda é a *restrição*, não a *condição*:

> ❌ "Condromalácia patelar grau III, usa Celebra 200mg desde 2023"
> ✅ "Joelho direito — evitar quedas e pressão de joelho"

É o art. 6º III em forma de rótulo. O teto de 300 vive no trigger (mensagem legível, e só cobra
quando o texto muda: cadastro antigo mais longo não trava a edição do telefone da pessoa).

### O limite da exclusão

`excluir_minha_conta()` **anonimiza**, não apaga a linha. Apagar levaria junto mensalidade
recebida e lançamento de caixa, que a academia é obrigada a guardar (art. 16, I). Então nome,
e-mail, telefone, CPF, nascimento, peso, altura, contato de emergência, observações e foto
somem — do banco e do Storage —, os vínculos são encerrados e sobra uma casca sem pessoa
dentro sustentando o que é da contabilidade. Dono de academia não sai por aqui: a função
recusa e manda transferir ou excluir a academia primeiro, para não deixar alunos órfãos.

### Conferir depois de rodar o schema

Três consultas que confirmam que as travas entraram. Rode no SQL Editor:

```sql
-- 1) as seis colunas sensíveis NÃO podem aparecer aqui
select column_name
  from information_schema.column_privileges
 where grantee = 'authenticated' and table_name = 'profiles' and privilege_type = 'SELECT'
 order by 1;

-- 2) o bucket de avatares tem de estar fechado  →  public = false
select id, public from storage.buckets where id = 'avatares';

-- 3) a trava do dado de saúde tem de existir
select tgname from pg_trigger where tgname = 'profiles_dado_sensivel';
```

E um teste de ponta a ponta que vale mais que os três: entre com uma conta de **aluno** e
tente, pelo console do navegador,
`await supabase.from('profiles').select('cpf, observacoes')`. A resposta certa é erro de
permissão — não uma lista.

### Agendar o expurgo

Com `pg_cron` ligado no projeto:

```sql
select cron.schedule('expurgo-lgpd', '0 4 * * 0', $$select public.expurgar_dados_vencidos()$$);
```

Sem ele, o ADM roda pela tela **Sistema → Usuários**, no cartão *Retenção de dados*.

### O que continua sendo humano

Código não nomeia encarregado, não responde a titular e não comunica incidente à ANPD. O
sistema dá o lugar e a ferramenta; a operação é de quem opera.

## Avisos (`/avisos`)

A direção (ADM, Mestre ADM, Mestre) publica avisos na tela **Avisos**. Cada aviso tem:

- **título e mensagem**, **para quem** (todos, só alunos ou só a equipe) e **unidade**
  (todas ou uma);
- **por quanto tempo fica ativo**: início e fim, com atalhos (1 semana, 15 dias, 1 mês,
  3 meses) ou **sem prazo**;
- **repetição mensal** opcional: dentro do período, o aviso só aparece em alguns dias de
  cada mês — 1ª, 2ª, 3ª ou última semana, ou dias escolhidos. É o lembrete de vencimento da
  mensalidade (há um **modelo pronto** para isso);
- **destaque** (aparece primeiro) e **ligar/desligar** sem apagar.

**O pop-up**: enquanto o aviso está no ar, ele aparece por cima de qualquer tela para cada
integrante que ainda não confirmou — **sem botão de fechar**; só sai com **"Li e estou
ciente"**. Com mais de um aviso, vira **carrossel** (setas, bolinhas, arrastar com o dedo,
setas do teclado). O app confere ao abrir, ao trocar de tela, ao voltar para o app e a cada
5 minutos.

- No aviso **recorrente**, a confirmação vale para o **mês**: no mês seguinte o pop-up volta.
- O **responsável** recebe os avisos das academias dos dependentes (é quem paga a mensalidade).
- Quem escreveu não recebe o próprio pop-up.
- Em **Confirmações**, a direção vê quem já leu (no ciclo atual) e quantos faltam;
  editando, dá para **pedir nova confirmação a todos**.
- O **mural do Painel** mostra só os avisos no ar.

No banco: colunas novas em `avisos`, tabela `aviso_leituras` (uma confirmação por pessoa e
ciclo), `aviso_no_ar()`, `aviso_ciclo()` (hoje de Brasília), `meus_avisos_pendentes()`,
`confirmar_leitura_aviso()` e a view `vw_avisos`.

## Loja da academia (`/loja`)

A direção (ADM, Mestre ADM, Mestre) publica os produtos que a academia vende; **todo
integrante** vê a loja e **reserva** pelo app.

- **Produto**: nome, categoria (kimono, faixa, rash guard, vestuário, acessório, suplemento,
  outro), descrição, preço, **tamanhos** (atalhos: kimono adulto A0–A5,
  infantil M000–M4, roupas PP–XGG, ou outros), **estoque opcional**, até **4 fotos**
  (enquadradas num quadro **quadrado** — a foto de perfil é que usa o círculo; a primeira é a capa), destaque e
  "à venda" (tira da loja sem apagar).
- **Reserva**: o integrante escolhe tamanho e quantidade e deixa uma observação. **Não há
  pagamento online** — o pedido é uma reserva, e pagamento e retirada são combinados com a
  academia. Ele acompanha em **Meus pedidos** e pode cancelar enquanto está aguardando.
- **Pedidos** (direção): **Separar → Entregue**, marcar **Pago**, cancelar e falar com a
  pessoa pelo **WhatsApp** (mensagem pronta). Os cartões mostram os pedidos em aberto e
  quanto falta receber.
- **Estoque**: com número, cada pedido desconta e o cancelado devolve — no banco, com a
  linha do produto travada (`for update`), para dois pedidos não levarem a mesma última
  unidade. Vazio = sem controle.
- **Encomenda**: sem estoque (ou com menos do que a pessoa quer), o pedido **não é
  recusado** — vira **encomenda**. O botão passa a "Encomendar", o pedido aparece para a
  direção como "encomenda — providenciar", e a academia compra o produto e avisa quando
  chegar. Encomenda não mexe no estoque (nem ao cancelar).

No banco: tabelas `produtos` e `pedidos_loja` (nome e preço guardados no pedido),
`pedir_produto()`, `cancelar_pedido_loja()`, o trigger `tg_pedido_loja` e o bucket
`produtos` (`produtos/<academia_id>/…`, só a direção envia).

## Marketplace público (`/marketplace`)

Uma página **pública** (como a vitrine — qualquer pessoa vê, sem login) que junta duas coisas:

- **anúncios das pessoas**: qualquer usuário do app anuncia material que quer **vender ou
  doar** — kimono, faixa, rash guard, mochila… — com fotos (até 4, enquadradas), preço ou
  "doação", estado (novo, seminovo, usado), tamanho, cidade/UF e o **WhatsApp** de contato;
- **produtos das lojas das academias**: todo produto à venda com "Mostrar no marketplace
  público" ligado (o padrão; a direção desliga produto a produto). Esgotado não aparece.

Filtros por busca, tipo (à venda, doações, lojas), categoria e estado. O item abre com a
galeria e o botão **Falar pelo WhatsApp** (mensagem pronta) — **não há pagamento pelo app**;
a página lembra de combinar a entrega em local público.

- **Anunciar** exige conta (quem não entrou é levado ao login). Em **Meus anúncios**: editar,
  **pausar/reativar**, marcar como **vendido/doado** e excluir. Até **20 anúncios no ar** por
  pessoa.
- **Privacidade**: quem anuncia concorda, no formulário, que o WhatsApp e o **primeiro nome**
  apareçam. O visitante lê pela função `marketplace()` (liberada ao `anon`), que devolve só o
  que o item mostra — a tabela `anuncios` continua fechada, cada um vê só os próprios, e o
  ADM do sistema pode remover anúncio impróprio.

No banco: `anuncios`, `produtos.no_marketplace`, `marketplace()`, o trigger de limite e o
bucket `anuncios` (`anuncios/<user_id>/…`, cada um escreve só na própria pasta).

## Treino livre (`/treino-livre`)

Página **pública** (abre sem login, como a vitrine e o marketplace) onde as academias avisam que
o **tatame está aberto a visitantes** — o "open mat": quem treina em outra academia pode
aparecer para rolar.

- **Quem vê**: qualquer pessoa. Cada treino aparece pela **próxima data**, com filtros por busca
  (academia, bairro, cidade), cidade, kimono/no-gi e quando (hoje, próximos 7 dias, fim de
  semana). O detalhe mostra o endereço da unidade, **Como chegar**, o **WhatsApp** da academia
  (mensagem pronta) e um lembrete de etiqueta: confirme antes de ir, kimono limpo, unhas
  cortadas, regras da casa.
- **Quem publica**: a direção (ADM, Mestre ADM, Mestre) e o **professor** da academia
  (`publicarTreinoLivre`). Para eles a mesma página ganha **Publicar treino livre** e a aba
  **Da minha academia**: editar, despublicar/publicar, excluir e **repetir** numa data nova um
  treino que já passou.
- **A publicação**: unidade (o endereço é o dela), título, **uma vez** (num dia) ou **toda
  semana** (a partir de uma data, com "até" opcional), horário, kimono / no-gi / os dois,
  público (misto, feminino, masculino), faixa mínima, valor (vazio = gratuito), vagas e o
  WhatsApp de contato (vazio = o telefone da unidade).

No banco: tabela `treinos_livres` (fechada: cada integrante vê as da própria academia; só
direção e professor escrevem — `pode_publicar_treino_livre()`), o trigger `tg_treino_livre`
(a unidade tem de ser da academia; não se publica dia que já passou) e
`treinos_livres_publicos()`, liberada ao `anon`, que calcula a próxima data no fuso de São
Paulo e devolve só o que o cartaz mostraria — nada de quem publicou. Publicar é o opt-in: o
endereço da unidade aparece mesmo que ela não esteja na vitrine.

## Controle de mensalidades e dia de vencimento

**Financeiro → Controle de mensalidades** (a aba que abre primeiro para a direção) é a
grade de **alunos × meses do ano**:

- um clique no mês **marca como pago**; clicar num mês pago pede confirmação e **desmarca**;
- funciona **com ou sem contrato**: sem mensalidade no mês, ela nasce já paga — valor do
  contrato ativo; sem contrato, o **"Valor p/ aluno sem plano"** da barra; sem ele, o último
  cobrado. A **forma de pagamento** escolhida na barra vai junto;
- desmarcar devolve a mensalidade do contrato para **em aberto** (ou em atraso); a que
  nasceu só da marcação é apagada — não vira dívida que ninguém lançou;
- cores: **verde** pago, **amarelo** em aberto, **vermelho** em atraso, tracejado isento;
  meses anteriores à entrada do aluno ficam apagados;
- ano navegável, busca, filtro por unidade e por situação, total de pagos por aluno e
  quantos pagaram / quanto entrou em cada mês. Quem só consulta o financeiro (professor)
  vê a grade sem poder marcar.

**Dia de vencimento (data de corte)**: botão **"Vencimento: dia X"** no Financeiro. É por
academia, de 1 a 28 (29–31 não existem em todo mês). Passado esse dia, o mês sem pagamento
fica **em atraso**. Contratos novos e meses marcados já nascem com ele; marcando **"aplicar
também…"**, os contratos ativos e as mensalidades em aberto passam para o novo dia.

No banco: `academias.dia_vencimento`, `marcar_mensalidade()` e
`definir_vencimento_academia()` — as duas só para a direção (`pode_gerir_academia`).

## Trancar e encerrar matrícula

Em **Financeiro → Contratos**, cada matrícula ativa tem **Trancar** e **Encerrar**; a trancada
tem **Reativar** (só a direção).

- **Trancar** (o aluno pagou e precisou parar — lesão, viagem, trabalho): informa o início,
  a volta prevista (opcional) e o motivo. As mensalidades **em aberto** que venceriam a partir
  do início ficam **suspensas** (não são cobradas); os meses **já pagos** para o período viram
  **crédito**. O que venceu antes do início continua devido.
- **Reativar** (voltou): os créditos ocupam os **primeiros meses a partir da volta**, e as
  próximas mensalidades são geradas. Os meses em que a matrícula ficou trancada não são
  cobrados. A volta não pode ser no futuro — até lá, a matrícula fica trancada com a volta prevista.
- **Encerrar** (parou de treinar): data de saída e motivo. O que venceria depois da saída é
  cancelado; meses já pagos à frente continuam pagos (o app avisa quantos, para a devolução ser
  combinada). Opcionalmente, **inativa o aluno** na academia.
- No **controle de mensalidades**, os meses trancados aparecem com **cadeado** (não contam como
  atraso) e os meses depois da saída ficam apagados.

No banco: tabela `trancamentos` (o histórico dos períodos), `mensalidades.suspensa`,
`contratos.motivo_saida` e as funções `trancar_matricula()`, `reativar_matricula()` e
`encerrar_matricula()`.

## Foto de perfil

Ao escolher a foto (a própria ou a de um dependente), abre a janela **Ajustar foto**
(`src/components/AjustarFoto.jsx`) antes de salvar:

- **arrastar** para posicionar (mouse ou dedo) e **zoom** pelo controle, pelos botões, pela
  roda do mouse ou por **pinça** no celular; **Centralizar** e **Girar**; setas do teclado
  também movem;
- o **círculo** mostra o que o avatar vai exibir; a imagem nunca deixa buraco no quadro;
- o que sobe é um **JPEG quadrado de 512px** desenhado com a mesma geometria da tela — por
  isso a foto escolhida pode ter até **15 MB** (a do celular) e o arquivo salvo fica pequeno,
  bem abaixo do limite de 2 MB do bucket.

### O bucket `avatares` é fechado

Bucket público significa: quem tiver a URL vê a foto, para sempre, sem login e sem passar por
RLS. Em `produtos`, `anuncios` e `logos` é o desejado — são a vitrine. Em `avatares` não: ali
estão rostos, e entre eles os das **crianças** cadastradas como dependentes.

Então o bucket é privado, e a policy `avatares_leitura` libera o arquivo só a quem já poderia
ler aquele cadastro (`pode_ver_perfil()`). O app pede uma **URL assinada**, válida por uma
hora — `src/lib/fotos.js`, que guarda o que já assinou e junta num pedido só todas as fotos
de uma mesma tela. Quem renderiza continua escrevendo `<Avatar url={...} />`, igual a antes:
a troca acontece dentro do componente.

Para o dependente, a foto ainda depende da **autorização do responsável** (art. 14): sem ela
o banco recusa gravar a URL no cadastro.

## Mapa público (`/mapa`)

Leaflet + OpenStreetMap, sem chave de API. Abre sem login, com busca por academia,
cidade ou bairro.

**Cada pino é a logo da unidade** (na falta dela, a da academia e depois a do app).
Os selos têm 42px e se escondem uns aos outros em zoom de cidade, então o mapa usa
`leaflet.markercluster`: unidades coladas viram **um selo com a logo de uma delas e a
quantidade num círculo no canto inferior direito**, que se abre conforme você aproxima (`maxClusterRadius: 40` — metade do padrão, desagrupa
mais cedo). Unidades na mesma coordenada — o caso de endereços geocodificados no centro
da cidade — se espalham em leque ao clicar no grupo, em vez de ficarem empilhadas para
sempre.
Clicar no pino abre um cartão com o nome da academia e da unidade, endereço, telefone,
horário e três ações: **Como chegar** (Google Maps), **WhatsApp** e **Agendar aula
experimental** — as duas últimas abrem o WhatsApp da unidade, a segunda já com a
mensagem escrita. Sem telefone cadastrado, os botões ficam desabilitados.

A lista das unidades próximas fica em um **modal**, aberto pelo botão *"Unidades
próximas"* no canto do mapa (o mesmo botão oculta). Dentro dele estão a busca e a
**seleção de área** (5, 10, 25, 50, 100 km ou qualquer distância, padrão 25 km). Ela
define **o alcance do zoom**: o mapa enquadra exatamente esse raio em volta de você — não
há círculo desenhado — e a lista mostra as unidades dentro dele. Depende da localização
do navegador: sem permissão, fica desabilitada e todas as unidades aparecem. Quando a
área escolhida esconde unidades, o modal oferece ampliar para todas.

Para uma unidade aparecer no mapa ela precisa de **coordenadas**: no cadastro da filial,
o CEP preenche o endereço (ViaCEP) e o botão **"Atualizar localização"** converte esse
endereço em latitude/longitude (Nominatim) ali mesmo, mostrando o ponto e o nível de
precisão — **gravar é o "Salvar alterações"**, como qualquer outro campo. Ao salvar sem
ter clicado no botão, o ponto é gerado automaticamente. O switch *"Mostrar esta unidade
no mapa público"* controla a exibição.

`geocodificar()` (em `src/lib/format.js`) usa a **consulta estruturada** do Nominatim
(`street`/`city`/`state`/`postalcode`), que acerta o número do endereço; o texto livre
costuma cair no centro da cidade. Ela tenta do mais específico ao mais genérico, descarta
resultado fora do Brasil e devolve `precisao`: `exata` (número), `via` (rua) ou
`aproximada` (bairro/cidade) — nesse último caso a tela avisa em vez de fingir que o
ponto está certo.

---

## Estrutura

```
sql/schema.sql          schema completo do Postgres (rode inteiro)
index.html
public/
  logo-mark.png         símbolo (você salva aqui) — favicon, sidebar, splash
  logo.png              logo completa (você salva aqui) — tela de login
src/
  main.jsx              entrada, providers e tema
  App.jsx               rotas + guarda por perfil
  styles/global.css     design system (tokens, componentes, responsivo)
  lib/
    supabase.js         cliente + tradução de erros
    leaflet.js          Leaflet + window.L (o markercluster depende do global)
    auth.jsx            sessão, perfil (por meu_perfil), cadastro/login, aceite dos termos
    toast.jsx           notificações
    constants.js        perfis, faixas, matriz de permissões, CONTROLADOR e TERMOS_VERSAO
    fotos.js            URL assinada das fotos (o bucket `avatares` é fechado)
    format.js           formatadores pt-BR
    instalar.js         instalação do app (PWA): estado do botão suspenso e do menu
  components/
    ui.jsx              Button, Input, Modal, Card, Badge, Belt, Table…
    Layout.jsx          sidebar + topbar + bottom nav (mobile)
    InstalarApp.jsx     botão suspenso "Instalar o app" + passo a passo do iPhone
    Logo.jsx            exibe os PNGs do logo (fallback textual se faltarem)
    FotoPerfil.jsx      upload da foto para o bucket `avatares`
    TermosPopup.jsx     aceite da versão em vigor da política (trava o app até aceitar)
    PrivacidadeCard.jsx direitos do titular: baixar, ver acessos, revogar, excluir a conta
    MinhaUnidade.jsx    o aluno escolhe a filial onde treina principalmente
    LogoFilial.jsx      logo da filial → da academia → do app
    CampoLogo.jsx       upload da logo da unidade (bucket `logos`)
    ModalConvite.jsx    gera o código de convite
    ResgatarConvite.jsx resgata o código depois do cadastro
  pages/
    Auth.jsx            login e cadastro (sem confirmação de e-mail)
    Dashboard.jsx       painel (muda conforme o perfil)
    Academias.jsx       academias da rede
    Filiais.jsx         unidades
    Horarios.jsx        criação de horários em lote + grade da semana
    Tecnicas.jsx        acervo por etapa: aquecimento, técnica e sparring
    Planejamento.jsx    monta o treino e distribui o tempo dentro do horário
    Chamada.jsx         lista de presença por filial e horário
    Alunos.jsx          alunos, graduação, frequência, convites
    Usuarios.jsx        tela "Integrantes": quem participa da academia e com que perfil
    Convites.jsx        links de convite + aprovação das solicitações
    Entrar.jsx          página pública do link (/entrar/:token)
    Mapa.jsx            mapa PÚBLICO das unidades (/mapa, abre sem login)
    TreinoLivre.jsx     treino livre PÚBLICO (/treino-livre) + publicação pela academia
    Landing.jsx         página inicial pública que apresenta o app (/)
    Privacidade.jsx     política de privacidade e termos, PÚBLICA (/privacidade)
    Financeiro.jsx      planos, contratos e mensalidades
    Perfil.jsx          dados pessoais, senha, vínculo, permissões e privacidade
```

## Rotas públicas

Abrem sem login:

| Rota | O que é |
|---|---|
| `/` | Página inicial que apresenta o app (quando logado, vira o painel) |
| `/login` | Entrar ou criar conta |
| `/mapa` | Mapa das unidades |
| `/vitrine` | Vitrine de academias (e `/vitrine/:slug`, a página de cada uma) |
| `/marketplace` | Marketplace: anúncios das pessoas e produtos das lojas |
| `/treino-livre` | Onde tem treino livre (tatame aberto a visitantes) |
| `/privacidade` | Política de privacidade e termos de uso (precisa abrir **antes** do aceite) |
| `/entrar/:token` | Link de convite — pede login e retoma o convite depois |

Quem já está autenticado vê o painel em `/` e pode reabrir a apresentação em `/sobre`.

## Responsividade

- **Desktop (≥ 960px):** sidebar fixa + conteúdo.
- **Tablet / celular:** sidebar vira drawer, aparece uma bottom nav com os 5 destinos
  principais, e as tabelas viram cartões empilhados abaixo de 620px. No cartão, a primeira
  coluna (a identidade da linha) ocupa a largura toda e dispensa rótulo.
- Tema claro/escuro com persistência em `localStorage`.

Quatro regras que resolvem a maior parte dos problemas de celular e valem para telas novas:

- **`minmax(min(Xpx, 100%), 1fr)`** em toda grade fluida. Sem o `min()`, uma coluna de
  320px numa tela de 320px vira rolagem horizontal na página inteira.
- **Campo com `font-size: 16px`** abaixo de 620px. O Safari do iPhone dá zoom ao focar um
  campo com fonte menor, e a página fica deslocada depois.
- **`flex-wrap` em linhas de selos** (`.row-tight`): quebra em vez de vazar.
- **`flex-shrink: 0` nos filhos do modal**: quem rola é o corpo do modal. Um item flex com
  `overflow` próprio perde a proteção do `min-height: auto` e é achatado antes de a
  rolagem aparecer — era o que espremia a barra de abas.

## Scripts

```bash
npm run dev       # desenvolvimento
npm run build     # build de produção em dist/
npm run preview   # servir o build

node verifica-orfaos.mjs   # identificadores usados e nunca definidos em src/
```

> O esbuild do Vite **não faz análise de escopo**: uma variável que sobrou de uma
> refatoração compila sem reclamar e só quebra na tela, em runtime. O `verifica-orfaos.mjs`
> varre o AST e denuncia antes — vale rodar junto com o build.

