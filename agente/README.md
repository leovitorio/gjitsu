# Agente de catraca — GJITSU × Control iD

Roda na **rede local da academia** (onde a catraca `192.168.0.129` é alcançável).
A cada ciclo, lê no GJITSU quem está em dia e grava na catraca: cadastro + foto
(para o reconhecimento facial) + validade. **Em dia → libera; em atraso → bloqueia.**

## Pré-requisitos
1. Ter rodado o `sql/schema.sql` no Supabase (uma vez).
2. Node 18+ nesta máquina.
3. A máquina na **mesma rede** da catraca.

## Configuração
1. Copie `config.example.json` para `config.json`.
2. Preencha:
   - **serviceKey** — Supabase → Project Settings → API → *service_role* (secret).
     É um segredo poderoso: não suba o `config.json` para lugar nenhum público.
   - **academiaId** — rode `node sync.mjs academias` para listar e copiar o id.
   - **catraca** — IP, login, senha e sentido do giro (iDBlock: `clockwise`,
     `anticlockwise` ou `both`).

## Uso
```
node sync.mjs academias   # lista as academias (para pegar o academiaId)
node sync.mjs once         # roda um ciclo só (teste)
node sync.mjs              # roda em laço, a cada intervaloSegundos
```

## Como funciona
- O aluno vira um usuário na catraca com `registration` = id do aluno no GJITSU.
- `end_time = 0` → sem expiração (passa). `end_time = 1` (1970) → expirado (barrado).
- A cada ciclo o agente reavalia `aluno_em_dia` e ajusta a validade.
- A foto é enviada no primeiro cadastro (para o facial). Fotos ruins para
  reconhecimento são ignoradas — recadastre o rosto na catraca nesses casos.

## Segurança
- O `config.json` tem a service_role key: trate como senha.
- O agente só faz conexões de **saída** (nuvem e catraca) — não precisa abrir
  porta no roteador.
