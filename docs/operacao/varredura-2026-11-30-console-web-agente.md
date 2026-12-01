# Varredura do console web por agente (Playwright) — 30/11/2026

- **Ambiente:** produção (https://www.prestarecondominios.com.br), contexto de navegador isolado do Playwright ("sandbox"), condomínio **Boa Vista** (id 1).
- **Sessão:** login com o e-mail do síndico, que abriu como **João Junior porteiro · GERAL** (`tipo_sub: funcionario_portaria`).
- **Janela:** 10:44 → 13:00.
- **Regras seguidas:** só navegação, leitura e validação de formulário. Nada foi salvo, excluído, notificado (push/e-mail) ou ligado, e o financeiro não foi tocado.
- **Fonte do código:** `origin/main`. O branch local está atrasado.
- **Durante o teste:**
  - Os erros de rede por volta de 10:50 vieram do deploy feito no meio do teste, não de bug.
  - A sessão de teste contou como "portaria online" do Boa Vista.

Legenda: **[V]** verificado ao vivo · **[C]** confirmado no código · **[V+C]** os dois.

---

## 1. Corrigir já (segurança / LGPD)

### 1.1 A senha SIP do interfone do facial vaza para o porteiro [V+C]
- **O que acontece:** `GET /api/facial/devices?id_condominio=1`, chamado pelo Dashboard em toda carga, devolve `interfone_senha` (24 caracteres, sem máscara) à sessão de porteiro, junto com IP, porta e MAC do aparelho.
- **Por que importa:** é a credencial com que o facial se registra na central de voz (`interfone-config.service.ts:388`). Com ela, alguém pode se registrar no SIP como o portão.
- **Causa:** o filtro `semSegredosSeNaoSindico` (`facial/facial.controller.ts:69`) só retira `webhook_token`, `api_password` e `api_user`. O código já trata essa senha como segredo em outro lugar (`interfone-config.service.ts:326` a remove da auditoria).
- **Correção:**
  - Incluir `interfone_senha` e `token_entrega` no filtro.
  - Avaliar se o síndico precisa receber a senha.
  - **Trocar a senha SIP do facial do Boa Vista**, porque ela já passou por sessões de porteiro.
- Uma varredura nas outras 13 rotas que o console do porteiro carrega não achou outro segredo exposto.

### 1.2 O CPF completo de moradores e visitantes sai na API [V+C]
- **O que acontece:** `GET /condominios/1/moradores` devolve `documento` sem máscara dos 42 moradores (com e-mail, telefone e nascimento). `GET /condominios/1/visitantes/pessoas` faz o mesmo com `doc_identificacao`.
- **A máscara é só visual:** "355.\*\*\*.\*\*\*-55" e o botão de olho não protegem nada. `toggleDoc` (`moradores-page.component.ts:63`) só alterna um Set local, sem chamar a API e sem auditoria. Qualquer pessoa com o DevTools aberto copia todos os CPFs sem passar pelo modal "Exportação segura (LGPD)", que é o único ponto auditado.
- **Contradição:** o `export-excel` força a máscara para quem não é síndico (`moradores.controller.ts:54`), mas a listagem entrega tudo. O modal também deixa o porteiro desmarcar "Mascarar CPF" sem avisar que a opção será ignorada.
- **Onde corrigir:** `moradores.service.ts:654` (`documento: m?.documento ?? u?.cpf ?? null`), e o campo `doc_identificacao` em visitantes/pessoas.
- **Correção:** a API manda mascarado por padrão, e revelar vira uma rota própria auditada (`GET .../moradores/:id/documento`).
- **Na tela também [V]:** o painel "Liberar acesso de visitante" (atalho do Dashboard) mostra o CPF cru ("João Kleber 12345678909") em `dashboard-page.component.html:998`, sem o pipe de máscara.

### 1.3 Rotas que o console esconde do porteiro, mas a API aceita [C, partes V]
O token do porteiro não tem `typeAccess` (`auth.service.ts:262-270`), então `assertOperador` deixa passar. O console esconde Relatórios, Terminais faciais e as abas de Regras de acesso e Caminhos (`portaria-web/src/app/auth/papel.ts:15`), mas a API não barra.

| # | Gravidade | Rota | O que o porteiro consegue | Onde | Verificação |
|---|---|---|---|---|---|
| 1 | Alta | POST/PUT/DELETE `condominios/:id/regras-acesso` e `caminhos-acesso` | Mudar quem passa em qual leitor e horário, ou desligar regras | `regras-acesso.controller.ts:52-82`, `caminhos-acesso.controller.ts:54-84` (só `assertOperador`) | C (linhas conferidas). O GET responde 200 ao vivo; mutação não testada |
| 2 | Alta (LGPD) | GET `condominios/:id/relatorios?tipo=visitantes&formato=xlsx` | Baixar o histórico de visitantes com documento completo | `relatorios.controller.ts:85-89`; o documento sai cru em `relatorios.service.ts:312` e `:345` | **V: 200 xlsx** (o financeiro dá 403). Atenuante: download auditado (`relatorios.service.ts:170`) |
| 3 | Média-alta (LGPD) | GET `financeiro/get-all?...&incluirTaxasCondominiais=true` | Ver a taxa paga por cada unidade e inferir inadimplência | `financeiro.service.ts:932` usa `isOperador` | C + V (200; o Boa Vista não tem lançamentos) |
| 4 | Média | POST `condominios/:id/moradores/link-user` | Vincular qualquer usuário a qualquer unidade ("chave-mestra" do isolamento) | `moradores.controller.ts:141-154` | C |
| 5 | Média | GET `condominios/:id/guarita/:dev/backups/:id` | Baixar os seriais de controles e tags | `guarita.controller.ts:343-351` | C |
| 6 | Média | POST `facial/devices/:id/test`, `/snapshot`, `sync/all`, `enroll/start` | Re-sync em massa, captura de câmera, teste de terminal | `facial.controller.ts:198-260`, `:583-595` (sem checagem de papel) | C |
| 7 | Baixa-média | PATCH `condominios/:id/tags/:id {ativo:true}` (e upsert no POST) | Reativar uma tag bloqueada (cartão perdido) | `tags.controller.ts:48-56`, `tags.service.ts:112` | C |
| 8 | Baixa | DELETE `condominios/:id/encomendas/:id` | Apagar de vez uma encomenda, até já retirada | `encomendas.controller.ts:125-130` | C |
| 9 | Baixa | GET relatório de `ocorrencias` | Inclui as privadas, coerente com a tela (o porteiro já as vê) | `relatorios.service.ts:445-466` | C |

- **Correção geral:** `assertSindicoEstrito` nas mutações e downloads acima, ou máscara de documento quando o perfil não for síndico.
- **Conferido e ok:** apartamentos, comunicados, documentos, assembleias, áreas sociais, equipe-portaria, interfone-sindico, entrega-config, vagas, `financeiro/get`/`export-csv`/`grafico`, status do delivery e superfície mobile.

### 1.4 O "Sair" não invalida o token [V+C]
- **O que acontece:** depois do Sair, o mesmo JWT respondeu 200 e vale por 24 h.
- **Causa:** o `logout()` do console (`portaria-web/src/app/auth/auth.service.ts:194`) é só local. O claim `cred` (`api auth.service.ts:268`) só muda quando a senha é trocada. O app tem `POST /logout` (`mobile-auth.controller.ts:962`), o console não tem equivalente.
- **Correção:** id de sessão no token + revogação no Sair (Redis com TTL até o `exp`).

---

## 2. Bugs funcionais (prioridade alta para a operação)

1. **A coluna Ações some em telas menores [V]**
   - Visitantes: a tabela tem largura mínima de 1444 px e só cabe a partir de ~1770 px de tela. Em 1366×768, "Registrar entrada", "Dar baixa" e "Solicitar" ficam fora da tela, e a página inteira transborda.
   - Encomendas: "Marcar retirada" fica cortado (1291 px). Prestadores também transborda (1102 px).
   - Tablet deitado (1024×768): a tabela de 1444 px cabe em 698 px.
   - Correção: coluna de ações fixa (sticky) e layout em cards abaixo de ~1280 px (hoje só abaixo de 900).
2. **Busca por bloco + apartamento não funciona [V+C]**
   - "b 104", "b104", "Bloco B 104" e "a 106" não acham nada em: Interfone → Ligar para a unidade, Apartamentos (que ainda responde "Nenhum apartamento cadastrado"), Moradores, Veículos e **Encomendas** ("b 101" dá 0, embora "Bloco B" e "101" sozinhos achem). Visitantes funciona.
   - Confirmei a causa só na API de apartamentos (base do Interfone e de Apartamentos). Nas outras telas não conferi se o filtro roda no cliente ou no servidor; vale criar uma função única de "casar bloco + apto por palavras" e usá-la em todas.
   - Causa: `apartamentos.service.ts:72-81` faz `contains` da string inteira em `apto` OU `bloco`.
   - Correção: quebrar em palavras, como `palavrasDaBusca` em `central.service.ts:566`.
   - Junto: em Veículos a placa com hífen ("ABC-123") não é achada, e a busca por telefone em Moradores dá 0.
3. **Entradas duplicadas e contagem divergente [V+C]**
   - Às 10:52:00, Vinicius Vilela Rufini tem **duas** entradas no mesmo segundo ("Terminal Facial" e "PIN / Manual"). Às 11:09:38 houve outra "Entrou" pelo facial com ele já dentro.
   - Resultado: 21 entradas × 17 saídas e permanência média de "1d 3h".
   - O "Movimento de hoje" (API `movimentoHoje`, `dashboard.service.ts:918`) conta só `Visitas.data_entrada` e mostrava 11h=0 / "3 entradas" mesmo depois de recarregar, enquanto "Últimos eventos" mostrava a entrada das 11:09.
   - **Confirmado às 12:44 [V]:**
     - A entrada nova de "Rodrigo" (12:39:45, visita nova) subiu o gráfico de 3 para 4.
     - A reentrada de Vinicius Vilela Rufini pelo facial (12:44:31, depois de sair às 12:00) subiu os ativos de 2 para 3, mas o gráfico **ficou em 4**.
     - Ou seja, reentrada na **mesma** visita (o reaproveitamento com PIN mantido de 078286f3/6bbc242d "limpa a saída" da visita antiga) não vira entrada no movimento do dia e na tendência de 7 dias. Com a regra nova isso vai acontecer com todo visitante "Esta semana"/"Sempre que vier".
     - Correção: contar as entradas a partir de `Acessos_Facial`/eventos, ou guardar cada passagem numa tabela de movimentos, em vez de `Visitas.data_entrada`.
   - O método também diverge: o Dashboard diz "terminal facial 99%/100%" às 09:39, e o histórico registra as mesmas como "PIN / Manual".
   - **Atualização das 11:50 [V]:** veio uma terceira "Entrou — Terminal Facial" (11:50:01) com ele ainda dentro, totalizando **22 entradas × 17 saídas**. Não houve oscilação do facial antes dessa, o que enfraquece a hipótese de reenvio na reconexão.
   - **Causa provável [C]:**
     - O terminal facial `sentido: auto` decide a direção alternando pelo estado da pessoa (`facial.service.ts:6920-7015`): se `dentroAgora`, o evento vira **saída**.
     - Só cai para "entrada" se uma regra de acesso bloquear a saída (`:7005-7015`), mas `GET regras-acesso` do Boa Vista veio **vazio**.
     - Então o suspeito é o próprio `dentroAgora`: para visitante, ele lê `data_entrada`/`data_saida` da tabela **`visitantes`** (`:6978-6982`). As entradas por interfone/PIN gravam na visita (`Visitas`). Se `visitantes.data_saida` ficou preenchida pela saída das 09:39, a pessoa conta como "fora" e cada passagem no facial vira outra entrada.
     - Conferir no banco os campos de `visitantes` e da visita aberta dessa pessoa.
   - **Desfecho às 12:00:25 [V]:** "Vinicius Vilela Rufini **(Suspeita de anti-passback)** saiu pelo terminal facial · 99%", e os ativos caíram de 2 para 1. A marca de anti-passback caiu na saída legítima, consequência das três entradas duplicadas, e não nas entradas. Para o porteiro, o alerta aparece no evento errado.
   - Hipótese anterior (mais fraca): entradas reenviadas pelo agente na reconexão, já que as de 09:52 e 11:09 vieram logo após oscilações do facial.
   - Segunda hipótese, pelos seus commits de hoje: desde 6bbc242d (11:42), "a abertura [pelo interfone] marca a entrada… como o leitor do portão". Se a pessoa é liberada pelo interfone e também passa no facial, nascem duas entradas da mesma visita, como a dupla das 10:52 ("PIN / Manual" + "Terminal Facial"). Vale deduplicar: ignorar uma segunda entrada da mesma visita em menos de ~2 min, ou quando já existe entrada sem saída.
4. **Painel "Liberar visitante": a busca por CPF falha [V]**
   - O placeholder promete "nome ou CPF/RG", mas "453" dá "Nenhum visitante". A tela Visitantes acha com o mesmo termo.
   - Onde: `dashboard-page.component.ts:254`, que busca no servidor.
5. **Cadastro de morador [V]**
   - A data 31/02/9999 é aceita, vira "0 anos (menor de 18)", força o vínculo "Dependente" e bloqueia a biometria.
   - O erro "Nome e apartamento são obrigatórios." aparece **atrás** do drawer, e o botão parece não fazer nada.
   - E-mail "abc@" e telefone "123" passam sem marcação.
6. **Detalhe do morador: o seletor de unidade não mostra a atual [V+C]**
   - Onde: `moradores-page.component.html:1412`. O `[value]` é aplicado no `<select>` antes de as options do `@for` existirem.
   - Correção: `[selected]` em cada option. O Salvar com 0 já é barrado, então não há risco de dado.
7. **Assembleias depois de queda de conexão [V]**
   - Mostra "Failed to fetch" em inglês junto com o estado vazio ("Nenhuma assembleia agendada").
   - Quando a conexão volta, a tela não recarrega e não tem botão Atualizar.
   - Na falha de /moradores sai um erro JS não tratado (`Uncaught [object Object]`).
8. **Barra lateral corta o logo [V+C]**
   - Onde: `shell/sidebar.component.html:3`. O logo está dentro do `overflow-y-auto` com a barra de rolagem escondida.
   - Ao clicar num item, o menu rola 8 px (em tela de 945 px de altura) e o "PRESTARE GESTÃO" fica cortado.
9. **Interfone [V+C]**
   - O histórico mostra o texto falado da IA: "autorizado a entrar na unidade **A cento e seis**". É o `ia_resumo` repassado cru em `interfone-acoes.service.ts:1091`.
   - Unidade vaga (B-104) aparece com "LIGAR" sem aviso.
10. **João Kleber [V]**
    - Janela expirada em 26/11 17:39, mas o selo diz "PIN: Ativo (Protegido)", e ele segue "No condomínio" há 4 dias.
    - Pela regra nova (156ed2be/078286f3), o PIN só é mantido quando o término é futuro. Aqui o término já passou, então o selo deveria dizer "PIN expirado".
    - Falta um fluxo de "saídas não registradas".

---

## 3. Segurança — baixa

- **Enumeração de e-mails pelo tempo do login:** e-mail inexistente responde em ~50 ms e existente em ~300 ms.
  - Causa: o `bcrypt.compare` só roda quando a conta existe (`auth.service.ts:299`, `:358`, `:414`).
  - Atenuante: 429 depois de ~5 tentativas por minuto.
  - Correção: comparar contra um hash fictício quando a conta não existe.
- **Senha legada em MD5 sem sal** ainda aceita no login (`auth.service.ts:~360` e `:415-417`), com migração para bcrypt no primeiro login. Contar no RDS as contas com `password NOT LIKE '$2%'` e forçar a redefinição.
- **Delivery usa `turno` como papel:** `delivery.service.ts:1395` e `delivery.store.ts:245` aceitam turno "admin/administrador/superadmin". Só "Síndico" é reservado. Usar o `typeAccess`.
- **Histórico do Delivery:** escondido do porteiro na tela, mas `GET /delivery?escopo=historico` responde 200.
- **CSP** só em report-only e permissiva (`https: 'unsafe-inline'`).
- **Senha mínima de 6 caracteres** na troca de senha. A conta testada usa "admin123", compartilhada entre síndico e porteiro.
- **Token na URL:** `/entrega/:token` e `/convite/:token` deixam o token na URL. O `/passe` já troca por `/#passe`.
- **Parâmetros da API sem validação:**
  - `apartamentos?search=%` devolve tudo (curingas do LIKE não escapados).
  - `interfone/portaria/hoje?data=2026-99-99` ignora a data inválida em silêncio.
  - `retiradas_dias` aceita negativo e valores enormes.
  - A busca aceita 5.000 caracteres.
- **Retirada de encomenda:** "Quem está retirando" é texto livre, sem lista dos moradores da unidade e sem código de retirada.
- **Resposta "da administração" nas ocorrências:** o porteiro pode editá-la e a resposta não mostra o autor.

---

## 4. UX, textos e consistência

**Dashboard**
- Painel expandido de eventos [V]:
  - A busca diferencia acento ("lezbo" dá 0, "Lézbo" dá 2), ao contrário da busca de Visitantes.
  - Mostra "15 de 62 registros" sem "carregar mais"; os outros 47 só aparecem filtrando.
- "Últimos eventos": a aba Todos (15 itens) tem menos que a aba Visitantes (16), por causa do mesmo limite de 15.
- Não existe filtro "Dispositivos".
- A oscilação do facial (offline/online) e as tentativas negadas repetidas aparecem sem agrupar.
- O selo "URGENTE" das ocorrências significa "atrasada", o que é intencional. Sugestão: escrever "3 atrasadas".

**Ocorrências**
- "Registrar ocorrência" já abre com "Dispositivos (Crítica)" selecionado.
- Faltam campos de unidade, anexo e visibilidade.
- A categoria Dispositivos é Crítica e está sem SLA.
- O botão "Categorias / SLA" tem ícone de lápis, mas o modal é só leitura.
- "Conversar" aparece em ocorrência do SISTEMA ("conversa com o morador" sem morador).
- A aba diz "Em andamento" e o selo diz "CIENTE".
- Os cartões de contador não filtram a lista (no Interfone, filtram).
- A numeração tem buracos (#11 → #16).

**Delivery**
- O subtítulo promete "relatório", que é só para o síndico.
- O porteiro vê o formulário "Novo entregador", que falha ao salvar.
- Não há como abrir um atendimento quando o entregador chega sem aviso.

**Moradores e Apartamentos**
- Moradores mostra Total 42, e Apartamentos mostra "37 vinculados".
- As frações ideais somam **0,85**, incluindo a unidade fantasma "Condominio 01". Afeta a votação por fração.
- O botão "Vincular síndico" na verdade faz "síndico como morador".
- O e-mail do síndico é `@clickprestarecondominios`.
- Com a API fora, os contadores mostram "00" em vez de "—".

**Visitantes e Prestadores**
- O seletor de apartamento não tem busca.
- A ordem das validações está trocada: o CPF inválido aparece antes do nome vazio, e o erro fica longe do campo.
- O prestador "Seg a Sex" aparece como "Janela encerrada" sem explicar o motivo.
- Os chips de dias usam padrões opostos no editor de Prestador e no de Funcionário.
- "Editar funcionário" reaproveita o formulário de prestador ("Foto do prestador", categorias de serviço).

**Marca antiga**
- A tela de QR Code manda abrir o app "**Click Condomínio**" (`login-page.component.ts:311`).
- O nome reserva do condomínio é "Click Condomínio" (`auth.service.ts:91`).
- A foto da churrasqueira é o logo "CLICK".
- O rodapé do login aponta para prestaregestao.com.br. Confirmar se é intencional.

**Login**
- Enviar o formulário vazio não mostra mensagem (no console e na Central).
- No celular e no tablet em pé, o formulário fica abaixo da primeira tela.
- O placeholder da senha "••••••••" parece senha já preenchida.
- O Sair não pede confirmação.
- Entrar com o e-mail do síndico abre como porteiro, porque as duas contas têm o mesmo e-mail e senha.

**Geral**
- **Teclado:** o Esc não fecha drawers e modais (só o Dashboard trata). Não há atalhos para o porteiro.
- **Abas do navegador:** o `document.title` é sempre "Console da portaria | Prestare Gestão" (até na Central).
- **Rota inexistente:** devolve o 404 cru do servidor.
- **Rota sem permissão:** redireciona ao Dashboard sem aviso.
- **Sessão expirada:** cai no login sem a mensagem "sua sessão expirou".
- **Duas abas do console:** ambas ficam "Pronto para receber chamadas", sem aviso.
- **Contadores:** a formatação muda de tela para tela ("01" × "1").
- **Visual:** o drawer de Morador usa caixa mista, enquanto os demais usam versalete.
- **Comunicados:** o comunicado vencido (22–30/09) continua no ar, sem data de validade.
- **Documentos e Assembleias:** o estado vazio manda usar um botão que o porteiro não tem. O subtítulo de Documentos cita Balancetes, que não existe como aba.
- **Áreas sociais:** 50 convidados numa área de capacidade 20 não geram aviso antes do envio (a API recusa depois).
- **Veículos no celular [V]:** é a única tela que não vira cards em 390 px. A tabela (745 px) rola de lado, e as colunas Tag/Ações (editar/excluir) ficam escondidas. As outras 15 telas não transbordam no celular.
- **Veículos:** a placa não vira maiúscula ao digitar. O veículo "ABC123" é anterior à validação de placa.
- **Encomenda #13:** tem um comentário da IA como descrição. É dado anterior à correção de 10/11 (8ed878c2); basta editar.

---

## 5. Operação: deploy derruba o console

Houve dois deploys durante a varredura, e nos dois a API inteira (REST e WebSocket) respondeu 502:
- **~10:50:** alguns minutos de "Sem conexão com o servidor".
- **11:51:** ~15–25 s (11:50:51 ok → 11:51:01–11:51:06 com 502 → 11:51:19 ok).
- **~12:37:** falha de chamada da API às 12:37:41 (commits das 12:28–12:31); às 12:39 já respondia 200. Nova falha pontual às 12:40:49.

Com uma instância só no Elastic Beanstalk, cada deploy tira a portaria do ar: interfone, liberação e PIN pelo console. Com cliente real, vale um deploy rolling/immutable com 2 instâncias, ou deploy fora do horário de pico.

- O console se recupera sozinho depois do deploy: o selo volta a ONLINE e o socket reconecta sem precisar de F5 [V].
- **Aviso de versão nova só parcial [C]:** `core/recarga-apos-publicacao.ts` já recarrega quando a navegação pede um pedaço antigo e recebe 404 (chunk 404). Não existe verificação proativa (nem `SwUpdate` ou `version.json`). Um porteiro parado numa tela já carregada segue com o JavaScript antigo depois de um deploy do front até navegar para um módulo novo ou apertar F5. Isso pode quebrar quando a API muda o contrato. Sugestão: consultar um `version.json` a cada ~5 min e mostrar "Nova versão disponível — recarregar".

Relacionado: o facial do Boa Vista oscilou offline/online **quatro** vezes no período (09:52, 11:08, 11:45 e 12:34). As duas últimas quedas duraram **4 s e 3 s** e mesmo assim gerou dois eventos no painel, o que reforça o debounce sugerido na seção 4.

## 6. Eficiência

Chamadas duplicadas:
- O `dashboard` foi pedido 3 a 5 vezes seguidas depois do login.
- `interfone/portaria/hoje` saiu 2 vezes.
- `visitantes/pessoas` saiu 5 vezes ao abrir Visitantes.

**Causa (Visitantes):** `carregar()` (`visitantes-page.component.ts:684`) não tem guarda de requisição em andamento e é chamado por quatro fontes:
- o `ngOnInit`;
- o `recargaTimer`;
- o `authPollTimer`;
- cada evento do socket.

**Correção:** um Subject com `debounceTime` + `switchMap`.

---

## 7. O que está bom

- **Isolamento entre condomínios:** todas as rotas do condomínio 2 dão 403 com o token do condomínio 1.
- **Robustez:** nenhum 500 nem stack trace com entradas malformadas, e tentativa de injeção na busca volta vazio.
- **Força bruta:**
  - PIN: 429 depois de ~10 tentativas.
  - Login: 429 depois de ~5 tentativas.
  - "Esqueci a senha": responde de forma genérica.
- **Token forjado ou expirado:** volta ao login e o token é apagado.
- **Tempo real:** o socket se autentica pelo token, só tokens de console entram na sala, e os payloads levam só IDs.
- **Fotos:** URLs S3 assinadas com 1 h de validade, em bucket privado.
- **Desempenho:** TTFB 133 ms, primeira pintura 240 ms, APIs abaixo de 150 ms.
- **Cabeçalhos HTTP:** HSTS, nosniff, SAMEORIGIN e Permissions-Policy presentes.
- **Contadores × listas:** batem em Visitantes, Encomendas e Ocorrências.
- **Contraste:** o tema claro passa WCAG AA nas telas principais.
- **Validações:** visitante, encomenda, tag, reserva (horário invertido), veículo e o período "Liberado até" (inclusive recorrente).
- **Páginas públicas:** 131 links e imagens sem quebra, e /passe, /entrega e /convite tratam token inválido com mensagem clara.
- **Celular (390 px):** menu hambúrguer e tabelas em cards.
- **Interfone:** histórico por data funciona.
- **Telas bem resolvidas:** detalhe do visitante, modal de exportação LGPD e importação em massa.

---

## Status das correções (01/12/2026)

Todos os achados e melhorias deste relatório foram corrigidos no branch `fix/varredura-console-2026-11-30` (plano `docs/superpowers/plans/2026-11-30-correcoes-varredura-console.md`, Tasks 1–20), com revisão por tarefa, revisão final do branch inteiro (API e console) e uma onda final de correções.

- Segredos e CPF: `interfone_senha` não sai mais para ninguém; `token_entrega` só para o síndico; CPF mascarado em listas, fichas, painel (card "Acesso Facial", entradas/saídas) e exportação; valor cheio só pelas rotas auditadas (`DOCUMENTO_REVELADO`); busca por documento feita no servidor.
- Autorização: rotas de síndico (regras/caminhos de acesso, relatório de visitantes, taxas no livro caixa, link-user, backup do Guarita, ações do facial) não aceitam mais o porteiro.
- Sessão: logout revoga o token (Redis com fallback em memória, sem travar quando o Redis cai); aviso "Sua sessão foi encerrada"; Sair em uma aba derruba as outras; aviso de versão nova; token fora da URL em /entrega e /convite; senha 8+ e fora da lista de comuns também na redefinição.
- Histórico facial: foto/documento/apto pelo espaço certo do id (Pessoa × Visita) e pelas colunas tipadas de eventos; sem dados de terceiros.
- Movimento de hoje: cartão e painel expandido contam pela mesma regra (eco da ponte, mesma pessoa em 2 min, interfone + check-in, reentrada).
- Busca de unidade ("b104", "Bloco B 1", "104"), tabelas a 1366×768 (coluna Ações fixa), câmera acima da gaveta, títulos por rota, 404, confirmação ao sair, marca Prestare.

SQL aplicado no RDS antes do deploy: `UPDATE Ocorrencias_Categorias SET sla_horas = 4 WHERE nome = 'Dispositivos' AND sla_horas IS NULL;` (1 linha).

Fora do escopo / decisões abertas: `meus-eventos` do app mistura espaços de id; `GET /visitantes/validar/:codigo` devolve o CPF cheio ao porteiro (mantido: conferência no portão); `buscar/pessoa`, `vagas/beneficiarios` e `moradores/:id/atividade` ainda devolvem documento cheio; trocar a senha SIP do facial do Boa Vista; telas do app ainda dizem "mínimo 6" na redefinição do síndico.
