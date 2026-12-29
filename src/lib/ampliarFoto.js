/*
 * Abre a foto de uma pessoa em tamanho grande, de qualquer lugar do app.
 *
 * É um aviso, e não um contexto do React: quem desenha é <FotoAmpliada />,
 * montada uma vez só em main.jsx. Se cada <Avatar> desenhasse o próprio modal,
 * os cliques dentro dele subiriam para o botão ou o rótulo em volta da foto.
 */
let ouvinte = null

/** `acao` (opcional): { rotulo, onClick } — um botão abaixo da foto. */
export function ampliarFoto({ nome, url, acao }) {
  if (url) ouvinte?.({ nome, url, acao })
}

export function ouvirAmpliarFoto(fn) {
  ouvinte = fn
  return () => {
    if (ouvinte === fn) ouvinte = null
  }
}
