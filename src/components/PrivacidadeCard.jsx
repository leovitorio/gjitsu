import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Download,
  Eye,
  FileText,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import { supabase, traduzErro } from '../lib/supabase'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { useConfirm } from '../lib/confirm'
import { TERMOS_VERSAO } from '../lib/constants'
import { dataHora, primeiroNome } from '../lib/format'
import { Alert, Badge, Button, Card, CardHead, Empty, Input, Loading, Modal } from './ui'

/*
 * Privacidade e dados — onde o titular exerce os direitos do art. 18 da LGPD.
 *
 * A lei dá esses direitos a todo mundo; o que quase nenhum sistema dá é o
 * BOTÃO. Aqui estão os quatro que importam, e todos funcionam na hora, sem
 * formulário e sem espera:
 *
 *   baixar      tudo o que o sistema guarda, em JSON (art. 18, II e V)
 *   autorizações  o que foi autorizado, e o botão de retirar (art. 8º §5)
 *   acessos     quem da equipe abriu a sua ficha sensível (art. 37)
 *   excluir     apagar os dados pessoais e encerrar a conta (art. 18, VI)
 *
 * O que aparece aqui vale para o titular E para os dependentes dele: quem
 * responde pela criança responde também pelos dados dela.
 */

const ROTULO_FINALIDADE = {
  TERMOS: 'Termos de uso e política de privacidade',
  DADOS_SAUDE: 'Restrições para o treino (informação de saúde)',
  IMAGEM: 'Foto de perfil',
  COMUNICACAO: 'Contato sobre aula experimental',
}

const ROTULO_OPERACAO = {
  FICHA_SENSIVEL: 'Ficha de saúde e emergência aberta',
  EXPORTACAO: 'Exportação dos dados',
  EXCLUSAO: 'Exclusão pedida pelo titular',
}

export default function PrivacidadeCard() {
  const { profile, sair } = useAuth()
  const { sucesso, erro: toastErro } = useToast()
  const confirmar = useConfirm()

  const [consentimentos, setConsentimentos] = useState([])
  const [acessos, setAcessos] = useState([])
  const [carregando, setCarregando] = useState(true)
  const [baixando, setBaixando] = useState(false)
  const [verAcessos, setVerAcessos] = useState(false)
  const [excluindo, setExcluindo] = useState(null) // texto digitado, ou null
  const [removendo, setRemovendo] = useState(false)

  const carregar = useCallback(async () => {
    if (!profile?.id) return
    const [c, a] = await Promise.all([
      supabase.rpc('meus_consentimentos'),
      supabase.rpc('meus_acessos'),
    ])
    setConsentimentos(c.data ?? [])
    setAcessos(a.data ?? [])
    setCarregando(false)
  }, [profile?.id])

  useEffect(() => { carregar() }, [carregar])

  /**
   * Portabilidade (art. 18, V): o arquivo sai pronto para ser lido por outra
   * pessoa ou por outro sistema — JSON, não PDF.
   */
  async function baixar() {
    setBaixando(true)
    const { data, error } = await supabase.rpc('meus_dados')
    setBaixando(false)
    if (error) return toastErro(traduzErro(error))

    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `gjitsu-meus-dados-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)

    sucesso('Arquivo gerado. Ele contém dados pessoais — guarde com cuidado.')
    carregar()
  }

  async function revogar(c) {
    const ok = await confirmar({
      titulo: 'Retirar esta autorização?',
      item: ROTULO_FINALIDADE[c.finalidade] ?? c.finalidade,
      mensagem:
        c.finalidade === 'DADOS_SAUDE'
          ? 'A restrição registrada será APAGADA agora. O professor deixa de saber dela antes do treino.'
          : 'A foto será apagada do cadastro e do armazenamento.',
      confirmar: 'Retirar autorização',
    })
    if (!ok) return

    const { error } = await supabase.rpc('revogar_consentimento', {
      p_finalidade: c.finalidade,
      p_titular: c.titular_id,
    })
    if (error) return toastErro(traduzErro(error))
    sucesso('Autorização retirada e dado apagado.')
    carregar()
  }

  /**
   * Eliminação (art. 18, VI). O texto do aviso é honesto sobre o limite: o que
   * a academia é obrigada a guardar por lei fica — mas sem o seu nome.
   */
  async function excluirConta() {
    if (excluindo?.trim().toUpperCase() !== 'EXCLUIR') {
      return toastErro('Escreva EXCLUIR para confirmar.')
    }
    setRemovendo(true)
    const { data, error } = await supabase.rpc('excluir_minha_conta', { p_confirmacao: 'EXCLUIR' })
    setRemovendo(false)
    if (error) return toastErro(traduzErro(error))

    setExcluindo(null)
    sucesso(data?.mensagem ?? 'Conta encerrada.')
    // a sessão não tem mais dono: sai na hora
    setTimeout(sair, 1500)
  }

  const vigentes = consentimentos.filter((c) => !c.revogado_em)
  const revogaveis = vigentes.filter((c) => c.finalidade !== 'TERMOS')
  const desatualizado = vigentes.some(
    (c) => c.finalidade === 'TERMOS' && c.versao !== TERMOS_VERSAO,
  )

  return (
    <Card>
      <CardHead
        title="Privacidade e dados"
        subtitle="O que o sistema guarda sobre você, e o que você pode fazer com isso"
      >
        <Link to="/privacidade" className="btn btn-sm btn-ghost">
          <FileText size={14} /> Ler a política
        </Link>
      </CardHead>

      <div className="card-body col" style={{ gap: 16 }}>
        {carregando ? (
          <Loading altura={160} />
        ) : (
          <>
            <div className="row-tight" style={{ flexWrap: 'wrap', gap: 8 }}>
              <Button icon={Download} loading={baixando} onClick={baixar}>
                Baixar meus dados
              </Button>
              <Button variant="ghost" icon={Eye} onClick={() => setVerAcessos(true)}>
                Quem acessou {acessos.length > 0 && <Badge tom="info">{acessos.length}</Badge>}
              </Button>
            </div>

            {/* ------------------------- autorizações ------------------------- */}
            <div className="col" style={{ gap: 8 }}>
              <b className="small">Minhas autorizações</b>
              {vigentes.length === 0 ? (
                <span className="small dim">Nenhuma autorização registrada ainda.</span>
              ) : (
                <div className="list">
                  {vigentes.map((c) => (
                    <div
                      key={`${c.titular_id}-${c.finalidade}`}
                      className="list-item row"
                      style={{ gap: 10, alignItems: 'flex-start' }}
                    >
                      <ShieldCheck size={15} style={{ flex: 'none', marginTop: 2 }} />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="small">
                          {ROTULO_FINALIDADE[c.finalidade] ?? c.finalidade}
                          {c.titular_id !== profile?.id && (
                            <> · <b>{primeiroNome(c.titular_nome)}</b></>
                          )}
                        </div>
                        <div className="small dim">
                          versão {c.versao} · autorizado em {dataHora(c.aceito_em)}
                        </div>
                      </div>
                      {c.finalidade !== 'TERMOS' && (
                        <button
                          type="button"
                          className="icon-btn"
                          title="Retirar esta autorização"
                          aria-label="Retirar esta autorização"
                          onClick={() => revogar(c)}
                        >
                          <XCircle size={16} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {revogaveis.length === 0 && vigentes.length > 0 && (
                <span className="small dim">
                  Você não autorizou o uso de nenhum dado sensível — só o aceite dos termos.
                </span>
              )}
              {desatualizado && (
                <Alert tom="warn">
                  Há uma versão mais nova da política. Ela será apresentada no seu próximo acesso.
                </Alert>
              )}
            </div>

            {/* --------------------------- exclusão --------------------------- */}
            <div className="col" style={{ gap: 8 }}>
              <b className="small">Encerrar a conta</b>
              <span className="small dim">
                Apaga nome, e-mail, telefone, CPF, nascimento, foto e informações de saúde — seus e
                dos seus dependentes — e encerra o acesso. Mensalidades e recebimentos permanecem
                pelo prazo que a lei fiscal exige, mas desvinculados de você.
              </span>
              {excluindo === null ? (
                <div className="row">
                  <Button
                    variant="ghost"
                    icon={Trash2}
                    style={{ color: '#fca5a5' }}
                    onClick={() => setExcluindo('')}
                  >
                    Excluir minha conta
                  </Button>
                </div>
              ) : (
                <div className="col" style={{ gap: 8 }}>
                  <Alert tom="error">
                    Esta ação não tem volta. Escreva <b>EXCLUIR</b> abaixo para confirmar.
                  </Alert>
                  <div className="row-tight" style={{ flexWrap: 'wrap', gap: 8 }}>
                    <Input
                      value={excluindo}
                      onChange={(e) => setExcluindo(e.target.value)}
                      placeholder="EXCLUIR"
                      aria-label="Escreva EXCLUIR para confirmar"
                    />
                    <Button variant="danger" loading={removendo} onClick={excluirConta}>
                      Confirmar exclusão
                    </Button>
                    <Button variant="ghost" onClick={() => setExcluindo(null)}>
                      Cancelar
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <Modal
        open={verAcessos}
        title="Quem acessou os seus dados"
        subtitle="Leituras de ficha sensível, exportações e exclusões"
        onClose={() => setVerAcessos(false)}
      >
        {acessos.length === 0 ? (
          <Empty icon={Eye} title="Nenhum acesso registrado">
            Ninguém da equipe abriu a sua ficha de saúde e contato de emergência.
          </Empty>
        ) : (
          <div className="list">
            {acessos.map((a, i) => (
              <div key={i} className="list-item col" style={{ gap: 2, alignItems: 'flex-start' }}>
                <div className="small">
                  <b>{ROTULO_OPERACAO[a.operacao] ?? a.operacao}</b>
                  {a.titular && a.titular !== profile?.nome && <> · {primeiroNome(a.titular)}</>}
                </div>
                <div className="small dim">
                  {a.quem} · {dataHora(a.em)}
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </Card>
  )
}
