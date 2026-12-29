import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  Check,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import {
  ETAPAS_TREINO,
  ETAPA_TREINO_MAP,
  MODALIDADES,
  MODALIDADE_MAP,
  STATUS_GERAL,
} from '../lib/constants'
import { limpar, numero } from '../lib/format'
import { baixarModeloTecnicas, processarArquivo } from '../lib/importarTecnicas'
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Segmented,
  Select,
  TableWrap,
  Textarea,
} from '../components/ui'

const VAZIO = {
  academia_id: '',
  etapa: 'TECNICA',
  nome: '',
  descricao: '',
  status: 'ATIVO',
  // a mesma técnica pode valer para mais de uma modalidade — uma queda serve
  // ao Judô e ao MMA. Começa com uma; marcar as outras é escolha explícita.
  modalidades: ['JIU_JITSU'],
}

export default function Tecnicas() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  // `pode` do contexto: o papel que vale é o desta academia
  const { academiaId, academia, pode } = useAcademia()
  const [lista, setLista] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [aba, setAba] = useState('TECNICA')
  const [busca, setBusca] = useState('')
  const [modal, setModal] = useState(null) // 'nova' | registro
  const [form, setForm] = useState(VAZIO)

  // import coletivo por planilha
  const [importOpen, setImportOpen] = useState(false)
  const [lendo, setLendo] = useState(false)
  const [importando, setImportando] = useState(false)
  const [arquivoNome, setArquivoNome] = useState('')
  const [resultado, setResultado] = useState(null) // { linhas, totalLidas } de processarArquivo
  const fileRef = useRef(null)

  const podeGerir = pode('gerenciarTecnicas')

  // o que a academia oferece, escolhido no modal dela
  const modalidadesDaAcademia = useMemo(() => {
    const dela = academia?.modalidades?.length ? academia.modalidades : ['JIU_JITSU']
    return MODALIDADES.filter((m) => dela.includes(m.valor))
  }, [academia])
  const umaModalidade = modalidadesDaAcademia.length <= 1

  // o acervo é da academia selecionada; o filtro vai no servidor para a
  // consulta não crescer com o tamanho da base
  const carregar = useCallback(async () => {
    if (!academiaId) {
      setLista([])
      setCarregando(false)
      return
    }
    setCarregando(true)
    const { data, error } = await supabase
      .from('vw_tecnicas')
      .select('*')
      .eq('academia_id', academiaId)
      .order('nome')

    if (error) toastErro(traduzErro(error))
    setLista(data ?? [])
    setCarregando(false)
  }, [academiaId, toastErro])

  useEffect(() => { carregar() }, [carregar])

  const contagem = useMemo(() => {
    const base = Object.fromEntries(ETAPAS_TREINO.map((e) => [e.valor, 0]))
    for (const t of lista) base[t.etapa] = (base[t.etapa] ?? 0) + 1
    return base
  }, [lista])

  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return lista.filter((t) => {
      if (aba !== 'TODOS' && t.etapa !== aba) return false
      if (!termo) return true
      return [t.nome, t.descricao]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(termo)
    })
  }, [lista, aba, busca])

  function abrirNova() {
    setForm({
      ...VAZIO,
      // em "Todos" não há etapa escolhida: cai na técnica, a mais comum
      etapa: aba === 'TODOS' ? 'TECNICA' : aba,
      academia_id: academiaId,
      modalidades: [modalidadesDaAcademia[0]?.valor ?? 'JIU_JITSU'],
    })
    setModal('nova')
  }

  function abrirEdicao(t) {
    setForm({
      academia_id: t.academia_id ?? '',
      etapa: t.etapa,
      nome: t.nome ?? '',
      descricao: t.descricao ?? '',
      status: t.status ?? 'ATIVO',
      modalidades: t.modalidades?.length ? t.modalidades : ['JIU_JITSU'],
    })
    setModal(t)
  }

  async function salvar(e) {
    e.preventDefault()
    if (!form.academia_id) return toastErro('Selecione a academia dona do acervo.')
    if (form.nome.trim().length < 2) return toastErro('Dê um nome à técnica.')

    setSalvando(true)
    const payload = limpar({ ...form, nome: form.nome.trim() })

    const { error } =
      modal === 'nova'
        ? await supabase.from('tecnicas').insert({ ...payload, created_by: profile?.id })
        : await supabase.from('tecnicas').update(payload).eq('id', modal.id)

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(modal === 'nova' ? 'Técnica cadastrada.' : 'Técnica atualizada.')
    setModal(null)
    carregar()
  }

  async function excluir(t) {
    const ok = await confirmar({
      titulo: 'Excluir esta técnica?',
      item: t.nome,
      mensagem: t.total_usos
        ? `Ela já foi usada em ${numero(t.total_usos)} planejamento(s). Os planos continuam existindo, mas o item fica sem a técnica.`
        : 'Ela sai do acervo e deixa de aparecer no planejamento de treinos.',
      tom: t.total_usos ? 'warn' : 'danger',
      confirmar: 'Excluir técnica',
    })
    if (!ok) return

    const { error } = await supabase.from('tecnicas').delete().eq('id', t.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Técnica excluída.')
    carregar()
  }

  /* ----------------------------- Import ------------------------------- */
  function abrirImport() {
    setResultado(null)
    setArquivoNome('')
    setImportOpen(true)
  }

  async function baixarModelo() {
    try {
      await baixarModeloTecnicas(academia)
    } catch {
      toastErro('Não consegui gerar o modelo. Tente novamente.')
    }
  }

  async function aoEscolherArquivo(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setArquivoNome(file.name)
    setResultado(null)
    setLendo(true)
    try {
      const r = await processarArquivo(file, {
        existentes: lista.map((t) => ({ etapa: t.etapa, nome: t.nome })),
        modalidadePadrao: modalidadesDaAcademia[0]?.valor ?? 'JIU_JITSU',
      })
      setResultado(r)
    } catch {
      toastErro('Não consegui ler a planilha. Confira se é um arquivo .xlsx válido.')
    } finally {
      setLendo(false)
      // zera o input para permitir reescolher o mesmo arquivo
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const resumo = useMemo(() => {
    const linhas = resultado?.linhas ?? []
    return {
      ok: linhas.filter((l) => l.status === 'ok'),
      duplicadas: linhas.filter((l) => l.status === 'duplicada'),
      erros: linhas.filter((l) => l.status === 'erro'),
    }
  }, [resultado])

  async function confirmarImport() {
    if (!resumo.ok.length || !academiaId) return
    setImportando(true)
    const payload = resumo.ok.map((l) => ({
      ...l.dados,
      academia_id: academiaId,
      created_by: profile?.id,
    }))
    const { error } = await supabase.from('tecnicas').insert(payload)
    setImportando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(`${resumo.ok.length} técnica(s) importada(s).`)
    setImportOpen(false)
    carregar()
  }

  if (carregando) return <div className="page"><Loading texto="Carregando o acervo…" altura={380} /></div>

  const etapaAtual = ETAPA_TREINO_MAP[aba]

  return (
    <div className="page">
      <div className="page-head">
        {podeGerir && academiaId && (
          <div className="page-actions">
            <Button variant="ghost" icon={Upload} onClick={abrirImport}>Importar</Button>
            <Button variant="primary" icon={Plus} onClick={abrirNova}>Nova técnica</Button>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="ver e manter o acervo" />}

      {academiaId && (
      <>
      <Card className="card-pad">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
          <Segmented
            value={aba}
            onChange={setAba}
            options={[
              { valor: 'TODOS', label: `Todos (${numero(lista.length)})` },
              ...ETAPAS_TREINO.map((e) => ({
                valor: e.valor,
                label: `${e.label} (${numero(contagem[e.valor] ?? 0)})`,
              })),
            ]}
          />
          <div className="input-icon" style={{ flex: 1, minWidth: 200 }}>
            <Search size={16} />
            <input
              className="input"
              placeholder="Buscar por nome ou descrição…"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
        </div>
        <p className="small dim" style={{ marginTop: 10 }}>
          {aba === 'TODOS' ? 'Todo o acervo da academia, de todas as etapas do treino.' : etapaAtual?.descricao}
        </p>
      </Card>

      {filtradas.length === 0 ? (
        <Card className="card-pad">
          <Empty
            icon={BookOpen}
            title={
              busca
                ? 'Nada encontrado'
                : aba === 'TODOS'
                  ? 'Acervo vazio'
                  : `Nenhum item em ${etapaAtual?.label}`
            }
            action={
              podeGerir && !busca ? (
                <Button variant="primary" icon={Plus} onClick={abrirNova}>
                  {aba === 'TODOS' ? 'Cadastrar técnica' : `Cadastrar ${etapaAtual?.label.toLowerCase()}`}
                </Button>
              ) : null
            }
          >
            {busca
              ? 'Tente outro termo ou troque de etapa.'
              : aba === 'TODOS'
                ? 'Cadastre o que a academia usa nos treinos para poder planejar as aulas.'
                : 'Cadastre o que a academia usa nesta etapa para poder planejar os treinos.'}
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cards">
          {filtradas.map((t) => (
            <Card key={t.id} className="card-pad" hover>
              <b className="truncate" style={{ fontSize: '1rem', display: 'block', minWidth: 0 }}>{t.nome}</b>

              <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                <Badge tom={ETAPA_TREINO_MAP[t.etapa]?.tom}>{ETAPA_TREINO_MAP[t.etapa]?.label}</Badge>
                {!umaModalidade &&
                  (t.modalidades ?? []).map((m) => (
                    <Badge key={m} tom={MODALIDADE_MAP[m]?.tom}>
                      {MODALIDADE_MAP[m]?.label ?? m}
                    </Badge>
                  ))}
                {t.status !== 'ATIVO' && <Badge tom="danger">{t.status}</Badge>}
                {t.total_usos > 0 && <Badge tom="ok">{numero(t.total_usos)} uso(s)</Badge>}
              </div>

              {t.descricao && (
                <p className="small dim" style={{ marginTop: 10 }}>{t.descricao}</p>
              )}

              <div className="row" style={{ gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
                {podeGerir && (
                  <>
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => abrirEdicao(t)}>
                      Editar
                    </Button>
                    <Button size="sm" variant="ghost" icon={Trash2} onClick={() => excluir(t)}>
                      Excluir
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      </>
      )}

      <Modal
        open={Boolean(modal)}
        onClose={() => setModal(null)}
        title={modal === 'nova' ? 'Nova técnica' : 'Editar técnica'}
        subtitle={modal !== 'nova' ? modal?.nome : `O que entra no repertório de ${academia?.nome ?? 'sua academia'}`}
        largura={640}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModal(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando}>
              {modal === 'nova' ? 'Cadastrar' : 'Salvar alterações'}
            </Button>
          </>
        }
      >
        <form className="modal-body" onSubmit={salvar}>
          <div className="form-grid">
            <Select
              label="Etapa"
              value={form.etapa}
              onChange={(e) => setForm({ ...form, etapa: e.target.value })}
              options={ETAPAS_TREINO.map((e) => ({ value: e.valor, label: e.label }))}
            />
            <Input
              label="Nome"
              placeholder="Ex.: Passagem de guarda em toreando"
              value={form.nome}
              onChange={(e) => setForm({ ...form, nome: e.target.value })}
            />
            <Textarea
              label="Descrição"
              span2
              rows={3}
              placeholder="Detalhes, pontos de atenção, progressão…"
              value={form.descricao}
              onChange={(e) => setForm({ ...form, descricao: e.target.value })}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={STATUS_GERAL.map((s) => ({ value: s, label: s }))}
            />
            <div className="field span-2">
              <label className="field-label">Modalidades</label>
              <div className="chips">
                {modalidadesDaAcademia.map((m) => {
                  const on = form.modalidades.includes(m.valor)
                  return (
                    <button
                      key={m.valor}
                      type="button"
                      className={`chip${on ? ' on' : ''}`}
                      onClick={() => setForm({
                        ...form,
                        // desmarcar a última é recusado: sem modalidade a
                        // técnica não apareceria em planejamento nenhum
                        modalidades: on
                          ? (form.modalidades.length > 1
                              ? form.modalidades.filter((v) => v !== m.valor)
                              : form.modalidades)
                          : [...form.modalidades, m.valor],
                      })}
                    >
                      {on && <Check size={13} />}
                      {m.label}
                    </button>
                  )
                })}
              </div>
              <span className="field-hint">
                Marque quantas quiser: a mesma técnica pode servir a mais de uma modalidade.
              </span>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        open={importOpen}
        onClose={() => !importando && setImportOpen(false)}
        title="Importar técnicas"
        subtitle={`Cadastre várias de uma vez no acervo de ${academia?.nome ?? 'sua academia'}`}
        largura={720}
        footer={
          <>
            <Button variant="ghost" onClick={() => setImportOpen(false)} disabled={importando}>
              {resumo.ok.length ? 'Cancelar' : 'Fechar'}
            </Button>
            <Button
              variant="primary"
              icon={Upload}
              onClick={confirmarImport}
              loading={importando}
              disabled={!resumo.ok.length}
            >
              {resumo.ok.length ? `Importar ${resumo.ok.length} técnica(s)` : 'Importar'}
            </Button>
          </>
        }
      >
        <div className="modal-body">
          <ol className="small dim" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Baixe o modelo e preencha uma técnica por linha.</li>
            <li>Colunas: <b>Etapa</b> e <b>Nome</b> obrigatórias; Descrição e Modalidades opcionais. Toda técnica entra como ativa.</li>
            <li>Envie o arquivo .xlsx — você confere a prévia antes de gravar.</li>
          </ol>

          <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginTop: 14 }}>
            <Button variant="ghost" icon={Download} onClick={baixarModelo}>Baixar modelo</Button>
            <input
              ref={fileRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={aoEscolherArquivo}
              style={{ display: 'none' }}
            />
            <Button
              variant="default"
              icon={FileSpreadsheet}
              onClick={() => fileRef.current?.click()}
              loading={lendo}
            >
              {arquivoNome ? 'Trocar planilha' : 'Escolher planilha'}
            </Button>
            {arquivoNome && <span className="small dim" style={{ alignSelf: 'center' }}>{arquivoNome}</span>}
          </div>

          {resultado && (
            <div style={{ marginTop: 16 }}>
              {resultado.linhas.length === 0 ? (
                <Alert tom="warn" icon={AlertTriangle}>
                  A planilha não tem nenhuma linha preenchida. Confira se os dados estão na primeira aba.
                </Alert>
              ) : (
                <>
                  <div className="row-tight" style={{ gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
                    <Badge tom="ok">{numero(resumo.ok.length)} prontas</Badge>
                    {resumo.duplicadas.length > 0 && (
                      <Badge tom="warn">{numero(resumo.duplicadas.length)} duplicada(s)</Badge>
                    )}
                    {resumo.erros.length > 0 && (
                      <Badge tom="danger">{numero(resumo.erros.length)} com erro</Badge>
                    )}
                  </div>

                  {resumo.ok.length === 0 && (
                    <Alert tom="warn" icon={AlertTriangle}>
                      Nenhuma linha pronta para importar. Ajuste os itens marcados abaixo e envie de novo.
                    </Alert>
                  )}

                  <div style={{ maxHeight: 320, overflow: 'auto', marginTop: 10 }}>
                    <TableWrap>
                      <table className="table">
                        <thead>
                          <tr>
                            <th style={{ width: 48 }}>Linha</th>
                            <th>Técnica</th>
                            <th style={{ width: 120 }}>Situação</th>
                            <th>Detalhe</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resultado.linhas.map((l) => (
                            <tr key={l.numero}>
                              <td data-label="Linha">{l.numero}</td>
                              <td data-label="Técnica">
                                <span className="truncate" style={{ display: 'block', maxWidth: 220 }}>{l.origem}</span>
                              </td>
                              <td data-label="Situação">
                                {l.status === 'ok' && <Badge tom="ok">Pronta</Badge>}
                                {l.status === 'duplicada' && <Badge tom="warn">Duplicada</Badge>}
                                {l.status === 'erro' && <Badge tom="danger">Erro</Badge>}
                              </td>
                              <td data-label="Detalhe">
                                <span className="small dim">
                                  {l.status === 'ok'
                                    ? `${ETAPA_TREINO_MAP[l.dados.etapa]?.label} · ${l.dados.modalidades
                                        .map((m) => MODALIDADE_MAP[m]?.label ?? m)
                                        .join(', ')}`
                                    : l.erro}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableWrap>
                  </div>

                  {resumo.duplicadas.length > 0 && (
                    <p className="small dim" style={{ marginTop: 10 }}>
                      As duplicadas são puladas: o que já está no acervo não é sobrescrito.
                    </p>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
