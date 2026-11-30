# Console da portaria — chamada encaixada e cadastro com a IA ouvindo — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quando o porteiro atende uma chamada de facial no console, a IA escuta só a voz do visitante (Amazon Transcribe em sa-east-1), sugere nome e CPF num formulário encaixado no painel da ligação, e o porteiro cadastra (e, se quiser, abre o portão) com um toque; o painel deixa de cobrir o sistema.

**Architecture:** No `voz`, uma escuta isolada por chamada (ARI snoop `spy: 'in'` no canal do facial → ponte própria → `externalMedia` ulaw → Transcribe Streaming) nasce quando o porteiro entra na ponte e morre com a chamada; a ponte facial↔console continua com 2 canais. O `voz` manda os trechos finais (janela dos 3 últimos) a rotas internas novas da API, que extraem CPF (dígito válido) e nome (regra "meu nome é…" + `nomeProprio`) e emitem só para a sala nova `porteiro:<id>`. O cadastro é uma rota nova do porteiro que reaproveita as regras do `InterfoneCadastroService` (bloqueio, Pessoa por CPF + primeiro nome, consentimento, foto conferida) e o `abrir` existente. No portaria-web, o painel vira coluna à direita que empurra o conteúdo (≥ 1100 px) ou faixa inferior recolhível (< 1100 px), com o formulário dentro.

**Tech Stack:** Node 22 + ari-client + `@aws-sdk/client-transcribe-streaming` (voz, testes `node:test`); NestJS + Prisma + Socket.IO (API, Jest); Angular standalone sem zone.js + Tailwind + tokens Prestare Dark (portaria-web, Jest + jest-preset-angular).

**Spec:** `docs/superpowers/specs/2026-11-29-console-chamada-cadastro-ia-design.md`

## Global Constraints

- A escuta nunca entra na ponte facial↔console: a ponte da chamada fica com exatamente 2 canais (`canalOrigem` + canal do porteiro). Snoop e `externalMedia` da escuta ficam numa ponte própria.
- Snoop com `spy: 'in'` e `whisper: 'none'` no `canalOrigem` (só a voz do visitante); a escuta só existe com `papel === 'portaria'` em `facial_unidade` ou `facial_portaria`. Não há escuta com a IA ou o morador na ponte, nem para a central.
- Transcrição: Amazon Transcribe Streaming, região `sa-east-1`, `LanguageCode: 'pt-BR'`, `MediaEncoding: 'pcm'`, `MediaSampleRateHertz: 16000`.
- Escopo: só condomínio em que `iaAtende(c)` é verdadeiro (`IA_PORTAO_CONDOMINIOS` + `central_contratada = 1` + `ia_portao_ativa = 1`; hoje só Boa Vista). Trava própria no voz: `VOZ_ESCUTA_ATIVA` ("1"/"true" liga; ausente = desligada).
- Tetos (env do voz): `VOZ_ESCUTA_MAX_S` padrão 300 (5 min por escuta) e `VOZ_ESCUTA_MAX` padrão 5 (escutas simultâneas). Ao bater o teto a escuta para e o painel mostra "escuta encerrada" (tempo) ou "escuta indisponível" (simultaneidade).
- Nada é gravado: nem áudio nem transcrição. A transcrição vive só na memória do voz (janela dos 3 últimos trechos finais, até 600 caracteres) durante a escuta; a API não guarda trecho nenhum.
- CPF e texto transcrito nunca em log (voz e API), nunca em `detalhes` de auditoria, nunca em evento para outra sala que não `porteiro:<id do porteiro que atendeu>`. Rotas internas e a rota de cadastro ficam com `@SkipAudit()`.
- Só sugere CPF com 11 dígitos e dígito verificador válido (`cpfValido` de `apps/api/src/app/common/documento.util`).
- Nada é cadastrado sem o clique do porteiro. A escuta é acréscimo: o formulário manual funciona com a escuta desligada, recusada ou caída.
- Textos de tela exatos: "IA ouvindo", "escuta indisponível", "escuta encerrada", "ouvido pela IA — confira", "Cadastrar", "Cadastrar e abrir portão", "Visitante autorizou o rosto" (desmarcado por padrão; legenda "Só marque se a pessoa tem 18 anos ou mais.").
- Breakpoint do layout: 1100 px. Visual Prestare Dark existente (`ps-panel`, `ps-btn`, `ps-label`, `ps-cap`, `ps-dot`, variáveis `--bg-*`, `--line-*`, `--ink-*`). Faixa inferior em `z-[200]` (o mesmo z do painel de hoje: acima das gavetas 50–150, abaixo do confirmar 9998).
- portaria-web sem zone.js: todo callback fora de evento do Angular (Socket.IO, `matchMedia`, timers, respostas HTTP fora de handler) grava em signal.
- Nenhuma mudança de schema/SQL: Visita do porteiro usa `Visitas.user = null` e `categorias = 'Portaria (interfone)'`.
- Fora deste plano (decisão do construtor): o fallback do nome pelo Bedrock. O cliente da API (`BedrockClient.gerarCurto`) usa o perfil `global.` (a requisição pode sair do Brasil) e o porteiro digita o nome quando a regra não pega; reavaliar depois da bancada.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

- CPF ditado em dois trechos finais seguidos ("cinco dois nove nove oito dois" e depois "dois quatro sete dois cinco"): a sugestão sai do texto da janela — teste na Task 1 (janela) e na Task 4 (extração do texto juntado).
- Número de unidade, telefone ou CPF com dígito errado no meio da fala ("apartamento 106", "meu telefone é 17 99660 8148", "529 982 247 26"): nenhum CPF sugerido — teste na Task 4.
- Porteiro já editou o nome e chega uma sugestão nova: o que ele digitou fica; a marca "ouvido pela IA — confira" não volta — teste na Task 9.
- Visitante desliga (ou a conversa bate 180 s) antes do clique: o formulário continua no painel, "Cadastrar" funciona até 5 min depois do fim e "Cadastrar e abrir portão" fica desabilitado / volta `chamada_nao_atendida` — teste na Task 7 (API) e na Task 9 (tela).
- Transcribe cai no meio (credencial, rede, cota): a ligação segue intacta, os canais da escuta são derrubados e o painel mostra "escuta indisponível" — teste na Task 1.

---

### Task 1: voz — escuta isolada (snoop + externalMedia numa ponte própria)

**Files:**
- Create: `click-cond-web/voz/src/escuta/escuta.js`
- Modify: `click-cond-web/voz/src/ari.js` (novo método `espiar` no objeto devolvido por `adaptarAri`)
- Test: `click-cond-web/voz/test/escuta.test.js`, `click-cond-web/voz/test/ari.test.js`

**Interfaces:**
- Consumes: `abrirMidiaExterna` (`src/ia/midia-externa.js`: `{ porta, formato, aoAudio(fn), fechar() }`, PCM 16 kHz LE em `aoAudio`); `ari.midiaExterna({ canal, host, formato })`, `ari.criarPonte()`, `ari.adicionarNaPonte(ponte, canais)`, `ari.destruirPonte(ponte)`, `ari.hangup(canal, motivo)`; o transcritor da Task 2 só pela forma `{ abrir({ aoFinal(texto), aoFim({ motivo, erro? }) }) → { enviar(pcm: Buffer), fechar(): Promise<void> } }`; a API pela forma `{ escutaInicio(id) → Promise<{ ok: boolean }>, escutaTrecho(id, texto) → Promise<unknown>, escutaFim(id, motivo) → Promise<unknown> }`.
- Produces:
  - `ari.espiar({ canal: string, espiao: string }) → Promise` = `client.channels.snoopChannel({ channelId: canal, snoopId: espiao, app: APP_STASIS, spy: 'in', whisper: 'none' })`.
  - `export const PREFIXO_SNOOP = 'prestare-ia-snoop-'`, `export const PREFIXO_ESCUTA = 'prestare-ia-escuta-'` (o prefixo `prestare-ia-` faz o serviço tratar os canais como "da IA": `registrarCanalIa`, `aoIniciar` e `derrubarCanaisIaOrfaos` já cobrem).
  - `export const JANELA_TRECHOS = 3`, `export const JANELA_MAX_CARACTERES = 600`.
  - `export function criarEscuta({ ari, api, abrirMidia, transcritor, registrarCanal, tetoMs, temporizador, log, uuid }) → { iniciar({ idChamada: number, canalOrigem: string }): Promise<{ ok: true } | { ok: false, motivo: 'recusada' | 'erro' }>, parar(motivo: 'chamada' | 'porteiro' | 'tempo' | 'erro'): Promise<void>, ativa(): boolean }`.
  - Motivos que vão a `api.escutaFim`: `'chamada' | 'porteiro' | 'tempo' | 'erro' | 'lotada'` (o `'lotada'` é do serviço, Task 3).

- [ ] **Step 1: Write the failing tests**

Em `test/ari.test.js`, acrescente `snoopChannel` ao `clienteFalso` e:

```js
test('espiar: snoop só da voz que entra pelo canal, sem sussurro, no Stasis prestare', async () => {
  const c = clienteFalso();
  await adaptarAri(c).espiar({ canal: 'fac1', espiao: 'prestare-ia-snoop-1' });
  assert.deepEqual(c.chamadas.at(-1), ['channels.snoopChannel',
    { channelId: 'fac1', snoopId: 'prestare-ia-snoop-1', app: 'prestare', spy: 'in', whisper: 'none' }]);
});
```

Em `test/escuta.test.js` (ARI, API, mídia e transcritor falsos; temporizador falso como o de `test/servico.test.js`; `uuid` fixo `'u1'`):

```js
test('montagem: pergunta à API antes de criar canal; snoop e escuta numa ponte própria; facial nunca entra em ponte', ...)
//   ops na ordem: escutaInicio(77) → registrarCanal('prestare-ia-escuta-u1') e ('prestare-ia-snoop-u1') ANTES de criá-los
//   → midiaExterna({ canal: 'prestare-ia-escuta-u1', host: '127.0.0.1:<porta>', formato: 'ulaw' })
//   → espiar({ canal: 'fac1', espiao: 'prestare-ia-snoop-u1' }) → criarPonte() → adicionarNaPonte('pe1', ['prestare-ia-snoop-u1', 'prestare-ia-escuta-u1'])
//   assert: nenhum adicionarNaPonte contém 'fac1'; iniciar devolve { ok: true }; ativa() === true
test('API recusa (ok false ou 404): nenhum canal, nenhuma mídia, { ok: false, motivo: "recusada" }', ...)
test('áudio da mídia vai ao transcritor; trecho final sai com a janela dos 3 últimos', ...)
//   aoFinal('meu cpf é cinco dois nove nove oito dois'), aoFinal('dois quatro sete dois cinco')
//   → api.escutaTrecho(77, 'meu cpf é cinco dois nove nove oito dois dois quatro sete dois cinco')
//   quarto trecho: o primeiro sai da janela; texto enviado nunca passa de 600 caracteres (corta pelo começo)
test('teto de tempo: aos tetoMs para com motivo "tempo" e avisa a API uma vez', ...)
test('transcritor cai (aoFim com erro): derruba snoop e escuta, destrói a ponte da escuta, fecha a mídia, escutaFim(77, "erro")', ...)
test('parar é idempotente: segunda chamada não repete hangup nem escutaFim; ativa() === false', ...)
test('falha no meio da montagem (espiar rejeita): o que já existe é derrubado e iniciar devolve { ok: false, motivo: "erro" }', ...)
test('nenhum texto transcrito vai ao log', ...)
//   log falso grava tudo; depois de aoFinal('meu cpf é 52998224725') nenhum argumento de log contém '52998224725' nem 'cpf'
```

- [ ] **Step 2: Run tests to verify they fail**

Run (em `click-cond-web/voz`): `node --test test/escuta.test.js test/ari.test.js`
Expected: FAIL — `Cannot find module '../src/escuta/escuta.js'` e `adaptarAri(...).espiar is not a function`.

- [ ] **Step 3: Implement `ari.espiar` and `criarEscuta` in `src/ari.js` / `src/escuta/escuta.js`**

`abrirMidia` é chamado sem argumentos (o dono passa uma fábrica com `formato: 'ulaw'` e sem `silencioAposFalaMs`). Cada operação de ARI com prazo de 5 s (mesmo padrão `prazo` de `src/ia/ponte-ia.js`); a saída (`parar`) nunca lança: fecha o transcritor, destrói a ponte da escuta, derruba snoop e escuta (`hangup`), fecha a mídia, desfaz `registrarCanal(canal, null)` e chama `api.escutaFim` uma vez. `registrarCanal(canal, aoCair)` com `aoCair = () => parar('erro')` para os dois canais. Erros de `escutaTrecho` só vão ao log como `[escuta ${id}] trecho não chegou à API: ${e.message}` (nunca o texto).

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/escuta.test.js test/ari.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/voz/src/escuta/escuta.js click-cond-web/voz/src/ari.js click-cond-web/voz/test/escuta.test.js click-cond-web/voz/test/ari.test.js
git commit -m "feat(voz): escuta isolada da chamada (snoop spy in + externalMedia numa ponte própria)"
```

---

### Task 2: voz — transcritor Amazon Transcribe Streaming (sa-east-1, pt-BR)

**Files:**
- Create: `click-cond-web/voz/src/escuta/transcribe.js`
- Modify: `click-cond-web/voz/package.json`, `click-cond-web/voz/package-lock.json`
- Test: `click-cond-web/voz/test/escuta-transcribe.test.js`

**Interfaces:**
- Consumes: nada das outras tarefas.
- Produces:
  - `export const BLOCO_BYTES = 3200` (100 ms de PCM 16 kHz), `export const FILA_MAX_BLOCOS = 50`.
  - `export function criarClienteTranscribe(regiao: string) → TranscribeStreamingClient`.
  - `export function criarTranscritor({ cliente, log, comando = (input) => new StartStreamTranscriptionCommand(input) }) → { abrir({ aoFinal(texto: string), aoFim({ motivo: 'normal' | 'erro', erro?: Error }) }) → { enviar(pcm: Buffer): void, fechar(): Promise<void> } }` — a forma que a Task 1 consome.

- [ ] **Step 1: Add the dependency**

Run (em `click-cond-web/voz`): `npm install @aws-sdk/client-transcribe-streaming`
Expected: `package.json` ganha `@aws-sdk/client-transcribe-streaming` (linha 3.x, como o `client-bedrock-runtime`) e o `package-lock.json` muda. O `instalar.sh` faz `npm ci --omit=dev` do lock: nada mais a listar para a dependência.

- [ ] **Step 2: Write the failing tests**

`cliente` falso: `send(cmd)` guarda `cmd.input`, consome `cmd.input.AudioStream` em segundo plano e devolve `{ TranscriptResultStream }` (gerador assíncrono controlado pelo teste).

```js
test('abre com pt-BR, pcm 16 kHz', ...)
//   assert.equal(input.LanguageCode, 'pt-BR'); input.MediaEncoding === 'pcm'; input.MediaSampleRateHertz === 16000
test('junta quadros de 640 B em blocos de 3200 B (100 ms) no AudioStream', ...)
//   enviar(10 × Buffer.alloc(640)) → AudioStream produz 2 { AudioEvent: { AudioChunk } } de 3200 B
test('só resultado final chama aoFinal (parcial é ignorado)', ...)
//   evento { TranscriptEvent: { Transcript: { Results: [{ IsPartial: true, Alternatives: [{ Transcript: 'meu no' }] }] } } } → nada
//   { IsPartial: false, Alternatives: [{ Transcript: 'meu nome é Érica' }] } → aoFinal('meu nome é Érica')
test('fila cheia descarta o bloco mais antigo (nunca cresce além de FILA_MAX_BLOCOS)', ...)
test('stream rejeita: aoFim({ motivo: "erro", erro }) uma vez; enviar depois disso não lança', ...)
test('fechar termina o AudioStream e resolve; aoFim({ motivo: "normal" })', ...)
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `node --test test/escuta-transcribe.test.js`
Expected: FAIL — `Cannot find module '../src/escuta/transcribe.js'`.

- [ ] **Step 4: Implement `criarClienteTranscribe` and `criarTranscritor` in `src/escuta/transcribe.js`**

`AudioStream` é um gerador assíncrono alimentado por uma fila com sinal de "tem dado" (promise trocada a cada `enviar`); `fechar` marca o fim e acorda o gerador. Log só de erro técnico (`e.name`), nunca de transcrição.

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test test/escuta-transcribe.test.js`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add click-cond-web/voz/src/escuta/transcribe.js click-cond-web/voz/test/escuta-transcribe.test.js click-cond-web/voz/package.json click-cond-web/voz/package-lock.json
git commit -m "feat(voz): transcritor Amazon Transcribe Streaming em sa-east-1 (pt-BR, só trechos finais)"
```

---

### Task 3: voz — escuta no ciclo da chamada (liga com o porteiro, tetos, fim com a chamada)

**Files:**
- Modify: `click-cond-web/voz/src/chamada.js` (`entrou`), `click-cond-web/voz/src/servico.js` (`criarServico`, `executarAcao`, objeto devolvido), `click-cond-web/voz/src/config.js` (`lerConfig`), `click-cond-web/voz/src/api.js` (`criarApi`), `click-cond-web/voz/src/controle.js` (`ROTA` e despacho), `click-cond-web/voz/src/index.js`, `click-cond-web/voz/deploy/instalar.sh` (lista `OPCIONAIS`), `click-cond-web/voz/README.md` (seção nova "Escuta do porteiro")
- Test: `click-cond-web/voz/test/chamada.test.js`, `click-cond-web/voz/test/servico.test.js`, `click-cond-web/voz/test/contas.test.js` (lerConfig), `click-cond-web/voz/test/ia-api.test.js`, `click-cond-web/voz/test/controle.test.js`

**Interfaces:**
- Consumes: `criarEscuta`, `PREFIXO_*` (Task 1); `criarTranscritor`, `criarClienteTranscribe` (Task 2).
- Produces:
  - Ação nova da máquina: `{ acao: 'iniciar_escuta' }`, emitida por `entrou()` logo depois de `{ acao: 'evento', evento: 'atendida', ... }`, só com `papel === 'portaria'` e tipo `facial_unidade`/`facial_portaria`.
  - `criarServico({ ..., escuta = null })` com `escuta: { ativa: boolean, max: number, criarEscuta({ registrarCanal }) → Escuta }`; métodos novos no serviço: `pararEscuta(id: number): boolean`, `ativasEscuta(): number`.
  - `lerConfig(env).escuta = { ativa, max, tetoS, regiao }` de `VOZ_ESCUTA_ATIVA`, `VOZ_ESCUTA_MAX` (padrão 5), `VOZ_ESCUTA_MAX_S` (padrão 300), `VOZ_ESCUTA_REGIAO` (padrão `sa-east-1`).
  - Cliente da API: `escutaInicio(id) → POST /interno/interfone/chamadas/:id/escuta/inicio {}`, `escutaTrecho(id, texto) → POST .../escuta/trecho { texto }`, `escutaFim(id, motivo) → POST .../escuta/fim { motivo }` (id inteiro positivo, senão rejeita sem ir à rede, como `ia()`).
  - Controle: `POST /controle/chamadas/:id/escuta-parar` → `servico.pararEscuta(id)`.

- [ ] **Step 1: Write the failing tests**

`test/chamada.test.js`:

```js
test('porteiro entra num facial: iniciar_escuta logo depois do evento atendida', ...)
//   facial_unidade transferida e facial_portaria: nomes(acoes) contém 'evento' e, imediatamente depois, 'iniciar_escuta'
test('sem escuta para morador, monitor, central e para chamadas sem facial', ...)
//   morador em facial_unidade, central em facial_portaria, portaria em unidade_portaria: !nomes(acoes).includes('iniciar_escuta')
//   morador chamado pela IA (entrouNaIa): também sem iniciar_escuta
```

`test/servico.test.js` (fábrica `escutaFalsa` que grava `iniciar`/`parar` e um `montar({ escuta })` que repassa a `criarServico`):

```js
test('porteiro atende facial: a ponte da chamada fica com 2 canais e a escuta inicia depois do evento atendida', ...)
//   ari.de('adicionarNaPonte') === [['adicionarNaPonte', 'p1', ['fac1', 'web1']]]
//   escuta.iniciadas === [{ idChamada: 77, canalOrigem: 'fac1' }]; api.evento atendida foi chamado antes de iniciar
test('VOZ_ESCUTA_ATIVA desligada: nenhuma escuta e nenhuma chamada à API de escuta', ...)
test('teto de simultaneidade: a 6ª chamada com max 5 não cria escuta e manda escutaFim(id, "lotada")', ...)
test('fim da chamada (origem desliga): escuta.parar("chamada") e a vaga volta', ...)
test('pararEscuta(id) do controle: parar("porteiro"); id sem escuta → false', ...)
test('escuta que falha ao iniciar não derruba a chamada nem a ponte', ...)
```

`test/contas.test.js`: `lerConfig` com só os obrigatórios → `escuta` `{ ativa: false, max: 5, tetoS: 300, regiao: 'sa-east-1' }`; com `VOZ_ESCUTA_ATIVA: '1', VOZ_ESCUTA_MAX: '2', VOZ_ESCUTA_MAX_S: '120'` → `{ ativa: true, max: 2, tetoS: 120, regiao: 'sa-east-1' }`; `VOZ_ESCUTA_MAX: '0'` → padrão 5.

`test/ia-api.test.js`: `escutaTrecho(77, 'x')` faz `POST https://api/.../interno/interfone/chamadas/77/escuta/trecho` com `{ texto: 'x' }` e `x-voz-token`; `escutaInicio('abc')` rejeita sem `fetch`.

`test/controle.test.js`: `POST /controle/chamadas/9/escuta-parar` com token chama `pararEscuta(9)` e responde como as outras ações; sem token, 401.

- [ ] **Step 2: Run tests to verify they fail**

Run (em `click-cond-web/voz`): `npm test`
Expected: FAIL nos testes novos (ação `iniciar_escuta` ausente, `escuta` ignorada, `escutaTrecho is not a function`, rota 404).

- [ ] **Step 3: Implement**

- `chamada.js`: em `entrou()`, empurra `{ acao: 'iniciar_escuta' }` depois do evento `atendida` quando `papel === 'portaria' && facialNoTerminal`.
- `servico.js`: `c.escuta = null` no registro; `case 'iniciar_escuta'`: com `!confEscuta.ativa` não faz nada; com `escutasAtivas.size >= max` manda `api.escutaFim(c.id, 'lotada')` (erro só no log) e sai; senão cria pela fábrica e roda, em `rastrear`, `c.eventos.then(() => escuta.iniciar({ idChamada: c.id, canalOrigem: c.origem }))` (o `atendida` chega à API antes do `inicio`); `desligar_tudo` chama `c.escuta?.parar('chamada')` antes de desligar os canais; a vaga é liberada quando `parar` resolve ou `iniciar` volta `ok: false`. Não segura a fila da chamada.
- `config.js`, `api.js`, `controle.js`: conforme o Interfaces.
- `index.js`: `const clienteTranscribe = criarClienteTranscribe(cfg.escuta.regiao)`; `escuta: { ativa: cfg.escuta.ativa, max: cfg.escuta.max, criarEscuta: ({ registrarCanal }) => criarEscuta({ ari, api, abrirMidia: () => abrirMidiaExterna({ log, formato: 'ulaw' }), transcritor: criarTranscritor({ cliente: clienteTranscribe, log }), registrarCanal, tetoMs: cfg.escuta.tetoS * 1000, log }) }`; `pararEscuta` no `servico` do `criarControle`; linha de log no boot: `[escuta] ligada: até N escutas, teto S s, região R` ou `[escuta] desligada (VOZ_ESCUTA_ATIVA)`.
- `deploy/instalar.sh`: acrescente `VOZ_ESCUTA_ATIVA VOZ_ESCUTA_MAX VOZ_ESCUTA_MAX_S VOZ_ESCUTA_REGIAO` ao `for nome in ...` da seção 1b (lista fixa dos opcionais lidos do SSM; sem isto a env nunca chega ao serviço).
- `README.md`: seção "Escuta do porteiro" com fluxo, envs, IAM (`transcribe:StartStreamTranscription`) e "como desligar" (apagar `/prestare/voz/VOZ_ESCUTA_ATIVA` e redeploy).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test` e `bash -n deploy/instalar.sh`
Expected: PASS em tudo; `bash -n` sem saída.

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/voz/src click-cond-web/voz/test click-cond-web/voz/deploy/instalar.sh click-cond-web/voz/README.md
git commit -m "feat(voz): escuta liga quando o porteiro entra no facial, com tetos por env e fim junto com a chamada"
```

---

### Task 4: API — extração de nome e CPF da fala

**Files:**
- Create: `click-cond-web/apps/api/src/app/interfone/fala-escutada.ts`
- Modify: `click-cond-web/apps/api/src/app/interfone/documento-falado.ts` (exportar `DIGITO_FALADO`)
- Test: `click-cond-web/apps/api/src/app/interfone/fala-escutada.spec.ts`

**Interfaces:**
- Consumes: `DIGITO_FALADO` (`documento-falado.ts`), `textoSimples` (`unidade-falada.ts`), `nomeProprio` (`nome-falado.ts`), `cpfValido` (`../common/documento.util`).
- Produces:
  - `export interface SugestoesFala { nome?: string; cpf?: string }` (`cpf` só os 11 dígitos).
  - `export function cpfNaFala(texto: string): string | null` — percorre os tokens (algarismos, grupos de algarismos e `DIGITO_FALADO`; ignora "ponto", "traço", "hífen", "barra" e a pontuação), forma sequências contínuas de dígitos e devolve a primeira janela de exatamente 11 dígitos consecutivos com `cpfValido`; palavra que não é dígito quebra a sequência.
  - `export function nomeNaFala(texto: string): string | null` — gatilhos "meu nome é", "me chamo", "sou o/a", "aqui é o/a", "sou"; pega até 4 palavras só de letras depois do gatilho, parando em pontuação, em "e" e em palavras de parada (`vim`, `vou`, `to`, `tô`, `estou`, `quero`, `preciso`, `pra`, `para`, `do`, `apartamento`, `apto`, `bloco`, `meu`, `minha`, `cpf`, `rg`); descarta se a primeira palavra estiver em `NAO_NOME` (`entregador(a)`, `prestador(a)`, `visita`, `visitante`, `eu`, `morador(a)`, `amigo(a)`, `parente`, `tecnico`, `motoboy`, `ifood`, `uber`, `correio(s)`); devolve `nomeProprio(...)`. Partículas `de/da/dos/das` no meio do nome ficam.
  - `export function sugestoesDaFala(texto: unknown): SugestoesFala` — texto não-string ou vazio → `{}`.

- [ ] **Step 1: Write the failing test**

```ts
describe('fala-escutada', () => {
  it('CPF por extenso com dígito válido', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('CPF em algarismos com pontuação e em grupos', () => {
    expect(cpfNaFala('é 529.982.247-25')).toBe('52998224725');
    expect(cpfNaFala('529 982 247 25')).toBe('52998224725');
  });
  it('CPF ditado em dois trechos juntados pela janela do voz (pontuação entre eles não quebra a sequência)', () => {
    expect(cpfNaFala('meu cpf é cinco dois nove nove oito dois. Dois quatro sete dois cinco')).toBe('52998224725');
  });
  it('dígito verificador errado, 10 dígitos, unidade e telefone: nada', () => {
    expect(cpfNaFala('cinco dois nove nove oito dois dois quatro sete dois seis')).toBeNull();
    expect(cpfNaFala('529 982 247 2')).toBeNull();
    expect(cpfNaFala('apartamento 106 bloco 2')).toBeNull();
    expect(cpfNaFala('meu telefone é 17 99660 8148')).toBeNull();
  });
  it('nome pelos gatilhos, em nome próprio', () => {
    expect(nomeNaFala('oi, meu nome é érica dos santos, vim ver a ana')).toBe('Érica dos Santos');
    expect(nomeNaFala('sou o carlos eduardo do 106')).toBe('Carlos Eduardo');
    expect(nomeNaFala('aqui é a maria')).toBe('Maria');
    expect(nomeNaFala('me chamo joão pedro e vim entregar')).toBe('João Pedro');
  });
  it('sem gatilho ou com papel no lugar do nome: nada', () => {
    expect(nomeNaFala('vim entregar um pacote')).toBeNull();
    expect(nomeNaFala('sou entregador do ifood')).toBeNull();
    expect(nomeNaFala('sou eu')).toBeNull();
  });
  it('sugestoesDaFala junta os dois e ignora entrada que não é texto', () => {
    expect(sugestoesDaFala('meu nome é érica, cpf 529.982.247-25')).toEqual({ nome: 'Érica', cpf: '52998224725' });
    expect(sugestoesDaFala(42)).toEqual({});
    expect(sugestoesDaFala('   ')).toEqual({});
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run (em `click-cond-web`): `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/fala-escutada.spec.ts`
Expected: FAIL — `Cannot find module './fala-escutada'`.

- [ ] **Step 3: Implement `cpfNaFala`, `nomeNaFala`, `sugestoesDaFala` in `fala-escutada.ts`; export `DIGITO_FALADO` in `documento-falado.ts`**

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/fala-escutada.spec.ts apps/api/src/app/interfone/documento-falado.spec.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/api/src/app/interfone/fala-escutada.ts click-cond-web/apps/api/src/app/interfone/fala-escutada.spec.ts click-cond-web/apps/api/src/app/interfone/documento-falado.ts
git commit -m "feat(interfone): extração de nome e CPF (só dígito válido) da fala escutada"
```

---

### Task 5: API — rotas internas da escuta e evento só para o porteiro que atendeu

**Files:**
- Create: `click-cond-web/apps/api/src/app/interfone/interfone-escuta.service.ts`, `click-cond-web/apps/api/src/app/interfone/interfone-escuta-interno.controller.ts`
- Modify: `click-cond-web/apps/api/src/app/realtime/realtime.gateway.ts` (`salaPorteiro`, `handleConnection`, `emitirPorteiro`), `click-cond-web/apps/api/src/app/interfone/voz-controle.client.ts` (`pararEscuta`), `click-cond-web/apps/api/src/app/interfone/interfone.module.ts`
- Test: `click-cond-web/apps/api/src/app/interfone/interfone-escuta.spec.ts`, `click-cond-web/apps/api/src/app/realtime/realtime.gateway.spec.ts`, `click-cond-web/apps/api/src/app/interfone/interfone.module.spec.ts`

**Interfaces:**
- Consumes: `sugestoesDaFala` (Task 4); `InterfoneService.carregar(id)` (devolve a chamada com `condominio` e `facial`); `iaAtende` (`ia-portao.ts`); `assertVozToken` (`voz-token.util.ts`).
- Produces:
  - `export const salaPorteiro = (idFuncionario: number) => \`porteiro:${idFuncionario}\``; o porteiro (`tipo_sub === 'funcionario_portaria'`) entra nela no `handleConnection` com o id de `idFuncionarioPortariaDoToken(payload)`; `emitirPorteiro(idFuncionario: number, evento: string, dados: unknown): void`.
  - `export type EstadoEscuta = 'ouvindo' | 'indisponivel' | 'encerrada'`.
  - Eventos Socket.IO (só na sala `porteiro:<atendida_por_id>`): `interfone:escuta` `{ id: number; estado: EstadoEscuta }` e `interfone:sugestao` `{ id: number; nome?: string; cpf?: string }`.
  - `export function escutaPermitida(c): boolean` = `c.estado === 'atendida' && c.atendida_por_tipo === 'portaria' && ['facial_unidade','facial_portaria'].includes(c.tipo) && iaAtende(c)`.
  - `InterfoneEscutaService`: `inicio(id: number): Promise<{ ok: true } | { ok: false; motivo: 'fora_do_escopo' }>` (permitida → emite `ouvindo`); `trecho(id: number, texto: unknown): Promise<{ ok: true }>` (400 `texto` não-string ou > `TRECHO_MAX = 1000`; fora do escopo → `{ ok: true }` sem emitir; com sugestão não vazia → emite `interfone:sugestao`); `fim(id: number, motivo: unknown): Promise<{ ok: true }>` (`lotada`/`erro` → `indisponivel`; `tempo`/`porteiro`/`chamada` → `encerrada`; outro → 400). Chamada inexistente → 404.
  - `InterfoneEscutaInternoController` em `interno/interfone/chamadas/:id/escuta` (`POST inicio | trecho | fim`), com `@Public()`, `@SkipThrottle({ short: true, medium: true })`, `@SkipAudit()`, `Cache-Control: no-store`, `assertVozToken` antes de tudo, `@HttpCode(200)`.
  - `VozControleClient.pararEscuta(id: number): Promise<boolean>` → `post(id, 'escuta-parar', {})`.

- [ ] **Step 1: Write the failing tests**

`interfone-escuta.spec.ts` (Prisma não é tocado: `carregar` e `realtime` falsos; env `IA_PORTAO_CONDOMINIOS='1'`; chamada base `{ id: 9, id_condominio: 1, tipo: 'facial_portaria', estado: 'atendida', atendida_por_tipo: 'portaria', atendida_por_id: 3, condominio: { central_contratada: 1, ia_portao_ativa: 1 } }`):

```ts
it('inicio dentro do escopo: { ok: true } e interfone:escuta ouvindo só para porteiro:3', ...)
//   expect(rt.emitirPorteiro).toHaveBeenCalledWith(3, 'interfone:escuta', { id: 9, estado: 'ouvindo' }); emitirPortaria não chamado
it('inicio fora do escopo (condomínio fora da lista, atendida pelo morador/central, unidade_portaria, ainda na portaria): { ok: false, motivo: "fora_do_escopo" }, nada emitido', ...)
it('trecho com nome e CPF: interfone:sugestao { id, nome, cpf } só para o porteiro que atendeu', ...)
//   trecho(9, 'meu nome é érica, cpf 529.982.247-25') → emitirPorteiro(3, 'interfone:sugestao', { id: 9, nome: 'Érica', cpf: '52998224725' })
it('trecho sem sugestão não emite; trecho com CPF de dígito errado não emite cpf', ...)
it('trecho depois de a chamada encerrar: { ok: true } sem emitir', ...)
it('texto que não é string ou com mais de 1000 caracteres → 400', ...)
it('fim: lotada/erro → indisponivel; tempo/porteiro/chamada → encerrada; motivo estranho → 400', ...)
it('nenhum log com o texto do trecho', ...)
//   espia o Logger; depois de trecho(9, '... 52998224725 ...') nenhuma chamada de log contém '52998224725'
it('controller: sem x-voz-token → 401 antes de carregar a chamada', ...)
```

`realtime.gateway.spec.ts`, no teste "porteiro entra também na sala da portaria": `expect(s.join).toHaveBeenCalledWith('porteiro:<sub do token>')`; o síndico no console não entra em `porteiro:*`. Teste novo: `emitirPorteiro(3, 'x', { a: 1 })` chama `server.to('porteiro:3').emit('x', { a: 1 })`.

`interfone.module.spec.ts`: o módulo resolve `InterfoneEscutaService` (o `RealtimeGateway` falso ganha `emitirPorteiro`).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/interfone-escuta.spec.ts apps/api/src/app/realtime/realtime.gateway.spec.ts apps/api/src/app/interfone/interfone.module.spec.ts`
Expected: FAIL — módulo `./interfone-escuta.service` ausente; `join` sem `porteiro:*`.

- [ ] **Step 3: Implement the service, controller, gateway room and `pararEscuta`; register in `InterfoneModule`**

- [ ] **Step 4: Run tests and typecheck**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone apps/api/src/app/realtime` e `npx tsc --noEmit -p apps/api/tsconfig.app.json`
Expected: PASS; `tsc` sem erros.

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/api/src/app/interfone/interfone-escuta.service.ts click-cond-web/apps/api/src/app/interfone/interfone-escuta-interno.controller.ts click-cond-web/apps/api/src/app/interfone/interfone-escuta.spec.ts click-cond-web/apps/api/src/app/interfone/interfone.module.ts click-cond-web/apps/api/src/app/interfone/interfone.module.spec.ts click-cond-web/apps/api/src/app/interfone/voz-controle.client.ts click-cond-web/apps/api/src/app/realtime/realtime.gateway.ts click-cond-web/apps/api/src/app/realtime/realtime.gateway.spec.ts
git commit -m "feat(interfone): rotas internas da escuta e sugestões só para o porteiro que atendeu (sala porteiro:<id>)"
```

---

### Task 6: API — cadastro do visitante pelo porteiro no serviço de cadastro

**Files:**
- Modify: `click-cond-web/apps/api/src/app/interfone/interfone-cadastro.service.ts`
- Test: `click-cond-web/apps/api/src/app/interfone/interfone-cadastro.spec.ts` (use o banco falso de `banco-falso.spec.ts`, como os testes existentes)

**Interfaces:**
- Consumes: os privados existentes `semelhancaComBloqueado`, `pessoaNova`, `consentirESincronizar`, `subirFoto`, `temVisitaAberta`, `syncRosto`; `ehFotoDeRosto` (`foto-rosto.ts`); `janelaAteOFimDoDia`, `gerarPinUnicoVisita`, `contextoVisita`/`vigenteParaEntrada`, `diaSemanaBrt`.
- Produces:
  - `export const CATEGORIA_PORTARIA_INTERFONE = 'Portaria (interfone)'`.
  - `export const declarantePortaria = (nomePorteiro: string) => \`Porteiro ${nomePorteiro} (o visitante, de viva voz)\``.
  - `export interface EntradaCadastroPortaria { idChamada: number; idCondominio: number; idApartamento: number; nome: string; cpf: string | null; tipo: 'visita' | 'servico'; consentimentoRosto: boolean; porteiro: { uid: number; nome: string }; assistido: { nome: boolean; cpf: boolean } }`.
  - `export type ResultadoCadastroPortaria = { ok: true; idVisita: number; idPessoa: number; nomePessoa: string; tipoPessoa: 'visitante' | 'prestador'; pin: string | null } | { ok: false; motivo: 'pessoa_bloqueada' }`.
  - `async cadastrarPelaPortaria(e: EntradaCadastroPortaria): Promise<ResultadoCadastroPortaria>` — lança `ServiceUnavailableException('bloqueio_indisponivel')` quando não consegue conferir o bloqueio.
  - Refatoração: `pessoaDoPedido(p, nome)` passa a delegar a `private pessoaPeloDocumento(idCondominio: number, documento: string | null, nome: string, rotulo: string)` (mesma regra: CPF/documento + primeiro nome, ou CPF válido único + sobrenomes); o log usa `rotulo` (`pedido 7` / `chamada 9`).

Regras de `cadastrarPelaPortaria` (na ordem):
1. `nome = nomeProprio(e.nome)`; bloqueio por `semelhancaComBloqueado(idCondominio, nome, cpf)` — `exato` ou `parecido` → auditoria `INTERFONE_CADASTRO_RECUSADO` (autor `funcionario_portaria`, `detalhes: { origem: 'portaria_interfone', id_chamada, motivo: 'pessoa_bloqueada' }`) e `{ ok: false, motivo: 'pessoa_bloqueada' }`; erro do banco → 503 `bloqueio_indisponivel`.
2. Identidade por `pessoaPeloDocumento`. Pessoa reaproveitada nunca tem nome nem documento reescritos.
3. Foto: a da chamada (`Interfone_Chamadas.foto`) só se `ehFotoDeRosto(foto, storage)`; rosto só com `consentimentoRosto && fotoAprovada` (e, na reaproveitada, só com `nomesBatem` e sem visita aberta — mesma regra do pedido).
4. Visita aberta e vigente agora da Pessoa na unidade → reaproveita (sem visita nova).
5. Senão Visita nova por `visitas.criarVisita`: `user: null`, `is_visitante`/`is_prestador` pelo tipo, janela `janelaAteOFimDoDia(agora)`, `codigo_acesso: gerarPinUnicoVisita`, `liberado: 1`, `dias_semana: diaSemanaBrt(agora)`, `categorias: CATEGORIA_PORTARIA_INTERFONE`.
6. Pessoa nova: `doc_identificacao` = CPF só quando nenhuma Pessoa do condomínio já tem esse documento (senão nasce sem documento, como na portaria virtual).
7. Consentimento: `consentimentos.registrar({ ..., biometria: true, maiorIdade: true, declaradoPorId: null, declaradoPorNome: declarantePortaria(porteiro.nome) })` antes do sync.
8. Auditoria `CREATE` em `visitantes`, autor `funcionario_portaria`/`porteiro.uid`, descrição `Visitante "<nome>" cadastrado pela portaria (interfone) para <unidade> até 23:59 por <porteiro>` (prestador quando `servico`), `detalhes: { origem: 'portaria_interfone', id_chamada, id_pessoa, consentimento_rosto, assistido_pela_ia: assistido.nome || assistido.cpf, campos_sugeridos: [...] }` — nunca o CPF.

- [ ] **Step 1: Write the failing tests**

```ts
describe('cadastrarPelaPortaria', () => {
  it('Pessoa nova com o CPF, Visita até 23:59 sem morador, categoria Portaria (interfone), PIN', ...)
  //   visitas.criarVisita chamado com user: null, categorias: 'Portaria (interfone)', liberado: 1; resultado ok com pin
  it('CPF já de outra Pessoa com primeiro nome diferente: Pessoa nova SEM documento', ...)
  it('CPF + primeiro nome batendo: reaproveita a Pessoa sem reescrever nome', ...)
  it('visita aberta e vigente na unidade: reaproveita, sem visita nova', ...)
  it('bloqueado (exato ou parecido): nada criado, auditoria INTERFONE_CADASTRO_RECUSADO, { ok: false, motivo: "pessoa_bloqueada" }', ...)
  it('bloqueio sem conferir (findMany rejeita): 503 bloqueio_indisponivel', ...)
  it('rosto só com consentimento E foto aprovada (interfone/rosto/); declarante é o porteiro', ...)
  //   consentimentos.registrar chamado com declaradoPorNome: 'Porteiro Carlos (o visitante, de viva voz)'; facial.syncPessoa chamado
  //   sem consentimento ou com a foto do começo da chamada: nem registrar nem syncPessoa
  it('auditoria marca assistido_pela_ia e nunca leva o CPF', ...)
  //   JSON.stringify(auditoria.registrar.mock.calls) não contém '52998224725'
  it('pedido da portaria virtual continua igual (pessoaDoPedido delega)', ...) // os testes existentes do arquivo seguem passando
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/interfone-cadastro.spec.ts`
Expected: FAIL — `cadastrarPelaPortaria is not a function`.

- [ ] **Step 3: Implement `cadastrarPelaPortaria` and the `pessoaPeloDocumento` refactor**

- [ ] **Step 4: Run tests and typecheck**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/interfone-cadastro.spec.ts apps/api/src/app/interfone/interfone-pedidos.spec.ts` e `npx tsc --noEmit -p apps/api/tsconfig.app.json`
Expected: PASS; `tsc` sem erros.

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/api/src/app/interfone/interfone-cadastro.service.ts click-cond-web/apps/api/src/app/interfone/interfone-cadastro.spec.ts
git commit -m "feat(interfone): cadastro do visitante pelo porteiro reaproveitando as regras da portaria virtual"
```

---

### Task 7: API — rotas do porteiro: cadastrar, cadastrar e abrir, foto, parar escuta

**Files:**
- Create: `click-cond-web/apps/api/src/app/interfone/cadastro-portaria.ts`
- Modify: `click-cond-web/apps/api/src/app/interfone/interfone-acoes.service.ts` (`abrir`, métodos novos, construtor com `@Optional() InterfoneCadastroService` e `@Optional() InterfoneFotoService`), `click-cond-web/apps/api/src/app/interfone/interfone-portaria.controller.ts`, `click-cond-web/apps/api/src/app/interfone/interfone.service.ts` (`emitirChamadaPortaria`, `emitirEncaminhada`, `emitirParaPortaria`: campo `portao`)
- Test: `click-cond-web/apps/api/src/app/interfone/cadastro-portaria.spec.ts`, `click-cond-web/apps/api/src/app/interfone/interfone-acoes.spec.ts`, `click-cond-web/apps/api/src/app/interfone/interfone-controllers.spec.ts`, `click-cond-web/apps/api/src/app/interfone/interfone.service.spec.ts`

**Interfaces:**
- Consumes: `cadastrarPelaPortaria`, `ResultadoCadastroPortaria` (Task 6); `VozControleClient.pararEscuta` (Task 5); `InterfoneFotoService.fotoDoRosto(idChamada) → RespostaFotoRosto`; `chamadaNaJanelaDoPedido` (mesmo arquivo).
- Produces:
  - `export interface CadastroPortariaCorpo { nome: string; cpf: string | null; tipo: 'visita' | 'servico' | 'entrega'; id_apartamento: number | null; consentimento_rosto: boolean; abrir: boolean; assistido: { nome: boolean; cpf: boolean } }`.
  - `export function validarCadastroPortaria(body: unknown): CadastroPortariaCorpo` — 400 `{ motivo }`: `nome_obrigatorio` (2 a 120 caracteres depois do trim), `cpf_invalido` (presente e não `cpfValido`; guarda só dígitos), `tipo_invalido`, `id_apartamento` (presente e não inteiro positivo); booleanos ausentes → false.
  - `abrir(id: number, quem: Quem, motivo?: MotivoAberturaPedido | null, ctx?: ContextoAbertura)` — com `ctx`, o evento de acesso usa ele (porteiro abrindo pelo cadastro).
  - `export type RespostaCadastroPortaria = { ok: true; id_visita: number | null; pin: string | null; aberto: boolean | null; motivo_abrir?: string } | { ok: false; motivo: 'pessoa_bloqueada' | 'chamada_nao_atendida' | 'atendida_por_outro' | 'chamada_expirada' | 'sem_portao' | 'unidade_obrigatoria' }`.
  - `cadastrarNaChamada(id: number, quem: QuemPortaria, corpo: CadastroPortariaCorpo): Promise<RespostaCadastroPortaria>`; `fotoNaChamada(id: number, quem: QuemPortaria): Promise<{ ok: true; foto_url: string | null } | { ok: false; motivo: string }>`; `pararEscuta(id: number, quem: QuemPortaria): Promise<{ ok: boolean }>`.
  - Rotas (`@SkipAudit()`, `@HttpCode(200)`, `this.porteiro(user)`): `POST interfone/portaria/chamadas/:id/cadastro` (corpo por `validarCadastroPortaria`), `POST .../:id/foto`, `POST .../:id/escuta/parar`.
  - `interfone:chamada` ganha `portao: string | null` (= `c.facial?.nome ?? null`) em `emitirChamadaPortaria` e `emitirEncaminhada`; `emitirParaPortaria` aceita `portao?: string | null` (o `ligarPortaria` não manda).

Regras de `cadastrarNaChamada` (na ordem):
1. `assertModulo`; chamada existe (`chamada_nao_encontrada` → 404); `assertPodeVer`; tipo com portão senão `sem_portao`; `atendida_por_tipo === 'portaria' && atendida_por_id === quem.uid` senão `atendida_por_outro`.
2. Com `abrir`: `estado === 'atendida'` senão `chamada_nao_atendida`. Sem `abrir`: `estado === 'atendida'` ou `chamadaNaJanelaDoPedido(c, agora)` (até 5 min depois do fim) senão `chamada_expirada`.
3. Unidade: `facial_unidade` usa `c.id_apartamento` (corpo ignorado); `facial_portaria` exige `corpo.id_apartamento` do mesmo condomínio, senão `unidade_obrigatoria`.
4. `entrega`: sem Pessoa/Visita; só abre (se `abrir`) com `ctx { origem: 'interfone', tipoPessoa: 'entregador', idPessoa: null, nomePessoa: '<nome> (liberado por <porteiro>)' }`; sem `abrir` → `{ ok: true, id_visita: null, pin: null, aberto: null }`.
5. `visita`/`servico`: `cadastrarPelaPortaria(...)`; `pessoa_bloqueada` → devolve sem abrir; 503 propaga.
6. Com `abrir` e cadastro ok: `abrir(id, quem, null, { origem: 'interfone', tipoPessoa, idPessoa, nomePessoa: '<nome da Pessoa> (liberado por <porteiro>)' })` (corte em 200); abriu → `Visitas.data_entrada` = `segundoCheio(agora)` se ainda nula; não abriu → `aberto: false, motivo_abrir` = o motivo do `abrir`.
7. Sempre no fim (sucesso): `voz.pararEscuta(id)` em segundo plano (falha só no log).

- [ ] **Step 1: Write the failing tests**

`cadastro-portaria.spec.ts`:

```ts
it('aceita o corpo completo e normaliza o CPF para dígitos', () => {
  expect(validarCadastroPortaria({ nome: ' Érica ', cpf: '529.982.247-25', tipo: 'visita', consentimento_rosto: true, abrir: true, assistido: { nome: true } }))
    .toEqual({ nome: 'Érica', cpf: '52998224725', tipo: 'visita', id_apartamento: null, consentimento_rosto: true, abrir: true, assistido: { nome: true, cpf: false } });
});
it('nome curto, CPF com dígito errado, tipo desconhecido e unidade não inteira → 400 com o motivo', ...)
```

`interfone-acoes.spec.ts` (mesmos falsos do arquivo; `cadastro` falso devolve `{ ok: true, idVisita: 70, idPessoa: 5, nomePessoa: 'Érica', tipoPessoa: 'visitante', pin: '123456' }`):

```ts
it('cadastrar e abrir: cadastra, abre com o nome da Pessoa e "liberado por", marca a entrada e para a escuta', ...)
//   facial.abrirDispositivoInterno chamado com { origem: 'interfone', tipoPessoa: 'visitante', idPessoa: 5, nomePessoa: 'Érica (liberado por Carlos)' }
//   resposta { ok: true, id_visita: 70, pin: '123456', aberto: true }; voz.pararEscuta(9) chamado
it('bloqueado: não abre, { ok: false, motivo: "pessoa_bloqueada" }', ...)
it('outro porteiro, morador ou central atendeu: atendida_por_outro, nada cadastrado', ...)
it('chamada encerrada há 2 min: Cadastrar funciona; Cadastrar e abrir → chamada_nao_atendida; há 6 min → chamada_expirada', ...)
it('facial_portaria sem id_apartamento → unidade_obrigatoria; unidade de outro condomínio → unidade_obrigatoria', ...)
it('facial_unidade ignora o id_apartamento do corpo e usa o da chamada', ...)
it('entrega: nada cadastrado; abre com tipoPessoa entregador', ...)
it('portão não abriu (agente fora): cadastro fica, aberto false e motivo_abrir', ...)
it('foto: só quem atendeu, chamada atendida; devolve foto_url da chamada depois de fotoDoRosto ok; motivo do rosto repassado', ...)
it('pararEscuta: só quem atendeu; repassa ao voz', ...)
```

`interfone-controllers.spec.ts`: `cadastro`, `foto` e `pararEscuta` repassam `{ papel: 'portaria', uid: 3, nome: 'Carlos', idCondominio: 1 }`; síndico no console e morador → 403 /porteiro/; corpo inválido → 400 antes de chamar o serviço.

`interfone.service.spec.ts`: `interfone:chamada` do facial transferido leva `portao: <nome do facial>`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone/cadastro-portaria.spec.ts apps/api/src/app/interfone/interfone-acoes.spec.ts apps/api/src/app/interfone/interfone-controllers.spec.ts apps/api/src/app/interfone/interfone.service.spec.ts`
Expected: FAIL — módulo `./cadastro-portaria` ausente; `cadastrarNaChamada is not a function`; `portao` ausente.

- [ ] **Step 3: Implement validation, service methods, `abrir` with `ctx`, routes and the `portao` field**

- [ ] **Step 4: Run the interfone suite and typecheck**

Run: `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone apps/api/src/app/realtime` e `npx tsc --noEmit -p apps/api/tsconfig.app.json`
Expected: PASS; `tsc` sem erros.

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/api/src/app/interfone/cadastro-portaria.ts click-cond-web/apps/api/src/app/interfone/cadastro-portaria.spec.ts click-cond-web/apps/api/src/app/interfone/interfone-acoes.service.ts click-cond-web/apps/api/src/app/interfone/interfone-acoes.spec.ts click-cond-web/apps/api/src/app/interfone/interfone-portaria.controller.ts click-cond-web/apps/api/src/app/interfone/interfone-controllers.spec.ts click-cond-web/apps/api/src/app/interfone/interfone.service.ts click-cond-web/apps/api/src/app/interfone/interfone.service.spec.ts
git commit -m "feat(interfone): porteiro cadastra o visitante na ligação (cadastrar / cadastrar e abrir, foto, parar escuta)"
```

---

### Task 8: portaria-web — chamada encaixada (coluna ≥ 1100 px, faixa recolhível < 1100 px)

**Files:**
- Modify: `click-cond-web/apps/portaria-web/src/app/interfone/painel-chamada.component.ts`, `click-cond-web/apps/portaria-web/src/app/shell/shell.component.ts`, `click-cond-web/apps/portaria-web/src/app/interfone/interfone.api.ts` (`EventoChamada.portao?`), `click-cond-web/apps/portaria-web/src/app/interfone/interfone.testing.ts` (`portao` nas chamadas de exemplo e `matchMedia` falso)
- Test: `click-cond-web/apps/portaria-web/src/app/interfone/painel-chamada.component.spec.ts`

**Interfaces:**
- Consumes: `portao` do `interfone:chamada` (Task 7).
- Produces:
  - `export const LARGURA_COLUNA_PX = 1100`.
  - No componente: `readonly modo = signal<'coluna' | 'faixa'>(...)` (de `window.matchMedia('(min-width: 1100px)')`, ouvinte `change` grava no signal; removido no `ngOnDestroy`); `readonly recolhido = signal(false)`; `alternarRecolhido(): void`; `readonly portao = computed(() => emChamada()?.portao || 'Portão')`.
  - Host: `class: 'contents'` (o `aria-live` fica sempre no DOM). O contêiner visível tem `data-teste="painel-interfone"` e `[attr.data-modo]="modo()"`:
    - `coluna`: elemento em fluxo, filho do flex do shell: `w-[380px] shrink-0 h-screen overflow-y-auto border-l border-[var(--line-100)] bg-[var(--bg-100)]` (some com `hidden` quando `!visivel()`: o conteúdo volta à largura toda).
    - `faixa`: `fixed inset-x-0 bottom-0 z-[200] max-h-[75dvh] overflow-y-auto border-t` com alça "Recolher"/"Expandir" (`aria-expanded`); recolhida mostra só uma barra com `portao()`, o tempo (`situacao()`), "Abrir portão" e "Encerrar".
  - Ordem dentro do contêiner: card(s) de toque no topo; durante a ligação: vídeo, ações e (Task 9) o cadastro.
  - Shell: `<app-painel-chamada />` continua como último filho do `div` flex; o `main` continua `flex-1 min-w-0` (a coluna o empurra).

- [ ] **Step 1: Write the failing tests**

No `render`, antes de criar o componente, instale `window.matchMedia` falso pela largura (`larguraFalsa(1440)` → `matches: true`; 1024 e 390 → `false`; guarda o ouvinte `change`).

```ts
it.each([[1440, 'coluna'], [1024, 'faixa'], [390, 'faixa']])('largura %i → modo %s', (largura, modo) => {
  // render com chamada tocando → el.querySelector('[data-teste="painel-interfone"]').getAttribute('data-modo') === modo
});
it('coluna: contêiner em fluxo (sem fixed) e escondido quando não há nada', ...)
//   classList contém 'w-[380px]' e não contém 'fixed'; sem chamada nem aviso → classList contém 'hidden'
it('faixa: fixed embaixo; recolher deixa só portão, tempo, Abrir portão e Encerrar', ...)
//   em chamada de facial com portao 'Portão Social': clicar "Recolher" → vídeo escondido, texto 'Portão Social' visível,
//   botao('ABRIR PORTÃO') e botao('ENCERRAR') presentes, botao('MUDO') ausente
it('virar a largura com a página aberta troca o modo (callback do matchMedia grava em signal)', ...)
it('anúncio do leitor de tela continua no DOM com o painel escondido', ...)
```

Os testes que já existem no arquivo continuam passando (mesmos botões e textos).

- [ ] **Step 2: Run test to verify it fails**

Run (em `click-cond-web`): `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/interfone/painel-chamada.component.spec.ts`
Expected: FAIL — `data-modo` ausente.

- [ ] **Step 3: Implement `modo`, `recolhido`, `portao`, the two layouts and the `portao` field in `EventoChamada`**

Remova o `fixed top-[64px] … min-[900px]:w-[380px]` atual. Na faixa, nada de `top`: ela não cobre a barra do topo nem o menu. Mantenha o `<audio>` e o `<video>` sempre no DOM (o store registra os elementos uma vez no `ngAfterViewInit`); recolher só esconde com `hidden`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/interfone apps/portaria-web/src/app/shell`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/portaria-web/src/app/interfone/painel-chamada.component.ts click-cond-web/apps/portaria-web/src/app/interfone/painel-chamada.component.spec.ts click-cond-web/apps/portaria-web/src/app/interfone/interfone.api.ts click-cond-web/apps/portaria-web/src/app/interfone/interfone.testing.ts click-cond-web/apps/portaria-web/src/app/shell/shell.component.ts
git commit -m "feat(portaria-web): chamada do interfone encaixada — coluna que empurra o conteúdo (>=1100 px) e faixa recolhível"
```

---

### Task 9: portaria-web — formulário de cadastro na ligação com as sugestões da IA

**Files:**
- Create: `click-cond-web/apps/portaria-web/src/app/interfone/cadastro-chamada.component.ts`
- Modify: `click-cond-web/apps/portaria-web/src/app/interfone/interfone.api.ts`, `click-cond-web/apps/portaria-web/src/app/interfone/interfone.store.ts`, `click-cond-web/apps/portaria-web/src/app/interfone/painel-chamada.component.ts` (monta `<app-cadastro-chamada />` e conta `store.cadastro()` em `visivel`), `click-cond-web/apps/portaria-web/src/app/interfone/interfone.testing.ts` (stubs `cadastrar`, `foto`, `pararEscuta`)
- Test: `click-cond-web/apps/portaria-web/src/app/interfone/cadastro-chamada.component.spec.ts`, `click-cond-web/apps/portaria-web/src/app/interfone/interfone.store.spec.ts`

**Interfaces:**
- Consumes: eventos `interfone:escuta` / `interfone:sugestao` (Task 5); rotas `cadastro`, `foto`, `escuta/parar` e `RespostaCadastroPortaria` (Task 7); `ApartamentosApi.list(search)` (`apartamentos/apartamentos.service.ts`) para o seletor de unidade.
- Produces:
  - `interfone.api.ts`: `type EstadoEscuta = 'ouvindo' | 'indisponivel' | 'encerrada'`; `interface EventoEscuta { id: number; estado: EstadoEscuta }`; `interface EventoSugestao { id: number; nome?: string; cpf?: string }`; `interface CorpoCadastro` (= `CadastroPortariaCorpo` da Task 7); `type RespostaCadastro` (= `RespostaCadastroPortaria`); `interface RespostaFoto { ok: boolean; motivo?: string; foto_url?: string | null }`; `cadastrar(id: number, corpo: CorpoCadastro): Observable<RespostaCadastro>`, `foto(id: number): Observable<RespostaFoto>`, `pararEscuta(id: number): Observable<{ ok: boolean }>`.
  - Store: `interface CadastroChamada { chamada: ChamadaConsole; escuta: EstadoEscuta | null; sugestao: { nome?: string; cpf?: string } }`; `readonly cadastro = signal<CadastroChamada | null>(null)` (aberto no `atender` bem-sucedido de chamada com portão; continua depois do fim da chamada); `readonly cadastrando = signal(false)`; `cadastrar(corpo: CorpoCadastro): Promise<RespostaCadastro | null>`; `tirarFoto(): Promise<RespostaFoto | null>`; `fecharCadastro(): void` (chama `pararEscuta` se a chamada ainda está em conversa e zera `cadastro`). Ouvintes de `interfone:escuta` e `interfone:sugestao` no `ativar()`, aplicados só quando `id === cadastro()?.chamada.id`.
  - Componente `app-cadastro-chamada`: campos nome, CPF (opcional, máscara 000.000.000-00), unidade (texto fixo em `facial_unidade`; busca em `facial_portaria`), tipo (`visita` | `servico` | `entrega`, rótulos Visita / Prestador / Entrega), botão "Tirar foto" com a prévia, caixa "Visitante autorizou o rosto" (desmarcada; escondida em entrega); estado discreto "IA ouvindo" / "escuta indisponível" / "escuta encerrada" (nada quando `escuta === null`); marca "ouvido pela IA — confira" em cada campo preenchido por sugestão até o porteiro editar ou tocar em "Confirmar" do campo; botões "Cadastrar" (desabilitado em entrega) e "Cadastrar e abrir portão" (desabilitado sem `store.podeAbrir()`), e "Fechar".
  - Regras de sugestão: campo vazio ou ainda marcado → recebe a sugestão nova e fica marcado; campo que o porteiro editou → nunca é sobrescrito. `assistido.nome`/`assistido.cpf` vão `true` quando o valor enviado é o da sugestão.

- [ ] **Step 1: Write the failing tests**

`interfone.store.spec.ts`:

```ts
it('atender facial abre o cadastro; escuta e sugestão de outra chamada são ignoradas', ...)
//   rt.emitir('interfone:sugestao', { id: 99, nome: 'X' }) → cadastro().sugestao === {}
//   rt.emitir('interfone:escuta', { id: 41, estado: 'ouvindo' }) → cadastro().escuta === 'ouvindo'
it('chamada termina: o cadastro continua aberto até fecharCadastro()', ...)
it('cadastrar devolve a resposta; ok → aviso "Visitante cadastrado." (ou "Visitante cadastrado e portão aberto.") e o cadastro fecha', ...)
it('pessoa_bloqueada → erro "Esta pessoa pode estar bloqueada no condomínio. Fale com o síndico." e o cadastro fica aberto', ...)
it('fecharCadastro em conversa chama pararEscuta; depois do fim, não', ...)
```

`cadastro-chamada.component.spec.ts`:

```ts
it('sugestão preenche nome e CPF com a marca "ouvido pela IA — confira"', ...)
it('campo editado pelo porteiro não é sobrescrito pela sugestão seguinte e perde a marca', ...)
it('estados da escuta: "IA ouvindo", "escuta indisponível", "escuta encerrada"; sem estado, nada', ...)
it('consentimento desmarcado por padrão; corpo enviado com consentimento_rosto false', ...)
it('"Cadastrar e abrir portão" envia abrir: true; fica desabilitado depois do fim da chamada; "Cadastrar" continua', ...)
it('facial_portaria exige unidade escolhida antes de enviar; facial_unidade mostra a unidade da chamada', ...)
it('entrega: sem caixa de rosto e "Cadastrar" desabilitado', ...)
it('assistido marca só os campos enviados com o valor sugerido', ...)
//   sugestão { nome: 'Érica', cpf: '52998224725' }, porteiro troca o nome por 'Erika' → corpo.assistido === { nome: false, cpf: true }
it('formulário manual funciona sem nenhum evento de escuta', ...)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/interfone/cadastro-chamada.component.spec.ts apps/portaria-web/src/app/interfone/interfone.store.spec.ts`
Expected: FAIL — componente ausente; `store.cadastro is not a function`.

- [ ] **Step 3: Implement API methods, store state and the component; mount it in the painel**

Respostas HTTP e eventos do socket gravam em signal (sem zone.js). O CPF só aparece no próprio campo (nunca em `aviso`/`erro`).

- [ ] **Step 4: Run tests and the build typecheck**

Run: `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/interfone` e `npx tsc --noEmit -p apps/portaria-web/tsconfig.app.json`
Expected: PASS; `tsc` sem erros.

- [ ] **Step 5: Commit**

```bash
git add click-cond-web/apps/portaria-web/src/app/interfone
git commit -m "feat(portaria-web): cadastro na ligação com as sugestões ouvidas pela IA (o porteiro confere e confirma)"
```

---

### Task 10: infra, publicação e bancada

**Files:**
- Modify: `click-cond-web/voz/README.md` (já tem a seção da Task 3: completar com o comando de IAM abaixo e o checklist de bancada)

**Interfaces:**
- Consumes: tudo acima. Papel IAM da EC2 do voz: `prestare-voz-ec2` (README do voz, seção IAM). Instância `i-0bdd877976ff40bf6`, região `sa-east-1` (`.github/workflows/deploy-voz.yml`).
- Produces: escuta ligada só no Boa Vista, com a ordem de publicação abaixo.

- [ ] **Step 1: Suíte completa antes de publicar**

Run (em `click-cond-web`): `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone apps/api/src/app/realtime`, `npx tsc --noEmit -p apps/api/tsconfig.app.json`, `npx jest -c apps/portaria-web/jest.config.cts`, e em `click-cond-web/voz`: `npm test`
Expected: tudo PASS.

- [ ] **Step 2: Permissão do Transcribe no papel do voz (conta 850401152034 — conferir antes no CloudShell)**

```bash
aws sts get-caller-identity --query Account --output text   # 850401152034
aws iam put-role-policy --role-name prestare-voz-ec2 --policy-name prestare-voz-escuta \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Sid":"EscutaPorteiro","Effect":"Allow","Action":"transcribe:StartStreamTranscription","Resource":"*"}]}'
aws iam get-role-policy --role-name prestare-voz-ec2 --policy-name prestare-voz-escuta --query PolicyDocument
```
Expected: o documento volta com `transcribe:StartStreamTranscription`.

- [ ] **Step 3: Publicar na ordem (API → voz desligado → liga → console)**

1. API e portaria-web: push para `main` e `master` (deploy-api.yml publica do `main`; conferir o passo "Verify deployed version"). Nenhum SQL. Nenhuma env nova no EB.
2. voz com a escuta desligada: o push em `main` mexendo em `click-cond-web/voz/**` dispara `deploy-voz.yml`. Conferir `curl -s https://voz.prestarecondominios.com.br/controle/saude` → `{"ok":true,"ari":true}` e no journal `[escuta] desligada (VOZ_ESCUTA_ATIVA)`.
3. Ligar: `aws ssm put-parameter --region sa-east-1 --name /prestare/voz/VOZ_ESCUTA_ATIVA --type String --value 1 --overwrite` e `gh workflow run deploy-voz.yml --ref main`. Journal: `[escuta] ligada: até 5 escutas, teto 300 s, região sa-east-1`.

- [ ] **Step 4: Bancada do dono (Boa Vista, só dados de teste)**

1. Console aberto como porteiro, tela ≥ 1100 px: discar `00` no facial; o card aparece no topo da coluna e o conteúdo encolhe (nada coberto).
2. Atender: vídeo e áudio como antes; painel mostra "IA ouvindo". No Asterisk (`asterisk -rx "bridge show all"`): a ponte da chamada com 2 canais e outra ponte só com `prestare-ia-snoop-*` e `prestare-ia-escuta-*`.
3. Visitante diz "meu nome é …" e o CPF de teste: nome e CPF aparecem com "ouvido pela IA — confira"; corrigir o nome à mão; nova fala não desfaz a correção.
4. "Tirar foto", marcar "Visitante autorizou o rosto", "Cadastrar e abrir portão": portão abre; no histórico de acessos "<nome> (liberado por <porteiro>)"; Visita "Portaria (interfone)" até 23:59; auditoria com `assistido_pela_ia` e sem CPF.
5. Repetir num `facial_unidade` transferido à portaria (morador não atende) e em tela de 1024 px e no celular (390 px): faixa inferior, recolher/expandir.
6. Visitante desliga antes do clique: "Cadastrar" ainda funciona; "Cadastrar e abrir portão" desabilitado.
7. `journalctl -u prestare-voz | grep -i escuta` sem nenhum nome ou CPF; logs do EB idem.
8. Vídeo sem degradação durante toda a ligação (prova final do anti-meta).

- [ ] **Step 5: Como desligar (registrar no README)**

`aws ssm delete-parameter --region sa-east-1 --name /prestare/voz/VOZ_ESCUTA_ATIVA` e `gh workflow run deploy-voz.yml --ref main`; o formulário manual continua. Antes de qualquer condomínio com visitantes reais: o aviso sonoro no `00` (decisão pendente do dono) é obrigatório.

- [ ] **Step 6: Commit**

```bash
git add click-cond-web/voz/README.md
git commit -m "docs(voz): IAM, publicação e bancada da escuta do porteiro"
```

---

## Execução

- Rodar num worktree novo a partir de `origin/main` (o branch local costuma estar muito atrás): `git fetch origin && git worktree add C:/w/console-cadastro-ia -b feat/console-cadastro-ia origin/main`, depois `npm ci` em `click-cond-web` e em `click-cond-web/voz`. Confira `git log origin/main..` vazio no worktree antes de começar.
- O desenho e este plano estão no branch `feat/card-ao-vivo-portaria` (commit `8e1a61ee` do desenho); copie os dois arquivos de `docs/superpowers/` para o worktree (ou faça cherry-pick do commit do desenho) antes da Task 1.
- Tarefas 1→3 (voz), 4→7 (API) e 8→9 (portaria-web) podem andar em paralelo entre si; dentro de cada trilha, em ordem. A Task 10 vem por último.
- Publicação: push para `main` e `master`; a Task 10 fixa a ordem (API antes do voz, voz desligado antes de ligar).
