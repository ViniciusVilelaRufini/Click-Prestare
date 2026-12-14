# Ciclos da IA porteira (auditoria 14/12, itens 1–14) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tirar da portaria virtual (IA de voz) as repetições e ciclos achados na auditoria de 14/12 (itens 1 a 14), sem mudar o que a IA pode revelar.

**Architecture:** Três camadas: a API NestJS (`click-cond-web/apps/api/src/app/interfone/`) decide e orienta (campo `orientacao` nas respostas das ferramentas); o executor do serviço de voz (`click-cond-web/voz/src/ia/ferramentas.js`) repassa só o contrato e guarda estado por chamada; o prompt (`voz/src/ia/prompt.js`) diz à IA o que fazer com cada resposta. Funções puras da API (`unidade-falada.ts`, `aviso-ia.ts`, `cadastro-incompleto.ts`) são transpiladas para o visitante sintético por `npm run sintetico:preparar` (em `voz/`).

**Tech Stack:** NestJS + Prisma + Jest (API); Node ESM + `node --test` (voz).

**Spec:** a auditoria apresentada ao dono em 14/12 (lista abaixo, aprovada com "pode corrigir do 1 ao 14"). Itens 15–20 ficam fora.

1. Escolha do bloco: "bloco A, moço" / "é o bloco a sim" / "a letra A" / "bê, isso" chegam como "bloco moco 106" (a letra some).
2. Unidade não encontrada volta `{encontrada:false}` sem orientação; a IA pede a unidade até 5 vezes.
3. "Não sei o bloco" ainda gera 2 pedidos de "A de amor" antes da saída.
4. Abertura incerta ("autorizou, mas o portão não abriu"): pedir para avisar de novo cria outro pedido ao morador (até 3).
5. Nome do morador e do visitante ditos na mesma frase: a IA pede o nome de novo.
6. `cadastro` do esperados_hoje muda entre consultas: "Encontrei o seu cadastro" repetido.
7. Rosto perguntado antes do esperados_hoje e de novo depois (cadastro sem foto).
8. Documento pedido antes do motivo (motorista de Uber confirma CPF à toa).
9. "Não" à confirmação conjunta nome+unidade leva a soletrar o nome (o erro era a unidade).
10. Toque que não sai em nenhum aparelho: a IA espera 30–60 s.
11. Prazo de 5 s do aviso e de 12 s da foto viram `indisponivel`; `pedido_em_andamento` vira `falhou`.
12. Criança que diz a idade ("oito anos") ouve até 3 perguntas.
13. Correção da unidade depois do aviso volta como se a unidade não existisse.
14. "A de amor" com blocos numéricos ou com nome.

## Global Constraints

- Todo texto ao visitante e todo comentário em português do Brasil; textos fixos exatamente como estão neste plano.
- R-enum: nada pode revelar se um morador existe ou mora numa unidade. A busca pelo nome do morador (`nome_morador`) mantém a resposta neutra de hoje; as orientações novas da unidade valem só para a busca pelo texto.
- Nunca logar nome, CPF, PIN nem unidade de pessoa (só ids e motivos).
- Não mudar `AVISO_GRAVACAO` nem textos que viram som (`voz/deploy/gerar-sons.sh`).
- Teto do motor (`TETO_POR_FERRAMENTA_MS`, `voz/src/ia/motor-nova-sonic.js`) sempre maior que o prazo HTTP da ferramenta (`voz/src/api.js`).
- Comentário novo segue o padrão do código: `// Ciclos 14/12 (item N): <por quê>`.
- Commits em português, terminando com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Testes da API (em `click-cond-web`): `npx jest -c apps/api/jest.config.cts --modulePaths C:/w/ia-completa-extra/node_modules --testPathPatterns "<padrão>"`. Testes da voz: `cd click-cond-web/voz && npm test` (ou `node --test test/<arquivo>`).

## Review Focus

- Resposta à escolha do bloco com a letra no meio de palavras de cortesia ("é o B, por favor, moço") — tem de achar o B; sem letra/bloco reconhecível, o comportamento de hoje (texto como veio).
- Busca pelo nome do morador depois de duas unidades não achadas — resposta neutra igual à de hoje (R-enum), sem a orientação nova.
- Aviso "não atendeu" do toque sem aparelho chegando antes do agente marcar o chamado — descartado sem efeito (não pode duplicar nem travar); a espera do toque segue como hoje.
- `avisar_morador` que estourou o prazo mas criou o pedido — a IA tem de ouvir "pendente", nunca "não consegui avisar".
- Adulto cuja idade chegou cortada duas vezes diferentes ("dois anos" → "vinte e dois") — continua maior; só a MESMA idade < 12 dita duas vezes vira menor.

---

### Task 1: Escolha do bloco não perde a letra (item 1)

**Files:**
- Modify: `click-cond-web/apps/api/src/app/interfone/unidade-falada.ts` (`comNumeroAnterior`, ~l.459–476)
- Test: `click-cond-web/apps/api/src/app/interfone/unidade-falada.spec.ts`

**Interfaces:**
- Produces: `comNumeroAnterior(texto, numero, aptos)` com a mesma assinatura; agora reconhece o bloco escolhido no meio de palavras que não são bloco.

- [ ] **Step 1: Testes que falham** — com aptos `A 106`, `B 106` (e o helper `achou` do spec), número anterior `'106'`:

```ts
it.each([
  ['bloco A, moço', 'A 106'],
  ['é o bloco a sim', 'A 106'],
  ['a letra A', 'A 106'],
  ['bê, isso', 'B 106'],
  ['é o B, por favor', 'B 106'],
  ['bloco A de amor', 'A 106'],
  ['B de bola, moço', 'B 106'],
])('escolha do bloco com palavras em volta: %s', (r, esperado) => {
  expect(achou(comNumeroAnterior(r, '106', aptos))).toBe(esperado);
});
```
Os casos que já existem (`'cê'` → C 302, a tabela da l.268) continuam passando.

- [ ] **Step 2:** rodar `--testPathPatterns unidade-falada` e ver falhar.
- [ ] **Step 3: Implementar.** Antes do corte de hoje, procurar entre as palavras o bloco escolhido: uma letra ou nome de letra (o mapa da l.263) ou a chave de um bloco dos `aptos` (`chaveDoBloco`/`mesmoBloco`). Vale a letra que vem depois de `bloco`/`letra`/`é o`, antes de `de <palavra>`, ou a única letra que não é artigo solto (`a`, `o`, `e`). Achando exatamente um bloco que existe entre os aptos do número, devolver `bloco <chave> <numero>`. Sem isso, o comportamento de hoje.
- [ ] **Step 4:** rodar o spec inteiro de unidade-falada: PASS.
- [ ] **Step 5:** commit `fix(ia): escolha do bloco não perde a letra entre palavras de cortesia (ciclos 14/12, item 1)`.

---

### Task 2: API orienta a IA (itens 2, 4, 10, 13)

**Files:**
- Modify: `click-cond-web/apps/api/src/app/interfone/interfone-ia.service.ts` (`unidade` ~l.811–875; `pedido` ~l.1167; os dois `emSegundoPlano` de toque ~l.1365 e ~l.1509; tipo `RespostaPedidoIa` l.106)
- Modify: `click-cond-web/apps/api/src/app/interfone/interfone.service.ts` (novo método perto de `avaliarRecusasIa`, ~l.1610)
- Modify: `click-cond-web/apps/api/src/app/interfone/aviso-ia.ts`
- Test: `interfone-ia.spec.ts`, `interfone.service.spec.ts` (ou o spec onde `avaliarRecusasIa` já é testado), e o spec de `aviso-ia` se houver (senão `interfone-ia.spec.ts`)

**Interfaces:**
- Produces (strings exportadas de `interfone-ia.service.ts`, a Task 6 espelha no sintético):
  - `ORIENTACAO_UNIDADE_NAO_ACHADA = 'Não encontrei essa unidade. Diga só que não encontrou e peça o bloco e o número do apartamento de novo, devagar.'`
  - `ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA = 'Não encontrei essa unidade de novo. Não peça a unidade outra vez: pergunte o nome do morador (identificar_unidade com nome_morador) ou ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).'`
  - `ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA_SEM_NOME = 'Não encontrei essa unidade de novo. Não peça a unidade outra vez: ofereça chamar o responsável do condomínio (chamar_responsavel com motivo pedido_do_visitante).'`
  - `ORIENTACAO_PEDIDO_JA_ENVIADO = 'O aviso já foi enviado para a unidade identificada antes e ela não pode ser trocada nesta chamada. Diga que o aviso já foi enviado; se a unidade estava errada, peça para a pessoa chamar de novo pelo interfone e dizer a unidade certa.'`
  - `pedido()` pode devolver `{ ok: false, motivo: 'ja_autorizado' }`.
  - `InterfoneService.semAparelhoNoToque(id: number, quem: 'morador' | 'responsavel'): Promise<void>`.
  - `textoAvisoIa` autorizado + portão não aberto: `'O morador autorizou, mas o portão não abriu. Peça para tentar o leitor ou aguardar o morador; não avise o morador de novo.'`

- [ ] **Step 1: Testes que falham:**
  - Item 2: `unidade(id, '1006')` sem achar (tipo `nao`, sem `nome_morador`): 1ª → `{ encontrada: false, orientacao: ORIENTACAO_UNIDADE_NAO_ACHADA }`; 2ª na mesma chamada → `ORIENTACAO_UNIDADE_NAO_ACHADA_SAIDA` em `facial_portaria` sem unidade, `..._SAIDA_SEM_NOME` nos outros casos. Contador em `estadoComp.somar('interfone:ia:unidade_nao_achada:<id>', 1, USOS_VALIDADE_MS)`; estado com erro → trata como 1ª. Com `nome_morador`, a resposta é exatamente a de hoje (teste de regressão R-enum).
  - Item 13: `facial_portaria` com unidade fixada e um pedido já criado; `unidade(id, 'bloco B 107')` que existe → `{ encontrada: false, orientacao: ORIENTACAO_PEDIDO_JA_ENVIADO }` (o `facial_unidade` segue com `ORIENTACAO_OUTRA_UNIDADE`).
  - Item 4: chamada com um pedido `autorizado` → `pedido(id, {...})` devolve `{ ok: false, motivo: 'ja_autorizado' }` e `pedidos.criar` não é chamado.
  - Item 4: `textoAvisoIa({estado:'autorizado', portao_aberto:false, mensagem:null})` → o texto novo acima.
  - Item 10: `push.tocar` devolve `{ tocou: 0, ids: [] }` no `chamar` (morador) → `semAparelhoNoToque(id, 'morador')` chamado; o método zera `ia_chamando_em` com `updateMany` condicional (estado `ia` e o `ia_chamando_em` lido) e chama `voz.avisoIa(id, AVISO_RECUSA_IA)`; com `count !== 1` não avisa. O mesmo no toque do responsável com `AVISO_RECUSA_RESPONSAVEL`.
- [ ] **Step 2:** rodar `--testPathPatterns "interfone"` e ver os novos falharem.
- [ ] **Step 3: Implementar** como descrito; no item 13, `fixarUnidade` falso em `facial_portaria` (por já haver pedido) → a orientação nova. No item 4, a checagem (`moradorAutorizou`) logo depois de `naIa`. No item 10, o `semAparelhoNoToque` substitui só o `logger.warn` (que fica).
- [ ] **Step 4:** `--testPathPatterns "interfone"`: tudo PASS (anote no relatório qualquer falha antiga que já falhava em `42fa647d`).
- [ ] **Step 5:** commit `fix(interfone): IA orientada na unidade não achada, aviso já enviado, pedido já autorizado e toque sem aparelho (ciclos 14/12, itens 2, 4, 10, 13)`.

---

### Task 3: Executor da voz (itens 4, 6, 11)

**Files:**
- Modify: `click-cond-web/voz/src/ia/ferramentas.js`, `click-cond-web/voz/src/api.js`, `click-cond-web/voz/src/ia/motor-nova-sonic.js` (`TETO_POR_FERRAMENTA_MS`)
- Test: o arquivo de `voz/test/` que já testa `criarExecutor` (procure por `criarExecutor`), `ia-api.test.js`, `ia-motor-nova-sonic.test.js`

**Interfaces:**
- Consumes: `motivo: 'ja_autorizado'` do `pedido` (Task 2).
- Produces:
  - `avisar_morador` → `{ ok: false, motivo: 'ja_autorizado', orientacao: ORIENTACAO_JA_AUTORIZADO_AVISO }` com `ORIENTACAO_JA_AUTORIZADO_AVISO = 'O morador já autorizou a entrada: não avise de novo. Diga que a entrada foi autorizada e, se o portão não abriu, peça para tentar o leitor ou aguardar o morador.'`
  - `esperados_hoje`: o primeiro `cadastro` válido da chamada fica fixo; nas consultas seguintes volta esse mesmo objeto com `ja_informado: true` (mesmo que a API mande outro ou nenhum; menos em `entrega`, `documento_invalido` e `sem_unidade`, que seguem sem `cadastro`).
  - `export const PRAZO_AVISO_MS = 8000` em `api.js`, usado por `iaPedido`; `TETO_POR_FERRAMENTA_MS.avisar_morador = 14_000`.
  - `MOTIVOS_FOTO` inclui `pedido_em_andamento`.

- [ ] **Step 1: Testes que falham:**
  - `ja_autorizado` repassado com a orientação.
  - Duas consultas: 1ª API `cadastro {achado:true, falta:['foto']}`; 2ª API `cadastro {achado:true, falta:[]}` → a 2ª resposta do executor tem `cadastro: {achado:true, falta:['foto'], ja_informado:true}`.
  - `iaPedido` lança erro sem `status` (prazo) e `iaSituacao` devolve `{estado:'pendente'}` → `{ ok: true, estado: 'pendente' }`; com `iaSituacao` dizendo `nenhum` ou lançando → `{ erro: 'indisponivel' }` como hoje. Erro com `status` 409/429 segue o caminho de hoje.
  - `iaFoto` lança erro sem `status` → `{ ok: false, motivo: 'falhou' }` (conta no limite); `{ok:false, motivo:'pedido_em_andamento'}` da API passa igual.
  - `iaPedido` chama `pedir` com `PRAZO_AVISO_MS`; `TETO_POR_FERRAMENTA_MS.avisar_morador > PRAZO_AVISO_MS + 5000`.
- [ ] **Step 2:** `node --test` nos arquivos: falham.
- [ ] **Step 3:** implementar (try/catch dentro de `tratar.avisar_morador` e `tratar.tirar_foto`, relançando o que `erroDaApi` reconhece).
- [ ] **Step 4:** `npm test` em `voz/`: PASS.
- [ ] **Step 5:** commit `fix(voz): aviso já autorizado, cadastro informado uma vez e prazo do aviso/foto sem cair em indisponível (ciclos 14/12, itens 4, 6, 11)`.

---

### Task 4: Idade de criança (item 12)

**Files:**
- Modify: `click-cond-web/voz/src/ia/consentimento.js` (`idadeNaFala` e o corte < 12)
- Test: `click-cond-web/voz/test/ia-consentimento.test.js` (e `ia-agente.test.js` se o caminho do agente precisar)

**Interfaces:**
- Produces: `idadeNaFala(transcricao).avaliacao === 'menor'` quando a mesma idade abaixo do corte (< 12) é dita duas vezes, a segunda depois de a IA pedir de novo (a repetição "começando com eu tenho"). Aí `conferirConsentimentoAntesDaFoto` (agente.js ~l.1148) cai em `sem_idade` sem a 3ª pergunta.

- [ ] **Step 1: Testes que falham** (no formato de transcrição que o arquivo já usa):
  - IA: "Você tem 18 anos ou mais?" / pessoa: "oito anos" / IA: "Desculpe, não ouvi o começo. Pode repetir a sua idade começando com eu tenho?" / pessoa: "eu tenho oito anos" → `avaliacao: 'menor'`.
  - O mesmo com a 2ª resposta "eu tenho vinte e oito" → `'maior'` (regressão).
  - "dois anos" e depois "dois" (idades iguais mas a 2ª sem "eu tenho"/"anos") → continua `'ambigua'` com `corte` (o comportamento de hoje).
- [ ] **Step 2:** rodar: falha.
- [ ] **Step 3:** implementar no `consentimento.js`.
- [ ] **Step 4:** `npm test` em `voz/`: PASS.
- [ ] **Step 5:** commit `fix(voz): idade de criança repetida igual vale como menor, sem a 3ª pergunta (ciclos 14/12, item 12)`.

---

### Task 5: Prompt (itens 3, 5, 7, 8, 9, 14 e as respostas novas)

**Files:**
- Modify: `click-cond-web/voz/src/ia/prompt.js`
- Test: `click-cond-web/voz/test/ia-prompt.test.js`

**Interfaces:**
- Consumes: `ja_autorizado` (Task 3), `cadastro.ja_informado` (Task 3), `orientacao` do identificar_unidade (Task 2).

Textos novos (exatos) e onde entram:
- Item 3, na regra "Pergunta de escolha", antes de "Pergunte assim no máximo 2 vezes": `Se a pessoa disser que não sabe o bloco, não peça a letra com palavra: vá direto para a saída abaixo.`
- Item 14, mesma regra: a muleta "A de amor" só quando as opções são letras. Trocar o trecho do pedido por: `peça a letra junto de uma palavra que começa com ela, usando as opções ("Não entendi o bloco. Diga a letra com uma palavra, como A de amor ou B de bola."); se as opções forem números (Bloco 1, Bloco 2), peça só o número ("Não entendi o bloco. Diga só o número do bloco: um ou dois?"); se forem nomes, diga as opções pelo nome de novo, devagar.` O resto (chamar identificar_unidade com `bloco <resposta> <número>`) fica.
- Item 5, na regra "Faça o cadastro por voz", depois de "se já disse nome e sobrenome, não peça de novo": `; se ela já disse o próprio nome antes, mesmo na frase em que disse a unidade ou o nome do morador (ex.: "sou a Carla Souza e vim ver a Maria"), esse é o nome dela: não pergunte de novo, só confirme`.
- Item 8: a ordem da mesma regra passa a ser "a unidade, o nome completo, a empresa ou o motivo e, só em visita ou serviço, o documento"; na regra "Documento:", primeira frase nova: `Pergunte o documento só em visita ou serviço, depois do motivo; em entrega e em outro, não pergunte.` (O "Convidado" segue pedindo o documento antes do esperados_hoje: convidado é visita.)
- Item 7, na regra do rosto (`- Em visita ou serviço, antes de avisar, pergunte uma vez...`), no começo: `Chame esperados_hoje antes de perguntar do rosto. ` e no fim do REGRA_CADASTRO_INCOMPLETO: ` Se você já perguntou do rosto e a pessoa já respondeu, não pergunte de novo: com o sim já dado, diga só "${FALA_CADASTRO_SEM_FOTO}" e siga para a idade e a foto; com o não já dado, não fale da foto.`
- Item 6, no fim do REGRA_CADASTRO_INCOMPLETO: ` Se cadastro vier com ja_informado verdadeiro, você já falou do cadastro: não diga de novo "Encontrei o seu cadastro" nem pergunte de novo o que já foi respondido.`
- Item 9, em `regraConfirmaNome`, antes de "Se ela disser que não ou corrigir": `Na confirmação do nome junto com a unidade, se a resposta for só "não", pergunte "O que está errado: o nome ou a unidade?" antes de qualquer soletração; se for a unidade, peça a unidade de novo (identificar_unidade) e não peça o nome.`
- Item 4, linha nova depois da do `pedido_pendente`: `- Se avisar_morador responder ja_autorizado, o morador já autorizou: não avise de novo; faça o que a orientacao pede.`
- Itens 2/13, linha nova depois de "Se a pessoa responder só parte...": `- Se identificar_unidade devolver orientacao, siga a orientacao (ela vale mais que repetir a pergunta da unidade).`

- [ ] **Step 1: Testes que falham** em `ia-prompt.test.js`: `montarPrompt(ctx)` contém cada texto acima (um `assert.match`/`includes` por item); o texto do item 3 aparece antes de "Pergunte assim no máximo 2 vezes"; com `ctx.tipo === 'facial_unidade'`, a saída sem nome do morador continua.
- [ ] **Step 2:** rodar: falha.
- [ ] **Step 3:** editar o prompt (comentário `// Ciclos 14/12 (item N)` em cada trecho).
- [ ] **Step 4:** `npm test` em `voz/` inteiro: PASS (testes que comparam o prompt inteiro, se houver, atualizados de propósito).
- [ ] **Step 5:** commit `fix(ia): prompt sem as repetições da auditoria de 14/12 (itens 3, 5, 6, 7, 8, 9, 14)`.

---

### Task 6: Sintético com cenários novos

**Files:**
- Modify: `click-cond-web/voz/deploy/sintetico/api-falsa.js` (espelhar: orientações da unidade não achada e do aviso já enviado, `ja_autorizado`, `ja_informado` vem do executor real)
- Run: `npm run sintetico:preparar` em `voz/` (regera as cópias de `unidade-falada.ts` e `aviso-ia.ts`)
- Create: `click-cond-web/voz/deploy/cenarios-sinteticos/f01-bloco-letra-com-cortesia.json`, `f02-unidade-nao-achada-duas-vezes.json`, `f03-nao-sei-o-bloco.json`, `f04-nome-junto-com-morador.json`, `f05-uber-sem-documento.json`, `f06-nao-na-confirmacao-unidade-errada.json`, `f07-crianca-oito-anos.json`, `f08-blocos-numericos.json`, `f09-rosto-antes-do-cadastro-sem-foto.json`
- Test: `voz/test/ia-sintetico-*.test.js` (paridade e cenário)

Cada cenário segue o formato dos `e0x` (persona, reacoes, morador, `cadastro_extra` quando precisa) e na `descricao` diz o que tem de acontecer (ex.: f01 "responde 'bloco A, moço' à escolha do bloco; a unidade sai na 1ª"). f08 precisa de um cadastro com blocos "Bloco 1"/"Bloco 2" e o mesmo número nos dois (use `cadastro_extra` ou um `_cadastro` próprio, como o formato permitir).

- [ ] **Step 1:** espelhar a api-falsa; rodar `npm run sintetico:preparar`.
- [ ] **Step 2:** criar os 9 cenários; `node --test test/ia-sintetico-cenario.test.js test/ia-sintetico-paridade.test.js test/ia-sintetico-api.test.js`: PASS.
- [ ] **Step 3:** `npm test` em `voz/`: PASS.
- [ ] **Step 4:** commit `test(sintetico): cenários dos ciclos de 14/12 e api falsa espelhando as orientações novas`.

(O controlador roda o sintético real no CloudShell depois desta tarefa: `--filtro '^(e0|f0)'`.)
