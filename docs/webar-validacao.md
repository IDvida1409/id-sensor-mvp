# IDvida — módulo Realidade Aumentada

## Estado da prova de conceito

Implementação integrada ao painel de testes, em `/ar`. Ainda **não aprovada em ambiente físico**: testes de software não comprovam precisão, deriva, funcionamento da câmera real ou estabilidade em dois celulares. Não foram usados vídeos, câmeras falsas ou cenários 3D como substitutos da experiência entregue.

O botão **Realidade Aumentada** no painel abre a administração. O módulo abre diretamente, sem pedir usuário ou senha. Um identificador privado de navegador permite criar e gerenciar os próprios ambientes de teste, sem liberar edição ou exclusão dos ambientes de outras pessoas. Sessões master já existentes continuam aceitas. A consulta pelo QR da sala é pública e somente de leitura. Cada ambiente criado começa sem posições: elas devem ser cadastradas com a câmera no local real.

## Análise do projeto e decisão técnica

O projeto usa Node.js 24, servidor HTTP próprio com rotas em `backend/src/app.js`, painel HTML/CSS/JavaScript e o banco existente: SQLite local ou PostgreSQL pelo adaptador síncrono. A API `/devices` já produz os cards de monitoramento, incluindo a demonstração de troca de sensor e estabilização. O novo módulo chama a mesma função `buildDeviceCardWithTelemetry`; não cria outra fonte de temperaturas.

Foi acrescentada somente a dependência MIT Three.js **0.187.0**, com versão e integridade fixadas no lockfile. Seus dois módulos JavaScript são servidos localmente, sob demanda, por `/ar/vendor/`. Não há conta comercial, processamento visual no servidor, transmissão de vídeo nem mudança de serviço/plano no Render.

| Tecnologia | Avaliação para esta POC |
| --- | --- |
| WebXR `immersive-ar` | Escolhido: posição e orientação 6DoF pela implementação real do navegador/aparelho, com câmera composta pelo sistema. |
| Three.js | Renderiza planos texturizados em coordenadas 3D, perspectiva, tamanho físico, recorte pelo campo de visão e seleção por raios XR. Não fornece SLAM sozinho. |
| World tracking / SLAM visual-inercial | Fornecido pelo runtime WebXR/ARCore. O aplicativo não implementa nem simula SLAM em JavaScript. |
| Hit test | Obrigatório para selecionar pontos sobre superfícies físicas detectadas. A mira não aceita coordenadas fixas da tela como posições de equipamentos. |
| XR anchors | Opcionais e apenas da sessão. Quando disponíveis, uma âncora acompanha a referência do conjunto. Falha no suporte não é tratada como persistência de âncoras entre sessões. |
| Relocalização entre sessões | Recalibração manual real nos três pontos da única etiqueta fixa da sala. Recupera a transformação rígida entre a referência física e o novo espaço WebXR. |
| Reconhecimento de imagens / QR / OpenCV.js | QR abre o endereço da sala. Não se presume que ler um QR forneça pose 6DoF. OpenCV/PnP isolado acompanha o marcador enquanto visível, mas não resolve sozinho o world tracking após ele sair do enquadramento. Não foi acrescentado. |
| Mapas persistentes / cloud anchors | Não usados. Salvar `XRReferenceSpace` ou coordenadas de uma sessão não basta para outra. Um mapa SLAM exportável não é fornecido por esta implementação. |
| WebAR comercial ou SLAM WASM próprio | Possíveis alternativas para cobertura de plataformas adicionais, com custo, licença, processamento e testes específicos; não são dependências desta primeira versão. |

Referências verificadas em 30/11/2026:

- [Google: AR real com WebXR, Android/ARCore e hit tests](https://web.dev/codelabs/ar-with-webxr).
- [Especificação WebXR](https://www.w3.org/TR/webxr/).
- [Especificação de hit tests](https://immersive-web.github.io/hit-test/).
- [Three.js WebXRManager](https://threejs.org/docs/pages/WebXRManager.html).
- [Apple: limitações de `immersive-ar` no Safari iOS/visionOS](https://developer.apple.com/forums/thread/756850). A resposta da Apple é histórica; o suporte efetivo é verificado em tempo de execução, sem depender de detecção pelo nome do navegador.

### Compatibilidade

Plataforma inicial: **Chrome em Android compatível com ARCore**, Google Play Services for AR disponível, HTTPS e WebGL 2. O sistema pede `immersive-ar` com `local`, `hit-test` e `dom-overlay` obrigatórios. `isSessionSupported()` sozinho não garante as demais capacidades: a solicitação real verifica-as ao iniciar e apresenta erro se faltar algum recurso.

Safari no iPhone/iPad **não é plataforma validada/suportada para esta entrega**. Não foi criado fallback que mostre dados imóveis sobre uma câmera. Um aparelho incompatível recebe explicação e não inicia AR. Adicionar suporte iOS exige avaliar uma implementação de world tracking efetiva e validá-la; Quick Look de um modelo isolado não atende ao conjunto de requisitos.

## Referência física e recuperação espacial

Cada sala tem uma única etiqueta, 400 × 260 mm, impressa em A3 paisagem a **100%**. Ela contém o QR e três centros de referência: **A–B = 300 mm**, **A–C = 200 mm**, ângulo reto em A. O QR segue o desenho pontilhado integrado do projeto. PNG, SVG e impressão preservam uma única URL: `/ar/ambiente/{id}`.

Fixe a etiqueta plana no piso ou em uma base horizontal rígida na entrada. Não pode ser aplicada verticalmente nesta versão. Confira as distâncias com régua; o PNG pode ser redimensionado por aplicativos de impressão, portanto prefira o botão **Imprimir** em A3 e escala 100%. Não use “ajustar à página”. A etiqueta ocupa uma área maior justamente para permitir uma referência física mensurável.

Em cada sessão, o operador aponta a mira central sucessivamente para os centros A, B e C e confirma. O sistema usa os hit tests reais para medir esses pontos no novo espaço WebXR, confere dimensões, horizontalidade, perpendicularidade e ordem, e constrói uma base com X na direção A→B, Y vertical e Z na direção de C. A mira exige pelo menos 800 ms e 12 amostras sem deslocamento superior a 12 mm antes de permitir confirmação. Esses limites são heurísticas iniciais a validar no aparelho, não garantia metrológica.

As tolerâncias iniciais são 25 mm nas duas distâncias, 20 mm de diferença de altura e cosseno de perpendicularidade até 0,15. Mesmo dentro dessas tolerâncias pode haver erro angular que aumenta com a distância. A aprovação deve medir o erro real nos três equipamentos; ambientes maiores ou equipamentos muito próximos podem exigir uma referência maior ou outro método de registro. Não presumir precisão centimétrica.

No banco ficam **coordenadas relativas à etiqueta**, orientação, deslocamento do card, identificador da referência, equipamento, sensor e datas. As coordenadas temporárias do mundo XR não são reutilizadas em outro aparelho. A referência física é refeita antes de mostrar qualquer card. Depois disso, o runtime continua acompanhando o ambiente mesmo sem ver a etiqueta.

Mover a etiqueta ou o equipamento invalida o mapeamento físico. A POC não reconhece automaticamente essa mudança. Exige editar o mapeamento. Também não exporta uma reconstrução da sala nem faz reconhecimento visual para distinguir geladeiras idênticas; usa a posição registrada e o sensor vinculado.

## Operação e validação no local

1. No celular Android que será usado para mapear, abra `/ar` e crie nome, unidade, setor e descrição do ambiente. O identificador é gerado automaticamente.
2. Clique em **Gerar QR Code**, imprima a etiqueta, meça A–B/A–C e fixe-a horizontalmente. O mesmo QR será usado para mapear e consultar. Não criar códigos nos equipamentos.
3. No Android, abra a administração do módulo, escolha **Mapear ambiente**, clique em **Iniciar realidade aumentada** e autorize o acesso. Movimente lentamente a câmera para detectar superfícies. Boa iluminação, referências visuais e superfícies sem reflexo ajudam o runtime.
4. Confirme A, B e C. Se a geometria não for aceita, confira a escala de impressão, a superfície horizontal e o ponto exato da mira; recomece a calibração. Não salve pontos aproximados escolhidos no ar.
5. Aponte frontalmente para a posição física desejada em um equipamento. Selecione seu sensor do painel. O círculo deve estar sobre a superfície detectada. Ajuste a direção frontal em graus e os deslocamentos vertical e frontal do card. Clique em **Adicionar equipamento**. O plano virtual de prévia fica nessa posição 3D.
6. Repita para pelo menos **três equipamentos físicos diferentes**, conferindo seus sensores. Um sensor só ocupa uma posição por ambiente. Para editar, selecione novamente o equipamento e use **Reposicionar equipamento**. Para excluir um vínculo, use **Remover selecionado**.
7. Salve o mapeamento, saia da AR e feche completamente a aba/navegador. Não aprovar apenas porque funcionou na mesma sessão de cadastro.
8. Abra a câmera convencional, escaneie o único QR e entre novamente. Autorize AR e confirme A/B/C. Confira os três cards, agora recuperados do banco.
9. Compare nome, sensor e temperatura de cada card com o painel. Movimente lateralmente, aproxime/afaste e gire a câmera. Tire a etiqueta do enquadramento e continue por pelo menos dois minutos. Os planos devem manter posição, orientação e escala no espaço, desaparecer fora do enquadramento e reaparecer no lugar correto.
10. Toque nos planos para expandir. O conteúdo expandido permanece no plano do equipamento; o controle inferior apenas seleciona histórico, dados técnicos, certificado, manutenção ou componentes. Histórico/leituras vêm do painel de testes. Manutenção e componentes são explicitamente fictícios. O PDF usa o certificado existente da demonstração. Abrir o PDF encerra AR; ao retornar, recalibre.
11. Interrompa a sessão, coloque o navegador em segundo plano e teste perda de pose/âncora em local com poucas referências. Os cards devem desaparecer e exigir nova calibração. Uma alteração da referência XR também invalida a calibração. Dados do servidor sem atualização por mais de 30 s são ocultados.
12. Repita a abertura e calibração em **outro Android compatível**. Confira a posição de todos os equipamentos. Só então registrar os critérios físicos como aprovados.
13. Amplie gradualmente para dez equipamentos e meça fluidez, tempo de atualização, aquecimento e deriva. Não extrapolar o resultado de três para uma sala inteira sem medir.

### Registro de aprovação

Preencher uma linha por execução, mantendo pendente até medir no local:

| Critério | Resultado atual |
| --- | --- |
| Administração sem login, persistência e conflitos de revisão | Verificados automaticamente com banco temporário |
| Registro matemático em duas referências com translação e rotação diferentes | Verificado automaticamente com coordenadas de teste |
| QR único legível, PNG e acesso ao ambiente | Verificados automaticamente |
| Leituras de três sensores iguais à API do painel | Verificadas automaticamente com dados do painel de testes |
| Câmera e hit tests em aparelho real | **Pendente de teste físico** |
| Três equipamentos reais corretamente posicionados | **Pendente de teste físico** |
| Persistência após fechar navegador e recalibração física | **Pendente de teste físico** |
| Continuidade com etiqueta fora do campo de visão | **Pendente de teste físico** |
| Estabilidade ao mover lateralmente/aproximar/afastar | **Pendente de teste físico** |
| Perda/retomada real de tracking e segunda plataforma móvel compatível | **Pendente de teste físico** |

Registrar: modelo do aparelho, Android, versão Chrome, data, iluminação, três equipamentos/sensores, distância à referência, erro observado em centímetros em cada equipamento, duração da experiência, perda de tracking e vídeo/fotos de evidência. Deslocamentos que possam associar um card ao equipamento vizinho reprovam o teste.

## Proteções e limites de rastreamento

Sem pose, com posição emulada, sessão não visível, perda da âncora opcional ou reset do espaço XR, a calibração é invalidada. Voltar a ter pose **não** basta: exige A/B/C novamente. O navegador não fornece uma estimativa universal da confiança do SLAM nem garantia de identificação física. Deriva que continue retornando uma pose pode não ser detectada automaticamente. Se houver deslocamento visível, use **Recalibrar sala**; isso precisa ser avaliado nos testes de estabilidade.

Não há oclusão por equipamentos reais nesta versão: um plano 3D pode aparecer através de um obstáculo. O plano tem frente definida e recorte pelo campo de visão, mas não reconhece paredes/geladeiras como máscaras de oclusão. Essa limitação deve ser avaliada no layout da sala; não é uma prova de identificação por imagem.

Se o sensor vinculado ao equipamento mudar pelo fluxo existente de troca, a API de AR marca o vínculo como indisponível e oculta esse card até o responsável revisar e salvar o mapeamento. Edições concorrentes usam revisão otimista e retornam 409 em vez de sobrescrever alterações de outro administrador.

## Estrutura e testes

- `backend/src/services/spatialAr.js`: tabela adicional `ar_environments`, validação, referência fixa e revisões.
- `backend/src/spatialArRoutes.js`: CRUD administrativo, consulta, leituras selecionadas e etiqueta.
- `painel-original/ar/`: administração, experiência WebXR, registro geométrico, planos 3D e controles.
- `painel-original/ar-launcher.js`: acesso independente pelo painel.
- `backend/src/scripts/test-spatial-ar.js`: testes matemáticos, gate de rastreamento, API e navegador. O único stub de XR testa **recusa de permissão**, sem renderizar AR falsa nem ser usado em produção.

Com Node 24 e dependências instaladas, execute:

```powershell
node --test backend/src/scripts/test-spatial-ar.js backend/src/scripts/test-qr-demo.js backend/src/scripts/test-qr-camera.js
```

Os testes usam bancos isolados em `.tmp` e não alteram o ambiente publicado. Evidências locais em `output/webar/`. O teste de navegador requer Playwright e Chrome presentes no ambiente de desenvolvimento; não são dependências do serviço publicado. A compatibilidade PostgreSQL usa SQL suportado pelo adaptador já existente; os testes automatizados executam SQLite. O armazenamento real em produção deve permanecer no banco persistente configurado, não em um arquivo efêmero do Render.

As APIs novas ficam em `/api/ar/environments`, `/api/ar/devices` e subrotas de cada ambiente. O módulo dispensa formulário de login: a autorização de edição usa uma capacidade aleatória por navegador, em cookie HttpOnly/SameSite Strict/Secure no HTTPS, com validade de 30 dias. Apenas o criador pode alterar, mapear ou excluir seus ambientes; outro navegador recebe 403 nessas operações. Ambientes anteriores sem criador continuam protegidos pela sessão master já existente. Crie e mapeie no mesmo navegador; limpar cookies remove a capacidade de gerenciar os ambientes criados. A consulta pelo QR permanece pública e pode ser feita em outro aparelho. O acesso dos outros módulos do painel continua independente. Nenhum endpoint de vídeo foi criado. Os dados dinâmicos são consultados em lote por ambiente a cada dez segundos, sem requisições sobrepostas; geometria e biblioteca são carregadas uma vez por abertura.
