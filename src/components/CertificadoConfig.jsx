import { useEffect, useRef, useState } from 'react'
import { carregar } from '../lib/carregar'
import { FileDown, ImageUp, PenLine, Save, Trash2 } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useToast } from '../lib/toast'
import { useAuth } from '../lib/auth'
import { hojeISO } from '../lib/format'
import AssinarNaTela from './AssinarNaTela'
import CorDaTinta, { TINTA_PADRAO, tintaClara } from './CorDaTinta'
import { academiaDoCertificado } from './BaixarCertificado'
import { Alert, Badge, Button, Card, CardHead, Input, Loading } from './ui'

const CAMPOS = ['assinante', 'cargo', 'cidade', 'assinatura']

/** Quem assina o certificado da academia, com a prévia ao lado. */
export default function CertificadoConfig({ academiaId }) {
  const { profile } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const [academia, setAcademia] = useState(null)
  const [d, setD] = useState(null)
  const [salvo, setSalvo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [baixando, setBaixando] = useState(false)
  const [falhou, setFalhou] = useState(null)
  const [assinando, setAssinando] = useState(false)
  const [cor, setCor] = useState(TINTA_PADRAO)
  // a assinatura de onde se pinta (sempre a mesma, para o traço não gastar) e a
  // última cor pedida: arrastar no seletor manda uma atrás da outra
  const base = useRef('')
  const corPedida = useRef(TINTA_PADRAO)
  const avisouClara = useRef(0)
  const tela = useRef(null)
  const arquivo = useRef(null)

  useEffect(() => {
    let vivo = true
    setD(null)
    Promise.all([
      academiaDoCertificado(academiaId).catch((e) => { toastErro(e.message); return {} }),
      supabase.from('certificado_config').select('assinante, cargo, cidade, assinatura').eq('academia_id', academiaId).maybeSingle(),
    ]).then(([a, c]) => {
      if (!vivo) return
      if (c.error) toastErro(traduzErro(c.error))
      const v = Object.fromEntries(CAMPOS.map((k) => [k, c.data?.[k] ?? '']))
      setAcademia(a)
      setD(v)
      setSalvo(JSON.stringify(v))
      base.current = v.assinatura
      if (v.assinatura) {
        carregar(() => import('../lib/certificado')).then((m) => m.corDaAssinatura(v.assinatura))
          .then((c) => { if (vivo) { corPedida.current = c; setCor(c) } }, () => {})
      }
    })
    return () => { vivo = false }
  }, [academiaId, toastErro])

  const exemplo = d && {
    aluno: 'Nome do Aluno', faixa: 'AZUL', graus: 0, data: hojeISO(),
    ...academia, ...d, assinante: d.assinante.trim() || profile?.nome,
  }
  const chave = JSON.stringify(exemplo)

  // desenha fora da tela e troca de uma vez: digitando, a prévia não pisca
  useEffect(() => {
    if (!tela.current || chave === 'null') return undefined
    let vivo = true
    const t = setTimeout(async () => {
      try {
        const { desenharPrevia } = await carregar(() => import('../lib/certificado'))
        const c = document.createElement('canvas')
        c.width = 1485
        c.height = 1050
        await desenharPrevia(c, JSON.parse(chave))
        if (!vivo || !tela.current) return
        tela.current.getContext('2d').drawImage(c, 0, 0)
        setFalhou(null)
      } catch (e) {
        if (vivo) setFalhou(e.message)
      }
    }, 250)
    return () => { vivo = false; clearTimeout(t) }
  }, [chave])

  if (!d) return <Loading texto="Carregando o certificado…" altura={320} />
  const mudar = (campos) => setD((x) => ({ ...x, ...campos }))

  async function salvar() {
    setSalvando(true)
    const { error } = await supabase.from('certificado_config').upsert({
      academia_id: academiaId, ...Object.fromEntries(CAMPOS.map((k) => [k, d[k].trim() || null])),
    })
    setSalvando(false)
    if (error) return toastErro(traduzErro(error))
    setSalvo(JSON.stringify(d))
    sucesso('Certificado salvo.')
  }

  async function mudarCor(nova) {
    if (tintaClara(nova)) {
      if (Date.now() - avisouClara.current > 4000) toastErro('Esta cor é clara demais: a assinatura sumiria no papel.')
      avisouClara.current = Date.now()
      return
    }
    corPedida.current = nova
    setCor(nova)
    if (!base.current) return
    try {
      const { pintarAssinatura } = await carregar(() => import('../lib/certificado'))
      const assinatura = await pintarAssinatura(base.current, nova)
      if (corPedida.current === nova) mudar({ assinatura })
    } catch (e) {
      toastErro(e.message)
    }
  }

  // carrega antes de abrir: se o app estiver desatualizado, avisa agora, e não
  // depois de a pessoa ter assinado
  async function abrirAssinatura() {
    try {
      await carregar(() => import('../lib/certificado'))
      setAssinando(true)
    } catch (e) {
      toastErro(e.message)
    }
  }

  async function usarDesenho(blob) {
    await usarImagem(blob)
    setAssinando(false)
  }

  function lerFoto(e) {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) usarImagem(f)
  }

  async function usarImagem(f) {
    try {
      const { lerAssinatura, pintarAssinatura } = await carregar(() => import('../lib/certificado'))
      const nova = await lerAssinatura(f)
      const assinatura = await pintarAssinatura(nova, corPedida.current)
      base.current = nova
      mudar({ assinatura })
    } catch (x) {
      toastErro(x.message === 'Imagem não carregou.' ? 'Não consegui abrir esta imagem. Use uma foto JPG ou PNG.' : x.message)
    }
  }

  async function baixarExemplo() {
    setBaixando(true)
    try {
      const { baixarPdf } = await carregar(() => import('../lib/certificado'))
      await baixarPdf([exemplo], { sangria: true, nome: 'certificado exemplo' })
    } catch (e) {
      toastErro(e.message)
    }
    setBaixando(false)
  }

  return (
    <>
      <Card>
        <CardHead title="Quem assina" subtitle="Vale para todos os certificados da academia">
          <Button variant="primary" size="sm" icon={Save} loading={salvando} disabled={JSON.stringify(d) === salvo} onClick={salvar}>Salvar</Button>
        </CardHead>
        <div className="card-body col" style={{ gap: 14 }}>
          <div className="form-grid">
            <Input label="Nome de quem assina" maxLength={80} placeholder={profile?.nome} hint="Em branco: quem registrou a graduação"
              value={d.assinante} onChange={(e) => mudar({ assinante: e.target.value })} />
            <Input label="Título" maxLength={80} placeholder="Ex.: Faixa preta 3º grau" value={d.cargo} onChange={(e) => mudar({ cargo: e.target.value })} />
            <Input label="Cidade" maxLength={80} placeholder="Ex.: São Paulo, SP" value={d.cidade} onChange={(e) => mudar({ cidade: e.target.value })} />
          </div>
          {d.assinatura && (
            <div className="row" style={{ gap: 10 }}>
              <span className="small">Cor da assinatura</span>
              <CorDaTinta value={cor} onChange={mudarCor} />
            </div>
          )}
          <div className="row" style={{ gap: 10 }}>
            <input ref={arquivo} type="file" accept="image/*" hidden onChange={lerFoto} />
            <Button icon={PenLine} onClick={abrirAssinatura}>{d.assinatura ? 'Assinar de novo' : 'Assinar na tela'}</Button>
            <Button variant="ghost" icon={ImageUp} onClick={() => arquivo.current.click()}>Enviar foto</Button>
            {d.assinatura && <Button variant="ghost" icon={Trash2} onClick={() => { base.current = ''; mudar({ assinatura: '' }) }}>Remover</Button>}
            <span className="small dim" style={{ flex: 1, minWidth: 200 }}>
              Assine com o dedo no celular ou com o mouse no computador. Sem assinatura, fica a linha para assinar no papel.
            </span>
          </div>
        </div>
      </Card>

      <Card>
        <CardHead title="Como fica" subtitle="A logo e a cor são as da academia">
          <Button size="sm" icon={FileDown} loading={baixando} onClick={baixarExemplo}>Baixar exemplo</Button>
        </CardHead>
        <div className="card-body">
          {falhou && <Alert tom="warn">{falhou}</Alert>}
          <canvas ref={tela} width={1485} height={1050} role="img" aria-label="Prévia do certificado"
            style={{ width: '100%', maxWidth: 900, height: 'auto', display: 'block', margin: '0 auto', background: '#fff', borderRadius: 6 }} />
        </div>
      </Card>

      {JSON.stringify(d) !== salvo && (
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <Badge tom="warn">Alterações não salvas</Badge>
          <Button variant="primary" icon={Save} loading={salvando} onClick={salvar}>Salvar</Button>
        </div>
      )}
      {assinando && <AssinarNaTela onClose={() => setAssinando(false)} aoUsar={usarDesenho} cor={cor} aoMudarCor={mudarCor} />}
    </>
  )
}
