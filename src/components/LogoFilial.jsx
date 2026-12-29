import { useState } from 'react'
import { LogoMark } from './Logo'

/**
 * Logo de uma unidade, em cascata:
 *   logo da filial → logo da academia → logo do app.
 * Se a imagem estiver quebrada, também cai para a do app.
 */
export default function LogoFilial({ url, academiaUrl, size = 40, alt = '', className = '' }) {
  const [falhou, setFalhou] = useState(false)
  const escolhida = falhou ? null : url || academiaUrl || null

  if (!escolhida) return <LogoMark size={size} className={className} alt={alt || 'GJITSU'} />

  return (
    <img
      src={escolhida}
      alt={alt}
      width={size}
      height={size}
      className={className}
      onError={() => setFalhou(true)}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        flex: 'none',
        borderRadius: size * 0.22,
        background: 'var(--surface-2)',
      }}
    />
  )
}
