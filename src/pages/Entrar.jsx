import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertCircle, Building2, Clock, MapPin, Send, UserCheck } from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useAcademia } from '../lib/academia'
import { useToast } from '../lib/toast'
import { ROLE_INFO } from '../lib/constants'
import { primeiroNome } from '../lib/format'
import { Alert, Avatar, Badge, Button, Card, Loading, Textarea } from '../components/ui'
import { LogoMark } from '../components/Logo'

/**
 * Página do link de convite: /entrar/:token
 * Mostra a academia e permite pedir participação. A aprovação é da academia.
 */
export default function Entrar() {
  const { token } = useParams()
  const navigate = useNavigate()
  const { profile, recarregarPerfil } = useAuth()
  const { academias } = useAcademia()
  const { sucesso, erro: toastErro } = useToast()

  const [info, setInfo] = useState(null)
  const [carregando, setCarregando] = useState(true)
  const [enviando, setEnviando] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [resultado, setResultado] = useState(null)
  // o mesmo link serve para inscrever um dependente: o pai escolhe para quem
  const [dependentes, setDependentes] = useState([])
  const [alunoId, setAlunoId] = useState(null)

  useEffect(() => {
    supabase.rpc('convite_link_info', { p_token: token }).then(({ data, error }) => {
      if (error) toastErro(traduzErro(error))
      setInfo(data ?? { valido: false, motivo: 'Não foi possível ler o convite.' })
      setCarregando(false)
    })
  }, [token, toastErro])

  useEffect(() => {
    if (!profile?.id) return
    let vivo = true

    supabase
      .from('profiles')
      .select('id, nome, avatar_url')
      .eq('responsavel_id', profile.id)
      .order('nome')
      .then(({ data }) => { if (vivo) setDependentes(data ?? []) })

    return () => { vivo = false }
  }, [profile?.id])

  async function solicitar() {
    setEnviando(true)
    const { data, error } = await supabase.rpc('solicitar_participacao', {
      p_token: token,
      p_mensagem: mensagem,
      p_aluno: alunoId ?? null,
    })
    setEnviando(false)

    if (error) return toastErro(traduzErro(error))
    setResultado(data)
    await recarregarPerfil()
    if (!data?.ja_existia) sucesso('Pedido enviado! Agora é aguardar a aprovação.')
  }

  if (carregando) return <div className="page"><Loading texto="Abrindo convite…" altura={360} /></div>

  const souEu = !alunoId
  const quem = souEu ? profile : dependentes.find((d) => d.id === alunoId)
  // "já está na academia" só vale para quem está pedindo agora — e olha todas
  // as academias dele, não só a do contexto padrão do perfil
  const jaNaAcademia = souEu && academias.some((a) => a.id === info?.academia_id)

  return (
    <div className="page" style={{ maxWidth: 560, margin: '0 auto' }}>
      <Card className="card-pad col" style={{ gap: 18, textAlign: 'center', alignItems: 'center' }}>
        <LogoMark size={56} />

        {!info?.valido ? (
          <>
            <h1 style={{ fontSize: '1.3rem' }}>Convite indisponível</h1>
            <Alert tom="error" icon={AlertCircle}>
              {info?.motivo || 'Este link não é válido.'}
            </Alert>
            <Button onClick={() => navigate('/')}>Ir para o início</Button>
          </>
        ) : jaNaAcademia ? (
          <>
            <h1 style={{ fontSize: '1.3rem' }}>Você já está em {info.academia}</h1>
            <p className="muted small">Não precisa solicitar de novo.</p>
            <Button variant="primary" onClick={() => navigate('/')}>Ir para o painel</Button>
          </>
        ) : resultado ? (
          <>
            <span className="confirm-ico" style={{ background: 'var(--ok-soft)', color: 'var(--ok)' }}>
              {resultado.status === 'APROVADA' ? <UserCheck size={23} /> : <Clock size={23} />}
            </span>
            <h1 style={{ fontSize: '1.3rem' }}>
              {resultado.status === 'APROVADA' ? 'Participação já aprovada' : 'Pedido enviado'}
            </h1>
            <p className="muted small">
              {resultado.status === 'APROVADA'
                ? `${souEu ? 'Você já faz' : `${primeiroNome(quem?.nome)} já faz`} parte de ${resultado.academia}.`
                : `O mestre ou professor de ${resultado.academia} vai aprovar ou recusar seu pedido. Você verá o resultado no painel.`}
            </p>
            <Button variant="primary" onClick={() => navigate('/')}>Ir para o painel</Button>
          </>
        ) : (
          <>
            <div>
              <div className="small dim">Convite para participar de</div>
              <h1 style={{ fontSize: '1.4rem', marginTop: 4 }}>
                <Building2 size={18} style={{ display: 'inline', marginRight: 6, verticalAlign: -2 }} />
                {info.academia}
              </h1>
            </div>

            <div className="row-tight" style={{ justifyContent: 'center' }}>
              <Badge className={ROLE_INFO[info.role]?.cor}>
                Entrará como {ROLE_INFO[info.role]?.label}
              </Badge>
              {info.filial && <Badge tom="accent"><MapPin size={11} /> {info.filial}</Badge>}
            </div>

            {/* com dependentes, o mesmo convite serve para inscrever o filho */}
            {dependentes.length > 0 && (
              <div className="col" style={{ gap: 8, width: '100%' }}>
                <span className="small dim">Quem vai participar</span>
                <div className="row-tight" style={{ justifyContent: 'center', gap: 8 }}>
                  <button
                    className={`chip-pessoa${souEu ? ' on' : ''}`}
                    onClick={() => setAlunoId(null)}
                  >
                    <Avatar nome={profile?.nome} url={profile?.avatar_url} size="sm" />
                    Eu
                  </button>

                  {dependentes.map((d) => (
                    <button
                      key={d.id}
                      className={`chip-pessoa${alunoId === d.id ? ' on' : ''}`}
                      onClick={() => setAlunoId(d.id)}
                    >
                      <Avatar nome={d.nome} url={d.avatar_url} size="sm" />
                      {primeiroNome(d.nome)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <p className="muted small">
              {souEu
                ? 'Seu pedido vai para a aprovação da academia. Depois de aprovado, você escolhe no seu perfil em qual unidade treina principalmente — e pode treinar nas outras também.'
                : `O pedido vai no nome de ${quem?.nome}, para a aprovação da academia. Quem acompanha os treinos e marca o check-in dele continua sendo você.`}
            </p>

            <Textarea
              label="Mensagem (opcional)"
              rows={2}
              placeholder="Ex.: sou faixa azul, treino há 3 anos"
              value={mensagem}
              onChange={(e) => setMensagem(e.target.value)}
              style={{ textAlign: 'left' }}
            />

            <Button variant="primary" icon={Send} block loading={enviando} onClick={solicitar}>
              {souEu ? 'Solicitar participação' : `Solicitar para ${primeiroNome(quem?.nome)}`}
            </Button>
          </>
        )}
      </Card>
    </div>
  )
}
