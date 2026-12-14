# Convidado entra pelo PIN do convite — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** a portaria virtual libera o convidado de hoje que diz o PIN do convite (sem o morador responder),
gravando a foto da chamada no cadastro dele.

**Architecture:** o `avisar_morador` ganha `pin_convite`. A API confere o PIN contra o `codigo_acesso` do convite
de hoje que bate com o nome/documento (mesma régua do `esperados_hoje`); certo → o pedido nasce sem push de pedido
e é autorizado pelo "Convite (PIN)" pelo mesmo caminho do Autorizar (bloqueio, abrir, cadastro, histórico) e o
morador recebe só um aviso; errado → `pin_incorreto` (2 por chamada; 6 por hora no condomínio → `pin_bloqueado`).

**Tech Stack:** NestJS + Prisma (API), Node ESM (voz), Jest e node:test.

**Spec:** docs/superpowers/specs/2026-12-14-ia-convite-pin-design.md

## Global Constraints

- O PIN nunca vai em claro para log, auditoria, transcrição guardada nem resposta à IA.
- PIN errado não cria pedido e não diz se existe convite.
- Rótulo de quem autorizou: `Convite (PIN)`. Limites: `PIN_ERRADOS_POR_CHAMADA = 2`, `PIN_ERRADOS_CONDOMINIO = 6`
  em `PIN_JANELA_CONDOMINIO_MS = 3_600_000`.
- Sem SQL novo (`respondido_por_id` já aceita nulo).

## Review Focus

1. Convite da unidade com outro nome e o PIN dele → `pin_incorreto` (não abre).
2. Pessoa bloqueada com PIN certo → não abre (bloqueio de sempre).
3. PIN certo depois de `pin_bloqueado` → continua bloqueado (não abre).
4. Convite fora do horário com PIN certo → `pin_incorreto`.
5. PIN dito com espaços/pontuação ("4 5 1-2 3 3") → normalizado para 6 dígitos.

---

### Task 1: voz — PIN mascarado no log e na transcrição

**Files:** Modify `click-cond-web/voz/src/ia/mascara.js`; Test `click-cond-web/voz/test/mascara.test.js` (ou o arquivo
de teste da máscara existente).
- [ ] Teste: `mascararArgs({pin_convite:'451233'})` → `{pin_convite:'******'}`; `mascararTranscricao` com a IA
  perguntando "Você tem o PIN do convite?" e o visitante dizendo "quatro cinco um, 451 233" → sem `451`/`233`.
- [ ] Ver falhar; `PEDE_DOCUMENTO` ganha `pin`; `mascararArgs` mascara `pin_convite` inteiro. Ver passar. Commit.

### Task 2: API — o PIN do convite na lista de hoje (só por dentro da API)

**Files:** Modify `click-cond-web/apps/api/src/app/interfone/esperados-hoje.ts`; Test o spec existente de esperados.
- [ ] Teste: `esperadosHojeParaConferir` devolve `pin` (codigo_acesso normalizado a dígitos) de Visitas e Visitantes;
  `esperadosHoje` (console) nunca devolve `pin`.
- [ ] Implementar (`pin: string | null` em `EsperadoParaConferir`, select de `codigo_acesso` só com `comDocumento`). Commit.

### Task 3: API — conferência do PIN, autorização pelo convite e aviso ao morador

**Files:** Modify `interfone-ia.service.ts` (`pedido`), `interfone-pedidos.service.ts` (`criar` com `semAviso`,
novo `autorizarPeloConvite`), `interfone-acoes.service.ts` (`abrirPorPedido` com `porConvite`),
`interfone-push.service.ts` (novo `entrouPeloConvite`); Test `interfone-ia.*.spec.ts` / `interfone-pedidos.spec.ts`.

**Interfaces:**
- Produces: `RespostaPedidoIa` ganha `estado: 'autorizado'` + `pelo_convite: true`; motivos `pin_incorreto`, `pin_bloqueado`.
- [ ] Testes (RED): PIN certo → `{ok:true, estado:'autorizado', pelo_convite:true}`, pedido `autorizado` com
  `respondido_por_nome 'Convite (PIN)'`, `abrirPorPedido` chamado com `porConvite`, cadastro chamado, sem push de
  pedido, `entrouPeloConvite` aos moradores; PIN de outro convite / fora do horário → `pin_incorreto` e nenhum
  pedido; 2º errado → `pin_bloqueado`; 6 errados no condomínio → `pin_bloqueado` em outra chamada; bloqueada → não abre.
- [ ] Implementar; suíte do interfone verde. Commit.

### Task 4: voz — ferramenta e prompt

**Files:** Modify `voz/src/ia/ferramentas.js` (schema `pin_convite`, repasse, respostas com `orientacao`),
`voz/src/ia/prompt.js` (regra do convidado e regra 1); Tests `voz/test/ia-ferramentas*.test.js`, `voz/test/ia-prompt*.test.js`.
- [ ] Testes (RED): `pin_convite` só com 6 dígitos (normaliza espaços) vai à API; `pelo_convite` → resultado com
  `orientacao` "diga que o portão foi liberado"; `pin_incorreto` → orientação de pedir de novo uma vez;
  `pin_bloqueado` → orientação de avisar o morador sem PIN; o prompt tem a pergunta do PIN e proíbe repetir o PIN.
- [ ] Implementar; `npm test` da voz verde. Commit.

### Task 5: sintético — cenários do PIN

**Files:** API falsa do visitante sintético (`voz/deploy/sintetico` / `cenarios-sinteticos`).
- [ ] API falsa confere `pin_convite`; cenários: PIN certo libera; PIN errado 2x vai ao morador; sem PIN vai ao morador.
- [ ] Rodar o que for possível localmente (preparar/validar); o run real fica para o CloudShell. Commit.

### Publicação
- [ ] Suítes completas (voz, API, typecheck), revisão final por revisor novo, push em main+master, deploys verdes.
