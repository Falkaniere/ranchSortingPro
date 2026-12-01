# Relatório de QA — Ranch Sorting Pro

Base de regras: [`regras-ranch-sorting-brasil.md`](./regras-ranch-sorting-brasil.md).
Legenda de evidência: **[T]** reproduzido por teste executado (`src/qa/qa-ranch-sorting.test.js`) ·
**[E]** análise estática do código (leitura; **não executado** em navegador/Firebase) ·
**[R]** divergência de regra que depende do regulamento da prova.

Baseline: `react-app-rewired test` → 3 suítes passam; `App.test.js` e `RootRoute.test.js` falham só por
`auth/invalid-api-key` (sem `.env` do Firebase no ambiente de teste — não é bug de lógica, mas esses testes não rodam em CI sem as variáveis/mocks).

## Crítico / Alto

| ID | Achado | Evid. |
|----|--------|-------|
| A-01 | **Sorteio trava a aba (laço infinito)** com passadas fracionárias. O campo "rodadas" do Dashboard (`Dashboard/index.tsx:318`) aceita `1.5` (só limita min/max, não trunca) e `generateUniqueDuos` não valida inteiro → `while(true)` do Havel-Hakimi nunca termina. Repro: nº de rodadas `1.5` → "Sortear Duplas". Corrigir: `Math.trunc` no input + `Number.isInteger` em `pairing.ts`. | [T] (processo travou, abortado por timeout) |
| A-02 | **Perda de resultado por salvamento com debounce**: (a) `useDebouncedFirestoreSave` descarta o patch pendente ao desmontar/`loadCompetition`/`cancelPending` sem flush — fechar a aba ou trocar de prova em <1,5 s perde a última passada; (b) o patch é zerado **antes** do `persist`, e o erro só vai para `console.error` — sem internet no rancho a passada some sem aviso e só "reaparece" se houver outra edição depois. | [E] |
| A-03 | **Final sem edição/exclusão**: a Qualificatória tem lápis de correção; a Final não. Digitou 8 em vez de 9 bois → sem como corrigir (e `Finalizar` é irreversível). Qualificatória também não permite excluir/refazer. | [E] |
| A-04 | **Editar uma passada SAT na Qualificatória é impossível**: `startEdit` preenche tempo=120, mas `saveEdit` rejeita >`MAX_PASS_TIME_SECONDS` (90); e mesmo com tempo válido, `updateQualifierResult` não limpa `isSAT`, então `normalizeSAT` continua forçando 0 bois/120 s. Se o SAT foi lançado por engano, não há correção. | [E] |
| A-05 | **Importar duplas do Excel com `Categoria` em minúsculas/variação (`1d`, `2d`, `Dupla 1D`) grava `group` inválido** (cast sem normalizar, `importExcel.ts`). Duas telas filtram por `=== '1D'/'2D'` → a dupla some das listas, dos rankings e da final 2D, mas continua contando no ranking geral (1D). Também perde `doublePrincipiante`, `passNumber` e cria competidores novos com categoria "Light"/"Principiante" inventada. | [E] |
| A-06 | **Editar competidor depois do sorteio deixa dupla desatualizada**: renomear/mudar categoria só altera `competitors[]`; `duo.label` e `duo.group` ficam velhos → ranking/final mostram nome antigo e a dupla pode ficar no grupo (1D/2D) errado. Excluir competidor remove as duplas, mas **não** as passadas já lançadas (resultados órfãos aparecem com o `duoId` no lugar do nome). Edição/exclusão ficam liberadas em qualquer status ≠ finished. | [E] |

## Médio

| ID | Achado | Evid. |
|----|--------|-------|
| M-01 | **Sem desempate** (bois e tempo iguais): ordem = ordem de inserção. No corte do top X isso decide quem vai à final sem critério (ex.: `a`/`b` empatados e corte 1 → resultado depende da ordem do Map). Na final, idem para o pódio. Regulamentos preveem run-off/critério. | [T] Q-01, Q-02, F-01 · [R] |
| M-02 | **Limite de tempo fixo em 90 s**, SAT = 120 s, ambos hard-coded. Padrão BR mais comum é 60 s (Mangalarga 90 s; outros 120 s). Deveria ser campo da prova. Com limite 60 s o app aceita 61–90 s como válido. | [T] U-02 · [R] |
| M-03 | **0 bois com tempo curto vence 0 bois com tempo longo** (e fica acima do SAT). Com 0 bois o tempo não deveria diferenciar. | [T] Q-03 |
| M-04 | **Sorteio falha por completo** quando há muitas "Aberta" (ex.: 4 Abertas + 2 Light, 2 passadas; ou só 2 Abertas), com a mensagem enganosa "reduza as passadas ou altere a seed". Deveria explicar a incompatibilidade Aberta+Aberta e/ou gerar o máximo + aviso (o aviso `underserved` existe, mas nunca é alcançado nesses casos). | [T] P-01, P-02 |
| M-05 | **Mesmo competidor em duas duplas finalistas** (parceiros diferentes) não é detectado nem avisado — conflito de cavalo/descanso comum em regulamentos. | [T] F-02 · [R] |
| M-06 | **Finalistas são recalculados "ao vivo"**: dá para abrir `/record` e editar uma qualificatória enquanto o status é `final`, mudando quem é finalista e quem já correu (passadas da final de quem saiu do top ficam sem ordem lógica). | [E] |
| M-07 | **"Finalizar Competição" não exige todas as passadas da final** (acessível por URL ou com pendentes). Prova encerrada fica com final incompleta e imutável. | [E] |
| M-08 | **Nomes duplicados** não são barrados no sorteio, no import por planilha/PDF nem na confirmação de inscrição (nome+categoria diferentes viram 2 competidores). Só o formulário manual bloqueia. Gera duas pessoas "Ana" com labels idênticos. | [T] P-03 · [E] |
| M-09 | **Final = só a passada da final** (zera a qualificatória), enquanto `notes.txt` pede "médias combinadas (Qualif + Final)" e ordem final do pior para o melhor. Há divergência entre a spec pendente e o comportamento atual — decidir regra por evento (ver regras §3.7). | [R] |
| M-10 | **Categoria desconhecida vira "Aberta"** silenciosamente (typo "Priincipiante", "Principiante 2D", "3D"), podendo bloquear pareamentos e mudar o grupo. | [T] C-01, C-02 |

## Baixo / observações

- **B-01** `normalizeName` apaga caracteres não latinos → nomes viram `''` e "empatam" na checagem de duplicidade. [T] U-01
- **B-02** Tempo guardado com precisão total mas exibido com 2 casas: dois tempos podem aparecer iguais (30,00 s) e ranquear diferente. Arredondar na entrada (centésimos). [E]
- **B-03** Passadas diferentes por competidor ("passada extra" manual) não são suportadas — erro "deve ser único". Provável decisão de design. [T] P-05
- **B-04** `crypto.randomUUID()` só existe em contexto seguro (HTTPS/localhost); acessar o app por IP da rede local (HTTP) quebra cadastro/lançamento no rancho. [E]
- **B-05** `firestore.rules`: qualquer usuário autenticado lê **todas** as provas (inclui competidores e resultados); `competitorProfiles` aceita `create` de qualquer um (spam/falsificação); nada impede o dono de alterar prova `finished` (a "imutabilidade" é só da UI). [E]
- **B-06** Resultados/duplas/competidores vivem em **um único documento** Firestore (limite 1 MiB) e cada autosave reescreve o array inteiro: dois dispositivos (secretaria + locutor) = last-write-wins, perdendo passadas. [E]
- **B-07** Importar duplas do Excel substitui todas as duplas existentes sem confirmação e sem checar resultados já lançados; linha com 1 nome só gera erro genérico. [E]
- **B-08** `QualifiersResults` (tela legada) mostra tempo sem formatação e sem SAT. [E]
- **B-09** "Está duplicando duplas" (`notes.txt`): não consegui reproduzir no gerador (ids únicos em 6 seeds; ids = chave ordenada). Suspeitos: import Excel/PDF (ids aleatórios, sem checar par existente), confirmação de inscrição + novo sorteio, nomes duplicados (M-08).

## O que foi validado e está OK (testes)

Ranking bois↓/tempo↑; SAT normalizado; melhor passada por dupla; final em ordem inversa; saneamento do corte (0, negativo, NaN, decimal, > nº de duplas); 2D disputa as duas finais; Aberta+Aberta único par inválido; grupos 1D/2D e Principiante+Principiante; sorteio com 6 seeds (todos com N passadas, sem pares repetidos, sem Aberta+Aberta, ids únicos, `passNumber` sequencial, reprodutível); N ímpar com passada extra e aviso; erros de passadas > N-1 e < 2 competidores.

## Status das correções (rodada 2)

Legenda: ✅ corrigido, com teste de regressão · 🟡 mitigado (o app sinaliza; a regra é do regulamento) · ⏸ pendente (decisão ou fora do escopo)

| ID | Status | O que mudou |
|----|--------|-------------|
| A-01 | ✅ | `generateUniqueDuos` exige um nº inteiro de passadas; o Dashboard trunca o valor (`sanitizeNumRounds`). |
| A-02 | ✅ | Autosave: uma gravação que falha volta para a fila e é re-tentada a cada 5 s; o cabeçalho mostra "⚠ Sem conexão — tentando salvar"; trocar de prova, desmontar a tela ou fechar a aba força a gravação (a aba pede confirmação); a confirmação de inscrição grava o pendente antes da transação. |
| A-03 | ✅ | A Final tem correção (✎) e exclusão de passada; a Qualificatória ganhou exclusão (🗑). |
| A-04 | ✅ | A edição tem a caixa "SAT"; desmarcar converte em passada normal (`updateQualifierResult(..., isSAT)`). |
| A-05 | ✅ | `utils/importDuos.ts`, usado por Excel e PDF: grupo normalizado (`1d`, `D2`, `Dupla 2D`), id estável por par, sem duplicar pares, grupo derivado das categorias quando os dois competidores já existem, linhas ruins ignoradas com aviso; importar fica bloqueado se já houver passadas e pede confirmação antes de substituir. |
| A-06 | ✅ | Editar um competidor atualiza o label e o grupo das duplas dele; mudar a categoria ou excluir é bloqueado se ele já tem passadas; o nome duplicado é validado na edição. |
| M-01 | 🟡 | O app não sorteia o vencedor de um empate: os empates na Qualificatória (linha de corte) e na Final aparecem com a marca EMPATE e um aviso. |
| M-02 | ✅ | O tempo máximo é um campo da prova (padrão 60 s, faixa 10–120 s; provas antigas ficam com 90 s). Tempo arredondado a centésimos, aceita vírgula. |
| M-03 | ✅ | Com 0 bois o tempo não desempata (`compareByScore`). |
| M-04 | ✅ | Com Abertas demais, o sorteio gera o máximo de duplas possível e avisa; se forem só Abertas, a mensagem explica o motivo. |
| M-05 | 🟡 | A Final avisa quando o mesmo competidor está em 2+ duplas finalistas (`findRiderConflicts`). |
| M-06 | ✅ | A Qualificatória fica somente leitura quando a prova está na Final; a 1ª passada lançada muda o status de `draft` para `qualifier` (isso fecha as inscrições pelo portal). |
| M-07 | ✅ | "Finalizar" fica desabilitado enquanto houver passadas da final pendentes (`pendingFinalPasses`) e pede confirmação. |
| M-08 | ✅ | Sorteio: id repetido dá erro e nome repetido gera aviso; os imports comparam nomes normalizados; a confirmação de inscrição recusa um nome que já existe com outra categoria. |
| M-09 | ⏸ | A regra da classificação final (só a passada da final ou média Qualif+Final) depende de decisão do organizador. |
| M-10 | ✅ | `parseCategory` reconhece sufixos e acentos e devolve `null` quando não reconhece; a importação de competidores avisa e marca a categoria desconhecida. |
| B-01 | ✅ | `normalizeName` preserva letras Unicode. |
| B-02 | ✅ | `parsePassTime` arredonda o tempo a centésimos. |
| B-03 | ⏸ | Passadas diferentes por competidor: decisão de design. |
| B-04 | ✅ | `utils/uuid.newId()` cobre a falta de `randomUUID` (acesso por HTTP). |
| B-05 | ⏸ | As regras do Firestore afetam produção e o portal; pedem uma revisão dedicada. |
| B-06 | ⏸ | Last-write-wins entre dispositivos e documento único: mudança de arquitetura. |
| B-07 | ✅ | Ver A-05. |
| B-08 | ✅ | A tela legada formata o tempo e mostra SAT; a SAT também passa a aparecer no Excel e no portal do competidor. |

Testes: `src/qa/qa-ranch-sorting.test.js` (lógica), `src/qa/qa-screens.test.jsx` (telas Qualificatória, Final e Resultados com o `ResultsProvider` real), `src/hooks/useLocalFirstSave.test.js` (salvamento offline-first). `App.test.js` e `Qualifiers/index.test.jsx` já falhavam antes desta rodada (sem `.env` do Firebase; teste de carga desatualizado sem `AuthProvider`; ESM do `pdfjs`).

## Rodada 3 — salvamento offline-first

A correção do A-02 da rodada 2 ainda esperava a confirmação do servidor. Sem internet essa confirmação nunca chega (o Firestore deixa a Promise pendente, sem rejeitar), então:

- o cabeçalho ficava em "Salvando..." para sempre e o aviso de "sem conexão" nunca aparecia;
- trocar de etapa ("Ir para a Final", "Finalizar") travava.

O salvamento foi refeito em `hooks/useLocalFirstSave.ts`, que substitui o `useDebouncedFirestoreSave`:

1. **Salvo = gravado no aparelho.** A escrita entra no cache persistente do Firestore em milissegundos, sobrevive a recarregar a página e é enviada sozinha quando a conexão volta. O cabeçalho mostra "✓ Sincronizado", "Salvo no aparelho · sincronizando…", "Offline · salvo no aparelho" ou "⚠ Erro ao enviar — tentando de novo".
2. **Cada passada é gravada em ~300 ms** (antes, 1,5 s). O estado da prova é atualizado na hora.
3. **A troca de etapa não espera a rede.** Mudar de aba, mudar o status da prova, esconder ou fechar a aba, ou desmontar a tela grava o pendente e segue.
4. **Recusa do servidor:** o patch é re-tentado com espera crescente (5 s até 60 s), sem sobrescrever campos regravados depois.

Validado com o SDK real do Firestore com a rede desligada: a leitura local devolve o dado em ~7 ms e a confirmação do servidor fica pendente.

Limitações:

- A confirmação de inscrição (transação) e a criação de prova precisam de internet.
- Se o app for fechado offline, ele precisa ser aberto de novo no mesmo aparelho para enviar os dados.
- Dois aparelhos lançando passadas na mesma prova continuam em last-write-wins (item 4, pendente).

## Como rodar

```bash
CI=true npx react-app-rewired test --watchAll=false src/qa src/hooks src/core src/routes
```

Cada achado corrigido tem teste de regressão identificado pelo ID (ex.: `[P-04]`).
Não coberto (precisa de navegador/Firebase emulado): telas, autosave, regras do Firestore, exportações PNG/Excel, importação de PDF.
