# Suporte remoto — IA no chat com tutorial em tempo real + correção da listagem do facial — Design + Plano

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`).

**Pedido do dono (15/12 noite):** "pode seguir, conclua tudo e implemente tudo; crie logo o chat da IA pra testar, ver o tutorial da IA". Dono dispensou perguntas — decisões abaixo são do controlador e ficam registradas em "Decisões".

**Goal:** (A) a varredura de rostos fantasma e a conferência voltam a funcionar no Intelbras/Dahua SS 3530 (listagem sem "socket hang up"); (B) no chat "Pedir ajuda" do console, uma IA (Bedrock, como a PRESTARE IA) responde primeiro, consulta uma base de conhecimento de suporte (RAG), lê o estado da portaria e **conduz o porteiro passo a passo destacando o próximo botão na tela** (tutorial em tempo real); o porteiro chama um atendente quando quiser e a IA para.

**Contexto:** spec da série `docs/superpowers/specs/2026-12-15-suporte-remoto-agente-design.md` (projeto 4 e "Guia de navegação"); entrega anterior `docs/operacao/suporte-remoto-fase1-entrega-2026-12-15.md` (achado da listagem). Raiz `C:/w/suporte-remoto`, caminhos relativos a `click-cond-web/`.

## Decisões (controlador)

1. **Listagem:** primeiro uma ação de diagnóstico só leitura (`aparelho.diagnostico_listagem`, catálogo, operadora, Dahua) que testa 3 formas no aparelho real e devolve, para cada uma, se funcionou, o total e os 5 primeiros IDs; só depois troca-se `listarUsuarios` pela forma que funcionar (Task 2 depende do resultado em produção). Formas: (a) `/RPC2` com sessão (`RPC2_Login` em duas etapas + `UserInfo.getCount/getMulti` com a sessão + `global.logout` no fim); (b) `AccessUser.cgi?action=startFind` → `doFind&Token=…&Offset=…&Count=100` → `stopFind`; (c) `recordFinder.cgi?action=find&name=AccessUserInfo&count=…` (se o firmware não aceitar, reportar o erro).
2. **IA responde só enquanto a conversa está `aberta` e `ia_ativa`**; ao "Falar com atendente" (botão no console ou ferramenta da IA) ou quando a operadora assume, `ia_ativa` vira 0 e a IA não responde mais naquela conversa.
3. **Modelo:** `IaClient.gerarComFerramentas` (Bedrock/Claude, mesma config da PRESTARE IA); laço de ferramentas como o de `chat-ia.service.ts`, no máximo 4 voltas; resposta em pt-BR, curta, sem prometer prazo.
4. **RAG de suporte separado do RAG por condomínio:** base em arquivos markdown versionados em `apps/api/src/app/suporte-ia/base/` (como usar o console por tarefa; problemas comuns e o que fazer; o que a Prestare resolve). Pedaços de ~800 caracteres, embeddings Titan V2 calculados no primeiro uso e guardados em memória do processo (a base é pequena); top 4 por cosseno entram no prompt. Sem segredos/infra na base.
5. **Ferramentas da IA (só leitura + guia):** `estado_portaria()` (agente online, aparelhos online/offline com motivo, fila offline — via `SuporteService.estado`, sem nomes de moradores), `iniciar_guia(roteiro_id)`, `chamar_atendente(motivo)`. A IA **não executa ações** do catálogo nesta entrega.
6. **Tutorial:** roteiros com passos no console (`apps/portaria-web/src/app/ajuda/guia/roteiros.ts`): `{ id, titulo, passos: [{ ancora, rota?, texto, espera: 'clique' | 'rota' | 'preencher' | 'nada' }] }`; âncoras `data-guia="…"` nos elementos; overlay destaca o elemento (contorno + balão), avança ao cumprir a espera, "Não achei" e "Parar"; se a âncora não existe na tela, navega para `rota` do passo ou mostra "Abra a tela X". Catálogo de roteiros (id, título, quando usar) espelhado na API (`apps/api/src/app/suporte-ia/roteiros.ts`) e um teste no console garante que os ids batem. Primeiros roteiros: `cadastrar-visitante`, `liberar-visitante-pin`, `receber-encomenda`, `entregador-chegou`, `registrar-ocorrencia`, `dar-baixa-saida`, `cadastrar-prestador` (se algum fluxo não existir na tela, o implementador remove o id dos dois lados e registra).
7. **Mensagens da IA:** `autor_tipo = 'ia'`, `autor_nome = 'Assistente Prestare'`; mensagem de guia `tipo = 'guia'`, `dados = { roteiro_id }`. Console mostra o balão da IA e, para `guia`, um botão "Começar o passo a passo" (início automático quando o painel estiver aberto).
8. **Banco:** `suporte_conversas.ia_ativa TINYINT NOT NULL DEFAULT 1` e `pediu_atendente_em DATETIME(3) NULL` (SQL aditivo, aplicado no RDS antes do push).
9. **Liga/desliga:** env `SUPORTE_IA` (padrão ligado); sem IA configurada (`IaClient.isConfigured` falso) a conversa segue só com humano. Falha da IA → mensagem "Não consegui responder agora — um atendente da Prestare vai te responder" e `ia_ativa = 0`.
10. **Privacidade:** a IA recebe só o texto da conversa, o contexto (rota/erros) e o estado técnico; nunca dados de moradores. Nada de texto na auditoria (regra já existente).

## Global Constraints

- Nada no caminho do portão; agente sem deps em runtime; drivers novos com prazo curto (10 s agente / 15 s nuvem).
- Diagnóstico de listagem é **só leitura** e não aparece para outras marcas.
- A IA responde no máximo 1 vez por mensagem do porteiro, com teto de 20 s; resposta assíncrona (a rota de enviar mensagem não espera a IA); aviso pelo socket como as respostas da operadora (`avisarConsole`).
- Ritmo: no máximo 30 respostas da IA por conversa (depois disso, transfere para humano).
- Texto sempre por interpolação (nunca innerHTML), inclusive o balão do tutorial.

## Tasks

### Task 1: Diagnóstico de listagem (agente + API + CRM) + modal de registros fecha
- Agente: comando `diag_listagem` no driver Dahua (3 formas da Decisão 1, cada uma isolada em try/catch, prazo total ≤ 20 s → API usa fator ×5/3 = 25 s); resultado `{ ok:true, dados: { rpc2_sessao: {ok, total, amostra, erro}, cgi_startfind: {...}, recordfinder: {...} } }` (amostra = até 5 UserIDs). Versão do agente `2026.12.15.2`. Testes contra o mock-device (as 3 rotas).
- API: `AgentCommandType` + fator; catálogo `aparelho.diagnostico_listagem` (le, operadora, nenhuma confirmação, marcas dahua, versão mínima 2026.12.15.2, executor fila_aparelho); frase de auditoria "Suporte Prestare testou a listagem do aparelho X".
- CRM: botão "Diagnóstico de listagem" e resultado legível por forma (✓/✗, total, amostra, erro). **Corrigir:** o modal "Registros do agente" — o conteúdo do log cobre o botão Fechar (pointer intercept); o botão precisa ficar clicável (cabeçalho fixo acima do `<pre>`, `relative z-10`) + teste.
- Commit; release do agente e teste em produção pelo controlador (Playwright) antes da Task 2.

### Task 2: `listarUsuarios` do Dahua pela forma que funcionou (depende do diagnóstico em produção)
- Trocar a implementação para a forma vencedora (manter as garantias atuais: nunca lista parcial como `ok:true`; resposta não interpretável → `ok:false`). Testes no mock. Versão `2026.12.15.3`. Release; teste em produção: "Conferir cadastros" no Boa Vista (só leitura).

### Task 3: API — IA de suporte (RAG + ferramentas + integração com a conversa)
- SQL `prisma/sql/2026-12-15-suporte-ia.sql` (colunas da Decisão 8) + Prisma.
- Módulo `apps/api/src/app/suporte-ia/` (`SuporteIaService`, base markdown, `roteiros.ts`, RAG em memória).
- Gatilho: depois de `enviar` de porteiro/síndico numa conversa `aberta` com `ia_ativa=1` (e em `abrirOuAtual` quando cria conversa), dispara `responder(idConversa)` solto. Operadora assumir → `ia_ativa=0`. Rota do console `POST /:id/atendente` (porteiro pede humano) → `ia_ativa=0`, `pediu_atendente_em`, mensagem `sistema` "Um atendente da Prestare foi chamado".
- `responder`: monta histórico (últimas 20 mensagens), contexto, trechos RAG, roteiros disponíveis; chama `gerarComFerramentas`; executa ferramentas; grava a resposta `autor_tipo 'ia'` (e `tipo 'guia'` + `dados.roteiro_id` quando `iniciar_guia`); `avisarConsole`.
- Testes com `IaClient` mockado: responde quando aberta/ia_ativa; não responde quando em_atendimento, ia_ativa=0 ou após 30; ferramenta `iniciar_guia` grava mensagem de guia com roteiro válido (id inválido → ignora); `chamar_atendente` desliga a IA; falha da IA → mensagem padrão + desliga; RAG devolve trechos relevantes (teste com embeddings falsos); nada de nome de morador no prompt (estado_portaria só técnico).

### Task 4: Console — IA no chat + tutorial em tempo real
- Âncoras `data-guia` nos elementos dos 7 fluxos (descobrir os fluxos reais em `apps/portaria-web/src/app/**`), roteiros em `ajuda/guia/roteiros.ts`, serviço `GuiaService` + componente overlay (destaque + balão + "Não achei"/"Parar"/passo X de N), espera por clique/rota/preenchimento, retomar de onde parou.
- Chat: balões da IA ("Assistente Prestare"), mensagem `guia` com "Começar o passo a passo"; botão "Falar com atendente" (chama a rota nova; some depois).
- Testes: teste estático que toda âncora usada em `roteiros.ts` existe em algum template `.html`/`template:` do portaria-web; ids dos roteiros = ids de `apps/api/src/app/suporte-ia/roteiros.ts`; overlay avança no clique, sai em "Parar", trata âncora ausente; texto por interpolação.

### Task 5: CRM — conversa com IA
- Aba Atendimento: mensagens da IA identificadas ("Assistente Prestare (IA)"); selo/estado "IA atendendo" × "Pediu atendente" (destaque) × "Em atendimento"; "Assumir" desliga a IA (já pela API). Testes.

### Task 6: Publicar
- SQL da Task 3 no RDS antes do push; revisão final; verificação completa; push main+master; release do agente; teste em produção pelo controlador (chat com a IA no Boa Vista, tutorial "cadastrar visitante" até o fim **sem salvar**; conferência só leitura).
