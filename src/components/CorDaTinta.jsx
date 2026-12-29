import { Palette } from 'lucide-react'

export const TINTA_PADRAO = '#000000'
const TINTAS = [
  { cor: TINTA_PADRAO, nome: 'Preta' },
  { cor: '#1d3fbb', nome: 'Azul' },
  { cor: '#14235c', nome: 'Azul-marinho' },
  { cor: '#c1121f', nome: 'Vermelha' },
]

/** Clara demais some no papel branco. */
export const tintaClara = (cor) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cor.slice(i, i + 2), 16))
  return r * 0.299 + g * 0.587 + b * 0.114 > 190
}

/** A cor da assinatura: as de caneta ou outra qualquer. */
export default function CorDaTinta({ value, onChange }) {
  const outra = !TINTAS.some((t) => t.cor === value)
  return (
    <div className="row-tight" role="group" aria-label="Cor da assinatura" style={{ gap: 8 }}>
      {TINTAS.map((t) => (
        <button key={t.cor} type="button" className="tinta" title={t.nome} aria-label={t.nome} aria-pressed={value === t.cor}
          style={{ background: t.cor }} onClick={() => onChange(t.cor)} />
      ))}
      <label className="tinta" title="Outra cor" data-ativa={outra || undefined} style={{ background: outra ? value : undefined }}>
        <Palette size={14} />
        <input type="color" aria-label="Outra cor" value={value} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  )
}
