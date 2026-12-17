# Fotos de rosto melhores, leitura de documento e rosto duplicado — desenho

Data: 16/12/2026. Dono: Vinicius. Origem: conversa de 16/12 ("o que mais a AWS consegue fazer para melhorar as fotos…").

## Por quê

Foto ruim é a causa mais comum de "não reconheceu" no facial e de "rosto recusado" pelo terminal (registros do agente:
`rosto recusado: Bad Request`). A Saúde do condomínio já mostra o problema depois que ele existe. O dono quer que a
foto já nasça boa, que o porteiro digite menos no cadastro e que cadastro duplicado/trocado apareça antes de virar
confusão na portaria. Tudo sem IA que "invente" rosto (biometria precisa do rosto real).

## O que já existe (não refazer)

- `apps/api/src/app/facial/foto-terminal.util.ts` → `normalizarFotoParaTerminal`: toda foto que vai ao terminal sai
  com EXIF girado, ≤ 600×1200 e ≤ 95 KB (sharp). Único ponto antes do terminal (`facial.service.ts` ~10765).
- `apps/api/src/app/interfone/foto-rosto.ts`: Rekognition `DetectFaces` + `avaliarRosto` (motivos: sem_rosto,
  mais_de_um, rosto_pequeno, fora_do_centro, de_lado, escuro, borrado) + **recorte centrado no rosto e clareamento**
  (só no cadastro pelo interfone). `CompareFaces` para "mesma pessoa". Região sa-east-1 obrigatória (política de
  privacidade: rosto não sai de São Paulo).
- `apps/api/src/app/diagnostico/foto-qualidade.service.ts`: avaliação com cache por sha256 e tetos diários do
  Rekognition; "foto na hora" no console (`foto-veredito.component`).
- Leitura de etiqueta de encomenda (`encomendas/ler-etiqueta.ts`, Bedrock sa-east-1) e placa por câmera LPR
  (`facial/placa.util.ts`) — **já prontas, fora deste projeto**.
- Captura no console: `shared/facial-capture.component.ts` (snapshots ~3 fps do terminal via agente/nuvem) e upload;
  `shared/image-compress.util.ts`. App Flutter: `image_picker` (`lib/utils/utils.dart` `pickImage`, qualidade 50,
  máx. 1600), consentimento em `reconhecimento_facial_page.dart`.

## Objetivos

1. Toda foto que vai ao terminal sai **centrada no rosto e com luz corrigida**, venha do console, do app ou do
   interfone.
2. Quem tira a foto é **guiado ao vivo** ("chegue mais perto", "falta luz", "olhe para a câmera", "só uma pessoa")
   e só consegue confirmar quando a foto está boa — no console e no app.
3. Na selfie do app (cadastro do próprio rosto pelo morador), **prova de vida simples** (piscar ou virar o rosto)
   para não aceitar foto de foto.
4. **Ler RG/CNH/CIN** no cadastro e preencher nome, CPF e data de nascimento.
5. **Avisar rosto duplicado ou trocado** (mesmo rosto em dois cadastros; foto do cadastro que não bate com a do
   próprio cadastro em outro lugar) como item da Saúde do condomínio.

## Não-objetivos / anti-objetivos

- Nada de IA generativa no rosto (upscale, "embelezar", trocar fundo): muda medidas do rosto e piora o facial.
- Nada bloqueia nem junta cadastros sozinho: duplicidade é aviso para uma pessoa conferir.
- A leitura de documento não cria cópia nova da imagem: lê a mesma foto do documento que o console já tira e guarda
  hoje (`foto_documento`), sem mudar o armazenamento (decisão do dono, 16/12). Nada da imagem vai a log.
- Nenhum rosto ou documento vai para fora de sa-east-1.
- Câmera de vídeo / "pessoa parada no portão" fica fora (não há integração de vídeo hoje; projeto próprio).
- AWS Face Liveness fica fora (sem SDK pronto para Flutter; vídeo do rosto fora de SP). Reforço futuro se houver
  fraude.

## Restrições

- Consentimento manda (LGPD, regras de [[ia-diagnostico-fichas]]): sem aceite da biometria, nada de avaliar foto
  na varredura nem indexar rosto; menor só com termo. Revogar ou excluir apaga também o que estiver na Amazon.
- Custos: Rekognition ~US$ 0,001 por imagem, dentro dos tetos existentes (`TETOS_REKOGNITION`); coleção de rostos
  ~US$ 0,001 por indexação/busca + armazenamento desprezível; leitura de documento pela IA da etiqueta (Haiku) —
  centavos por leitura, com teto por condomínio/dia.
- Console sem zone.js (signals em callbacks); app Flutter vai para as lojas só quando o dono pedir (testar no
  emulador).
- Produção: SQL antes do push; consoles antigos abertos continuam funcionando (rotas antigas sem mudança de formato).

## Abordagens consideradas (escolhas do Claude — o dono delegou o "como")

| Tema | Escolhida | Descartada | Por quê |
|---|---|---|---|
| Guia ao vivo | Detecção de rosto **no aparelho** (navegador: MediaPipe Face Detector/tasks-vision WASM; app: Google ML Kit face detection) | Mandar quadros à Amazon | Grátis, instantâneo, imagem não sai do aparelho enquanto enquadra |
| Recorte/luz | Reaproveitar o recorte+clareamento do `foto-rosto.ts` no `normalizarFotoParaTerminal` (só a cópia ao terminal; original guardada intacta) | Recortar no cliente | Um ponto só cobre console, app, interfone e importações |
| Prova de vida | Desafio no celular (piscar ou virar), ML Kit | AWS Face Liveness | Ver anti-objetivos |
| Documento | IA de visão já usada na etiqueta (Bedrock, sa-east-1), resposta JSON + validação de CPF/data | Textract | Entende RG de todo estado, CNH e CIN sem regra por modelo |
| Duplicado | Coleção de rostos do Rekognition **por condomínio**, só de quem consentiu, com remoção na revogação/exclusão | Comparar só mesmo nome/unidade | Pega duplicidade com outro nome (caso principal) |

## Desenho

### Entrega A — Foto boa na origem

**A1. Recorte e luz no caminho do terminal (API).**
- `normalizarFotoParaTerminal` passa a, quando houver caixa do rosto disponível, recortar como o `foto-rosto.ts`
  (escala 2,2×2,6, deslocamento 0,1, lado máx. 800) e clarear abaixo de brilho 35 (fator ≤ 1,4), antes do corte de
  tamanho/peso. Sem caixa (Rekognition fora, teto atingido, sem consentimento), segue como hoje.
- A caixa vem da avaliação com cache por hash (`FotoQualidadeService`): guardar no cache também a BoundingBox e o
  Brightness (colunas novas em `Fotos_Avaliacao`) para não pagar duas vezes. Respeita os tetos atuais.
- **Quando avaliar (chamada do Claude, revisão do desenho):** a foto é avaliada **quando é salva** (cadastro no
  console, selfie/cadastro no app, troca de foto), numa origem nova `salvar` com teto próprio em `TETOS_REKOGNITION`,
  fora do caminho do terminal. O envio ao terminal (inclusive a sincronização em lote) **só usa o cache**: nunca
  chama o Rekognition nem espera por ele. Sem caixa no cache → vai como hoje.
- **Sem reenvio em massa (chamada do Claude):** rostos que já estão nos terminais não são reenviados recortados
  (risco de trocar o rosto de quem já é reconhecido). Recorte vale para foto nova ou trocada e para o Resolver de
  "foto ruim"/"rosto com erro" na Saúde.
- Foto já recortada (do interfone) não é recortada de novo (rosto já grande no quadro → pula).
- A original em `foto_pessoa` não muda.

**A2. Captura guiada no console.**
- No `facial-capture.component` (snapshots do terminal) e no upload/webcam dos cadastros (Moradores,
  Visitantes/Prestadores, Funcionários, Dashboard "Liberar"): detector de rosto no navegador roda em cada quadro e
  mostra **uma** dica por vez, em ordem de prioridade: sem rosto → mais de um → chegue mais perto → centralize →
  olhe para a câmera (pose) → falta luz → imagem tremida. Moldura verde quando está boa.
- O botão "Usar esta foto" fica liberado sempre (o porteiro manda), mas com foto não-boa pede confirmação
  ("A foto pode não funcionar no facial. Usar mesmo assim?"). A conferência "foto na hora" (Rekognition) continua
  depois de escolher.
- Carregamento do detector sob demanda (só quando a câmera abre); se falhar, tudo funciona como hoje, sem dica.

**A3. Captura guiada e prova de vida no app.**
- Nova tela de câmera do rosto no Flutter (substitui `image_picker` só para foto de rosto) em **todas** as telas do
  app que tiram foto de rosto pelo `getPhoto` (perfil, reconhecimento facial, `new_morador`/`edit_morador`,
  `new_visitante`, `new_prestador`, `new_funcionario_1`/`edit_funcionario`, `edit_sindico`, dependentes) — chamada
  do Claude. A prova de vida só é exigida na selfie do próprio titular; nos cadastros feitos por outra pessoa, só o
  guia. Câmera frontal ao vivo + ML Kit: mesmas dicas do console, mesma ordem.
- Prova de vida: antes de capturar, pedir "pisque" (olhos fechados→abertos detectado) ou "vire levemente o rosto"
  (yaw muda > 15°), escolhido ao acaso. Captura automática no quadro bom logo após o desafio.
- Galeria continua permitida; foto sem prova de vida fica marcada (coluna nova) e aparece só como detalhe na ficha
  de diagnóstico da pessoa — não bloqueia nem vira item da Saúde (chamada do Claude).
- App vai para TestFlight/Play só quando o dono pedir.

### Entrega B — Leitura de documento no cadastro

- **Decisão do dono (16/12):** ler da foto do documento que o console já tira (`foto_documento` em Pessoas/Visitantes
  e o campo "Foto do documento" das telas); o porteiro fotografa uma vez só, como hoje, e o armazenamento não muda.
- Botão "Ler documento" ao lado da foto do documento nos cadastros do console (Visitantes, Prestadores, Moradores,
  Funcionários) e no cadastro de dependente do app (que passa a ter o mesmo campo de foto do documento se não
  tiver; senão, leitura sem guardar).
- API `POST condominios/:id/documento/ler` (porteiro e síndico; morador no app só para dependentes da própria
  unidade): manda a imagem à IA de visão da etiqueta (Bedrock sa-east-1) com instrução de devolver JSON
  `{ tipo, nome, cpf, nascimento, rg, orgao_emissor }`; valida CPF (dígitos), data (passada, idade ≤ 120) e devolve
  só os campos válidos com indicação de confiança. A imagem não é guardada nem logada.
- O console preenche os campos vazios e destaca os preenchidos ("lido do documento — confira"); nunca sobrescreve
  o que o porteiro já digitou.
- Teto por condomínio/dia (padrão 200 leituras) e auditoria da leitura sem os dados (só "leu documento" e tipo).

### Entrega C — Rosto duplicado ou trocado

- Coleção Rekognition por condomínio (`prestare-cond-<id>`), sa-east-1. Indexa a foto de cada pessoa com base de
  consentimento (mesmas regras da varredura: morador com aceite vigente, menor só com termo; visitante/prestador
  com declaração), `ExternalImageId = <tipo>:<id>`.
- Indexação: na varredura noturna (junto com a conferência das fotos, dentro do teto) e quando a foto muda.
  Remoção: revogação, exclusão do cadastro, foto apagada, saída do visitante (fim da visita) e desligar a varredura
  pelo síndico (apaga a coleção do condomínio).
- **Quando NÃO é duplicado (chamada do Claude, revisão do desenho):** mesmo CPF; registros já ligados entre si
  (Pessoas ↔ Visitantes/Prestadores da mesma pessoa, visitante frequente e suas visitas); morador em duas unidades
  ou proprietário/inquilino com o mesmo CPF; mesmo nome normalizado + mesma data de nascimento. Só vira aviso quando
  os dois cadastros não têm vínculo nem documento em comum. Funcionários **não** entram na coleção (não há base de
  consentimento de biometria para eles).
- Busca: cada foto nova/alterada faz `SearchFacesByImage` na coleção do condomínio (limiar de semelhança 95%).
  Achou outro cadastro → item novo na Saúde "Possível cadastro duplicado" (grupo "Precisa de ação"), com os dois
  nomes/unidades e Resolver = abrir o chat com o diagnóstico (comparar e decidir). Nunca bloqueia, nunca junta.
- "Trocado": quando a pessoa tem foto também em outro lugar do sistema (ex.: foto aprovada no interfone, foto de
  evento de acesso reconhecido), `CompareFaces` com a foto do cadastro; abaixo do limiar de mesma pessoa → item
  "Foto do cadastro pode ser de outra pessoa". Chamada do builder decidir as fontes disponíveis hoje.
- Placar no CRM (aba Diagnóstico da IA) conta indexações/buscas no custo.

## Ordem

A (A1 → A2 → A3) → B → C. Cada entrega é publicável sozinha.

## Deixado para o builder

- Biblioteca exata do detector no navegador (MediaPipe tasks-vision ou equivalente leve), versão do ML Kit no
  Flutter, como servir o modelo (asset do console, sem CDN externo).
- Textos exatos das dicas (curtos, em português simples) e o desenho da moldura.
- Onde guardar BoundingBox no cache (memória + tabela já existente da varredura, se fizer sentido).
- Esquema SQL das novas tabelas (ex.: vínculo pessoa↔FaceId da coleção) e migração idempotente.
- Limiar inicial de duplicidade (95%) e do "trocado" — calibrar com fotos reais do Boa Vista.
