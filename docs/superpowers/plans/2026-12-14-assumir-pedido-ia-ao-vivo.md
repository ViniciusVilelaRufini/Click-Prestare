# Assumir o pedido da IA ao vivo — plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tocar no card do pedido da IA abre uma tela ao vivo em que o morador vê/ouve a ligação mudo e pode assumir a conversa ("Falar"), decidindo AUTORIZAR/NEGAR o mesmo pedido.

**Architecture:** A central de voz (Asterisk/ARI, `click-cond-web/voz/src`) ganha um modo `observar` no token de entrada: no estado `ia`, o canal entra mudo na ponte da IA depois de um som gravado de LGPD; o comando de controle `assumir` transforma um observador em quem atendeu e reaproveita a saída da IA que já existe (`ia_morador_atendeu`). A API emite o token de observador, manda `assumir`, trava o pedido para quem assumiu e registra observadores pelos eventos da voz. O app ganha a tela ao vivo, reaproveitando `SipVoz` e o vídeo da `tela_chamada.dart`.

**Tech Stack:** Node (voz, `node:test`), NestJS + Prisma + Jest (API), Flutter (app, flutter_webrtc/sip_ua).

**Spec:** `docs/superpowers/specs/2026-12-14-assumir-pedido-ia-ao-vivo-design.md`

## Global Constraints

- Sons: `o-morador-esta-acompanhando` = "O morador está acompanhando pela câmera." e `vou-passar-para-o-morador` = "Vou passar para o morador." (Polly, voz Camila neural, como `gerar-sons.sh`).
- O observador NUNCA recebe mídia antes de o som `o-morador-esta-acompanhando` terminar de tocar na ponte (uma vez por chamada). Som falhou → canal recusado.
- Microfone do observador mudo no servidor (`channels.mute`, direção `in`) e no app até "Falar".
- Máximo de 2 observadores por chamada. O primeiro que assume vira dono do pedido; os outros saem.
- O pedido continua sendo decidido só por `POST /interfone/pedidos/:id/responder`; nenhum "abrir" novo.
- Sem transcrição ao vivo nesta entrega.
- Toda saída/troca de ponte derruba observadores ANTES (o facial nunca fica numa ponte de 2 com canal só de áudio).
- Visual Prestare Dark (cantos retos, Barlow Condensed nos rótulos, amarelo da marca só no AUTORIZAR).
- Mensagens e comentários em pt-BR, no estilo do código vizinho.

## Review Focus

1. Observador entra quando a IA já está saindo (agente terminando, `ia_fim`, chamada caindo): deve ser recusado, não ficar preso numa ponte sem facial (Task 2).
2. Dois moradores tocam "Falar" ao mesmo tempo: só um assume, o outro recebe 409 e sai da ligação (Tasks 2 e 5).
3. Observador desliga (fecha o app, perde rede) antes ou durante o som de LGPD: nada vaza, o canal é esquecido e a contagem de observadores cai (Task 3).
4. Card de outro morador AUTORIZA depois que alguém assumiu: 409 `pedido_assumido` e o card dele fecha (Task 5).
5. Tela ao vivo aberta por um card de pedido cuja ligação já acabou: abre no modo sem vídeo, sem pedir microfone (Task 7).

---

### Task 1: Token de voz com `modo`

**Files:**
- Modify: `click-cond-web/voz/src/token.js`, `click-cond-web/apps/api/src/app/interfone/token-voz.ts`
- Test: `click-cond-web/voz/test/token.test.js`, `click-cond-web/apps/api/src/app/interfone/token-voz.spec.ts`

**Interfaces:**
- Produces: claim opcional `modo: 'observar'` no JWT. `verificarTokenVoz` devolve `{ cid, papel, uid, nome, modo? }` (`modo` só `'observar'`; outro valor → token recusado). API: `ClaimsVoz.modo?: 'observar'`; `assinarTokenVoz` inclui `modo` quando presente.

- [ ] Teste (voz): `modo: 'observar'` com `papel: 'morador'` volta em `verificarTokenVoz`; `modo: 'x'` → `null`; sem `modo` → sem a chave.
- [ ] Teste (API): `assinarTokenVoz({..., modo: 'observar'})` gera token que o `verificarTokenVoz` da voz aceita (mesmo segredo) com `modo`.
- [ ] Rodar: `cd click-cond-web/voz && node --test test/token.test.js` e `npx jest -c apps/api/jest.config.cts token-voz` → falham.
- [ ] Implementar; rodar de novo → passam.
- [ ] Commit `feat(voz): token de entrada com modo observar`.

### Task 2: Máquina de estados — observador e assumir (`chamada.js`)

**Files:**
- Modify: `click-cond-web/voz/src/chamada.js`
- Test: `click-cond-web/voz/test/chamada.test.js`

**Interfaces:**
- Consumes: `entrou({ papel, uid, canal, modo })` (Task 3 passa `modo` do token).
- Produces (ações novas que a Task 3 executa):
  - `{ acao: 'atender_canal', canal }` (existente), `{ acao: 'mutar_canal', canal }`,
  - `{ acao: 'observador_entrar', canal, uid, aviso: boolean }` — `aviso: true` só no primeiro observador da chamada (tocar o som antes de pôr na ponte),
  - `{ acao: 'evento', evento: 'observando', uid }`, `{ acao: 'evento', evento: 'observador_saiu', uid }`,
  - `{ acao: 'desligar_observadores', exceto?: canal, motivo: 'assumiu' | 'responsavel' | 'fim' }`,
  - `{ acao: 'desmutar_canal', canal }`, `{ acao: 'tocar_ponte', som: 'vou-passar-para-o-morador' }`.
- Produces (métodos): `observadorEntrou({ uid, canal })` chamado por `entrou` quando `modo === 'observar'`; `assumir(uid) → acoes[]` (vazio se uid não observa ou estado ≠ `ia`); `observadorSaiu(canal) → acoes[]`; getter `observadores` (Map uid→canal).

Regras (testes):
- [ ] `estado === 'ia'` + `modo: 'observar'` + `papel: 'morador'` → `[atender_canal, mutar_canal, observador_entrar{aviso:true}, evento observando]`; estado continua `ia`; não cancela toques nem agenda fim.
- [ ] Segundo observador → `aviso: false`. Terceiro → `[recusar_canal]`. Mesmo uid duas vezes → o canal antigo sai (`desligar_observadores` só dele) e o novo entra.
- [ ] Observador com estado ≠ `ia` (chamando, portaria, atendida, encerrada) → `[recusar_canal]`; `papel` ≠ morador → `[recusar_canal]`.
- [ ] `assumir(uid)` de observador → estado `atendida`, `atendida = { papel: 'morador', uid, canal }`, ações na ordem: `desligar_observadores{exceto: canal, motivo:'assumiu'}`, `cancelar_toques`, `tocar_ponte vou-passar-para-o-morador`, `desmutar_canal`, `ia_morador_atendeu{uid}`, `evento atendida{papel:'morador', uid}`, `iniciar_escuta`, agendas `aviso` e `fim` (iguais às do `entrouNaIa`). Segundo `assumir` → `[]`.
- [ ] Morador chamado pela IA atende por `entrouNaIa` com observadores presentes → as ações começam por `desligar_observadores{motivo:'responsavel'}` (vale também para o responsável de plantão).
- [ ] Todo `fechar(...)` (encerrada, origem desligou, ia_fim, erro) inclui `desligar_observadores{motivo:'fim'}` antes de desligar o resto.
- [ ] `observadorSaiu(canal)` → remove e devolve `[evento observador_saiu{uid}]`.
- [ ] Rodar `node --test test/chamada.test.js` → falha; implementar; passa. Commit `feat(voz): observador mudo na portaria virtual e assumir`.

### Task 3: Serviço e controle da voz executam o observador

**Files:**
- Modify: `click-cond-web/voz/src/servico.js`, `click-cond-web/voz/src/ari.js`, `click-cond-web/voz/src/controle.js`, `click-cond-web/voz/src/api.js` (se o envio de evento precisar de rota nova), `click-cond-web/voz/deploy/gerar-sons.sh`, `click-cond-web/voz/sons/README.md`
- Test: `click-cond-web/voz/test/servico*.test.js` (o arquivo de testes do serviço que já existe; criar `test/servico-observador.test.js` se não houver um adequado), `test/controle.test.js`, `test/ari.test.js`

**Interfaces:**
- Consumes: ações da Task 2; `claims.modo` da Task 1.
- Produces: `ari.mutar(canal, ligado: boolean)` (`channels.mute`/`unmute`, direction `in`); `ari.pedirKeyframe?` só se já existir equivalente (usar o que `moverParaPonteNova` usa contra congelamento); rota de controle `POST /controle/chamadas/:id/assumir` com corpo `{ uid: number }` → `servico.assumir(id, uid)` (200 ok / 404 não achou / 409 não assumiu); eventos `observando`/`observador_saiu` enviados à API pelo mesmo caminho dos eventos de hoje.

- [ ] Teste: `entrar` com token `modo=observar` numa chamada em `ia` → canal atendido, mutado, som `sound:prestare/o-morador-esta-acompanhando` tocado na ponte, e SÓ DEPOIS `adicionarNaPonte`; `porCanal` registra papel `observador`.
- [ ] Teste: o som falha (play rejeita) → o canal é desligado e não entra na ponte; evento `observador_saiu`.
- [ ] Teste: o canal desliga durante o som → não é adicionado depois.
- [ ] Teste: `desligar_observadores` desliga os canais (exceto o indicado) e acontece antes de `mover_ponte`/`desligar_tudo` (ordem das chamadas ao ARI).
- [ ] Teste: `aoFim` de canal `observador` → `maquina.observadorSaiu`.
- [ ] Teste (controle): `POST .../assumir` sem `uid` inteiro → 400; com `uid` → chama `servico.assumir`.
- [ ] `gerar-sons.sh`: dois textos novos (Global Constraints); `sons/README.md`: duas linhas novas.
- [ ] Rodar `cd click-cond-web/voz && npm test` → tudo passa. Commit `feat(voz): observador na ponte da IA depois do aviso gravado; controle assumir`.

### Task 4: Migração e modelo — quem assumiu o pedido

**Files:**
- Create: `click-cond-web/prisma/sql/2026-12-14-pedido-assumido.sql`
- Modify: `click-cond-web/prisma/schema.prisma` (model `Interfone_Pedidos`)

**Interfaces:**
- Produces: `Interfone_Pedidos.assumido_por_id Int?` e `assumido_em DateTime? @db.DateTime(0)`.

- [ ] SQL: `ALTER TABLE Interfone_Pedidos ADD COLUMN assumido_por_id INT NULL, ADD COLUMN assumido_em DATETIME NULL;` (idempotência no padrão dos outros arquivos de `prisma/sql`).
- [ ] `npx prisma generate --schema prisma/schema.prisma` e `tsc -p apps/api/tsconfig.app.json --noEmit` → exit 0. Commit `feat(db): pedido do portão guarda quem assumiu`.
- [ ] (Publicação, fora desta execução: aplicar o SQL no RDS antes do push — ver memória "migracoes-sql".)

### Task 5: API — observar, assumir, trava do pedido, IA não toca quem assiste

**Files:**
- Modify: `apps/api/src/app/interfone/interfone-app.controller.ts`, `interfone-pedidos.service.ts`, `interfone-acoes.service.ts` (emissão de token com `modo`), `voz-controle.client.ts` (`assumir(id, uid)`), o controller interno que recebe eventos da voz (`observando`/`observador_saiu`), `interfone-ia.service.ts` (`chamar`)
- Test: `interfone-pedidos.spec.ts` (ou `interfone-pedidos.observar.spec.ts` novo), `interfone-ia.spec.ts`, o spec do controller interno

**Interfaces:**
- Consumes: Task 1 (`modo`), Task 3 (rota `assumir`, eventos), Task 4 (colunas).
- Produces:
  - `POST /interfone/pedidos/:id/observar` → `{ ao_vivo: true, entrada: DadosEntrada, pedido: PedidoResumo }` ou `{ ao_vivo: false, pedido: PedidoResumo }`. Conferências: vínculo e `assertDesdeDoVinculo` como `paraApp`, módulo ligado, pedido `pendente`, não assumido por outro, chamada da IA viva (`estado === 'ia'`). Token: `papel: 'morador'`, `modo: 'observar'`.
  - `POST /interfone/pedidos/:id/assumir` → `PedidoResumo` com `assumido_por_id`; 409 `pedido_assumido` (outro assumiu), 409 `ia_saiu` (chamada fora de `ia`), 409 `nao_observando` (voz devolveu 409/404). Grava `assumido_por_id/assumido_em` de forma condicional (`WHERE assumido_por_id IS NULL`), chama `cardAoVivo.encerrarDeOutros('portao', id, uid)`, audita `interfone_assumir`.
  - `responder`: pedido com `assumido_por_id` de outro uid → 409 `pedido_assumido`.
  - Observadores por chamada: guardados no estado compartilhado (`this.nucleo.estadoComp`, chave `interfone:observadores:<idChamada>`, TTL 20 min) a partir dos eventos da voz; `observar` audita `interfone_observar`.
  - `chamar()` (IA → morador): se algum observador da chamada é morador da unidade → `{ ok: false, motivo: 'morador_acompanhando' }` sem tocar; a ferramenta da IA recebe um texto que diga que o morador já acompanha pela câmera e pode assumir (seguir o mapeamento de motivos existente em `voz/src/ia`).
- [ ] Testes: observar com vínculo/sem vínculo (403)/pedido respondido (409)/chamada encerrada (`ao_vivo: false`, sem token)/assumido por outro (409); assumir feliz (grava, encerra cards dos outros, chama voz), assumir concorrente (só um grava), voz 409 → 409; responder de outro uid após assumir → 409 `pedido_assumido`, do próprio → ok; `chamar` com observador da unidade → `morador_acompanhando` e nenhum push; eventos `observando`/`observador_saiu` mantêm o conjunto.
- [ ] `npx jest -c apps/api/jest.config.cts apps/api/src/app/interfone apps/api/src/app/card-ao-vivo` e `tsc` → passam. Commit `feat(interfone): observar e assumir o pedido da IA`.

### Task 6: IA — contexto de observador

**Files:**
- Modify: `click-cond-web/voz/src/ia/agente.js` (e onde o motivo do `chamar_morador` vira texto para o modelo)
- Test: `click-cond-web/voz/test/ia-agente.test.js`

**Interfaces:**
- Consumes: ação `observador_entrar` (Task 3 avisa o agente: `c.agente?.observadorPresente?.()`), motivo `morador_acompanhando` (Task 5).
- Produces: `agente.observadorPresente()` injeta uma mensagem `[sistema]` curta ("O morador está acompanhando pela câmera e pode assumir a conversa. Continue normalmente.") uma vez; resultado `morador_acompanhando` do `chamar_morador` vira orientação "o morador já está acompanhando pela câmera; diga que ele pode falar a qualquer momento".
- [ ] Testes do agente para as duas mensagens; `npm test` da voz passa. Commit `feat(ia): agente sabe quando o morador acompanha`.

### Task 7: App — tela ao vivo do pedido

**Files:**
- Create: `click-cond-app/click-cond-app/lib/pages/shared/interfone/pedido_ao_vivo.dart`
- Modify: `lib/services/interfone/interfone_api.dart` (`observarPedido`, `assumirPedido`), `lib/services/interfone/sip_voz.dart` (entrar já mudo), `lib/pages/shared/interfone/pedido_portao.dart` (`abrir` tenta `observarPedido` primeiro), `lib/pages/shared/interfone/tela_chamada.dart` (extrair o componente de vídeo se necessário para reaproveitar, sem mudar o comportamento dela)
- Test: `test/interfone/pedido_ao_vivo_test.dart`, `test/interfone/interfone_api_pedido_test.dart` (ou o spec da API do interfone já existente)

**Interfaces:**
- Consumes: rotas da Task 5.
- Produces:
  - `InterfoneApi.observarPedido(int id) → Future<ObservacaoPedido>` com `aoVivo`, `entrada: DadosEntrada?`, `pedido: PedidoPortao`; lança `PedidoPortaoErro` (409/403/404).
  - `InterfoneApi.assumirPedido(int id) → Future<PedidoPortao>`; lança `PedidoPortaoErro` (409 com `motivo`).
  - `SipVoz` / `_SessaoSip`: parâmetro `entrarMudo: bool` (default false) — captura o microfone normalmente e deixa a trilha `enabled = false` desde o início.
  - `PedidoAoVivoPage({ required int id, required ObservacaoPedido inicial })`.
- Comportamento (testes de widget com SipVoz falso):
  - [ ] `aoVivo: true` → mostra área de vídeo, selo "AO VIVO", "OUVINDO", ficha (nome, tipo, documento mascarado, empresa, motivo, "Esperado hoje", "Autorizar cadastra até 23:59" quando `cadastrar`), botões FALAR COM O VISITANTE / NEGAR / AUTORIZAR.
  - [ ] `aoVivo: false` → abre a `PedidoPortaoPage` de hoje (sem vídeo, sem pedir microfone).
  - [ ] FALAR → chama `assumirPedido`; sucesso: `mudo(false)`, troca "OUVINDO" por controles de mudo/alto-falante; 409 `pedido_assumido` → aviso "<outro> assumiu a conversa" e sai da ligação.
  - [ ] AUTORIZAR/NEGAR → `responderPedido` (mesma regra da tela de hoje, incluindo aviso de cadastro recusado e bloqueio).
  - [ ] Sair da tela → `SipVoz.encerrar()`. Pedido respondido em outro lugar (`interfone_pedido_fim`) → fecha.
  - [ ] Permissão de microfone negada → modo sem vídeo (a `PedidoPortaoPage`), com aviso curto.
- [ ] `flutter analyze lib test` sem erros novos; `flutter test` passa. Commit `feat(app): tela ao vivo do pedido da portaria virtual`.

### Task 8: Verificação final e revisão

- [ ] `cd click-cond-web/voz && npm test`; `npx jest -c apps/api/jest.config.cts` (a suíte `relatorios.exportacao-rastro` já falha no main — conferir que é a única); `tsc` da API; `flutter test` e `flutter analyze` do app.
- [ ] Desfazer arquivos gerados tocados por `flutter pub get`/testes (`.flutter-plugins-dependencies`, `GeneratedPluginRegistrant.*`, fixtures).
- [ ] Push só de `feat/card-pedido-ia` → `ios-compila.yml` verde.
- [ ] Revisão do branch inteiro por um revisor novo (spec + plano + diff).
- [ ] PARAR antes de publicar: listar ao dono o que publicar (SQL no RDS, API em master+main, voz na EC2 + sons gerados no CloudShell, app 1.2.61 TestFlight + AAB), o visitante sintético a rodar no CloudShell e o roteiro da bancada.
