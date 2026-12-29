import { useState } from 'react'

/*
 * Marca GJITSU — usa o arquivo original em public/logo-mark.png, sem redesenho.
 * Se o arquivo faltar, cai para o texto em vez de mostrar imagem quebrada.
 */

export function LogoMark({ size = 40, className = '', alt = 'GJITSU', radius = 0.2 }) {
  const [falhou, setFalhou] = useState(false)

  if (falhou) {
    return (
      <span
        className="brand-mark"
        style={{ width: size, height: size, fontSize: size * 0.34 }}
        aria-label={alt}
      >
        GJ
      </span>
    )
  }

  return (
    <img
      src={`${import.meta.env.BASE_URL}logo-mark.png`}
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
        // o PNG tem fundo claro sólido; o raio faz virar um selo no tema escuro
        borderRadius: size * radius,
      }}
    />
  )
}

/** Marca + wordmark em texto — sidebar, tela de entrada e splash. */
export function Logo({ size = 40, subtitulo = 'Gestão de academias', className = '' }) {
  return (
    <div className={`brand ${className}`} style={{ padding: 0 }}>
      <LogoMark size={size} />
      <div>
        <div className="brand-name" style={{ fontSize: size >= 52 ? '1.35rem' : '1rem' }}>
          GJITSU
        </div>
        {subtitulo && <div className="brand-sub">{subtitulo}</div>}
      </div>
    </div>
  )
}

export default Logo
