/*
 * O cartão de entrada: o mínimo para o app abrir já montado, com o menu certo,
 * e buscar os dados da tela sem esperar o servidor dizer quem é a pessoa.
 *
 * Fica no aparelho só o que a barra do app já mostra: nome, foto, papel, faixa
 * e academias. CPF, nascimento, contato e saúde não entram, e sair da conta
 * apaga. Ele não libera nada: quem decide o que cada um vê é o banco, e o
 * perfil de verdade toma o lugar do cartão assim que chega.
 */
const CHAVE = 'gjiu.cartao'
const PERFIL = [
  'id', 'nome', 'avatar_url', 'role', 'status', 'faixa', 'graus',
  'academia_id', 'filial_id', 'academia', 'filial', 'consentimentos',
]

const ler = (chave) => { try { return JSON.parse(localStorage.getItem(chave)) } catch { return null } }

/** { sessao, perfil, academias, cota }, ou null se ninguém entrou neste aparelho. */
export function lerCartao() {
  const c = ler(CHAVE)
  const sessao = ler('gjiu.auth')
  if (!c?.perfil || !c.academias || !c.id || sessao?.user?.id !== c.id) return null
  // `parcial`: a tela do perfil espera o completo
  return { ...c, sessao, perfil: { ...c.perfil, parcial: true } }
}

export function gravarCartao(id, parte) {
  // a resposta que chega depois de a pessoa sair não escreve mais nada
  if (ler('gjiu.auth')?.user?.id !== id) return
  const antes = ler(CHAVE)
  const novo = { ...(antes?.id === id ? antes : { id }), ...parte }
  if (parte.perfil) novo.perfil = Object.fromEntries(PERFIL.map((k) => [k, parte.perfil[k] ?? null]))
  try { localStorage.setItem(CHAVE, JSON.stringify(novo)) } catch { /* navegação privada: abre do jeito normal */ }
}

export function apagarCartao() {
  try { localStorage.removeItem(CHAVE) } catch { /* nada guardado */ }
}
