import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  Check,
  Gift,
  LogIn,
  MapPin,
  MessageCircle,
  Pause,
  Pencil,
  Play,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  Trash2,
  X,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useCarga } from '../lib/aoVivo'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { CATEGORIAS_PRODUTO, CATEGORIA_PRODUTO_MAP, CONDICOES_ANUNCIO, CONDICAO_ANUNCIO_MAP } from '../lib/constants'
import { dataHora, linkWhatsapp, moeda, numero, somenteDigitos } from '../lib/format'
import { Alert, Badge, Button, Card, Empty, Input, Loading, Modal, Segmented, Select, Switch, Textarea } from '../components/ui'
import CampoFotos, { apagarFotos, useCampoFotos } from '../components/CampoFotos'
import { LogoMark } from '../components/Logo'
import { Galeria } from './Loja'

/*
 * Marketplace PÚBLICO do jiu-jitsu.
 *
 * Duas fontes na mesma vitrine: os anúncios das pessoas (o kimono que não
 * serve mais, a mochila, o rash guard — à venda ou para doação) e os produtos
 * das lojas das academias que a direção deixou aparecer aqui.
 *
 * Qualquer um vê, sem login: quem lê é public.marketplace(), que devolve só o
 * que o item mostra. Anunciar exige conta. Não há pagamento pelo app — a
 * conversa vai pelo WhatsApp que o anunciante informou.
 */

const TIPOS = [
  { valor: '', label: 'Tudo' },
  { valor: 'VENDA', label: 'À venda' },
  { valor: 'DOACAO', label: 'Doações' },
  { valor: 'LOJA', label: 'Lojas das academias' },
]

/** Sem acento e em minúsculas: "mochila" encontra "Mochíla". */
const normalizar = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

const precoDe = (it) => Number(it.preco_promocional ?? it.preco)
const lugarDe = (it) => [it.cidade, it.uf].filter(Boolean).join('/')

function anuncioVazio(profile) {
  return {
    titulo: '',
    descricao: '',
    categoria: 'KIMONO',
    tipo: 'VENDA',
    preco: '',
    condicao: 'USADO',
    tamanho: '',
    cidade: '',
    uf: '',
    whatsapp: profile?.telefone ?? '',
    fotos: [],
    aceite: false,
  }
}

export default function Marketplace() {
  const { autenticado, profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  // /marketplace e /marketplace/meus. As abas continuam aqui, além do submenu do
  // painel: esta página é pública e abre sem a barra lateral.
  const navigate = useNavigate()
  const modo = useParams().secao === 'meus' ? 'meus' : 'explorar'
  const setModo = (m) => navigate(m === 'meus' ? '/marketplace/meus' : '/marketplace')
  const [itens, setItens] = useState([])
  const [meus, setMeus] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState(null)
  const [busca, setBusca] = useState('')
  const [tipo, setTipo] = useState('')
  const [categoria, setCategoria] = useState('')
  const [uf, setUf] = useState('')
  const [detalhe, setDetalhe] = useState(null)
  const [form, setForm] = useState(null)

  const buscar = useCallback(async (vale) => {
    const [mk, mine] = await Promise.all([
      supabase.rpc('marketplace'),
      autenticado && profile?.id
        ? supabase.from('anuncios').select('*').eq('user_id', profile.id).order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
    ])
    if (!vale(mk, mine)) return
    if (mk.error) setErro(traduzErro(mk.error))
    setItens(mk.data ?? [])
    setMeus(mine.data ?? [])
    setCarregando(false)
  }, [autenticado, profile?.id])

  const carregar = useCarga(buscar, ['anuncios'], setCarregando)

  const ufs = useMemo(() => [...new Set(itens.map((i) => i.uf).filter(Boolean))].sort(), [itens])

  const filtrados = useMemo(() => {
    const termo = normalizar(busca.trim())
    return itens.filter((it) => {
      if (tipo === 'VENDA' && !(it.origem === 'ANUNCIO' && it.tipo === 'VENDA')) return false
      if (tipo === 'DOACAO' && it.tipo !== 'DOACAO') return false
      if (tipo === 'LOJA' && it.origem !== 'LOJA') return false
      if (categoria && it.categoria !== categoria) return false
      if (uf && it.uf !== uf) return false
      if (!termo) return true
      return normalizar([it.titulo, it.descricao, it.vendedor, it.cidade].join(' ')).includes(termo)
    })
  }, [itens, busca, tipo, categoria, uf])

  const numeros = useMemo(
    () => ({
      anuncios: itens.filter((i) => i.origem === 'ANUNCIO').length,
      doacoes: itens.filter((i) => i.tipo === 'DOACAO').length,
      lojas: new Set(itens.filter((i) => i.origem === 'LOJA').map((i) => i.academia_slug)).size,
    }),
    [itens],
  )

  const filtrando = Boolean(busca || tipo || categoria || uf)
  const limpar = () => { setBusca(''); setTipo(''); setCategoria(''); setUf('') }

  async function mudarStatus(a, status, aviso) {
    const { data: linhas, error } = await supabase.from('anuncios').update({ status }).eq('id', a.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a alteração deste anúncio.')
    sucesso(aviso)
    carregar()
  }

  async function encerrar(a) {
    const ok = await confirmar({
      titulo: a.tipo === 'DOACAO' ? 'Marcar como doado?' : 'Marcar como vendido?',
      item: a.titulo,
      mensagem: 'O anúncio sai do marketplace e fica no seu histórico.',
      tom: 'ok',
      confirmar: a.tipo === 'DOACAO' ? 'Foi doado' : 'Foi vendido',
      cancelar: 'Voltar',
    })
    if (ok) mudarStatus(a, 'ENCERRADO', 'Anúncio encerrado. Que bom!')
  }

  async function excluir(a) {
    const ok = await confirmar({
      titulo: 'Excluir este anúncio?',
      item: a.titulo,
      mensagem: 'O anúncio e as fotos são apagados de vez.',
      confirmar: 'Excluir anúncio',
    })
    if (!ok) return
    const { data: linhas, error } = await supabase.from('anuncios').delete().eq('id', a.id).select('id')
    if (error) return toastErro(traduzErro(error))
    if (!linhas?.length) return toastErro('O banco recusou a exclusão deste anúncio.')
    await apagarFotos('anuncios', a.fotos)
    sucesso('Anúncio excluído.')
    carregar()
  }

  function editar(a) {
    setForm({
      ...a,
      descricao: a.descricao ?? '',
      preco: a.preco == null ? '' : String(a.preco),
      tamanho: a.tamanho ?? '',
      cidade: a.cidade ?? '',
      uf: a.uf ?? '',
      fotos: a.fotos ?? [],
      aceite: true,
    })
  }

  return (
    <div className="vt">
      <header className="mapa-topo vt-topo">
        <Link to={autenticado ? '/' : '/sobre'} className="row-tight" style={{ gap: 10 }}>
          <LogoMark size={34} />
          <div>
            <div className="brand-name">GJITSU</div>
            <div className="brand-sub">Marketplace</div>
          </div>
        </Link>

        <div className="vt-topo-links">
          <Link to="/vitrine" className="btn btn-ghost">
            <Store size={16} /> Academias
          </Link>
          <Link to={autenticado ? '/' : '/login'} className="btn btn-primary">
            <LogIn size={16} /> {autenticado ? 'Ir para o painel' : 'Entrar'}
          </Link>
        </div>
      </header>

      <main className="vt-corpo">
        <section className="vt-hero">
          <Badge tom="brand"><Tag size={12} /> Marketplace</Badge>
          <h1>Compre, venda e doe material de jiu-jitsu</h1>
          <p>
            Kimonos, faixas, rash guards, mochilas — anunciados por quem treina e pelas lojas das
            academias. A conversa é direto com quem anunciou, pelo WhatsApp.
          </p>
          <div className="vt-numeros">
            <div><b>{numero(numeros.anuncios)}</b><span>anúncio(s)</span></div>
            <div><b>{numero(numeros.doacoes)}</b><span>doação(ões)</span></div>
            <div><b>{numero(numeros.lojas)}</b><span>loja(s) de academia</span></div>
          </div>
          <div className="row-tight" style={{ gap: 8, flexWrap: 'wrap' }}>
            {autenticado ? (
              <Button variant="primary" icon={Plus} onClick={() => setForm(anuncioVazio(profile))}>Anunciar</Button>
            ) : (
              <Link to="/login" className="btn btn-primary">
                <Plus size={16} /> Entre para anunciar
              </Link>
            )}
            {autenticado && (
              <Segmented
                value={modo}
                onChange={setModo}
                options={[
                  { valor: 'explorar', label: 'Explorar' },
                  { valor: 'meus', label: `Meus anúncios${meus.length ? ` (${meus.length})` : ''}` },
                ]}
              />
            )}
          </div>
        </section>

        {carregando ? (
          <Loading texto="Abrindo o marketplace…" altura={320} />
        ) : erro ? (
          <Card className="card-pad">
            <Empty icon={Tag} title="Não foi possível abrir o marketplace">{erro}</Empty>
          </Card>
        ) : modo === 'meus' && autenticado ? (
          <Card>
            {meus.length === 0 ? (
              <Empty icon={Tag} title="Você ainda não anunciou nada" action={<Button variant="primary" icon={Plus} onClick={() => setForm(anuncioVazio(profile))}>Anunciar</Button>}>
                Aquele kimono que não serve mais pode ser o primeiro de alguém.
              </Empty>
            ) : (
              <div className="lista-presencas">
                {meus.map((a) => (
                  <div key={a.id} className="presenca-linha lj-linha" style={{ opacity: a.status === 'ATIVO' ? 1 : 0.65 }}>
                    <span className="lj-thumb">
                      {a.fotos?.[0] ? <img src={a.fotos[0]} alt="" loading="lazy" /> : <Tag size={18} />}
                    </span>
                    <div className="lj-linha-txt">
                      <div className="person-name truncate">{a.titulo}</div>
                      <div className="small dim truncate">
                        {a.tipo === 'DOACAO' ? 'Doação' : moeda(a.preco)} · {CONDICAO_ANUNCIO_MAP[a.condicao]?.label}
                        {lugarDe(a) ? ` · ${lugarDe(a)}` : ''} · {dataHora(a.created_at)}
                      </div>
                    </div>
                    <Badge tom={a.status === 'ATIVO' ? 'ok' : a.status === 'PAUSADO' ? 'warn' : undefined}>
                      {a.status === 'ATIVO' ? 'No ar' : a.status === 'PAUSADO' ? 'Pausado' : a.tipo === 'DOACAO' ? 'Doado' : 'Vendido'}
                    </Badge>
                    <div className="row-tight" style={{ gap: 6 }}>
                      {a.status !== 'ENCERRADO' && (
                        <>
                          <Button size="sm" icon={Pencil} onClick={() => editar(a)}>Editar</Button>
                          {a.status === 'ATIVO' ? (
                            <Button size="sm" variant="ghost" icon={Pause} onClick={() => mudarStatus(a, 'PAUSADO', 'Anúncio pausado: ele sai do marketplace até você reativar.')}>Pausar</Button>
                          ) : (
                            <Button size="sm" variant="ghost" icon={Play} onClick={() => mudarStatus(a, 'ATIVO', 'Anúncio de volta ao marketplace.')}>Reativar</Button>
                          )}
                          <Button size="sm" variant="ghost" icon={Check} onClick={() => encerrar(a)}>
                            {a.tipo === 'DOACAO' ? 'Doado' : 'Vendido'}
                          </Button>
                        </>
                      )}
                      <Button size="sm" variant="danger" icon={Trash2} title="Excluir" aria-label={`Excluir ${a.titulo}`} onClick={() => excluir(a)} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        ) : (
          <>
            <div className="vt-filtros">
              <div className="input-icon vt-busca">
                <Search size={16} />
                <input
                  className="input"
                  placeholder="Kimono, faixa, mochila, cidade…"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  aria-label="Buscar"
                />
                {busca && (
                  <button className="mapa-limpar" onClick={() => setBusca('')} aria-label="Limpar busca">
                    <X size={14} />
                  </button>
                )}
              </div>
              {ufs.length > 1 && (
                <div style={{ minWidth: 150 }}>
                  <Select
                    value={uf}
                    onChange={(e) => setUf(e.target.value)}
                    options={[{ value: '', label: 'Todo o Brasil' }, ...ufs.map((u) => ({ value: u, label: u }))]}
                    aria-label="Filtrar por estado"
                  />
                </div>
              )}
              <Segmented value={tipo} onChange={setTipo} options={TIPOS} />
            </div>

            <div className="lj-tams">
              <button type="button" className={`lj-tam${categoria ? '' : ' on'}`} onClick={() => setCategoria('')}>Todas</button>
              {CATEGORIAS_PRODUTO.map((c) => (
                <button key={c.valor} type="button" className={`lj-tam${categoria === c.valor ? ' on' : ''}`} onClick={() => setCategoria(c.valor)}>
                  {c.label}
                </button>
              ))}
            </div>

            {filtrados.length === 0 ? (
              <Card className="card-pad">
                <Empty
                  icon={Tag}
                  title={itens.length ? 'Nada encontrado' : 'O marketplace ainda está vazio'}
                  action={filtrando && <Button size="sm" variant="primary" onClick={limpar}>Limpar filtros</Button>}
                >
                  {itens.length
                    ? 'Tente outra palavra, outra categoria ou outro estado.'
                    : 'Seja o primeiro: anuncie o material que você não usa mais.'}
                </Empty>
              </Card>
            ) : (
              <div className="lj-grade">
                {filtrados.map((it) => (
                  <button key={`${it.origem}-${it.item_id}`} type="button" className="lj-card" onClick={() => setDetalhe(it)}>
                    <div className="lj-foto">
                      {it.fotos?.[0] ? <img src={it.fotos[0]} alt="" loading="lazy" /> : <Tag size={34} />}
                      {it.tipo === 'DOACAO' && <span className="lj-selo mk-selo-doacao"><Gift size={11} /> Doação</span>}
                      {it.origem === 'LOJA' && <span className="lj-selo mk-selo-loja"><Store size={11} /> Loja</span>}
                    </div>
                    <div className="lj-info">
                      <span className="small dim truncate">
                        {CATEGORIA_PRODUTO_MAP[it.categoria]?.label} · {CONDICAO_ANUNCIO_MAP[it.condicao]?.label}
                      </span>
                      <b className="lj-nome">{it.titulo}</b>
                      <div className="lj-preco">
                        {it.tipo === 'DOACAO' ? (
                          <b className="mk-doacao">Grátis</b>
                        ) : (
                          <>
                            {it.preco_promocional != null && <s>{moeda(it.preco)}</s>}
                            <b>{moeda(precoDe(it))}</b>
                          </>
                        )}
                      </div>
                      <span className="small dim truncate mk-local">
                        {lugarDe(it) && <><MapPin size={11} /> {lugarDe(it)} · </>}
                        {it.origem === 'LOJA' ? it.vendedor : it.vendedor ?? 'Anunciante'}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </main>

      <DetalheItem item={detalhe} onClose={() => setDetalhe(null)} />

      {form && (
        <FormAnuncio
          inicial={form}
          onClose={() => setForm(null)}
          onSalvo={() => { setForm(null); setModo('meus'); carregar() }}
        />
      )}
    </div>
  )
}

/* ------------------------------ o item ---------------------------------- */
function DetalheItem({ item: it, onClose }) {
  const [foto, setFoto] = useState(0)
  useEffect(() => { setFoto(0) }, [it?.item_id])

  const loja = it?.origem === 'LOJA'
  const texto = it
    ? loja
      ? `Olá! Vi o produto "${it.titulo}" da loja de vocês no marketplace do GJITSU. Ainda tem disponível?`
      : `Olá! Vi seu anúncio "${it.titulo}" no marketplace do GJITSU. Ainda está disponível?`
    : ''
  const whats = it ? linkWhatsapp(it.contato, texto) : null

  return (
    <Modal
      open={Boolean(it)}
      onClose={onClose}
      title={it?.titulo ?? ''}
      subtitle={it ? (loja ? `Loja da academia ${it.vendedor}` : `Anunciado por ${it.vendedor ?? 'um usuário do GJITSU'}`) : ''}
      largura={760}
      footer={
        it && (
          <>
            <Button variant="ghost" onClick={onClose}>Fechar</Button>
            {whats ? (
              <a className="btn btn-primary" href={whats} target="_blank" rel="noopener noreferrer">
                <MessageCircle size={16} /> {loja ? 'Falar com a academia' : 'Falar pelo WhatsApp'}
              </a>
            ) : (
              <span className="small dim">Sem contato informado.</span>
            )}
          </>
        )
      }
    >
      {it && (
        <div className="modal-body">
          <div className="lj-detalhe">
            <Galeria fotos={it.fotos} alt={it.titulo} atual={foto} onEscolher={setFoto} />

            <div className="col" style={{ gap: 14 }}>
              <div className="lj-preco lj-preco-grande">
                {it.tipo === 'DOACAO' ? (
                  <b className="mk-doacao">Doação</b>
                ) : (
                  <>
                    {it.preco_promocional != null && <s>{moeda(it.preco)}</s>}
                    <b>{moeda(precoDe(it))}</b>
                  </>
                )}
              </div>

              <div className="vt-tags">
                <Badge>{CATEGORIA_PRODUTO_MAP[it.categoria]?.label}</Badge>
                <Badge tom={it.condicao === 'NOVO' ? 'ok' : undefined}>{CONDICAO_ANUNCIO_MAP[it.condicao]?.label}</Badge>
                {it.tamanhos?.map((t) => <Badge key={t} tom="accent">{t}</Badge>)}
              </div>

              {lugarDe(it) && (
                <span className="small dim row-tight" style={{ gap: 5 }}>
                  <MapPin size={13} /> {lugarDe(it)}
                </span>
              )}

              {it.descricao && <p className="small muted" style={{ whiteSpace: 'pre-wrap' }}>{it.descricao}</p>}

              {loja && it.academia_slug && (
                <Link to={`/vitrine/${it.academia_slug}`} className="btn btn-sm btn-ghost" onClick={onClose}>
                  <Store size={14} /> Conhecer a academia
                </Link>
              )}

              <Alert tom="info" icon={ShieldCheck}>
                {loja
                  ? 'O produto é vendido pela academia: pagamento e retirada são combinados com ela.'
                  : 'Combine a entrega em local público e movimentado, veja o material antes de pagar e desconfie de pedidos de pagamento adiantado.'}
              </Alert>
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

/* ----------------------------- anunciar --------------------------------- */
function FormAnuncio({ inicial, onClose, onSalvo }) {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const [f, setF] = useState(inicial)
  const [salvando, setSalvando] = useState(false)
  // a pasta é a pessoa: a policy do bucket só deixa escrever na própria
  const fotos = useCampoFotos({ bucket: 'anuncios', pasta: profile?.id, inicial: inicial.fotos })

  const set = (m) => setF((x) => ({ ...x, ...m }))

  function cancelar() {
    fotos.descartar()
    onClose()
  }

  /*
   * `.select()` no fim: um INSERT/UPDATE barrado pela RLS pode voltar sem erro
   * e sem linha, e a tela diria "publicado" sem nada ter sido gravado.
   */
  async function salvar() {
    const digitos = somenteDigitos(f.whatsapp)
    const preco = Number(f.preco)
    if (f.titulo.trim().length < 3) return toastErro('Dê um título ao anúncio (mínimo de 3 letras).')
    if (f.tipo === 'VENDA' && (f.preco === '' || !(preco >= 0))) return toastErro('Informe o preço — ou marque como doação.')
    if (digitos.length < 10 || digitos.length > 13) return toastErro('Informe um WhatsApp com DDD para os interessados falarem com você.')
    if (!f.aceite) return toastErro('Confirme que o seu WhatsApp pode aparecer no anúncio.')

    const payload = {
      titulo: f.titulo.trim(),
      descricao: f.descricao.trim() || null,
      categoria: f.categoria,
      tipo: f.tipo,
      preco: f.tipo === 'VENDA' ? preco : null,
      condicao: f.condicao,
      tamanho: f.tamanho.trim().toUpperCase() || null,
      cidade: f.cidade.trim() || null,
      uf: f.uf.trim().toUpperCase() || null,
      whatsapp: f.whatsapp.trim(),
      fotos: fotos.fotos,
    }

    setSalvando(true)
    const r = f.id
      ? await supabase.from('anuncios').update(payload).eq('id', f.id).select('id')
      : await supabase.from('anuncios').insert({ ...payload, user_id: profile.id }).select('id')
    setSalvando(false)

    if (r.error) return toastErro(traduzErro(r.error))
    if (!r.data?.length) return toastErro('O banco recusou o anúncio.')

    fotos.confirmar()
    sucesso(f.id ? 'Anúncio atualizado.' : 'Anúncio publicado no marketplace!')
    onSalvo()
  }

  return (
    <Modal
      open
      onClose={cancelar}
      title={f.id ? 'Editar anúncio' : 'Novo anúncio'}
      subtitle="Aparece no marketplace público para qualquer pessoa."
      largura={720}
      footer={
        <>
          <Button variant="ghost" onClick={cancelar}>Cancelar</Button>
          <Button variant="primary" icon={Tag} loading={salvando} disabled={fotos.enviando} onClick={salvar}>
            {f.id ? 'Salvar anúncio' : 'Publicar anúncio'}
          </Button>
        </>
      }
    >
      <form className="modal-body" onSubmit={(e) => e.preventDefault()}>
        <CampoFotos ctl={fotos} tituloAjuste="Enquadrar a foto do anúncio" />

        <Segmented
          value={f.tipo}
          onChange={(v) => set({ tipo: v })}
          options={[
            { valor: 'VENDA', label: 'Quero vender' },
            { valor: 'DOACAO', label: 'Quero doar' },
          ]}
        />

        <div className="form-grid">
          <Input label="Título" span2 maxLength={100} placeholder="Ex.: Kimono A2 branco, pouco usado" value={f.titulo} onChange={(e) => set({ titulo: e.target.value })} />
          <Select
            label="Categoria"
            value={f.categoria}
            onChange={(e) => set({ categoria: e.target.value })}
            options={CATEGORIAS_PRODUTO.map((c) => ({ value: c.valor, label: c.label }))}
          />
          <Select
            label="Estado"
            value={f.condicao}
            onChange={(e) => set({ condicao: e.target.value })}
            options={CONDICOES_ANUNCIO.map((c) => ({ value: c.valor, label: c.label }))}
          />
          {f.tipo === 'VENDA' ? (
            <Input label="Preço (R$)" type="number" step="0.01" min="0" value={f.preco} onChange={(e) => set({ preco: e.target.value })} />
          ) : (
            <Input label="Preço" value="Grátis — doação" disabled />
          )}
          <Input label="Tamanho (opcional)" maxLength={10} placeholder="Ex.: A2, M, 42" value={f.tamanho} onChange={(e) => set({ tamanho: e.target.value })} />
          <Input label="Cidade" maxLength={80} value={f.cidade} onChange={(e) => set({ cidade: e.target.value })} />
          <Input label="UF" maxLength={2} placeholder="SP" value={f.uf} onChange={(e) => set({ uf: e.target.value.toUpperCase() })} />
          <Input
            label="WhatsApp para contato"
            span2
            inputMode="tel"
            placeholder="(11) 99999-0000"
            value={f.whatsapp}
            onChange={(e) => set({ whatsapp: e.target.value })}
          />
          <Textarea
            label="Descrição"
            span2
            rows={3}
            maxLength={1000}
            placeholder="Detalhes, marcas de uso, onde entregar…"
            value={f.descricao}
            onChange={(e) => set({ descricao: e.target.value })}
          />
        </div>

        <Switch
          label="Concordo que meu WhatsApp e meu primeiro nome apareçam no anúncio, para qualquer pessoa"
          checked={f.aceite}
          onChange={(e) => set({ aceite: e.target.checked })}
        />
      </form>
    </Modal>
  )
}
