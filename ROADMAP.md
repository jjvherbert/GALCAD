# Roadmap

Produto: CAD geral de sólidos e superfícies. Os módulos de domínio (náutica, FEA, …) são plugins por cima de um núcleo genérico, e o núcleo nunca depende de um plugin.

## Visão do produto

CAD paramétrico completo, com **paridade com o SolidWorks** na modelação, nos comandos, nos atalhos de rato e de teclado e na navegação. A isto juntam-se:
- o melhor do **CATIA**: superfícies GSD, classe A, knowledgeware, publicação;
- as **tags/atributos e o PMI** do **Siemens NX**;
- outras boas ideias, para um produto completo.

Os domínios de engenharia entram como módulos:
- **moldes:** saída e análise de inclinação, linha de partição, superfícies de fecho, núcleo/cavidade, contração;
- **compósitos:** plies, zonas, rosetas, sequência de laminação, planificação, exportação para corte;
- **náutica;**
- **FEM:** pré-processador associativo que exporta para solvers abertos (CalculiX, Code_Aster, Elmer, MYSTRAN), com integração direta dos solvers numa etapa posterior.

**Ligação ao cálculo.** Um adaptador ajusta automaticamente o esboço (e as cotas que o comandam) a partir de um **modelo FEM de ordem reduzida (ROM)**. O ROM avalia rapidamente o desempenho, por exemplo tensão, rigidez ou deslocamento, em função dos parâmetros. Um otimizador move as variáveis e as cotas do esboço até cumprir os objetivos e restrições, e o resultado é verificado com o FEM completo.

## Fase 0: protótipo ✅
OpenCASCADE/WASM num worker, visualizador Three.js, exportação STEP/STL, primeiro sistema de plugins.

## Fase 1: modelação de peças (nível SolidWorks, núcleo) ✅ (com as limitações listadas)
- ✅ Esboço 2D: linhas, retângulos, círculos, arcos, splines, pontos, construção; relações e cotas com o PlaneGCS; graus de liberdade, conflitos, arrasto
- ✅ Árvore de features editável: editar, suprimir, apagar com dependentes, reordenar com validação, rollback
- ✅ Extrusão e corte (cega, simétrica, através de tudo, até à face, 2.ª direção, saída), revolução, varrimento, loft, nervura
- ✅ Furos ISO: passagem (273), roscado (broca D − P, rosca cosmética), rebaixo, escareado, cego ou passante
- ✅ Filete, chanfro, casca, inclinação
- ✅ Padrões linear e circular, espelho (de features ou do corpo)
- ✅ Planos, eixos e sistemas de coordenadas de referência
- ✅ Variáveis globais e equações
- ✅ Nomeação topológica estável pelo histórico do OCC (`Generated`/`Modified`), com recurso por nome-base e por posição
- ✅ Formato de projeto aberto (JSON), importação STEP, desfazer e refazer, cache incremental
- ✅ Exportação STEP, STL, 3MF, OBJ e glTF; propriedades de massa

**Pendentes da Fase 1** (a fazer antes ou em paralelo com a Fase 2):
- ✅ Aparar, estender, filete de canto e deslocar no esboço
- ✅ Converter arestas do modelo para o esboço, ligadas pelo nome topológico (acompanham o modelo)
- ✅ Chanfro de esboço (distância igual, distância + ângulo, duas distâncias)
- ✅ Espelhar entidades no esboço
- ✅ Repetir entidades no esboço (linear: passo ou comprimento total; circular: 360°, ângulo total ou ângulo entre cópias)
- ✅ Aparar splines (cortadas por linhas, círculos, arcos ou splines)
- ✅ Seleção de regiões (contornos selecionados) em esboços com curvas que se cruzam ou sobrepõem
- Feature fina (*thin*), "até ao próximo", "até ao vértice", "até à face" com faces curvas
- Tabela de configurações (famílias de peças) a partir das variáveis
- Gestão de multi-corpo (listar, ocultar, combinar)

## Fase 2: superfícies (nível SolidWorks Surfacing) ✅ (com as limitações listadas)
- ✅ Corpos de superfície no motor (chave = feature criadora), resolução de referências em sólido + superfícies + curvas, malha e exportação conjuntas
- ✅ Curvas 3D: spline por pontos, esboço projetado em faces, interseção, curva composta, hélice; usáveis como caminho de varrimento, limite de superfícies e arestas de referência
- ✅ Superfície extrudida, de revolução, varrida (caminho = esboço ou curva 3D) e loft
- ✅ Superfície limite (*boundary*) em duas direções, com curvas guia interiores e contacto/tangência/curvatura nos limites
- ✅ Preenchimento N-lados, superfície regrada (normal, tangente, direção), superfície deslocada
- ✅ Aparar (plano, superfície, esboço) e aparar mútuo; desaparar; costura (com sólido); espessar; substituir face; apagar face e apagar e remendar
- ✅ Padrões e espelho de corpos de superfície; o aparar entra no grafo de dependências das features a jusante
- ✅ Análises: zebra, curvatura (gaussiana/média, exata por vértice), inclinação, desvio de tangência nas arestas; verificação automática do desvio G1 nos preenchimentos, limites e remendos

Limitações que passam para a Fase 4 (geometria de classe A e cura): o remendo não prolonga as faces vizinhas (não reconstrói cantos vivos, *delete and heal* verdadeiro); substituir face pressupõe faces laterais aproximadamente paralelas à normal da face; o loft não tem condições de tangência nos extremos (usar a superfície limite); tangência difícil com faces vizinhas quase perpendiculares ao remendo (detetada e avisada).

## Fase 3: montagens, desenhos 2D e BOM ✅ (com as limitações listadas)
- ✅ **Projeto multi-documento** (`.cadp.json`): peças, montagens e desenhos, com abas; propriedades da peça (número, descrição, material, massa volúmica, propriedades personalizadas); ficheiros antigos de peça única abrem como projeto
- ✅ **Montagens**: componentes (peças e subconjuntos rígidos), mates coincidente, concêntrico, paralelo, perpendicular, distância, ângulo, tangente e fixar, com solver próprio (Levenberg–Marquardt, arranques múltiplos), graus de liberdade e mates em conflito; mates a faces de dentro de subconjuntos; massa com a densidade de cada peça; deteção de interferências; exportação da montagem (STEP/STL/malhas)
- ✅ **Desenhos técnicos 2D associativos**:
  - formatos ISO 216 (A4–A0), esquadria e zonas (ISO 5457), legenda (ISO 7200) com símbolo do método de projeção, massa e material;
  - vistas de modelo, projetadas (1.º/3.º diedro, alinhadas), isométrica, corte (com tracejado), pormenor e auxiliar, por HLR; ocultas e tangentes; marcas e linhas de centro;
  - cotas do modelo (esboços paralelos à vista) e cotas de desenho (horizontal, vertical, alinhada, raio, diâmetro, ângulo) com tolerâncias e ajustes ISO 286; cota inteligente;
  - GD&T (ISO 1101, 14 características), referências, estado de superfície, soldadura (ISO 2553), notas, balões (automáticos) e tabela de BOM;
  - exportação PDF vetorial, DXF R12 (camadas e tipos de linha) e SVG.
- ✅ **BOM**: nível de topo, só peças, indentada; massas; painel na montagem; exportação CSV e XLSX; tabela no desenho com os balões ligados
- ✅ **BOM com IA** (sempre sugestões a aceitar uma a uma):
  - assistente local, sem rede: reconhecimento de parafusos ISO 4017, porcas ISO 4032, anilhas ISO 7089, rolamentos (ISO 15), cavilhas ISO 2338 a partir da geometria; descrições normalizadas; processo provável; material de partida; duplicados e quase-duplicados; massa volúmica incoerente com o material; números repetidos; itens sem balão; custo indicativo (€/kg editável) e prazo indicativo; categoria de fornecedor (nunca empresas);
  - opcional: sugestões do Claude (API da Anthropic, chave do utilizador só em memória; envia a BOM e um resumo da geometria; resposta estruturada validada).

Pendente (passa para fases seguintes): peças em contexto (editar uma peça com referências à montagem); arrastar componentes com o rato respeitando os mates; vistas explodidas; DWG nativo (formato fechado: usar o DXF ou um conversor externo); cotas por coordenadas/cadeia e quebras de vista; numeração de balões própria em BOM "só peças"; ligação a ERP/PLM; catálogo de normalizados mais completo (DIN, ISO 4762, 4014…).

## Fase 4: funcionalidades inspiradas no CATIA ✅ (com as limitações listadas)
- ✅ **GSD**: multi-secção com guias (Gordon), spine e tangência nos extremos; concordância (blend) G0/G1/G2 com tensão; varrimento circular (3 guias, 2 guias + raio, tubo); varrimentos com binormal, suporte, guia (orientar/contacto/bordo) e lei de escala; extrapolação de superfícies e curvas (tangente/curvatura); regrada a um ângulo; juntar (ligação, tangência, simplificar) e curar (folgas, ShapeFix, quase-tangências)
- ✅ **Classe A**: continuidade G0–G3 por aresta (folga, ângulo, curvatura, derivada da curvatura), linhas de realce (normais exatas), pentes de curvatura (porcupine); a tangência pedida em cada superfície amostrada é medida e reportada
- ✅ **Forma livre**: controlo direto dos polos NURBS (patch ou face convertida), arrasto no 3D e edição numérica, edições guardadas por índice
- ✅ **Knowledgeware**: expressões lógicas, regras, verificações com medidas do modelo, tabela de configurações (peças, componentes de montagem, BOM, CSV), templates de features (PowerCopy/UDF) com entradas e parâmetros
- ✅ **Publicação** de geometria com nomes estáveis e **referências externas controladas** (ligadas/congeladas, posição de montagem, deteção de ciclos); mates a publicações
- ✅ **STEP AP242** com produtos com nome, cores e estrutura de montagem; **o PMI semântico passa para a Fase 5** (o modelo de PMI 3D é definido lá)

Pendente (passa para fases seguintes): concordância G3; *delete and heal* com prolongamento das faces vizinhas; cura que deforma para repor tangência; forma livre sobre faces recortadas (manter os limites); peças em contexto completas e posição externa que acompanha a montagem; estrutura AP242 com subconjuntos aninhados.

## Fase 5: PMI, tags e produção (inspirado no Siemens NX) ✅ (com as limitações listadas)
- ✅ PMI 3D semântico: referências (ISO 5459), cotas com o valor medido no modelo e afastamentos ou classe ISO 286 (tabelas IT5–IT11 até 500 mm, ajustamentos), tolerâncias geométricas ISO 1101 (14 características, ⌀, Ⓜ/Ⓛ, até três referências), estados de superfície e notas ligados às faces pelo nome topológico; validação contra a norma e a geometria; rótulos no 3D
- ✅ Tags e atributos no corpo, em features e em faces, pesquisáveis em todo o projeto e exportáveis em CSV
- ✅ Exportação STEP AP242 com PMI semântico (verificada com o leitor GD&T do OpenCASCADE); ✅ vistas de modelo (orientação + PMI mostrados) para MBD

- ✅ PMI importado para os desenhos 2D (out. 2026): cotas com tolerância na vista em verdadeira grandeza (⌀ na vista do círculo), GD&T, referências, rugosidade e notas na vista de perfil, associativos ao modelo

Pendente: apresentação gráfica do PMI no STEP (texto e linhas de chamada, polilinhas ou *tessellated annotation*), visibilidade e ângulos do PMI no desenho, PMI em montagens, ISO 286 completa (todas as letras, IT01–IT18, até 3150 mm), leitura de PMI de STEP importados, comparação com medições (relatório de inspeção a partir do PMI).

## Módulos (plugins), desenvolvidos em paralelo quando o núcleo o permitir
- **nautica** (já existe um casco paramétrico simples com hidrostática de conceção):
  - linhas e fairing do casco, tabelas de offsets;
  - hidrostática e curva GZ (ISO 12217 via `galkeel-calculadora`, sem reimplementar);
  - estrutura e laminados de PRFV, apêndices com perfis NACA;
  - planificação de chapas.
- **fem:** pré-processador compatível com solvers abertos — ver a secção própria abaixo. Casos náuticos, como as pressões da ISO 12215-5, vivem no plugin `nautica` (cálculo na `galkeel-calculadora`, sem reimplementar).
- **rom-fea (esboço adaptativo):**
  - amostragem do espaço de parâmetros (variáveis e cotas) com o FEM completo;
  - modelo de ordem reduzida (POD/RBF ou PGD, com estimativa de erro);
  - otimização sobre o ROM com restrições geométricas, aplicada às cotas do esboço pelo próprio motor paramétrico;
  - verificação final com o FEM completo, mostrando sempre as hipóteses e os limites de validade do ROM.
- **moldes:**
  - análise de inclinação por cores;
  - linha e superfície de partição;
  - fecho de furos;
  - núcleo e cavidade;
  - fator de contração;
  - machos e postiços;
  - canais e arrefecimento (mais tarde).
- **compósitos:**
  - definição de plies e zonas sobre superfícies;
  - rosetas e orientação;
  - drapeamento e planificação, com previsão de enrugamento;
  - tabelas de laminação;
  - exportação para corte e laser de posicionamento;
  - ligação ao FEA de cascas laminadas.
- **cam / fabrico** (opcional): exportação para impressão 3D (3MF, já existe) e corte (DXF).

## Pré-processador FEM/CFD compatível com solvers abertos (módulo `fem`)

**Escolha dos solvers (out. 2026)** — os melhores abertos por domínio, integrados como processos separados:

| Domínio | Escolha | Porquê | Estado na app |
|---|---|---|---|
| Estruturas e térmica (linear, modal, encurvadura, não linear, contacto) | **CalculiX** (ccx 2.23, GPL-2) | Formato tipo Abaqus muito usado e estável, binário leve em Linux/Windows, ótimo para PME (é o do PrePoMax e do FreeCAD) | ✅ F1: estática, modal, encurvadura, térmica; ✅ não linear (NLGEOM, plasticidade bilinear e multilinear por curva σ–εp); ✅ montagens com contacto colado (*TIE) e com atrito de Coulomb e separação (penalidade face a face); verificado com valores analíticos (atrito: μ·N a 0,001 %) |
| Estruturas avançadas (plasticidade, fadiga, cascas compósitas, dinâmica, civil) | **code_aster** (18.x, GPL-3) | O mais completo dos abertos (EDF), com validação industrial | ✅ Verificado com o code_aster 18.1 (conda-forge): consola, pressão, modal, plasticidade uniaxial (bilinear VMIS_ISOT_LINE e multilinear VMIS_ISOT_TRAC), elástica (GREEN_LAGRANGE) e montagens coladas (LIAISON_MAIL, material por corpo). **Papel (decisão de Juan, nov. 2026):** o CalculiX é o solver por omissão; o code_aster entra só para o que o CalculiX não faz e como segundo solver independente na V&V (verificação cruzada). Por fazer: cascas compósitas (ISO 12215), fadiga, plasticidade avançada, estimador de erro ERZ1. Fora do plano no code_aster: encurvadura, térmica e contacto com atrito (o CalculiX já os faz e é mais rápido) |
| Dinâmica explícita (impacto, queda, *slamming*) | **OpenCourant** (ex-OpenRadioss, AGPL-3) | Único explícito aberto de nível industrial | Proposto: adaptador `_0000.rad`/`_0001.rad` (VALIDAR o estado do fork) |
| Multifísica (térmico-fluido, eletromagnetismo, acústica) | **Elmer** (GPL / ElmerSolver LGPL) | Amplo e com boa documentação | Proposto (mais tarde) |
| CFD geral (interno/externo, turbulência RANS, térmico, superfície livre VOF para cascos) | **OpenFOAM**, linha openfoam.com (v2606, GPL-3) | Referência aberta da indústria; dicionários estáveis entre versões anuais; pacotes Windows; *snappyHexMesh* para malhas hexa-dominantes com camadas | ✅ F1: simpleFoam interno/externo (laminar, k-ω SST, k-ε) com snappyHexMesh; verificado; ✅ F2: campos no 3D (patches e cortes) |
| CFD compressível/aerodinâmica e otimização de forma (adjunto) | **SU2** (8.x, LGPL-2.1) | Solver adjunto para otimizar a forma — liga ao `rom-fea`/otimizador do esboço adaptativo | ✅ F1: configuração incompressível + malha Gmsh com marcadores (o SU2 vem no instalador Windows; ainda não devolve o campo 3D aos resultados) |
| Perfis 2D (polares) | **XFOIL** (6.99, GPL-2) | Referência aberta para perfis subsónicos (painéis + camada-limite e^n) | ✅ polar no agente (NACA ou coordenadas), segunda passagem para ângulos sem convergência; verificado NACA 0012 a Re 1e6 (CLα 0,108/°, CDmin 0,0054) |
| Malhador FEM e SU2 | **Gmsh** (4.15, GPL-2+) | O melhor malhador aberto de uso geral (tetra, quadráticos, grupos físicos, exporta `.inp`, `.su2`, `.msh`, `.med`) | ✅ F1 |
| Malhador CFD | **snappyHexMesh** (OpenFOAM) | Hexa-dominante com camadas, a partir de STL | ✅ F1 |
| Malhador embebido (futuro) | **Netgen** (LGPL) | Pode correr dentro da app como módulo substituível | Proposto |
| Pós-processamento externo | **ParaView** (BSD) | Abre `.frd` (com leitor), VTK e casos OpenFOAM | Ligação por ficheiros |

Não escolhidos (sobreposição): code_saturne (CFD da EDF, excelente mas redundante com o OpenFOAM), FEniCSx/MFEM/deal.II (bibliotecas para quem programa o modelo, não solvers de produto — candidatas a um solver linear embebido).

Objetivo: preparar o modelo de análise dentro do CAD (geometria, materiais, condições, malha) e escrever os ficheiros de entrada dos solvers abertos, sem depender de nenhum em particular. A integração dos solvers **dentro da aplicação** (o utilizador nunca exporta à mão: corre e lê resultados sem sair) usa a mesma interface e entra na etapa F3, com os solvers GPL/AGPL como processos separados e os permissivos podendo correr embebidos.

**Princípios**
- **Associativo:** cada estudo é parte do documento. Cargas, apoios, contactos e controlos de malha ligam-se às faces/arestas pelo nome topológico (o mesmo mecanismo dos filetes), por isso sobrevivem às alterações do modelo; mudar uma cota regenera a malha e o ficheiro do solver.
- **Neutro em relação ao solver:** um modelo de análise interno único (nós, elementos, grupos, materiais, secções, passos, cargas), traduzido por adaptadores para cada formato.
- **Unidades explícitas:** sistema coerente mm–N–MPa–t (tonelada), escrito no cabeçalho de cada ficheiro exportado.
- **Transparência:** cada exportação e cada relatório indicam as hipóteses (linear/não linear, pequenas deformações), o tipo e a ordem dos elementos, o tamanho de malha, as idealizações aplicadas e as limitações. Nunca é apresentado como certificação nem como decisão de uma autoridade ou de um organismo notificado.

**Etapa F1: definição do estudo e exportação ✅ (com as limitações listadas)**

Implementado: estudos FEM (CalculiX) e CFD (OpenFOAM/SU2) na peça, com as condições ligadas às faces pelo nome topológico; caso neutro (`case.json`) com as faces numeradas como no OpenCASCADE/Gmsh (verificado) e conferência dos grupos pelo centroide depois da malha; script Gmsh com grupos físicos e tamanhos; deck CalculiX escrito a partir da malha (C3D10/C3D4, nós dos C3D10 reordenados, faces dos elementos para pressão/convecção/fluxo, forças nodais consistentes, unidades mm–N–MPa–t); caso OpenFOAM completo (blockMesh, surfaceFeatureExtract, snappyHexMesh, simpleFoam, condições de turbulência, STL por patch em metros); configuração SU2; exportação em `.zip` com LEIA-ME e hipóteses. Verificado com os solvers reais: consola (flecha de Timoshenko a < 3 %, tensão de flexão M·c/I, reações), frequência própria (Euler–Bernoulli a < 3 %), condução 1D exata, conduta laminar (balanço de massa 0 %, queda de pressão coerente com Shah & London), caso externo com k-ω SST e camadas.

Limitações: só material isotrópico; contacto (colado ou com atrito) só em faces planas coincidentes (faces curvas e folga inicial feitas depois, P1d); sem transitório; forças só uniformes por área; o SU2 ainda não devolve o campo 3D aos resultados; nos casos externos o resumo dá só a força de pressão (a parcela viscosa precisa do function object `forces`).

Feito depois da F1 (out. 2026):
- **Não linear no CalculiX**: grandes deslocamentos (NLGEOM) e plasticidade de von Mises com encruamento bilinear, em incrementos, com curva carga–deslocamento e deformação plástica equivalente. Verificado: tração uniaxial elastoplástica (ε = σ/E + (σ − σy)/Hp, erro < 0,5 %, εp médio < 1 %) e consola de Bisshopp–Drucker com PL²/EI = 1 (v/L = 0,3017 a < 3 %, u/L = 0,0566 a < 8 %).
- **Reações exatas**: um conjunto de nós por grau de liberdade restringido e a parcela das cargas aplicada nos nós dos apoios descontada (o RF do CalculiX é a força interna): reações iguais às cargas a < 0,01 % (antes, 0,3–0,6 % de erro).
- **Estudos de montagem**: um volume e um material por corpo, condições nas faces dos componentes ("caminho/face"), contacto colado (*TIE) detetado nas faces planas coincidentes (normais opostas, mesmo plano, área comum > 0; faces curvas e folga desde o P1d), aviso de corpos soltos. Verificado: duas lâminas 100 × 10 × 5 coladas ≈ a consola inteira (0,1905 vs 0,1920 mm), barras de aço + alumínio em série (0,09494 vs 0,09524 mm).
- **code_aster**: adaptador para os mesmos casos (malha no formato ASTER, `.comm` com MECA_STATIQUE/STAT_NON_LINE/CALC_MODES, `.export`, leitura das tabelas IMPR_TABLE) — testado só sem o solver.

Plano original da F1:
- Tipos de estudo: estático linear, modal (frequências próprias), encurvadura linear, térmico em regime permanente; mais tarde não linear geométrico, contacto e transitório.
- Materiais: isotrópico (E, ν, ρ, α, k), biblioteca com origem dos valores; ortotrópico e laminados vindos do módulo `compósitos`.
- Idealização: configuração de análise que suprime features pequenas (filetes, furos) sem alterar o projeto; superfície média de peças finas (usa as ferramentas de superfícies da Fase 2) com espessura por face; vigas a partir de curvas com perfil; simetria e linhas de divisão para regiões de carga.
- Condições de fronteira: encastramento, apoios com graus de liberdade escolhidos, simetria, deslocamento imposto; força, pressão (uniforme ou por expressão, ex. pressão hidrostática), gravidade, carga remota, temperatura; ligações coladas (*tie*) entre corpos.
- Malha: tetraedros lineares/quadráticos, cascas (tri/quad) e vigas; tamanho global, refinamento local em faces/arestas, controlo de curvatura; verificação de qualidade (razão de aspeto, Jacobiano) e grupos físicos com os nomes das condições.
- Malhadores: **Netgen** (LGPL, compilável para WASM, integra com a geometria OpenCASCADE) como opção embebida; **Gmsh** como processo externo opcional (é GPL: só por ficheiros/processo separado, nunca ligado à aplicação).
- Formatos de saída:
  - **CalculiX** `.inp` (formato tipo Abaqus: malha, conjuntos, materiais, passos);
  - **Code_Aster** malha `.med` (ou `.unv`) + ficheiro de comandos `.comm`;
  - **Elmer** malha ElmerGrid + `.sif`;
  - **Nastran BDF** (lido pelo **MYSTRAN**, solver aberto compatível, e por muitas ferramentas);
  - **OpenRadioss/OpenCourant** Starter `_0000.rad` + Engine `_0001.rad` (dinâmica explícita);
  - neutros: Gmsh `.msh` v4 com grupos físicos, `.vtu` para visualização.
- Testes de referência automáticos, comparados com soluções analíticas e benchmarks publicados: consola em flexão (Euler–Bernoulli), placa com furo (fator de concentração de tensões), cilindro sob pressão (Lamé), modos de uma consola, NAFEMS LE1/LE10 quando disponíveis.

**Etapa F2: resultados no visualizador** ✅ (FEM: deslocamento, von Mises, temperatura, deformação plástica, deformada ampliada, modos, curva carga–deslocamento; CFD: pressão nos patches e cortes planos com pressão e |U| em camadas; convergência da malha com GCI)

Verificado: perfil desenvolvido na conduta quadrada laminar (u_máx/U entre 1,8 e 2,25, referência 2,096 de Shah & London; |U| ≈ 0 nas paredes; pressão a descer ao longo da conduta); GCI igual ao exemplo publicado de Celik et al. (p = 1,53, φext = 6,1685, GCI 2,2 %); convergência da consola com tetraedros lineares (malha fina 0,1685 mm, extrapolado 0,1922 mm vs 0,1920 mm analítico), máximos de von Mises junto ao encastramento corretamente assinalados como divergentes (singularidade).
- Leitura de `.frd` (CalculiX), `.vtu`/`.med` e resultados de MYSTRAN.
- Mapas de cores (tensão de von Mises, principais, deslocamento, fator de segurança face ao limite elástico), deformada amplificada, modos animados, sondas, reações nos apoios, verificação do equilíbrio (soma das reações vs. cargas).
- ✅ Estudo de convergência de malha assistido (três malhas, Richardson e GCI por grandeza).
- Feito: modos animados (#92), fator de segurança como campo (#93), `.vtu` (#94). Sondas nos resultados (clique na peça → valores interpolados de todos os campos e o deslocamento do modo atual) (#101). Ficheiros nativos do solver (#113): o `.med` do code_aster e o `.frd` do CalculiX voltam do agente e descarregam-se no painel de resultados para o ParaView/Salome; a app não lê `.med` no browser (os resultados chegam pelas tabelas do code_aster).

**Etapa F3: integração dos solvers dentro da aplicação (sem exportar à mão)** — **app Windows com os solvers incluídos ✅ (out. 2026)**: instalador NSIS (Electron) com **todos** os solvers para Windows — CalculiX, Gmsh, XFOIL, SU2, OpenFOAM (MinGW oficial) e code_aster (conda-forge, relocado pelo instalador) — e o agente embutido (sem configuração); solvers testados contra os casos de referência com os executáveis Windows (Wine aqui para CalculiX/Gmsh/XFOIL; todos no Windows real do GitHub Actions: 8/8 casos de referência, incluindo OpenFOAM, SU2 e code_aster, e a app instalada). Por fazer: execução paralela (MS-MPI), assinatura do instalador, atualizações automáticas, código-fonte GPL publicado com cada release. **agente local ✅** (`tools/cad-runner.ts` → `cad-runner.mjs`: linha de comandos e servidor em 127.0.0.1 com token; regenera as entradas dos solvers a partir do caso, recusa diretivas que executam código; botão "Calcular" no painel Simulação). Por fazer: fila remota, WASM, gestor de corridas com histórico.

Objetivo: o utilizador define o estudo e carrega em "Calcular"; a malha e o ficheiro do solver são gerados em memória, o solver corre em segundo plano e os resultados voltam ao visualizador. O ficheiro de entrada continua a existir, mas como detalhe interno (e fica disponível para quem o queira auditar ou correr à parte). É assim que o FreeCAD FEM e o Salome-Meca trabalham com CalculiX e Code_Aster.

- **Arquitetura**: `SolverAdapter` (capacidades, `exportDeck`, `parseResults`) mais um **executor** (`SolverRunner`) com três implementações, escolhidas por estudo:
  1. **Agente local** (processo do utilizador ou aplicação de ambiente de trabalho, por exemplo Tauri): recebe o pedido por `localhost`, corre o binário instalado (ccx, Code_Aster, ElmerSolver, OpenRadioss/OpenCourant starter + engine), devolve o progresso (resíduos, passos) e os ficheiros de resultados. Necessário para solvers nativos pesados (Fortran/MPI).
  2. **Fila remota** (servidor próprio ou do cliente) para estudos longos ou paralelos, com o mesmo protocolo.
  3. **Dentro do browser** (Web Worker com WASM) para casos leves: CalculiX compilado para WASM, como experiência; ou um solver com licença permissiva ligado diretamente (ver abaixo).
- **Gestor de trabalhos** na aplicação: estado, cancelar, repetir com outra malha, histórico de corridas por estudo (com a revisão do modelo, a versão do solver e as hipóteses), comparação de resultados entre corridas e com o estudo de convergência.
- **OpenRadioss / OpenCourant** (dinâmica explícita: impacto, queda, crash, cargas de impacto em cascos — ex. *slamming*): adaptador próprio. O deck tem duas partes, o *Starter* (`_0000.rad`: malha, materiais, contactos, condições) e o *Engine* (`_0001.rad`: tempo final, saídas). Os resultados (ficheiros de animação) convertem-se para VTK com as ferramentas do próprio projeto e mostram-se no visualizador (deformada, tensões, energia). **Estado atual (VALIDAR antes de investir):** a Siemens descontinuou o OpenRadioss a 1 de outubro de 2026 e retirou o repositório; a continuação comunitária é o **OpenCourant** (Rocky Enterprise Software Foundation), com a mesma licença AGPL-3.0, por agora com pacotes Linux e Windows x86_64 e algumas dependências binárias recentes em falta. O adaptador deve visar o formato de entrada (estável) e não um binário específico.
- **Licenças e o que "dentro da aplicação" pode significar** (a app é proprietária):

  | Solver / biblioteca | Licença | Integração possível |
  |---|---|---|
  | CalculiX | GPL-2.0 | Processo separado (agente local, servidor) ou WASM num worker isolado, por ficheiros — VALIDAR o caso WASM distribuído com a app |
  | Code_Aster | GPL-3.0 | Processo separado |
  | Elmer | GPL-2.0 (ElmerSolver: biblioteca LGPL-2.1) | Processo separado; a biblioteca LGPL poderia ligar-se como módulo substituível |
  | OpenRadioss / OpenCourant | AGPL-3.0 | Processo separado; num servidor que o disponibilize a terceiros, publicar o código do solver (alterado ou não) como a AGPL exige |
  | MYSTRAN | MIT | Pode ser integrado diretamente |
  | MFEM | BSD-3 | Pode ser integrado diretamente (ex. WASM no worker): candidato para um solver linear embebido |
  | deal.II | LGPL-2.1 (em transição para Apache-2.0 com exceção LLVM) | Módulo LGPL substituível, como o OpenCASCADE |
  | Netgen | LGPL-2.1 | Malhador embebido (módulo substituível) |
  | Gmsh | GPL-2.0+ | Só processo separado |

  Regra de arquitetura: tudo o que é GPL/AGPL fica **fora do processo da aplicação** (programa separado, contactado por ficheiros ou por um protocolo), o que em geral é tratado como agregação e não como obra derivada. Os solvers permissivos (MIT/BSD) ou LGPL (como módulo substituível) podem correr dentro da aplicação. **VALIDAR com aconselhamento jurídico** antes de distribuir qualquer solver em conjunto com a aplicação, e em particular o caso AGPL em serviço de rede.
- **Transparência**: cada corrida guarda e mostra o solver e a versão, o tipo de análise e de elementos, as hipóteses (linearidade, contacto, amortecimento, passo de tempo crítico na explícita) e as limitações. Nenhum resultado é apresentado como certificação nem como decisão de autoridade ou de organismo notificado.

**Etapa F4: ligação aos outros módulos**
- `rom-fea`: os estudos parametrizados (variáveis → geometria → malha → ficheiro) são a base da amostragem do modelo de ordem reduzida.
- `compósitos`: cascas laminadas (sequência de plies, orientação por roseta) exportadas como secções compostas (`*SHELL SECTION, COMPOSITE` / `PCOMP`).
- `nautica`: casos de carga a partir das pressões de projeto calculadas na `galkeel-calculadora`.

## Automação, análise integrada e cálculos (out. 2026) ✅ (com as limitações listadas)

- ✅ **Convergência formal**: sondas (média/máximo numa face, nó mais próximo de um ponto) e refinamento automático até ao GCI alvo; verificado com tetraedros lineares (6 malhas, 434 → 162 981 elementos, GCI 2,1 %, extrapolado 0,1910 vs 0,1920 mm).
- ✅ **Scripts** `cad.*` num worker isolado e em lote (`tools/cad-script.ts`): estudos paramétricos, superfície de resposta RBF com erro por validação cruzada, tabelas CSV, `cad.calc` e `cad.xfoil`; verificado contra Timoshenko (varrimento de L a < 3 %, previsão a < 5 %).
- ✅ **Copiloto Claude** para gerar, corrigir e interpretar scripts (revisão humana obrigatória antes de correr). Testado só com respostas simuladas.
- ✅ **Análise integrada Galkeel**: painéis do casco medidos no modelo → galkeel-calculadora (submódulo, ISO 12215-5:2008 legada) → verificação FEM com a mesma pressão (Roark corrigido a < 3 %) → relatório e envio ao caso no contrato `galkeel:calculator-result`, veredito sempre indeterminado.
- ✅ **Biblioteca de cálculos** (ISA ISO 2533, asa finita DATCOM, NACA 4 dígitos, Euler–Johnson com a secção lida de uma face plana, encurvadura de placas), cada uma com referência, hipóteses e caso de verificação à mão; **XFOIL** no agente.

Pendente: migrar a análise Galkeel para a ISO 12215-5:2019 quando a galkeel-calculadora a tiver (nunca reimplementar aqui); propor à galkeel-app uma etiqueta `cad-analysis` e alojar o CAD em `public/cad` (decisão de Juan; nada alterado na galkeel-app); mais cálculos (juntas aparafusadas VDI 2230, vigas, fadiga) só com referência e caso de verificação; AVL/VLM para asas; copiloto testado com a API real.

## Malha manual, dinâmica e explícito (nov. 2026, em curso)

Objetivo (Juan): um pré-processador ao nível do Femap — malha feita à mão, com seeds — e malhas de qualidade comparável ao Abaqus; dinâmica implícita e explícita; estudo de convergência num ponto escolhido.

- ✅ **Malha manual** (`src/kernel/meshplan.ts`, `src/sim/gmsh.ts`): seeds nas arestas (n.º de elementos ou tamanho, razão maior/menor com os pequenos no início, no fim, nas pontas ou no meio), faces mapeadas, refinamento local; nas malhas mapeadas o n.º de elementos propaga-se às arestas opostas (classes de arestas opostas) e a distribuição segue no mesmo sentido geométrico; seeds incompatíveis assinaladas. As tags das arestas são as do OpenCASCADE e o agente confere-as com as caixas das curvas do Gmsh.
- ✅ **Hexaedros**: estruturados (volumes com 6 faces de 4 arestas, transfinitos) ou por subdivisão (qualquer geometria, qualidade inferior), automático com aviso. CalculiX C3D8I (por omissão), C3D8, C3D8R, C3D20R (por omissão), C3D20; code_aster HEXA8/HEXA20 (`3D` ou `3D_SI`); faces QUAD4/QUAD8 com cargas nodais consistentes por integração de Gauss. Verificado contra Timoshenko: C3D8I, C3D20R, HEXA20 a < 3 %, HEXA8 3D_SI −5,5 % com 4 camadas; o C3D8 de integração completa mostra o bloqueio por corte (87 %).
- ✅ **Qualidade da malha** (`src/sim/quality.ts`) e **pré-visualização** (agente `/mesh`): jacobiano escalado, razão de aspeto, ângulos das faces, empeno, fator de forma dos tetraedros, com limites por omissão do Verify Mesh do Abaqus/CAE (ângulos, aspeto, fator de forma) e do Femap (jacobiano, empeno), histograma, piores elementos e a malha no 3D com as arestas e a cor por elemento.
- ✅ **Convergência ±3 níveis num ponto**: sonda num ponto escolhido no 3D (clique na peça), 7 malhas h·r^k (k = 3 … −3, r = 1,35 por omissão; seeds e contagens escaladas), tabela e gráfico com a malha pedida destacada, monotonia, GCI e Richardson no trio mais fino e erro estimado da malha pedida; para antes de passar o limite de elementos. Verificado: consola C3D20R, ponta extrapolada a < 2 % de Timoshenko e malha pedida a < 1 % do extrapolado.
- ✅ **Dinâmica implícita e explícita**: CalculiX `*DYNAMIC` (α-HHT) e `*DYNAMIC, EXPLICIT`; code_aster `DYNA_NON_LINE` (Newmark e `DIFF_CENT` com massa diagonal); cargas em degrau, rampa, meio seno ou seno (`*AMPLITUDE`/`FONC_MULT`), amortecimento de Rayleigh (com α a partir de ζ e f₁), passo estável da malha no explícito (sem escalar massa; aviso se o CalculiX escalar), envolventes (deslocamento e von Mises máximos no tempo), deformadas por instante, histórias do deslocamento máximo e das sondas. Verificado com a consola sob degrau: fator 2 e pico em T₁/2 (f₁ = 835 Hz) no implícito e no explícito dos dois solvers; com ζ = 5 % o fator 1 + e^(−ζπ/√(1−ζ²)) = 1,855.
- ✅ **OpenRadioss (OpenCourant, AGPL-3.0)**: explícito de impacto e choque (`src/sim/radioss.ts`): Starter em formato bloco 2019 (kg–mm–ms) com /BRICK Isolid 24 e /TETRA4, /MAT/ELAST, /BCS, /IMPDISP (deslocamentos impostos não nulos, com a amplitude), /IMPVEL (velocidades impostas: no apoio de deslocamento, em dinâmica, a opção «velocidade imposta» passa ux/uy/uz a m/s × amplitude; em CalculiX e code_aster, como deslocamento imposto igual ao integral da amplitude — face a −1 m/s desce 1 mm em 1 ms nos dois, verificado com os solvers reais), /INIVEL (velocidade inicial uniforme do corpo — barra livre a v₀ verificada na CI; também em CalculiX `*INITIAL CONDITIONS, TYPE=VELOCITY` e code_aster `ETAT_INIT`), /CLOAD das forças nodais consistentes com a amplitude em /FUNCT, /GRAV, /DAMP; Engine com animações de deslocamentos e von Mises, lidas pelo `anim_to_vtk`. Verificado na CI Linux com o binário oficial (`.github/workflows/openradioss.yml`, SHA-256 fixo): consola sob degrau — fator 2 e pico em T₁/2 (±10 %). No instalador Windows com o runtime Intel oneAPI (~490 MB), verificado também no Windows real (instalador de 673 MB, 18/18 casos de referência). Materiais elastoplásticos: /MAT/PLAS_JOHNS (LAW2, bilinear) e /MAT/PLAS_TAB (LAW36, curva multilinear), com deformação plástica equivalente (/ANIM/ELEM/EPSP → bloco PE) (#111). Montagens: contacto colado → /INTER/TYPE2 (superfície mestra por /SURF/SEG, nós escravos por /GRNOD) e com atrito → /INTER/TYPE24 (penalidade superfície-superfície, Coulomb μ, folga 0 — o TYPE7 recusa faces coincidentes com erro 611) (#112).
- Pendente na malha (pedido de Juan, «gerador auto»): pré-visualizar a geometria com as seeds marcadas nas arestas (posição dos nós de cada aresta, com a distribuição e a razão) e a malha resultante **antes** de a gerar, ajustando as seeds e vendo o efeito sem ter de gerar, apagar e repetir. Feito na F5b (#71, #89): nós das seeds marcados no 3D a partir do `meshPlan`, sem Gmsh.
- Malha: edição de nós/elementos individuais feita (#99: mover nó com recusa de inversão, apagar elemento por posição/raio). Partições em blocos por planos X/Y/Z (#98) e por planos inclinados n·x = d (#100) feitas; cortes pelo plano de uma face feitos (#105).

## Redesign: interface por módulos, interação SolidWorks e instalador (nov. 2026, em curso)

Pedido de Juan: desenho a imitar o SolidWorks (rato, animações, transições, escolha do plano), módulos como no Fusion (CAD, FEM, CFD, maquinagem), cada um com a sua barra e as suas especificidades, coeso como o Abaqus, instalador com a marca e descarga direta do instalador, pré-processador FEM mais forte e compatível com os solvers, pré-visualização e explicação de cada feature.

- ✅ **R1 — instalador**: assistente NSIS com a marca Galkeel (ícone GK, barra lateral, cabeçalho), atalhos no menu Galkeel, abrir no fim, ecrã de arranque; release em rascunho com o `.exe` direto (etiqueta `v*` ou lançamento manual). Releases continuam em rascunho até se resolver a oferta de código GPL/AGPL (VALIDAR com jurista).
- ✅ **R2 — espaços de trabalho** (`src/app/workspaces.ts`, `SimBrowser.tsx`, `sim-actions.ts`): Design, Simulação FEM, Simulação CFD e Desenho, cada um com separadores, árvore e painel próprios; FEM na ordem do Abaqus/CAE com apoios/cargas/materiais/malha na barra e a cor das condições no 3D. Falta: espaço **Fabrico** (maquinagem/CAM, R5).
- ✅ **R3 — interação SolidWorks**: transições animadas da câmara (slerp, com `prefers-reduced-motion`), escolha do plano com realce no 3D e rotação para o plano antes de abrir o esboço, pré-visualização amarela das faces da feature em edição, painel com ✓ OK/✕, dicas animadas por feature (figura SMIL, o que faz, como se usa) na barra e cartão «O que faz» no painel. Falta: figuras para as superfícies/GSD/classe A, dicas dos módulos de montagem e desenho, e a pré-visualização translúcida (hoje é a geometria reconstruída com as faces novas a amarelo).
- **R4 — pré-processador FEM ao nível Abaqus/Femap** (em curso):
  - ✅ **Verificação do modelo** (`src/sim/modelcheck.ts`, secção «Verificação» na árvore e na barra): erros (bloqueiam o cálculo: condições sem faces, material impossível, análise que o solver não faz, encurvadura sem carga…), avisos (sem apoios, forças nulas…) e notas; cada item leva à secção onde se corrige.
  - ✅ **Matriz de compatibilidade por solver**: o que o CalculiX, o code_aster e o OpenRadioss fazem *neste software* (análises, não linearidades, elementos, condições, contacto), com veredito do estudo por solver e troca de solver com um clique.
  - ✅ **Conjuntos de faces** nomeados (como os sets do Abaqus): definem-se uma vez, usam-se em várias condições («→ guardar como conjunto» a partir de uma condição).
  - ✅ **Simetria**: faces planas alinhadas com X, Y ou Z → deslocamento normal nulo (verificado: meia viga com metade da carga = viga inteira, CalculiX e code_aster reais).
  - ✅ **Força pontual** no nó mais próximo de um ponto (verificado contra Timoshenko a meio vão nos dois solvers; aviso de tensões locais).
  - ✅ **Estudo de convergência da malha configurado no estudo** (`ConvergencePanel.tsx`, `src/sim/convreport.ts`): secção «Convergência» na árvore e na barra (modo 3 malhas, varrimento ±n níveis ou automático até ao GCI alvo; razão, níveis, grandeza seguida; tamanhos e elementos previstos antes de correr); corre com o cálculo (F5) ou no botão; o relatório traz **todas as malhas com todas as grandezas** e o tempo de cada uma, fica **guardado no estudo** (últimos 6, com escolha entre eles) e extrai-se em **tabelas** (malhas, GCI por grandeza, erro vs. extrapolado), **gráficos** (grandeza vs. tamanho com extrapolado e faixa do GCI, grandezas normalizadas, erro em escala log) e **exportações** CSV, XLSX (várias folhas), JSON, SVG, PNG e relatório HTML/PDF com hipóteses e limites. Os resultados do cálculo e a qualidade da malha também se extraem (CSV/JSON).
  - ✅ **Cargas e apoios em arestas** (F3 passo 5, #64).
  - ✅ **Molas à terra** em faces ou arestas (CalculiX SPRING1 e code_aster DIS_T, #75).
  - ✅ **Massas pontuais** em faces ou arestas (CalculiX MASS e code_aster DIS_T com M_T_D_N; peso com a gravidade; estático, modal e dinâmico).
  - ✅ **Acoplamentos** RBE2 (rígido) e RBE3 (distribuidor) a um ponto de referência (#77).
  - ✅ **Referenciais locais** (cartesianos) nos apoios e deslocamentos impostos (#78).
  - ✅ **Passos de carga múltiplos** na estática (CalculiX): cada condição ativa em todos os passos ou só nalguns; um `*STEP` por passo com `OP=NEW`, deslocamento máximo, von Mises e reações por passo; o code_aster recusa (ainda não está no adaptador). Verificado (CalculiX real): consola com Z e depois Z+Y — o passo final é a sobreposição das duas corridas separadas e as reações equilibram as duas forças.
  - Feito também: conjuntos de arestas e de corpos (#73). **R4 do F3 completo.**
- **R5 — Fabrico (CAM)**: espaço de maquinagem.

## Otimização e scripts (módulo seguinte, por fazer)

Depois da malha e da dinâmica: módulo de otimização sobre o mesmo estudo — scripts (`cad.*`) como motor, otimização paramétrica (cotas e variáveis, com restrições), **otimização topológica** (SIMP com filtro de densidade sobre a malha de hexaedros; candidato aberto: o próprio CalculiX tem *sensitivity*/*design response* desde a 2.16, ou ToPy/código próprio), otimização de forma (adjunto do SU2 no CFD) e estudos de convergência automáticos como parte de cada iteração. Os resultados voltam ao CAD como geometria proposta, sempre com verificação FEM completa e hipóteses à vista.

## Posicionamento face ao SolidWorks, CATIA e FEM comercial (out. 2026)

**Conclusão: ainda não compete como substituto.** É um CAD paramétrico com CAE integrado credível para peças e montagens pequenas, com os solvers abertos de referência (CalculiX, code_aster, OpenFOAM, XFOIL) verificados contra soluções analíticas, automação por scripts e IA e ligação ao fluxo da Galkeel. Para uso profissional faltam, por ordem de impacto:

1. **Robustez do núcleo**: o OpenCASCADE em WASM falha em casos que o Parasolid/CGM resolvem (filetes complexos, cascas, booleanas degeneradas). Medido em nov. 2026 nas peças de teste do NIST (AP203): 71 % das operações passam; as booleanas passam todas, a casca quase nunca e cerca de 40 % dos filetes/chanfros falham (ver `docs/VV.md`).
2. **Escala**: montagens grandes (centenas de peças), modos leves, PDM/versões e trabalho em equipa. Medido em nov. 2026: 1000 componentes sem mates em 0,2 s e 300 componentes em cadeia (900 mates) em 4 s; acima disso o solver de mates precisa de álgebra esparsa (ver `docs/VV.md`). Modos leves, PDM e equipa continuam por fazer.
3. **Funcionalidades de produção**: chapa metálica, soldaduras/perfis, moldes, desenhos com cortes por patamares e normas completas, DWG.
4. **FEM de nível formal**: cascas e vigas (estruturas de PRFV e chapa), contacto geral (faces curvas, auto-contacto), dinâmica e fadiga, compósitos laminados, e um **dossier de V&V** (benchmarks NAFEMS LE1/LE10/LE11, R0031, comparação com resultados publicados; começado em `docs/VV.md`: LE1 feito, 0,1 % nos dois solvers) — sem isto, não se defende um resultado perante um cliente ou um ON.
5. **Certificação de software**: nenhum. Os resultados são apoio à decisão de engenharia, com hipóteses à vista.

Onde já é diferenciador: CAD + FEM/CFD + scripts + IA no mesmo documento, solvers abertos sem custo de licença, rastreabilidade (hipóteses, edição da norma, versão da ferramenta) em cada resultado, e a ligação direta ao caso da Galkeel.

## Reestruturação (out. 2026): F0 → F8

Auditoria de 2026-10-31 (base, esboço, FEM, desenho): nada se pode cancelar (worker, cliente, agente de solvers), store único com ~50 campos, trocar de workspace perde resultados, registo de features fechado, sem CI. Plano: uma fase por branch e por PR, `main` só por PR com CI verde.

| Fase | Branch | Conteúdo | Estado |
|---|---|---|---|
| F0 | `chore/ci-baseline` | CI (typecheck, lint, unit, e2e), runner e2e que reporta todas as falhas, esperas por condição | feito (#1) |
| F1a | `fix/mesh-robust` | Malha que funciona e se pode **Parar**: jobs no `cad-runner`, `taskkill /T /F`, timeout, cascata Delaunay → HXT → Frontal, diagnóstico legível do `log.gmsh` | feito (#2) |
| F1b | `feat/settings-theme` | Diálogo «Definições» e tema claro/escuro/sistema; timeouts da malha/solve nas definições; barra de ferramentas responsiva (≤ 768 px) e favicon | feito (#4) |
| F1 | `refactor/*` | Jobs canceláveis ponta a ponta (kernel com timeout e reinício), store partido, registo de features, ficheiros < ~400 linhas | **feito** (fechado 2026-11-07) — passo 1 feito (#5 núcleo cancelável; #7 Parar no agente/Galkeel/Cálculos/scripts e agente em `utilityProcess`); passo 2 fatia 1 feita (`refactor/store-split`: `useStore(selector)`, resultados de simulação/desenho por documento, sair do Desenho volta ao último modelo — corrige A3); fatia 2 feita (#9: grupos `DOC_KEYS`/`SESSION_KEYS`/`UI_KEYS`, `useStoreKeys`, App/DocTabs/FeatureTree/SimBrowser/SimPanel/SketchEditor/Toolbar com selectors); fatia 3 feita (#10: os 16 componentes restantes com `useStoreKeys`; já nenhum usa `useStore()` sem seletor); fatia 4 feita (#11: `docStore`/`sessionStore`/`uiStore` reais, cada `set` só notifica os grupos que mudaram; `useStore()` e o `subscribe` global retirados) — **passo 2 completo**; passo 3 fatia 1 feita (#12: `BUILDERS` tipado por `FeatureType` em vez do `switch` de `runStep`, chave de cache por hash encadeado O(n) — A4/A6); fatia 2 feita (#13: worker com mapa de handlers tipado `{result, transfer}` — handler em falta não compila, transferências sem repetidos, falha no postMessage já não pendura a fila); fatia 3a feita (#14: schema zod por `FeatureType`, igual ao tipo TS ou não compila; `parseDocument` rejeita features inválidas com id/nome/caminho); fatia 3b feita (#15: `SOLID_UI` tipado das 18 features sólidas/datum em `feature-ui.tsx`); fatia 3c-1 feita (#16: `SURFACE_UI` tipado dos 19 tipos de superfície/GSD em `feature-ui-surfaces.tsx`); fatia 3c-2 feita (#17: `FEATURE_UI` mapped type completo sobre `FeatureType`, `PropertyPanel` sem `switch`; #18 layout do editor de pontos); fatia 3d feita (#19: `FEATURE_HELP` mapped type, ajuda obrigatória por feature); fatia 4 feita (#20: plugins pelo mesmo contrato — `PluginKind` com ajuda obrigatória, `satisfies`/`PluginBuildersFor`, `evalPluginParams` valida parâmetros) — **passo 3 completo**; passo 4 (ficheiros < ~400 linhas) fatias 1–27 feitas (#21–#27: `viewport.ts` 1310 → 637 — vistas, estilo, simulação, cena, polos, PMI, seleção, câmara, cores, conteúdo e rato em módulos próprios; #28: `store.ts` 1080 → 892 — tipos e grupos de estado em `store-state.ts`; #29: `store.ts` 892 → 807 — montagens em `store-assembly.ts`; #30: `store.ts` 807 → 652 — projeto/documentos em `store-docs.ts`; #31: `store.ts` 652 → 469 — features/templates/publicações em `store-features.ts`; #32: `store.ts` 469 → 370 — esboço/árvore/seleção em `store-tree.ts`; #33: `cad-runner.ts` 856 → 392 — proc/fem/cfd em `cad-runner-*.ts`; #34: `SketchEditor.tsx` 891 → 401 — módulos `sketch-*`; #35: `SimPanel.tsx` 769 → 188 — `SimEditors`/`SimResults`/`SimCheck`; #36: `doc/types.ts` 745 → 162 — módulos `types-*`; #37: `surface.ts` 634 → 9 — módulos `surface-*`; #38–#47: `calculix.ts`, `render.ts`, `gsd.ts`, `service.ts`, `forms.tsx`, `occ.ts`, `DrawingEditor.tsx`, `sim.ts`, `drawing.ts` e `viewport.ts` 637 → 390 partidos em módulos) — **passo 4 completo** |
| F2 | `feat/sketch-*` | Features dentro do esboço, cota inteligente, fundo sem quadrícula | **feito** (fechado 2026-11-07): chanfro (3 modos), espelhar, repetir (linear: passo/comprimento; circular: 360°/ângulo total/entre cópias), aparar splines (#48–#53) |
| F3 | `fix/fem-*`, `feat/fem-*` | FS por corpo, biblioteca de materiais, plasticidade multilinear, diálogos, resto do R4 | **feito** (fechado 2026-11-08): passo 1 feito (#55: FS por corpo com o material de cada corpo, guardas do GCI, k térmico obrigatório, Emax do contacto pelos corpos; #57: FS «não aplicável» sem tensões e CI confirma que o runner gerado está em dia); passo 2 (tensões não-médias / por material) investigado e **descartado sem código**: os corpos de uma montagem não partilham nós em nenhum dos solvers, por isso não há média entre materiais a corrigir; o indicador ERR do CalculiX mede a variação da tensão entre elementos e não o erro (num estudo de refinamento dá 16 → 8 → 5 % onde a tensão já é exata e fica em ~11 % na raiz singular onde a tensão diverge), o que enganaria o utilizador. Fica para mais tarde um estimador de erro a sério (Zienkiewicz–Zhu, como o ERZ1 do code_aster) ligado ao refinamento adaptativo e ao «gerador auto»; até lá, o estudo de convergência (GCI) é a forma de avaliar a malha; passo 3 feito (#60: biblioteca de materiais do utilizador — diálogo «Materiais…», validação física, guardada no browser, estudos com cópia do material); passo 4 feito (#62: plasticidade multilinear — curva σ–εp por pontos no diálogo «Materiais…», *PLASTIC no CalculiX e DEFI_FONCTION + VMIS_ISOT_TRAC no code_aster, validados contra a curva em tração uniaxial nos dois solvers); passo 5 feito (#64: condições em arestas — encastramento, deslocamento e força em arestas, com cargas nodais consistentes em SEG2/SEG3, NSET + CLOAD no CalculiX e GROUP_NO + FORCE_NODALE/DDL_IMPO no code_aster, escolha de arestas no 3D); passo 6 feito (#73: conjuntos de arestas — reutilizáveis nos apoios, deslocamentos e forças em arestas — e conjuntos de corpos nas montagens com um material comum; o material escolhido num corpo prevalece); passo 7 feito — resto do R4: molas à terra (#75), massas pontuais (#76), RBE2/RBE3 (#77), referenciais locais (#78), passos de carga múltiplos (#79) — **ordem decidida por Juan (nov. 2026): fechar F3, depois F4 e F5, depois F5c, F5d e F8** |
| F4 | `feat/laminates` | Cascas compósitas, editor de laminado, CLT/ABD, critérios por camada | **feito** (fechado 2026-11-13): fatias 1–7 (#80: anexo C da ISO 12215-5 e CLT/ABD — constantes por camada, Q̄, ABD, módulos equivalentes, resposta a N/M por camada; #81: estudo estático de casca S3/S6 no CalculiX — chapa, espessura, encastramento em arestas, pressão, .frd de casca; code_aster com cascas fica para depois; #82: laminado em casca — *SHELL SECTION COMPOSITE com material e orientação por camada em S6, leitura do .frd expandido, validado no ccx: 0° δ 0,4653 vs 0,458–0,469; #83: regiões por faces — um laminado por zona, ELSET por região, todas as secções com o mesmo número de camadas; #84: índice de rotura por camada — extensão máxima com os limites da ISO 12215-5 C.6, tensões globais do .frd rodadas para os eixos da camada, campo FI com camada/região/modo críticos; #85: editor no painel Estudo — espessura uniforme ou camadas do anexo C, tabela editável, regiões de faces com laminado próprio, malha S6 automática); #86: verificação cruzada com a edição de 2008 na galkeel-calculadora — eq. C.1/C.2 do vidro iguais, carbono só difere pela massa volúmica da fibra, módulos de vidro contra a Tabela C.4a, laminado de referência manta 450 / tecido 600 / manta 450; φ em volume com referência na Tabela C.7) |
| F5 | `feat/drawing-window` | «Criar desenho 2D» com vistas e escala automáticas, em janela própria | **feito** (fechado 2026-11-13): passo 1 #87 (`src/drawing/auto-layout.ts`, frente/planta/lateral + isométrica, escala ISO 5455 e folha mínima A4–A0; comando «Criar desenho 2D» na fita de peça e montagem); passo 2 #88 (janela própria `?drawing=<id>`, sincronização entre janelas pelo autosave, janelas filhas no Electron) |
| F5b | `feat/mesh-live` | **Malha editável em tempo real** (pedido de Juan, nov. 2026, «como o Femap mas com mais interatividade»): nós de cada aresta marcados no 3D a partir do `meshPlan` (sem Gmsh), redesenho imediato a cada alteração de seed, comandos no 3D (clicar numa aresta para lhe pôr seed, roda/+/− para o número de divisões, alternar a razão e o lado), malha rápida opcional com debounce; depois os pendentes da malha (partições, faces de 3 arestas, camadas na espessura, seeds por vértice) | feito (#71): nós das seeds no 3D ao vivo, clicar aresta para a juntar/tirar, HUD −/+/Concluir, +/− e Shift+roda, B para a distribuição; malha completa ao vivo com debounce (#89, opção «Malha ao vivo» no HUD); pendentes da malha passam para o F5c |
| F5c | `feat/fem-*`, `feat/sim-*` | **Pendentes soltos** (depois de F3, F4 e F5): por fazer do OpenRadioss, do R3 e dos resultados (sondas, modos animados, FS como campo, `.vtu`/`.med`), pendentes da análise Galkeel/cálculos | **feito** (fechado 2026-11-14): e2e estável (#90, espera pela animação do esboço), laminado em casca modal e encurvadura (#91), deformada animada para modos (#92), FS como campo (#93), export `.vtu` (#94) e ficheiros nativos `.med`/`.frd` (#113), seeds por vértice (#95), faces mapeadas triangulares (#96), camadas na espessura (#97), partições em blocos (#98), edição de nós/elementos (#99), partições inclinadas (#100), sondas nos resultados (#101, #102), malha reprodutível com mesh.geo existente (#103), laminado em dinâmica (#104), partições pelo plano de uma face (#105), cascas no code_aster (#106), laminado na térmica (#107), plasticidade na dinâmica nos três solvers (#111; no CalculiX implícito com elementos quadráticos tende a divergir — aviso, use ordem 1), contacto nas montagens do OpenRadioss (#112) |
| F5d | `test/vv-*`, `fix/kernel-*` | **Uso profissional**: dossier de V&V (NAFEMS LE1/LE10/LE11, R0031, CalculiX × code_aster), taxa de sucesso do núcleo num conjunto de peças reais e correções, escala de montagens (modos leves) | **feito** (fechado 2026-11-15): fatia 1 (`docs/VV.md`, NAFEMS LE1 com CalculiX e code_aster, σyy(D) = 92,80 MPa contra 92,7; sondas de componentes de tensão σxx…τxz; `SIGM_NOEU` no code_aster); fatia 2 (LE10, σyy(D) = −5,358 contra −5,38; referência `cut@<face>`); fatia 3 (LE11, σzz(A) = −104,3 contra −105; condição campo de temperatura `thermalField` no CalculiX e no code_aster); fatia 4 (R0031(1), σxx(E) = 693 contra 684, uz = −1,061 contra −1,06, σxz(D) = 4,105 contra 4,1; laminado sólido `solidLaminate` no CalculiX); fatia 5 (#118, robustez do núcleo nas peças do NIST: 61 % → 71 % das operações com reparação na importação); fatia 6 (montagens grandes: grelha de 1000 componentes em 0,2 s; torre de 100 componentes com 300 mates de 13 s → 0,5 s com jacobiano esparso no solver de mates) |
| F5e | `feat/mesh-import` | **Importação de malhas**: STL (ASCII e binário) e STEP só com tesselação (p. ex. NIST FTC 08) como corpos de malha utilizáveis (ver, medir, secções, árvore, referência para modelar); até 50 000 triângulos, faces coplanares juntas até 20 000. **Mais tarde**: converter a malha num sólido B-rep editável, como faz o SolidWorks (reconhecimento de planos/cilindros e costura). A prioridade a seguir (decisão de Juan, nov. 2026) são as questões da **malha FEM** | feito |
| Bloco C | `feat/*`, `fix/*` (um ramo por pacote) | **Correções do Juan (nov. 2026)**, ver a secção «Bloco C (nov. 2026)»: A arrumação visível — cartão «O que faz», animações, casco Galkeel como plugin, gestos por contexto (C0, C4 · Sonnet); B fluxo de trabalho e FEM guiado (C1a · Opus; C1b, C1c · Sonnet); C sketch e árvore — cotas como no SolidWorks, cantos virtuais, snaps, features no sketch (C2a, C2b, C3a, C5 · Opus; C6, C3b · Sonnet); D malha — malha ao vivo fiável, avaliador com sugestões, partições a partir de sketches (C9b, C9a, C8 · Opus; C9c · Sonnet); E furos (C7a · Sonnet; C7b · Opus, opcional); F materiais, elementos e não linear (C10a, C10e, C10b, C10c, C10d, C10g · Opus; C10f · Sonnet); depois P1 e P2 (ver «Decisões») | A–E feitos (C7b fica na lista, fora do bloco); F e P1 em curso, 2 pacotes de cada vez |
| F5f | `fix/kernel-fillet-*` | **Filetes e chanfros robustos**: o que falta depois do #120 (aviso claro em arestas tangentes, chanfros em faces curvas, resultados inválidos e falhas internas): cantos com 3+ arestas (dica clara quando o canto falha), tentar aresta a aresta quando o conjunto falha (e dizer qual aresta falha e porquê, com nome legível). Os filetes que também não fazem sentido no SolidWorks ficam só com aviso claro. O recuo (setback) nos vértices passou para as ideias guardadas: o OCCT não o tem | feito (#364) |
| F5g | `feat/assembly-*` | **Montagens profissionais**: modos leves, PDM/versões e trabalho em equipa, milhares de mates com o solver esparso, edição no contexto da montagem, arrastar com mates, vistas explodidas | parcial: solver esparso por blocos, vistas explodidas, arrastar com mates, edição no contexto, modos leves |
| F5h | `feat/surface-*` | **Superfícies**: continuidade G3, apagar e curar (delete-and-heal) | por fazer |
| F5i | `feat/pmi-*` | **PMI**: PMI gráfico no STEP (AP242), ISO 286 completa, PMI nas montagens, importação de PMI | por fazer |
| F5j | `feat/galkeel-*` | **Galkeel ISO 12215-5:2019** (edição atual, depois da verificação cruzada com a de 2008 no #86) | por fazer |
| F5k | `feat/optim-*` | **Otimização e scripts** (ver a secção «Otimização e scripts») | por fazer |
| F8 | `feat/sheet-metal` | Chapa metálica (R6) e planificação — depois de F3, F4, F5, F5b–F5d, do bloco C e de F5e–F5k (decisão de Juan, nov. 2026: acabar as fases em curso, depois pendentes soltos e uso profissional, só então a chapa) | — |
| T | `test/vv-*` | **Testes do que funciona mas não foi verificado a fundo**: contactos manuais (pares sem faces coincidentes, nós escravos tirados de arestas, atrito num par manual), leis de material com o solver real, SU2 no teste do instalador. Feito: rotura e impacto do C10d com o OpenRadioss real (#353) | em curso |
| I | — | **Ideias guardadas** (depois dos testes): rosca modelada (C7b), Riks com imperfeições, acoplamento termo-estrutural, tutoriais, converter uma malha importada num sólido editável, recuo (setback) nos vértices dos filetes (o OCCT não o tem: seria preciso construir as faces do canto à mão) | por fazer |
| F7, F6 | — | CAM (R5) e casco Galkeel: adiados, depois das ideias guardadas (Juan, dez. 2026) | adiado |

### Bloco C (nov. 2026)
Correções pedidas pelo Juan depois de usar a app. Vêm antes de F5f–F5k.

**Ordem e paralelismo** (`∥` = pode correr em paralelo, só em ficheiros disjuntos):
```
A  C0 ─ C4                         (Sonnet)          ∥  B  C1a (Opus) → C1b, C1c (Sonnet)
C  C2a → C2b → C3a → C5 (Opus) → C6, C3b (Sonnet)    ∥  C1b/C1c
D  C9b → C9a (Opus) → C9c (Sonnet);  C8 (Opus)
E  C7a (Sonnet) → C7b (Opus, opcional)               ∥  D
F  C10a → C10e → C10b → C10c → C10d (feitos);  C10f em parte (#345, #346, #357)
   C10g (Opus): CalculiX → code_aster → OpenRadioss  ∥  resto do C10f (Sonnet)
Depois: P2 (ZZ → fadiga → relatórios FEM automáticos) → F5f…F5k → F8 → T testes → I ideias → F7, F6
```
- O C9b (malha ao vivo: a chave não inclui a geometria nem os materiais, alterações perdidas durante um cálculo, sem aviso de malha antiga) sobe para primeiro do bloco D e pode correr logo a seguir ao A.
- Antes do C7a, um PR curto do Opus retira a restrição de `hole.ts` que tira a cabeça aos furos roscados.

**Decisões:**
- Feita: partições (#124–#126), o que desbloqueia o C8.
- Feito: C10a base de dados de materiais (#324); C10e catálogo de elementos do CalculiX, offset de casca e secções de viga (#328); C10b e C10c leis de material editáveis ao estilo do Abaqus, limitadas ao que o CalculiX aceita (#338); C10d rotura, dano e impacto no OpenRadioss (#347): critérios Johnson, tabelado εf(η), BIQUAD e tensão máxima com erosão opcional, contacto de impacto `/INTER/TYPE7`, escala de massa, gráfico de energias e verificações do passo crítico, massa acrescentada, erro de energia e hourglass. Verificado com o OpenRadioss real em #353 (Johnson-Cook, rotura com erosão, escala de massa, impacto); falta o formato real do `th_to_csv`. C10f em parte: materiais com fonte (S235JR, S355, 5083 H111, 6082 T6, Ti-6Al-4V, #345; 1.4301 e 1.4404, #346), já na biblioteca da app (badge «com fonte»); Johnson-Cook também no CalculiX como curva `*PLASTIC` (#357). Em espera: polímeros (nenhuma ficha encontrada dá ν) e compósitos (as fichas HexPly 8552 dão E1, E2 e ν12 mas não G12, E3, ν13, ν23 — gravar E1 como E isotrópico engana; ramo local `feat/c10f-polymers-composites` parado até haver dados NCAMP ou do Juan).
- Decididas (Juan, dez. 2026):
  - **C10g pontes de material** entra depois do C10d (`feat/fem-material-bridges` · Opus), um solver de cada vez e só o que cada um aceita:
    1. CalculiX: fluência (`*CREEP`/`*VISCO`) e ajuste dos parâmetros hiperelásticos a curvas de ensaio — **feito (#351)**;
    2. code_aster: dano e fluência — **feito (#352, #354)** — fluência (`LEMAITRE` com 1/M = 0) e início de rotura (dano desacoplado depois da análise, sem erosão), ambos verificados no code_aster real;
    3. OpenRadioss: espumas e rotura — **feito (#355)** — espuma tabelada (`/MAT/FOAM_TAB`, LAW70) verificada no OpenRadioss real num cubo comprimido; a rotura (`/FAIL/*`) veio do C10d e foi verificada no real no #353. **C10g fechado.**
  - **C9b fechado.** A malha ao vivo (#131–#133, #222) fica como está.
  - **C7b (rosca modelada) não entra agora.** Fica na lista de ideias; a rosca cosmética continua.
  - **2 pacotes em paralelo**, em ficheiros disjuntos.
  - **Perfil «rigoroso»** opcional e desligado por omissão. Ligado: um sketch sub-definido bloqueia a feature e os avisos bloqueiam «Concluir».
  - **Tabela de furos:** o utilizador escolhe o ponto de origem; por omissão, o canto inferior esquerdo da vista (o comportamento atual do #217).
  - **P1 entra a seguir ao F, intercalado (1 pacote F ∥ 1 pacote P1):**
    - P1a unidades escritas nas cotas («25 mm», «1 in»), com conversão para mm (`feat/sketch-units` · Opus) — **feito (#323)**. Fica para depois: escolher por documento o sistema de unidades mostrado (mm ou in);
    - P1b «Totalmente definir sketch» e barra de ações de contexto junto à seleção (`feat/sketch-fully-define` · Opus no solver, Sonnet na barra) — **feito (#327)**;
    - P1c topologia virtual: juntar faces pequenas só para a malha (`feat/mesh-virtual-topology` · Opus) — **feito (#335)**;
    - P1d contactos completos: faces curvas, folga inicial, deteção automática com pré-visualização (`feat/fem-contact-general` · Opus) — **feito (#337)**: faces curvas pela distância, folga inicial (`*CLEARANCE`/tolerância do `*TIE`), «Detetar contactos» com exclusão de pares; propriedades de contacto por par (`feat/fem-contact-props`) — **feito (#339)**: propriedades com nome ao estilo do Abaqus (normal linear/«rígido»/exponencial/tabular, sem atrito/atrito/rugoso, colado = `*TIE`), por par trocar mestra/escrava, S2S/N2S, SMALL SLIDING, ADJUST e CLEARANCE (só face a face); pares manuais (`feat/fem-contact-manual`) — **feito (#341)**: escolher à mão mestra e escrava por faces, corpos, conjuntos ou nós (nós só como escrava, nó a superfície). Não verificado: pares sem faces coincidentes, nós escravos tirados de arestas, atrito num par manual.
    - P1e pós-processamento **feito**: relatório HTML/PDF (`feat/post-report`, «Relatório…»); secção por um plano, isosuperfície e gráfico ao longo de um caminho com CSV e no relatório (`feat/post-sections`, painéis «Secção», «Isosuperfície» e «Gráfico ao longo de um caminho» nos resultados; malha de volume tet4/tet10/hex8/hex20 do CalculiX, interpolação nas funções de forma, `src/sim/post-volume.ts`). code_aster e OpenRadioss já passam pelo mesmo `femResultFrom` e trazem a malha de volume com os campos em todos os nós (verificado nos testes reais das CIs OpenRadioss e Windows, `feat/post-aster-radioss`). Par de sondas como caminho **feito** (`feat/post-probe-path`: «A/B = sonda do estudo» no painel do caminho e «Caminho entre as duas últimas» nas sondas do resultado). Cunhas/pirâmides passam para as Ideias guardadas (I): o leitor `src/sim/msh.ts` ainda rejeita prismas e pirâmides do Gmsh, por isso não há malha destas a pós-processar;
    - ✅ P1f recuperação depois de uma falha: cópias em IndexedDB (últimas 3 por documento, intervalo configurável), faixa «Há uma versão recuperada…» no arranque (`feat/autosave-recovery`).
  - **P2 depois do P1:** refinamento adaptativo com o estimador ZZ, fadiga (S-N, ε-N, Goodman e Gerber) e **relatórios FEM automáticos** (Juan, dez. 2026; `feat/post-report-auto` · Opus no modelo e na API, Sonnet no diálogo): o relatório gera-se sem abrir o diálogo — opcionalmente no fim de cada cálculo, a partir de um modelo de relatório guardado (secções, grandezas, vistas, sondas, cortes) e por API (scripts `cad.*` e agente local), com os restos do P1e (cunhas/pirâmides, resultados do code_aster/OpenRadioss, par de sondas como caminho). Riks com imperfeições, acoplamento termo-estrutural e tutoriais passam para as ideias guardadas. Estado: ZZ **feito (#358)**; fadiga **feita (#359 motor, #360 interface)**; relatórios automáticos **feitos** em `feat/post-report-auto` — modelo guardado no estudo («Modelo do relatório»), geração no fim de cada cálculo e `cad.report(estudo, modelo?)` nos scripts do navegador e na linha de comandos (`cad-script --report`); restos do P1e **feitos** (malha de volume do code_aster/OpenRadioss #362, par de sondas como caminho); cunhas/pirâmides passam para I. **P2 fechado.**
  - **P3 entra já como regra:** orçamento de desempenho no CI (abrir, regenerar, snap, malha) e V&V obrigatório em `docs/VV.md` em cada PR de física.

**Regras de delegação:**
- Um ramo, um PR e um dono por pacote; merge só com o CI verde.
- Opus: matemática, física, núcleo OCC, modelos de dados, máquinas de estados e undo. Cada PR do Opus termina com uma secção «Contrato» (tipos, funções públicas, invariantes, o que o Sonnet pode assumir).
- Sonnet: UI contra o contrato, tabelas de dados citadas, testes e documentação. Os PR do Sonnet passam por revisão de código.
- Cada caso de V&V fica em `docs/VV.md`. Copia-se o comportamento e a matemática publicada, nunca código; cada fórmula ou valor leva a fonte.
- Defeitos encontrados pelo caminho corrigem-se num PR pequeno e próprio.
- Alterações de UI só ficam feitas depois de vistas (390 e 1440 px, consola e rede limpas).

## API de plugins (evolução)
- Hoje: features de plugin que geram um sólido e um painel de resultados.
- A seguir: registar features novas com parâmetros e referências, comandos e painéis, importadores e exportadores, análises.
- Os plugins correm no worker e acedem à geometria apenas pela API do núcleo.
