# IA que resolve — Entrega 2 (PIN e convite, encomenda e delivery, login do porteiro) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Criar três fichas novas no motor de diagnóstico da Entrega 1 e ligá-las à IA do "Pedir ajuda":
- `convite` (F2): PIN, QR e convite.
- `entrega` (F5): encomenda e delivery.
- `login` (F7): login do porteiro, com a correção nova "destravar login", que só o síndico confirma.

**Architecture:** Fichas novas em `apps/api/src/app/diagnostico/fichas/`, registradas no `DiagnosticoModule`. Os tipos de alvo novos entram em `TipoAlvo` e no `BuscaAlvoService`. A IA ganha os ids das fichas e dos alvos novos no enum de `diagnosticar`/`buscar` e no prompt. Console e CRM já mostram qualquer execução, então não precisam mudar. Não há banco novo.

**Spec:** `docs/superpowers/specs/2026-12-15-ia-diagnostico-resolucao-design.md`, seção 4.3 (F2, F5, F7) e seção 8. Base: Entrega 1, relatório em `docs/operacao/ia-diagnostico-entrega1-2026-12-16.md`.

## Global Constraints

As mesmas da Entrega 1 (`comum.md` do workspace). Em especial:
- **Autonomia no código.**
  - A IA só aplica `sozinha`.
  - `confirmar` vira botão.
  - `soSindico` só pode ser confirmado por síndico ou operadora.
  - Abrir porta, apagar, desbloquear e revogar nunca são correção.
- **Ficha nunca lança.** Verificação com falha vira `nao_verificado`. Prazo de 4 s por consulta.
- **Dado pessoal ao modelo:** no máximo nome e unidade. PIN nunca vai inteiro em texto: mostrar só os 2 últimos dígitos ("PIN terminado em 42").
- **Toda consulta filtra pelo condomínio do contexto.**
- **Reaproveitar regra existente** (exportar helper puro, sem duplicar): `validarCodigo` (visitantes.service.ts:5470), `credencialDoTerminal` / `Facial_Credenciais` (facial), `EncomendasService.notificar` (encomendas.service.ts:862), trava de login `login-trava:<chaveLockout(login)>` (auth.service.ts:123-171).

## Review Focus

1. Busca "PIN 123456" de outro condomínio nunca aparece.
2. Destravar login: o porteiro não consegue confirmar (403), o síndico consegue, e a ação é auditada. Login de outro condomínio nunca é destravado.
3. Reenviar aviso de encomenda que já foi retirada não deve rodar: a ficha não oferece, e o motor recusa se for chamado.
4. Encomenda sem ninguém da unidade com app: o achado diz "ninguém da unidade tem o app — avise pelo interfone", sem botão de reenviar.
5. PIN em conflito com usuário do instalador (`Facial_Credenciais.status='conflito'` ou `ids_alheios`): a ficha escala e não regrava.

---

### Task 1: Alvos novos e busca

**Files:** `diagnostico/diagnostico.tipos.ts`, `busca-alvo.service.ts` (+spec).

- `TipoAlvo` += `'encomenda' | 'delivery' | 'porteiro'`.
- `Ficha.id` += `'convite' | 'entrega' | 'login'`.
- `buscar(idCondominio, texto, tipo?)` passa a achar também:
  - **encomenda**: até 30 dias, status `Esperando`/`Aguardando` primeiro.
    - Casa pela unidade ("A 106", "106") e/ou por palavra da descrição ou do código de rastreio.
    - Rótulo: `"Encomenda <descrição curta> — A 106, aguardando desde 15/12"`.
    - Aparece com `tipo` 'encomenda', ou sem tipo quando o texto tem a palavra encomenda, pacote ou caixa.
  - **delivery**: `DeliveryAtendimentos` de até 2 dias.
    - Casa por unidade ou plataforma.
    - Rótulo: `"Delivery iFood — A 106, aguardando autorização"`.
    - Aparece com tipo 'delivery', ou com as palavras delivery, entregador, ifood, rappi.
  - **porteiro**: `Funcionarios_Portaria` do condomínio.
    - Casa por nome ou login, por prefixo de palavra.
    - Rótulo: `"<nome> — porteiro (login <login>)"`.
    - Aparece com tipo 'porteiro', ou com as palavras porteiro, login, senha, entrar no sistema.
  - **PIN de 6 dígitos**: o casamento já existe e devolve a pessoa/visitante dono do PIN. Garanta que ele confere `liberado=1` (minor da Entrega 1).
- Testes:
  - encomenda pela unidade;
  - delivery pela plataforma;
  - porteiro pelo login;
  - outro condomínio nunca aparece;
  - PIN de visita não liberada não casa.
- Commit `feat(diagnostico): busca acha encomenda, delivery e porteiro`.

### Task 2: Ficha `convite` (PIN, QR e convite)

**Files:** `fichas/ficha-convite.ts` (+spec), registrar no módulo.

- **Alvos:** `pessoa` e `visitante` (o dono do PIN ou da visita).
- **Verificações**, com códigos fixos:
  1. `visita`: tem visita com PIN agora? Considera liberada, janela, dia permitido, saída registrada e "PIN terminado em NN". Reaproveita `validarCodigo` ou os helpers de `escolha-visita.util`.
  2. `pin_terminal`: para cada facial com `cap.senha`, o estado em `Facial_Credenciais` (gravada, erro, conflito, nenhuma), com o nome do aparelho.
  3. `agente_pin`: o agente declara a capacidade `credencial_facial` (versão).
  4. `convite`: a última linha de `Convites_Visita` da pessoa (aguardando, preenchido, confirmado, recusado, expirado).
  5. `qr`: `qr_no_facial` do aparelho e `qr_app_habilitado` do condomínio. Só informa.
- **Correções:**
  - `regravar_pin` (`sozinha`): `syncPessoa` ou `syncVisitante`. Só se a visita está ativa e há terminal com `erro` ou `nenhuma`, sem conflito.
  - `renovar_visita` (`guia`, `nova-visita-visitante`): quando a visita venceu ou já teve saída.
  - `escalar`: conflito ou `ids_alheios`, agente sem a capacidade, ou visita ativa com PIN gravado e mesmo assim não abre.
- **Testes:**
  - visita vencida;
  - PIN com erro no terminal → regravar;
  - conflito → só escalar;
  - texto com o PIN só pelos 2 últimos dígitos.
- Commit `feat(diagnostico): ficha de PIN, QR e convite`.

### Task 3: Ficha `entrega` (encomenda e delivery)

**Files:** `fichas/ficha-entrega.ts` (+spec), registrar no módulo.

- **Alvo `encomenda`.**
  - Verificações:
    - `status`;
    - `aviso`: `notificado`/`notificado_em`; nunca avisada é problema;
    - `unidade`: existe e tem moradores;
    - `app_unidade`: quantos moradores da unidade têm aparelho registrado e `notif_encomendas=1`. Só contagem, sem nomes.
  - Correções:
    - `reenviar_aviso` (`confirmar`): chama `EncomendasService.notificar(id, operador)` com o operador montado de `quem`. Só com status `Aguardando` e se alguém da unidade pode receber. O motor recusa se, na hora de executar, o status já não for `Aguardando`.
    - `corrigir_unidade` (`guia`): `corrigir-unidade-encomenda`; confira o id em `roteiros-servicos.ts`.
    - `escalar`.
    - Se ninguém da unidade tem o app: achado "avise pelo interfone", sem reenviar.
- **Alvo `delivery`.**
  - Verificações:
    - `status` e há quanto tempo;
    - `linha_do_tempo`: os 3 últimos `DeliveryEventos`, só tipo e hora;
    - `autorizacao`: pendente há mais de 10 min é alerta;
    - `app_unidade`: como na encomenda.
  - Correções: só guia para o detalhe do delivery (confira o id do roteiro em `roteiros-servicos.ts`) e `escalar`.
  - Não altera status de delivery.
- **Testes:**
  - encomenda nunca avisada com app na unidade → `reenviar_aviso`;
  - sem app → sem reenviar;
  - já retirada → sem reenviar;
  - executar `reenviar_aviso` com status mudado → recusa;
  - delivery parado há 15 min → alerta.
- Commit `feat(diagnostico): ficha de encomenda e delivery`.

### Task 4: Ficha `login` e destravar login do porteiro

**Files:**
- `fichas/ficha-login.ts` (+spec), registrar no módulo.
- `auth/auth.service.ts`: novo método público `destravarLogin(login: string): Promise<boolean>`, que apaga `login-trava:` e `login-falha:` da chave. Teste.

- **Alvo:** `porteiro`.
- **Verificações:**
  - `ativo`: `Funcionarios_Portaria.ativo`; desativado vira o achado "desativado pelo síndico";
  - `trava`: travado por tentativas agora?;
  - `falhas`: quantas `LOGIN_FALHA` nas últimas 24 h no `audit_logs` desse login;
  - `ultimo_acesso`;
  - `turno` (informativo).
- **Correções:**
  - `destravar_login` (`confirmar`, `soSindico: true`): chama `destravarLogin` e audita. Só quando está travado.
  - `reativar` (`guia`, `ativar-desativar-porteiro`, `soSindico`): quando está desativado.
  - `esqueci_senha`: só achado ("use 'Esqueci minha senha' na tela de login"); não é correção.
  - `escalar`.
- **Testes:**
  - travado → `destravar_login` soSindico;
  - porteiro confirmando → 403 (pelo motor);
  - desativado → guia de reativar;
  - outro condomínio → "não achei".
- Commit `feat(diagnostico): ficha de login do porteiro e destravar`.

### Task 5: IA usa as fichas novas

**Files:** `suporte-ia/suporte-ia.service.ts` (+spec).

- Enums:
  - `ficha`: `pessoa, aparelhos, convite, entrega, login`.
  - `alvo_tipo` e `tipo` do `buscar`: mais `encomenda, delivery, porteiro`.
- O mapeamento do tipo errado (Entrega 1) continua valendo para os tipos novos.
- Prompt:
  - qual ficha usar:
    - PIN, QR ou convite → `convite`;
    - encomenda ou delivery → `entrega`;
    - porteiro não consegue entrar no sistema → `login`;
  - nunca repetir o PIN inteiro.
- Testes:
  - "o PIN 123456 não abre" → buscar → diagnosticar `convite`;
  - "o morador do 106 não recebeu aviso da encomenda" → `entrega`;
  - enums contêm as fichas novas.
- Commit `feat(suporte-ia): IA usa as fichas de PIN, entrega e login`.

### Task 6: Verificação, publicação e teste em produção

- [ ] `verifica.sh` verde, com a falha conhecida de relatórios.
- [ ] Revisão final do branch.
- [ ] Push em main e master; deploy verde.
- [ ] Teste no Boa Vista, só leitura:
  - "a encomenda do A 106 não chegou aviso";
  - "o porteiro João não consegue entrar";
  - pergunta de PIN.
  - Não clicar em reenviar nem em destravar sem o dono.
- [ ] Relatório `docs/operacao/ia-diagnostico-entrega2-2026-12-16.md` e memória.
