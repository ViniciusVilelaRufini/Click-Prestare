# Roteiros de diagnóstico — banco de ideias (não é design aprovado)

- **Data:** 15/12/2026
- **Status:** ideias para a etapa "Resolução automática de chamados com roteiros" (depois das Fases 1–3 do
  suporte remoto, ver `2026-12-15-suporte-remoto-agente-design.md`). Cada roteiro vira design próprio quando
  chegar a vez.

## Ideia geral (combinada com o dono em 15/12)

Cada problema comum tem um **roteiro fixo**: verificações e correções seguras feitas com as ações do catálogo de
suporte. A IA entende o pedido (texto livre ou categoria/etiqueta da ocorrência), escolhe o roteiro e explica o
resultado; quem age é o roteiro, sempre igual e registrado. Se o roteiro não resolver, o chamado vai para a
Prestare **já com o diagnóstico**. Gatilhos: chamado automático (ex.: facial offline ≥ 10 min, que já existe em
`agent-bridge.service.ts:290-320`), ocorrência com categoria técnica, ou pergunta no chat "Pedir ajuda".

Legenda da última coluna: **sozinho** = o roteiro pode corrigir sem humano; **pede** = precisa da pessoa
(morador/porteiro/síndico) fazer algo, o roteiro orienta; **técnico** = físico/infra, só escala com diagnóstico.

## Acesso físico (facial, portão, credenciais)

| # | Quem reclama / como chega | O roteiro verifica | Corrige |
|---|---|---|---|
| 1 | **Facial offline** (chamado automático) | agente online? motivo (senha recusada, sem resposta, outro aparelho no IP); aparelho achado na rede com outro IP | sozinho: reiniciar aparelho; sugere IP novo; técnico se sem energia/rede |
| 2 | **Morador não consegue entrar** | cadastro e vínculo ativos; tem foto e ela serve (rosto frontal, nítido); rosto gravado no aparelho; regra de horário/validade; aparelho online; últimas tentativas no portão (não reconhecido × negado × nenhuma) | sozinho: regravar rosto; pede: foto nova pelo app |
| 3 | **Reconhece mas a porta não abre** | evento "liberado" existe? modo de verificação do terminal; abrir porta de teste responde? | técnico (relé/fechadura) com o diagnóstico |
| 4 | **Pessoa excluída ainda entra** (segurança) | pessoa removida na nuvem continua no aparelho (rosto órfão) | sozinho: remover do aparelho; alerta ao síndico |
| 5 | **Horário errado no histórico** | desvio do relógio do facial; relógio do PC do agente | sozinho: acertar relógio |
| 6 | **Visitante/prestador com PIN ou QR que não funciona** | validade do convite; PIN gravado no terminal; agente sabe credencial (versão); terminal certo | sozinho: regravar credencial; atualizar agente |
| 7 | **Convidado de área social não entra** | reserva existe e está na janela do horário; terminal da área | explica a regra; sozinho: regravar na janela |
| 8 | **Cadastro novo não chegou ao facial** | comando na fila; aparelho offline; carga pendente; erro de gravação (foto rejeitada pelo aparelho) | sozinho: reenviar carga; pede: foto nova se rejeitada |
| 9 | **Aparelho trocado ou resetado ficou vazio** | conferência facial × nuvem (Fase 3) | sozinho: recarga completa |
| 10 | **Entregador não consegue entrar** | passe/link de entrega válido; PIN do morador; terminal do delivery | pede: morador gera novo passe/PIN |
| 11 | **Acessos não aparecem no histórico** | fila offline do agente (travada? erro); ouvinte do aparelho ativo; agente atualizado | sozinho: reiniciar agente; técnico se disco cheio |

## Interfone e portaria remota

| # | Problema | O roteiro verifica | Corrige |
|---|---|---|---|
| 12 | **Interfone não toca no app do morador** | morador tem app com notificação registrada; versão do app; iPhone (tela de chamada); envio do push falhou | pede: atualizar app/permitir notificações |
| 13 | **Vídeo preto na chamada** | rede do celular (4G só IPv6 → TURN TCP); versão do app | pede: atualizar app |
| 14 | **Morador não recebe pedido de autorização da portaria** | vínculo da unidade; push; morador responsável cadastrado | pede: ativar notificações; avisa síndico se não há responsável |
| 15 | **Interfone do console não toca** (porteiro) | console aberto e conectado; som liberado depois de recarregar a página; módulo ligado | pede: clicar na tela para liberar o som |

## App e contas

| # | Problema | O roteiro verifica | Corrige |
|---|---|---|---|
| 16 | **Não consigo entrar no app** | conta existe/ativa; bloqueio por tentativas; e-mail digitado diferente do cadastro | sozinho: enviar link de nova senha |
| 17 | **Não recebi o e-mail** (convite, senha) | envio registrado; endereço válido; caixa de spam | sozinho: reenviar; pede: olhar spam |
| 18 | **Não apareço na minha unidade** | vínculo pendente de aprovação, vencido ou removido | pede: aviso ao síndico para aprovar |
| 19 | **Não recebo notificações** | token de notificação do celular; permissão; versão | pede: permitir notificações |

## Console da portaria e agente

| # | Problema | O roteiro verifica | Corrige |
|---|---|---|---|
| 20 | **Console não carrega / travou** | erros e tela no contexto do "Pedir ajuda"; versão e navegador | pede: recarregar/limpar cache; escala com os erros |
| 21 | **Porteiro não consegue fazer login** | funcionário ativo; turno; senha | pede: síndico reativar/redefinir |
| 22 | **Agente offline** (nenhum aparelho responde) | último contato do agente; se caiu todo mundo junto | pede: porteiro conferir se o PC está ligado e com internet |
| 23 | **Agente desatualizado** | versão × última publicada; estado da atualização | sozinho: atualizar agora |

## Retroalimentação (pedido do dono, 15/12)

O sistema aprende com cada resolução e cada falha, **sempre com revisão humana antes de mudar comportamento**:

- **Registro de cada execução de roteiro:** quais verificações rodaram, o que encontraram, qual correção foi
  feita, se resolveu, e se o mesmo problema **voltou** em até 7 dias (resolução que não segurou conta como falha).
- **Placar por roteiro e por passo:** taxa de resolução, correção que mais resolve, passo que nunca encontra nada
  (candidato a sair), tempo até resolver.
- **Padrões:** mesmo condomínio, mesmo aparelho, mesmo modelo/firmware ou mesmo horário repetindo — vira alerta
  para a Prestare agir na causa (ex.: lote de faciais com relógio que desanda).
- **Quando o roteiro falha e uma pessoa resolve:** o "como resolvi" da operadora vira sugestão de passo novo, de
  roteiro novo ou de artigo no RAG de suporte. A Prestare aprova antes de entrar; nada muda sozinho.
- **Avaliação de quem pediu ajuda** (resolveu? sim/não) entra no placar.

Base de dados desde a Fase 1: `suporte_pedidos` (ações e resultados) e as conversas do "Pedir ajuda"; para isso
valer, o "Resolver" da aba Atendimento deve pedir **causa** (lista curta) e **como foi resolvido** (texto curto).

## Primeiro lote sugerido

1 (facial offline), 2 (morador não entra), 4 (excluído ainda entra — segurança), 6 (PIN/QR), 8 (cadastro não
chegou), 11 (acessos não aparecem), 12 (interfone não toca), 16 (login no app), 22/23 (agente). São os que
mais aparecem no histórico do projeto e os que a Fase 1–3 já deixa com ferramentas para resolver.
