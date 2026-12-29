import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Check, ShieldCheck } from 'lucide-react'
import { useAuth } from '../lib/auth'
import { useToast } from '../lib/toast'
import { TERMOS_VERSAO } from '../lib/constants'
import { Button } from './ui'

/*
 * O aceite dos termos para quem JÁ tinha conta.
 *
 * Quem se cadastra hoje aceita no formulário. Mas a base existente entrou
 * antes de existir política — e, quando o texto muda de um jeito que altera o
 * que se faz com o dado, o aceite anterior não cobre o novo (LGPD, art. 8º
 * §6). Nos dois casos a resposta é a mesma: perguntar, uma vez, antes de
 * seguir usando o app.
 *
 * O pop-up bloqueia como o de avisos, e por isso reaproveita o mesmo visual.
 * Não tem "depois": o que ele oferece é ler o texto inteiro (abre em outra
 * aba) ou sair. Consentimento com botão de adiar não é consentimento.
 */
export default function TermosPopup() {
  const { termosPendentes, aceitarTermos, sair, profile } = useAuth()
  const { erro: toastErro } = useToast()
  const [marcado, setMarcado] = useState(false)
  const [salvando, setSalvando] = useState(false)

  if (!termosPendentes) return null

  // já aceitou alguma versão antes: então isto é uma ATUALIZAÇÃO do texto
  const atualizacao = Boolean(profile?.consentimentos?.TERMOS)

  async function confirmar() {
    if (!marcado) return
    setSalvando(true)
    const r = await aceitarTermos()
    setSalvando(false)
    if (r?.erro) toastErro(r.erro)
  }

  return createPortal(
    <div className="av-backdrop" role="dialog" aria-modal="true" aria-labelledby="termos-titulo">
      <div className="av-pop">
        <div className="av-pop-head">
          <span className="av-pop-ico">
            <ShieldCheck size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b id="termos-titulo">
              {atualizacao ? 'A política de privacidade mudou' : 'Privacidade e termos de uso'}
            </b>
            <div className="small dim">Versão {TERMOS_VERSAO} — precisamos do seu aceite.</div>
          </div>
        </div>

        <div className="av-pop-corpo">
          <p>
            {atualizacao
              ? 'Atualizamos o texto que explica o que o GJITSU faz com os seus dados. Para continuar usando o aplicativo, leia e aceite a nova versão.'
              : 'Agora o GJITSU diz, por escrito, quais dados guarda sobre você, para quê, por quanto tempo e como você pede acesso, correção ou exclusão.'}
          </p>
          <ul className="small">
            <li>Só coletamos o necessário para os treinos, a graduação e a mensalidade.</li>
            <li>Nenhum outro aluno enxerga o seu cadastro.</li>
            <li>Informação de saúde só entra com a sua autorização, e todo acesso a ela fica registrado.</li>
            <li>Você pode baixar ou apagar os seus dados a qualquer momento, em Meu perfil.</li>
          </ul>

          <label className="xp-consentimento" style={{ marginTop: 14 }}>
            <input type="checkbox" checked={marcado} onChange={(e) => setMarcado(e.target.checked)} />
            <span className="small">
              Li e aceito a{' '}
              <Link to="/privacidade" target="_blank" rel="noreferrer">
                política de privacidade e os termos de uso
              </Link>
              .
            </span>
          </label>
        </div>

        <div className="av-pop-foot col" style={{ gap: 8 }}>
          <Button
            variant="primary"
            icon={Check}
            block
            disabled={!marcado}
            loading={salvando}
            onClick={confirmar}
          >
            Aceitar e continuar
          </Button>
          <Button variant="ghost" block onClick={sair}>
            Sair sem aceitar
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
