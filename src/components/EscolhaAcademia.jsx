import { Link } from 'react-router-dom'
import { Building2 } from 'lucide-react'
import { useAcademia } from '../lib/academia'
import { useAuth } from '../lib/auth'
import { Card, Empty } from './ui'

// quem enxerga a tela Academias (mesma lista da rota, em App.jsx)
const COM_ACESSO = ['ADM', 'MESTRE_ADM', 'MESTRE']

/*
 * Estado das telas de configuração enquanto nenhuma academia está carregada.
 *
 * Filiais, horários, técnicas e planejamento são SEMPRE de uma academia. Com
 * mais de uma disponível, o app não adivinha: manda escolher em vez de mostrar
 * (e deixar gravar) dados de uma academia que o usuário não pediu.
 *
 * A escolha acontece na tela Academias, no toggle de cada card — ou no seletor
 * da barra superior, para trocar rápido.
 */
export default function EscolhaAcademia({ acao = 'ver e configurar' }) {
  const { nenhuma } = useAcademia()
  const { role } = useAuth()
  const podeAbrirAcademias = COM_ACESSO.includes(role)

  if (nenhuma) {
    return (
      <Card className="card-pad">
        <Empty icon={Building2} title="Nenhuma academia disponível">
          Você ainda não administra nenhuma academia. Crie uma em <b>Academias</b> ou peça
          acesso a quem administra a sua.
        </Empty>
      </Card>
    )
  }

  return (
    <Card className="card-pad">
      <Empty
        icon={Building2}
        title="Nenhuma academia carregada"
        action={
          podeAbrirAcademias ? (
            <Link to="/academias" className="btn btn-primary">
              <Building2 size={16} /> Escolher academia
            </Link>
          ) : null
        }
      >
        {podeAbrirAcademias ? (
          <>
            Ative em <b>Academias</b> a academia que você quer {acao} — ou use o seletor no
            topo da tela.
          </>
        ) : (
          <>Escolha no seletor do topo da tela a academia que você quer {acao}.</>
        )}
      </Empty>
    </Card>
  )
}
