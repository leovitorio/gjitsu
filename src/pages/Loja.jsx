import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Check,
  MessageCircle,
  Minus,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  Search,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import EscolhaAcademia from '../components/EscolhaAcademia'
import CampoFotos, { apagarFotos, useCampoFotos } from '../components/CampoFotos'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { CATEGORIAS_PRODUTO, CATEGORIA_PRODUTO_MAP, STATUS_PEDIDO, TAMANHOS_PRESET } from '../lib/constants'
import { dataHora, linkWhatsapp, moeda, numero, primeiroNome } from '../lib/format'
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Empty,
  Input,
  Loading,
  Modal,
  Segmented,
  Select,
  Stat,
  Switch,
  Textarea,
} from '../components/ui'

/*
 * Loja da academia.
 *
 * A direção publica o que vende; quem participa da academia reserva pelo app
 * (tamanho, quantidade, observação). Não há pagamento online: a academia
 * confirma, entrega e marca como pago — o contato vai pelo WhatsApp.
 *
 * Estoque é opcional. Com número, o banco desconta a cada pedido e devolve no
 * cancelamento (pedir_produto e o trigger de pedidos_loja). Com o marketplace
 * ligado, o produto também aparece na página pública /marketplace.
 */

const precoFinal = (p) => Number(p.preco_promocional ?? p.preco)

function produtoVazio() {
  return {
    nome: '',
    descricao: '',
    categoria: 'KIMONO',
    preco: '',
    tamanhos: [],
    estoque: '',
    fotos: [],
    destaque: false,
    ativo: true,
    no_marketplace: true,
  }
}

function SeloEstoque({ estoque }) {
  if (estoque == null) return null
  if (estoque === 0) return <Badge tom="warn">Sem estoque · sob encomenda</Badge>
  if (estoque <= 3) return <Badge tom="warn">Últimas {estoque}</Badge>
  return <Badge>{numero(estoque)} em estoque</Badge>
}

export default function Loja() {
  const { profile } = useAuth()
  const { academiaId, academia, pode } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()
  const gestor = pode('gerenciarLoja')

  const [aba, setAba] = useState('vitrine')
  const [produtos, setProdutos] = useState([])
  const [meus, setMeus] = useState([])
  const [todos, setTodos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [aberto, setAberto] = useState(null)
  const [form, setForm] = useState(null)
  const [filtroPedidos, setFiltroPedidos] = useState('ABERTOS')

  const carregar = useCallback(async () => {
    if (!academiaId || !profile?.id) {
      setCarregando(false)
      return
    }
    setCarregando(true)

    const tarefas = [
      supabase
        .from('produtos')
        .select('*')
        .eq('academia_id', academiaId)
        .order('destaque', { ascending: false })
        .order('nome'),
      supabase
        .from('pedidos_loja')
        .select('*')
        .eq('academia_id', academiaId)
        .eq('user_id', profile.id)
        .order('created_at', { ascending: false })
        .limit(100),
    ]
    if (gestor) {
      tarefas.push(
        supabase
          .from('pedidos_loja')
          .select('*, usuario:profiles!pedidos_loja_user_id_fkey(nome, telefone, avatar_url)')
          .eq('academia_id', academiaId)
          .order('created_at', { ascending: false })
          .limit(300),
      )
    }

    const [p, m, t] = await Promise.all(tarefas)
    if (p.error) toastErro(traduzErro(p.error))
    setProdutos(p.data ?? [])
    setMeus(m.data ?? [])
    setTodos(t?.data ?? [])
    setCarregando(false)
  }, [academiaId, profile?.id, gestor, toastErro])

  useEffect(() => { carregar() }, [carregar])

  // trocou para uma academia onde não é da direção: as abas de gestão somem
  useEffect(() => {
    if (!gestor && (aba === 'gerir' || aba === 'pedidos')) setAba('vitrine')
  }, [gestor, aba])

  const aVenda = useMemo(() => produtos.filter((p) => p.ativo), [produtos])

  const vitrine = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return aVenda
      .filter((p) => !categoria || p.categoria === categoria)
      .filter((p) => !termo || `${p.nome} ${p.descricao ?? ''}`.toLowerCase().includes(termo))
  }, [aVenda, busca, categoria])

  const categoriasComProduto = useMemo(
    () => CATEGORIAS_PRODUTO.filter((c) => aVenda.some((p) => p.categoria === c.valor)),
    [aVenda],
  )

  const emAberto = (x) => x.status === 'PENDENTE' || x.status === 'CONFIRMADO'
  const abertos = todos.filter(emAberto)
  const pedidosFiltrados = todos.filter((x) => (filtroPedidos === 'ABERTOS' ? emAberto(x) : x.status === filtroPedidos))

  const abas = [
    { valor: 'vitrine', label: 'Produtos à venda' },
    { valor: 'meus', label: `Meus pedidos${meus.length ? ` (${meus.length})` : ''}` },
    ...(gestor
      ? [
          { valor: 'gerir', label: 'Gerenciar produtos' },
          { valor: 'pedidos', label: `Pedidos${abertos.length ? ` (${abertos.length})` : ''}` },
        ]
      : []),
  ]

  async function cancelarMeu(x) {
    const ok = await confirmar({
      titulo: 'Cancelar este pedido?',
      item: `${x.produto_nome}${x.tamanho ? ` · ${x.tamanho}` : ''} × ${x.quantidade}`,
      mensagem: 'A academia deixa de separar o produto para você.',
      tom: 'warn',
      confirmar: 'Cancelar pedido',
      cancelar: 'Voltar',
    })
    if (!ok) return
    const { error } = await supabase.rpc('cancelar_pedido_loja', { p_pedido: x.id })
    if (error) return toastErro(traduzErro(error))
    sucesso('Pedido cancelado.')
    carregar()
  }

  /*
   * `.select()` no fim: um UPDATE barrado pela RLS volta sem erro e sem linha,
   * e a tela diria "feito" sem nada ter mudado.
   */
  async function mudarPedido(x, mudanca, aviso) {
    if (mudanca.status === 'CANCELADO') {
      const ok = await confirmar({
        titulo: 'Cancelar este pedido?',
        item: `${x.usuario?.nome ?? 'Pedido'} · ${x.produto_nome} × ${x.quantidade}`,
        mensagem: 'Com estoque controlado, a quantidade volta para a loja. Avise a pessoa, se ainda não avisou.',
        tom: 'warn',
        confirmar: 'Cancelar pedido',
        cancelar: 'Voltar',
      })
      if (!ok) return
    }
    const { data: linhas, error } = await supabase.from('pedidos_loja').update(mudanca).eq('id', x.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou: os pedidos são tratados pela direção da academia.')
    if (aviso) sucesso(aviso)
    carregar()
  }

  async function alternarProduto(p) {
    const { data: linhas, error } = await supabase.from('produtos').update({ ativo: !p.ativo }).eq('id', p.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou: a loja é gerenciada pela direção da academia.')
    sucesso(p.ativo ? 'Produto tirado da loja.' : 'Produto de volta à venda.')
    carregar()
  }

  async function excluirProduto(p) {
    const ok = await confirmar({
      titulo: 'Excluir este produto?',
      item: p.nome,
      mensagem: 'Ele sai da loja e as fotos são apagadas. Os pedidos já feitos continuam registrados. Para só esconder, use "À venda".',
      confirmar: 'Excluir produto',
    })
    if (!ok) return
    const { data: linhas, error } = await supabase.from('produtos').delete().eq('id', p.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a exclusão: a loja é gerenciada pela direção da academia.')
    await apagarFotos('produtos', p.fotos)
    sucesso('Produto excluído.')
    carregar()
  }

  function mensagemPedido(x) {
    const quem = primeiroNome(x.usuario?.nome) || ''
    const item = `${x.produto_nome}${x.tamanho ? ` (${x.tamanho})` : ''} × ${x.quantidade}`
    const total = moeda(x.preco_unitario * x.quantidade)
    if (x.status === 'CONFIRMADO') {
      return `Olá, ${quem}! Seu pedido na loja da ${academia?.nome ?? 'academia'} está separado: ${item}, total ${total}. Pode retirar na recepção.`
    }
    if (x.encomenda) {
      return `Olá, ${quem}! Recebemos sua encomenda na loja da ${academia?.nome ?? 'academia'}: ${item}, total ${total}. Vamos providenciar e avisamos quando chegar.`
    }
    return `Olá, ${quem}! Recebemos seu pedido na loja da ${academia?.nome ?? 'academia'}: ${item}, total ${total}. Vamos combinar o pagamento e a retirada?`
  }

  return (
    <div className="page">
      <div className="page-head">
        <div className="page-actions">
          <Link to="/marketplace" className="btn">
            <Tag size={16} /> Marketplace
          </Link>
          {gestor && academiaId && (
            <Button variant="primary" icon={Plus} onClick={() => setForm(produtoVazio())}>Novo produto</Button>
          )}
        </div>
      </div>

      {!academiaId && <EscolhaAcademia acao="ver a loja" />}

      {academiaId && (
        <>
          {gestor && (
            <div className="grid grid-stats">
              <Stat label="Produtos à venda" value={numero(aVenda.length)} icon={ShoppingBag} tom="brand" />
              <Stat label="Pedidos em aberto" value={numero(abertos.length)} icon={Package} tom={abertos.length ? 'warn' : 'ok'} />
              <Stat
                label="A receber dos abertos"
                value={moeda(abertos.filter((x) => !x.pago).reduce((s, x) => s + x.preco_unitario * x.quantidade, 0))}
                icon={PackageCheck}
                tom="info"
              />
            </div>
          )}

          <Segmented value={aba} onChange={setAba} options={abas} />

          {carregando ? (
            <Loading texto="Abrindo a loja…" altura={300} />
          ) : aba === 'vitrine' ? (
            <>
              {aVenda.length > 0 && (
                <div className="lj-barra">
                  <div className="input-icon" style={{ flex: 1, minWidth: 200, maxWidth: 320 }}>
                    <Search size={16} />
                    <input className="input" placeholder="Buscar produto…" value={busca} onChange={(e) => setBusca(e.target.value)} />
                  </div>
                  {categoriasComProduto.length > 1 && (
                    <div className="lj-tams">
                      <button type="button" className={`lj-tam${categoria ? '' : ' on'}`} onClick={() => setCategoria('')}>Tudo</button>
                      {categoriasComProduto.map((c) => (
                        <button
                          key={c.valor}
                          type="button"
                          className={`lj-tam${categoria === c.valor ? ' on' : ''}`}
                          onClick={() => setCategoria(c.valor)}
                        >
                          {c.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {vitrine.length === 0 ? (
                <Card>
                  <Empty
                    icon={ShoppingBag}
                    title={aVenda.length ? 'Nada com esse filtro' : 'A loja ainda está vazia'}
                    action={gestor && !aVenda.length ? <Button variant="primary" icon={Plus} onClick={() => setForm(produtoVazio())}>Publicar o primeiro produto</Button> : null}
                  >
                    {aVenda.length
                      ? 'Mude a busca ou a categoria.'
                      : gestor
                        ? 'Publique kimonos, faixas, rash guards e o que mais a academia vende.'
                        : 'Quando a academia publicar produtos, eles aparecem aqui.'}
                  </Empty>
                </Card>
              ) : (
                <div className="lj-grade">
                  {vitrine.map((p) => {
                    // sem estoque o produto continua pedível: vira encomenda
                    const semEstoque = p.estoque === 0
                    return (
                      <button key={p.id} type="button" className="lj-card" onClick={() => setAberto(p)}>
                        <div className="lj-foto">
                          {p.fotos?.[0] ? <img src={p.fotos[0]} alt="" loading="lazy" /> : <ShoppingBag size={34} />}
                          {p.destaque && <span className="lj-selo">Destaque</span>}
                          {semEstoque && <span className="lj-selo lj-selo-esgotado">Sob encomenda</span>}
                        </div>
                        <div className="lj-info">
                          <span className="small dim">{CATEGORIA_PRODUTO_MAP[p.categoria]?.label}</span>
                          <b className="lj-nome">{p.nome}</b>
                          <div className="lj-preco">
                            {p.preco_promocional != null && <s>{moeda(p.preco)}</s>}
                            <b>{moeda(precoFinal(p))}</b>
                          </div>
                          {p.tamanhos?.length > 0 && <span className="small dim truncate">{p.tamanhos.join(' · ')}</span>}
                        </div>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          ) : aba === 'meus' ? (
            <Card>
              {meus.length === 0 ? (
                <Empty icon={Package} title="Nenhum pedido ainda">
                  Escolha um produto na loja e toque em "Reservar". Seus pedidos aparecem aqui.
                </Empty>
              ) : (
                <div className="lista-presencas">
                  {meus.map((x) => (
                    <div key={x.id} className="presenca-linha lj-linha">
                      <div className="lj-linha-txt">
                        <div className="person-name truncate">
                          {x.produto_nome}
                          {x.tamanho ? ` · ${x.tamanho}` : ''} × {x.quantidade}
                        </div>
                        <div className="small dim">
                          {moeda(x.preco_unitario * x.quantidade)} · {dataHora(x.created_at)}
                          {x.encomenda ? ' · encomenda' : ''}
                          {x.pago ? ' · pago' : ''}
                        </div>
                        {x.observacao && <div className="small xp-msg">“{x.observacao}”</div>}
                      </div>
                      <Badge tom={STATUS_PEDIDO[x.status]?.tom}>{STATUS_PEDIDO[x.status]?.label ?? x.status}</Badge>
                      {x.status === 'PENDENTE' && (
                        <Button size="sm" variant="ghost" icon={X} onClick={() => cancelarMeu(x)}>Cancelar</Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ) : aba === 'gerir' ? (
            <Card>
              {produtos.length === 0 ? (
                <Empty icon={ShoppingBag} title="Nenhum produto cadastrado" action={<Button variant="primary" icon={Plus} onClick={() => setForm(produtoVazio())}>Novo produto</Button>}>
                  Cadastre o que a academia vende, com fotos, tamanhos e, se quiser, o estoque.
                </Empty>
              ) : (
                <div className="lista-presencas">
                  {produtos.map((p) => (
                    <div key={p.id} className="presenca-linha lj-linha" style={{ opacity: p.ativo ? 1 : 0.6 }}>
                      <span className="lj-thumb">
                        {p.fotos?.[0] ? <img src={p.fotos[0]} alt="" loading="lazy" /> : <ShoppingBag size={18} />}
                      </span>
                      <div className="lj-linha-txt">
                        <div className="person-name truncate">
                          {p.nome}
                          {p.destaque && <Star size={13} style={{ display: 'inline', marginLeft: 6, color: 'var(--warn)', verticalAlign: -1 }} />}
                        </div>
                        <div className="small dim truncate">
                          {CATEGORIA_PRODUTO_MAP[p.categoria]?.label} · {moeda(precoFinal(p))}
                          {p.preco_promocional != null ? ` (de ${moeda(p.preco)})` : ''}
                          {p.tamanhos?.length ? ` · ${p.tamanhos.join(', ')}` : ''}
                          {p.no_marketplace ? ' · no marketplace' : ''}
                        </div>
                      </div>
                      <SeloEstoque estoque={p.estoque} />
                      <Switch label="À venda" checked={p.ativo} onChange={() => alternarProduto(p)} />
                      <div className="row-tight" style={{ gap: 6 }}>
                        <Button
                          size="sm"
                          icon={Pencil}
                          onClick={() => setForm({
                            ...p,
                            descricao: p.descricao ?? '',
                            preco: String(p.preco),
                            estoque: p.estoque == null ? '' : String(p.estoque),
                            tamanhos: p.tamanhos ?? [],
                            fotos: p.fotos ?? [],
                            no_marketplace: p.no_marketplace ?? true,
                          })}
                        >
                          Editar
                        </Button>
                        <Button size="sm" variant="danger" icon={Trash2} title="Excluir" aria-label={`Excluir ${p.nome}`} onClick={() => excluirProduto(p)} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          ) : (
            <>
              <Segmented
                value={filtroPedidos}
                onChange={setFiltroPedidos}
                options={[
                  { valor: 'ABERTOS', label: `Em aberto (${abertos.length})` },
                  { valor: 'ENTREGUE', label: 'Entregues' },
                  { valor: 'CANCELADO', label: 'Cancelados' },
                ]}
              />
              <Card>
                {pedidosFiltrados.length === 0 ? (
                  <Empty icon={Package} title={filtroPedidos === 'ABERTOS' ? 'Nenhum pedido em aberto' : 'Nada por aqui'}>
                    {filtroPedidos === 'ABERTOS' ? 'Quando alguém reservar um produto, o pedido aparece aqui.' : 'Os pedidos tratados ficam registrados nesta lista.'}
                  </Empty>
                ) : (
                  <div className="lista-presencas">
                    {pedidosFiltrados.map((x) => {
                      const whats = linkWhatsapp(x.usuario?.telefone, mensagemPedido(x))
                      return (
                        <div key={x.id} className="presenca-linha lj-linha">
                          <Avatar nome={x.usuario?.nome} url={x.usuario?.avatar_url} size="sm" />
                          <div className="lj-linha-txt">
                            <div className="person-name truncate">{x.usuario?.nome ?? '—'}</div>
                            <div className="small dim">
                              {x.produto_nome}
                              {x.tamanho ? ` · ${x.tamanho}` : ''} × {x.quantidade} · <b>{moeda(x.preco_unitario * x.quantidade)}</b>
                              {x.encomenda && <> · <b className="mk-encomenda">encomenda — providenciar</b></>}
                            </div>
                            {x.observacao && <div className="small xp-msg">“{x.observacao}”</div>}
                            <div className="small dim">{dataHora(x.created_at)}</div>
                          </div>
                          <Badge tom={STATUS_PEDIDO[x.status]?.tom}>{STATUS_PEDIDO[x.status]?.label ?? x.status}</Badge>
                          {x.status !== 'CANCELADO' && (
                            <Switch
                              label="Pago"
                              checked={x.pago}
                              onChange={(e) => mudarPedido(x, { pago: e.target.checked }, e.target.checked ? 'Pagamento registrado.' : null)}
                            />
                          )}
                          <div className="row-tight" style={{ gap: 6 }}>
                            {whats && (
                              <a className="btn btn-sm" href={whats} target="_blank" rel="noopener noreferrer" title="Falar pelo WhatsApp" aria-label={`Falar com ${x.usuario?.nome} pelo WhatsApp`}>
                                <MessageCircle size={14} />
                              </a>
                            )}
                            {x.status === 'PENDENTE' && (
                              <Button size="sm" variant="primary" icon={Check} onClick={() => mudarPedido(x, { status: 'CONFIRMADO' }, 'Pedido separado.')}>
                                Separar
                              </Button>
                            )}
                            {x.status === 'CONFIRMADO' && (
                              <Button size="sm" icon={PackageCheck} onClick={() => mudarPedido(x, { status: 'ENTREGUE' }, 'Pedido entregue.')}>
                                Entregue
                              </Button>
                            )}
                            {emAberto(x) && (
                              <Button size="sm" variant="ghost" icon={X} title="Cancelar" aria-label="Cancelar pedido" onClick={() => mudarPedido(x, { status: 'CANCELADO' }, 'Pedido cancelado.')} />
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </Card>
            </>
          )}
        </>
      )}

      <DetalheProduto
        produto={aberto}
        onClose={() => setAberto(null)}
        onPedido={() => { setAberto(null); setAba('meus'); carregar() }}
      />

      {form && (
        <FormProduto
          inicial={form}
          academiaId={academiaId}
          onClose={() => setForm(null)}
          onSalvo={() => { setForm(null); carregar() }}
        />
      )}
    </div>
  )
}

/* -------------------------- Detalhe e reserva --------------------------- */
function DetalheProduto({ produto, onClose, onPedido }) {
  const { sucesso, erro: toastErro } = useToast()
  const [foto, setFoto] = useState(0)
  const [tamanho, setTamanho] = useState('')
  const [qtd, setQtd] = useState(1)
  const [obs, setObs] = useState('')
  const [enviando, setEnviando] = useState(false)

  useEffect(() => {
    setFoto(0)
    setTamanho('')
    setQtd(1)
    setObs('')
  }, [produto?.id])

  const maxQtd = 20
  // sem estoque suficiente o pedido vira encomenda: a academia compra e avisa
  const encomenda = produto?.estoque != null && produto.estoque < qtd

  async function pedir() {
    if (produto.tamanhos?.length && !tamanho) return toastErro('Escolha o tamanho.')
    setEnviando(true)
    const { data: r, error } = await supabase.rpc('pedir_produto', {
      p_produto: produto.id,
      p_tamanho: tamanho || null,
      p_quantidade: qtd,
      p_observacao: obs.trim() || null,
    })
    setEnviando(false)
    if (error) return toastErro(traduzErro(error))
    sucesso(
      r?.encomenda
        ? 'Encomenda feita! A academia vai providenciar o produto e avisar quando chegar.'
        : 'Pedido enviado! A academia vai separar e combinar o pagamento com você.',
    )
    onPedido()
  }

  return (
    <Modal
      open={Boolean(produto)}
      onClose={onClose}
      title={produto?.nome ?? ''}
      subtitle={produto ? CATEGORIA_PRODUTO_MAP[produto.categoria]?.label : ''}
      largura={760}
      footer={
        produto && (
          <>
            <Button variant="ghost" onClick={onClose}>Fechar</Button>
            <Button variant="primary" icon={ShoppingBag} loading={enviando} onClick={pedir}>
              {encomenda ? 'Encomendar' : 'Reservar'} · {moeda(precoFinal(produto) * qtd)}
            </Button>
          </>
        )
      }
    >
      {produto && (
        <div className="modal-body">
          <div className="lj-detalhe">
            <Galeria fotos={produto.fotos} alt={produto.nome} atual={foto} onEscolher={setFoto} />

            <div className="col" style={{ gap: 14 }}>
              <div className="lj-preco lj-preco-grande">
                {produto.preco_promocional != null && <s>{moeda(produto.preco)}</s>}
                <b>{moeda(precoFinal(produto))}</b>
                <SeloEstoque estoque={produto.estoque} />
              </div>

              {produto.descricao && <p className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{produto.descricao}</p>}

              {produto.tamanhos?.length > 0 && (
                <div className="col" style={{ gap: 8 }}>
                  <span className="field-label">Tamanho</span>
                  <div className="lj-tams">
                    {produto.tamanhos.map((t) => (
                      <button key={t} type="button" className={`lj-tam${tamanho === t ? ' on' : ''}`} onClick={() => setTamanho(t)} aria-pressed={tamanho === t}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="col" style={{ gap: 8 }}>
                  <span className="field-label">Quantidade</span>
                  <div className="lj-qtd">
                    <button type="button" className="icon-btn" onClick={() => setQtd((q) => Math.max(1, q - 1))} aria-label="Menos um">
                      <Minus size={16} />
                    </button>
                    <b aria-live="polite">{qtd}</b>
                    <button type="button" className="icon-btn" onClick={() => setQtd((q) => Math.min(maxQtd, q + 1))} aria-label="Mais um">
                      <Plus size={16} />
                    </button>
                  </div>
                </div>

              <Textarea
                label="Observação (opcional)"
                rows={2}
                maxLength={300}
                placeholder="Ex.: prefiro retirar na unidade Zona Norte"
                value={obs}
                onChange={(e) => setObs(e.target.value)}
              />

              {encomenda ? (
                <Alert tom="warn" icon={Package}>
                  {produto.estoque === 0
                    ? 'Sem estoque agora: o pedido vai como encomenda.'
                    : `Só há ${produto.estoque} em estoque: o pedido vai como encomenda.`}{' '}
                  A academia providencia o produto, avisa quando chegar e combina o pagamento com você.
                </Alert>
              ) : (
                <Alert tom="info" icon={Package}>
                  É uma reserva: a academia separa o produto e combina com você o pagamento e a retirada.
                </Alert>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

/** Foto grande e miniaturas — a loja e o marketplace mostram igual. */
export function Galeria({ fotos, alt, atual, onEscolher }) {
  return (
    <div className="lj-galeria">
      <div className="lj-galeria-principal">
        {fotos?.[atual] ? <img src={fotos[atual]} alt={alt} /> : <ShoppingBag size={48} />}
      </div>
      {fotos?.length > 1 && (
        <div className="lj-miniaturas">
          {fotos.map((u, i) => (
            <button key={u} type="button" className={i === atual ? 'on' : ''} onClick={() => onEscolher(i)} aria-label={`Foto ${i + 1}`}>
              <img src={u} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/* ------------------------- Cadastro do produto -------------------------- */
function FormProduto({ inicial, academiaId, onClose, onSalvo }) {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const [f, setF] = useState(inicial)
  const [novoTam, setNovoTam] = useState('')
  const [salvando, setSalvando] = useState(false)
  // a pasta é a academia: é por ela que a policy do bucket libera a direção
  const fotos = useCampoFotos({ bucket: 'produtos', pasta: academiaId, inicial: inicial.fotos })

  const set = (m) => setF((x) => ({ ...x, ...m }))

  function incluirTamanhos(lista) {
    setF((x) => ({ ...x, tamanhos: [...new Set([...x.tamanhos, ...lista])] }))
  }

  function incluirTamanho() {
    const t = novoTam.trim().toUpperCase()
    if (!t) return
    incluirTamanhos([t])
    setNovoTam('')
  }

  function cancelar() {
    fotos.descartar()
    onClose()
  }

  /*
   * `.select()` no fim: um INSERT/UPDATE barrado pela RLS pode voltar sem erro
   * e sem linha, e a tela diria "publicado" sem nada ter sido gravado.
   */
  async function salvar() {
    const preco = Number(f.preco)
    if (f.nome.trim().length < 2) return toastErro('Dê um nome ao produto.')
    if (f.preco === '' || !(preco >= 0)) return toastErro('Informe o preço.')

    const payload = {
      academia_id: academiaId,
      nome: f.nome.trim(),
      descricao: f.descricao?.trim() || null,
      categoria: f.categoria,
      preco,
      // o cadastro não tem mais preço promocional: salvar limpa o que houver
      preco_promocional: null,
      tamanhos: f.tamanhos,
      estoque: f.estoque === '' ? null : Math.max(0, Math.floor(Number(f.estoque))),
      fotos: fotos.fotos,
      destaque: f.destaque,
      ativo: f.ativo,
      no_marketplace: f.no_marketplace,
    }

    setSalvando(true)
    const r = f.id
      ? await supabase.from('produtos').update(payload).eq('id', f.id).select('id')
      : await supabase.from('produtos').insert({ ...payload, created_by: profile.id }).select('id')
    setSalvando(false)

    if (r.error) return toastErro(traduzErro(r.error))
    if (!r.data?.length) return toastErro('O banco recusou: a loja é gerenciada pela direção da academia.')

    fotos.confirmar()
    sucesso(f.id ? 'Produto atualizado.' : 'Produto publicado na loja.')
    onSalvo()
  }

  return (
    <Modal
      open
      onClose={cancelar}
      title={f.id ? 'Editar produto' : 'Novo produto'}
      subtitle="Aparece na loja para quem participa da academia."
      largura={720}
      footer={
        <>
          <Button variant="ghost" onClick={cancelar}>Cancelar</Button>
          <Button variant="primary" icon={ShoppingBag} loading={salvando} disabled={fotos.enviando} onClick={salvar}>
            {f.id ? 'Salvar produto' : 'Publicar na loja'}
          </Button>
        </>
      }
    >
      <form className="modal-body" onSubmit={(e) => e.preventDefault()}>
        <CampoFotos ctl={fotos} tituloAjuste="Enquadrar a foto do produto" />

        <div className="form-grid">
          <Input label="Nome" span2 maxLength={120} placeholder="Ex.: Kimono trançado branco" value={f.nome} onChange={(e) => set({ nome: e.target.value })} />
          <Select
            label="Categoria"
            value={f.categoria}
            onChange={(e) => set({ categoria: e.target.value })}
            options={CATEGORIAS_PRODUTO.map((c) => ({ value: c.valor, label: c.label }))}
          />
          <Input label="Preço (R$)" type="number" step="0.01" min="0" value={f.preco} onChange={(e) => set({ preco: e.target.value })} />
          <Input
            label="Estoque (opcional)"
            span2
            type="number"
            min="0"
            placeholder="Sem controle"
            value={f.estoque}
            hint="Vazio = sem controle. Cada pedido desconta; cancelado devolve. Sem estoque, o pedido vira encomenda."
            onChange={(e) => set({ estoque: e.target.value })}
          />
          <Textarea label="Descrição" span2 rows={3} maxLength={1000} value={f.descricao} onChange={(e) => set({ descricao: e.target.value })} />
        </div>

        <div className="col" style={{ gap: 8 }}>
          <span className="field-label">Tamanhos (opcional)</span>
          <div className="av-atalhos">
            {TAMANHOS_PRESET.map((t) => (
              <Button key={t.label} size="sm" onClick={() => incluirTamanhos(t.tamanhos)}>{t.label}</Button>
            ))}
            {f.tamanhos.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => set({ tamanhos: [] })}>Limpar</Button>
            )}
          </div>
          <div className="lj-tams">
            {f.tamanhos.map((t) => (
              <span key={t} className="lj-tam on">
                {t}
                <button type="button" onClick={() => set({ tamanhos: f.tamanhos.filter((x) => x !== t) })} aria-label={`Tirar o tamanho ${t}`}>
                  <X size={12} />
                </button>
              </span>
            ))}
            <div className="lj-tam-novo">
              <input
                className="input"
                placeholder="Outro (ex.: A2)"
                maxLength={10}
                value={novoTam}
                onChange={(e) => setNovoTam(e.target.value)}
                onKeyDown={(e) => {
                  // Enter aqui só inclui o tamanho na lista; nada é salvo
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    incluirTamanho()
                  }
                }}
              />
              <Button size="sm" icon={Plus} onClick={incluirTamanho}>Incluir</Button>
            </div>
          </div>
        </div>

        <div className="row" style={{ gap: 18, flexWrap: 'wrap' }}>
          <Switch label="Destaque (aparece primeiro)" checked={f.destaque} onChange={(e) => set({ destaque: e.target.checked })} />
          <Switch label="À venda" checked={f.ativo} onChange={(e) => set({ ativo: e.target.checked })} />
          <Switch
            label="Mostrar no marketplace público"
            checked={f.no_marketplace}
            onChange={(e) => set({ no_marketplace: e.target.checked })}
          />
        </div>
      </form>
    </Modal>
  )
}
