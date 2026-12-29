import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, Shield, ShieldCheck, Ticket, UserCog, UserMinus, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useConfirm } from '../lib/confirm'
import EscolhaAcademia from '../components/EscolhaAcademia'
import { useToast } from '../lib/toast'
import { PAGINA, termoBusca, useDebounce, useListaInfinita } from '../lib/lista'
import { ROLE_INFO, ROLE_LIST, STATUS_GERAL, rolesGerenciaveis } from '../lib/constants'
import { data, numero, telefone as fmtTel } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Loading,
  Modal,
  Select,
  SelectMenu,
  Stat,
  StatusBadge,
  TableWrap,
} from '../components/ui'
import { Link } from 'react-router-dom'

export default function Usuarios() {
  const { profile, role: roleSistema } = useAuth()
  const { academiaId, academia, papel, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [filiais, setFiliais] = useState([])
  const [removendo, setRemovendo] = useState(false)
  const [busca, setBusca] = useState('')
  const [filtroRole, setFiltroRole] = useState('')
  const [editando, setEditando] = useState(null)
  const [salvando, setSalvando] = useState(false)

  const podeGerir = pode('gerenciarEquipe')
  // o que ele pode conceder depende do papel DELE nesta academia
  const papeisDisponiveis = rolesGerenciaveis(papel ?? roleSistema)
  const termo = useDebounce(busca)

  /**
   * Uma página de pessoas DESTA academia. A lista vem do vínculo, não do
   * perfil: a mesma pessoa pode ser aluna aqui e professora em outra.
   */
  const buscarPagina = useCallback(
    async (offset) => {
      if (!academiaId) return []

      let consulta = supabase.from('vw_membros_academia').select('*').eq('academia_id', academiaId)
      if (filtroRole) consulta = consulta.eq('role', filtroRole)

      const t = termoBusca(termo)
      if (t) consulta = consulta.or(`nome.ilike.%${t}%,email.ilike.%${t}%,telefone.ilike.%${t}%`)

      const { data, error } = await consulta
        .order('role')
        .order('nome')
        .range(offset, offset + PAGINA - 1)

      if (error) toastErro(traduzErro(error))
      return data ?? []
    },
    [academiaId, filtroRole, termo, toastErro],
  )

  const { itens: pessoas, carregando, carregandoMais, temMais, sentinela, recarregar } =
    useListaInfinita(buscarPagina, [academiaId, filtroRole, termo])

  // as filiais alimentam o formulário de edição; são poucas por academia
  useEffect(() => {
    const consulta = academiaId
      ? supabase.from('filiais').select('id, nome, academia_id').eq('academia_id', academiaId).order('nome')
      : supabase.from('filiais').select('id, nome, academia_id').order('nome').limit(200)

    consulta.then(({ data }) => setFiliais(data ?? []))
  }, [academiaId])

  /**
   * Salva o VÍNCULO com esta academia — papel, situação e unidade.
   *
   * O perfil global da pessoa não é tocado: mudar o papel dela aqui não muda o
   * que ela é nas outras academias de que participa.
   */
  async function salvar(e) {
    e.preventDefault()
    setSalvando(true)

    // `.select()` para não confundir "recusado pela RLS" com "salvo": sem ele
    // um UPDATE sem permissão volta sem erro e sem linha
    const { data: gravado, error } = await supabase
      .from('academia_membros')
      .update({
        role: editando.role,
        status: editando.status,
        filial_id: editando.filial_id || null,
      })
      .eq('id', editando.id)
      .select('id')

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    if (!gravado?.length) {
      return toastErro(
        'O banco recusou a alteração: alterar vínculos é da direção da academia (Mestre ADM ou Mestre).',
      )
    }

    sucesso(`Perfil atualizado em ${academia?.nome ?? 'esta academia'}.`)
    setEditando(null)
    recarregar()
  }

  // Remover é da direção (a mesma regra de public.remover_da_academia): o
  // professor edita alunos, mas não tira ninguém; o Mestre não remove Mestre ADM.
  const podeRemover = (alvo) =>
    ['ADM', 'MESTRE_ADM', 'MESTRE'].includes(papel ?? roleSistema) &&
    !(alvo?.role === 'MESTRE_ADM' && (papel ?? roleSistema) === 'MESTRE')

  /**
   * Tira a pessoa desta academia. O banco leva junto os vínculos de unidade e
   * o convite aprovado; o histórico (presenças, graduações, mensalidades) fica.
   */
  async function remover() {
    const ok = await confirmar({
      titulo: 'Remover da academia?',
      item: `${editando.nome} · ${academia?.nome ?? ''}`,
      mensagem: 'A pessoa deixa de participar desta academia. As outras academias dela não mudam.',
      consequencias: [
        'Perde o acesso à grade, ao check-in e à loja desta academia',
        'O histórico de presenças, graduações e mensalidades fica guardado',
        'Pode voltar por um link de convite',
      ],
      confirmar: 'Remover',
    })
    if (!ok) return

    setRemovendo(true)
    const { error } = await supabase.rpc('remover_da_academia', { p_membro: editando.id })
    setRemovendo(false)
    if (error) return toastErro(traduzErro(error))

    sucesso(`${editando.nome} foi removido(a) de ${academia?.nome ?? 'esta academia'}.`)
    setEditando(null)
    recarregar()
  }

  // Os cartões contam o conjunto inteiro, não a página carregada. São
  // consultas `head` (só o total), servidas pelo índice (academia_id, role).
  const [totais, setTotais] = useState(null)

  useEffect(() => {
    if (!academiaId) return setTotais(null)
    let vivo = true
    const papeis = ['MESTRE_ADM', 'MESTRE', 'PROFESSOR', 'INSTRUTOR', 'ALUNO']

    Promise.all(
      papeis.map((r) =>
        supabase
          .from('academia_membros')
          .select('id', { count: 'exact', head: true })
          .eq('academia_id', academiaId)
          .eq('role', r),
      ),
    ).then((res) => {
      if (!vivo) return
      setTotais(Object.fromEntries(papeis.map((r, i) => [r, res[i].count ?? 0])))
    })

    return () => { vivo = false }
  }, [academiaId])

  const contagem = (r) => totais?.[r] ?? 0

  // as unidades oferecidas são as da academia carregada
  const filiaisDoEditado = filiais

  return (
    <div className="page">
      <div className="page-head">
        {pode('gerarConvite') && (
          <div className="page-actions">
            <Link to="/convites" className="btn btn-primary"><Ticket size={16} /> Convites</Link>
          </div>
        )}
      </div>

      {!academiaId && <EscolhaAcademia acao="administrar" />}

      {academiaId && (
      <>
      <div className="grid grid-stats">
        <Stat label="Mestres ADM" value={numero(contagem('MESTRE_ADM'))} icon={ShieldCheck} tom="warn" />
        <Stat label="Mestres" value={numero(contagem('MESTRE'))} icon={ShieldCheck} tom="brand" />
        <Stat label="Professores" value={numero(contagem('PROFESSOR'))} icon={Users} tom="accent" />
        <Stat label="Instrutores" value={numero(contagem('INSTRUTOR'))} icon={Users} tom="info" />
        <Stat label="Alunos" value={numero(contagem('ALUNO'))} icon={Users} tom="ok" />
      </div>

      {!podeGerir && (
        <Alert tom="info" icon={Shield}>
          Você pode consultar os integrantes, mas apenas o mestre da academia e o gestor do
          aplicativo alteram perfis.
        </Alert>
      )}

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 220, maxWidth: 360 }}>
          <Search size={16} />
          <input className="input" placeholder="Buscar por nome, e-mail ou filial…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <SelectMenu
          style={{ maxWidth: 200 }}
          value={filtroRole}
          onChange={(e) => setFiltroRole(e.target.value)}
          aria-label="Filtrar por perfil"
          options={[
            { value: '', label: 'Todos os perfis' },
            ...ROLE_LIST.map((r) => ({ value: r, label: ROLE_INFO[r].label })),
          ]}
        />
        <Badge>
          {numero(pessoas.length)}
          {temMais ? '+' : ''} integrante(s)
        </Badge>
      </div>

      <Card>
        {carregando ? (
          <Loading texto="Carregando integrantes…" />
        ) : pessoas.length === 0 ? (
          <Empty icon={Users} title={busca || filtroRole ? 'Nenhum integrante neste filtro' : 'Nenhum integrante visível'}>
            {busca || filtroRole
              ? 'Ajuste a busca ou o filtro de perfil.'
              : 'Compartilhe o link de convite da academia e aprove quem solicitar.'}
          </Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Integrante</th>
                  <th>Perfil aqui</th>
                  <th>Unidade</th>
                  <th>Contato</th>
                  <th>Último acesso</th>
                  <th>Status</th>
                  <th className="actions">Ações</th>
                </tr>
              </thead>
              <tbody>
                {pessoas.map((p) => {
                  const ehAdm = p.role === 'ADM'
                  const souEu = p.user_id === profile?.id
                  const podeEditar = podeGerir && (roleSistema === 'ADM' || !ehAdm) && !souEu
                  return (
                    <tr key={p.id}>
                      <td data-label="Integrante">
                        <div className="person">
                          <Avatar nome={p.nome} url={p.avatar_url} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div className="person-name truncate">
                              {p.nome} {souEu && <span className="dim small">(você)</span>}
                            </div>
                            <div className="person-meta truncate">Desde {data(p.created_at)}</div>
                          </div>
                        </div>
                      </td>
                      <td data-label="Perfil aqui">
                        <Badge className={ROLE_INFO[p.role]?.cor}>{ROLE_INFO[p.role]?.label}</Badge>
                      </td>
                      <td data-label="Unidade">
                        <div className="small">{p.filial_nome || <span className="dim">Sem unidade</span>}</div>
                      </td>
                      <td data-label="Contato">
                        <div className="small">{p.email}</div>
                        <div className="small dim">{fmtTel(p.telefone)}</div>
                      </td>
                      <td data-label="Último acesso">{p.ultimo_acesso ? data(p.ultimo_acesso) : '—'}</td>
                      <td data-label="Status"><StatusBadge status={p.status} /></td>
                      <td data-label="Ações" className="actions">
                        <Button
                          size="sm"
                          icon={UserCog}
                          disabled={!podeEditar}
                          title={
                            souEu
                              ? 'Você não altera o próprio vínculo'
                              : ehAdm && roleSistema !== 'ADM'
                                ? 'Somente o gestor do aplicativo altera um ADM'
                                : undefined
                          }
                          onClick={() =>
                            setEditando({
                              // o id é o do VÍNCULO com esta academia
                              id: p.id,
                              nome: p.nome,
                              role: p.role,
                              status: p.status,
                              filial_id: p.filial_id ?? '',
                            })
                          }
                        >
                          Editar
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      {/* a sentinela dispara a próxima página antes de o fim aparecer */}
      {!carregando && temMais && (
        <div ref={sentinela} className="lista-fim">
          {carregandoMais ? <span className="spinner spinner-sm" /> : null}
          <span className="small dim">Carregando mais integrantes…</span>
        </div>
      )}
      </>
      )}

      <Modal
        open={Boolean(editando)}
        onClose={() => setEditando(null)}
        title="Perfil nesta academia"
        subtitle={`${editando?.nome ?? ''} · ${academia?.nome ?? ''}`}
        footer={
          <>
            {podeRemover(editando) && (
              <Button
                variant="ghost"
                icon={UserMinus}
                onClick={remover}
                loading={removendo}
                disabled={salvando}
                style={{ marginRight: 'auto', color: '#fca5a5' }}
              >
                Remover da academia
              </Button>
            )}
            <Button variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando} disabled={removendo}>Salvar</Button>
          </>
        }
      >
        {editando && (
          <form className="modal-body" onSubmit={salvar}>
            <div className="form-grid">
              <Select label="Perfil" value={editando.role} onChange={(e) => setEditando({ ...editando, role: e.target.value })}>
                {papeisDisponiveis.map((r) => (
                  <option key={r} value={r}>{ROLE_INFO[r].label}</option>
                ))}
              </Select>
              <Select label="Status" value={editando.status} onChange={(e) => setEditando({ ...editando, status: e.target.value })}>
                {STATUS_GERAL.map((s) => <option key={s} value={s}>{s}</option>)}
              </Select>

              <Select label="Unidade principal" span2 value={editando.filial_id} onChange={(e) => setEditando({ ...editando, filial_id: e.target.value })}>
                <option value="">Sem unidade</option>
                {filiaisDoEditado.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
              </Select>

              <div className="span-2 small dim">{ROLE_INFO[editando.role]?.descricao}</div>

              <div className="span-2">
                <Alert tom="info" icon={Shield}>
                  A mudança vale <b>só em {academia?.nome}</b>. Se a pessoa participa de outras
                  academias, o perfil dela lá continua como está.
                </Alert>
              </div>
            </div>
          </form>
        )}
      </Modal>

    </div>
  )
}
