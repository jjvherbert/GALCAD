# Dossier de verificação e validação (V&V)

Estado: **F5d, fatia 1** (2026-11-14). Os resultados do GALCAD são apoio à decisão de engenharia e não substituem um software certificado. Este dossier diz o que já foi verificado, contra quê, e o que falta.

## Como correr

Os testes com solvers reais estão em `tests/*.test.ts`. Ficam `skip` quando o solver não está disponível. Para os correr, aponte as variáveis para os executáveis (ou wrappers do contentor `galcad-solvers`):

```
CAD_GMSH=… CAD_CCX=… CAD_ASTER=… node --test tests/vv.test.ts
```

Os testes e2e (`tests/e2e/*.e2e.cjs`) põem no PATH os solvers empacotados em `desktop/solvers/<plataforma>/{gmsh,calculix}` quando existem. Assim a suite `simulacao` gera de facto a malha ao vivo, resolve a consola e verifica a malha estruturada no 3D. Sem esses solvers (por exemplo, no CI), essas secções ficam `skip`.

## Benchmarks NAFEMS

| Caso | Grandeza | Referência | CalculiX 2.21 | code_aster | Erro | Teste |
|---|---|---|---|---|---|---|
| **LE1**: membrana elíptica sob pressão (tensão plana, 3D com 100 mm de espessura, tetraedros de 2.ª ordem, h = 80 mm) | σyy no ponto D (2000, 0) | 92,7 MPa | 92,80 MPa | 92,80 MPa | 0,1 % | `tests/vv.test.ts` |
| **LE10**: placa espessa sob pressão (anel elíptico com 600 mm de espessura, pressão de 1 MPa na face superior, tetraedros de 2.ª ordem, h = 100 mm) | σyy no ponto D (2000, 0, 300) | −5,38 MPa | −5,358 MPa | −5,358 MPa | 0,4 % | `tests/vv.test.ts` |
| **LE11**: cilindro/cone/esfera de parede espessa (revolução de 90°) sob campo de temperatura T = (r + z)/1000 °C, α = 2,3e-4, tetraedros de 2.ª ordem, h = 80 mm | σzz no ponto A (1000, 0, 0) | −105 MPa | −104,30 MPa | −104,34 MPa | 0,7 % | `tests/vv.test.ts` |
| **R0031(1)**: tira laminada [0/90/0/90/0/90/0] de 50 × 10 × 1 mm em flexão de três pontos (quarto de modelo, laminado sólido, uma camada de elementos por lâmina, tetraedros de 2.ª ordem, h = 0,5 mm) | σxx(E) · uz · σxz(D) | 684 MPa · −1,06 mm · ∓4,1 MPa | 693,0 MPa · −1,061 mm · 4,105 MPa | — | 1,3 % · 0,1 % · 0,1 % | `tests/vv.test.ts` |

Notas sobre o LE1:
- A geometria é feita com o esboço do GALCAD: duas splines por 25 pontos das elipses e dois segmentos retos, extrudidos 100 mm.
- A pressão de −10 MPa (tração) é aplicada às faces da elipse exterior. As condições de simetria ficam em x = 0, y = 0 e z = 0.
- O valor é lido por uma **sonda de componente de tensão** (`syy`) no ponto D. No code_aster vem de `SIGM_NOEU`, e no CalculiX do bloco `STRESS` do `.frd`.
- Na mesma malha, os dois solvers dão o mesmo valor, o que é uma verificação cruzada CalculiX × code_aster.

Notas sobre o LE10:
- A placa é o mesmo anel elíptico do LE1, extrudido para os dois lados (±300 mm) como um único prisma.
- A malha é partida pelo plano z = 0 (partição conforme). Assim a face exterior ganha uma aresta a meia espessura.
- Essa aresta é restringida em z com a referência **`cut@<face>`**: as arestas que as partições abrem numa face do corpo. Só funciona com partições e num corpo único (não em montagens).
- A face exterior fica com ux = uy = 0, e as faces de simetria em x = 0 e y = 0.

Notas sobre o LE11:
- O perfil é desenhado no plano XZ e revolvido 90° em torno do eixo z; o corpo fica em z ≥ 0 (faces planas em z = 0 e z = 1797,1), com o ponto A no raio interior em z = 0.
- Nova condição **campo de temperatura** (`thermalField`): T(x, y, z) em °C, avaliada em cada nó; no CalculiX vai em `*TEMPERATURE` com `*EXPANSION, ZERO`, no code_aster como variável de comando `TEMP` (`AFFE_VARC`). Só na estática; não existe no OpenRadioss.
- Apoios: simetria em x = 0 e y = 0, uz = 0 nas duas faces planas.

Notas sobre o R0031(1):
- Novo **laminado sólido** no estudo (`solidLaminate`): lista de lâminas ortotrópicas (E1, E2, E3, ν12, ν13, ν23, G12, G13, G23, espessura, ângulo) empilhadas a partir de z0. Cada elemento fica na lâmina que contém o z do seu centróide, com material e `*ORIENTATION` próprios. Só no CalculiX, só na estática/modal, sem casca e num corpo único.
- A malha é partida nas interfaces das lâminas (z = 0,1 … 0,9) e em x = 40, para a linha de apoio: uz = 0 em `cut@<face inferior>`.
- Quarto de modelo (simetria em x = 25 e y = 5), 25 N na aresta superior em x = 25.
- σxz(D) é medido no espelho (x = 32,5) do ponto D da referência, por isso sai com o sinal trocado.
- O code_aster não entra: o laminado sólido ainda não está nesse adaptador.

## Verificações analíticas já automáticas

Cada linha corresponde a um ou mais testes em `tests/`:

| Fenómeno | Referência | Solvers |
|---|---|---|
| Consola em flexão: flecha, reação, von Mises (tetraedros, C3D8I, C3D20R) | Timoshenko | CalculiX, code_aster |
| Simetria: meia viga com metade da carga | Timoshenko | CalculiX |
| Força pontual a meio vão | Timoshenko | CalculiX, code_aster |
| Varrimento de L (δ ∝ L³) e extrapolação de Richardson | Timoshenko | CalculiX |
| Pressão (reação = p·A) | Equilíbrio | CalculiX, code_aster |
| Frequências próprias da consola, massa pontual na ponta | Euler–Bernoulli | CalculiX, code_aster |
| Condução térmica 1D | Fourier | CalculiX |
| Barras coladas (em altura e em série aço/alumínio) | Mecânica dos materiais | CalculiX |
| Contacto com atrito (μ·N, separação) | Coulomb | CalculiX |
| Pino colado e com folga num furo (contacto em faces curvas, *CLEARANCE) | Barra em série F·L/(E·A) | CalculiX |
| Painel encastrado sob pressão ISO 12215 | Roark | CalculiX |
| Barra uniaxial além da cedência, endurecimento bilinear e multilinear (PEEQ, von Mises, reação; NLGEOM) | Plasticidade J2 em deformação logarítmica | CalculiX |
| Consola sob degrau (pico ≈ 2× estático em T₁/2) | Dinâmica de 1 GL | OpenRadioss |
| Encurvadura de placas (k → 4, Johnson) | Teoria de placas | analítico interno |
| Avaliador de malha: placa fina (≥ 4 elementos lineares / 2 quadráticos na espessura), furo (≤ 15–20° por elemento), aresta minúscula (seed com bias), L em hexaedros (partição em blocos), Jacobiano negativo (refino local); aceitar cada sugestão melhora a métrica e faz a sugestão desaparecer | Limites e fontes em `src/sim/quality.ts` (`ADVISOR_LIMITS`) | plano de malha (sem solver) |
| Cortes para varrer (`suggestSweepCuts`): placa 100×100×10 com furo Ø20 central fica em 6 de 6 blocos com os planos pelo eixo do furo (diagonais + o plano que atravessa a costura); caixa simples não recebe cortes | Critério de bloco do plano de malha (6 faces de 4 arestas) | plano de malha (sem solver) |

## Robustez do núcleo em peças reais

Conjunto: os modelos de teste PMI do NIST (CTC 01–05 e FTC 06–11, STEP AP203, 11 peças; e as versões AP242, 17 ficheiros), importados e sujeitos a operações típicas: filete e chanfro de 0,5 mm em 4 arestas, filete de uma face (0,3 mm), casca de 1 mm, furo passante, corte de metade e boss. As operações correm sobre o sólido importado tal como está.

| Operação | AP203 antes | AP203 com reparação na importação |
|---|---|---|
| Importação | 11/11 | 11/11 |
| Filete 0,5 (arestas) | 27/44 | 27/44 |
| Chanfro 0,5 (arestas) | 25/44 | 25/44 |
| Filete de face 0,3 | 17/32 | 27/32 |
| Casca 1 mm | 1/11 | 1/11 |
| Furo passante | 11/11 | 11/11 |
| Corte de metade | 11/11 | 11/11 |
| Boss | 4/11 | 11/11 |
| **Total** | **107/175 (61 %)** | **124/175 (71 %)** |

AP242 (17 ficheiros, com reparação): 136/234 (58 %). Um dos ficheiros (FTC 08, só malha tesselada) não tem B-rep e falha em tudo menos na importação.

- A importação repara cada sólido com `ShapeFix_Solid` e só aceita o resultado se for válido, tiver volume positivo e não mudar o volume de um sólido que já era válido.
- Filete e chanfro numa aresta de costura (a linha de fecho de um cilindro) dão agora um erro claro em vez de um erro do núcleo.
- Booleanas (furo, corte, boss) passam em todas as peças com B-rep.
- Limites que ficam: a casca falha em quase todas as peças reais (limite do `BRepOffset` do OpenCASCADE com muitas faces e filetes), e cerca de 40 % dos filetes e chanfros em arestas escolhidas à sorte falham (arestas curtas, entre filetes existentes ou em superfícies B-spline). No Parasolid/CGM estes casos passam quase sempre.
- Sonda usada: importação e operações em série, um processo, tempo e mensagem de cada operação; os ficheiros do NIST não são redistribuídos no repositório.

## Montagens grandes

Sonda: N peças-bloco (5 peças diferentes repetidas) inseridas numa montagem, em dois modos: grelha sem mates (cada componente livre, 6 graus de liberdade) e torre em cadeia (cada componente preso ao anterior por 3 mates de coincidência, totalmente definida). Tempos num portátil, um processo.

| Grelha sem mates | N = 1000 |
|---|---|
| Montagem (rebuild + poses) | 211 ms |
| Interferências | 77 ms |
| Exportação STEP | 1,1 s (17,7 MB) |
| Exportação STEP AP242 | 73 ms |
| Memória do processo | ~430 MB |
| Graus de liberdade | 6N (correto) |

| Torre em cadeia (3N mates) | antes | com jacobiano esparso |
|---|---|---|
| N = 50 | 1183 ms | 210 ms |
| N = 100 | 12 998 ms | 496 ms (cache 357 ms, interferências 651 ms) |
| N = 300 | — | 3999 ms (~870 MB) |

- O solver de mates (Levenberg-Marquardt, 6 incógnitas por componente livre) calculava o jacobiano reavaliando todos os mates por cada incógnita; agora só perturba um componente de cada vez e só reavalia os mates que lhe tocam, e o produto JᵀJ e a eliminação saltam os zeros. Todas as torres ficam com 0 graus de liberdade.
- A resolução densa das equações normais (O(n³) em 6N incógnitas) era o limite seguinte. Passou a ser feita por blocos 6×6, um por par de componentes ligados por mates, com eliminação de Gauss por blocos em ordem de grau mínimo (George & Liu, *Computer Solution of Large Sparse Positive Definite Systems*, 1981) e o posto do jacobiano também por eliminação esparsa. O tempo cresce com as ligações, não com (6N)³.
- O amortecimento mínimo do Levenberg-Marquardt desceu de 1e-9 para 1e-15. Numa torre, a rotação de uma peça de baixo desloca todas as de cima (como uma viga), e o menor valor próprio de JᵀJ cai com ~N⁴: em N = 600 é ~1e-11, abaixo do antigo mínimo, que passava a dominar esses modos e dava convergência linear (192 iterações; com 1e-15, 20).

| Solver puro (bancada local, peças rodadas até ±3 rad) | denso | por blocos |
|---|---|---|
| Torre N = 60 (177 mates) | 338 ms | 274 ms (13 it.), dof 0 |
| Torre N = 300 (897 mates) | 18 511 ms (31 it.) | 1718 ms (19 it.), dof 0 |
| Torre N = 1000 (2997 mates) | — | 20 606 ms (62 it.), dof 0 |
| Torre N = 1000 sem 1 em cada 50 mates em x | — | 15 988 ms, dof 19 |
| Grelha 20×20 (1159 mates) | — | ~1,3 s, dof 38 |
| Grelha 32×32 (3007 mates) | — | 3163 ms (9 it.), dof 62 |

- Onde os dois correram, o dof é igual e as posições coincidem a menos de 1e-8 mm.
- Com mais de 64 componentes livres, a segunda tentativa após falha só repete as peças dos mates com resíduo acima de 1e-6 (no máximo 16), para não multiplicar o custo por mil.
- Regressão automática (`tests/assembly.test.ts`): torre de 60 cubos (dof 0, ~0,2 s) e grelha 20×20 (dof 2·(W−1) = 38, vizinhos a 10 mm, ~0,9 s).

## Plasticidade metálica (CalculiX)

Barra 10×10×100 mm com apoios de simetria (x = 0, y = 0, z = 0; sem restrição lateral, tensão uniforme) e deslocamento imposto u = 3 mm na face x = 100 (λ = 1,03, ε = ln λ). Material E = 210 000 MPa, ν = 0,3, σy = 235 MPa. Passo NLGEOM em 6 incrementos, malha de 5 mm, ordem 2 (`tests/sim.test.ts`, ccx real).

Referência analítica (J2, deformação logarítmica, endurecimento linear Hp = E·Et/(E − Et)): σ = (ε + σy/Hp)/(1/E + 1/Hp), εp = ε − σ/E, F = σ·A0·exp((1 − 2ν)σ/E)/λ.

| Caso | Grandeza | MEF | Analítico | Erro |
|---|---|---|---|---|
| Bilinear (Et = 2100 MPa) | PEEQ médio | 0,0282517 | 0,0281554 | +0,34 % |
| | von Mises (médio = máx.) | 294,925 MPa | 294,723 MPa | +0,07 % |
| | Reação | 28 649,9 N | 28 630,0 N | +0,07 % |
| Multilinear ([235; 0], [270; 0,01], [320; 0,05]) | PEEQ médio | 0,0282624 | 0,0281650 | +0,35 % |
| | von Mises médio | 292,825 MPa | 292,706 MPa | +0,04 % |
| | Reação | 28 445,8 N | 28 433,9 N | +0,04 % |

- Tolerâncias dos testes: PEEQ 1 %, von Mises 0,5 %, reação 0,5 %.
- Num estudo estático, a plasticidade liga sempre NLGEOM (curva lida como tensão verdadeira vs. deformação plástica logarítmica).
- Não verificado aqui: plasticidade em code_aster (VMIS_ISOT_LINE/TRAC) e em OpenRadioss, nem descarga/carga cíclica.

## Materiais: formato versionado e decks invariantes

- Os materiais passam a ter um formato com versão (`galcad-materials` v1): id, nome, categoria, fonte e comportamentos (elástico, densidade, térmico, plástico, fadiga), cada propriedade com valor, unidade canónica, fonte e, opcionalmente, gama/tabela em temperatura. Os solvers continuam a ler o `SimMaterial` plano através de `simMaterialOf`.
- Invariância: os 5 materiais de referência dão os mesmos valores que antes e os decks CalculiX (estático, modal, térmico e plástico) são idênticos byte a byte aos gerados com as literais antigas (`tests/material-deck.test.ts`).
- Migração sem perdas da lista antiga do localStorage (incluindo curva plástica e Et = 0); entradas inválidas, versões desconhecidas e JSON corrompido vão para quarentena com a razão e um aviso, nunca são descartadas. Importação JSON validada entrada a entrada (`tests/material-db.test.ts`).
- Os valores e fontes dos materiais de referência não foram revistos aqui; só a sua estrutura.

## Elementos e secções (CalculiX)

Consola encastrada, L = 100, secção 10 × 10, E = 210 000 MPa, ν = 0,3, P = 100 N na ponta (média da face). Euler–Bernoulli PL³/3EI = 0,190476 mm (Timoshenko 0,19196). Corrido com o ccx 2.23 local (decks escritos à mão no formato do escritor, fora da app), 2026-12-22.

| Elemento | Malha (comp. × alt. × larg.) | Flecha (mm) | Erro vs PL³/3EI |
|---|---|---|---|
| C3D20R | 20 × 2 × 2 | 0,190130 | −0,18 % |
| C3D20R | 10 × 1 × 1 | 0,188495 | −1,0 % |
| C3D8I | 20 × 2 × 2 | 0,189391 | −0,57 % |
| C3D8 | 20 × 2 × 2 | 0,166814 | −12,4 % (bloqueio por corte) |
| C3D8R | 20 × 1 × 1 | 1,058778 | +456 % (hourglass) |
| C3D8R | 20 × 2 × 2 | 0,224152 | +17,7 % |
| C3D8R | 40 × 4 × 4 | 0,197904 | +3,9 % |
| B32R, RECT 10 × 10 | 10 elementos | 0,189465 | −0,53 % |
| B32, RECT 10 × 10 | 10 elementos | 0,189430 | −0,55 % |

Secções de viga (B32R, mesma consola, normal 0,0,1):

| Secção (dims) | Flecha (mm) | Analítico | Erro |
|---|---|---|---|
| PIPE r = 10, t = 2 | 0,035027 | 0,03423 | +2,3 % |
| BOX 20 × 10, paredes 1 | 0,177067 | 0,17663 | +0,25 % |
| BOX 20 × 10, paredes 4/1/4/1 | 0,13842 | 0,13745 | +0,7 % |
| BOX 20 × 10, paredes 1/4/1/4 | 0,11162 | 0,0959 | +16 % (parede grossa: corte domina, fora do domínio de Euler–Bernoulli) |
| CIRC 10, 10 | 0,3197 | 0,3233 | −1,1 % |

- O CalculiX lê as dimensões de CIRC como **diâmetros**; `beamSectionLines` escreve 2r, 2r. A secção I (`SECTION=I`) é recusada pelo ccx 2.23 ("unknown section", saída 201) e fica indisponível no catálogo.
- C3D13 não é um elemento do CalculiX (a pirâmide de 13 nós só existe no Gmsh); não está no catálogo. Prismas (C3D6, C3D15), pirâmide (C3D5) e quadriláteros de casca (S4, S4R, S8R) aparecem como indisponíveis porque a malha só traz tetraedros, hexaedros e triângulos. Vigas (B31, B32, B32R) também: o escritor da secção está testado (`tests/element-catalog.test.ts`), falta o modelo 1D.
- Desvio da casca (`*SHELL SECTION, OFFSET`): verificado só geometricamente. Numa chapa em z = 0 (normal +z, t = 2) a casca expandida vai de z = −1 a 1 sem desvio e de −2 a 0 com OFFSET = 0,5. O efeito na rigidez de uma montagem (chapa + reforço) **não** foi corrido.
- Pré-verificação de hourglass: C3D8R (ou explícito) com menos de 2 camadas na espessura dá aviso; com 2–3 camadas, informação. Os limites vêm da tabela acima: 1 camada +456 %, 2 camadas +18 %, 4 camadas +4 %.
- Decks antigos (sem `offset`, sem escolha nova) são idênticos byte a byte (`tests/element-catalog.test.ts`).

## Topologia virtual (Gmsh + CalculiX)

Faces juntas só para a malha (`Compound Surface`/`Compound Curve` no Gmsh); o CAD fica igual. Gmsh 4.15.2 e ccx 2.23 locais, 2026-12-23.

**Malha.** Caixa 100 × 50 × 20 mm com a face de cima partida por uma tira de 0,2 mm (x = 30…30,2), h = 5, `MeshSizeMin = 0`, `Optimize = 1`. Qualidade dos tetraedros pelo `Plugin(AnalyseMeshQuality)` do Gmsh (1 = ideal):

| Malha | Nós | Tetraedros | γ (IGE) mínimo | ICN mínimo |
|---|---|---|---|---|
| Sem junções | 1105 | 4123 | 0,237 | 0,091 |
| Só as três faces de cima juntas | 1154 | 4206 | 0,230 | 0,257 |
| Faces de cima + faces laterais e arestas que as ladeiam | 1214 | 4188 | 0,305 | 0,397 |

Juntar só as faces não chega: as arestas curtas da tira continuam a obrigar a elementos pequenos nas faces laterais. Por isso, ao juntar arestas, as faces que as ladeiam entram como compostos de uma face. Os grupos físicos de cada condição foram conferidos nó a nó (todos os nós da face junta caem no grupo e dentro da face).

**Resposta.** Placa 100 × 50 × 20 mm com uma face estreita de 0,2 mm na parede y = 50, encastrada em x = 0, 1 MPa nas três faces de y = 50, aço, h = 5, pelo caminho normal da app (`tests/vv.test.ts`, «Topologia virtual»). Pré-visualização: sem junção 1177 nós / 4405 elementos, Jacobiano escalado mínimo 0,022; com as três faces juntas 1176 / 4378, mínimo 0,092.

| Ordem | uy na ponta (100, 25, 10), sem → com | Diferença | Reação Ry (N), sem → com | Diferença |
|---|---|---|---|---|
| 1 | −0,00687491 → −0,00688007 mm | 0,08 % | 1957,32 → 1957,71 | 0,02 % |
| 2 | −0,00713392 → −0,00713402 mm | 0,001 % | 1986,20 → 1986,34 | 0,007 % |

- Tolerância do teste: 1 % em uy e em Ry. A von Mises num ponto (50, 0, 10) difere 6,7 % em ordem 1 (tetraedro linear, tensão sensível à malha) e 0,12 % em ordem 2.
- Ry não dá exatamente p × A = 2000 N nas duas malhas (distribuição nodal da pressão); a junção não muda isso.
- **Ordem 2:** o Gmsh 4.15 projeta mal os nós intermédios em superfícies compostas («Inverse surface mapping could not converge»): saíam da face (y até 96 mm numa face de 0 a 50) e o grupo deixava de corresponder ao CAD. Com junções e ordem 2 a malha usa `Mesh.SecondOrderLinear = 1` (nós a meio das arestas retas) e desliga `HighOrderOptimize`; numa face curva junta perde-se a curvatura dentro de cada elemento. A hipótese do estudo diz isto.
- Não verificado: faces curvas juntas, cascas (a junção é ignorada), hexaedros (recusados), contactos numa face junta e montagens.

## Contacto em faces curvas e folga inicial (Gmsh + CalculiX)

**Deteção.** Os pares de faces planas continuam pelo caminho rápido de antes (mesmo plano, normais opostas, área comum). As faces curvas (cilindro no furo, esfera sobre plano, cilindros coaxiais) são procuradas pela distância: pontos amostrados numa face são projetados na outra e o par entra se a distância máxima não passar a folga procurada (`contact.searchDistance`, mm; por omissão 0, ou seja, só faces que se tocam — o mesmo resultado de antes). Uma caixa envolvente alargada pela folga corta os pares impossíveis antes do cálculo caro. A folga medida passa ao solver: no contacto com atrito como `*CLEARANCE` (folga inicial uniforme); no colado soma-se à `POSITION TOLERANCE` do `*TIE`. Os pares que o utilizador desmarca em «Detetar contactos» ficam em `contact.excluded` (chave estável «corpo/face | corpo/face») e não entram no ficheiro do solver.

**Caso.** Bloco 40 × 20 × 10 mm com um furo de r = 5 mm a meio, um pino de r = 5 mm (ou 4,95 mm) no furo, encastrado numa ponta, Fx = 10000 N na outra, aço E = 210000 MPa. Com o pino colado, a secção volta a ser a cheia: δ = F·L/(E·A) com A = 200 mm², L = 40 mm → 9,5238e-3 mm. Gmsh 4.15.2 e ccx 2.23 locais, 2026-12-25 (`tests/sim-assembly.test.ts`, «pino»).

| Caso | δx na ponta (mm) | vs 9,5238e-3 | Tolerância do teste |
|---|---|---|---|
| Pino colado (r = 5, TIE em faces curvas) | 9,5238e-3 | 0,00 % | ±2 % |
| Pino r = 4,95, folga 0,05 fechada pelo TIE (folga procurada 0,1) | 9,5257e-3 | +0,02 % | ±3 % |
| Só o bloco com o furo, sem pino | 1,2857e-2 | +35 % | > 1,15 × |

Contacto com atrito no pino r = 4,95 (folga 0,05 → `*CLEARANCE ... VALUE=0.05`, μ = 0,2, ordem 1), pino empurrado em x contra a parede do furo:

| Deslocamento imposto | Fx de reação | Leitura |
|---|---|---|
| 0,03 mm (< folga) | −0,00 N | folga aberta, sem força |
| 0,08 mm (> folga) | 19237,51 N | folga fechada, contacto a transmitir força |

- O teste do atrito só verifica a ordem de grandeza (≈ 0 com a folga aberta, > 0 depois de fechar) e que o `*CLEARANCE` é escrito com a folga medida; a força depois do fecho não foi comparada com um valor analítico (contacto de Hertz cilindro-cilindro, que depende da malha no contacto).
- Não verificado: esfera sobre plano com o solver (só a deteção, sem solver: contacto pontual de área 0, folga 0,2 mm encontrada com procura 0,5); cilindros coaxiais que não sejam pino no furo (ex.: tubo sobre veio); contacto curvo no code_aster e no OpenRadioss; custo em montagens grandes (o prefiltro por caixas é O(n²) nos pares de corpos).

## Leis de material avançadas (CalculiX)

Cubo de 1 mm, um C3D8, com apoios de simetria (x = 0, y = 0, z = 0) e deslocamento imposto na face x = 1 (tensão uniforme). Os cartões do material vêm de `materialModelCards`, o mesmo código do deck da app; o teste lê S, E e U do `.dat`. Teste automático: `tests/material-vv.test.ts` (salta sem ccx; corre com `CAD_CCX` ou com o ccx no PATH).

| Caso | Grandeza | MEF | Analítico | Erro |
|---|---|---|---|---|
| Ortotrópico, `*ELASTIC, TYPE=ORTHO` (D1111 = 120 000 … D2323 = 10 000 MPa), ε = 0,1 % | σ11 | 97,5 MPa | 97,5 MPa (ε/S11, S = C⁻¹) | 0,00 % |
| | ε22 | −3,75·10⁻⁴ | −3,75·10⁻⁴ (S21/S11·ε) | 0,00 % |
| Constantes de engenharia (E1 = 100 000, ν12 = 0,25, ν13 = 0,2), ε = 0,1 % | σ11 / ε22 / ε33 | 100 MPa / −2,5·10⁻⁴ / −2,0·10⁻⁴ | E1·ε / −ν12·ε / −ν13·ε | 0,00 % |
| Bauschinger, ciclo +0,4 % → −0,4 % (E = 200 000, σy = 200, H = 2000 MPa), isotrópico | σ11 final | −217,680 MPa | −217,689 MPa | −0,004 % |
| Idem, cinemático | σ11 final | −205,938 MPa | −205,956 MPa | −0,009 % |
| Neo-Hooke (C10 = 0,5, D1 = 0,001), λ = 1,5 | σ11 verdadeira | 1,58246 MPa | 2C10(λ² − 1/λ) = 1,58333 MPa | −0,055 % |
| Mooney-Rivlin (C10 = 0,4, C01 = 0,1, D1 = 0,001), λ = 1,5 | σ11 verdadeira | 1,47704 MPa | 2(λ² − 1/λ)(C10 + C01/λ) = 1,47778 MPa | −0,050 % |
| Dilatação α(T): 10·10⁻⁶/K a 20 °C, 14·10⁻⁶/K a 220 °C, ZERO = 20, cubo livre de 20 a 220 °C | u em x = 1 | 2,800·10⁻³ mm | α(220)·200 = 2,8·10⁻³ mm (α secante) | 0,00 % |
| Johnson-Cook como curva (A = 300, B = 500, n = 0,4; 12 pontos até εp = 0,5), ε = ln 1,02, NLGEOM | σ11 verdadeira | 399,265 MPa | tabela interpolada com εp = ε − σ/E: 399,183 MPa (lei contínua A + B·εpⁿ: 399,817 MPa) | 0,02 % (−0,14 %) |

Referência do ciclo (J2, deformação logarítmica, Et = E·H/(E + H)): no fim da tração σA = σy + Et(εa − σy/E); no isotrópico a inversão cede a −σA, no cinemático a −(σy − α) com α = σA − σy, e daí segue com Et até εb = ln 0,996. A diferença (≈ 12 MPa) é o efeito de Bauschinger.

- Tolerâncias dos testes: elástico e dilatação 0,1 %, ciclo plástico 0,5 %, hiperelástico 0,2 % (o D1 = 0,001 deixa uma pequena compressibilidade, daí os −0,05 %). O teste exige ainda |σ cinemático| < |σ isotrópico| − 5 MPa e tensão nula no cubo livre.
- Verificado só à mão (decks de um elemento, sem teste automático): orientação local `*ORIENTATION` (σ22 local = 50 MPa como esperado), `TYPE=ANISO` com os 21 Dij de um isotrópico (σ11 = 199,9997 vs. 200 MPa), `COMBINED` + `*CYCLIC HARDENING` e `*DEFORMATION PLASTICITY` correm (sem referência fechada); YEOH, OGDEN, ARRUDA-BOYCE, POLYNOMIAL e REDUCED POLYNOMIAL N = 1..3 correm; `*CONDUCTIVITY`, `*SPECIFIC HEAT`, `*DENSITY` com T e `*DAMPING` são aceites.
- Johnson-Cook no CalculiX (C10f): só a parte de encruamento, σ = A + B·εpⁿ à taxa de referência e Troom, escrita como `*PLASTIC` de 12 pontos (mais densos no início). Os termos de taxa (C, ε̇0) e temperatura (m, Tfusão) não entram: o ccx não tem esta lei. Para além de εp = 0,5 a tensão fica constante. Tolerâncias: 0,5 % face à tabela, 2 % face à lei contínua. A lei completa só existe no OpenRadioss (LAW2).
- Recusado ou não oferecido: HYPERFOAM (o ccx aborta), hiperelástico em encurvadura (o ccx falha: a validação bloqueia), dano (não existe no ccx).
- Não verificado: as leis avançadas em code_aster e as que o OpenRadioss não lê (tudo menos Johnson-Cook e espuma; ignoradas com aviso, usam E/ν/ρ representativos), em camadas de laminado (idem), e o encruamento cinemático com tabela multilinear além de dois pontos.

## Fluência de Norton (CalculiX)

**O que mudou.** A lei de Norton (ε̇cr = A·σⁿ·tᵐ, com σ de von Mises em MPa e t em s) passa a ser escrita no ccx: `*CREEP, LAW=NORTON` com a linha `A, n, m` a seguir ao `*ELASTIC`/`*PLASTIC`. O estudo estático ganha a opção «Fluência»: tempo mantido T, incremento inicial, mínimo e máximo, e CETOL. Com ela, o deck junta ao passo estático (de 0 a 1 s) um segundo passo `*STEP, INC=…` + `*VISCO, CETOL=1.E-4` com a linha `dt0, T, dtMin, dtMax`. As cargas do primeiro passo mantêm-se. Por omissão: dt0 = T/100, dtMin = T·10⁻⁶, dtMax = T/10. Os resultados guardam a deformação de fluência equivalente (PEEQ → `PE` no `.frd`) e o histórico carga · tempo. Um estudo antigo, sem a opção, gera o mesmo deck de antes: os decks de referência não mudaram. Sem a opção, um material com fluência dá aviso e não entra no cálculo; noutras análises que não a estática a opção fica desligada. A verificação do modelo bloqueia a fluência com material hiperelástico, Ramberg-Osgood, elástico não isotrópico ou dilatação ortotrópica, em cascas e com vários passos de carga.

**Sintaxe confirmada com o ccx 2.23 local.** `*CREEP, LAW=NORTON` com `A, n, m`; `*VISCO, CETOL=` num segundo passo (também com `NLGEOM`, só no deck); `PEEQ` em `*EL FILE`. O t da lei é o tempo **total**: o passo estático soma 1 s antes do `*VISCO`, por isso a deformação integrada é εcr = A·σⁿ·[t^(m+1)/(m+1)] entre t0 e t0 + T. Com m = 0 isto é indiferente; com m < 0 conta.

**Casos.** Gmsh 4.15.2 e ccx 2.23 locais, 2026-12-29.

| Caso | Grandeza | MEF | Analítico | Erro | Tolerância |
|---|---|---|---|---|---|
| Cubo C3D8 de 1 mm, σ = 100 MPa (CLOAD), A = 10⁻¹⁵, n = 5, m = 0, T = 1000 s | εcr | 1,000·10⁻³ | A·σⁿ·T = 10⁻³ | 0,00 % | 0,5 % |
| Idem, A = 10⁻¹⁴, n = 4, m = −0,5, t0 = 1000 s, T = 1000 s | εcr | 2,611·10⁻⁵ | A·σⁿ·2(√2000 − √1000) = 2,620·10⁻⁵ | −0,34 % | 1 % |
| Barra 100 mm no GALCAD (malha hexaédrica de 5 mm, simetria em 3 faces, 100 MPa à tração), A = 10⁻¹⁶, n = 5, m = 0, T = 1000 s | ux na ponta | 0,147619 mm | L(σ/E + A·σⁿ·T) = 0,147619 mm | −0,000 % | 1 % |
| | εcr equivalente (CEEQ) | 9,9996·10⁻⁴ | 10⁻³ | −0,004 % | 1 % |

- O cubo testa os cartões de `materialModelCards` diretamente no ccx; a barra passa pelo caminho completo da app (estudo → caso → deck → ccx → leitura do `.frd`), em 2,4 s. Também se verifica que σ11 se mantém em 100 MPa durante o `*VISCO` (±0,1 %).
- Testes: `tests/material-vv.test.ts` («V&V fluência de Norton») e `tests/creep.test.ts` (incrementos por omissão, deck, aviso sem opção, bloqueio no modelcheck, linha da matriz de capacidades e a barra; saltam sem `CAD_GMSH`/`CAD_CCX`).
- Não verificado: fluência dependente de T (a tabela com temperatura é escrita, não foi corrida), fluência com `*PLASTIC` no mesmo material, com NLGEOM (só o deck) e com contacto; fluência no OpenRadioss (ignorada com aviso); leis que não sejam Norton (o ccx 2.23 só aceita Norton ou rotina do utilizador).

## Fluência de Norton (code_aster)

**O que mudou.** O estudo estático com a opção «Fluência» passa a correr também no code_aster. A lei de Norton entra como `LEMAITRE` (`RELATION='LEMAITRE'`, `DEFORMATION='PETIT'`) com `N = n`, `UN_SUR_K = A^(1/n)` e `UN_SUR_M = 0`: com 1/M = 0 a lei de Lemaitre reduz-se a ε̇ = (σ/K)ᴺ = A·σⁿ. A carga sobe em rampa de 0 a 1 até t = dtMin e mantém-se até dtMin + T; o patamar usa passos iguais de T/dt0 (no máximo 200, mas nunca maiores que dtMax), subdivididos se o Newton falhar. O CETOL não tem equivalente e não é usado. A verificação do modelo marca a fluência no code_aster como «parcial» e bloqueia: material sem Norton, mais de uma linha, m ≠ 0, tabela com temperatura, A ou n ≤ 0, plasticidade no mesmo material e grandes deslocamentos.

**Caso.** Gmsh 4.15.2 e code_aster 18.1.11 locais, 2026-12-30.

| Caso | Grandeza | MEF | Analítico | Erro | Tolerância |
|---|---|---|---|---|---|
| Barra 100 mm no GALCAD (tetraedros quadráticos de 5 mm, simetria em 3 faces, 100 MPa à tração), A = 10⁻¹⁵, n = 5, m = 0, T = 1000 s | ux na ponta | 1,04762 mm | L(σ/E + A·σⁿ·T) = 1,04762 mm | 0,000 % | 2 % |

- O teste passa pelo caminho completo da app (estudo → caso → deck → code_aster → leitura) e confere também o último instante do histórico e, se existir, um ponto a meio (400 s < t < 600 s, tolerância 3 %). Correu 102 instantes em cerca de 100 s.
- Testes: `tests/aster-solver.test.ts` («code_aster: fluência de Norton…», salta sem `CAD_ASTER`/`CAD_GMSH`), `tests/aster.test.ts` (deck `LEMAITRE`) e `tests/creep.test.ts` (matriz de capacidades).
- Não verificado / fora: fluência com tempo (m ≠ 0), com temperatura, com plasticidade, com grandes deslocamentos, em cascas e vigas, com contacto e com vários passos de carga (tudo bloqueado ou não oferecido); dano no code_aster (secção seguinte).

## Início de rotura (code_aster)

**O que mudou.** Na estática de sólidos com um só corpo, o code_aster passa a calcular o dano do critério de rotura do material, depois da análise e sem acoplamento (como o «damage initiation» do Abaqus): não há erosão nem amolecimento, D ≥ 1 marca só onde a rotura começaria. Critérios dúcteis (Johnson-Cook, tabela εf(η), biquadrático): D = Σ Δεp/εf(η) nos nós, com η = σm/σeq em cada instante; precisam de plasticidade e não correm com fluência (o V1 das variáveis internas seria a deformação viscosa). Johnson-Cook usa D1–D3; D4 (taxa) e D5 (temperatura) são ignorados com aviso. Tensão máxima: D = máximo no histórico de σ1/σmax, também sem plasticidade. Hashin e Puck continuam só guardados. O resultado ganha o campo «Dano (início de rotura)», a métrica «Dano máx.» (com «— início de rotura» quando D ≥ 1) e uma linha nas hipóteses. A verificação do modelo explica, por critério, quando o code_aster o calcula e remete para o OpenRadioss quem quiser retirar elementos.

**Caso.** Gmsh 4.15.2 e code_aster 18.1.11 locais, 2026-12-30.

| Caso | Grandeza | MEF | Referência | Erro | Tolerância |
|---|---|---|---|---|---|
| Barra 100 mm no GALCAD (tetraedros quadráticos de 5 mm, simetria em 3 faces, ux = 3 mm na ponta em 6 incrementos, S235 com plasticidade), Johnson-Cook D1 = 0,01, D2 = 0,02, D3 = −1 | D nó a nó | máx. 1,1572 | εp/εf(1/3), com εf(1/3) = 0,02433 e εp máx. = 0,02816 → 1,1572 | 1,3·10⁻⁷ (absoluto, pior nó) | 2 % de D máx. |

- Em tração uniaxial η = 1/3 em toda a barra, por isso D tem de ser εp/εf(1/3) em cada nó; εf foi escolhido baixo para D passar 1 e o resumo marcar o início de rotura. O teste também confere o aviso do caso.
- Testes: `tests/aster-solver.test.ts` («code_aster: dano Johnson-Cook…», salta sem `CAD_ASTER`/`CAD_GMSH`), `tests/aster.test.ts` (εf de cada critério, σ1, acumulação do dano, quando o dano é calculado e os avisos) e `tests/plasticity.test.ts` (verificação do modelo).
- Não verificado com o solver real: tabela εf(η), biquadrático e tensão máxima (só testes unitários); estados com η a variar (corte, entalhes). Fora: dano em cascas, montagens, modal e outras análises, com fluência; dano acoplado ou com erosão no code_aster.

## Ajuste hiperelástico a ensaios

**O que mudou.** O editor de modelos do material ganha «Ajustar a ensaio». Coladas uma ou mais curvas de extensão nominal–tensão nominal (uniaxial, equibiaxial, corte puro), o GALCAD ajusta neo-Hooke, Mooney-Rivlin, Yeoh ou Ogden N = 1–3, admitindo incompressibilidade, e escreve os coeficientes na tabela do modelo; os D mantêm-se. Os modelos lineares nos coeficientes usam mínimos quadrados. No Ogden procuram-se os αᵢ (Nelder-Mead, vários arranques) e, para cada conjunto, os μᵢ por mínimos quadrados com μᵢαᵢ ≥ 0. Mostra o erro RMS, o μ₀ inicial e a estabilidade de Drucker (λ de 0,1 a 10 nos três modos), com aviso quando a instabilidade cai dentro da gama dos ensaios.

**Verificação (analítica, sem solver).** As curvas são geradas pelos próprios modelos, com coeficientes conhecidos, e o ajuste tem de os recuperar. Teste: `tests/hyper-fit.test.ts`.

| Caso | Resultado | Tolerância |
|---|---|---|
| Mooney-Rivlin (C10 = 0,3, C01 = 0,05) uniaxial até λ = 3 | C10, C01 e μ₀ = 0,7 recuperados | 10⁻⁸ |
| Idem, só equibiaxial + corte puro | C10, C01 recuperados | 10⁻⁸ |
| Idem, uniaxial com ruído de ±1 % | C10 a < 3 %, C01 a < 10 %, erro máximo < 3 % | — |
| neo-Hooke (C10 = 0,4); Yeoh (0,5; −0,01; 0,0005) uniaxial + equibiaxial | coeficientes recuperados | 10⁻⁸; 10⁻⁶ |
| Ogden N = 1 (μ = 0,6, α = 2,5) | μ e α recuperados | 10⁻⁴ |
| Ogden de 3 termos tipo Treloar, três ensaios | N = 3: RMS relativo < 10⁻⁶; N = 2: < 5 %; μᵢαᵢ ≥ 0 | — |
| Mooney-Rivlin C10 = 0,1, C01 = −0,08 | instável em compressão (Drucker), assinalado dentro da gama | — |

- Também se testa a leitura das curvas coladas: vírgula decimal, tabulação, `;`, cabeçalho, comentários e linhas com erro.
- Não verificado: os coeficientes ajustados não foram corridos no ccx contra os pontos do ensaio (a resposta do ccx a coeficientes dados está verificada na secção «Leis de material avançadas»); dados de ensaio reais (só curvas sintéticas); ajuste com compressibilidade (D) e Arruda-Boyce, polinomial e Marlow (não oferecidos).

## Propriedades de contacto por par (Gmsh + CalculiX)

**O que mudou.** O contacto passa a ter propriedades com nome, reutilizáveis, ao estilo do Abaqus: comportamento normal linear (K), «rígido» (é a mesma penalidade linear com K alto, não o HARD verdadeiro, que o ccx 2.23 converte em linear), exponencial (c0, p0) e tabelado (pressão–penetração); tangencial sem atrito, com atrito (μ e rigidez de aderência) ou rugoso (μ = 1000, porque o ccx ignora o ROUGH). O colado é sempre `*TIE`. Cada par escolhe a propriedade, troca mestra/escrava, face a face ou nó a face, SMALL SLIDING (só nó a face; o ccx ignora-o face a face), ADJUST e CLEARANCE (só face a face: o ccx 2.23 ignora-o nó a face em silêncio, por isso não se escreve e o solver avisa). O contacto global antigo gera o mesmo deck de antes.

**Caso.** Bloco de base 40 × 40 × 10 mm encastrado na face de baixo; bloco 20 × 20 × 10 mm por cima (face a face com a base), com pressão p = 10 MPa na face de cima e ux = uy = 0 nessa face. Propriedade com penalidade linear K = 100 MPa/mm, sem atrito. A mola de contacto em série com os blocos acrescenta uma interpenetração p/K = 0,1 mm ao deslocamento do colado. Malha de 4 mm, ordem 1. Gmsh 4.15.2 e ccx 2.23 locais, 2026-12-25 (`tests/sim-assembly.test.ts`, «penalidade linear»).

| Caso | uz no topo − uz colado (mm) | vs p/K = 0,1 | Tolerância do teste |
|---|---|---|---|
| Colado (`*TIE`), referência | uz = −6,373e-4 | — | — |
| Linear, face a face | 0,100054 | +0,05 % | ±2 % |
| Tabelada (0;0)–(1000;10), face a face | 0,100054 | +0,05 % | ±2 % |
| Linear, nó a face | 0,125786 | +25,8 % | ±30 % |
| Linear, face a face, CLEARANCE 0,05 (faces a tocar) | 0,150054 | folga + p/K = 0,15: +0,04 % | ±2 % |

Ensaios à parte com dois cubos C3D8 de 1 mm e o ccx diretamente: linear K = 1e4, penetração analítica 0,04 → face a face 0,03995, nó a face 0,04024; tabelada nó a face −4,3407e-2 contra face a face −4,3412e-2; exponencial nó a face −1,8502e-2.

- Com CLEARANCE 0,05 nó a face o ccx dá os mesmos 0,125786 de sem folga (escrava em faces ou em nós): ignora o `*CLEARANCE`. Por isso o diálogo desliga a folga imposta nó a face e o solver avisa e não a escreve.
- Nó a face dá +26 % com tetraedros lineares, o mesmo com ordem 2 e +19 % com mestra e escrava trocadas: o ccx reparte a área pelos nós escravos de forma aproximada. O teste só exige a ordem de grandeza. Para ler a pressão de contacto, usar face a face.
- Não verificado: exponencial face a face (o ccx 2.23 termina com rc = 201 no caso dos cubos, e o diálogo avisa); valor da força de atrito com a rigidez de aderência escolhida; ADJUST só comparado com o caso em contacto (nó a face −4,3725e-2, face a face −4,3430e-2, contra −4,3707e-2).
- Fora do CalculiX 2.23 e não oferecidos: MORTAR (fica pendurado), LINEAR MORTAR e PRESSURE-OVERCLOSURE=TIED (rc = 201), contacto geral (`*CONTACT INCLUSIONS`), amortecimento/estabilização, coesão e dano.

## Pares de contacto manuais (Gmsh + CalculiX)

**O que mudou.** Além dos pares detetados, o estudo aceita pares escolhidos à mão, como o `*CONTACT PAIR`/`*TIE` do Abaqus. Cada lado pode ser faces, um corpo inteiro, um conjunto (de faces ou de corpos) ou nós. Os nós vêm de faces, arestas e/ou um conjunto e são escritos como `*SURFACE, TYPE=NODE`. Os nós só servem de escravo: o ccx 2.23 recusa mestre de nós e escravo de nós face a face (rc = 201), por isso um escravo de nós força nó a face. Cada par manual tem as mesmas afinações dos detetados (propriedade, formulação, SMALL SLIDING, ADJUST, CLEARANCE só face a face). Os pares manuais continuam com «Sem ligação» e quando se volta a detetar. Um par incompleto, ou com uma face nos dois lados, fica de fora com aviso.

**Caso.** O mesmo bloco premido da secção anterior (base 40 × 40 × 10 encastrada; bloco 20 × 20 × 10 por cima; p = 10 MPa; K = 100 MPa/mm; malha 4 mm, ordem 1), agora com «Sem ligação» e um só par definido à mão. A referência analítica é a mesma: interpenetração p/K = 0,1 mm a somar ao colado. Gmsh 4.15.2 e ccx 2.23 locais, 2026-12-25 (`tests/sim-assembly.test.ts`, «pares manuais»).

| Par manual | uz no topo − uz colado (mm) | vs analítico | Tolerância do teste |
|---|---|---|---|
| Colado (`*TIE`), escravo de nós (faces do bloco) | uz = −6,3728e-4, igual ao colado detetado | 0 % | ±2 % |
| Linear, face a face, faces | 0,100054 | p/K = 0,1: +0,05 % | ±2 % |
| Linear, nó a face, escravo de nós | 0,101258 | p/K = 0,1: +1,3 % | ±5 % |
| Linear, face a face, CLEARANCE 0,05 | 0,150054 | folga + p/K = 0,15: +0,04 % | ±2 % |

- O escravo de nós (um nó por ponto) dá +1,3 %. O par detetado nó a face, com escravo em faces, dá +26 % (secção anterior): com escravo em faces o ccx reparte a área pelos nós de forma aproximada.
- Sem CalculiX: faces, corpo, conjunto de faces, conjunto de corpos e nós (faces + aresta + conjunto) chegam ao caso e ao deck (`TYPE=NODE`, um nó por linha). Ficam de fora com aviso: conjunto de arestas como superfície, mestre de nós, escravo de nós face a face, lado vazio e face partilhada. CLEARANCE nó a face não é escrito.
- Não verificado: par manual entre corpos sem faces coincidentes (só se verificou que o deck é gerado); escravo de nós a partir de arestas com o solver (só o deck); atrito num par manual.
- Fora do CalculiX 2.23 e não oferecidos (dito na interface): contacto geral, mortar, amortecimento/estabilização, coesivo/dano.

## Rotura, dano e impacto (OpenRadioss)

Verificado com o OpenRadioss real (instalação local na máquina de desenvolvimento; na CI corre no teste do instalador Windows). Barra de aço 10×10×40 mm, malha hex8 de 189 nós e 80 elementos, 1 ms, unidades kg–mm–ms. Os testes reais saltam sem `CAD_RADIOSS_DIR` e gmsh. Testes: `tests/radioss.test.ts` (deck com rotura, salta sem gmsh; leitura de listagem e de T01), `tests/material-models.test.ts` (validação dos critérios, o CalculiX não os exporta) e `tests/plasticity.test.ts` (verificação do modelo).

| O que o teste confirma | Como |
|---|---|
| Johnson-Cook → `/FAIL/JOHNSON`, εf(η) → `/FAIL/TAB1` + `/FUNCT`, biquadrático → `/FAIL/BIQUAD`, tensão máxima → `/FAIL/TBUTCHER` (σ em GPa) | cartões no deck, ligados ao `/MAT/PLAS_*` certo; Hashin/Puck só guardados com aviso |
| Erosão, dano crítico e amolecimento, lc | campos do cartão; sem plasticidade avisa que nunca rompe |
| Impacto com contacto → `/INTER/TYPE7` (em vez do TYPE24); escala de massa → `/DT/NODA/CST/0` | deck |
| Balanço de energia sempre pedido (`/TFILE/4`); sem `/ANIM/ELEM/FAIL` (o Engine instalado recusa-o, ID 73) | deck |
| Johnson-Cook com C > 0 liga o filtro da taxa (Fsmooth = 1, Fcut = 10/ms); sem ele o starter termina «WITH WARNING» (ID 1220) | deck; o runner aceita essa terminação com 0 erros e passa os avisos ao utilizador |
| Δt crítico, massa acrescentada e erro de energia lidos de `*_0001.out` | listagem sintética no formato da fonte do OpenRadioss |
| Energias interna, cinética, hourglass, contacto e externa lidas do T01 (`th_to_csv`) | CSV sintético; o formato do CSV foi tirado da fonte, não de um ficheiro real |
| Avisos: hourglass > 10 % da interna, erro de energia > 5 %, massa acrescentada > 5 %; elemento fora de [0,5; 2]·lc | limiares nos testes |

- Casos reais (barra puxada a 1 m/s durante 1 ms, ε ≈ 1 %):
  - Johnson-Cook, taxa: σ(C = 0) = 375,4 MPa, σ(C = 0,1) = 467,9 MPa, razão 1,246; teoria 1 + 0,1·ln 10 = 1,230 (1,3 %). Aceita razão em [1,1; 1,4].
  - Rotura `/FAIL/JOHNSON` com erosão, εf = 0,003: PEEQ máxima 0,302 % (sem rotura ≈ 1 %) e deslocamento máximo 2,35 mm, acima do 1 mm imposto (um pedaço solto). Aceita PEEQ em (0,25 %; 0,5 %) e umax > 1,5 mm. Erro de energia 3,9 %.
  - Escala de massa: massa acrescentada 0,0772 kg (49,6 % de 0,1558 kg), Δt = 1,000·10⁻⁶ s imposto, erro de energia 0,0 %, ponta 1,0000 mm. Aceita massa acrescentada > 1 % e o aviso.
  - Impacto com contacto `/INTER/TYPE7` (`tests/sim-assembly.test.ts`): o contacto começa ≈ 1,6 ms; topo da base a −0,687 mm no fim, aceita (−1,05; −0,1) mm.
- Tolerâncias: os testes de deck comparam texto e números lidos (igualdade ou erro relativo ≤ 10⁻⁹); os reais as faixas acima.
- Não verificado: energia de hourglass e de contacto do T01 com um ficheiro real (a instalação local não tem `th_to_csv`; o leitor só foi testado com CSV sintético); `/FAIL/TAB1`, `/FAIL/BIQUAD` e `/FAIL/TBUTCHER` só no deck, não com o solver; nenhum caso de impacto de referência publicado (ex.: barra de Taylor, perfuração de placa); a regularização é só um aviso, não corrige εf; o CalculiX não tem dano nem eliminação de elementos (a rotura é ignorada com aviso); o code_aster só calcula o início de rotura, sem erosão (ver «Início de rotura (code_aster)»).

### Espuma tabelada (LAW70, `/MAT/FOAM_TAB`)

- Deck (`tests/radioss.test.ts`): a curva de compressão vai para `/FUNCT/300+k` em GPa; E0, ν, Emax (o maior declive da curva, pelo menos E0) e εmax (o último ponto) para o cartão; Iflag 4, Shape 1, Hys = 1 − histerese. O CalculiX e o code_aster ignoram a espuma e avisam.
- Caso real: cubo 10×10×10 mm, 64 hex8, ν = 0, face x = 0 encastrada, face x = 10 empurrada em −x a 0,1 m/s (sem deslocamento lateral nas duas faces) durante 40 ms (ε ≈ 0,41, no patamar da curva 0,05→0,5 com σ 0,10→0,15 MPa).
  - Tensão de von Mises máxima 0,140 MPa; a curva dá 0,140 MPa nesse ε. Elástico com E0 daria ≈ 0,82 MPa. Aceita ±5 % da curva interpolada.
  - Ponta −4,10 mm (aceita −4 mm ± 3 %). Energia cinética ≈ 10⁻⁷ J, interna = trabalho externo ≈ 0,039 J aos 36 ms (estimativa à mão pela curva ≈ 0,045 J até ε 0,36; conferência grosseira).
  - Porque um cubo: a barra 100×10×10 encurva (carga de Euler ≈ 0,066 MPa, abaixo do patamar) e a resposta deixa de ser a da curva.
- Não verificado: descarga e histerese (o mapeamento para Hys só foi lido da documentação), a densificação para lá de ε 0,5, o lado da tração (Itens 0) e os critérios de rotura com a LAW70 (só a tensão máxima é escrita; os outros avisam).

## Erro estimado e refinamento adaptativo (ZZ, Gmsh + CalculiX)

**O que mudou.** Com `adaptive` no pedido ao runner (ou `--adaptive <alvo>` na linha de comandos), o estudo estático corre em níveis: em cada nível estima o erro em energia pelo método de Zienkiewicz e Zhu (IJNME 24 (1987) 337–357), escreve uma malha de fundo do Gmsh (`bgm.pos`, `Background Mesh View[0]`) com o tamanho novo por nó e volta a malhar. σ* é a tensão nodal média do ccx interpolada pelas funções de forma; σh = D·B·u nos pontos de Gauss; η = √(‖e‖² / (‖u‖² + ‖e‖²)). O tamanho novo de cada elemento é h·ξ^(−1/p), com ξ = ‖e‖ₑ / ē e ē = alvo·√(‖u‖² + ‖e‖²)/√n, limitado a [0,2; 2]·h e a [tamanho mínimo; tamanho global]. O resumo mostra η e o número de elementos por nível.

**Testes sem solver** (`tests/zz.test.ts`):

| Verificação | Resultado | Tolerância |
|---|---|---|
| Funções de forma tet4, tet10, hex8: ΣN = 1, ΣdN = 0, Σw = 1/6 (tet) ou 8 (hex) | cumpre | 10⁻¹² |
| Produto σ:C⁻¹:σ (o dobro da densidade de energia): tração σ²/E, corte τ²/G | cumpre | 10⁻¹² relativo |
| Campo exato (tração uniforme, σ nodal = σ de Gauss) em hex8, tet4, tet10 | η < 10⁻⁹, volume certo | 10⁻⁹ |
| Campo perturbado (σxx nodal = Eε(1 + 0,5x)) | 0,01 < η < 1 e h novo < h, dentro de [0,2h; tamanho mínimo] | — |
| Sem DISP/STRESS ou elemento invertido | erro com mensagem | — |

**Caso real** (consola 100 × 10 × 10 mm, aço, encastrada em x = 0, 100 N em −z na ponta, tet10, malha inicial 5 mm, alvo 1 %, até 3 níveis):

| Nível | Elementos | η |
|---|---|---|
| 1 | 434 | 2,80 % |
| 2 | 2100 | 1,13 % |
| 3 | 3850 | 0,86 % |

O teste aceita ≥ 2 níveis e η final < η inicial.

- Elegível: só CalculiX, estática, material linear isotrópico sem leis avançadas, sólidos (sem cascas nem laminados), sem cargas térmicas; hexaedros só por subdivisão e, em hex8, com integração completa (C3D8). Fora disto o runner recusa com a razão.
- Paragem: η ≤ alvo; a malha prevista passa `maxCells` (1,5·10⁶ por defeito); η não desce pelo menos 2 % (η ≥ 0,98 do nível anterior); ou o número de níveis (2 a 6, 4 por defeito). Se o alvo não for atingido, o resumo avisa.
- Escolhas nossas, sem fonte: o limite [0,2; 2] da razão de tamanhos e o critério de estagnação de 0,98.
- Limitações: a malha de fundo só refina abaixo dos tamanhos pedidos (o Gmsh usa o menor de todos os tamanhos); η de paragem é o da malha atual (não é um limite superior garantido); corpos colados com materiais diferentes misturam tensões nos nós médios; quadratura de 4 pontos em tet, 2×2×2 em hex8 e 3×3×3 em hex20.
- Não verificado: convergência contra uma solução analítica com singularidade (só a descida de η na consola); hex20 com o solver (só as funções de forma da tabela); montagens com vários corpos.

## Fadiga (S-N, ε-N, tensão média)

**O que mudou.** Um material pode trazer dados de fadiga (`fatigue`: Su, curva S-N com a razão R em que foi medida, parâmetros ε-N) e um estudo estático pode pedir fadiga (`fatigue` no caso: método, tensão equivalente, carregamento [mín., máx.] como múltiplos da carga do passo, correção de tensão média, ciclos de projeto). O resultado ganha três campos por nó — vida (log₁₀ ciclos), dano de Miner e FS à fadiga — e as linhas correspondentes no resumo e nas métricas.

Fontes: Basquin (1910) para σa = σ'f(2N)ᵇ; Coffin (1954) e Manson (1954) para a parcela plástica; Morrow (1968) e Smith, Watson e Topper (1970) para a tensão média em ε-N; Neuber (1961) para passar de tensão elástica a deformação local; Miner (1945) para o dano; Goodman, Gerber, Soderberg e o FS à fadiga segundo Shigley, cap. 6; Dowling, *Mechanical Behavior of Materials*, cap. 9 e 14, para a conversão de R e a tensão equivalente com sinal.

**Testes sem solver** (`tests/fatigue.test.ts`):

| Verificação | Resultado | Tolerância |
|---|---|---|
| Tensões principais: diagonal, estado plano e tensor rodado R·D·Rᵀ | valores de D recuperados | 10⁻⁹ relativo |
| Tensão equivalente: principal de maior módulo e von Mises com o sinal dessa principal | cumpre | 10⁻⁶ relativo |
| Ciclo e correções de tensão média (Goodman, Gerber, Soderberg, SWT) | fórmulas fechadas | 10⁻⁶ relativo |
| Curva S-N: interpolação log-log, acima do primeiro ponto, abaixo do último (vida infinita), conversão de R = 0 para R = −1, Basquin | cumpre | 10⁻⁶ a 10⁻⁹ relativo |
| ε-N: a deformação de Neuber, Morrow e SWT satisfazem as próprias equações no N devolvido | resíduo | 10⁻⁹ (Neuber), 10⁻⁶ (Morrow, SWT) relativo |
| FS Goodman = 1/(σa/Se + σm/Su) e FS Gerber (Shigley cap. 6); σeq negativa; teto de 10 | cumpre | 10⁻⁶ relativo |
| Dano de Miner = ciclos/N, 0 com vida infinita | cumpre | 10⁻¹² relativo |
| Dados e opções inválidos | erro com mensagem | — |
| Material com fadiga: guarda, lê, valida; fadiga inválida sai e o material fica | cumpre | — |
| Resultado FEM (tet10, σxx = 200 MPa, carga [−1, 1], Goodman, 10⁶ ciclos, S-N [10³ 300; 10⁶ 160; 10⁷ 160]) | N = 10^(3 + 3·log(300/200)/log(300/160)), dano 10⁶/N, FS 0,8 | 10⁻⁶ relativo |
| Estudo com fadiga e material sem dados | resumo "Fadiga: não calculada — sem dados de fadiga", sem campos | — |

- Elegível: estática linear (CalculiX), STRESS com 6 componentes, sem plasticidade. Com plasticidade o resumo diz que não foi calculada.
- Escolhas nossas, sem fonte: média de compressão ignorada (do lado da segurança) exceto em SWT, que usa σmax; o FS é o fator sobre a carga que leva a vida aos ciclos de projeto, calculado a partir da σeq crítica de cada material e limitado a 10; num nó partilhado por vários corpos conta o pior; vida infinita = 10⁹ ciclos por defeito; vida mínima reportada = 1 ciclo.
- Limitações: abaixo do último ponto da curva S-N a vida é infinita — para alumínio, que não tem limite de fadiga, a curva tem de ir até aos ciclos de projeto; só carregamento de amplitude constante proporcional à carga do passo; sem fatores de superfície, tamanho ou entalhe além do `strengthFactor` global.
- Não verificado: uma corrida real do CalculiX com fadiga (o teste usa um resultado sintético); carregamento de amplitude variável ou contagem rainflow.

**Ligação à interface** (`tests/fatigue-study.test.ts`, `tests/workflow.test.ts`, `tests/material-library-crud.test.ts`): o tipo de estudo "Fadiga" é uma estática linear com `fatigue`; escolhê-lo com code_aster passa a CalculiX e mudar para outro tipo limpa a fadiga. O caso só leva a fadiga em estática linear com CalculiX: outro solver ou opções inválidas dão erro «Fadiga: …», material sem dados dá só aviso, e plasticidade ou análise não estática não levam fadiga. O editor de materiais grava e relê Su, S-N (com R) e ε-N, cada bloco com a sua fonte, e copiar um material da biblioteca mantém as notas de fadiga. Sem dados novos de fadiga nos materiais de origem: o utilizador preenche-os com fonte.

## O que falta para "uso profissional"

- Casca e filetes em peças reais (ver a secção anterior).
- Montagens com milhares de componentes ligados por mates: o solver por blocos resolve 1000 peças em cadeia em ~20 s e 1024 em grelha em ~3 s, mas não é interativo a essa escala; falta resolver só o subconjunto afetado por cada alteração.
