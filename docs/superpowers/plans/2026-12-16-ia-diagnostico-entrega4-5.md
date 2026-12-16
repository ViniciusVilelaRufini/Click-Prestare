# IA que resolve — Entregas 4 e 5 (sem ninguém pedir; placar) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A IA de diagnóstico passa a agir sem ninguém pedir e a ser medida.

- **Entrega 4 (proativo):**
  1. foto conferida **na hora** nas telas de cadastro do console (veredito sem bloquear o salvar);
  2. painel **"Saúde do condomínio"** no console (porteiro e síndico), com resumo no Dashboard e botão **Resolver**;
  3. **varredura noturna** por condomínio, em rodízio, que avalia só fotos novas ou trocadas de quem tem base de
     consentimento;
  4. o **chamado automático** de facial offline já chega diagnosticado (ficha `aparelhos`), com correção `sozinha`
     reverificada e o fechamento pela regra de sempre (aparelho voltou).
- **Entrega 5 (placar):** "voltou em 7 dias" conta como falha; placar no CRM por ficha e por correção. Nada muda
  comportamento sozinho.

**Architecture:**
- Tudo no módulo `apps/api/src/app/diagnostico/` (peças novas: `saude.service.ts`, `saude.controller.ts`,
  `saude-varredura.service.ts`, `chamados-diagnostico.service.ts`, `placar.service.ts`, `foto-na-hora.controller.ts`).
- O painel é **calculado ao vivo** a partir do que o banco já guarda (`face_sync_status`, `Facial_Credenciais`,
  `Encomendas`, consentimentos, telemetria do agente). A varredura só grava o que é caro: o veredito da foto de cada
  pessoa (`saude_fotos`, por `ref` do valor de `foto_pessoa`). Não existe tabela de "itens".
- O "Resolver" roda a ficha com quem clicou (`origem='painel'`). Correção `sozinha` mapeada → aplica na hora.
  Qualquer outra coisa → a execução é anexada a uma conversa do "Pedir ajuda" e o painel do chat abre já com o
  diagnóstico e os botões, sem rodar a ficha duas vezes e sem turno da IA.
- O chamado automático chega ao diagnóstico por um **ouvinte** registrado no `FacialService` (mesmo padrão do
  `AgentBridgeService.aoResultadoAtrasado`): o `FacialService` não importa o `DiagnosticoModule` (que já importa o
  `FacialModule`), então não há ciclo.
- O placar é uma leitura pura de `diagnostico_execucoes` (mais as colunas novas) e dos contadores de uso do
  Rekognition.

**Tech Stack:** NestJS + Prisma (MySQL/RDS, SQL manual), Angular standalone com signals (portaria-web e crm-web),
Amazon Rekognition (sa-east-1, `interfone/foto-rosto.ts`), jest.

**Spec:** `docs/superpowers/specs/2026-12-15-ia-diagnostico-resolucao-design.md`: 4.5, 4.6, 5, 6 (itens 4 e 5),
8.1 (consentimento manda) e 8.3 (chamado automático não fecha por achar). Base: planos
`2026-12-16-ia-diagnostico-entrega1.md`, `-entrega2.md` e `-entrega3.md`.

**Ambiente:**
- Worktree `C:/w/ia-entrega4`, branch `feat/ia-entrega4`, a partir de origin/main `8dd2986d`.
- `node_modules` é junção: **não** rodar `npm install`.
- Antes de qualquer `tsc`/`jest`: `npx prisma generate --schema=prisma/schema.prisma` (em `click-cond-web`; o client
  sai em `apps/api/src/app/prisma/generated`, dentro do worktree).
- Não mexer em `C:/w/tela-pc` nem em `C:/w/suporte-remoto`.

## Levantamento (o que existe e o que falta)

Caminhos relativos a `click-cond-web/` (API em `apps/api/src/app/`, console em `apps/portaria-web/src/app/`, CRM em
`apps/crm-web/src/app/`).

| Peça | Onde está | Situação |
|---|---|---|
| Motor | `diagnostico/diagnostico.service.ts`: `executar` `:102` (grava a linha em `:137-156`), `corrigir` `:161`, `checarPermissao` `:229` (`confirmar` só humano; `sozinha` aceita `sistema`), `marcarResolveu` `:384`, `limparAntigas` `:86` (180 dias) | sem `origem`, sem vínculo com chamado, sem "voltou" |
| Tipos | `diagnostico/diagnostico.tipos.ts:12` `ContextoFicha {idCondominio, quem, idConversa}` | falta `origem` e `idOcorrencia` |
| Achados | `ResultadoFicha.achados` são frases livres com nome (`ficha-pessoa.ts:362` etc.) | "mesmo achado" não dá para comparar por texto; os **códigos das verificações** são fixos (levantados abaixo) |
| Códigos das verificações | pessoa: `cadastro, idade, consentimento, foto, foto_pedida, gravacao, aparelhos, tentativas, bloqueado, visita, prestador_dias`; aparelhos: `agente, agente_versao, agente_fila, agente_atualizacao, online:<id>, relogio:<id>, ultimo_erro:<id>`; convite: `visita, pin_terminal, agente_pin, convite, qr`; entrega: `status, aviso, unidade, app_unidade, autorizacao, linha_do_tempo`; app: `cadastro, idade, email, conta, uso, condominio, login_falhas, redefinicoes, aparelhos, avisos, envios`; login: `ativo, trava, falhas, ultimo_acesso, turno`; interfone: `modulo, moradores, quem_atende, pedido, iphone_voip, monitores, chamadas, pedidos, portaria, plantao` | base da chave do achado (R9) |
| Avaliador de foto | `diagnostico/foto-qualidade.service.ts:125` `avaliar` (cache por sha256 dos bytes em `fotos_avaliacao` `:133`; Rekognition 6 s `:143`); `TEXTO_MOTIVO_FOTO` `:83` | sem teto de custo e sem origem |
| Ref da foto | `diagnostico/envios.service.ts:33` `refFoto` (sha256 do valor de `foto_pessoa`); `:82` `fotoPedida`; `:37` `quandoBrasilia` | reaproveitar para detectar foto trocada sem baixar bytes |
| Consentimento | `consentimentos/consentimentos.service.ts:40` `lerBiometriaAutorizada(prisma, ids)` (em lote), `:488` `autorizouBiometria`, `REVOGADO_PELO_OPERADOR`; terceiro: `consentimentos-terceiros.service.ts:106` `autorizouBiometria(alvo)` (uma pessoa por vez); menor: `common/idade.util.ts` `calcularIdade`, `temTermoResponsavel` | regra igual à da ficha (`ficha-pessoa.ts:386-451`, `podeTerRosto`) |
| Foto só de registro | `common/foto-registro.util.ts:16` `ehFotoSoDeRegistro` | fora da varredura |
| Estado compartilhado | `common/estado-compartilhado.ts`: `incrementarSeAbaixo` `:204`, `somar` `:266`, `listarPorPrefixo` `:322`, `criarSeAusente` `:148` | tetos e contadores do Rekognition sem tabela nova |
| Job no cluster | `common/lock-distribuido.ts:174` `executarComLock` (lock MySQL + período); padrão `FacialService.noCluster` (`facial/facial.service.ts:948`) | varredura usa o mesmo |
| Sync retry | `facial/facial.service.ts:1024` `tickSyncRetry` (30 min, `onlyPending`) | o painel não re-sincroniza nada sozinho |
| Chamado offline | `facial/facial.service.ts:1342` `handleDeviceStatusTransition`: abre em `:1402` (`origem:'sistema'`, categoria 'Dispositivos', descrição `descricaoChamadoOffline` `:459`) e fecha em `:1445` ('Solucionado', "O dispositivo voltou a ficar online."); só uma instância abre/fecha (`agent-bridge.service.ts:278-346`, UPDATE condicional) | sem gancho para o diagnóstico |
| Ouvinte (padrão) | `facial/agent-bridge.service.ts:676` `aoResultadoAtrasado(fn)` | copiar o padrão |
| Nota no chamado | `ocorrencias/ocorrencias.service.ts:1002` `createMessageDoSistema({idOcorrencia, mensagem, autorRotulo, origem:'crm'})`: grava em nome do síndico (ou do autor) com `[Rótulo]` no início e **manda push** do chat; sem síndico nem autor → 422 | falta origem `diagnostico` sem push |
| Chat "Pedir ajuda" | `suporte-conversas/suporte-conversas.service.ts`: `abrirOuAtual` `:253` (sempre dispara a IA, `:293`), `gravarDaIa` `:386` (só com IA ligada), `gravarSistema` `:406`; a IA só lê no histórico mensagens `porteiro/sindico/ia` (`suporte-ia/suporte-ia.service.ts:741-768`, sistema é pulado) | falta "abrir com diagnóstico pronto, sem turno da IA" |
| Botões do chat | `suporte-conversas.controller.ts:212` `correcoes/:idCorrecao`, `:234` `resolveu` (exigem `id_conversa` da execução, `execucaoOu404`) | anexar a execução do painel à conversa |
| Console: abrir chat | `ajuda/ajuda.service.ts:259` `carregar()`, `:295` `abrir()`; mensagem `diagnostico` desenhada pelo `tipo`, qualquer autor (`ajuda.service.ts:80`) | reaproveitar |
| Console: fotos | `shared/facial-capture.component.ts:144` (`captured`); Moradores `moradores/moradores-page.component.ts:174` e `:790-845` (`fotoPessoaBase64`); Visitantes e Prestadores (mesmo componente, `data.modo`) `visitantes/visitantes-page.component.ts:250` e `:1544-1592`; Funcionários = `/prestadores/cadastro` (`Prestadores_servico`) `prestadores/prestadores-page.component.ts:186-200` (`editAcessoForm`) e `:682-713`; liberação rápida no Dashboard `dashboard/dashboard-page.component.ts:445-470` (`novoFoto`, câmera no html `:1411`) | ponto de entrada do veredito |
| Corpo da requisição | `common/limite-corpo.ts:30` padrão 2 MB; rotas de upload só por lista | endpoint novo fica no padrão (R2) |
| Auditoria automática | `common/interceptors/skip-audit.decorator.ts:17` `@SkipAudit()` | **obrigatório** na rota da foto: o interceptor gravaria a imagem no `audit_logs` |
| Throttle | `@Throttle({ medium: {...} })` (`auth/auth.controller.ts:21`) | usar nas rotas novas |
| Estado dos aparelhos | `suporte/suporte.service.ts:93` `estado(idCond)` (online, `relogioDesvioS`, `ultimoErro`, ações) | painel lê ao vivo |
| Ficha Aparelhos | `diagnostico/fichas/ficha-aparelhos.ts`: agente offline → só `escalar` `:66`; `atualizar_agente` `sozinha` `:125`; aparelho offline → `reiniciar_aparelho` `confirmar` `:203` e `conferir_cadastros` `sozinha` `:209` (que não funciona com o aparelho fora); `pedir` mapeia `sistema`→`ia` `:221` | chamado só aplica `atualizar_agente` (R12) |
| Menu do console | `shell/sidebar.component.ts:156-200` (grupo "Principal": Dashboard, Interfone) | entrada nova "Saúde do condomínio" |
| Dashboard | `dashboard/dashboard-page.component.html:195-230` (KPI "Ocorrências abertas", classe `ps-kpi`) | resumo no mesmo formato |
| CRM | abas em `crm/crm-page.component.ts:60-160` e `app.routes.ts:76` (padrão "Qualidade IA": `crm/tabs/crm-qualidade-ia.component.ts`, endpoint `crm/interfone/qualidade-ia` com `CrmAdminGuard`, `crm/crm-interfone.controller.ts:77`); Chamados `crm/tabs/crm-chamados.component.ts` (chat da ocorrência) | aba nova "Diagnóstico IA" e bloco no modal do chamado |

## Rulings (decisões técnicas)

- **R1. Conferência na hora = endpoint sem identidade e sem guardar imagem.**
  - `POST condominios/:idCondominio/diagnostico/foto/conferir`, corpo `{ foto: dataURL, para: 'morador' | 'visitante' | 'prestador' | 'funcionario' | 'liberacao' }`, resposta `{ estado: 'boa' | 'ruim' | 'nao_verificado', motivo?: MotivoRosto, texto: string }`.
  - Só porteiro do console ou síndico do condomínio (mesma regra do `abridor` do `SuporteConversasController`). Morador, CRM e outro condomínio → 403.
  - Não recebe id de pessoa e não grava a imagem. Grava só o cache `fotos_avaliacao` (hash dos bytes + veredito), como já fazem as fichas: é o "só o veredito" do spec 8.1.
  - `@SkipAudit()`, `@Throttle({ medium: { limit: 30, ttl: 60_000 } })`, log só com o motivo.
  - Spec 8.1: roda no momento da coleta, com a pessoa presente, independente da caixa de declaração.
  - **Exceção (decisão do dono 1, 16/12):** quando o formulário indica menor de 18 (data de nascimento preenchida e menor), a foto **não** vai à conferência automática. A tela mostra "Menor de idade: sem conferência automática; confira a foto você mesmo".
  - O servidor também recusa: o corpo ganha `menor?: boolean`, e `menor: true` → 400 sem chamar `avaliar`. É uma defesa a mais caso a tela erre.
- **R2. Tamanho:** o console manda o mesmo dataURL que vai salvar quando ele tem até 1,5 MB decodificado (o `compressImage` já gera até 1200 px). Maior que isso → reduz só para a conferência (1024 px, JPEG 0,85); nesse caso o cache não casa com a foto salva, aceito. A rota fica no teto padrão de 2 MB (`limite-corpo.ts` não muda). O servidor recusa mais de 1,5 MB decodificado com `nao_verificado` "foto grande demais para conferir".
  - O `StorageService.uploadDataUrl` grava os bytes do dataURL sem recomprimir (`storage.service.ts`, `Buffer.from(rawBase64)` → `PutObject`). Por isso a foto conferida na hora já entra no cache e a varredura não paga de novo. Conferir isso na Task 4.
- **R3. Tetos do Rekognition** (custo ~US$ 0,001 por imagem; o teto é em imagens, não em dinheiro). Só conta chamada real (cache por hash não conta). Contado **antes** de chamar, no `FotoQualidadeService`, com `EstadoCompartilhado.incrementarSeAbaixo`:

  | Teto | Chave | Padrão | Env |
  |---|---|---|---|
  | global por dia (todas as origens) | `rekognition:teto:<AAAA-MM-DD>` | 3000 (≈ US$ 3/dia) | `REKOGNITION_TETO_DIA` |
  | conferência na hora, por condomínio por dia | `rekognition:teto:<dia>:na_hora:<idCond>` | 300 | `REKOGNITION_TETO_NA_HORA` |
  | varredura, global por noite | `rekognition:teto:<dia>:varredura` | 1500 | `REKOGNITION_TETO_VARREDURA` |
  | varredura, por condomínio por passada | (na passada) | 150 | `SAUDE_VARREDURA_POR_COND` |

  - Estourou → `nao_verificado` "limite de conferências do dia atingido; tente amanhã". A ficha que o porteiro pediu (`origem:'ficha'`) só obedece ao global.
  - Contadores de uso para o placar: `rekognition:uso:<dia>:<origem>` (`somar`, TTL 100 dias).
  - Conta de pior caso: US$ 3/dia, ≈ US$ 90/mês. Esperado: a primeira passada da base (15 condomínios × ~400 fotos ≈ 6.000 imagens ≈ US$ 6, uma vez, espalhada em ~3 noites pelo teto de 150), depois ~10 fotos novas por condomínio por dia (≈ US$ 0,15/dia).
- **R4. Painel ao vivo, sem tabela de itens.**
  - `SaudeService.levantar(idCondominio)` monta a lista a partir do banco e da telemetria.
  - Cache em memória por condomínio de 60 s (o EB roda 1 instância; outra instância só recalcula).
  - Cada grupo roda com `comPrazo` de 4 s. Grupo que falhou vem com `naoVerificado: true` ("não consegui ler agora"), nunca como "tudo certo".
  - Itens (chave estável `tipo:alvo_tipo:alvo_id`):

  | tipo | de onde | ficha / alvo | Resolver |
  |---|---|---|---|
  | `foto_ruim` | `saude_fotos.estado='ruim'` com `ref = refFoto(foto atual)`, pessoa ainda com base (morador: consentimento relido em lote) | pessoa / morador, pessoa, prestador, visitante | chat |
  | `foto_a_refazer` | `diagnostico_envios` `foto_nova` `enviado` nos últimos 30 dias com `ref = refFoto(foto atual)` (esconde o `foto_ruim` da mesma pessoa) | pessoa / morador | chat |
  | `rosto_erro` | `face_sync_status='error'` (Moradores; Pessoas e Prestadores_servico não bloqueados e no prazo; Visitantes com término ≥ agora) | pessoa / tipo da tabela | aplica `regravar_rosto` |
  | `rosto_pendente` | `face_sync_status='pending'` com `updated_at` há mais de 30 min | pessoa | aplica `regravar_rosto` |
  | `aguardando_aceite` | morador com conta (`id_user`), sem nenhuma resposta de biometria e sem `REVOGADO_PELO_OPERADOR`. Quem recusou não entra (é escolha dele) | pessoa / morador | chat (lembrete é `confirmar`) |
  | `sem_app` | morador maior com `id_user`, sem `Users_Devices` e sem `fcm_token` | app / morador | chat |
  | `agente_offline` | `SuporteService.estado` → agente offline (um item só, alvo `portaria`) | aparelhos / portaria | chat |
  | `aparelho_offline` | aparelho ativo com `online === false` | aparelhos / aparelho | chat |
  | `relogio` | `|relogioDesvioS| > 60` | aparelhos / aparelho | aplica `acertar_relogio:<id>` |
  | `pin_erro` | `Facial_Credenciais.status IN ('erro','conflito')`, `removido_em` nulo, visita ainda valendo | convite / pessoa (`id_pessoa`) | `erro` → aplica `regravar_pin`; `conflito` → chat |
  | `encomenda_sem_aviso` | `Encomendas.status='Aguardando'`, `notificado` 0/nulo, criada há mais de 2 h | entrega / encomenda | chat |

  - Listas grandes (`aguardando_aceite`, `sem_app`) vêm com o total e os 50 primeiros.
  - Ao console vai nome e unidade (ele já vê). Nunca CPF, e-mail, telefone ou foto.
- **R5. Varredura noturna** (`SaudeVarreduraService`).
  - Tick de 10 min, `executarComLock('saude:varredura', …, { duracaoMaximaMs: 9 min })`, só entre **01:00 e 05:00 de Brasília**.
  - Cada tick processa **um** condomínio: o ativo, com facial ativo, cuja última passada (`saude_varreduras`) é a mais antiga, pulando quem já rodou nas últimas 20 h. 15 condomínios × 24 ticks na janela dão folga.
  - **Candidatos**, nesta ordem:
    1. moradores com foto (não só de registro), conta com biometria autorizada (`lerBiometriaAutorizada` em lote), sem `REVOGADO_PELO_OPERADOR`, maior de idade ou menor com `temTermoResponsavel`;
    2. Pessoas, Prestadores_servico e Visitantes (com término ≥ agora) não bloqueados, com foto, e `ConsentimentosTerceirosService.autorizouBiometria` verdadeiro (declaração aceita + maior), um por vez.
    - Spec 8.1: **sem base, a foto nunca é baixada nem avaliada**. A linha velha de `saude_fotos` dessa pessoa é apagada.
  - **Trocou a foto?** Compara `refFoto(foto_pessoa)` com `saude_fotos.ref`. Igual → pula sem baixar nada. Diferente → `fotos.avaliar(valor, { origem:'varredura', idCondominio })`; o cache por hash dos bytes evita pagar de novo quando a mesma imagem foi conferida na hora.
  - `boa`/`ruim` → upsert em `saude_fotos`. `nao_verificado` → não grava (tenta na próxima noite).
  - Paradas: teto por passada (150), teto do dia (R3), 6 min de relógio. Concorrência 2.
  - Limpeza na mesma passada: linhas de `saude_fotos` de pessoa que não existe mais, sem foto ou sem base.
  - "Voltou" do painel (R10) na mesma passada.
  - Grava `saude_varreduras` (contagens, motivo da parada).
  - **Ligada para todos os condomínios com facial** (decisão do dono 2, 16/12). Dois interruptores:
    - `SAUDE_VARREDURA=0` no env: interruptor geral da Prestare (padrão ligado);
    - coluna nova `Condominios.saude_varredura` (TINYINT, padrão 1): **o síndico desliga em Configurações** (R16).
  - Condomínio com `saude_varredura=0` não é escolhido no rodízio.
  - Sync e credencial com erro não precisam da varredura: o painel lê ao vivo e o `tickSyncRetry` já refaz os pendentes. A varredura **não** chama sync nenhum.
- **R6. Resolver.**
  - `POST condominios/:idCondominio/saude/resolver` `{ tipo, alvo_tipo, alvo_id }` (porteiro ou síndico; `@Throttle` 20/min).
  - O servidor não confia no corpo: confere que o item existe agora (`levantar` sem cache, só o grupo daquele tipo) e pega ficha, alvo e correção do mapa da R4.
  - Roda `diagnostico.executar(ficha, { idCondominio, quem, origem:'painel' }, alvo)`, com `quem` = porteiro ou síndico que clicou.
  - Item com correção `sozinha` mapeada e a execução oferecendo exatamente esse código com autonomia `sozinha` → `diagnostico.corrigir(id, ctx)` → `{ acao:'aplicada', ok, texto, idExecucao }`.
  - Qualquer outro caso (correção `confirmar`/`guia`, situação mudou) → `{ acao:'chat', idExecucao, rotulo }`.
  - O console então chama `POST condominios/:idCondominio/suporte/conversas/diagnostico` `{ idExecucao }`:
    - `DiagnosticoService.anexarConversa(idExecucao, idCond, idConversa, quem)` grava `id_conversa` só se a linha é deste condomínio, foi criada por este `quem` há menos de 15 min e ainda não tem conversa. Senão → 404;
    - `SuporteConversasService.abrirComDiagnostico` (sob o mesmo lock do `abrirOuAtual`) grava a mensagem do porteiro "Resolver pelo painel Saúde: <rótulo>" **sem disparar a IA**;
    - em seguida grava a mensagem `tipo='diagnostico'` com `dados.execucao`. O autor é `ia` (`AUTOR_IA`) quando a IA está ligada, para ela ver os ids das correções no histórico (`suporte-ia.service.ts:752`); senão o autor é `sistema`;
    - avisa o console, que faz `ajuda.carregar()` e `ajuda.abrir()`. Os botões funcionam porque `execucaoOu404` passa a casar `id_conversa`.
  - A ficha roda uma vez só e não há turno de modelo (sem custo de IA e sem chance de a IA "diagnosticar de novo").
- **R7. Chamado automático diagnosticado.**
  - `FacialService` ganha `aoChamadoAutomatico(fn)` e emite dois eventos, sempre `void` e `try/catch`, depois do que já faz (nada atrasa o heartbeat):
    - `{ evento:'aberto', idOcorrencia, device }` após o `ocorrencias.create` (`:1402`, que passa a guardar o `id`);
    - `{ evento:'resolvido', idsOcorrencia, device }` após fechar (`:1445`).
  - `ChamadosDiagnosticoService` (no `DiagnosticoModule`, registra o ouvinte no `onModuleInit`) usa um registro de categorias técnicas `DIAGNOSTICO_POR_CHAMADO = { Dispositivos: { ficha:'aparelhos', alvo: (ev) => ({tipo:'aparelho', id: ev.device.id}) } }`. Categoria nova entra só no registro.
  - **Aberto:**
    - teto de 6 diagnósticos por condomínio por hora (`incrementarSeAbaixo`);
    - roda a ficha com `quem={tipo:'sistema', id:null, nome:'Diagnóstico automático'}`, `origem:'chamado'` e `idOcorrencia`;
    - aplica **só** correção `sozinha` da lista `SOZINHA_NO_CHAMADO = ['atualizar_agente']`, no máximo 1 vez por condomínio a cada 24 h (`criarSeAusente`). As outras `sozinha` da ficha (relógio, conferir cadastros) exigem o aparelho online;
    - grava a nota (R8).
  - **Reverificação:** com correção aplicada, `setTimeout` de 5 min (`unref`) roda a ficha de novo, só se o chamado ainda está Pendente/Ciente, e grava a segunda nota: "Reverificado às HH:MM: <aparelho> continua offline" ou "…está online".
    - Spec 8.4 pede sem fila assíncrona: se a API reiniciar nesse meio, a reverificação se perde e o chamado fecha pela regra de sempre (lacuna aceita).
  - **Resolvido:** `diagnostico_execucoes` com `id_ocorrencia` dos ids e `resolveu` nulo → `resolveu=1` (o problema sumiu). **Nunca** fecha chamado: quem fecha é a regra existente (spec 8.3).
- **R8. Nota no chamado** = `OcorrenciasService.createMessageDoSistema` com `origem:'diagnostico'`, `autorRotulo:'Diagnóstico Prestare'` e opção nova `notificar:false` (sem push: não acordar o síndico de madrugada por uma nota técnica).
  - Texto curto em pt-BR, sem dado pessoal: o que verificou (✓/✗ por linha), o que tentou e o próximo passo (do achado), mais "Este chamado fecha sozinho quando o aparelho voltar."
  - Sem síndico nem autor (422) → `warn`, sem nota. A execução fica ligada por `id_ocorrencia` e o CRM mostra no modal do chamado (Task 13).
  - **Visível ao síndico e à Prestare** (decisão do dono 3, 16/12):
    - o síndico vê no chat da ocorrência no app e no console;
    - a Prestare vê no CRM (chat do chamado e bloco "Diagnóstico automático");
    - o texto da nota é escrito para o síndico ler: português simples e o próximo passo que ele ou o porteiro podem fazer.
- **R9. Chave do achado = códigos das verificações com `estado='problema'`**, em ordem e sem repetir, gravados na coluna nova `problemas` (CSV, até 500 caracteres; ex.: `foto,gravacao` ou `online:12`).
  - Frases livres não servem (têm nome e mudam de texto).
  - Para agregar no placar, `online:12` → `online` (`codigoBase`), com o id guardado à parte para o padrão por aparelho.
- **R10. "Voltou em 7 dias" conta como falha.**
  - Execução E1 "dada como resolvida" = `resolveu=1` **ou** alguma correção com `estado='aplicada'`.
  - **No motor:** ao gravar E2 (qualquer origem), procura E1 no mesmo condomínio, ficha, `alvo_tipo` e `alvo_id` (nulo casa nulo), criada nos 7 dias anteriores, dada como resolvida, com `voltou_em` nulo e `problemas` que cruza com o de E2. Achou → `voltou_em = E2.criada_em`, `voltou_execucao = E2.id`. Best-effort (`comPrazo` 4 s, nunca lança, não atrasa a resposta: roda depois do `create`).
  - **Na varredura:** item aberto no painel cujo `tipo` corresponde a um código (`foto_ruim`/`foto_a_refazer`→`foto`, `rosto_*`→`gravacao`, `aguardando_aceite`→`consentimento`, `sem_app`→`aparelhos` da ficha app, `aparelho_offline`→`online:<id>`, `relogio`→`relogio:<id>`, `pin_erro`→`pin_terminal`, `encomenda_sem_aviso`→`aviso`) e que tem E1 dada como resolvida nos 7 dias → `voltou_em = agora` (`voltou_execucao` nulo).
  - Linhas de antes desta entrega (sem `problemas`) ficam de fora.
- **R11. Placar só lê.**
  - `PlacarService.calcular({ dias: 7 | 30 | 90, idCondominio? })` lê em páginas de 2.000 (teto de 50.000 linhas, avisa se cortou) e calcula numa função pura `calcularPlacar(linhas, nomes)`.
  - **Definições** (escritas na tela):
    - sucesso = `resolveu=1` e `voltou_em` nulo;
    - falha = `resolveu=0` ou `voltou_em` preenchido;
    - sem retorno = o resto (fica fora da taxa e aparece à parte);
    - taxa de resolução = sucesso / (sucesso + falha).
  - **Por ficha:** execuções; com problema; sucesso, falha e sem retorno; voltaram; achado mais comum (código base + título); "verificação que nunca encontra nada" (rodou 30 ou mais vezes, com estado diferente de `nao_se_aplica`, e nunca deu `problema` nem `alerta`); "verificação que mais falha ao rodar" (`nao_verificado` acima de 20%).
  - **Por correção** (código base): oferecida, aplicada, falhou, e entre as aplicadas sucesso, falha e voltou.
  - **Padrões:**
    - por condomínio: execuções, com problema, chamados automáticos, achado mais comum;
    - por aparelho: vezes com `online:<id>` em problema e chamados automáticos, com o nome do aparelho.
  - **Origem:** chat, painel, chamado.
  - **Custo:** imagens do Rekognition por origem e por dia (`rekognition:uso:*`) e passadas da varredura.
  - Sem `alvo_rotulo`, sem nome de pessoa: só ids de condomínio e de aparelho, com nomes.
  - **Nada muda comportamento sozinho:** nenhum código lê o placar para decidir algo. O teste garante que o serviço só faz `findMany`/`count`.
- **R12. Correções que o chamado aplica sozinho:** só `atualizar_agente` (ver R7). Reiniciar aparelho e agente continuam `confirmar` (botão para porteiro, síndico ou operadora).
- **R13. Retenção:** `saude_varreduras` sai em 180 dias, junto da limpeza de `limparAntigas`. `saude_fotos` é estado atual: a própria varredura limpa. Contadores do Rekognition têm TTL de 100 dias.
- **R14. Console:**
  - componente novo `app-foto-veredito` (input `foto` + `para` + `menor`), colocado ao lado da prévia da foto nas quatro telas;
  - tela nova `/saude` ("Saúde do condomínio", grupo "Principal" do menu, porteiro e síndico), mais o card de resumo no Dashboard (formato `ps-kpi`);
  - selo "Foto a refazer" na lista de Moradores, que vem do endpoint do painel (fecha a R12 da Entrega 3).
  - Tema Prestare Dark e classes `ps-*` existentes; texto sempre por interpolação.
- **R16. Interruptor da varredura nas Configurações** (decisão do dono 2).
  - Coluna `Condominios.saude_varredura TINYINT NOT NULL DEFAULT 1`. Todo condomínio começa ligado.
  - Rotas, no mesmo padrão do "QR no app" (`credenciais/credenciais.controller.ts:48-56`, `credenciais.service.ts:286-308`):
    - `GET condominios/:id/saude/varredura` → `{ ligada, ultimaVarreduraEm }`, para porteiro e síndico;
    - `PATCH condominios/:id/saude/varredura` `{ ligada: boolean }`, **só síndico** (`isSindicoEstrito`; o porteiro leva 403).
  - Auditoria `CONFIG` no módulo `saude`, com "Síndico desligou (ou ligou) a conferência noturna das fotos".
  - **Desligar** apaga as linhas de `saude_fotos` do condomínio: nenhum veredito fica guardado.
    - O grupo `foto_ruim` some do painel, que mostra "Conferência noturna das fotos desligada pelo síndico (Configurações)".
    - Os outros grupos (ao vivo) continuam.
  - **Religar:** a próxima noite avalia de novo. O cache por hash (`fotos_avaliacao`) evita pagar de novo pelas imagens já conferidas.
  - Não mexe na conferência na hora nem na ficha que o porteiro pede: o interruptor é só da varredura noturna. O texto da tela diz isso.
- **R15. Módulos:** `DiagnosticoModule` passa a importar `OcorrenciasModule`, que não importa nada (`ocorrencias/ocorrencias.module.ts`), então não há ciclo.
  - Os controllers novos (`SaudeController`, `FotoNaHoraController`, `CrmDiagnosticoController`) ficam no `DiagnosticoModule`. O do CRM usa `CrmAdminGuard`, que é importável sem módulo.
  - O endpoint `conversas/diagnostico` fica no `SuporteConversasController`, que já tem `DiagnosticoService`.

## Global Constraints

As das Entregas 1, 2 e 3, e mais:
- **Consentimento manda (spec 8.1):**
  - a varredura e o painel só avaliam no Rekognition foto de quem tem base: morador com aceite vigente, não revogado, maior de idade ou menor com termo; terceiro com declaração aceita e maior de idade;
  - quem não tem base aparece como `aguardando_aceite` (só morador que nunca respondeu), sem a foto avaliada;
  - a conferência na hora roda na coleta (R1), sem guardar a imagem.
- **Interruptor do síndico** (R16): com a varredura desligada no condomínio, nenhuma foto dele é avaliada à noite e nenhum veredito fica guardado.
- **Custo com teto** (R3), contado antes de chamar o Rekognition. Teto estourado vira `nao_verificado`, nunca "foto boa".
- **Nada atrasa o portão:** o ouvinte do chamado roda fora do heartbeat (`void`, `try/catch`), e a varredura roda de madrugada, com lock e teto de tempo.
- **Chamado não fecha por achar (spec 8.3):** o diagnóstico só anota e marca `resolveu` quando a regra de sempre fecha.
- **Nada muda comportamento sozinho:** o placar é leitura. Mudar roteiro, prompt ou regra é decisão humana.
- **Privacidade:**
  - painel, nota do chamado e placar sem CPF, telefone, e-mail ou foto;
  - nota do chamado e placar sem nome de pessoa;
  - a imagem da conferência na hora nunca vai a log, auditoria ou disco.
- **Ficha nunca lança, motor nunca lança no "voltou"**, e todo grupo do painel tem prazo.
- **Banco:** `prisma/sql/2026-12-16-diagnostico-saude-placar.sql`, idempotente, aplicado no RDS (conta 850401152034) **antes** do push.

## Review Focus

1. A rota `diagnostico/foto/conferir` tem `@SkipAudit()`. Nenhum `audit_logs`, log ou tabela recebe o dataURL. Token de morador, de CRM ou de outro condomínio → 403.
2. A varredura nunca chama `avaliar` (nem baixa bytes) de morador sem aceite, revogado ou menor sem termo, nem de terceiro sem declaração. Foto com a mesma `ref` não é baixada de novo. O 151º candidato da passada fica para a próxima noite.
3. Teto do dia estourado → `nao_verificado`, nenhuma chamada ao detector. Cache acertado não conta no teto.
4. Resolver:
   - o corpo é só a chave, e o servidor relê o item;
   - item que sumiu → 404;
   - correção `confirmar` nunca é aplicada pelo painel;
   - a execução anexada só aceita a conversa de quem a criou, em 15 min;
   - a abertura pelo painel não dispara turno da IA.
5. Chamado automático:
   - só `atualizar_agente` é aplicado, uma vez por dia por condomínio;
   - nunca fecha chamado;
   - a nota não manda push;
   - falha do diagnóstico não quebra `handleDeviceStatusTransition` (teste com ouvinte que lança).
6. "Voltou": E2 com outro alvo, outra ficha, problema diferente ou E1 de outro condomínio não marca E1. E1 não dada como resolvida não é marcada.
7. Menor de 18 na conferência na hora: a tela não chama e o servidor recusa `menor: true`. Varredura desligada pelo síndico: o condomínio não entra no rodízio, `saude_fotos` dele é apagada, e o PATCH do porteiro dá 403.
8. Placar: o JSON não tem `alvo_rotulo`, nome de pessoa ou texto de achado com nome (só códigos e títulos das verificações).

---

### Task 1: Banco (saude_fotos, saude_varreduras, colunas novas nas execuções)

**Files:**
- Create: `click-cond-web/prisma/sql/2026-12-16-diagnostico-saude-placar.sql`
- Modify: `click-cond-web/prisma/schema.prisma`: models `Saude_Fotos` e `Saude_Varreduras` ao lado de `Diagnostico_Envios`; relações e o campo `saude_varredura` em `Condominios`; campos novos em `Diagnostico_Execucoes`.
- Test: `apps/api/src/app/diagnostico/diagnostico.schema.spec.ts` (acrescentar)

**SQL** (mesmo cabeçalho e padrão de `2026-12-16-diagnostico.sql`; `ALTER` idempotente por `information_schema` + `PREPARE`, numa sessão só):

```sql
-- 16/12 (IA de diagnóstico, entregas 4 e 5): painel "Saúde do condomínio", varredura de fotos e placar.
-- saude_fotos: veredito atual da foto de cada pessoa (só de quem tem base de consentimento), pela `ref`
--   (sha256 do valor de foto_pessoa) — foto trocada = ref diferente = avalia de novo. Sem nome, sem foto.
-- saude_varreduras: uma linha por passada noturna por condomínio (rodízio, custo, motivo da parada).
-- diagnostico_execucoes: origem (chat/painel/chamado), vínculo com o chamado automático, códigos dos problemas
--   (chave do "mesmo achado") e "voltou em 7 dias".
-- Tabelas novas vazias e colunas novas nulas. Nada é apagado. Idempotente. MySQL 8.4.
-- APLICAR ANTES DO DEPLOY do código novo.

SET SESSION lock_wait_timeout = 10;

CREATE TABLE IF NOT EXISTS `saude_fotos` (
  `id`            INT          NOT NULL AUTO_INCREMENT,
  `id_condominio` INT          NOT NULL,
  `pessoa_tipo`   VARCHAR(12)  NOT NULL,
  `pessoa_id`     INT          NOT NULL,
  `ref`           CHAR(64)     NOT NULL,
  `hash`          CHAR(64)     NULL DEFAULT NULL,
  `estado`        VARCHAR(8)   NOT NULL,
  `motivo`        VARCHAR(20)  NULL DEFAULT NULL,
  `avaliada_em`   DATETIME(3)  NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_saudefoto_pessoa` (`pessoa_tipo`, `pessoa_id`),
  KEY `idx_saudefoto_cond` (`id_condominio`, `estado`),
  CONSTRAINT `fk_saudefoto_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `saude_varreduras` (
  `id`             INT          NOT NULL AUTO_INCREMENT,
  `id_condominio`  INT          NOT NULL,
  `iniciada_em`    DATETIME(3)  NOT NULL,
  `terminada_em`   DATETIME(3)  NULL DEFAULT NULL,
  `candidatas`     INT          NOT NULL DEFAULT 0,
  `sem_base`       INT          NOT NULL DEFAULT 0,
  `iguais`         INT          NOT NULL DEFAULT 0,
  `avaliadas`      INT          NOT NULL DEFAULT 0,
  `do_cache`       INT          NOT NULL DEFAULT 0,
  `ruins`          INT          NOT NULL DEFAULT 0,
  `nao_verificadas` INT         NOT NULL DEFAULT 0,
  `voltas`         INT          NOT NULL DEFAULT 0,
  `parou`          VARCHAR(16)  NULL DEFAULT NULL,
  `erro`           VARCHAR(255) NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_saudevar_cond` (`id_condominio`, `iniciada_em`),
  CONSTRAINT `fk_saudevar_cond` FOREIGN KEY (`id_condominio`) REFERENCES `Condominios` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- diagnostico_execucoes: uma coluna por bloco (mesmo padrão do ALTER de suporte_conversas).
SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND COLUMN_NAME = 'origem') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD COLUMN `origem` VARCHAR(12) NULL',
  'SELECT ''origem: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
-- (repetir o bloco para: `id_ocorrencia` INT NULL; `problemas` VARCHAR(500) NULL;
--  `voltou_em` DATETIME(3) NULL; `voltou_execucao` VARCHAR(32) NULL)

SET @sql = IF((SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes' AND INDEX_NAME = 'idx_diagexec_alvo_ficha') = 0,
  'ALTER TABLE `diagnostico_execucoes` ADD INDEX `idx_diagexec_alvo_ficha` (`id_condominio`, `ficha`, `alvo_tipo`, `alvo_id`, `criada_em`)',
  'SELECT ''idx_diagexec_alvo_ficha: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
-- (repetir para `idx_diagexec_ocorrencia` (`id_ocorrencia`))

-- Condominios.saude_varredura: interruptor do síndico (Configurações). 1 = ligada (decisão do dono: todos começam ligados).
SET @sql = IF((SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'Condominios' AND COLUMN_NAME = 'saude_varredura') = 0,
  'ALTER TABLE `Condominios` ADD COLUMN `saude_varredura` TINYINT NOT NULL DEFAULT 1',
  'SELECT ''saude_varredura: ja existe'' AS passo');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Conferência: as duas tabelas (0 linhas), as 5 colunas novas, os 2 índices e a coluna do interruptor.
SELECT COUNT(*) AS condominios, SUM(saude_varredura) AS com_varredura FROM `Condominios`;
SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN ('saude_fotos', 'saude_varreduras');
SELECT COLUMN_NAME, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = 'diagnostico_execucoes'
  AND COLUMN_NAME IN ('origem', 'id_ocorrencia', 'problemas', 'voltou_em', 'voltou_execucao');
```

Os blocos indicados como "repetir" vão escritos por extenso no arquivo, sem laço.

- [ ] Step 1: o teste lê o schema e o SQL e confere:
  - `@@map("saude_fotos")` e `@@map("saude_varreduras")`;
  - as colunas, o `UNIQUE (pessoa_tipo, pessoa_id)` e as duas FKs com cascade;
  - os 5 campos novos de `Diagnostico_Execucoes` e os 2 `@@index` com os `map` acima;
  - `Condominios.saude_varredura Int @default(1) @db.TinyInt` e o `ALTER` com `DEFAULT 1`;
  - `IF NOT EXISTS` / `information_schema` em todo `CREATE`/`ALTER` (nenhum `ALTER` solto).
- [ ] Step 2: `npx jest -c apps/api/jest.config.cts apps/api/src/app/diagnostico/diagnostico.schema.spec.ts` → FAIL.
- [ ] Step 3: escrever o SQL e os models; `npx prisma generate --schema=prisma/schema.prisma`.
- [ ] Step 4: PASS; `npx tsc --noEmit -p apps/api/tsconfig.app.json` ok.
- [ ] Step 5: `limparAntigas` também apaga `saude_varreduras` com mais de 180 dias, e a falha dessa parte não impede o resto. Teste em `diagnostico.service.spec.ts`.
- [ ] Step 6: commit `feat(diagnostico): tabelas do painel de saúde e colunas do placar`.

### Task 2: Motor — origem, chamado, problemas, "voltou" e anexar à conversa

**Files:** `diagnostico/diagnostico.tipos.ts`, `diagnostico/diagnostico.service.ts` (+ `diagnostico.service.voltou.spec.ts`).

**Interfaces (Produces):**
```ts
// diagnostico.tipos.ts
export type OrigemDiagnostico = 'chat' | 'painel' | 'chamado';
export interface ContextoFicha { idCondominio: number; quem: QuemAge; idConversa?: number | null; origem?: OrigemDiagnostico; idOcorrencia?: number | null }
export const codigoBase = (codigo: string): string; // 'online:12' → 'online'
export function problemasDe(verificacoes: Verificacao[]): string; // R9: códigos em 'problema', ordem, sem repetir, ≤ 500

// DiagnosticoService
dadaComoResolvida(linha: { resolveu: number | null; correcoes: string }): boolean; // R10
marcarVoltas(nova: { id: string; idCondominio: number; ficha: string; alvo: Alvo; problemas: string; criadaEm: Date }): Promise<number>; // nunca lança
marcarVoltaDoPainel(idCondominio: number, ficha: string, alvo: Alvo, codigo: string, agora?: Date): Promise<number>; // varredura (R10)
anexarConversa(idExecucao: string, idCondominio: number, idConversa: number, quem: QuemAge): Promise<Execucao | null>; // R6
marcarResolvidaPorChamado(idsOcorrencia: number[], idCondominio: number): Promise<number>; // R7
```

Detalhes:
- `executar` grava `origem` (padrão: `'chat'` quando há `idConversa`, senão nulo), `id_ocorrencia` e `problemas`.
  Depois do `create`, faz `void this.marcarVoltas(...)` com `comPrazo` de 4 s e `warn` em falha. A resposta não espera.
- `anexarConversa`:
  - `updateMany({ where: { id, id_condominio, id_conversa: null, solicitante_tipo: quem.tipo, solicitante_id: quem.id, criada_em: { gte: agora − 15 min } }, data: { id_conversa } })`;
  - `count !== 1` → null;
  - depois relê a linha e devolve a `Execucao` pública (`verificacoes`/`achados`/`correcoes` do JSON; sem `detalhe`, que não vai ao banco).
- `marcarResolvidaPorChamado`: `updateMany({ where: { id_ocorrencia: { in }, id_condominio, resolveu: null }, data: { resolveu: 1 } })`.
- O `id_conversa` de execução anexada passa a valer no `execucaoDaConversa` e no `estadosAtuais` (sem mudança de código: só a coluna muda).

Testes:
- `executar grava origem, id_ocorrencia e problemas (só estado problema, sem repetir)`;
- `voltou: E1 com correção aplicada e E2 do mesmo alvo com o mesmo código em 3 dias → E1.voltou_em`;
- `voltou: E1 com resolveu=1 → marca`;
- `não marca: E1 de 8 dias atrás; outro alvo; outra ficha; outro condomínio; problema diferente; E1 sem correção aplicada e sem resolveu`;
- `não marca: E1 sem problemas (linha antiga)`;
- `portaria (alvo_id nulo) casa só com alvo_id nulo`;
- `marcarVoltas que lança não derruba executar`;
- `anexarConversa: outro quem, outro condomínio, mais de 15 min ou já anexada → null`;
- `anexarConversa devolve a execução com as correções do JSON`;
- `marcarResolvidaPorChamado não sobrescreve resolveu=0`.

- [ ] Steps TDD e commit `feat(diagnostico): origem, chamado, chave dos problemas e voltou em 7 dias`.

### Task 3: Teto e contagem do Rekognition

**Files:** `diagnostico/foto-qualidade.service.ts` (+ `foto-qualidade.teto.spec.ts`).

**Interfaces (Produces):**
```ts
export type OrigemAvaliacao = 'ficha' | 'na_hora' | 'varredura';
export interface OpcoesAvaliacao { origem?: OrigemAvaliacao; idCondominio?: number }
FotoQualidadeService.avaliar(urlOuDataUrl, opcoes?: OpcoesAvaliacao): Promise<VereditoFoto & { hash?: string; doCache?: boolean }>
FotoQualidadeService.usoPorDia(dias: number): Promise<Array<{ dia: string; origem: OrigemAvaliacao; imagens: number }>>
export const DICA_FOTO_NA_HORA: Record<MotivoRosto | 'boa' | 'nao_verificado', string>;
export const TETOS_REKOGNITION: { dia: number; naHoraPorCondominio: number; varreduraDia: number }; // lidos do env (R3)
```

Regras:
- O caminho atual (cache → detector) não muda; o teto entra **só no cache miss**, antes de `conferirFoto`.
- Ordem das checagens:
  1. teto da origem (`na_hora` por condomínio; `varredura` global da noite);
  2. teto global do dia.
- Usa `new EstadoCompartilhado(prisma)` (instância própria do serviço). A chave do dia usa a data de Brasília.
- Estourou → `{estado:'nao_verificado', motivo:'limite de conferências do dia atingido; tente amanhã'}`, sem chamar o detector.
- Chamada feita (com ou sem sucesso) → `somar('rekognition:uso:<dia>:<origem>', 1, 100 dias)`.
- `hash` e `doCache` voltam para a varredura contar e gravar `saude_fotos.hash`.
- `DICA_FOTO_NA_HORA`:
  - sem_rosto → "Não aparece um rosto na foto: enquadre o rosto e tire de novo.";
  - mais_de_um → "Aparece mais de uma pessoa: deixe só a pessoa na foto e tire de novo.";
  - rosto_pequeno → "O rosto está pequeno: peça para chegar mais perto da câmera e tire de novo.";
  - fora_do_centro → "O rosto está cortado ou fora do centro: centralize e tire de novo.";
  - de_lado → "Rosto de lado: peça para olhar para a câmera e tire de novo.";
  - escuro → "A foto está escura: melhore a luz e tire de novo.";
  - borrado → "A foto está borrada: peça para ficar parado e tire de novo.";
  - boa → "Foto boa para o reconhecimento facial.";
  - nao_verificado → "Não deu para conferir a foto agora; pode salvar assim mesmo.".

Testes (detector e estado falsos):
- `cache acertado não consome teto nem conta uso`;
- `teto na_hora do condomínio estourado → nao_verificado sem chamar detector`;
- `teto global estourado vale para ficha também`;
- `varredura conta no teto da noite e no global`;
- `chamada que falha conta uso (custo houve) e devolve nao_verificado`;
- `sem opções (chamadas antigas) = origem ficha`;
- `usoPorDia agrega as chaves rekognition:uso`.

- [ ] Steps TDD e commit `feat(diagnostico): teto diário e contagem de uso do Rekognition`.

### Task 4: Conferência da foto na hora (API)

**Files:** Create `diagnostico/foto-na-hora.controller.ts` + `foto-na-hora.controller.spec.ts`; registrar no `DiagnosticoModule`.

**Interfaces (Produces):** `POST condominios/:idCondominio/diagnostico/foto/conferir` (R1).

Regras:
- `assertTenantStrict(idCondominio, user, 'diagnostico')`.
- Quem pode: `idFuncionarioPortariaDoToken(user)` ou `isSindicoEstrito(user)`; qualquer outro → 403.
- `@SkipAudit()` na classe e `@Throttle({ medium: { limit: 30, ttl: 60_000 } })` na rota.
- `foto` precisa ser `data:image/(jpeg|png|webp);base64,…`. Sem isso → 400. Maior que 1,5 MB decodificado → `nao_verificado` (R2).
- `para` fora da lista → 400. O valor só vai ao log, como contagem.
- `menor: true` → 400 "Menor de idade: sem conferência automática", sem chamar `avaliar` (decisão do dono 1, R1).
- `fotos.avaliar(foto, { origem:'na_hora', idCondominio })` → `{ estado, motivo, texto: DICA_FOTO_NA_HORA[...] }`. `sem_foto` não acontece (400 antes).
- Nada de `this.logger.*` com a foto ou o corpo.
- Confirmar no código que `StorageService.uploadDataUrl` não recomprime (R2). Se recomprimir, anotar no relatório: o cache não casa com a foto salva e a varredura paga de novo.

Testes:
- `porteiro do condomínio → veredito com texto`;
- `síndico → ok`;
- `token de morador → 403`;
- `outro condomínio → 403`;
- `não é data URL → 400`;
- `foto grande → nao_verificado sem chamar avaliar`;
- `menor: true → 400 sem chamar avaliar`;
- `rota tem SkipAudit (Reflect.getMetadata)`;
- `nenhum logger recebe a string da foto (spy no Logger)`.

- [ ] Steps TDD e commit `feat(diagnostico): conferência da foto na hora pelo console`.

### Task 5: Console — veredito da foto nas telas de cadastro

**Files:**
- Create: `shared/foto-veredito.component.ts` + `foto-veredito.component.spec.ts`, `shared/foto-veredito.service.ts`.
- Modify (só incluir o componente ao lado da prévia da foto):
  - `moradores/moradores-page.component.{ts,html}` (`fotoPessoaBase64`; `menor` pela `novo.data_nascimento`);
  - `visitantes/visitantes-page.component.{ts,html}` (`para` = `'visitante'` ou `'prestador'` pelo `data.modo`);
  - `prestadores/prestadores-page.component.{ts,html}` (`'funcionario'`: no cadastro e no `editAcessoForm`);
  - `dashboard/dashboard-page.component.{ts,html}` (`novoFoto`, `'liberacao'`).

**Interfaces (Produces):**
```ts
// <app-foto-veredito [foto]="fotoPessoaBase64()" para="morador" [menor]="ehMenor()" />
@Input() foto: string | null; @Input() para: 'morador'|'visitante'|'prestador'|'funcionario'|'liberacao'; @Input() menor = false;
FotoVereditoService.conferir(foto: string, para: string): Observable<{ estado: 'boa'|'ruim'|'nao_verificado'; motivo?: string; texto: string }>
```

Comportamento:
- Só confere `data:image/...`: foto já salva (URL) não é conferida aqui.
- `menor` verdadeiro (decisão do dono 1, R1) → não chama a API e mostra, apagado, "Menor de idade: sem conferência automática; confira a foto você mesmo".
  - `menor` = a tela tem data de nascimento preenchida e a idade é menor que 18 (`calcularIdade` do console, ou o mesmo cálculo de `moradores-page.sem-nascimento`). Por exemplo, Moradores e o cadastro de visitante quando o campo existe.
  - Tela sem data de nascimento: a conferência roda.
- Foto vazia → some.
- Espera 400 ms. Foto nova cancela a conferência anterior (`switchMap`).
- Mais de 1,5 MB → reduz para 1024 px no navegador antes de mandar (`compressImage(dataUrl, 1024, 1024, 0.85)`).
- Mostra "Conferindo a foto…"; depois:
  - `boa` → ✓ verde;
  - `ruim` → ! âmbar com o texto da API;
  - `nao_verificado` → texto apagado.
- Erro HTTP (inclusive 429) → nada.
- **Nunca** desabilita o "Salvar" nem muda o formulário.

Testes:
- `não chama com URL`;
- `menor: não chama e mostra o aviso de conferir você mesmo`;
- `Moradores com data de nascimento de 15 anos passa menor=true ao componente`;
- `debounce e cancelamento: duas fotos seguidas → 1 resultado da última`;
- `ruim mostra o texto`;
- `erro some sem quebrar`;
- `o botão Salvar da tela de Moradores continua habilitado com veredito ruim` (no spec da página, com o serviço falso).

- [ ] Steps TDD (`npx jest -c apps/portaria-web/jest.config.ts …`) e commit `feat(console): foto conferida na hora no cadastro`.

### Task 6: `SaudeService.levantar` e leitura do painel

**Files:** Create `diagnostico/saude.service.ts` + `saude.service.spec.ts`, `diagnostico/saude.controller.ts` + spec; registrar no módulo.

**Interfaces (Produces):**
```ts
export type TipoItemSaude = 'foto_ruim' | 'foto_a_refazer' | 'rosto_erro' | 'rosto_pendente' | 'aguardando_aceite' | 'sem_app'
  | 'agente_offline' | 'aparelho_offline' | 'relogio' | 'pin_erro' | 'encomenda_sem_aviso';
export interface ItemSaude {
  chave: string;                       // `${tipo}:${alvo.tipo}:${alvo.id ?? 0}`
  tipo: TipoItemSaude; titulo: string; texto: string; desde?: string | null;
  alvo: Alvo; ficha: Ficha['id']; acao: 'aplicar' | 'conversar';
}
export interface GrupoSaude { tipo: TipoItemSaude; titulo: string; total: number; itens: ItemSaude[]; naoVerificado?: boolean }
export interface PainelSaude { geradoEm: string; ultimaVarreduraEm: string | null; grupos: GrupoSaude[] }
export const MAPA_ITEM: Record<TipoItemSaude, { ficha: Ficha['id']; codigo: string | ((alvo: Alvo) => string); sozinha?: string | ((alvo: Alvo) => string) }>; // R4 + R10

SaudeService.levantar(idCondominio: number, opcoes?: { semCache?: boolean; tipos?: TipoItemSaude[] }): Promise<PainelSaude>
SaudeService.resumo(idCondominio: number): Promise<Array<{ tipo: TipoItemSaude; titulo: string; total: number }>>
// GET condominios/:id/saude          → PainelSaude        (porteiro ou síndico)
// GET condominios/:id/saude/resumo   → resumo             (Dashboard)
```

Regras: as da R4.
- Toda consulta filtra `id_condominio`.
- `select` só com id, nome, bloco, apto, foto (para a `ref`), estado e datas. Nunca documento, e-mail ou telefone.
- Morador com `foto_ruim` só aparece se o aceite continua vigente (lote `lerBiometriaAutorizada` + marca do operador).
- `ultimaVarreduraEm` vem de `saude_varreduras` (terminada).
- `@SkipAudit` (leitura frequente) e `@Throttle` 60/min.

Testes:
- `foto_ruim só com ref igual à foto atual (trocou a foto → some)`;
- `morador que revogou depois da varredura → some do foto_ruim`;
- `foto_a_refazer esconde o foto_ruim da mesma pessoa`;
- `rosto_pendente só depois de 30 min`;
- `aguardando_aceite não inclui quem recusou nem revogado pelo operador`;
- `sem_app só maior com conta e sem aparelho`;
- `relogio e aparelho_offline do estado do suporte; agente offline vira um item só`;
- `pin_erro: erro → acao aplicar; conflito → conversar`;
- `encomenda_sem_aviso só Aguardando há mais de 2 h`;
- `grupo que estoura o prazo vem naoVerificado e os outros seguem`;
- `cache de 60 s (segunda chamada não consulta)`;
- `outro condomínio nunca aparece`;
- `JSON sem documento, e-mail, telefone ou foto`;
- `controller: morador → 403; porteiro e síndico → 200`.

- [ ] Steps TDD e commit `feat(diagnostico): painel Saúde do condomínio (leitura ao vivo)`.

### Task 7: Varredura noturna por condomínio

**Files:** Create `diagnostico/saude-varredura.service.ts` + `saude-varredura.service.spec.ts`; registrar no módulo.

**Interfaces (Produces):**
```ts
SaudeVarreduraService.tick(agora?: Date): Promise<void>            // janela + escolha do condomínio + passada
SaudeVarreduraService.passada(idCondominio: number, agora?: Date): Promise<ResumoPassada>
export function naJanela(agora: Date): boolean                       // 01:00 ≤ hora de Brasília < 05:00
export interface ResumoPassada { candidatas: number; semBase: number; iguais: number; avaliadas: number; doCache: number; ruins: number; naoVerificadas: number; voltas: number; parou: 'teto' | 'tempo' | 'teto_dia' | 'desligada' | 'erro' | null }
```

Regras: as da R5.
- Timers no `onModuleInit` com `unref`: 10 min de espera no boot, depois a cada 10 min. `onModuleDestroy` limpa.
- `SAUDE_VARREDURA=0` → não agenda.
- Escolha: condomínio `ativo=1`, `saude_varredura=1` (R16), com `Facial_Devices` `ativo=1` e `tipo='facial'`, pela última `saude_varreduras.iniciada_em` (nulo primeiro), pulando quem rodou há menos de 20 h.
- A passada grava a linha no início (`iniciada_em`) e atualiza no fim (ou com `erro` cortado em 255).
- Teto 150 por passada (`SAUDE_VARREDURA_POR_COND`). Teto do dia (R3) → `parou='teto_dia'`.
- Ao fim, para os itens abertos do `levantar(idCond, { semCache: true })`, chama `diagnostico.marcarVoltaDoPainel` (R10) e soma em `voltas`.

Testes:
- `fora da janela não roda`;
- `escolhe o condomínio com a varredura mais antiga e pula quem rodou há 5 h`;
- `condomínio com saude_varredura=0 nunca é escolhido`;
- `desligado no meio da passada: lido de novo a cada 20 pessoas e para com parou='desligada'`;
- `morador sem aceite: não baixa nem avalia e apaga a linha antiga`;
- `morador revogado pelo operador: idem`;
- `menor sem termo: idem; menor com termo: avalia`;
- `terceiro sem declaração: idem`;
- `foto só de registro: fora`;
- `ref igual: pula sem chamar avaliar`;
- `ref diferente: avalia e grava saude_fotos com hash`;
- `nao_verificado não grava`;
- `151º candidato fica de fora com parou=teto`;
- `teto do dia → parou=teto_dia`;
- `pessoa apagada some de saude_fotos`;
- `voltas: item aberto com E1 resolvida há 2 dias → marcarVoltaDoPainel chamado`;
- `erro numa pessoa não para a passada`.

- [ ] Steps TDD e commit `feat(diagnostico): varredura noturna das fotos em rodízio`.

### Task 8: Interruptor da varredura nas Configurações (síndico)

Decisão do dono 2 (16/12), regra R16.

**Files:**
- API:
  - `diagnostico/saude.controller.ts` (+spec): `GET` e `PATCH condominios/:id/saude/varredura`;
  - `diagnostico/saude.service.ts` (+spec): `lerVarredura` e `definirVarredura`; `levantar` lê a coluna.
- Console:
  - `configuracoes/configuracoes-page.component.{ts,html}` (+ `configuracoes-page.varredura.spec.ts`);
  - `saude/saude.service.ts`.

**Interfaces (Produces):**
```ts
SaudeService.lerVarredura(idCondominio: number): Promise<{ ligada: boolean; ultimaVarreduraEm: string | null }>
SaudeService.definirVarredura(idCondominio: number, ligada: boolean, sindico: { id: number; nome: string }): Promise<{ ligada: boolean }>
// GET   condominios/:id/saude/varredura   (porteiro e síndico)
// PATCH condominios/:id/saude/varredura   { ligada: boolean }   (só síndico; porteiro → 403)
// PainelSaude ganha `varreduraLigada: boolean`
```

Regras:
- `ligada` precisa ser booleano; outro valor → 400.
- `definirVarredura`:
  - `condominios.update({ saude_varredura })`;
  - ao desligar, `saude_fotos.deleteMany({ id_condominio })` na mesma transação;
  - auditoria `CONFIG` (módulo `saude`, descrição "Síndico desligou a conferência noturna das fotos" ou "… ligou …");
  - limpa o cache de 60 s do painel desse condomínio.
  - Repetir o mesmo valor não faz nada e não audita.
- Com a varredura desligada, `levantar` não monta o grupo `foto_ruim` e devolve `varreduraLigada:false`. A tela Saúde mostra "Conferência noturna das fotos desligada pelo síndico (Configurações)".
- **Configurações:** cartão "Conferência noturna das fotos", só para o síndico (o porteiro não vê o interruptor), no mesmo padrão do "QR no app" (`qrApp`, `qrAppSalvando`, `qrAppErro`). Texto:
  > À noite, a Prestare confere se as fotos novas dos cadastros servem para o reconhecimento facial (só de quem autorizou a biometria) e mostra as ruins em Saúde do condomínio. Desligar apaga essas conferências. A conferência na hora do cadastro continua.
  - Com "Última conferência em DD/MM".
  - Erro ao salvar → volta o valor e mostra a mensagem.

Testes:
- `síndico desliga → coluna 0, saude_fotos do condomínio apagada, auditoria CONFIG`;
- `porteiro PATCH → 403`;
- `outro condomínio → 403`;
- `ligada não booleano → 400`;
- `mesmo valor → sem update e sem auditoria`;
- `painel com varredura desligada: sem foto_ruim e varreduraLigada=false`;
- `console: cartão só para síndico; desligar chama o PATCH e mostra o novo estado; erro volta o valor`.

- [ ] Steps TDD e commit `feat(saude): síndico liga e desliga a conferência noturna das fotos`.

### Task 9: Resolver pelo painel (API) e abrir o chat com o diagnóstico pronto

**Files:**
- `diagnostico/saude.controller.ts` (+spec): `POST condominios/:id/saude/resolver`.
- `suporte-conversas/suporte-conversas.service.ts` (+ `suporte-conversas.painel.spec.ts`): `abrirComDiagnostico`.
- `suporte-conversas/suporte-conversas.controller.ts` (+spec): `POST condominios/:id/suporte/conversas/diagnostico`.

**Interfaces (Produces):**
```ts
// POST condominios/:id/saude/resolver  { tipo, alvo_tipo, alvo_id }
//   → { acao: 'aplicada', ok: boolean, texto: string, idExecucao: string } | { acao: 'chat', idExecucao: string, rotulo: string }
SaudeService.resolver(idCondominio: number, chave: { tipo: TipoItemSaude; alvo: Alvo }, quem: QuemAge): Promise<...>
// SuporteConversasService
abrirComDiagnostico(idCondominio: number, quem: Abridor, texto: string, execucao: Execucao): Promise<{ conversa: Conversa }>
// POST condominios/:id/suporte/conversas/diagnostico  { idExecucao }  → { id_conversa }
```

Regras (R6):
- `resolver` relê o item (`levantar({ semCache:true, tipos:[tipo] })`). Não achou → 404 "Esse item já foi resolvido."
- `executar(ficha, { idCondominio, quem, origem:'painel' }, alvo)`.
- `sozinha` de `MAPA_ITEM` oferecida com o mesmo código e autonomia `sozinha` → `corrigir`. A auditoria `SUPORTE_IA` já sai do motor com o `quem` humano.
- Correção `confirmar` **nunca** é aplicada aqui (teste).
- `abrirComDiagnostico`: o mesmo lock do `abrirOuAtual`, conversa existente ou nova, e **sem** `dispararIa`. Grava:
  1. a mensagem do porteiro ou síndico, "Resolver pelo painel Saúde: <rótulo>";
  2. a mensagem `diagnostico` (autor `ia` se a IA está ligada, senão `sistema`; `dados:{execucao}`; texto = `textoDiagnostico(execucao)`);
     - `textoDiagnostico` hoje está em `suporte-ia/suporte-ia.service.ts:838`, e o `suporte-ia` usa o `SuporteConversasService`. Para não criar import circular entre arquivos, mover a função (pura) para `diagnostico/texto-diagnostico.ts` e reexportá-la do `suporte-ia.service.ts`;
  3. depois `avisarConsole`.
- Controller: `abridor()` de sempre, depois `diagnostico.anexarConversa(idExecucao, idCond, conversa.id, quemDoAbridor)`. `null` → 404.
  - Para não ficar conversa sem diagnóstico: a conversa só é criada depois de conferir que a execução é anexável. Primeiro uma leitura (`findFirst` com as mesmas condições); depois `abrirComDiagnostico`; depois `anexarConversa`.
- Auditoria `SUPORTE_REMOTO` da abertura, como no `abrir`.

Testes:
- `rosto_erro com regravar_rosto oferecido → aplicada e syncMorador chamado`;
- `item sumiu → 404`;
- `foto_ruim → chat (pedir_foto_app não é aplicado)`;
- `relogio aplica acertar_relogio:<id> do aparelho certo`;
- `pin_erro conflito → chat`;
- `abrirComDiagnostico não dispara a IA (dispararIa não chamado)`;
- `mensagem diagnostico com autor ia quando a IA está ligada e sistema quando não`;
- `execução de outro quem ou vencida → 404 e nenhuma conversa criada`;
- `depois de anexar, POST correcoes/:id da conversa funciona (execucaoOu404 passa)`;
- `morador → 403`.

- [ ] Steps TDD e commit `feat(diagnostico): Resolver pelo painel aplica ou abre o chat com o diagnóstico`.

### Task 10: Console — tela "Saúde do condomínio", resumo no Dashboard e selo em Moradores

**Files:**
- Create: `saude/saude-page.component.ts` (+spec), `saude/saude.service.ts` (+spec), `saude/saude-resumo.component.ts` (+spec).
- Modify:
  - `app.routes.ts` (rota `saude`, title "Saúde do condomínio");
  - `shell/sidebar.component.ts` (item "Saúde do condomínio", grupo "Principal", depois de Interfone; ajustar `sidebar.component.spec.ts`);
  - `dashboard/dashboard-page.component.{ts,html}` (o `<app-saude-resumo>` como mais um `ps-kpi`);
  - `moradores/moradores-page.component.{ts,html}` (selo "Foto a refazer").

**Comportamento:**
- **Tela:**
  - cabeçalho com "Fotos conferidas pela última vez em DD/MM às HH:MM" (ou "ainda não conferidas");
  - grupos com contagem; item com título, texto e "desde";
  - `varreduraLigada:false` (Task 8) → no lugar do cabeçalho das fotos, "Conferência noturna das fotos desligada pelo síndico (Configurações)";
  - grupo `naoVerificado` → "Não consegui ler isto agora".
  - Atualiza a cada 60 s e ao voltar o foco da aba.
- **Botão Resolver** (desabilitado enquanto roda; um por vez):
  - resposta `aplicada` → toast com o texto e o item recarrega;
  - resposta `chat` → `POST suporte/conversas/diagnostico`, `ajuda.carregar()`, `ajuda.abrir()`;
  - 404 → toast "Esse item já foi resolvido" e recarrega.
- **Resumo do Dashboard:** total aberto mais os 3 maiores grupos, link para `/saude`. Sem item → "Tudo em ordem" só quando nenhum grupo veio `naoVerificado`.
- **Selo em Moradores:** "Foto a refazer" nos ids do grupo `foto_a_refazer` (uma chamada ao abrir a lista; erro → sem selo).
- Porteiro e síndico veem tudo (nenhum item é "só síndico": quem não pode confirmar já é barrado pelo motor no chat).

Testes:
- `renderiza grupos e naoVerificado`;
- `Resolver aplicada mostra toast e recarrega`;
- `Resolver chat chama o POST da conversa e abre o painel de ajuda`;
- `404 vira toast`;
- `clique duplo não manda duas vezes`;
- `resumo no Dashboard`;
- `"Tudo em ordem" não aparece com grupo naoVerificado`;
- `menu mostra a rota para porteiro e síndico`;
- `selo Foto a refazer na lista`.

- [ ] Steps TDD e commit `feat(console): painel Saúde do condomínio com Resolver e resumo no Dashboard`.

### Task 11: Chamado automático diagnosticado

**Files:**
- `facial/facial.service.ts` (+ `facial.chamado-ouvinte.spec.ts`): `aoChamadoAutomatico` e as duas emissões.
- `ocorrencias/ocorrencias.service.ts` (+spec): `createMessageDoSistema` com `origem: 'crm' | 'diagnostico'` e `notificar?: boolean` (padrão `true`; o CRM não muda).
- Create: `diagnostico/chamados-diagnostico.service.ts` + spec; `DiagnosticoModule` importa `OcorrenciasModule` (R15).

**Interfaces (Produces):**
```ts
// FacialService
export type EventoChamadoAutomatico =
  | { evento: 'aberto'; idOcorrencia: number; categoria: string; device: { id: number; nome: string; tipo?: string | null; id_condominio: number } }
  | { evento: 'resolvido'; idsOcorrencia: number[]; categoria: string; device: { id: number; nome: string; tipo?: string | null; id_condominio: number } };
aoChamadoAutomatico(fn: (e: EventoChamadoAutomatico) => void | Promise<void>): void;
// ChamadosDiagnosticoService
export const DIAGNOSTICO_POR_CHAMADO: Record<string, { ficha: Ficha['id']; alvo: (e: EventoChamadoAutomatico) => Alvo }>;
export const SOZINHA_NO_CHAMADO: readonly string[]; // ['atualizar_agente']
export const REVERIFICAR_EM_MS = 5 * 60_000;
ChamadosDiagnosticoService.aoAbrir(e): Promise<void>; aoResolver(e): Promise<void>; // nunca lançam
export function notaDoDiagnostico(execucao: Execucao, aplicadas: Array<{ titulo: string; texto: string }>, quando: Date): string;
```

Regras (R7, R8, R12):
- **Emissão:**
  - `ocorrencias.create` passa a devolver o `id`;
  - a emissão é `for (const fn of ouvintes) void Promise.resolve().then(() => fn(e)).catch(warn)`, depois do que já existe;
  - a resolução emite só quando fechou pelo menos 1 chamado;
  - o caminho "teste manual" (`:2653`) passa pela mesma função e emite também.
- **`aoAbrir`:**
  - categoria fora do registro → nada;
  - teto 6/h por condomínio estourado → nada;
  - `executar` com `quem` sistema, `origem:'chamado'` e `idOcorrencia`;
  - aplica as correções de `SOZINHA_NO_CHAMADO` oferecidas com autonomia `sozinha`, uma vez por condomínio a cada 24 h (`criarSeAusente('diag:chamado:atualizar:<idCond>', …, 24 h)`);
  - grava a nota (`notificar:false`);
  - com correção aplicada → agenda a reverificação.
- **Reverificação:**
  - relê o chamado; status fora de Pendente/Ciente → nada;
  - senão roda a ficha de novo (mesma origem e `idOcorrencia`; o "voltou" do motor marca a primeira execução se o problema continua) e grava a segunda nota.
- **`aoResolver`:** `diagnostico.marcarResolvidaPorChamado(ids, idCond)`. Nenhuma escrita em `ocorrencias`.
- **Nota:**
  - linhas `✓ <titulo>: <texto>` e `✗ …` (até 7);
  - "Tentei: …" com os resultados das correções aplicadas;
  - "Próximo passo: <primeiro achado>";
  - "Este chamado fecha sozinho quando o aparelho voltar.";
  - corte em 2.000 caracteres e nenhum `detalhe` técnico (pode ter IP).
- **Visibilidade** (decisão do dono 3): a nota é para o síndico ler (chat da ocorrência no app e no console) e para a Prestare (CRM).
  - O texto não usa jargão ("agente" vira "computador da portaria", como já fazem os títulos da ficha).
  - Não tem nada que só a Prestare deveria ver: sem IP, sem erro bruto, sem versão interna além da que a ficha já mostra.
  - Teste: `nota sem detalhe técnico e sem a palavra "agente"`.

Testes:
- `ouvinte que lança não quebra handleDeviceStatusTransition e o chamado é criado`;
- `abrir emite com o id da ocorrência; fechar emite os ids fechados`;
- `aoAbrir roda a ficha aparelhos com origem chamado e grava nota sem push (notificar:false)`;
- `atualizar_agente aplicado uma vez em 24 h; segundo chamado no mesmo dia só anota`;
- `reiniciar_aparelho (confirmar) e conferir_cadastros nunca são aplicados`;
- `agente offline → nota com o achado do computador da portaria e sem correção`;
- `reverificação: chamado já Solucionado → nada; ainda Pendente → segunda nota`;
- `aoResolver marca resolveu=1 e não toca em ocorrencias`;
- `teto de 6/h`;
- `sem síndico (422) → warn e segue`;
- `createMessageDoSistema com notificar:false não chama sendChatNotification; origem crm continua notificando`;
- `nota sem detalhe técnico`.

- [ ] Steps TDD e commit `feat(diagnostico): chamado automático de facial offline chega diagnosticado`.

### Task 12: Placar (API)

**Files:** Create `diagnostico/placar.service.ts` + `placar.service.spec.ts`, `diagnostico/crm-diagnostico.controller.ts` + spec (`@UseGuards(CrmAdminGuard)`, `@Controller('crm/diagnostico')`); registrar no módulo.

**Interfaces (Produces):**
```ts
export interface Placar {
  periodo: { dias: number; de: string; ate: string; cortado: boolean };
  definicoes: string[];                                  // textos da R11, para a tela
  origens: { chat: number; painel: number; chamado: number; outra: number };
  fichas: Array<{ ficha: string; execucoes: number; comProblema: number; sucesso: number; falha: number; semRetorno: number;
    voltaram: number; taxa: number | null; achadoMaisComum: { codigo: string; titulo: string; vezes: number } | null;
    nuncaEncontra: Array<{ codigo: string; titulo: string; rodou: number }>;
    maisFalhaAoRodar: Array<{ codigo: string; titulo: string; naoVerificadoPct: number }> }>;
  correcoes: Array<{ ficha: string; codigo: string; titulo: string; oferecida: number; aplicada: number; falhou: number;
    sucesso: number; falha: number; voltou: number; taxa: number | null }>;
  condominios: Array<{ id: number; nome: string; execucoes: number; comProblema: number; chamadosAutomaticos: number; achadoMaisComum: string | null }>;
  aparelhos: Array<{ id: number; nome: string; idCondominio: number; condominio: string; offline: number; chamadosAutomaticos: number }>;
  custo: { rekognition: Array<{ dia: string; origem: string; imagens: number }>; estimativaUsd: number; varreduras: number };
}
export function calcularPlacar(linhas: LinhaPlacar[], nomes: { condominios: Map<number, string>; aparelhos: Map<number, { nome: string; idCondominio: number }> }, dias: number): Omit<Placar, 'custo'>;
PlacarService.calcular(dias: 7 | 30 | 90, idCondominio?: number): Promise<Placar>
PlacarService.daOcorrencia(idOcorrencia: number): Promise<Execucao[]>   // modal do chamado (Task 13)
// GET crm/diagnostico/placar?dias=30&id_condominio=
// GET crm/diagnostico/ocorrencias/:id
```

Regras (R11):
- Título da verificação: o `titulo` gravado (para `online:12`, "comunicação").
- Título da correção: o mais recente visto.
- `dias` fora de 7/30/90 → 30.
- `chamadosAutomaticos` = execuções com `origem='chamado'`.
- `estimativaUsd` = imagens × 0,001.
- `daOcorrencia` devolve as execuções com `verificacoes`, `achados` e `correcoes` (o CRM é da Prestare; sem `alvo_rotulo` não muda nada, porque o alvo é aparelho).
- `@SkipAudit` nas leituras.

Testes:
- `sucesso, falha, sem retorno e taxa conforme as definições`;
- `voltou conta como falha mesmo com resolveu=1`;
- `achado mais comum por código base (online:12 e online:15 → online)`;
- `nuncaEncontra só com 30 ou mais rodadas e zero problema/alerta`;
- `maisFalhaAoRodar acima de 20%`;
- `correção: oferecida × aplicada × taxa`;
- `aparelhos agregados pelo id do código`;
- `linhas sem problemas (antigas) entram na contagem e não quebram`;
- `JSON do placar sem alvo_rotulo e sem achados (texto)`;
- `serviço só lê (prisma falso sem create/update/delete; chamar um deles falha o teste)`;
- `CrmAdminGuard na classe`;
- `teto de 50.000 linhas marca cortado`.

- [ ] Steps TDD e commit `feat(diagnostico): placar por ficha, correção, condomínio e aparelho`.

### Task 13: CRM — aba "Diagnóstico IA" e diagnóstico no modal do chamado

**Files:**
- Create: `crm/tabs/crm-diagnostico-ia.component.ts` (+spec) e `crm/diagnostico.service.ts`.
- Modify:
  - `crm/crm-page.component.ts` (aba depois de "Qualidade IA": label "Diagnóstico da IA", curto "Diagnóstico", rota `diagnostico-ia`);
  - `app.routes.ts`;
  - `crm/tabs/crm-chamados.component.{ts,html}` (bloco "Diagnóstico automático");
  - `crm/crm.models.ts`.

**Comportamento:**
- **Aba:**
  - seletor 7/30/90 dias e de condomínio (lista do `CrmStore`);
  - cards por ficha (execuções, taxa, achado mais comum);
  - tabela de correções;
  - listas "Verificações que nunca encontram nada" e "Verificações que mais falham ao rodar";
  - tabelas de condomínios e de aparelhos;
  - origens;
  - custo (imagens por origem nos últimos dias e estimativa em US$ e R$, usando `usd`/`brl` de `crm-qualidade-ia.component.ts`);
  - as definições da R11;
  - a frase fixa "Só números. Mudar roteiro, prompt ou regra é decisão da Prestare.";
  - `cortado` → aviso.
- **Chamados:** no modal de um chamado com `origem='sistema'`, `GET crm/diagnostico/ocorrencias/:id` e a mesma leitura ✓/✗ do Atendimento (`crm-atendimento.component.ts`): verificações, achados e correções com estado. Botões de correção ficam fora (o chamado não tem conversa; a operadora age pelo Atendimento ou pela aba Suporte).

Testes:
- `renderiza fichas, correções e custo`;
- `trocar período chama a API com dias`;
- `cortado mostra aviso`;
- `modal de chamado de sistema busca e mostra o diagnóstico`;
- `chamado de usuário não busca`.

- [ ] Steps TDD e commit `feat(crm): placar do diagnóstico e diagnóstico no chamado`.

### Task 14: Verificação, SQL no RDS, publicação e teste em produção

- [ ] `scratchpad/verifica.sh` (o da Entrega 1) verde, com a falha conhecida de relatórios: tsc, jest de api, crm e console, build dos três, boot da API mapeando as rotas novas (`diagnostico/foto/conferir`, `saude`, `saude/resumo`, `saude/resolver`, `suporte/conversas/diagnostico`, `crm/diagnostico/*`).
- [ ] Revisão final do branch com o Review Focus acima.
- [ ] Aplicar `2026-12-16-diagnostico-saude-placar.sql` no RDS pelo CloudShell + `tunel.sh`, conferindo a conta 850401152034. Conferir com `SHOW CREATE TABLE saude_fotos`, `SHOW CREATE TABLE saude_varreduras` e `SHOW CREATE TABLE diagnostico_execucoes`.
- [ ] Push em main e master; acompanhar o `deploy-api.yml` até "Verify deployed version" verde; console e CRM novos no ar.
- [ ] Teste no Boa Vista:
  - foto de teste na tela Moradores (morador de teste) → veredito aparece e o Salvar continua livre;
  - foto de teste de menor (data de nascimento de 15 anos) → aviso "confira você mesmo", sem chamada à API;
  - tela "Saúde do condomínio" e resumo no Dashboard, como porteiro e como síndico;
  - Configurações: o síndico vê o cartão "Conferência noturna das fotos" e o porteiro não. Desligar e religar no Boa Vista confere a auditoria `CONFIG` e o aviso na tela Saúde; **deixar ligado** no fim;
  - **Resolver** só em itens `sozinha` de cadastro de teste (regravar rosto, acertar relógio). Item "chat" → conferir que o painel de ajuda abre com o diagnóstico e os botões;
  - **não clicar** em botão que chega a pessoa (pedir foto, lembrete, push, link, avisar síndico) sem o dono;
  - placar no CRM (7 dias) e o modal de um chamado de sistema;
  - varredura: não esperar a madrugada. No dia seguinte, conferir `saude_varreduras` (contagens, `parou`) e os contadores `rekognition:uso:*`;
  - chamado automático: só com o dono, tirando um facial de teste da rede por mais de 10 min. Conferir a nota no chamado (console e CRM), a reverificação e o fechamento quando voltar.
- [ ] Relatório `docs/operacao/ia-diagnostico-entrega4-5-2026-12-16.md` e memória.

## Lacunas conhecidas (não entram agora)

- **Reverificação em memória:** a API que reinicia nos 5 min depois da correção perde a reverificação. O chamado fecha pela regra de sempre (spec 8.4: sem fila assíncrona).
- **Foto enviada pelo app:** não tem conferência na hora (o app não muda nesta entrega). A varredura da noite avalia.
- **Visitante sem documento** (legado `Visitantes`): a varredura confere a declaração pelo par (tipo, id). Visitas antigas sem declaração ficam "sem base" e fora.
- **Execuções de antes desta entrega** não têm `problemas`, `origem` nem `id_ocorrencia`. Entram no placar como contagem, mas não em "voltou".
- **Fotos de quem ainda não aceitou** nunca são avaliadas. O painel mostra só "aguardando aceite". Com o aceite, a próxima noite avalia.

## Decisões do dono (16/12)

1. **Menor de 18 na conferência na hora: não confere.**
   - A foto vai sem a conferência automática e o porteiro olha. A tela mostra o aviso "Menor de idade: sem conferência automática; confira a foto você mesmo".
   - O servidor recusa `menor: true`.
   - A varredura noturna segue a regra do spec 8.1: menor só com o termo do responsável aceito.
   - Aplicado em R1, Task 4, Task 5 e Review Focus 7.
2. **Varredura noturna ligada para todos os condomínios com facial.**
   - O síndico pode desligar em Configurações: coluna `Condominios.saude_varredura` (padrão 1), rotas `GET`/`PATCH condominios/:id/saude/varredura` e cartão nas Configurações.
   - Desligar apaga os vereditos guardados.
   - Aplicado em R5, R16, Global Constraints, Task 1 (SQL), Task 7, **Task 8 (nova)**, Task 14 e Review Focus 7.
3. **A nota do diagnóstico no chamado automático fica visível para o síndico e para a Prestare.**
   - O síndico vê no chat da ocorrência no app e no console; a Prestare vê no CRM.
   - Continua sem push.
   - Aplicado em R8 e Task 11.

Sem perguntas em aberto.
