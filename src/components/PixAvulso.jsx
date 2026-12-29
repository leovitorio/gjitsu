import { useState } from 'react'
import { QrCode } from 'lucide-react'
import { useToast } from '../lib/toast'
import { VALIDADES_AVULSO, gerarAvulso, valorDigitado } from '../lib/assinatura'
import PixModal from './PixModal'
import { Button, Input, Modal, Select } from './ui'

const VAZIO = { user_id: '', nome: '', email: '', valor: '', descricao: '', dias: '3' }

/*
 * Cobrança à parte da assinatura (só o ADM): valor e descrição livres, para um
 * cliente ou para qualquer pessoa. Não mexe na validade de ninguém.
 */
export default function PixAvulso({ aberto, onClose, assinaturas, aoMudar }) {
  const { erro: toastErro } = useToast()
  const [d, setD] = useState(VAZIO)
  const [gerando, setGerando] = useState(false)
  const [pix, setPix] = useState(null)
  const [para, setPara] = useState(null)
  const mudar = (campos) => setD((x) => ({ ...x, ...campos }))

  async function gerar(e) {
    e?.preventDefault()
    if (gerando) return
    const valor = valorDigitado(d.valor)
    if (!(valor > 0)) return toastErro('Informe o valor da cobrança.')
    if (d.descricao.trim().length < 3) return toastErro('Descreva a cobrança.')
    const cliente = assinaturas.find((a) => a.user_id === d.user_id)
    setGerando(true)
    try {
      const novo = await gerarAvulso({
        valor,
        descricao: d.descricao.trim(),
        dias: Number(d.dias),
        ...(cliente ? { user_id: cliente.user_id } : { nome: d.nome.trim(), email: d.email.trim() }),
      })
      setPara({ nome: cliente?.nome ?? d.nome.trim(), telefone: cliente?.telefone })
      setPix(novo)
      setD(VAZIO)
      onClose()
      aoMudar()
    } catch (x) {
      toastErro(x.message)
    }
    setGerando(false)
  }

  return (
    <>
      <Modal
        open={aberto}
        onClose={onClose}
        title="Pix avulso"
        subtitle="Uma cobrança à parte, sem mexer na assinatura"
        largura={520}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>Cancelar</Button>
            <Button variant="primary" icon={QrCode} loading={gerando} onClick={gerar}>Gerar Pix</Button>
          </>
        }
      >
        <form className="modal-body" onSubmit={gerar}>
          <div className="form-grid">
            <Select label="Para quem" span2 buscavel value={d.user_id} onChange={(e) => mudar({ user_id: e.target.value })}
              hint={d.user_id ? 'O cliente recebe um aviso e também paga em Minha assinatura' : undefined}
              options={[
                { value: '', label: 'Outra pessoa' },
                ...assinaturas.map((a) => ({ value: a.user_id, label: [a.nome, a.academias_nomes ?? a.email].filter(Boolean).join(' · ') })),
              ]} />
            {!d.user_id && (
              <>
                <Input label="Nome (opcional)" value={d.nome} maxLength={80} onChange={(e) => mudar({ nome: e.target.value })} />
                <Input label="E-mail (opcional)" type="email" value={d.email} onChange={(e) => mudar({ email: e.target.value })} />
              </>
            )}
            <Input label="Descrição" span2 maxLength={120} placeholder="Ex.: Configuração da catraca" value={d.descricao}
              onChange={(e) => mudar({ descricao: e.target.value })} />
            <Input label="Valor (R$)" inputMode="decimal" placeholder="50,00" value={d.valor} onChange={(e) => mudar({ valor: e.target.value })} />
            <Select label="O Pix vale por" value={d.dias} onChange={(e) => mudar({ dias: e.target.value })} options={VALIDADES_AVULSO} />
          </div>
          <button type="submit" hidden />
        </form>
      </Modal>
      <PixModal pix={pix} onClose={() => setPix(null)} aoPagar={aoMudar} enviarPara={para} />
    </>
  )
}
