import { useState } from 'react'
import { CheckCircle2, CircleAlert, Wifi } from 'lucide-react'
import { ehIOS } from '../lib/instalar'
import { testarCatraca } from '../lib/catracaLocal'
import { Button, Input, Modal } from './ui'

/*
 * Teste de conexão direta: catraca → internet → GJITSU, sem computador no meio.
 * Quem fala com a catraca aqui é ESTE aparelho; por isso ele precisa estar no
 * Wi-Fi da academia. No fim, a configuração dela volta a ser a de antes.
 */
const ANDAMENTO = {
  PROCURANDO: 'Procurando a catraca… Se o navegador perguntar sobre a rede local, toque em Permitir.',
  CONFIGURANDO: 'Catraca encontrada. Configurando…',
  ESPERANDO: 'Esperando a catraca chegar ao GJITSU pela internet. Olhe a tela dela…',
  CHEGOU: 'A catraca chegou ao GJITSU!',
  RESTAURANDO: 'Voltando a configuração original…',
}

const ERROS = {
  IP: 'O IP cadastrado não é de rede local. Corrija em Editar.',
  SEM_PERMISSAO: 'O navegador não tem permissão para acessar a rede local. Libere nas configurações do site e tente de novo.',
  NAO_ENCONTRADA: 'Não encontrei a catraca. Confira se este aparelho está no Wi-Fi da academia e se o IP está certo.',
  BLOQUEADA: 'Há um aparelho nesse IP, mas ele não deixa o navegador ler a resposta. Por aqui não vai dar; será preciso outro caminho.',
  OUTRO_APARELHO: 'O aparelho que respondeu nesse IP não parece ser a catraca. Confira a rede e o IP.',
  SENHA: 'A catraca não aceitou o login e a senha.',
  RECUSOU: 'A catraca não aceitou a configuração.',
  SEM_INTERNET: 'A catraca foi configurada, mas não chegou ao GJITSU. A rede da academia pode estar bloqueando a saída dela para a internet.',
  CAIU: 'A conexão com a catraca caiu no meio do teste.',
}

export default function ConectarCatraca({ catraca, onClose }) {
  const [senha, setSenha] = useState('')
  const [passo, setPasso] = useState(null)
  const [fim, setFim] = useState(null) // { ok, codigo?, detalhe?, restaurada? }
  const rodando = Boolean(passo) && !fim

  async function testar(e) {
    e?.preventDefault()
    if (rodando || !senha) return
    setFim(null)
    setPasso('PROCURANDO')
    try {
      const { restaurada } = await testarCatraca(catraca, senha, setPasso)
      setFim({ ok: true, restaurada })
    } catch (erro) {
      setFim({ ok: false, codigo: erro.codigo ?? 'CAIU', detalhe: erro.detalhe ?? erro.message, restaurada: erro.restaurada })
    }
  }

  return (
    <Modal
      open
      onClose={rodando ? undefined : onClose}
      title="Testar conexão direta"
      subtitle={`${catraca.nome} · ${catraca.ip}`}
      largura={520}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={rodando}>Fechar</Button>
          <Button variant="primary" icon={Wifi} onClick={testar} loading={rodando} disabled={!senha}>
            {fim ? 'Testar de novo' : 'Testar'}
          </Button>
        </>
      }
    >
      <form className="modal-body" onSubmit={testar}>
        <p className="small" style={{ marginBottom: 12 }}>
          Conecte este aparelho no <b>Wi-Fi da academia</b> e fique perto da catraca. Se der certo, a tela dela
          mostra <b>“GJITSU conectado!”</b>. O teste leva cerca de um minuto e no fim devolve a configuração
          original. Não feche o app durante o teste.
        </p>
        {ehIOS() && (
          <p className="small" style={{ marginBottom: 12, color: 'var(--danger, #e5342a)' }}>
            O iPhone não deixa o site falar com a catraca. Use um Android ou um computador com Chrome ou Edge.
          </p>
        )}
        <Input
          label="Senha da catraca"
          type="password"
          autoComplete="off"
          value={senha}
          onChange={(e) => setSenha(e.target.value)}
          disabled={rodando}
        />

        <div role="status" aria-live="polite" style={{ marginTop: 14 }}>
          {rodando && <p className="small">{ANDAMENTO[passo]}</p>}
          {fim && (
            <>
              <p style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                {fim.ok
                  ? <CheckCircle2 size={20} style={{ flex: 'none', color: 'var(--ok, #1f9d55)' }} />
                  : <CircleAlert size={20} style={{ flex: 'none', color: 'var(--danger, #e5342a)' }} />}
                <b>{fim.ok ? 'Funcionou! A catraca consegue falar direto com o GJITSU.' : ERROS[fim.codigo]}</b>
              </p>
              {fim.restaurada === true && <p className="small dim" style={{ marginTop: 6 }}>A configuração original já voltou.</p>}
              {fim.restaurada === false && (
                <p className="small" style={{ marginTop: 6, color: 'var(--danger, #e5342a)' }}>
                  Não consegui confirmar a volta da configuração original. A liberação dos alunos não muda;
                  faça o teste de novo neste mesmo aparelho para restaurar.
                </p>
              )}
              {!fim.ok && (
                <p className="small dim" style={{ marginTop: 6, overflowWrap: 'anywhere' }}>
                  Código: {fim.codigo}{fim.detalhe && ` · ${fim.detalhe}`}
                </p>
              )}
            </>
          )}
        </div>
      </form>
    </Modal>
  )
}
