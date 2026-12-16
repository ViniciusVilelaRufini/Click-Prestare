# IA que resolve — Entrega 1 (motor, ficha Pessoa, ficha Aparelhos, chat com botões) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A IA do "Pedir ajuda" acha a pessoa ou o aparelho de que o porteiro fala, roda uma ficha de diagnóstico
fixa, explica o que achou e corrige conforme a regra de autonomia: sozinha, por botão ou por passo a passo.

**Architecture:** Módulo novo `apps/api/src/app/diagnostico/`. Nele ficam:
- motor com registro de fichas, execução, correções com id e autonomia, e auditoria;
- avaliador de foto, com cache por hash;
- busca de alvo;
- fichas `pessoa` (F1) e `aparelhos` (F4).

A IA de suporte ganha as ferramentas `buscar`, `diagnosticar` e `corrigir` e grava a mensagem `tipo='diagnostico'`.
O console e o CRM mostram essa mensagem com os botões, que chamam endpoints de correção com a identidade de quem
clicou.

**Tech Stack:** NestJS + Prisma (MySQL/RDS, SQL manual), Angular standalone com signals (portaria-web e crm-web),
Bedrock (IaClient), Amazon Rekognition (sa-east-1, `interfone/foto-rosto.ts`). Testes com jest.

**Spec:** `docs/superpowers/specs/2026-12-15-ia-diagnostico-resolucao-design.md` (seções 4.1–4.4, 4.6, 8; F1 e F4 da 4.3).

## Global Constraints

- **Autonomia no código, nunca só no prompt.**
  - `sozinha`: só reenvia ou sincroniza o que já está decidido; não muda cadastro; não chega a ninguém de fora.
  - `confirmar`: botão no chat.
  - `guia`: inicia um roteiro do passo a passo (ids existentes em `apps/portaria-web/src/app/ajuda/guia/roteiros-*.ts`).
  - `escalar`: chama atendente.
  - Abrir porta, apagar, revogar biometria e desbloquear nunca viram correção.
- **Escopo do condomínio:** a correção só roda para o condomínio da conversa. A confirmação usa a permissão de quem
  clicou: porteiro, síndico ou operadora da Prestare no CRM. Correção `soSindico` nunca é confirmável pelo porteiro.
- **Id da correção:** é emitido pela execução, vale 15 min e fica preso ao alvo. A IA só executa ids emitidos.
- **Ficha nunca lança.** Verificação que falha vira `nao_verificado` com motivo. Nunca diga `ok` sem ter verificado.
- **Consentimento manda.**
  - Sem consentimento de biometria vigente (morador) ou declaração aceita e maior de idade (terceiro), a ficha não
    avalia a foto no Rekognition e não oferece "regravar rosto".
  - O mesmo vale para `revogado_pelo_operador` e para menor sem termo.
- **Privacidade com o modelo:** vai só nome e unidade da pessoa diagnosticada. CPF, telefone e e-mail nunca vão. A
  foto nunca vai, só o motivo.
- **Auditoria:** toda correção aplicada grava `acao: 'SUPORTE_IA'`, com quem pediu ou confirmou.
- **Prazos:** turno da IA que usa `diagnosticar` ou `corrigir` tem teto de 45 s (o atual de 20 s continua para os
  demais). Cada verificação lenta tem prazo próprio: Rekognition 6 s, consultas 4 s.
- **Textos:** pt-BR simples, sem markdown, com os nomes exatos dos botões da tela.
- **Banco:** tabelas novas por SQL em `click-cond-web/prisma/sql/2026-12-16-diagnostico.sql` mais o `schema.prisma`.
  O SQL é aplicado no RDS (conta 850401152034) antes do push.
- Nada atrasa o caminho do portão: fichas só leem, e correções usam os serviços e locks de sempre.

## Review Focus

1. Nome ambíguo ("Ana", 3 Anas) → `buscar` devolve todas (até 5) e a IA pergunta; nunca diagnostica a primeira.
2. Morador sem consentimento ou revogado → ficha diz "aguardando aceite no app", não oferece regravar e não chama o Rekognition.
3. Clique duplo ou id vencido no botão → segunda execução recusada ("já aplicada"/"expirou, peça de novo"), sem segundo efeito.
4. Porteiro tentando confirmar correção `soSindico` ou de outro condomínio → 403 e nada roda.
5. Rekognition fora ou lento → foto `nao_verificado` (não "boa"), resto da ficha segue.

---

### Task 1: Tabelas do diagnóstico

**Files:**
- Create: `click-cond-web/prisma/sql/2026-12-16-diagnostico.sql`
- Modify: `click-cond-web/prisma/schema.prisma` (dois models novos ao final, perto de `Suporte_Mensagens`)
- Test: `click-cond-web/apps/api/src/app/diagnostico/diagnostico.schema.spec.ts`

**Interfaces:**
- Produces: Prisma `Diagnostico_Execucoes` (`@@map("diagnostico_execucoes")`) e `Fotos_Avaliacao` (`@@map("fotos_avaliacao")`).

`diagnostico_execucoes`:

| Coluna | Tipo |
|---|---|
| `id` | VARCHAR(32) PK (hex aleatório) |
| `id_condominio` | INT |
| `ficha` | VARCHAR(24) |
| `alvo_tipo` | VARCHAR(24) |
| `alvo_id` | INT NULL |
| `alvo_rotulo` | VARCHAR(160) |
| `solicitante_tipo` | VARCHAR(16) ('porteiro', 'sindico', 'operadora', 'sistema', 'ia') |
| `solicitante_id` | INT NULL |
| `id_conversa` | INT NULL |
| `verificacoes` | TEXT (JSON) |
| `achados` | TEXT (JSON) |
| `correcoes` | TEXT (JSON) |
| `resolveu` | TINYINT NULL |
| `duracao_ms` | INT |
| `criada_em` | DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3) |

Índices: `(id_condominio, criada_em)` e `(alvo_tipo, alvo_id)`.

`fotos_avaliacao`:

| Coluna | Tipo |
|---|---|
| `hash` | CHAR(64) PK (sha256 dos bytes) |
| `ok` | TINYINT |
| `motivo` | VARCHAR(20) NULL |
| `avaliada_em` | DATETIME(3) |

Sem dado pessoal além do hash.

- [ ] Step 1: teste que lê o `schema.prisma` e o `.sql` e confere que os dois models têm `@@map` com esses nomes e que o SQL tem `CREATE TABLE IF NOT EXISTS` para ambos com as colunas acima.
- [ ] Step 2: rodar `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/diagnostico.schema.spec.ts` → FAIL.
- [ ] Step 3: escrever SQL e models; `npx prisma generate --schema=prisma/schema.prisma`.
- [ ] Step 4: teste PASS; `npx tsc --noEmit -p apps/api/tsconfig.app.json` ok.
- [ ] Step 5: commit `feat(diagnostico): tabelas de execuções e avaliação de foto`.

### Task 2: Motor do diagnóstico

**Files:**
- Create: `apps/api/src/app/diagnostico/diagnostico.tipos.ts`, `diagnostico.service.ts`, `diagnostico.module.ts`, `diagnostico.service.spec.ts`
- Modify: `apps/api/src/app/app.module.ts` (importar `DiagnosticoModule`)

**Interfaces (Produces):**
```ts
export type EstadoVerificacao = 'ok' | 'problema' | 'alerta' | 'nao_se_aplica' | 'nao_verificado';
export interface Verificacao { codigo: string; titulo: string; estado: EstadoVerificacao; texto: string; detalhe?: string }
export type Autonomia = 'sozinha' | 'confirmar' | 'guia' | 'escalar';
export interface CorrecaoOferecida {
  codigo: string; titulo: string; autonomia: Autonomia; soSindico?: boolean;
  roteiroId?: string;                       // autonomia 'guia'
  executar?: (quem: QuemAge) => Promise<{ ok: boolean; texto: string }>; // 'sozinha' | 'confirmar'
}
export type TipoAlvo = 'morador' | 'visitante' | 'pessoa' | 'prestador' | 'aparelho' | 'portaria';
export interface Alvo { tipo: TipoAlvo; id: number | null }
export interface QuemAge { tipo: 'porteiro' | 'sindico' | 'operadora' | 'sistema' | 'ia'; id: number | null; nome: string }
export interface ContextoFicha { idCondominio: number; quem: QuemAge; idConversa?: number | null }
export interface ResultadoFicha { rotulo: string; verificacoes: Verificacao[]; achados: string[]; correcoes: CorrecaoOferecida[] }
export interface Ficha { id: 'pessoa' | 'aparelhos'; alvos: TipoAlvo[]; conferir(ctx: ContextoFicha, alvo: Alvo): Promise<ResultadoFicha> }
export interface CorrecaoPublica { id: string; codigo: string; titulo: string; autonomia: Autonomia; soSindico: boolean; roteiroId?: string; estado: 'oferecida' | 'aplicada' | 'falhou'; texto?: string }
export interface Execucao { id: string; ficha: string; rotulo: string; verificacoes: Verificacao[]; achados: string[]; correcoes: CorrecaoPublica[]; duracaoMs: number }
```
`DiagnosticoService`:
- `registrar(f: Ficha): void`
- `executar(ficha: string, ctx: ContextoFicha, alvo: Alvo): Promise<Execucao>`
  - roda `conferir` com teto de 30 s; o teto vira execução com verificação `nao_verificado`;
  - grava em `diagnostico_execucoes`;
  - guarda os executores em memória por 15 min, numa chave por id de correção `${idExecucao}.${codigo}`.
- `corrigir(idCorrecao: string, ctx: ContextoFicha): Promise<{ ok: boolean; texto: string; estado: CorrecaoPublica['estado'] }>`:
  - id desconhecido ou vencido → `{ok:false, texto:'Essa correção expirou; peça o diagnóstico de novo.'}`;
  - outro condomínio → `ForbiddenException`;
  - `soSindico` com `quem.tipo` porteiro → `ForbiddenException`;
  - já `aplicada` → não roda de novo;
  - `guia` ou `escalar` → não executa nada;
  - lock em memória por id, contra clique duplo;
  - atualiza `correcoes` na linha, grava auditoria `SUPORTE_IA` (`AuditoriaService.registrar`, módulo `suporte-ia`, `detalhes:{execucao, codigo, alvo}`).
- `marcarResolveu(idExecucao: string, idCondominio: number, resolveu: boolean): Promise<void>`

Testes (ficha falsa):
- emite ids e grava a linha;
- id vencido (jest fake timers, 15 min + 1 s) é recusado;
- outro condomínio → 403;
- porteiro + `soSindico` → 403;
- clique duplo executa 1 vez;
- `conferir` que lança vira `nao_verificado` e a execução existe;
- auditoria chamada com `SUPORTE_IA`.

- [ ] Steps TDD (teste → FAIL → implementar → PASS) e commit `feat(diagnostico): motor de fichas, correções com autonomia e auditoria`.

### Task 3: Avaliador de foto do cadastro

**Files:** Create `apps/api/src/app/diagnostico/foto-qualidade.service.ts` + spec.

**Interfaces (Produces):**
```ts
export type VereditoFoto = { estado: 'boa' } | { estado: 'ruim'; motivo: MotivoRosto } | { estado: 'sem_foto' } | { estado: 'nao_verificado'; motivo: string };
FotoQualidadeService.avaliar(urlOuDataUrl: string | null | undefined): Promise<VereditoFoto>
export const TEXTO_MOTIVO_FOTO: Record<MotivoRosto, string> // ex.: de_lado → 'o rosto está de lado'
```
Como funciona:
- bytes via `StorageService.lerArquivoBytes(valor, 8 MB)`;
- sha256 dos bytes; o cache em `fotos_avaliacao` decide sem chamar o Rekognition;
- sem cache: `conferirFoto(jpeg, new DetectorRekognition())` de `interfone/foto-rosto.ts`, gravando o resultado no cache;
- `falhou` ou prazo de 6 s → `nao_verificado` (não grava cache);
- foto não-JPEG: converter com `sharp` para JPEG antes, como `recortarRosto` já usa `sharp`.

Testes (detector falso injetável pelo construtor ou setter):
- cache acertado não chama o detector;
- foto vazia → `sem_foto`;
- detector lança → `nao_verificado`;
- veredito ruim grava cache com motivo.

- [ ] Steps TDD e commit `feat(diagnostico): avaliação da foto do cadastro com cache por hash`.

### Task 4: Busca do alvo

**Files:** Create `apps/api/src/app/diagnostico/busca-alvo.service.ts` + spec.

**Interfaces (Produces):**
```ts
export interface Candidato { tipo: TipoAlvo; id: number; rotulo: string } // rotulo: 'Ana Souza — morador, A 204'
BuscaAlvoService.buscar(idCondominio: number, texto: string, tipo?: TipoAlvo): Promise<Candidato[]> // máx 5
```
Onde busca:
- Moradores (inclui dependente e funcionário-morador; rótulo com o tipo);
- Visitantes (com visita ativa ou recente, até 30 dias);
- Pessoas;
- Prestadores_servico;
- Facial_Devices (nome do aparelho).

Regras de casamento:
- tokens de nome (todos presentes, sem acento e sem caixa);
- número de unidade ("204", "A 204", "bloco a 204", "a-204") casa `apartamento` e `bloco`;
- PIN de 6 dígitos casa `codigo_acesso` de visita ativa.

Sempre só o `idCondominio` dado. Ordem: casamento exato de nome primeiro, depois morador antes dos demais.

Testes (prisma falso):
- "Ana 204" acha só a Ana do 204;
- "Ana" com 3 Anas devolve 3;
- outro condomínio nunca aparece;
- texto vazio → [];
- PIN casa a visita.

- [ ] Steps TDD e commit `feat(diagnostico): busca de pessoa/aparelho pelo que o porteiro disse`.

### Task 5: Ficha Pessoa — núcleo (morador)

**Files:** Create `apps/api/src/app/diagnostico/fichas/ficha-pessoa.ts` + `ficha-pessoa.spec.ts`; registrar no `DiagnosticoModule` (`onModuleInit` → `diagnostico.registrar(...)`).

**Interfaces:**
- Consumes: Task 2 (tipos), Task 3 (`FotoQualidadeService.avaliar`), `FacialService.syncMorador`, `FacialService.listAcessosPessoa`, `ConsentimentosService` (último consentimento de biometria; ver `autorizouBiometria` em `consentimentos.service.ts`), `SuporteService.estado`.
- Produces: `FichaPessoa implements Ficha` com `id:'pessoa'` e `alvos:['morador','visitante','pessoa','prestador']`.

Verificações para `morador`, na ordem (códigos fixos):
1. `cadastro`: morador existe no condomínio; tem unidade.
2. `idade`: menor de 18 com ou sem termo (`extra2`); sem `data_nascimento` → problema "sem data de nascimento, o rosto não vai ao facial".
3. `consentimento`: aceite de biometria vigente; `revogado_pelo_operador`; pendente → "aguardando o morador aceitar a biometria no app".
4. `foto`: `sem_foto` | `boa` | `ruim (motivo)` | `nao_verificado`. Só roda se 1–3 ok.
5. `gravacao`: `face_sync_status`/`face_sync_error` (synced, pending, error = aparelho recusou a foto, revoked).
6. `aparelhos`: facial(is) do condomínio online e agente online (de `SuporteService.estado`).
7. `tentativas`: últimas 24 h em `listAcessosPessoa` (liberado/negado com motivo); mais os "não identificado" das últimas 2 h nos aparelhos. Só contagem e horário; nenhum dado de terceiro.

Achados: frases em ordem de provável causa (consentimento > idade > foto ruim > gravação com erro/pendente > aparelho offline > baixa confiança).

Correções:
- `regravar_rosto` (`sozinha`, executar `syncMorador(id)`): só se 1–3 ok, foto não `ruim`/`sem_foto` e gravação ≠ synced, ou synced mas com "não identificado" recente.
- `foto_no_balcao` (`guia`, `roteiroId:'cadastrar-foto-facial-morador'`): quando foto ruim ou sem foto.
- aparelho offline não vira correção aqui: o achado diz "o facial X está fora do ar" e a IA roda a ficha `aparelhos` (Task 8 prompt).
- `escalar` (`escalar`): sempre por último.

Testes (serviços falsos):
- sem consentimento → não chama `avaliar` e não oferece `regravar_rosto`;
- foto de lado → achado "a foto está de lado" + `foto_no_balcao`;
- pending com aparelho online → `regravar_rosto` e executar chama `syncMorador`;
- menor sem termo → problema e sem regravar;
- `avaliar` lança → foto `nao_verificado`, resto segue.

- [ ] Steps TDD e commit `feat(diagnostico): ficha Pessoa para morador`.

### Task 6: Ficha Pessoa — visitante, pessoa e prestador

**Files:** Modify `fichas/ficha-pessoa.ts` + spec.

**Interfaces:**
- Consumes: `escolha-visita.util.ts` (`liberaNoTerminal`, `diaPermitido`, `visitaAtiva`), `prestadorNoDiaAutorizado` (facial.service.ts), `Consentimentos_Terceiros`, `FacialService.syncVisitante` / `syncPessoa` / `syncPrestadorServico`.

Verificações extras:
- `bloqueado` (Visitantes, Pessoas, Prestadores);
- `visita`: tem visita ativa agora? janela, dias e validade; com saída registrada; sem término = vencida;
- `prestador_dias`: dias da semana e término;
- `consentimento`: aqui é o de terceiro (declaração aceita e maior de idade).

Correções:
- `regravar_rosto` (`sozinha`, com o sync certo do tipo);
- `renovar_visita` (`guia`, `roteiroId:'nova-visita-visitante'` ou `'nova-visita-prestador'`) quando a visita venceu;
- `foto_no_balcao` (`guia`, `'editar-visitante'` ou `'editar-prestador'`);
- `escalar`.

Bloqueado nunca vira correção: o achado diz "está bloqueado no condomínio; só o síndico desbloqueia".

Testes:
- visita vencida → achado + `renovar_visita`, sem regravar;
- bloqueado → sem correção de desbloqueio;
- prestador fora do dia → achado do dia.

- [ ] Steps TDD e commit `feat(diagnostico): ficha Pessoa para visitante, pessoa e prestador`.

### Task 7: Ficha Aparelhos

**Files:** Create `fichas/ficha-aparelhos.ts` + spec; Modify `apps/api/src/app/suporte/suporte.service.ts` (`pedir` com origem).

**Interfaces:**
- Modify: `SuporteService.pedir(idCondominio, entrada, operador, origem?: { tipo: 'operadora' | 'ia' | 'porteiro' | 'sindico'; canal: 'crm' | 'ia_console' })`. O padrão continua `{tipo:'operadora', canal:'crm'}`, que é como o CRM grava hoje. A origem vai para `solicitante_tipo` e `canal` do `Suporte_Pedidos` e para a auditoria.
- Produces: `FichaAparelhos implements Ficha` com `id:'aparelhos'` e `alvos:['aparelho','portaria']` (`portaria` = todos do condomínio, `id:null`).

Verificações:
- `agente`: online, versão × mais nova, fila offline, atualização;
- por aparelho: `online:<id>`, `relogio:<id>` (problema quando |desvio| > 60 s), `ultimo_erro:<id>`.

Correções:
- `atualizar_agente` (`sozinha`, ação `agente.atualizar`): quando a versão está atrás;
- `acertar_relogio:<id>` (`sozinha`, `aparelho.relogio_acertar`): só se a ação está disponível;
- `conferir_cadastros:<id>` (`sozinha`, `conferencia.corrigir`, `confirmado:true`): só facial com listagem;
- `reiniciar_aparelho:<id>` (`confirmar`, `aparelho.reiniciar`, `confirmado:true`): quando offline ou com erro;
- `reiniciar_agente` (`confirmar`, `agente.reiniciar`);
- `escalar`.

Agente offline → achado "o computador da portaria parece desligado ou sem internet; confira" e só `escalar`.
`abrir_porta_teste` nunca aparece.

Testes:
- agente offline → só escalar;
- desvio de 130 s → `acertar_relogio` (sozinha);
- aparelho offline → `reiniciar_aparelho` (confirmar);
- nenhuma correção com `abrir`;
- `pedir` recebe origem `{tipo:'ia', canal:'ia_console'}`.

- [ ] Steps TDD e commit `feat(diagnostico): ficha Aparelhos com ações do catálogo de suporte`.

### Task 8: Ferramentas da IA e mensagem `diagnostico`

**Files:** Modify `apps/api/src/app/suporte-ia/suporte-ia.service.ts` + `suporte-ia.service.spec.ts`; `suporte-ia.module.ts` (importar `DiagnosticoModule`).

**Interfaces:**
- Consumes: `BuscaAlvoService.buscar`, `DiagnosticoService.executar` / `corrigir`.
- Produces (mensagem gravada): `tipo: 'diagnostico'`, `dados: { execucao: Execucao }` (ids das correções incluídos; sem CPF, e-mail ou telefone).

Ferramentas novas:
- `buscar(texto, tipo?)` → candidatos.
- `diagnosticar(ficha: 'pessoa'|'aparelhos', alvo_tipo, alvo_id)`:
  - devolve ao modelo `{rotulo, verificacoes:[{titulo,estado,texto}], achados, correcoes:[{id,titulo,autonomia}]}`;
  - quem age é `{tipo:'ia'}`;
  - executa sozinho na hora as correções `sozinha`? **Não**: a IA decide chamar `corrigir`, que só aceita `sozinha` (o resto vira botão).
- `corrigir(id_correcao)`:
  - para `sozinha`, chama `DiagnosticoService.corrigir` com quem age `ia`;
  - para `confirmar`, devolve `{erro:'precisa do botão de confirmação', aviso:'diga ao porteiro para clicar no botão'}`;
  - para `guia`, inicia o roteiro: grava a mensagem como `guia`, igual a `iniciar_guia`.

Regras:
- teto do turno = 45 s quando o turno chamou `diagnosticar` ou `corrigir` (constante `TETO_DIAGNOSTICO_MS = 45_000`);
- uma mensagem `diagnostico` por execução, gravada depois do texto da IA;
- o console mostra "Verificando…" enquanto espera (Task 10).

Prompt (texto novo):
- pode citar nome e unidade de quem está sendo diagnosticado;
- não pede nem repete CPF, telefone ou e-mail;
- com mais de um candidato, pergunta qual antes de diagnosticar;
- use `diagnosticar` quando contarem um problema com uma pessoa ou um aparelho;
- explique o achado principal em 1–2 frases e diga o que fez ou qual botão clicar.

Testes:
- fluxo buscar→diagnosticar grava `diagnostico` com execução;
- `corrigir` de `confirmar` pela IA é recusado;
- `corrigir` de `sozinha` roda;
- dois candidatos → não diagnostica no mesmo turno se o modelo não pediu (o teste garante que `diagnosticar` exige `alvo_id`);
- teto de 45 s aplicado.

- [ ] Steps TDD e commit `feat(suporte-ia): IA busca, diagnostica e corrige pelas fichas`.

### Task 9: Endpoints dos botões e do "Resolveu?"

**Files:** Modify `apps/api/src/app/suporte-conversas/suporte-conversas.controller.ts` (+spec) e `apps/api/src/app/crm/crm-atendimento.controller.ts` (+spec).

**Interfaces (Produces):**

Console:
- `POST condominios/:idCondominio/suporte/conversas/:id/correcoes/:idCorrecao` → `{ok, texto, estado}`.
  - Usa `minha()` (abridor) e quem age = porteiro ou síndico.
  - Grava mensagem de sistema na conversa com o texto do resultado.
  - Avisa o console.
- `POST condominios/:idCondominio/suporte/conversas/:id/diagnosticos/:idExecucao/resolveu`, body `{resolveu:boolean}`.

CRM:
- `POST crm/suporte/conversas/:id/correcoes/:idCorrecao`, com quem age = operadora (`this.operador(user)`) e condomínio = o da conversa.

A execução precisa pertencer à conversa (`id_conversa`). Senão → 404.

Testes:
- porteiro de outra conversa → 404;
- correção `soSindico` por porteiro → 403;
- operadora confirma → `quem.tipo='operadora'`;
- `resolveu` grava.

- [ ] Steps TDD e commit `feat(suporte): confirmar correção pelo console e pelo CRM`.

### Task 10: Console — mensagem de diagnóstico

**Files:** Modify `apps/portaria-web/src/app/ajuda/ajuda-painel.component.ts`, `ajuda.service.ts` + specs.

**Interfaces:** Consumes os endpoints da Task 9 e `dados.execucao` da Task 8.

Mensagem `diagnostico` no painel:
- título = rótulo;
- até 7 linhas de verificação, com ✓ (ok), ✗ (problema), ! (alerta) ou "—" (`nao_verificado`, com "não consegui verificar");
- botões por correção:
  - `confirmar` → "texto do título", que faz POST e depois mostra o resultado no lugar do botão;
  - `guia` → "Mostrar na tela", que inicia o roteiro (`GuiaService.iniciar`) e fecha o painel;
  - `sozinha` aplicada → "✓ feito: …";
  - `soSindico` para porteiro → sem botão, com "o síndico faz isso";
- no fim, "Resolveu?" Sim/Não, uma vez.

Enquanto a IA não responde, mostrar "Verificando…" no lugar de "digitando" quando a última mensagem do porteiro tem mais de 4 s. Texto sempre por interpolação. Tema Prestare Dark, classes `ps-btn` existentes.

Testes:
- renderiza ✓/✗;
- clicar em confirmar chama o POST uma vez e desabilita;
- guia chama `GuiaService.iniciar`;
- porteiro não vê botão `soSindico`.

- [ ] Steps TDD e commit `feat(ajuda): diagnóstico com botões no chat do console`.

### Task 11: CRM — mensagem de diagnóstico

**Files:** Modify `apps/crm-web/src/app/crm/tabs/crm-atendimento.component.ts` (+spec), `crm.service.ts`, `crm.models.ts`.

A mesma leitura da Task 10, com botões `confirmar` para a operadora (inclusive `soSindico`), mais "guia" só como texto ("sugeriu o passo a passo X") e o `resolveu` exibido.

Testes:
- renderiza;
- confirmar chama o endpoint do CRM;
- guia não tem botão.

- [ ] Steps TDD e commit `feat(crm): diagnóstico da IA no Atendimento com confirmação`.

### Task 11b: Chat — Nova conversa, Arquivar, Limpar tela, Arquivadas

Pedido do dono em 16/12, aprovado: "Limpar" só limpa a tela do porteiro, e a Prestare mantém o histórico no CRM.

**Files:**
- `click-cond-web/prisma/sql/2026-12-16-diagnostico.sql` (acrescentar ALTER) e `schema.prisma` (`Suporte_Conversas`).
- `apps/api/src/app/suporte-conversas/suporte-conversas.service.ts` e `.controller.ts` (+specs).
- `apps/portaria-web/src/app/ajuda/ajuda-painel.component.ts` e `ajuda.service.ts` (+specs).
- `apps/crm-web/src/app/crm/tabs/crm-atendimento.component.ts` (só o selo).

**Interfaces:**

Colunas novas em `suporte_conversas`:
- `arquivada_em DATETIME(3) NULL`;
- `limpa_ate_id INT NULL` (o console esconde mensagens com id ≤ esse valor).

Endpoints do console. Só o abridor (`minha()`); qualquer outra conversa → 404.
- `POST condominios/:idCondominio/suporte/conversas/:id/arquivar`:
  - grava `status='resolvida'`, `resolvida_em=agora`, `arquivada_em=agora`, `ia_ativa=0`, `como_resolveu='Arquivada pela portaria'`;
  - grava uma mensagem de sistema "Conversa arquivada pela portaria";
  - cancela a resposta da IA em curso;
  - é idempotente;
  - auditoria `SUPORTE_REMOTO`.
- `POST .../conversas/:id/limpar`: `limpa_ate_id = id da última mensagem`.
- `GET .../conversas/arquivadas`: as 20 últimas do abridor com `arquivada_em` não nulo, como `{id, criada_em, arquivada_em, resumo}`. O `resumo` é a 1ª mensagem do porteiro com até 80 caracteres.
- `GET .../conversas/:id/mensagens`: passa a filtrar `id > limpa_ate_id` só para o console (o CRM continua vendo tudo). Funciona também para conversa arquivada, que é só leitura: enviar mensagem nela → 409.

"Nova conversa" é do lado do console: arquiva a atual e limpa o estado do painel. A próxima mensagem abre conversa nova pelo `POST` de sempre (`abrirOuAtual` só reaproveita conversa não resolvida).

Console (menu "⋯" ao lado do ✕):
- **Nova conversa**, **Arquivar**, **Limpar tela** e **Arquivadas (N)**.
- Com status `em_atendimento`, Nova conversa e Arquivar pedem confirmação pelo `ConfirmService` existente: "Um atendente da Prestare está nesta conversa. Arquivar mesmo assim?".
- **Arquivadas** abre uma lista. Clicar num item mostra a conversa só para leitura, com o botão "Voltar".
- O passo a passo em andamento não é parado por nenhuma dessas ações.

CRM: conversa com `arquivada_em` mostra o selo "Arquivada pela portaria".

Testes:
- arquivar outra conversa → 404;
- arquivar duas vezes → idempotente;
- limpar esconde do console e não do CRM;
- enviar em arquivada → 409;
- a próxima mensagem depois de arquivar abre conversa nova;
- o menu renderiza;
- confirmação em `em_atendimento`;
- a lista de arquivadas abre só leitura.

- [ ] Steps TDD e commit `feat(ajuda): nova conversa, arquivar, limpar tela e arquivadas no chat`.

### Task 12: Verificação, SQL no RDS, publicação e teste em produção

- [ ] Rodar `scratchpad/verifica.sh`: tsc, jest de api, crm e console, build dos três, boot da API mapeando as rotas novas.
- [ ] Aplicar `2026-12-16-diagnostico.sql` no RDS pelo CloudShell + `tunel.sh`, conferindo a conta 850401152034; conferir com `SHOW CREATE TABLE`.
- [ ] Push em main e master; acompanhar `deploy-api.yml` até "Verify deployed version" verde; console novo no ar.
- [ ] Teste em produção no Boa Vista, só leitura e correções `sozinha` inofensivas:
  - "a Amanda não consegue entrar" → buscar e diagnosticar;
  - conferir ✓/✗ e botões no console e no CRM;
  - "Resolveu?";
  - ficha de aparelhos da portaria.
  - Reiniciar e confirmações que chegam a alguém **não** são clicadas sem o dono.
- [ ] Relatório curto em `docs/operacao/` e memória do projeto atualizada.
