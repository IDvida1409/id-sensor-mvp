# IDvida — Realidade Aumentada: implementação e validação

## Estado atual

Módulo em `/ar`, sem formulário de login. A implementação anterior que exigia confirmar A/B/C foi substituída, para ambientes novos ou ainda vazios, por cadastro iniciado pela câmera e reconhecimento automático do QR da sala ao concluir.

**A POC ainda não está aprovada em ambiente físico.** Os testes de interface, API, matemática e reconhecimento com entrada sintética não demonstram estabilidade em um iPhone ou Android real. A falha relatada pelo usuário não deve ser considerada resolvida apenas porque uma nova interface foi publicada.

## Como cadastrar

1. No celular que será usado para cadastrar, abra `/ar` e crie nome, unidade e setor.
2. Abra **Mapear ambiente** e toque em **Iniciar realidade aumentada**. Autorize câmera e movimento.
3. Movimente o celular lentamente sobre superfícies com detalhes. Enquanto não há pose real confiável, nenhum posicionamento é liberado.
4. Quando o rastreador estiver pronto, selecione o equipamento do painel, aponte para a posição física desejada e aguarde a mira verde. Toque em **Adicionar equipamento**. Repita para os demais. Os ajustes de orientação e deslocamento ficam recolhidos em **Ajustar posição do card**.
5. As posições iniciais pertencem somente a esta sessão. Elas ainda não são um cadastro recuperável. O card usa a leitura do painel de testes e permanece identificado como demonstração.
6. Ao concluir, o sistema apresenta o QR único da sala. Para tornar o cadastro recuperável, sua referência visual precisa estar fixa no ambiente e ser reconhecida pela câmera. É possível preparar a impressão antes de iniciar, mas a leitura do QR não é exigida para começar a posicionar.
7. Imprima a etiqueta nova em A4, escala 100%, com **16 × 23 cm**, sem esticar. Fixe-a em um ponto que permanecerá no mesmo lugar. Enquadre a imagem inteira. Não há confirmação manual de A, B ou C.
8. O motor detecta a imagem e o decodificador confere se o endereço do QR pertence à mesma sala. A referência só é aceita após múltiplas observações estáveis. Confira os cards e toque em **Salvar mapeamento**.
9. Se a câmera for interrompida antes de existir referência recuperável, as posições não salvas são bloqueadas e devem ser refeitas. O sistema não reaproveita silenciosamente coordenadas de uma sessão perdida. Isso também se aplica à interrupção causada por sair da câmera para imprimir.

O piso/superfície precisa oferecer detalhes e iluminação adequados. Frentes lisas ou reflexivas podem não produzir hit test utilizável; o sistema mantém o botão bloqueado em vez de inventar profundidade. A versão está em validação, portanto esses obstáculos não devem ser apresentados ao cliente como funcionamento garantido.

## Consulta em outra sessão

O QR abre `/ar/ambiente/{id}`. Após autorizar a câmera, enquadre a imagem completa da referência fixa. O sistema reconhece a posição automaticamente e recupera o cadastro. As posições salvas permanecem ocultas até essa recuperação; voltar a receber uma pose do rastreador, sozinho, não identifica a sala.

Depois da recuperação, o QR pode sair do campo de visão enquanto o world tracking permanecer confiável. Perda de rastreamento, pausa ou mudança da referência oculta os cards e exige novo reconhecimento automático. A etiqueta física não pode ser movida ou ter seu tamanho alterado após o cadastro.

## Como as coordenadas são recuperadas

O projeto usa Node 24, servidor HTTP próprio, painel HTML/CSS/JavaScript e o banco existente (SQLite local ou PostgreSQL pelo adaptador atual). A tabela `ar_environments` guarda o cadastro; `ar_environment_access` limita edição ao navegador criador. Sessões master existentes continuam aceitas. Consultas pelo QR são públicas; alterações de ambientes de outro navegador continuam bloqueadas. O identificador privado de gestão fica em cookie HttpOnly, SameSite Strict e Secure no HTTPS, válido por 30 dias.

O motor 8th Wall executa SLAM/6DoF no navegador de iPhone e Android. A configuração nova usa escala responsiva no início, sem esperar a estimação métrica absoluta que bloqueava o fluxo anterior. O QR completo também é um alvo de imagem: sua posição, orientação e escala observadas, junto com o tamanho físico conhecido, fornecem uma transformação de similaridade entre a sessão e a referência da sala.

As posições dos equipamentos são convertidas para coordenadas relativas à referência, com orientação e deslocamento do card. A origem temporária do SLAM não é tratada como mapa persistente. Em outra sessão, o reconhecimento da mesma imagem produz a transformação nova para reconstruir as posições. Testes verificam essa matemática com translação, rotação e escala diferentes.

Um alvo de imagem pode ser confundido com outra etiqueta de desenho parecido. Por isso, a aplicação também decodifica o QR real presente na câmera e exige o endereço exato da sala. Somente observar o nome do alvo retornado pelo detector não é suficiente. Os pixels são processados localmente, sem envio ao servidor. A captura para decodificação é ativada durante o reconhecimento e desativada após vincular a referência.

A aceitação exige ao menos cinco observações, dispersão até 2 cm na escala da referência, variação de orientação e escala limitada e uma leitura recente do QR correspondente. Esses limites são heurísticas de uma POC, não garantia de precisão centimétrica. O SDK pode perder ou redefinir referências em superfícies inadequadas; a estabilidade deve ser medida em campo.

## Compatibilidade e dependências

- Alvos: Safari no iPhone/iPad e Chrome no Android, com HTTPS, WebGL 2, WebAssembly e permissões de câmera traseira e movimento.
- `@8thwall/engine-binary 1.0.0`: distribuição oficial, fechada, com SLAM, servida sem modificação em `/ar/engine/`. A licença e os avisos são preservados em `/ar/engine/LICENSE` e no HTML. Não usar o pacote MIT isolado como substituto: ele não inclui SLAM.
- `three 0.187.0`: planos 3D, perspectivas, seleção e renderização local.
- `jsqr`: biblioteca já existente, agora também usada para conferir a identidade da sala na referência.
- `sharp 0.34.5`: gera no servidor a imagem estática de referência do próprio QR. Não recebe vídeo da câmera.
- Dependências fixadas no lockfile. Sem conta, serviço pago ou mudança de plano obrigatória para esta integração.

Ambientes antigos já mapeados não são reinterpretados automaticamente como se usassem a referência nova. Cadastros antigos vazios podem ser atualizados, com revisão otimista e autorização do criador. Os QR individuais de sensores, certificados e fluxo de substituição existentes foram preservados.

## Dados e limites

As leituras vêm da mesma função `buildDeviceCardWithTelemetry` usada no painel. Antes do primeiro salvamento, a prévia consulta o equipamento selecionado na API existente. Depois, a consulta é em lote, a cada dez segundos, com bloqueio de requisições sobrepostas. Após trinta segundos sem atualização, os dados da consulta ficam ocultos.

As cores são verde normal, amarelo atenção, vermelho crítico e cinza sem comunicação. Histórico e certificados usam os dados existentes da demonstração. Manutenção e componentes são exemplos claramente marcados. Trocar o sensor vinculado invalida a associação antiga até revisão do cadastro.

Não há reconhecimento automático de qual geladeira é qual, reconstrução completa da sala, mapa SLAM exportado nem oclusão por paredes/equipamentos reais. A identidade depende do equipamento selecionado e de sua posição cadastrada. Os planos podem aparecer através de obstáculos. Essas limitações precisam constar na validação do layout.

## Diagnóstico

Por até dez minutos, a memória do servidor pode guardar apenas flags de inicialização (NORMAL/LIMITED, motivo, pose disponível e movimento disponível), identificador aleatório da página e ambiente. Não são enviados imagens, áudio, posições ou identificadores do aparelho. A consulta desses registros exige sessão master. Esses dados ajudam a investigar falhas e não alteram o mapeamento.

## Testes executáveis

```powershell
node --test backend/src/scripts/test-spatial-ar.js
node --test backend/src/scripts/test-ar-startup.js
node --test backend/src/scripts/test-ar-automatic-flow.js
node --test backend/src/scripts/test-ar-target-recognition.js
node --test backend/src/scripts/test-qr-demo.js backend/src/scripts/test-qr-camera.js
```

Os testes usam bancos temporários, Playwright e Chrome de desenvolvimento. Não modificam os dados publicados.

- `test-spatial-ar`: persistência, controle por navegador, revisão, referência válida, dados, QR e matemática entre sessões.
- `test-ar-startup`: motor oficial com câmera de teste, observação dos estados e encerramento da captura.
- `test-ar-automatic-flow`: interface e API de ponta a ponta com um rastreador de teste injetado exclusivamente pelo Playwright. Valida colocar equipamentos antes do QR, recusar salvamento sem referência, recuperar somente depois do reconhecimento e ocultar dados na perda. Não comprova SLAM físico.
- `test-ar-target-recognition`: motor oficial e decodificador real, com vídeo sintético da etiqueta certa e de outra sala. Verifica reconhecimento/identidade, sem comprovar estabilidade espacial física.

## Aprovação física obrigatória

Ainda pendente: cadastrar três equipamentos reais, fechar totalmente o navegador, reabrir pelo QR, recuperar todas as posições, mover lateralmente/aproximar/afastar, retirar o QR do enquadramento, testar perda/retomada e repetir em iPhone e Android. Medir erro em centímetros e verificar se existe risco de atribuir um card ao equipamento vizinho. Registrar aparelho, versão do sistema/navegador, iluminação, distância, duração e evidências. Nenhum teste com vídeo ou coordenadas artificiais substitui essa aprovação.

## Fontes técnicas

- [8th Wall: integração e hospedagem do motor](https://8thwall.org/docs/engine/overview)
- [Licença da distribuição com SLAM](https://8thwall.org/docs/engine/license)
- [Alvos de imagem combinados com SLAM](https://8thwall.org/docs/engine/guides/image-targets)
- [Pose, escala e eventos de alvos](https://8thwall.org/docs/api/engine/xrcontroller/pipelinemodule)
- [Formato oficial dos alvos](https://github.com/8thwall/8thwall/tree/main/apps/image-target-cli)
- [Pixels da câmera para processamento local](https://8thwall.org/docs/api/engine/camerapixelarray/pipelinemodule)
- [Limitações de rastreamento](https://8thwall.org/docs/troubleshooting/world-tracking-issues)
