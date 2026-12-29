import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Lock, Minus, Search, Wallet } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { FORMA_PAGAMENTO_LABEL } from '../lib/constants'
import { data, hojeISO, moeda, numero } from '../lib/format'
import { Avatar, Card, Empty, Loading, Select } from './ui'

/*
 * Controle de mensalidades — a grade de alunos × meses do ano.
 *
 * É LEITURA, e só. A grade não marca nada: ela REFLETE o que foi lançado no
 * caixa. Quem recebe o dinheiro registra a entrada (Caixa → Entrada →
 * Mensalidade, escolhendo o aluno e o plano), e é aquele lançamento que pinta
 * o mês aqui — inclusive os meses cobertos por um pagamento trimestral,
 * semestral ou anual, que entram zerados e já pagos.
 *
 * Antes, um clique aqui marcava o mês direto (public.marcar_mensalidade). Dois
 * caminhos para a mesma coisa deixavam o caderno e o caixa contando histórias
 * diferentes: dava para marcar setembro sem que um centavo entrasse no
 * financeiro. Agora há um caminho só — o do dinheiro —, e esta tela é o
 * espelho dele.
 *
 * O "em atraso" vem do dia de corte da academia: passado o vencimento, o mês
 * sem pagamento fica vermelho. Meses anteriores à entrada do aluno ficam
 * apagados — ele ainda não estava lá. É este vermelho que a trava do check-in
 * (public.aluno_em_dia) enxerga, quando a academia a liga.
 */

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const MESES_LONGOS = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]
const ROTULO = {
  pago: 'pago',
  aberto: 'em aberto',
  atrasado: 'em atraso',
  isento: 'isento',
  vazio: 'a vencer',
  antes: 'antes da entrada',
  trancado: 'matrícula trancada',
  encerrado: 'depois da saída',
}

const doisDig = (n) => String(n).padStart(2, '0')
const mesISO = (ano, i) => `${ano}-${doisDig(i + 1)}`

/**
 * Em que pé está o mês de um aluno. Mês trancado ou depois da saída não é
 * atraso: a matrícula estava parada (as suspensas nem chegam aqui — são
 * canceladas e ficam fora da consulta).
 */
function situacao(m, vencimento, hoje, desdeMes, trancado, saidaMes) {
  if (m?.status === 'PAGA') return 'pago'
  if (m?.status === 'ISENTA') return 'isento'
  if (m) return m.vencimento < hoje ? 'atrasado' : 'aberto'
  const mes = vencimento.slice(0, 7)
  if (desdeMes && mes < desdeMes) return 'antes'
  if (trancado) return 'trancado'
  if (saidaMes && mes > saidaMes) return 'encerrado'
  return vencimento < hoje ? 'atrasado' : 'vazio'
}

function dica(st, m, venc) {
  if (st === 'pago') {
    return [
      `Pago${m.pago_em ? ` em ${data(m.pago_em)}` : ''}`,
      moeda(m.valor_pago ?? m.valor),
      m.forma_pagamento ? FORMA_PAGAMENTO_LABEL[m.forma_pagamento] : null,
    ].filter(Boolean).join(' · ')
  }
  if (st === 'isento') return 'Isento'
  if (st === 'atrasado') return m ? `Em atraso desde ${data(m.vencimento)} · ${moeda(m.valor)}` : `Sem pagamento — venceu em ${data(venc)}`
  if (st === 'aberto') return `Em aberto · vence em ${data(m.vencimento)} · ${moeda(m.valor)}`
  if (st === 'antes') return 'Antes da entrada do aluno na academia'
  if (st === 'trancado') return 'Matrícula trancada neste mês — não é cobrado'
  if (st === 'encerrado') return 'Depois da saída do aluno'
  return `Vence em ${data(venc)}`
}

/**
 * O Supabase devolve no máximo 1.000 linhas por consulta: 200 alunos × 12
 * meses já passa disso. Busca em lotes, sempre na mesma ordem.
 */
async function todasAsLinhas(consulta) {
  const LOTE = 1000
  let tudo = []
  for (let de = 0; ; de += LOTE) {
    const { data: linhas, error } = await consulta().range(de, de + LOTE - 1)
    if (error) return { data: tudo, error }
    tudo = tudo.concat(linhas ?? [])
    if (!linhas || linhas.length < LOTE) return { data: tudo, error: null }
  }
}

export default function ControleMensalidades({ academiaId, diaCorte = 10 }) {
  const { erro: toastErro } = useToast()
  const hoje = hojeISO()

  const [ano, setAno] = useState(() => Number(hoje.slice(0, 4)))
  const [alunos, setAlunos] = useState([])
  const [filiais, setFiliais] = useState(null)
  const [mens, setMens] = useState([])
  // períodos trancados e contratos: é o que separa "em atraso" de "parado"
  const [trancas, setTrancas] = useState([])
  const [contratos, setContratos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [filial, setFilial] = useState('')
  const [soAtivos, setSoAtivos] = useState('ATIVO')

  // alunos e unidades: mudam pouco, carregam uma vez por academia
  useEffect(() => {
    if (!academiaId) return
    let vivo = true
    setFiliais(null)

    Promise.all([
      todasAsLinhas(() =>
        supabase
          .from('vw_alunos')
          .select('id, nome, avatar_url, filial_id, filial_nome, status, membro_desde')
          .eq('academia_id', academiaId)
          .eq('role', 'ALUNO')
          .order('nome')
          .order('id'),
      ),
      supabase.from('filiais').select('id, nome').eq('academia_id', academiaId).order('nome'),
    ]).then(([a, f]) => {
      if (!vivo) return
      if (a.error) toastErro(traduzErro(a.error))
      setAlunos(a.data ?? [])
      setFiliais(f.data ?? [])
    })

    return () => { vivo = false }
  }, [academiaId, toastErro])

  const carregarMeses = useCallback(async () => {
    if (!filiais) return
    if (!filiais.length) {
      setMens([])
      setCarregando(false)
      return
    }
    const ids = filiais.map((f) => f.id)
    const [ms, tr, ct] = await Promise.all([
      todasAsLinhas(() =>
        supabase
          .from('mensalidades')
          .select('id, aluno_id, competencia, vencimento, status, valor, valor_pago, pago_em, forma_pagamento, contrato_id')
          .in('filial_id', ids)
          .gte('competencia', `${ano}-01-01`)
          .lte('competencia', `${ano}-12-01`)
          .neq('status', 'CANCELADA')
          .order('id'),
      ),
      // os trancamentos que tocam este ano (os ainda abertos também)
      supabase
        .from('trancamentos')
        .select('aluno_id, inicio, fim')
        .eq('academia_id', academiaId)
        .lte('inicio', `${ano}-12-31`)
        .or(`fim.is.null,fim.gte.${ano}-01-01`),
      todasAsLinhas(() =>
        supabase.from('contratos').select('aluno_id, status, data_fim').in('filial_id', ids).order('id'),
      ),
    ])
    if (ms.error) toastErro(traduzErro(ms.error))
    setMens(ms.data)
    setTrancas(tr.data ?? [])
    setContratos(ct.data ?? [])
    setCarregando(false)
  }, [filiais, ano, academiaId, toastErro])

  // por aluno: os meses trancados (do mês de início, inclusive, até o mês da
  // volta, exclusive — no mês da volta ele já treina)
  const trancasPorAluno = useMemo(() => {
    const m = new Map()
    for (const t of trancas) {
      const lista = m.get(t.aluno_id) ?? []
      lista.push({ de: String(t.inicio).slice(0, 7), ate: t.fim ? String(t.fim).slice(0, 7) : null })
      m.set(t.aluno_id, lista)
    }
    return m
  }, [trancas])

  // quem saiu: a última data de saída — se não tiver outra matrícula ativa ou trancada
  const saidaPorAluno = useMemo(() => {
    const vivos = new Set(contratos.filter((c) => c.status === 'ATIVA' || c.status === 'TRANCADA').map((c) => c.aluno_id))
    const m = new Map()
    for (const c of contratos) {
      if (c.status !== 'CANCELADA' || !c.data_fim || vivos.has(c.aluno_id)) continue
      const mes = String(c.data_fim).slice(0, 7)
      if (!m.has(c.aluno_id) || m.get(c.aluno_id) < mes) m.set(c.aluno_id, mes)
    }
    return m
  }, [contratos])

  useEffect(() => {
    setCarregando(true)
    carregarMeses()
  }, [carregarMeses])

  // um registro por aluno e mês; havendo dois, vale o pago
  const mapa = useMemo(() => {
    const m = new Map()
    for (const x of mens) {
      const chave = `${x.aluno_id}|${String(x.competencia).slice(0, 7)}`
      const atual = m.get(chave)
      if (!atual || (x.status === 'PAGA' && atual.status !== 'PAGA')) m.set(chave, x)
    }
    return m
  }, [mens])

  const linhas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return alunos
      .filter((a) => !soAtivos || a.status === soAtivos)
      .filter((a) => !filial || a.filial_id === filial)
      .filter((a) => !termo || a.nome?.toLowerCase().includes(termo))
      .map((a) => {
        const desdeMes = a.membro_desde ? String(a.membro_desde).slice(0, 7) : null
        const periodos = trancasPorAluno.get(a.id) ?? []
        const saidaMes = saidaPorAluno.get(a.id) ?? null
        let pagos = 0
        let atrasos = 0
        const celulas = MESES.map((_, i) => {
          const mes = mesISO(ano, i)
          const m = mapa.get(`${a.id}|${mes}`)
          const venc = `${mes}-${doisDig(diaCorte)}`
          const trancado = periodos.some((p) => mes >= p.de && (!p.ate || mes < p.ate))
          const st = situacao(m, venc, hoje, desdeMes, trancado, saidaMes)
          if (st === 'pago') pagos += 1
          if (st === 'atrasado') atrasos += 1
          return { m, st, venc }
        })
        return { aluno: a, celulas, pagos, atrasos }
      })
  }, [alunos, soAtivos, filial, busca, mapa, ano, diaCorte, hoje, trancasPorAluno, saidaPorAluno])

  const totais = useMemo(
    () =>
      MESES.map((_, i) =>
        linhas.reduce(
          (t, l) => {
            const c = l.celulas[i]
            if (c.st === 'pago') {
              t.qtd += 1
              t.valor += Number(c.m.valor_pago ?? c.m.valor ?? 0)
            }
            return t
          },
          { qtd: 0, valor: 0 },
        ),
      ),
    [linhas],
  )

  const comAtraso = linhas.filter((l) => l.atrasos > 0).length
  const mesAtual = Number(hoje.slice(0, 4)) === ano ? Number(hoje.slice(5, 7)) - 1 : -1

  return (
    <Card className="ctl">
      <div className="ctl-barra">
        <div className="ctl-ano">
          <button type="button" className="icon-btn" onClick={() => setAno((a) => a - 1)} aria-label="Ano anterior">
            <ChevronLeft size={17} />
          </button>
          <b aria-live="polite">{ano}</b>
          <button type="button" className="icon-btn" onClick={() => setAno((a) => a + 1)} aria-label="Próximo ano">
            <ChevronRight size={17} />
          </button>
        </div>

        <div className="input-icon ctl-busca">
          <Search size={16} />
          <input className="input" placeholder="Buscar aluno…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>

        {filiais?.length > 1 && (
          <div className="ctl-filtro">
            <Select
              value={filial}
              onChange={(e) => setFilial(e.target.value)}
              options={[{ value: '', label: 'Todas as unidades' }, ...filiais.map((f) => ({ value: f.id, label: f.nome }))]}
            />
          </div>
        )}

        <div className="ctl-filtro">
          <Select
            value={soAtivos}
            onChange={(e) => setSoAtivos(e.target.value)}
            options={[
              { value: 'ATIVO', label: 'Alunos ativos' },
              { value: '', label: 'Todos os alunos' },
            ]}
          />
        </div>

      </div>

      <div className="ctl-legenda small dim">
        <span><i className="ctl-cel ctl-pago" /> pago</span>
        <span><i className="ctl-cel ctl-aberto" /> em aberto</span>
        <span><i className="ctl-cel ctl-atrasado" /> em atraso</span>
        <span><i className="ctl-cel ctl-isento" /> isento</span>
        <span><i className="ctl-cel ctl-trancado" /> trancado</span>
        <span className="ctl-corte">Vencimento: dia {diaCorte} de cada mês</span>
        {/* sem isto, quem clicasse numa célula e não visse nada acontecer
            ficaria sem saber para onde o pagamento foi parar */}
        <span className="ctl-corte">
          Só leitura: os meses vêm dos lançamentos em Caixa → Entrada → Mensalidade.
        </span>
        {comAtraso > 0 && <b className="ctl-alerta">{numero(comAtraso)} aluno(s) com mês em atraso</b>}
      </div>

      {carregando ? (
        <Loading texto="Montando o controle de mensalidades…" altura={260} />
      ) : linhas.length === 0 ? (
        <Empty icon={Wallet} title={alunos.length ? 'Nenhum aluno neste filtro' : 'Nenhum aluno na academia'}>
          {alunos.length
            ? 'Mude a busca ou os filtros para ver outros alunos.'
            : 'Quando os alunos entrarem na academia (pelos convites), eles aparecem aqui.'}
        </Empty>
      ) : (
        <div className="ctl-wrap">
          <table className="ctl-tabela">
            <thead>
              <tr>
                <th className="ctl-nome">Aluno</th>
                {MESES.map((m, i) => (
                  <th key={m} className={i === mesAtual ? 'ctl-atual' : undefined}>{m}</th>
                ))}
                <th>Pagos</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map(({ aluno, celulas, pagos }) => (
                <tr key={aluno.id}>
                  <td className="ctl-nome">
                    <div className="ctl-pessoa">
                      <Avatar nome={aluno.nome} url={aluno.avatar_url} size="sm" />
                      <div style={{ minWidth: 0 }}>
                        <div className="person-name truncate">{aluno.nome}</div>
                        <div className="person-meta truncate">{aluno.filial_nome ?? 'Sem unidade'}</div>
                      </div>
                    </div>
                  </td>
                  {/* `span`, e não `button`: a célula não é clicável, e um botão
                      inerte convidaria ao clique que não faz nada */}
                  {celulas.map((c, i) => (
                    <td key={i} className={i === mesAtual ? 'ctl-atual' : undefined}>
                      <span
                        className={`ctl-cel ctl-${c.st} ctl-leitura`}
                        role="img"
                        aria-label={`${aluno.nome}, ${MESES_LONGOS[i]} de ${ano}: ${ROTULO[c.st]}`}
                        title={dica(c.st, c.m, c.venc)}
                      >
                        {c.st === 'pago' ? (
                          <Check size={15} strokeWidth={3} />
                        ) : c.st === 'isento' ? (
                          <Minus size={14} />
                        ) : c.st === 'trancado' ? (
                          <Lock size={13} />
                        ) : c.st === 'atrasado' ? (
                          '!'
                        ) : null}
                      </span>
                    </td>
                  ))}
                  <td className="ctl-total">
                    <b>{pagos}</b>
                    <span className="dim">/12</span>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td className="ctl-nome small dim">Recebido no mês</td>
                {totais.map((t, i) => (
                  <td key={i} className={`small${i === mesAtual ? ' ctl-atual' : ''}`}>
                    {t.qtd ? (
                      <>
                        <b>{t.qtd}</b>
                        <div className="dim ctl-soma">{moeda(t.valor).replace(/,00$/, '')}</div>
                      </>
                    ) : (
                      <span className="dim">—</span>
                    )}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Card>
  )
}
