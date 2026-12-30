import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Award, CheckCircle2, Clock, Save, Search, Sparkles, TrendingUp } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAoVivo, useCarga } from '../lib/aoVivo'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import CertificadoConfig from '../components/CertificadoConfig'
import EscolhaAcademia from '../components/EscolhaAcademia'
import ListasGraduacao from '../components/ListasGraduacao'
import { ProgressoGraduacao } from '../components/ProgressoGraduacao'
import { FAIXA_MAP, TRILHA_ADULTO, TRILHA_INFANTIL, TRILHA_INICIANTE, sugestaoMatriz } from '../lib/constants'
import { numero } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Belt,
  Button,
  Card,
  CardHead,
  Empty,
  Loading,
  Segmented,
  SelectMenu,
  Stat,
} from '../components/ui'

/*
 * Graduação: a régua da academia e quem está perto dela.
 *
 * A MATRIZ diz quantos check-ins cada passo pede (na preta, quantos meses),
 * contados desde a graduação anterior. É da academia — as unidades seguem o
 * mesmo padrão. O PROGRESSO compara cada integrante com a matriz
 * (public.progresso_graduacao).
 *
 * Quem gradua é o mestre, quando quiser, mesmo antes do que a matriz pede: um a
 * um na ficha do aluno, ou todos juntos pela LISTA de graduação.
 */

const FILTROS = [
  { valor: '', label: 'Todos' },
  { valor: 'PRONTOS', label: 'Prontos' },
  { valor: 'PERTO', label: 'Perto (80%+)' },
  { valor: 'SEM', label: 'Sem requisito' },
]

export default function Graduacao() {
  const { academiaId, pode } = useAcademia()
  const navigate = useNavigate()
  // o submenu: progresso (sem seção), lista, matriz e certificado
  const { secao, listaId } = useParams()

  return (
    <div className="page">

      {!academiaId ? (
        <EscolhaAcademia acao="ver a graduação" />
      ) : (
        <>
          {secao === 'lista' ? (
            <ListasGraduacao academiaId={academiaId} listaId={listaId} />
          ) : secao === 'matriz' ? (
            <AbaMatriz academiaId={academiaId} podeEditar={pode('gerenciarMatrizGraduacao')} />
          ) : secao === 'certificado' && pode('gerenciarMatrizGraduacao') ? (
            <CertificadoConfig key={academiaId} academiaId={academiaId} />
          ) : (
            <AbaProgresso academiaId={academiaId} irParaMatriz={() => navigate('/graduacao/matriz')} />
          )}
        </>
      )}
    </div>
  )
}

/* ------------------------------ progresso ------------------------------ */

function AbaProgresso({ academiaId, irParaMatriz }) {
  const { erro: toastErro } = useToast()
  const [linhas, setLinhas] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('')
  const [filial, setFilial] = useState('')

  const buscar = useCallback(async (vale) => {
    const { data, error } = await supabase.rpc('progresso_graduacao', { p_academia: academiaId })
    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    setLinhas(data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])
  useCarga(buscar, ['presencas', 'graduacoes', 'graduacao_matriz', 'academia_membros', 'profiles'], setCarregando)

  const filiais = useMemo(() => {
    const mapa = new Map()
    for (const l of linhas) if (l.filial_id) mapa.set(l.filial_id, l.filial_nome)
    return [...mapa].map(([value, label]) => ({ value, label }))
  }, [linhas])

  const totais = useMemo(
    () => ({
      prontos: linhas.filter((l) => l.apto).length,
      perto: linhas.filter((l) => !l.apto && l.percentual >= 80).length,
      sem: linhas.filter((l) => l.prox_faixa && !l.tipo).length,
    }),
    [linhas],
  )

  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return linhas.filter((l) => {
      if (filial && l.filial_id !== filial) return false
      if (filtro === 'PRONTOS' && !l.apto) return false
      if (filtro === 'PERTO' && (l.apto || !(l.percentual >= 80))) return false
      if (filtro === 'SEM' && !(l.prox_faixa && !l.tipo)) return false
      return !termo || String(l.nome).toLowerCase().includes(termo)
    })
  }, [linhas, busca, filtro, filial])

  if (carregando) return <Loading texto="Calculando o progresso de cada um…" altura={320} />

  return (
    <>
      <div className="grid grid-stats">
        <Stat label="Integrantes" value={numero(linhas.length)} icon={Award} tom="accent" />
        <Stat label="Prontos para graduar" value={numero(totais.prontos)} icon={CheckCircle2} tom="ok" />
        <Stat label="Perto (80% ou mais)" value={numero(totais.perto)} icon={TrendingUp} tom="warn" />
        <Stat
          label="Sem requisito na matriz"
          value={numero(totais.sem)}
          icon={Clock}
          tom={totais.sem ? 'warn' : 'ok'}
          foot={totais.sem ? 'Complete a matriz para medir' : 'Matriz cobre todos'}
        />
      </div>

      {totais.sem > 0 && totais.sem === linhas.filter((l) => l.prox_faixa).length && (
        <Alert tom="info" icon={Sparkles}>
          A matriz desta academia ainda está vazia.{' '}
          <button type="button" className="link-btn" onClick={irParaMatriz}>Monte a matriz</button> — dá para
          começar pela sugestão e ajustar.
        </Alert>
      )}

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 200, maxWidth: 340 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar pelo nome…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Segmented value={filtro} onChange={setFiltro} options={FILTROS} />
        {filiais.length > 1 && (
          <SelectMenu
            style={{ minWidth: 180 }}
            value={filial}
            onChange={(e) => setFilial(e.target.value)}
            aria-label="Filtrar por unidade"
            options={[{ value: '', label: 'Todas as unidades' }, ...filiais]}
          />
        )}
      </div>

      <Card>
        {visiveis.length === 0 ? (
          <Empty icon={Award} title={linhas.length ? 'Ninguém neste filtro' : 'Ninguém na academia ainda'}>
            {linhas.length ? 'Tente outro filtro.' : 'Os integrantes aparecem aqui assim que entrarem na academia.'}
          </Empty>
        ) : (
          <div className="card-body grad-lista">
            {visiveis.map((l) => (
              <div key={l.aluno_id} className={`grad-item${l.apto ? ' apto' : ''}`}>
                <div className="person" style={{ minWidth: 0 }}>
                  <Avatar nome={l.nome} url={l.avatar_url} size="md" />
                  <div style={{ minWidth: 0 }}>
                    <div className="person-name truncate">{l.nome}</div>
                    <div className="row-tight" style={{ gap: 6, marginTop: 3 }}>
                      <Belt faixa={l.faixa} graus={l.graus} tamanho="m" />
                    </div>
                    {l.filial_nome && <div className="person-meta truncate">{l.filial_nome}</div>}
                  </div>
                </div>
                <ProgressoGraduacao linha={l} />
              </div>
            ))}
          </div>
        )}
      </Card>

      <p className="small dim">
        A contagem é das presenças nesta academia desde a última graduação registrada. Para graduar
        vários juntos, use a <b>Lista de graduação</b>; para um só, a ficha dele em <b>Alunos</b>.
      </p>
    </>
  )
}

/* -------------------------------- matriz -------------------------------- */

const chave = (faixa, grau) => `${faixa}|${grau}`
const GRAUS = [1, 2, 3, 4]

function AbaMatriz({ academiaId, podeEditar }) {
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [valores, setValores] = useState({})
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [alterado, setAlterado] = useState(false)

  // o que está sendo editado não é trocado pelo que chega do servidor
  const editando = useRef(false)
  editando.current = alterado

  const buscar = useCallback(async (vale) => {
    const { data, error } = await supabase
      .from('graduacao_matriz')
      .select('faixa, grau, checkins, meses')
      .eq('academia_id', academiaId)
    if (!vale({ error })) return
    if (error) toastErro(traduzErro(error))
    const v = {}
    for (const r of data ?? []) v[chave(r.faixa, r.grau)] = String(r.checkins ?? r.meses ?? '')
    setValores(v)
    setAlterado(false)
    setCarregando(false)
  }, [academiaId, toastErro])

  const carregar = useCarga(buscar, [], setCarregando)
  useAoVivo(() => { if (!editando.current) carregar() }, ['graduacao_matriz'])

  const mudar = (faixa, grau, valor) => {
    setValores((v) => ({ ...v, [chave(faixa, grau)]: valor.replace(/\D/g, '') }))
    setAlterado(true)
  }

  async function sugerir() {
    const temAlgo = Object.values(valores).some((v) => v !== '')
    if (temAlgo) {
      const ok = await confirmar({
        titulo: 'Substituir pela sugestão?',
        mensagem: 'Os valores atuais da tela são trocados pela matriz sugerida. Nada é gravado até você salvar.',
        confirmar: 'Usar a sugestão',
        tom: 'warn',
      })
      if (!ok) return
    }
    setValores(sugestaoMatriz())
    setAlterado(true)
  }

  async function salvar() {
    const itens = Object.entries(valores)
      .filter(([, v]) => v !== '' && v != null)
      .map(([k, v]) => {
        const [faixa, g] = k.split('|')
        const grau = Number(g)
        const tempo = faixa === 'PRETA' && grau >= 1
        return { faixa, grau, [tempo ? 'meses' : 'checkins']: Number(v) }
      })

    setSalvando(true)
    const { data, error } = await supabase.rpc('salvar_matriz_graduacao', { p_academia: academiaId, p_itens: itens })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(`Matriz salva: ${numero(data ?? itens.length)} passo(s).`)
    carregar()
  }

  if (carregando) return <Loading texto="Carregando a matriz…" altura={300} />

  const celula = (faixa, grau, rotulo) => (
    <input
      className="input grad-cel"
      inputMode="numeric"
      aria-label={rotulo}
      placeholder="—"
      value={valores[chave(faixa, grau)] ?? ''}
      disabled={!podeEditar}
      onChange={(e) => mudar(faixa, grau, e.target.value)}
    />
  )

  const tabela = (faixas, { entrada = true } = {}) => (
    <div className="grad-tabela-wrap">
      <table className="grad-tabela grad-trilha">
        <thead>
          <tr>
            <th>Faixa</th>
            {entrada && <th>Entrada na faixa</th>}
            {GRAUS.map((g) => <th key={g}>{g}º grau</th>)}
          </tr>
        </thead>
        <tbody>
          {faixas.map((f) => {
            const nome = FAIXA_MAP[f]?.label ?? f
            return (
              <tr key={f}>
                <td><Belt faixa={f} graus={0} /></td>
                {entrada && (
                  <td>
                    {f === 'BRANCA'
                      ? <span className="small dim">início</span>
                      : celula(f, 0, `Check-ins para entrar na ${nome}`)}
                  </td>
                )}
                {GRAUS.map((g) => (
                  <td key={g}>
                    {f === 'PRETA'
                      ? <span className="small dim">por tempo</span>
                      : celula(f, g, `Check-ins para o ${g}º grau da ${nome}`)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )

  return (
    <>
      {!podeEditar && (
        <Alert tom="info" icon={Award}>
          Você pode consultar a matriz; quem define os requisitos é a direção da academia.
        </Alert>
      )}

      {/* os botões ficam no primeiro cartão, mas valem para a matriz inteira */}
      <Card>
        <CardHead
          title="Trilha iniciante"
          subtitle="Onde todos começam. Check-ins desde a graduação anterior para chegar a cada passo"
        >
          {podeEditar && (
            <>
              <Button size="sm" icon={Sparkles} onClick={sugerir}>Preencher com a sugestão</Button>
              <Button size="sm" variant="primary" icon={Save} loading={salvando} disabled={!alterado} onClick={salvar}>
                Salvar matriz
              </Button>
            </>
          )}
        </CardHead>
        <div className="card-body">{tabela(TRILHA_INICIANTE)}</div>
      </Card>

      <Card>
        <CardHead
          title="Trilha infantil"
          subtitle="Depois da branca, para menores de 16 anos. A verde/preta leva à azul, na trilha adulto"
        />
        <div className="card-body">{tabela(TRILHA_INFANTIL)}</div>
      </Card>

      <Card>
        <CardHead
          title="Trilha adulto"
          subtitle="Depois da branca, a partir de 16 anos"
        />
        <div className="card-body">{tabela(TRILHA_ADULTO)}</div>
      </Card>

      <Card>
        <CardHead title="Faixa preta" subtitle="Os graus da preta são por tempo: meses desde o grau anterior" />
        <div className="card-body grad-tabela-wrap">
          <table className="grad-tabela">
            <thead>
              <tr>
                <th>Faixa</th>
                {[1, 2, 3, 4, 5, 6].map((g) => <th key={g}>{g}º grau</th>)}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><Belt faixa="PRETA" graus={0} /></td>
                {[1, 2, 3, 4, 5, 6].map((g) => (
                  <td key={g}>
                    <div className="row-tight" style={{ gap: 4 }}>
                      {celula('PRETA', g, `Meses para o ${g}º grau da preta`)}
                      <span className="small dim">m</span>
                    </div>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Card>

      {podeEditar && alterado && (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Badge tom="warn">Alterações não salvas</Badge>
          <Button variant="primary" icon={Save} loading={salvando} onClick={salvar}>Salvar matriz</Button>
        </div>
      )}
    </>
  )
}
