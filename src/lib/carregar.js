/**
 * Carrega um módulo sob demanda: `carregar(() => import('./x'))`.
 *
 * Cada publicação troca o nome dos arquivos, e o site só guarda os da versão
 * mais nova. Quem deixou o app aberto pede um arquivo que não existe mais: em
 * vez de um erro sem saída, a página se atualiza e a pessoa tenta de novo.
 */
export async function carregar(importar) {
  try {
    return await importar()
  } catch {
    if (!navigator.onLine) throw new Error('Sem internet. Verifique a conexão e tente de novo.')
    const CHAVE = 'gjitsu.atualizou'
    // se acabou de atualizar e falhou de novo, o motivo é outro: não fica recarregando
    if (Date.now() - Number(sessionStorage.getItem(CHAVE) ?? 0) < 60_000) {
      throw new Error('Não consegui carregar uma parte do app. Verifique a internet e tente de novo.')
    }
    sessionStorage.setItem(CHAVE, String(Date.now()))
    setTimeout(() => window.location.reload(), 2500)
    throw new Error('Saiu uma versão nova do app. A página vai se atualizar: depois, toque de novo.')
  }
}
