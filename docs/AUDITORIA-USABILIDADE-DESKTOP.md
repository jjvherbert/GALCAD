# Auditoria de usabilidade (desktop) e plano de correções

Dez. 2026. Âmbito: só desktop (≥ 1280 px). O telemóvel fica de fora.

## 1. Método

Usei a app no navegador (Vite em 127.0.0.1, Playwright com capturas) no papel de quatro pessoas:

- **Projetista CAD** habituado a SolidWorks/NX: peça, esboço, montagem, desenho.
- **Engenheiro de simulação** habituado a Abaqus/ANSYS: estudo, material, cargas, malha, cálculo, resultados.
- **Engenheiro naval** (Galkeel): casco, escantilhões, cálculos.
- **Principiante**: abre a app pela primeira vez e quer fazer uma peça e uma análise simples.

Cada achado tem:

- **ID**: prefixo do fluxo (G = moldura geral, P = peça/esboço, M = montagem, S = simulação, SE = seeding, D = desenho, B = principiante).
- **Severidade**:
  - **S1**: bloqueia ou engana.
  - **S2**: fricção forte.
  - **S3**: polimento.
- **Esforço**:
  - **P**: menos de meio dia.
  - **M**: 1 a 2 dias.
  - **G**: mais de 2 dias.

Só está aqui o que vi na app ou li no código. O CFD, os módulos navais e o editor de desenho foram vistos à superfície (ver §7).

## 2. Diagnóstico transversal

A app faz muita coisa. O que falta é **um modelo mental único**. Os problemas repetem-se em todos os fluxos:

1. **Três sistemas de navegação para a mesma coisa.** Na simulação, a fita (via `TAB_SECTION`/`SECTION_TAB` em `workspaces.ts`), a árvore (`SimBrowser.tsx`) e a barra de passos (`nav.step-bar` em `SimPanel.tsx`) abrem as mesmas secções. Os nomes não coincidem entre si. O utilizador não sabe qual é o caminho "certo".
2. **A fita mistura ações com navegação.** Separadores com botões que só abrem uma secção (`sim.section.*`) ficam ao lado de botões que fazem algo. «Esboço» aparece em quatro separadores de Design. «Desenho 2D» aparece em Montagem.
3. **Painéis demasiado cheios.** O painel abre tudo expandido: todas as cargas, todos os blocos da malha, avisos e «Agente» repetidos. O que interessa fica abaixo da dobra.
4. **Erros antes de o utilizador agir.** Em várias situações aparece um erro a vermelho antes de o utilizador ter escolhido alguma coisa:
   - a montagem diz «mesmo componente»;
   - o boleado mostra um erro;
   - a Verificação acusa falhas;
   - o esboço vazio diz «Totalmente definido».
5. **Jargão interno exposto.** Aparecem IDs crus na barra de estado, `C3D10`, «Elem. por volta 0», «Et», «k», «seed» e «bias» sem explicação.
6. **A pré-visualização parece o resultado final.** O fantasma (`viewport-colors.ts`, `ghost`/`applyGhost`) reconstrói o modelo com a feature aplicada e só torna translúcidas as faces novas. Um corte já aparece cortado, por isso não se percebe que ainda é pré-visualização.

## 3. Princípios (regra para cada correção)

- **P1 — A árvore navega, a fita age.** Um botão da fita faz sempre algo: cria, calcula ou mede. Para ir a uma secção usa-se a árvore. A barra de passos passa a mostrar só o estado, sem navegação própria (ou desaparece).
- **P2 — Painel acoplado, pop-up ou HUD.** A forma depende da interação:
  - **Painel acoplado** (tipo PropertyManager) para tudo o que precisa de seleção no 3D enquanto está aberto: features, restrições, cargas, apoios, seeding.
  - **Pop-up modal** para escolhas pontuais sem 3D: tipo de estudo, biblioteca de materiais, exportação, definições.
  - **HUD junto ao cursor** para introduzir um único número (distância, nº de divisões).
  - Nunca dois painéis para o mesmo objeto.
- **P3 — A pré-visualização é visivelmente provisória.** O corpo original fica intacto. A ferramenta aparece como volume translúcido com arestas: amarelo para adicionar, vermelho para remover. Há setas de arrasto para as cotas principais.
- **P4 — Um sítio por coisa.** Cada ação tem uma entrada principal; o menu de contexto pode repeti-la como atalho. Proibido repetir o mesmo bloco em dois painéis.
- **P5 — Erros só depois de agir.** Enquanto falta uma entrada, mostrar o que falta em tom neutro («Escolhe a 2.ª referência»). O vermelho fica para quando o utilizador fez algo inválido.
- **P6 — Texto explicativo só quando é útil, curto e direto.** Fica a explicação que ajuda a decidir ou evita um erro (uma ou duas frases, linguagem de projetista). Corta-se o que repete o rótulo, enche ou soa a texto gerado. O que só interessa a quem pergunta vai para uma dica (tooltip).
- **P7 — Vocabulário único.** O mesmo objeto tem o mesmo nome na fita, na árvore, no painel, na legenda e na barra de estado. Fica uma tabela de termos em `src/app/` (ver U1-4).

## 4. Achados e correções por fluxo

### 4.1 Moldura geral (fita, árvore, painel, menus)

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| G1 | S2 | «Esboço» repetido em Peça, Superfícies, Esboço e outros separadores; a fita fica sobrecarregada. | Esboço passa a ser um botão fixo à esquerda da fita (fora dos separadores), como no SolidWorks. Retirá-lo dos grupos. | `workspaces.ts`, `Toolbar.tsx` | P |
| G2 | S2 | Separadores Conhecimento, PMI e Automação com poucos botões cada. | Fundir num separador «Parâmetros». O STEP AP242 passa para Ficheiro › Exportar. | `workspaces.ts`, `commands.ts` | P |
| G3 | S2 | Menu de contexto da peça com 14 itens, que sai do ecrã em janelas baixas. | Máximo de 8 itens, agrupados por relevância à seleção (face, aresta, corpo). O resto fica em «Mais ›». O menu é reposicionado para caber. | `FloatingMenu.tsx`, `place-menu.ts` | M |
| G4 | S2 | O menu da árvore não tem Ocultar, Isolar nem Enquadrar. | Acrescentar os três, com atalhos. | `FeatureTree.tsx` | P |
| G5 | S2 | A barra de estado mostra IDs crus (`comp-3`, `face:…`). | Mostrar o nome visível do objeto e o tipo («Face plana · Base»). | `Statusbar`/`store` | P |
| G6 | S3 | Os atalhos (Ctrl+Alt+…) não aparecem nas dicas da fita. | Incluir o atalho na dica de cada comando. | `Toolbar.tsx`, `commands.ts` | P |
| G7 | S2 | Enquanto se edita uma feature, a fita fica toda cinzenta sem explicação. O painel tem ✓ e ✕ e o utilizador não sabe qual fecha. | Barra fina no topo do painel: «A editar: Extrusão 2 — ✓ Aceitar (Enter) · ✕ Cancelar (Esc)». Sem botões repetidos noutro sítio. | `PropertyPanel.tsx` | P |
| G8 | S3 | Ícone de «Forçar reconstrução» é um ponto sem significado. | Ícone de seta circular e rótulo na dica. | `Toolbar.tsx` | P |

### 4.2 Peça e esboço (projetista CAD)

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| P1 | S1 | Esboço vazio diz «Totalmente definido». | Estados: «Vazio», «Subdefinido (N graus livres)», «Totalmente definido», «Sobredefinido». | `SketchEditor.tsx` | P |
| P2 | S2 | Sem distinção de cor entre geometria subdefinida e definida. | Azul para subdefinida, preto (ou cinza-escuro no tema escuro) para definida, vermelho para sobredefinida — convenção SolidWorks. | `SketchEditor.tsx`, tema | M |
| P3 | S2 | Segunda linha da fita de esboço repete comandos da primeira. | Uma linha: Desenhar · Cotas · Relações · Modificar. Tirar «Features do esboço» (pertence a Peça). | `workspaces.ts` | P |
| P4 | S1 | A pré-visualização da extrusão e do corte parece final (ver §2.6). | Aplicar P3: volume-ferramenta translúcido separado, amarelo/vermelho, com arestas. O corpo original fica intacto até ✓. | `viewport-colors.ts`, `viewport-content.ts`, worker de pré-visualização | G |
| P5 | S2 | A extrusão não tem «De» (plano de início/desvio) nem setas de arrasto. | Campo «De: plano do esboço / desvio / superfície». Seta de arrasto no 3D para a profundidade. | `feature-ui.tsx`, viewport | M |
| P6 | S3 | Ângulo de saída sem valor 0° por defeito evidente / ativo à partida. | Saída desligada por defeito; ao ligar, 0° com foco no campo. | `feature-ui.tsx` | P |
| P7 | S2 | Boleado mostra erro antes de se escolher arestas. O realce fica depois de Desfazer. | P5 (mensagem neutra «Escolhe arestas»); limpar realce em `undo`. | `feature-ui.tsx`, `store` | P |

### 4.3 Montagem (projetista CAD)

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| M1 | S2 | «Escolhe dois componentes diferentes» a vermelho antes de escolher a 2.ª referência. | P5. Só mostrar se ambas as referências estão no mesmo componente. | `AssemblyUI.tsx` | P |
| M2 | S3 | Seletor «Alinhamento» cortado. | Largura mínima e rótulos curtos (Alinhado / Oposto). | `AssemblyUI.tsx`, `style.css` | P |
| M3 | S2 | «Inserir componente» em dois sítios. A lista pendente sobrepõe a lista de componentes. | Uma entrada (fita › Componentes › Inserir). A lista abre como pop-up modal com pesquisa (P2). | `AssemblyUI.tsx`, `workspaces.ts` | M |
| M4 | S3 | Ícones da árvore de montagem sem legenda (fixo, flutuante, restrição em falha). | Dica em cada ícone; estado também em texto no painel do componente. | `FeatureTree.tsx` | P |
| M5 | S2 | Propriedades de massa sempre visíveis no painel. | Mover para Avaliar › Propriedades de massa (pop-up). | `AssemblyUI.tsx`, `workspaces.ts` | P |
| M6 | S1 | BOM substitui a árvore, colunas cortadas, blocos «Assistente de BOM», «€/kg» e «Sugestões com o Claude» sem relação com a lista. | BOM abre como tabela larga (painel inferior ou janela). Colunas redimensionáveis. Custo e IA saem para um menu «Mais». | `BomPanel.tsx` | M |
| M7 | S2 | Interferência só aparece na barra de estado. | Lista de pares em painel, clique para isolar e realçar o volume. | `AssemblyUI.tsx`, viewport | M |
| M8 | S2 | Menu de contexto sem ações de montagem (fixar, flutuar, ocultar componente, abrir peça). | Acrescentar estas quatro quando a seleção é um componente. | `FloatingMenu.tsx` | P |
| M9 | S3 | «Criar desenho 2D» na fita de montagem. | Mover para Ficheiro › Novo desenho a partir de… (vale para peça e montagem). | `workspaces.ts` | P |
| M10 | S2 | Restrição recém-criada aparece «Não cumprido» sem dizer porquê. | Mostrar com que restrição entra em conflito e oferecer «Suprimir» ou «Editar». Hipótese por verificar: conflito real com outra coincidência. | `AssemblyUI.tsx`, solver de montagem | M |

### 4.4 Simulação FEM (engenheiro de simulação)

O fluxo esperado por quem vem do Abaqus/ANSYS é linear: **Estudo → Material → Apoios e cargas → Malha → Calcular → Resultados**. A app tem estes passos, mas espalhados por três navegações e cheios de blocos repetidos.

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| S1 | S1 | Três navegações (fita, árvore, barra de passos) com nomes diferentes. | P1. Árvore = navegação; cada nó com estado (✓, ⚠, vazio). A fita só tem ações (Novo estudo, Apoio, Carga, Gerar malha, Calcular, Mostrar resultado). A barra de passos fica como indicador não clicável ou sai. Retirar `sim.section.*` da fita. | `workspaces.ts`, `SimPanel.tsx`, `SimBrowser.tsx` | M |
| S2 | S2 | «Novo estudo» com 5 tipos na fita e os mesmos tipos como cartões no painel. «Fadiga» é um cartão que não faz nada. | Um botão «Novo estudo» que abre pop-up modal com os tipos. Tipos ainda não implementados não aparecem. | `SimPanel.tsx`, `SimEditors.tsx` | P |
| S3 | S3 | Estudo novo chama-se «Modal 3» mesmo quando é o primeiro modal. | Numeração por tipo a partir dos existentes. | `store` (estudos) | P |
| S4 | S2 | Campos do estudo abaixo da dobra. «Material: por fazer» aparece mesmo com material atribuído. Estados vazios repetidos. | Compactar o cabeçalho. Calcular o estado a partir do modelo. Um único estado vazio por secção. | `SimEditors.tsx`, `SimPanel.tsx` | P |
| S5 | S2 | Três formas de escolher material (lista, «Materiais», «Biblioteca»). Sem botão «Usar». «Et» e «k» sem nome. | Um botão «Material…» que abre a biblioteca (pop-up). Escolher + «Atribuir ao corpo». Rótulos completos com unidade: «Módulo tangente (MPa)», «Condutividade (W/m·K)». | `MaterialsDialog.tsx`, `SimEditors.tsx` | M |
| S6 | S1 | Cargas e apoios todos expandidos ao mesmo tempo. Nome na árvore diferente do painel. Cor da pressão diferente entre árvore e legenda. | Cada condição abre no painel acoplado só quando é selecionada na árvore ou criada (P2). Nome e cor vêm da mesma tabela (P7). | `SimEditors.tsx`, `LoadLegend.tsx`, `SimBrowser.tsx` | M |
| S7 | S2 | Verificação do modelo acusa falhas antes de o utilizador ter feito alguma coisa. | P5: antes de Calcular, mostrar só uma lista do que falta, em tom neutro. Vermelho só ao tentar calcular. | `SimCheck.tsx` | P |
| S8 | S2 | «Calcular» desativado; a razão só aparece no fundo do painel. | Dica no botão com a 1.ª coisa em falta; clicar no botão desativado leva à secção. | `SimPanel.tsx`, `Toolbar.tsx` | P |
| S9 | S2 | Sonda, Verificação e Calcular repetidos entre fita e painel Resolver. Texto de convergência longo. | P4. Painel Resolver: solver, opções, botão Calcular. Convergência num pop-up próprio (Malha › Convergência). | `SimPanel.tsx`, `ConvergencePanel.tsx` | P |
| S10 | S2 | Menu de contexto na simulação só tem itens de vista. | Na face: Apoio fixo, Pressão, Força, Contacto. Na aresta: Semear. No corpo: Material. | `FloatingMenu.tsx` | M |

### 4.5 Malha e seeding

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| SE1 | S1 | Seeding enterrado: criar seed no painel, depois escolher alvo, depois clicar arestas, depois ajustar com −/+ ou Shift+roda, depois B para alternar o bias. Sete passos sem guia. | Ferramenta «Divisões em aresta» na fita Malha. Clicar numa aresta cria ou acrescenta. HUD junto ao cursor com campo numérico com foco e os pontos aparecem logo na aresta. Enter confirma, Esc cancela. Bias como dois botões visuais (◀ ▶ / ◆) no HUD, sem letra. | `SeedHud.tsx`, `seed-actions.ts`, `viewport-seeds.ts` | M |
| SE2 | S2 | As seeds não aparecem na árvore. | Nó «Divisões» sob Malha, um filho por grupo, com nº de arestas e divisões. Clique seleciona e realça. | `SimBrowser.tsx` | P |
| SE3 | S2 | Jargão: «seed», «bias», `C3D10`, «Elem. por volta 0». | «Divisões», «Concentração (início/fim/extremos/centro)», «Tetraedro quadrático (C3D10)» só como dica. Esconder «Elem. por volta» quando 0 = automático, ou rotular «Automático». | `SimEditors.tsx`, `MeshAdvice.tsx` | P |
| SE4 | S1 | «Malha ao vivo» desativada sem o agente local e sem explicar porquê. Bloco «Agente» repetido. | Um único aviso no topo da Malha, só quando a malha real precisa do agente, com ação «Como ligar». A caixa fica escondida, não desativada, quando não há agente. | `SimEditors.tsx`, `live-mesh.ts` | P |
| SE5 | S2 | «Pré-visualizar» desativado sem razão. «Refinar» não dá retorno. | Dica com a razão. «Refinar» mostra o tamanho novo e redesenha a pré-visualização. | `SimEditors.tsx`, `MeshAdvice.tsx` | P |
| SE6 | S2 | Cabeçalhos da Malha confusos (global, local, avançado misturados). | Três blocos fixos: Tamanho global · Refinos locais (faces/arestas/divisões) · Avançado (fechado por defeito). | `SimEditors.tsx` | P |

### 4.6 Principiante

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| B1 | S2 | Ao abrir, a fita mostra dezenas de botões sem ponto de partida. | Ecrã inicial com «Nova peça», «Nova montagem», «Abrir», «Exemplos» e recentes. A fita aparece já com o separador certo. | `main.tsx`, `workspaces.ts` | M |
| B2 | S3 | Painéis com parágrafos explicativos longos ou redundantes. | P6: passagem por todos os painéis — manter e encurtar o que é útil, cortar o que repete o rótulo, passar o resto para dicas. | vários (`SimEditors.tsx`, `AssemblyUI.tsx`, `BomPanel.tsx`) | M |

### 4.7 Desenho 2D

| ID | Sev | Problema | Correção | Ficheiros | Esf |
|---|---|---|---|---|---|
| D1 | S2 | Inserir vista sem pré-visualização da vista antes de a pousar. | Vista segue o cursor em contorno até ao clique (como no SolidWorks). | `DrawingEditor.tsx` | M |

## 5. Fases e fatias (um PR por fatia)

Ordem pensada para tirar primeiro o que engana (S1) e o que é barato. Cada fatia segue o protocolo habitual: tsc, oxlint, testes, build, e2e e ui-check a 1440 px.

**U1 — Moldura e vocabulário (P/M)**

1. G1 + P3: Esboço fixo, fita de esboço numa linha.
2. G2 + M9: separador Parâmetros; Desenho e AP242 para Ficheiro.
3. G7 + G8 + G6: barra «A editar», ícone de reconstrução, atalhos nas dicas.
4. Princípio P7: tabela de termos e cores única (`terms.ts`), usada pela árvore, painel e legenda. Base para S6 e SE3.
5. G5: nomes na barra de estado.

**U2 — Erros a tempo e textos (P)**

1. P1, P7, M1, S7: estados neutros (P5).
2. SE3, S5 (só rótulos), B2: jargão e textos (encurtar; não apagar o que é útil).

**U3 — Simulação: navegação e painéis (M)**

1. S1: árvore como navegação; fita só com ações; barra de passos como indicador.
2. S2 + S3 + S4: pop-up de novo estudo; numeração; cabeçalho compacto.
3. S6: condições no painel uma a uma; cores da tabela única.
4. S5: biblioteca de materiais como pop-up com «Atribuir».
5. S8 + S9: Calcular explica o que falta; Resolver sem repetições.

**U4 — Malha e divisões (M)**

1. SE4 + SE6 + SE5: blocos da malha e aviso do agente.
2. SE1 + SE2: ferramenta «Divisões em aresta» com HUD e nó na árvore.

**U5 — Montagem (M)**

1. M2 + M4 + M5 + M8.
2. M3: inserir como pop-up.
3. M6: BOM como tabela larga.
4. M7 + M10: interferência e restrições em conflito com explicação.

**U6 — Interação 3D (G)**

1. P4: pré-visualização com volume-ferramenta (P3). Começar pela extrusão e corte; depois revolução e furo.
2. P5 + P6: «De» e setas de arrasto.
3. G3 + G4 + S10: menus de contexto por tipo de seleção.
4. P2: cores de definição do esboço.

**U7 — Entrada e desenho (M)**

1. B1: ecrã inicial.
2. D1: pré-visualização de vistas.

## 6. Como medir

Antes e depois de cada fase, repetir estes percursos e contar cliques e mudanças de painel:

- Peça com uma extrusão, um furo e um boleado.
- Montagem de 2 peças com 2 restrições.
- Estudo estático de uma placa (apoio, pressão, malha, calcular, ver tensões).
- Três divisões em arestas de uma placa.

Objetivo: nenhum erro a vermelho antes de agir. Para o seeding, menos de 4 cliques de «quero divisões nesta aresta» até ver os pontos.

## 7. Fora do âmbito ou não verificado

- Telemóvel e tablet: fora do âmbito por decisão.
- CFD: só vi que reutiliza os mesmos padrões da FEM (`CFD_TABS`). Os achados S1, S6, S7 e S8 devem aplicar-se, mas não foi verificado.
- Módulos navais (Galkeel), automação e otimização: não auditados nesta passagem.
- Editor de desenho: só o ponto D1. O resto não foi percorrido.
- M10: a causa do «Não cumprido» não foi confirmada.
- Estimativas de esforço são indicativas, não medidas.

## 8. Estado (22 dez. 2026)

Todas as fatias U1–U7, a passagem B2 e as correções #310–#320 estão no `main`. Varrimento completo verde em `2a9da06`: tsc, lint, build, as 14 suites e2e e o e2e desktop (CSP sem violações).

| Fatia | PR |
|---|---|
| U1.1 G1+P3 | #258 |
| U1.2 G2+M9 | #259 |
| U1.3 G7+G8+G6 | #260 |
| U1.4 P7 (termos) | #261 |
| U1.5 G5 | #262 |
| U2.1 estados neutros | #263, #300, #303 |
| U2.2 jargão e textos | #264 |
| U3.1 S1 | #266, #282 (CFD) |
| U3.2 S2+S3+S4 | #268 |
| U3.3 S6 | #269, #286 |
| U3.4 S5 | #273, #304 |
| U3.5 S8+S9 | #279 |
| U4.1 SE4+SE5+SE6 | #292, #296 |
| U4.2 SE1+SE2 | #278, #295 |
| U5.1 M2+M4+M5 | #283 |
| U5.2 M3 | #284 |
| U5.3 M6 | #287 |
| U5.4 M7+M10 | #289 |
| U6.1 P4 | #285 |
| U6.2 P5+P6 | #290 |
| U6.3 G3+G4+S10 (+M8) | #293, #298, #301 |
| U6.4 P2 | #297 |
| U7.1 B1 | #291 |
| U7.2 D1 | #294 |
| B2 textos ecrã a ecrã | #311 (Calc, Galkeel), #312 (PMI, Script, Conhecimento), #313 (features, esboço), #314 (editores FEM/CFD), #316 (painel de simulação, verificação, convergência, materiais), #318 (desenho, variáveis, linhas de realce) |

Correções encontradas pelo caminho: vírgula decimal (#299, #302, #308), tabelas com `tbody` (#305, #307), CSP desktop (#277), teste de fumo da CSP no Electron (#310), unidade da dilatação térmica (#317), leitura de listas vazias OpenFOAM e histórico SU2 truncado (#315), setas do escoamento livre no CFD externo (#319), rótulos da barra de passos sem reticências (#320).

Por verificar ou por fazer:

- B2 feito, mas dicas novas não vistas no ecrã: qualidade da malha nos resultados, painel CFD, RBE2/RBE3, curva plástica, passo explícito, partição, «Apagar face».
- Teste de fumo da CSP no Electron existe (#310); não testado contra uma violação forçada nem na app empacotada. Sem GPU real.
- Editor de contacto (só em montagens) e tabelas de Calc, Galkeel, PMI e Script: corrigidos no código, não vistos no ecrã.
- Aviso de vírgula ambígua (#308): visto só no campo Filete. `pow(2,3)` sem espaço também é assinalado; com espaço passa.
- Legenda de cargas escondida nos resultados: intencional (#168). Legenda CFD vista com um campo real (`cfdView` de teste), sem solver OpenFOAM/SU2 real.
- SU2 não devolve campo para o 3D: sem cores nem legenda nos resultados SU2.
- Tabela do Galkeel por ver: falta o submódulo `vendor/galkeel-calculadora`. Polar do Calc sem XFOIL.
- `tests/sketch-snap-perf.test.ts` falhou uma vez por tempo (2,8 ms > 2 ms) e passou à segunda.
