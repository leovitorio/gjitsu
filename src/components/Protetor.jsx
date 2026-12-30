import { Component } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from './ui'

/**
 * Se uma tela falhar, mostra o motivo e um botão, em vez de deixar tudo branco.
 * `chave`: ao mudar (outra tela), tenta de novo.
 */
export default class Protetor extends Component {
  state = { erro: null }

  static getDerivedStateFromError(erro) {
    return { erro }
  }

  componentDidCatch(erro) {
    console.error(erro)
  }

  componentDidUpdate(antes) {
    if (this.state.erro && antes.chave !== this.props.chave) this.setState({ erro: null })
  }

  render() {
    if (!this.state.erro) return this.props.children
    return (
      <div className="page">
        <div className="card card-pad" style={{ display: 'grid', placeItems: 'center', gap: 14, textAlign: 'center', minHeight: 240 }}>
          <b>Não deu para abrir esta tela</b>
          {/* as mensagens do carregamento já vêm prontas para a pessoa ler */}
          <span className="small dim" style={{ maxWidth: 380 }}>
            {/^(Sem internet|Saiu uma|Não consegui)/.test(this.state.erro.message ?? '')
              ? this.state.erro.message
              : 'Atualize a página. Se continuar, avise o suporte.'}
          </span>
          <Button variant="primary" icon={RefreshCw} onClick={() => window.location.reload()}>Atualizar a página</Button>
        </div>
      </div>
    )
  }
}
