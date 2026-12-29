import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Building2, Crown, Eraser, Search, Shield, ShieldCheck, UserCog, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { PAGINA, termoBusca, useDebounce, useListaInfinita } from '../lib/lista'
import { ROLE_INFO, STATUS_GERAL } from '../lib/constants'
import { data, dataHora, numero, telefone as fmtTel } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Loading,
  Modal,
  Select,
  SelectMenu,
  Stat,
  StatusBadge,
  TableWrap,
} from '../components/ui'

/*
 * A visão do gestor do sistema: TODAS as pessoas cadastradas no aplicativo,
 * independentemente de academia.
 *
 * As outras telas trabalham sempre dentro de uma academia; esta é a exceção —
 * e por isso a rota é exclusiva do ADM. O que ela edita também é diferente: o
 * papel de SISTEMA e a situação da conta, não o vínculo com uma academia (isso
 * continua sendo em Integrantes, dentro de cada academia).
 */

const FILTROS = [
  { value: '', label: 'Todos os usuários' },
  { value: 'ADM', label: 'Só administradores' },
  { value: 'MESTRE_ADM', label: 'Só Mestres ADM' },
  { value: 'SEM_ACADEMIA', label: 'Sem academia' },
]

// Papéis de SISTEMA que se concedem aqui. O Mestre ADM é o dono de rede: com
// ele no perfil, pode_criar_academia() libera criar a própria academia — é
// assim que um usuário comum vira dono. O papel dentro de cada academia
// continua sendo em Integrantes.
const PAPEIS_SISTEMA = [
  { value: 'ALUNO', label: 'Usuário comum' },
  { value: 'MESTRE_ADM', label: 'Mestre ADM (dono de rede)' },
  { value: 'ADM', label: 'Administrador do sistema' },
]

export default function UsuariosSistema() {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState('')
  const [editando, setEditando] = useState(null)
  const [salvando, setSalvando] = useState(false)
  const [totais, setTotais] = useState(null)

  const termo = useDebounce(busca)

  const buscarPagina = useCallback(
    async (offset) => {
      let consulta = supabase.from('vw_usuarios_sistema').select('*')

      if (filtro === 'ADM' || filtro === 'MESTRE_ADM') consulta = consulta.eq('role_sistema', filtro)
      if (filtro === 'SEM_ACADEMIA') consulta = consulta.eq('total_academias', 0)

      const t = termoBusca(termo)
      if (t) consulta = consulta.or(`nome.ilike.%${t}%,email.ilike.%${t}%,telefone.ilike.%${t}%`)

      const { data: linhas, error } = await consulta
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGINA - 1)

      if (error) toastErro(traduzErro(error))
      return linhas ?? []
    },
    [filtro, termo, toastErro],
  )

  const { itens: usuarios, carregando, carregandoMais, temMais, sentinela, recarregar } =
    useListaInfinita(buscarPagina, [filtro, termo])

  // os cartões contam a base inteira, não a página carregada
  useEffect(() => {
    let vivo = true

    const contar = (ajusta) =>
      ajusta(supabase.from('vw_usuarios_sistema').select('id', { count: 'exact', head: true }))

    Promise.all([
      contar((q) => q),
      contar((q) => q.eq('role_sistema', 'ADM')),
      contar((q) => q.eq('total_academias', 0)),
      contar((q) => q.eq('status', 'ATIVO')),
    ]).then(([t, a, s, at]) => {
      if (!vivo) return
      setTotais({
        todos: t.count ?? 0,
        adms: a.count ?? 0,
        semAcademia: s.count ?? 0,
        ativos: at.count ?? 0,
      })
    })

    return () => { vivo = false }
  }, [])

  /**
   * Salva o papel de SISTEMA e a situação da conta.
   *
   * Conceder ADM dá acesso global a todas as academias — por isso a confirmação
   * é explícita, e o trigger tg_protege_profile só deixa passar vindo de um ADM.
   */
  async function salvar() {
    if (editando.role_sistema === 'ADM' && editando.role_original !== 'ADM') {
      const ok = await confirmar({
        titulo: 'Tornar esta pessoa administradora do sistema?',
        item: editando.nome,
        mensagem:
          'O ADM enxerga e administra TODAS as academias do aplicativo, não só as dela. ' +
          'Use isso apenas para quem gere o sistema.',
        tom: 'warn',
        confirmar: 'Conceder ADM',
      })
      if (!ok) return
    }

    setSalvando(true)
    const { error } = await supabase
      .from('profiles')
      .update({ role: editando.role_sistema, status: editando.status })
      .eq('id', editando.id)

    setSalvando(false)
    if (error) return toastErro(traduzErro(error))

    sucesso('Usuário atualizado.')
    setEditando(null)
    recarregar()
  }

  return (
    <div className="page">

      <div className="grid grid-stats">
        <Stat label="Contas" value={totais ? numero(totais.todos) : '—'} icon={Users} tom="accent" />
        <Stat label="Ativas" value={totais ? numero(totais.ativos) : '—'} icon={Users} tom="ok" />
        <Stat label="Administradores" value={totais ? numero(totais.adms) : '—'} icon={ShieldCheck} tom="danger" />
        <Stat
          label="Sem academia"
          value={totais ? numero(totais.semAcademia) : '—'}
          icon={Building2}
          tom={totais?.semAcademia ? 'warn' : 'ok'}
        />
      </div>

      <ExpurgoLGPD />

      <div className="row">
        <div className="input-icon" style={{ flex: 1, minWidth: 220, maxWidth: 380 }}>
          <Search size={16} />
          <input
            className="input"
            placeholder="Buscar por nome, e-mail ou telefone…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
        </div>
        <SelectMenu
          style={{ maxWidth: 220 }}
          value={filtro}
          onChange={(e) => setFiltro(e.target.value)}
          aria-label="Filtrar usuários"
          options={FILTROS}
        />
        <Badge>
          {numero(usuarios.length)}
          {temMais ? '+' : ''} usuário(s)
        </Badge>
      </div>

      <Card>
        {carregando ? (
          <Loading texto="Carregando usuários…" />
        ) : usuarios.length === 0 ? (
          <Empty icon={Users} title={busca || filtro ? 'Nada encontrado' : 'Nenhum usuário cadastrado'}>
            {busca || filtro ? 'Tente outro termo ou filtro.' : 'Os cadastros aparecem aqui conforme acontecem.'}
          </Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Usuário</th>
                  <th>Academias</th>
                  <th>Contato</th>
                  <th>Cadastro</th>
                  <th>Último acesso</th>
                  <th>Conta</th>
                  <th className="actions">Ações</th>
                </tr>
              </thead>
              <tbody>
                {usuarios.map((u) => {
                  const souEu = u.id === profile?.id
                  return (
                    <tr key={u.id}>
                      <td data-label="Usuário">
                        <div className="person">
                          <Avatar nome={u.nome} url={u.avatar_url} size="sm" />
                          <div style={{ minWidth: 0 }}>
                            <div className="person-name truncate">
                              {u.nome} {souEu && <span className="dim small">(você)</span>}
                            </div>
                            <div className="person-meta truncate">
                              {u.role_sistema === 'ADM' ? (
                                <Badge className={ROLE_INFO.ADM.cor}><Shield size={11} /> ADM do sistema</Badge>
                              ) : u.role_sistema === 'MESTRE_ADM' ? (
                                <Badge className={ROLE_INFO.MESTRE_ADM.cor}><Crown size={11} /> Mestre ADM</Badge>
                              ) : (
                                'Usuário'
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td data-label="Academias">
                        {u.total_academias > 0 ? (
                          <>
                            <div className="small truncate">{u.academias}</div>
                            <div className="small dim">
                              {numero(u.total_academias)} vínculo(s)
                              {(u.vinculos ?? []).length > 0 && (
                                <> · {u.vinculos.map((v) => ROLE_INFO[v.papel]?.curto ?? v.papel).join(', ')}</>
                              )}
                            </div>
                          </>
                        ) : (
                          <Badge tom="warn">Sem academia</Badge>
                        )}
                      </td>
                      <td data-label="Contato">
                        <div className="small">{u.email}</div>
                        <div className="small dim">{fmtTel(u.telefone)}</div>
                      </td>
                      <td data-label="Cadastro">{data(u.created_at)}</td>
                      <td data-label="Último acesso">
                        {u.ultimo_acesso ? dataHora(u.ultimo_acesso) : <span className="dim">Nunca entrou</span>}
                      </td>
                      <td data-label="Conta"><StatusBadge status={u.status} /></td>
                      <td data-label="Ações" className="actions">
                        <Button
                          size="sm"
                          icon={UserCog}
                          disabled={souEu}
                          title={souEu ? 'Você não altera a própria conta por aqui' : undefined}
                          onClick={() =>
                            setEditando({
                              id: u.id,
                              nome: u.nome,
                              role_sistema: u.role_sistema,
                              role_original: u.role_sistema,
                              status: u.status,
                              academias: u.academias,
                            })
                          }
                        >
                          Gerenciar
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

      {!carregando && temMais && (
        <div ref={sentinela} className="lista-fim">
          {carregandoMais ? <span className="spinner spinner-sm" /> : null}
          <span className="small dim">Carregando mais usuários…</span>
        </div>
      )}

      <Modal
        open={Boolean(editando)}
        onClose={() => setEditando(null)}
        title="Conta no sistema"
        subtitle={editando?.nome}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button variant="primary" onClick={salvar} loading={salvando}>Salvar</Button>
          </>
        }
      >
        {editando && (
          <div className="modal-body">
            <div className="form-grid">
              <Select
                label="Perfil do sistema"
                value={editando.role_sistema}
                onChange={(e) => setEditando({ ...editando, role_sistema: e.target.value })}
                options={
                  // perfis antigos guardam MESTRE/PROFESSOR no sistema: o valor
                  // atual entra na lista para o campo não aparecer vazio
                  PAPEIS_SISTEMA.some((p) => p.value === editando.role_original)
                    ? PAPEIS_SISTEMA
                    : [
                        ...PAPEIS_SISTEMA,
                        {
                          value: editando.role_original,
                          label: `${ROLE_INFO[editando.role_original]?.label ?? editando.role_original} (atual)`,
                        },
                      ]
                }
              />
              <Select
                label="Situação da conta"
                value={editando.status}
                onChange={(e) => setEditando({ ...editando, status: e.target.value })}
                options={STATUS_GERAL.map((s) => ({ value: s, label: s }))}
              />
            </div>

            <Alert tom="info" icon={Building2}>
              {editando.academias
                ? <>Participa de <b>{editando.academias}</b>. O papel em cada uma se altera na tela
                   de Integrantes daquela academia.</>
                : 'Ainda não participa de nenhuma academia.'}
            </Alert>

            {editando.role_sistema === 'MESTRE_ADM' && (
              <Alert tom="info" icon={Crown}>
                O Mestre ADM é o dono de rede. Para <b>criar academias e unidades</b>, a pessoa
                também precisa de uma assinatura em vigor — cadastre em{' '}
                <Link to="/sistema/assinaturas">Sistema → Assinaturas</Link>, que já define este
                perfil sozinho. Nas academias em que ela já participa, o papel não muda.
              </Alert>
            )}

            {editando.role_sistema === 'ADM' && (
              <Alert tom="warn" icon={Shield}>
                O administrador do sistema enxerga e administra <b>todas</b> as academias do
                aplicativo.
              </Alert>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

/* ====================== Expurgo dos dados vencidos ====================== */
/**
 * Dado pessoal tem prazo (LGPD, arts. 15 e 16), e o que vence aqui é o do
 * VISITANTE: nome e telefone de quem pediu uma aula experimental e nunca
 * virou aluno. Passados 12 meses, aquele contato não serve a nada — guardá-lo
 * deixou de ter finalidade, e guardar sem finalidade é irregular.
 *
 * O ideal é agendar (pg_cron, uma vez por semana; a receita está na seção 12
 * do schema.sql). Este botão existe para quem não tem o agendador ligado — e
 * para quando se quer rodar na hora.
 */
function ExpurgoLGPD() {
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const [rodando, setRodando] = useState(false)
  const [resultado, setResultado] = useState(null)

  async function executar() {
    const ok = await confirmar({
      titulo: 'Executar o expurgo agora?',
      mensagem: 'Os dados abaixo serão apagados definitivamente do banco.',
      consequencias: [
        'Pedidos de aula experimental com mais de 12 meses',
        'Solicitações recusadas ou canceladas há mais de 12 meses',
        'Registros de acesso a dados com mais de 24 meses',
      ],
      confirmar: 'Executar expurgo',
    })
    if (!ok) return

    setRodando(true)
    const { data: r, error } = await supabase.rpc('expurgar_dados_vencidos')
    setRodando(false)
    if (error) return toastErro(traduzErro(error))

    setResultado(r)
    sucesso('Expurgo concluído.')
  }

  return (
    <Card>
      <CardHead
        title="Retenção de dados (LGPD)"
        subtitle="Apaga o dado pessoal que passou do prazo de guarda"
      >
        <Button size="sm" icon={Eraser} loading={rodando} onClick={executar}>
          Executar agora
        </Button>
      </CardHead>
      <div className="card-body col" style={{ gap: 6 }}>
        <span className="small dim">
          Aula experimental: 12 meses · Solicitações recusadas: 12 meses · Registros de acesso:
          24 meses. Histórico de aluno e registro contábil não entram aqui — saem pela exclusão
          da conta do titular.
        </span>
        {resultado && (
          <span className="small">
            Apagados: <b>{numero(resultado.aulas_experimentais ?? 0)}</b> pedido(s) de aula
            experimental, <b>{numero(resultado.solicitacoes ?? 0)}</b> solicitação(ões) e{' '}
            <b>{numero(resultado.acessos_dados ?? 0)}</b> registro(s) de acesso.
          </span>
        )}
      </div>
    </Card>
  )
}
