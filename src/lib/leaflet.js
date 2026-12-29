/*
 * Leaflet + o global que os plugins esperam.
 *
 * O `leaflet.markercluster` é UMD antigo: dentro do factory ele usa `L` do
 * escopo global, e não o módulo recebido por importação. Com o Vite, o Leaflet
 * entra pelo caminho CommonJS e nunca escreve `window.L` — o plugin quebraria
 * com "L is not defined" só no navegador, depois do build passar.
 *
 * Importe SEMPRE este arquivo antes do plugin: os módulos são avaliados na
 * ordem em que aparecem nos imports, então o global já existe quando o
 * markercluster roda.
 */
import L from 'leaflet'

if (typeof window !== 'undefined' && !window.L) {
  window.L = L
}

export default L
