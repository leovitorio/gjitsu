# Arquivos da marca

| Arquivo | O que é | Onde aparece |
|---|---|---|
| `logo-mark.png` | o símbolo GJITSU, usado sem edição | favicon, sidebar, tela de entrada, splash |

Para trocar a arte, substitua o arquivo mantendo o nome. Se ele for removido, o app
exibe o texto "GJITSU" no lugar — não quebra.

## Observações

- O arquivo atual tem **fundo sólido claro** (`#f5f6f5`), não transparente. No tema
  escuro isso aparece como um selo claro atrás do símbolo. O componente
  `src/components/Logo.jsx` arredonda as bordas para suavizar; passe `radius={0}`
  se preferir o quadrado exato.
- Uma versão com fundo transparente se integraria aos dois temas.
- Resolução atual: 182×170. Suficiente para a interface e para o favicon; 512×512
  seria melhor para o ícone de app no celular.
