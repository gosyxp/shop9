# Marca TR Control

Tiago Reis aprovou em 13/12/2026 o símbolo TR vetorial R21, revisado para manter maior fidelidade às letras inclinadas e ao arco da arte original. A família aprovada está em `tr-control-*.svg/png`, `tr-design-*.svg/png` e `tr-symbol-*.svg/png`. O ícone de aplicativo é `tr-control-app-icon.svg/png`; `mark.svg/png` apontam para o mesmo desenho e alimentam os ícones PWA.

`official.png` é a arte integral anteriormente fornecida e permanece preservada, sem alteração. O original também está em `docs/assets/tr-control-identidade-fornecida.png` com SHA-256 `CF7AEA8B43103E9757D44661EBA2DC614A1F955F390BF328250BEE10EA9A7257`. A versão anterior de `mark.png` era uma derivação de imagem para ícones pequenos; foi substituída pela arte vetorial aprovada.

O manual, fonte de geração, versões para fundos claros/escuros e arquivos de instalador estão em `docs/brand-r21-proposal/`. O desenho foi aprovado para aplicação no programa; a relação específica do novo desenho com o registro da marca ainda exige conferência antes de inserir o sinal ® na arte vetorial.

Para regenerar os ativos: `node scripts/generate-r21-brand-proposal.mjs`, `node scripts/adopt-r21-brand.mjs`, `npm run generate:icons` e `node terminal/build-icon.mjs`, nesta ordem. Não sobrescrever `official.png`.
