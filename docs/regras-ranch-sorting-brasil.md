# Ranch Sorting no Brasil — regras e funcionamento

> **Procedência / nível de confiança.** Compilado para servir de base de QA do app.
> A busca web retornou resumos de matérias e regulamentos; a leitura direta das páginas
> (PDFs do SGP, ABQM, A Tarde, RSNC) falhou por bloqueio de rede na sessão. Portanto:
> - ✅ = confirmado em resumos de fontes públicas (listadas no fim);
> - 🟡 = conhecimento geral da modalidade, **não confirmado** nesta sessão;
> - ❓ = varia por associação/evento — **o regulamento da prova manda**; o app precisa ser configurável.

## 1. Formato básico ✅

- Dupla de cavaleiros montados, em pista com **dois currais** (formato de "8", com porteira no meio).
- **10 bois numerados de 0 a 9** (+ 1 sem número / bezerros extras, conforme o evento: 11 ou 12 animais em pista).
- Um número é **cantado** pelo juiz (boi cantado); a dupla deve passar os bois **em ordem crescente a partir dele**
  (ex.: cantado 4 → 4,5,6,7,8,9,0,1,2,3), sempre do curral inicial para o curral de destino.
- Bois sem número ("sem marcação") não podem cruzar para o outro curral ✅.
- Vence quem passa mais bois; empatando em bois, **menor tempo** ✅.
- Tempo máximo (**varia** ❓): **60 s** (Fenagro, Tauá, AQHA/RSNC), **90 s** (Mangalarga), **120 s** (alguns eventos de team penning/QM),
  2min10s em prova descrita no Congresso do Quarto de Milha. Recorde: ~18,3 s em Barretos 2025 ✅.

## 2. Penalidades ❓ (variam)

- Boi **fora da sequência** cruzando para o outro lado: a prova é invalidada / sem tempo ("no time"), ou conta só os bois corretos até aquele ponto ✅/🟡.
- Estourar o tempo: contam-se os bois passados corretamente até o apito, tempo = limite 🟡.
- Em uma regra citada, passar do tempo cobra "mais uma passada" do conjunto ✅ (regra de campeonato específico).
- **SAT / sem aproveitamento**: 0 bois (tempo atribuído = máximo) — termo usado pelo app.

## 3. Estrutura da competição (modelo mais comum no Brasil) 🟡

1. **Inscrição de competidores** por categoria; **sorteio de duplas** (cada competidor corre N passadas, sempre com parceiros diferentes).
2. **Classificatória**: cada dupla sorteada corre uma vez. Ordem de entrada = número da passada.
3. **Ranking** por (bois ↓, tempo ↑). Os **top X** (corte configurável) vão à **final**.
4. **Final**: entram em ordem **inversa** da classificação (pior → melhor), para o melhor correr por último sabendo o tempo a bater.
5. Pode haver **final(is) por categoria** (ex.: 1D e 2D).
6. **Desempate** ❓: empate em bois **e** tempo → nova passada de desempate (run-off) / ou critério do regulamento.
7. Classificação final pode ser só a passada da final **ou** soma/média Qualif+Final ❓ (o `notes.txt` do projeto menciona "médias combinadas").

## 4. Categorias e composição de dupla ❓

Terminologia comum: **Aberta**, **Amador (19 / Light)**, **Principiante/2D**; divisão em **1D / 2D (/3D)**.
O app implementa: Aberta+Aberta proibido; qualquer dupla com exatamente 1 Principiante = 2D; Principiante+Principiante = 1D (elegível à 2D como reserva).
Em outras associações a regra é por **soma de pontos de handicap** (ex.: "Amador 19" = soma ≤ 19) — o app não modela isso.

## 5. Regras de negócio que o app deve garantir (derivadas)

| # | Regra | Fonte |
|---|-------|-------|
| R1 | Bois válidos: 0–10 (conforme nº de animais da prova) | ✅ |
| R2 | Tempo > 0 e ≤ limite configurado por prova | ✅/❓ |
| R3 | Ranking: bois ↓, depois tempo ↑ | ✅ |
| R4 | Empate total deve ter regra explícita (desempate) | ❓ |
| R5 | SAT = 0 bois e tempo-limite; sempre abaixo de qualquer passada válida com ≥1 boi | 🟡 |
| R6 | Dupla = 2 pessoas distintas; mesmo par não repete no sorteio | ✅ |
| R7 | Cada competidor faz exatamente N passadas (ou aviso claro) | 🟡 |
| R8 | Final em ordem inversa da classificação; nº da passada (sorteio) permanece | 🟡 |
| R9 | Resultado já lançado deve poder ser corrigido (erro de digitação do secretário) | 🟡 |
| R10 | Prova encerrada é imutável | 🟡 |
| R11 | Mesmo competidor em duas duplas finalistas: regra do evento ❓ (cavalo/descanso) | ❓ |
| R12 | Boi cantado ∈ 0–9 | ✅ |

## Fontes (resumos obtidos via busca)

- A Tarde/Fenagro — [Ranch Sorting: esporte de apartação](https://atarde.com.br/fenagro/ranch-sorting-esporte-de-apartacao-e-febre-na-fenagro-1298601), [como funciona](https://atarde.com.br/fenagro/ranch-sorting-como-funciona-a-competicao-queridinha-da-fenagro-1367311)
- Canal Rural — [21º Congresso Brasileiro do Quarto de Milha](https://www.canalrural.com.br/agricultura/modalidade-ranch-sorting-destaque-primeiro-dia-congresso-brasileiro-raca-quarto-milha-15478/)
- Band — [Recorde no ranch sorting, Barretos 2025](https://www.band.com.br/agro/noticias/recorde-mundial-no-ranch-sorting-marca-classificatoria-da-70-festa-do-peao-de-barretos-202508221230)
- Compre Rural — [ABQM aprova mudanças no Regulamento de Esportes](https://www.comprerural.com/conselho-de-administracao-da-abqm-aprova-mudancas-no-regulamento-de-esportes-da-raca/)
- Regulamentos de referência (EUA): [RSNC Rulebook](https://www.rsnc.us/Calendars/2019/2019Flyers/Rulebook052019.pdf), [TAMU Ranch Sorting rules](https://d54-h.tamu.edu/files/2013/08/Ranch-Sorting-rules.pdf)
