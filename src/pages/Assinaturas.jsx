import { useCallback, useMemo, useState } from 'react'
import { useParams } from 'react-router-dom'
import { Building2, CreditCard, MapPin, Pencil, Plus, QrCode, Trash2, Users } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { moeda, numero } from '../lib/format'
import { proximoVencimento } from '../lib/assinatura'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHead,
  Empty,
  Input,
  Loading,
  Modal,
  Select,
  Switch,
  Textarea,
} from '../components/ui'
import ControleAssinaturas from '../components/ControleAssinaturas'
import PagamentosAssinaturas from '../components/PagamentosAssinaturas'
import PixAvulso from '../components/PixAvulso'

/*
 * Quem pode criar academias e unidades — a visão do ADM do sistema.
 *
 * O PLANO é um crédito: quantas academias e quantas unidades NO TOTAL ele
 * libera — a pessoa distribui as unidades entre as academias como quiser (a
 * Matriz de cada uma conta). A ASSINATURA liga um plano a um usuário, com
 * situação e validade. Só quem
 * está nesta lista, em vigor, cria academia e abre unidade (o ADM é a
 * exceção). O banco é que garante: os gatilhos tg_academia_limite e
 * tg_filial_limite recusam acima do limite, com o motivo.
 *
 * Vencida e sem pagamento, a academia fica SÓ PARA CONSULTA a partir do 6º dia
 * (vence dia 5, bloqueia dia 11); suspensa ou cancelada, na hora. Nada é
 * apagado, e os alunos continuam fazendo check-in (schema.sql, seção 18).
 */

const SITUACOES = [
  { valor: 'ATIVA', label: 'Ativa', tom: 'ok' },
  { valor: 'TESTE', label: 'Em teste', tom: 'info' },
  { valor: 'SUSPENSA', label: 'Suspensa', tom: 'warn' },
  { valor: 'CANCELADA', label: 'Cancelada', tom: undefined },
]

const PLANO_VAZIO = {
  id: null,
  nome: '',
  descricao: '',
  max_academias: '1',
  max_filiais: '1',
  valor_mensal: '',
  valor_anual: '',
  ordem: '0',
  ativo: true,
}

const inteiro = (v) => {
  const n = parseInt(v, 10)
  return Number.isFinite(n) ? n : null
}

const dinheiro = (v) => {
  if (v === '' || v == null) return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

export default function Assinaturas() {
  const { secao } = useParams() // Controle (sem seção), pagamentos ou planos
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [planos, setPlanos] = useState([])
  const [assinaturas, setAssinaturas] = useState([])
  const [pagamentos, setPagamentos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  // formulários abertos: o do plano e o da assinatura
  const [plano, setPlano] = useState(null)
  const [editando, setEditando] = useState(null)
  const [avulso, setAvulso] = useState(false)
  // candidatos a assinante: carregados só ao abrir "Nova assinatura"
  const [usuarios, setUsuarios] = useState([])

  const buscar = useCallback(async (vale) => {
    const [p, a, g] = await Promise.all([
      supabase.from('planos_sistema').select('*').order('ordem').order('nome'),
      supabase.from('vw_assinaturas').select('*').order('nome'),
      supabase.from('assinatura_pagamentos')
        .select('id,user_id,created_at,plano_nome,periodo,descricao,pagador_nome,valor,status,forma,mp_id,pago_em,expira_em,valida_ate,pessoa:profiles!assinatura_pagamentos_user_id_fkey(nome,email)')
        .neq('status', 'ERRO').order('created_at', { ascending: false }).limit(1000),
    ])
    if (!vale(p, a, g)) return
    const erro = p.error || a.error || g.error
    if (erro) toastErro(traduzErro(erro))
    setPlanos(p.data ?? [])
    setAssinaturas(a.data ?? [])
    // o mais recente primeiro, pela data em que o dinheiro entrou
    const quando = (x) => x.pago_em ?? x.created_at
    setPagamentos((g.data ?? []).sort((x, y) => Date.parse(quando(y)) - Date.parse(quando(x))))
    setCarregando(false)
  }, [toastErro])

  const carregar = useCarga(buscar, ['assinaturas', 'assinatura_pagamentos'], setCarregando)

  const assinantesPorPlano = useMemo(() => {
    const mapa = new Map()
    for (const a of assinaturas) if (a.plano_id) mapa.set(a.plano_id, (mapa.get(a.plano_id) ?? 0) + 1)
    return mapa
  }, [assinaturas])

  /* ------------------------------- planos ------------------------------- */

  async function salvarPlano() {
    const payload = {
      nome: plano.nome.trim(),
      descricao: plano.descricao.trim() || null,
      max_academias: inteiro(plano.max_academias),
      max_filiais: inteiro(plano.max_filiais),
      valor_mensal: dinheiro(plano.valor_mensal),
      valor_anual: dinheiro(plano.valor_anual),
      ordem: inteiro(plano.ordem) ?? 0,
      ativo: plano.ativo,
    }
    if (payload.nome.length < 2) return toastErro('Dê um nome ao plano.')
    if (!(payload.max_academias >= 1) || !(payload.max_filiais >= 1)) {
      return toastErro('Academias e unidades precisam ser de pelo menos 1.')
    }

    setSalvando(true)
    const { error } = plano.id
      ? await supabase.from('planos_sistema').update(payload).eq('id', plano.id)
      : await supabase.from('planos_sistema').insert(payload)
    setSalvando(false)

    if (error) return toastErro(traduzErro(error))
    sucesso(plano.id ? 'Plano atualizado.' : 'Plano criado.')
    setPlano(null)
    carregar()
  }

  async function excluirPlano(p) {
    const ok = await confirmar({
      titulo: 'Excluir este plano?',
      item: p.nome,
      mensagem: 'Ninguém usa este plano. Ele sai do catálogo.',
      confirmar: 'Excluir plano',
    })
    if (!ok) return
    const { error } = await supabase.from('planos_sistema').delete().eq('id', p.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Plano excluído.')
    carregar()
  }

  /* ----------------------------- assinaturas ---------------------------- */

  async function abrirNova() {
    setEditando({
      novo: true,
      user_id: '',
      plano_id: planos.find((p) => p.ativo)?.id ?? '',
      proprios: false,
      max_academias: '',
      max_filiais: '',
      status: 'ATIVA',
      valida_ate: proximoVencimento(),
      observacao: '',
      academias_usadas: 0,
      filiais_usadas: 0,
    })
    if (!usuarios.length) {
      const { data, error } = await supabase
        .from('vw_usuarios_sistema')
        .select('id, nome, email, role_sistema')
        .order('nome')
        .limit(2000)
      if (error) toastErro(traduzErro(error))
      setUsuarios(data ?? [])
    }
  }

  function abrirEdicao(a) {
    setEditando({
      novo: false,
      id: a.id,
      user_id: a.user_id,
      nome: a.nome,
      role_sistema: a.role_sistema,
      plano_id: a.plano_id ?? '',
      proprios: a.max_academias_proprio != null || a.max_filiais_proprio != null,
      max_academias: a.max_academias_proprio ?? '',
      max_filiais: a.max_filiais_proprio ?? '',
      status: a.status,
      valida_ate: a.valida_ate ?? '',
      observacao: a.observacao ?? '',
      academias_usadas: a.academias_usadas,
      filiais_usadas: a.filiais_usadas,
    })
  }

  const mudar = (campos) => setEditando((e) => ({ ...e, ...campos }))

  // os candidatos: sem assinatura ainda e sem ser ADM (o ADM não tem limites)
  const candidatos = useMemo(() => {
    const ja = new Set(assinaturas.map((a) => a.user_id))
    return usuarios.filter((u) => !ja.has(u.id) && u.role_sistema !== 'ADM')
  }, [usuarios, assinaturas])

  const planoEscolhido = planos.find((p) => p.id === editando?.plano_id)
  // o que vai valer: o limite próprio, quando preenchido, senão o do plano
  const efetivo = editando && {
    academias: (editando.proprios && inteiro(editando.max_academias)) || planoEscolhido?.max_academias || null,
    filiais: (editando.proprios && inteiro(editando.max_filiais)) || planoEscolhido?.max_filiais || null,
  }
  const papelDoEscolhido = editando?.novo
    ? usuarios.find((u) => u.id === editando.user_id)?.role_sistema
    : editando?.role_sistema
  const emVigor =
    editando &&
    ['ATIVA', 'TESTE'].includes(editando.status) &&
    (!editando.valida_ate || editando.valida_ate >= new Date().toISOString().slice(0, 10))

  async function salvarAssinatura() {
    if (!editando.user_id) return toastErro('Escolha o usuário.')
    if (!efetivo.academias || !efetivo.filiais) {
      return toastErro('Escolha um plano ou defina os limites próprios de academias e de unidades.')
    }

    setSalvando(true)
    const { error } = await supabase.rpc('definir_assinatura', {
      p_user: editando.user_id,
      p_plano: editando.plano_id || null,
      p_max_academias: editando.proprios ? inteiro(editando.max_academias) : null,
      p_max_filiais: editando.proprios ? inteiro(editando.max_filiais) : null,
      p_status: editando.status,
      p_valida_ate: editando.valida_ate || null,
      p_observacao: editando.observacao.trim() || null,
    })
    setSalvando(false)

    if (error) return toastErro(traduzErro(error))
    sucesso(editando.novo ? 'Assinatura cadastrada.' : 'Assinatura atualizada.')
    setEditando(null)
    carregar()
  }

  async function removerAssinatura(a) {
    const ok = await confirmar({
      titulo: 'Remover esta assinatura?',
      item: a.nome,
      mensagem: 'A pessoa deixa de poder criar academias e unidades. O que já existe continua funcionando.',
      confirmar: 'Remover assinatura',
    })
    if (!ok) return
    const { error } = await supabase.from('assinaturas').delete().eq('id', a.id)
    if (error) return toastErro(traduzErro(error))
    sucesso('Assinatura removida.')
    carregar()
  }

  if (carregando) return <div className="page"><Loading texto="Carregando assinaturas…" altura={400} /></div>

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-actions">
          {secao === 'planos'
            ? <Button variant="primary" icon={Plus} onClick={() => setPlano({ ...PLANO_VAZIO })}>Novo plano</Button>
            : <Button icon={QrCode} onClick={() => setAvulso(true)}>Pix avulso</Button>}
          {!['pagamentos', 'planos'].includes(secao) && <Button variant="primary" icon={Plus} onClick={abrirNova}>Nova assinatura</Button>}
        </div>
      </div>

      <PixAvulso aberto={avulso} onClose={() => setAvulso(false)} assinaturas={assinaturas} aoMudar={carregar} />

      {secao === 'pagamentos' && <PagamentosAssinaturas pagamentos={pagamentos} assinaturas={assinaturas} aoMudar={carregar} />}

      {!['pagamentos', 'planos'].includes(secao) && (
        <ControleAssinaturas
          assinaturas={assinaturas}
          pagamentos={pagamentos}
          aoCriar={abrirNova}
          aoEditar={abrirEdicao}
          aoRemover={removerAssinatura}
          aoMudar={carregar}
        />
      )}

      {/* ------------------------------ planos ------------------------------ */}
      {secao === 'planos' && (
      <Card>
        <CardHead title="Planos" subtitle="O que cada plano libera" />
        <div className="card-body">
          {planos.length === 0 ? (
            <Empty icon={CreditCard} title="Nenhum plano cadastrado"
              action={<Button variant="primary" icon={Plus} onClick={() => setPlano({ ...PLANO_VAZIO })}>Criar plano</Button>}>
              Crie os planos que você vende. Também dá para dar limites próprios a uma assinatura sem plano.
            </Empty>
          ) : (
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))' }}>
              {planos.map((p) => {
                const usos = assinantesPorPlano.get(p.id) ?? 0
                return (
                  <Card key={p.id} className="card-pad col" style={{ gap: 8, opacity: p.ativo ? 1 : 0.65 }}>
                    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div style={{ minWidth: 0 }}>
                        <b>{p.nome}</b>
                        {!p.ativo && <Badge style={{ marginLeft: 6 }}>Inativo</Badge>}
                        {p.descricao && <div className="small dim">{p.descricao}</div>}
                      </div>
                      <div className="row-tight" style={{ gap: 2 }}>
                        <button type="button" className="icon-btn" aria-label="Editar plano" title="Editar"
                          onClick={() => setPlano({
                            ...p,
                            descricao: p.descricao ?? '',
                            max_academias: String(p.max_academias),
                            max_filiais: String(p.max_filiais),
                            valor_mensal: p.valor_mensal ?? '',
                            valor_anual: p.valor_anual ?? '',
                            ordem: String(p.ordem ?? 0),
                          })}>
                          <Pencil size={14} />
                        </button>
                        <button type="button" className="icon-btn" aria-label="Excluir plano"
                          disabled={usos > 0}
                          title={usos > 0 ? `Em uso por ${usos} assinatura(s): desative em vez de excluir` : 'Excluir'}
                          onClick={() => excluirPlano(p)}>
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="small row-tight" style={{ gap: 12, flexWrap: 'wrap' }}>
                      <span className="row-tight" style={{ gap: 4 }}><Building2 size={13} /> {numero(p.max_academias)} academia(s)</span>
                      <span className="row-tight" style={{ gap: 4 }}><MapPin size={13} /> {numero(p.max_filiais)} unidade(s) no total</span>
                    </div>
                    <div className="small dim">
                      {p.valor_mensal != null ? `${moeda(p.valor_mensal)}/mês` : 'Sem preço mensal'}
                      {p.valor_anual != null ? ` · ${moeda(p.valor_anual)}/ano` : ''}
                    </div>
                    <div className="small">{numero(usos)} assinante(s)</div>
                  </Card>
                )
              })}
            </div>
          )}
        </div>
      </Card>
      )}

      {/* ---------------------------- modal plano ---------------------------- */}
      <Modal
        open={Boolean(plano)}
        onClose={() => setPlano(null)}
        title={plano?.id ? 'Editar plano' : 'Novo plano'}
        subtitle="Limites e preços do plano"
        largura={560}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPlano(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarPlano}>
              {plano?.id ? 'Salvar plano' : 'Criar plano'}
            </Button>
          </>
        }
      >
        {plano && (
          <div className="modal-body">
            <div className="form-grid">
              <Input label="Nome" span2 placeholder="Ex.: Academia" value={plano.nome}
                onChange={(e) => setPlano({ ...plano, nome: e.target.value })} />
              <Input label="Academias" type="number" min={1} hint="Quantas a pessoa pode ter"
                value={plano.max_academias} onChange={(e) => setPlano({ ...plano, max_academias: e.target.value })} />
              <Input label="Unidades (total)" type="number" min={1} hint="Para distribuir entre as academias; a Matriz de cada uma conta"
                value={plano.max_filiais} onChange={(e) => setPlano({ ...plano, max_filiais: e.target.value })} />
              <Input label="Valor mensal (R$)" inputMode="decimal" placeholder="149,00"
                value={plano.valor_mensal} onChange={(e) => setPlano({ ...plano, valor_mensal: e.target.value })} />
              <Input label="Valor anual (R$)" inputMode="decimal" placeholder="1490,00"
                value={plano.valor_anual} onChange={(e) => setPlano({ ...plano, valor_anual: e.target.value })} />
              <Input label="Ordem na lista" type="number" value={plano.ordem}
                onChange={(e) => setPlano({ ...plano, ordem: e.target.value })} />
            </div>
            <Textarea label="Descrição" rows={2} value={plano.descricao}
              onChange={(e) => setPlano({ ...plano, descricao: e.target.value })} />
            <Switch label="Plano ativo (aparece para novas assinaturas)" checked={plano.ativo}
              onChange={(e) => setPlano({ ...plano, ativo: e.target.checked })} />
            {plano.id && (assinantesPorPlano.get(plano.id) ?? 0) > 0 && (
              <Alert tom="info" icon={Users}>
                {numero(assinantesPorPlano.get(plano.id))} assinatura(s) usam este plano: os limites novos valem
                para elas na hora. Nada do que já existe é apagado.
              </Alert>
            )}
          </div>
        )}
      </Modal>

      {/* ------------------------- modal assinatura ------------------------- */}
      <Modal
        open={Boolean(editando)}
        onClose={() => setEditando(null)}
        title={editando?.novo ? 'Nova assinatura' : 'Editar assinatura'}
        subtitle={editando?.novo ? 'Quem pagou e o que o plano libera' : editando?.nome}
        largura={600}
        footer={
          <>
            <Button variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={salvarAssinatura}>
              {editando?.novo ? 'Cadastrar assinatura' : 'Salvar'}
            </Button>
          </>
        }
      >
        {editando && (
          <div className="modal-body">
            <div className="form-grid">
              {editando.novo && (
                <Select
                  label="Usuário"
                  span2
                  buscavel
                  value={editando.user_id}
                  onChange={(e) => mudar({ user_id: e.target.value })}
                  placeholder={usuarios.length ? 'Busque por nome ou e-mail…' : 'Carregando usuários…'}
                  options={candidatos.map((u) => ({ value: u.id, label: `${u.nome} · ${u.email ?? ''}` }))}
                />
              )}
              <Select
                label="Plano"
                span2
                value={editando.plano_id}
                onChange={(e) => mudar({ plano_id: e.target.value })}
                options={[
                  ...planos
                    .filter((p) => p.ativo || p.id === editando.plano_id)
                    .map((p) => ({
                      value: p.id,
                      label: `${p.nome} — ${p.max_academias} academia(s), ${p.max_filiais} unidade(s) no total`,
                    })),
                  { value: '', label: 'Sem plano (só limites próprios)' },
                ]}
              />
            </div>

            <Switch
              label="Limites próprios (valem sobre os do plano)"
              checked={editando.proprios || !editando.plano_id}
              disabled={!editando.plano_id}
              onChange={(e) => mudar({ proprios: e.target.checked })}
            />
            {(editando.proprios || !editando.plano_id) && (
              <div className="form-grid">
                <Input label="Academias" type="number" min={1}
                  placeholder={planoEscolhido ? String(planoEscolhido.max_academias) : ''}
                  value={editando.max_academias} onChange={(e) => mudar({ max_academias: e.target.value, proprios: true })} />
                <Input label="Unidades (total)" type="number" min={1}
                  placeholder={planoEscolhido ? String(planoEscolhido.max_filiais) : ''}
                  value={editando.max_filiais} onChange={(e) => mudar({ max_filiais: e.target.value, proprios: true })} />
              </div>
            )}

            <div className="form-grid">
              <Select
                label="Situação"
                value={editando.status}
                onChange={(e) => mudar({ status: e.target.value })}
                options={SITUACOES.map((s) => ({ value: s.valor, label: s.label }))}
              />
              <Input label="Válida até" type="date" hint="Sem pagamento, bloqueia 6 dias depois. Vazio = sem vencimento"
                value={editando.valida_ate} onChange={(e) => mudar({ valida_ate: e.target.value })} />
            </div>

            <Textarea label="Observação" rows={2} placeholder="Forma de pagamento, combinado, contato…"
              value={editando.observacao} onChange={(e) => mudar({ observacao: e.target.value })} />

            {efetivo.academias && efetivo.filiais && (
              <Alert tom={emVigor ? 'info' : 'warn'} icon={CreditCard}>
                {emVigor ? (
                  <>
                    Libera <b>{numero(efetivo.academias)} academia(s)</b> e{' '}
                    <b>{numero(efetivo.filiais)} unidade(s)</b> para distribuir entre elas — a Matriz
                    de cada academia conta como unidade.
                    {papelDoEscolhido && papelDoEscolhido !== 'MESTRE_ADM' && ' Ao salvar, o perfil de sistema da pessoa vira Mestre ADM (dono de rede).'}
                  </>
                ) : (
                  <>
                    {['ATIVA', 'TESTE'].includes(editando.status)
                      ? 'Vencida: sem pagamento, a academia fica só para consulta a partir do 6º dia de atraso.'
                      : 'Ao salvar, a academia fica só para consulta na hora.'}{' '}
                    O dono e a equipe veem tudo, mas não alteram nada; os alunos continuam fazendo check-in.
                  </>
                )}
              </Alert>
            )}

            {!editando.novo && efetivo.academias && editando.academias_usadas > efetivo.academias && (
              <Alert tom="warn" icon={Building2}>
                A pessoa já tem {numero(editando.academias_usadas)} academia(s), mais do que o novo limite. Nada é
                apagado — ela só não cria outras.
              </Alert>
            )}
            {!editando.novo && efetivo.filiais && editando.filiais_usadas > efetivo.filiais && (
              <Alert tom="warn" icon={MapPin}>
                A pessoa já tem {numero(editando.filiais_usadas)} unidades somando as academias, mais do que
                o novo limite. Nada é apagado — só não se abrem outras.
              </Alert>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}
