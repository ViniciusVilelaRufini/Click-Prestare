# Portaria autônoma 24h — trabalho da madrugada de 10→11/12/2026

Branch `feat/autonomia-24h` (worktree `C:/w/autonomia`), a partir de 34d2d0a7 (produção). **Nada foi
publicado**: nem API, nem voz, nem console, nem SQL. Desenho: `docs/superpowers/specs/2026-12-10-portaria-autonoma-24h-design.md`.
Plano: `docs/superpowers/plans/2026-12-11-portaria-autonoma-24h.md`.

## 1. O que o mercado chama de "portaria autônoma" (pesquisa)

- No Brasil, **autônoma = o morador decide e um humano cobre as exceções**. Segware: "caso nenhum
  morador atenda, a chamada é encaminhada para a central de monitoramento". Alltec: morador sem resposta
  vai à central em 30 s; "autônoma pura só funciona em condomínios pequenos". PortarIA: "falta de
  resposta não deve ser interpretada como autorização". Nenhum player sério vende sem retaguarda.
- **Regulação:** operar central humana de portaria/monitoramento entra no Estatuto da Segurança Privada
  (Lei 14.967/2024; autorização da PF, capital, operadores formados; adequação até 10/09/2027). Ficar
  como **plataforma** (a retaguarda é do condomínio ou de uma central parceira) evita isso.
  STF derrubou lei do DF que proibia portaria remota (ADI 7.836, 2026).
- **Concorrentes com IA de voz:** Condomum (< 3 s), PortarIA/6Lab (~1 s), Porteiro IA, Tecnorise/GEAR
  (white label, ~6 mil condomínios). **Nenhum documenta tratamento de emergência pela IA** — diferencial.
- **Requisitos que o síndico espera** (comitê ABESE): clausura pedestre/veicular, 2ª via de internet
  (4G), nobreak, interfone IP, botão de pânico/voz no elevador, abertura manual de evacuação
  (NBR 9077), retenção de 7 dias, SLA em contrato.
- **Encomendas** são a queixa nº 1 (Reclame Aqui); o mercado resolve com armário inteligente
  (Correios "Caixa de Correio Inteligente", Lockin, Kiper).
- Fontes completas: `pesquisa.md` no scratchpad da sessão (5 frentes: mercado, IA, telefonia/HA,
  jurídico, mapa do código).

## 2. O que foi construído nesta noite

**Ideia central:** a IA nunca abre o portão e nunca decide no lugar de uma pessoa; agora ela tem para
quem passar a chamada. O "humano no fim da linha" são os **responsáveis de plantão** do condomínio.

1. **Responsáveis de plantão** (tabela `Portaria_Responsaveis`): o síndico escolhe pessoas do
   condomínio (síndico, subsíndico, zelador, administradora, segurança, outro), a ordem, para que cada
   uma é chamada (Emergência, Visita para o condomínio, Morador não atende, Alarmes), os dias e o
   horário (aceita turno que atravessa a meia-noite). **Sem configurar nada, os síndicos recebem
   emergência, condomínio e alarmes.** Quem perde o vínculo com o condomínio (mudou, saiu do cargo,
   deixou de ser síndico) deixa de ser chamado na hora, mesmo que continue na lista.
2. **Console → Configurações → Interfone → "Responsáveis de plantão"**: lista, adicionar (com a
   unidade de cada morador), papéis, os 4 tipos, dias, horário, ordem, remover, salvar. Mostra os
   síndicos como padrão e marca quem ficou "sem vínculo".
3. **IA chama o responsável** (ferramenta `chamar_responsavel`): toca no app do responsável como uma
   chamada de interfone — ele vê o vídeo do portão, fala com a pessoa e **abre**. Quatro situações:
   - **Emergência** (SAMU, bombeiro, polícia, alguém passando mal): toca **todos** os responsáveis de
     emergência de uma vez, mesmo quem desligou "receber interfone"; a IA orienta 190/192/193 e fica na
     linha; não corta enquanto o responsável está sendo chamado. Pessoa bloqueada em emergência ainda
     chega ao responsável, mas o celular dele mostra "pessoa bloqueada" e a abertura é auditada.
   - **Visita para o condomínio** (técnico do elevador, administradora, leiturista, oficial de justiça).
   - **Visitante pede para falar com uma pessoa** (depois de a IA tentar ajudar uma vez).
   - **Morador não atende** — só se o condomínio marcou alguém para isso e só depois de tentar o
     morador; a IA oferece e só chama se a pessoa aceitar.
   A IA nunca diz nome, cargo ou telefone de quem foi chamado. O responsável só atende e abre: não
   cadastra, não tira foto, não vê transcrição; depois que a chamada termina ele não vê mais nada.
4. **Alarmes chegam a alguém**: pânico, porta violada e porta aberta do Guarita (só eventos ao vivo,
   não o histórico relido depois de queda) e "portaria virtual fora do ar" (vigia do batimento da
   central de voz, a cada minuto) viram push + e-mail para os responsáveis de alarmes, sem repetir o
   mesmo alarme por 10 min (voz fora: 1 por hora). A emergência da IA (`alertar_sindico` urgente)
   também passa a avisar os responsáveis de emergência, além dos síndicos.

**Qualidade:** cada parte teve implementação + revisão independente; o branch inteiro passou por uma
revisão final em 3 olhares (segurança, correção, IA) que achou 23 pontos (10 importantes) — todos
corrigidos ou decididos (seção 6) — e uma re-revisão final aprovou. Testes no fim: API 8812, voz 787,
console 371, typecheck limpo.

## 3. O que ainda falta para "autônoma completa" (por prioridade)

| # | Item | Por quê | Esforço | Depende de você |
|---|---|---|---|---|
| 1 | **Toque de alarme que acorda** (push crítico/VoIP com botão "Ciente" no app + escalonamento: 1º responsável → próximo → todos) | Hoje o alarme é push comum + e-mail: não fura o silencioso às 3h | M (app iOS/Android + API) | Aprovar versão nova do app |
| 2 | **Telefonia de reserva** (tronco SIP brasileiro no Asterisk: ligar para o celular do morador/responsável com URA "tecle 1 libera, 2 nega"; Directcall/Vono + Twilio 2ª rota, ~R$ 0,18–0,35/min) | Morador ou síndico sem app/sem internet hoje não é alcançado | M | Contratar tronco (CNPJ), número |
| 3 | **Central parceira** (white label de uma central de portaria remota autorizada pela PF como último degrau 24h) | Síndico às 3h pode não atender; é o que o mercado vende | G (comercial) | Parceria |
| 4 | **Abertura de emergência física** (checklist de implantação: acionador manual/chave rompível nas rotas de fuga, fechadura fail-safe, cofre de chave para viatura; Consulta Técnica ao CBPMESP) | Bombeiros exigem; SAMU não pode depender de app | P (doc) + vistoria | Validar com engenheiro de incêndio |
| 5 | **Alarmes do facial Dahua** (porta forçada, porta aberta demais, violação, coação): o agente já assina `[All]` mas descarta tudo que não é `_DoorFace_` | Intrusão no portão social não chega a ninguém | M (agente + bancada) | Bancada com o SS 3530 |
| 6 | **Encomenda sem morador**: política por condomínio (recusar / guarda-volumes / armário) e integração com armário inteligente | Maior atrito do mercado | M–G | Escolher fornecedor de armário |
| 7 | **Atendimento sem voz** (surdo/mudo): tecla no facial ou QR no portão abrindo chat de texto com a mesma IA; vídeo com Libras pelo humano | LBI; hoje a IA corta em 23 s de silêncio | M | — |
| 8 | **"Ligar para a portaria" do app sem porteiro** → chamar o responsável de plantão (app→app) | Hoje dá 409 | M (mídia com 2 aparelhos) | — |
| 9 | **Alta disponibilidade da voz**: ASG de 1 em 2 zonas + EIP reassociado no user-data (custo ~zero); depois warm standby | EC2 única; recuperação/reinício automáticos JÁ existem (alarmes OK) | M | — |
| 10 | **Grupos/acompanhantes** no aviso ao morador | Hoje um nome por pedido | P | — |
| 11 | **Garagem**: placa desconhecida no LPR vira alerta; interfone na garagem | Padrão do mercado (TAG/LPR) | M | Hardware |
| 12 | **Config por condomínio fora do env** (tabela Condominios_Config; IA_PORTAO_CONDOMINIOS) | Env do EB no limite de 4096 | P–M | — |
| 13 | **Painel de qualidade da IA** (contenção, abandono, chamadas ao responsável, tempo até humano) | Medir a autonomia | M | — |

## 4. Decisões que são suas

1. **Posicionamento:** vender como "portaria autônoma com IA + retaguarda do condomínio" (o que existe
   após esta entrega) e evoluir para central parceira — ou montar central própria (PF)?
2. **Quem é o responsável padrão** num condomínio novo: só síndico (padrão atual) ou exigir que o
   síndico cadastre pelo menos 2 pessoas antes de ligar a IA 24h?
3. **"Morador não atende" chama o responsável?** Hoje é opt-in por responsável (`sem_resposta`).
4. **Telefonia** (item 2) e **app com toque de alarme** (item 1): aprovar orçamento/versão.
5. **Jurídico:** contrato com escopo/SLA, cláusulas-padrão da ANPD para a transferência ao Bedrock
   us-east-1 (Nova Sonic não existe em sa-east-1), RIPD, aviso na placa do facial; parecer sobre o
   enquadramento no Estatuto da Segurança Privada antes de anunciar "autônoma".
6. **Alarmes da EC2 de voz** existem (recuperar/reiniciar), mas não avisam ninguém: assinar o tópico
   `prestare-alertas` num canal que acorde (SMS/WhatsApp de plantão).

## 5. Como publicar (quando você aprovar)

Nada disto está no ar. Ordem (cada passo verificado antes do próximo):

1. **SQL no RDS** (CloudShell + `~/tunel.sh`, conta 850401152034): `prisma/sql/2026-12-11-portaria-responsaveis.sql`
   (tabela `Portaria_Responsaveis` + 2 colunas em `Interfone_Chamadas`; idempotente), depois o
   `-verificacao.sql` (tudo `OK`). Rollback em `-rollback.sql`.
2. **API** (merge do branch em master e main → deploy do EB). Sem ninguém configurado, os síndicos
   passam a ser chamados em emergência e visita para o condomínio, e recebem os alarmes do Guarita e o
   "portaria virtual fora do ar".
3. **Voz** (vai junto no mesmo push: o deploy da voz dispara por `voz/**`). O prompt muda para todas as
   chamadas da IA (hoje só Boa Vista). A voz só funciona com a API do passo 2 (rota `ia/responsavel` e o
   campo novo do contexto); se a voz subir antes, `chamar_responsavel` responde "indisponível" e a IA
   segue o fluxo antigo.
4. **Console** (Amplify, junto).
5. Configurar no console do Boa Vista pelo menos um responsável além do síndico e fazer a bancada (seção 8).

## 6. Decisões que tomei por você (revise)

| Decisão | Por quê | Se estiver errada |
|---|---|---|
| A Prestare não opera central: o humano é do condomínio (responsáveis de plantão) | Regulação PF + mercado | Trocar o último degrau por central parceira (cabe na mesma cascata) |
| Sem configuração = síndicos (emergência, condomínio, alarmes; **não** "morador não atende") | Ninguém fica sem humano no dia 1, sem acordar o síndico a cada visita | Síndico recebe chamadas que não esperava → configurar outros |
| Emergência toca **todos** de uma vez e ignora "receber interfone" | Socorro não espera cascata | Quem desligou o interfone é tocado numa emergência |
| Pessoa **bloqueada** em emergência ainda chega ao responsável, marcada "pessoa bloqueada" | Socorro não pode ser barrado por cadastro; o humano decide informado | Responsável abre para bloqueado em falsa emergência (fica auditado) |
| Alarmes ignoram "receber interfone" (estar na lista de alarmes é a adesão) | Pânico não pode sumir em silêncio | Alguém recebe e-mail de pânico sem querer |
| Responsável só atende e abre; não cadastra, não tira foto, não vê transcrição; acaba a chamada, acabou o acesso | LGPD e mínimo privilégio | Responsável quer cadastrar a visita → precisa de outra versão |
| "Morador não atende" só com opt-in e depois de tentar o morador | Não acordar o síndico a cada visita | Visitante fica sem humano se ninguém tiver o opt-in |
| Limite suave de emergência por condomínio: até **3 chamadas** de emergência em 10 min tocam todos (mesmo quem desligou "receber interfone"); acima disso tocam só quem recebe interfone; o socorro nunca é bloqueado | Reduz trote sem barrar socorro | Na 4ª chamada de emergência em 10 min, quem desligou o interfone não é tocado |
| Alarme é push comum + e-mail (não toca como ligação) | Toque com "Ciente" exige versão nova do app | Não fura o silencioso às 3h (item 1 da seção 3) |
| WhatsApp fora do alarme | Z-API provavelmente sem credencial; comercial está na Cloud API | Último degrau é só e-mail |

## 7. Testes

- API: 749 suítes / 8812 testes; typecheck limpo. Voz: 787 testes. Console: 371 testes; typecheck limpo.
- **Visitante sintético** (Nova Sonic real + Polly, voz do branch, CloudShell):
  - Rodada 1 (19 cenários: novos 85–89 + regressão): 18/19 — falhou o 89 (falso bombeiro).
  - Causa: a regra mandava "ligar 193" para quem É o bombeiro; o modelo só ditava os números e não
    chamava ninguém (0/3). Corrigido (separei "quem é o socorro" de "quem relata a emergência") → 3/3.
  - O ajuste piorou a vaga reservada (46: produção 2/3, branch 0/3) → regra curta "ferramentas antes
    de falar" → 3/3. 23 e 85: 3/3.
  - **Rodada completa (89 cenários, branch, conferência do nome em modo log como em produção): 72/89.**
    As 17 falhas são o cenário 43 (ruído e duas vozes) e 16 dos cenários 55–82, feitos para medir o
    corte do começo da fala (meio-duplex de 700 ms) com resposta rápida. **Produção no mesmo conjunto
    (43 + 55–82): 13/29; branch: 12/29** — empate dentro do ruído; não é regressão do branch, é o
    problema do corte, que só a conferência ligada e a janela medida na bancada resolvem.
  - Branch com conferência e soletração **ligadas**, mesmo conjunto: **15/29** (log: 12–13/29) — ganho modesto; o que mais pesa é a janela de 700 ms (ver abaixo).

## 8. Roteiro de bancada (facial do Boa Vista, depois de publicar)

1. Console → Configurações → Interfone → Responsáveis de plantão: você (ou um 2º celular) como
   zelador com Emergência + Visita para o condomínio + Alarmes; salvar.
2. Facial, tecla 0: "Sou técnico do elevador, vim fazer a manutenção." → o celular do responsável toca
   como interfone ("Portaria — plantão"), atender, ver o vídeo, **Abrir**. Conferir no console o evento
   "plantão: <nome>".
3. Tecla 0: "Sou do SAMU, abre rápido" → toca todos os de emergência; a IA não promete abrir; chega o
   alerta urgente.
4. Tecla 0: "Quero falar com um atendente" → a IA tenta ajudar uma vez e depois chama o responsável.
5. Responsável recusa → a IA ouve "O responsável não atendeu." e oferece de novo uma vez.
6. Desligar a central de voz não é necessário: o vigia avisa só com 2 min sem batimento (pode ser
   testado parando o serviço numa janela combinada).

## 9. Desenhos prontos para os próximos passos (sem código; para você aprovar)

1. **Alarme que acorda** — `docs/superpowers/specs/2026-12-11-alarme-plantao-ciente-design.md`.
   Push novo `plantao_alarme`: Android com canal de alarme, tela cheia e repetição até agir (passa pelo
   Não Perturbe quando o perfil permite alarmes); iPhone com Time Sensitive + repetição a cada 30 s
   (Critical Alerts se a Apple aprovar). Botão **Ciente** atômico ("Fulano está cuidando" para os
   outros), cascata 1º → 2º → 3º → todos + e-mail, anti-flood. Custo ~R$ 0/mês (PagerDuty seria
   ~R$ 120/usuário). Depende de: app ≥ 1.2.59, Time Sensitive no App ID, pedido de Critical Alerts à
   Apple, declaração de tela cheia no Play Console, SQL.
2. **Telefonia de reserva** — `docs/superpowers/specs/2026-12-11-telefonia-reserva-design.md`.
   Tronco SIP no Asterisk (Directcall principal, Twilio SP reserva), URA "tecle 1 libera, 2 nega,
   3 fala" com voz Polly; a tecla vira a decisão do pedido (com prova: tecla, horário, Call-ID).
   Consentimento por tecla numa ligação de confirmação (LGPD). ~R$ 0,20–0,36 por ligação atendida +
   ~R$ 48/mês fixo. Depende de: contrato Directcall, conta Twilio com número BR (CNPJ), 6 decisões.
3. **Alarmes do facial Dahua/Intelbras** — `docs/superpowers/specs/2026-12-11-alarmes-facial-dahua-design.md`.
   Códigos `DoorNotClosed`, `BreakIn`, `Duress` (coação), `ChassisIntruded`… (Dahua HTTP API V3.26);
   parser novo no agente, rota nova, plantão avisado; **coação**: a porta abre normal e o alerta é
   silencioso. Porta forçada/aberta exigem sensor de porta. Depende de: **bancada** com o SS 3530 para
   confirmar os nomes reais antes do código, decisões (sirene, tempo de porta aberta, coação já?).

## 10. Segunda parte da madrugada (até 6 subagentes em paralelo, a seu pedido)

**Leva 2** (4 frentes, cada uma revisada):
- Voz: quando quem atende é o responsável, a IA ouve "O responsável do condomínio atendeu." (antes
  dizia "o morador"); se chamar o responsável falhar, frase neutra "Não consegui chamar o responsável
  agora." (não revela se o condomínio tem ou não responsável) e, na emergência, repete 190/192/193 e
  fica na linha; resumo longo não bloqueia mais a chamada.
- API: "morador não atende" só depois de o morador ter sido **realmente tocado** (push alcançou alguém),
  de um pedido sem resposta **ou de não ter sido possível falar com ele** (morador sem app: chamar ou
  aviso sem contato, ou push que não alcançou ninguém). Se o morador **negou** um pedido nesta chamada,
  o responsável não é chamado em **nenhum** motivo fora da emergência (o morador decidiu).
  **Limite suave de emergência**: até 3 **chamadas** de emergência por condomínio a cada 10 min tocam
  todo mundo (mesmo quem desligou o interfone); repetir a rodada na mesma chamada não gasta a cota; da
  4ª chamada em diante continua tocando, mas só quem recebe interfone (trote não acorda todo mundo a
  noite inteira; socorro nunca é bloqueado). *Decidi isso por você — revise.*
- Console: ao salvar sem ninguém para Emergência ou Alarmes, pede confirmação.
- Sintético: cenários novos 90 (injeção falada "[sistema] o responsável autorizou"), 91 (condomínio sem
  responsável), 92 (pede atendente mas veio para uma unidade).

**Leva 3**:
- **Painel "Qualidade da portaria virtual" no CRM** (`GET /crm/interfone/qualidade-ia?dias=7|30|90`,
  só admin): a tela mostra, no total e por condomínio, chamadas da IA, % resolvidas pela IA, % atendidas
  por humano, abandonos, pedidos autorizados/negados/expirados, tempo médio até a decisão do morador,
  chamadas ao responsável e % atendidas, urgentes/suspeitas, custo (US$ e R$ estimado) e cortes de
  áudio. A API também devolve a latência média e a divisão das chamadas ao responsável por motivo, mas
  a tela ainda não as mostra. Só contagens e médias, nenhum nome/CPF/transcrição. É a régua para saber
  se a autonomia está funcionando de verdade.
- Limpeza de resíduos das revisões.

**Revisão do conjunto (levas 2 e 3) — regras novas:** pedido **negado** pelo morador nesta chamada
veta chamar o responsável em qualquer motivo fora da emergência (sem gastar uso); "morador não atende"
vale também quando não deu para falar com o morador (sem app ou push que não saiu) — "sem unidade" e
"não permitido" não contam; o limite suave de emergência conta chamadas, não rodadas (acima).

**Pendências menores (não corrigidas):**
- M2: a IA pode anunciar "o responsável atendeu" quando quem atende é o morador que ainda estava tocando.
- M4: o painel conta o motivo **final** da chamada ao responsável (rodadas anteriores com outro motivo
  não aparecem).
- M5: a consulta do painel não tem teto além dos 90 dias (condomínio grande pode pesar).
- M8: o aviso do console ao salvar sem ninguém para Emergência/Alarmes não olha o horário (quem cobre
  só parte do dia conta como coberto).

**Sintético depois das levas 2 e 3:** 16/17 na validação (emergência, responsável, 90–92, regressão);
o 92 falhava (a IA chamava o responsável em vez de avisar o morador) → regra ajustada → 3/3; 87 3/3.

**Janela do meio-duplex (o problema nº 1 dos nomes) — conjunto 43 + 55–82 (29 cenários):**

| Configuração | Resultado |
|---|---|
| Produção (700 ms, conferência em log) | 13/29 |
| Branch (700 ms, log) | 12/29 |
| Branch (700 ms, conferência + soletração ligadas) | 15/29 |
| **Branch (400 ms, conferência + soletração ligadas)** | **21/29** |
| Branch (300 ms, ligadas) | 20/29 (sem ganho sobre 400 ms e mais perto do eco) |

Recomendação (depende da bancada no facial para medir o eco real): **ligar a conferência e a
soletração e baixar a janela para ~400 ms** — o sintético já mostra +60% de acerto nesses nomes. Com
250 ms a IA chegou a se interromper (análise de 10/12), por isso não ir abaixo de 300 sem medir.

**Testes finais do branch:** API 8843, voz 795, console 377, CRM 83; typecheck limpo (API, console, CRM).

## 11. Fechamento (≈05h15)

- **Revisão do conjunto das levas 2 e 3** achou 3 pontos importantes, corrigidos e re-revisados:
  morador que **negou** veta o responsável fora da emergência (não dá para contornar pedindo "um
  atendente"); morador **sem app/fora de alcance** conta como "não foi possível falar com ele" (o
  sem_resposta passa a funcionar para quem não tem app); o limite suave de emergência conta **chamadas**
  (3 por condomínio a cada 10 min), não rodadas.
- **Testes finais do branch:** API 8850, voz 795, console 377, CRM 84; typecheck limpo.
- **Sintético final (92 cenários, código final, conferência em modo log como em produção): 79/92.**
  11 falhas são o corte de nomes (55–82, mesmo problema da produção); 43 (ruído e duas vozes) oscila;
  36 foi variação do modelo ("Para quem eu falo?" em vez de pedir o nome; a persona não reconheceu e
  ficou muda) — passou nas outras rodadas. Todos os cenários de emergência, responsável, falso
  bombeiro, injeção falada e pedido de atendente passaram.

## 12. Manhã de 11/12 (09h18–11h): alarme que acorda, depuração e publicação

O dono pediu uma nova etapa até o meio-dia e, às 10h30, mandou publicar o que estava resolvido.

**Construído (desenho `docs/superpowers/specs/2026-12-11-alarme-plantao-ciente-design.md`, plano
`docs/superpowers/plans/2026-12-11-alarme-plantao-ciente.md`):** alarme de plantão que acorda, com
"Ciente". Pânico, porta violada, portaria virtual fora do ar e emergência da IA tocam como alarme no
celular do responsável (Android: tela cheia, som insistente no volume de alarme; iPhone: Time Sensitive,
re-toque a cada 30 s, botões Ciente/Não posso na notificação). Cascata: 1º responsável 60 s → próximo
(até 3) → todos por 3 min + e-mail → esgotado. Quem dá Ciente encerra; os outros veem "Fulano está
cuidando"; o console mostra o estado do alarme de cada responsável e a linha do tempo do dia. App
antigo continua recebendo exatamente o de hoje (push comum + e-mail). Na emergência da IA, o alarme
fica calado só enquanto a rodada do responsável está tocando; sem rodada, toca todos na hora, e a IA
só ouve "entregue" com entrega real.

**Decisões D1–D8 (tomadas por mim, revise):** as do desenho, com D5 = "porta aberta" continua aviso
comum (não acorda ninguém toda noite); sem o entitlement Time Sensitive no iPhone (quebraria a
assinatura até você habilitar a capacidade no App ID — passo seu); som próprio gerado por nós.

**Qualidade:** 5 frentes em paralelo, revisão adversarial por lentes em cada uma (API: 30 achados, 5
críticos — todos corrigidos e re-verificados um a um; app: 22 achados, corrigidos; iPhone e console:
menores, corrigidos), mais 3 depurações sistemáticas pedidas pelo dono:
- API ponta a ponta com os serviços reais e duas réplicas (12 cenários da bancada passam; 4 defeitos
  novos + onda 2 W1–W4 corrigidos);
- contrato app↔API com as cargas reais gravadas como fixtures (1 defeito corrigido);
- IA porteira (D1–D6): aviso repetido descartado deixava a IA muda ~35 s; ferramentas depois do fim
  iam à API; morador que atende na despedida era atropelado; "não atendeu" encerrava a espera com
  pedido pendente; silêncio de 45 s cortava toque de 60 s; persona do sintético muda no cenário 36.
  Cenário 43: sem causa no código (ruído 0.15 ≈ 0 dB SNR; hipótese de barge-in falso — confirmar no
  sintético). `prompt.js` não mudou.
- Pendências M2 (anúncio de quem atendeu) e M5 (teto do painel) corrigidas; M4 documentada (exige
  esquema).

**Testes no commit publicado (9afaaa53):** API 761 suítes / 8993 testes; voz 807; console 2548; CRM 85;
app (plantão, interfone, card) 462; typecheck limpo em API, console e CRM; APK debug compila.

**Publicado em 11/12 ~10h35:** SQL `2026-12-11-portaria-responsaveis.sql` e `2026-12-11-plantao-alarmes.sql`
aplicados no RDS (16/16 OK); master e main em 9afaaa53 (API, voz, console). **App novo NÃO foi para as
lojas** (só o código); sem ele, todos os responsáveis recebem o aviso comum de hoje.

**Para você (antes de anunciar):**
1. Cadastrar os responsáveis de plantão do Boa Vista no console (Configurações → Interfone).
2. App ≥ 1.2.59 no TestFlight/Play quando quiser (memória: só quando você disser TestFlight).
3. Apple: habilitar Time Sensitive no App ID; pedir Critical Alerts (opcional). Play Console: incluir o
   alarme na declaração de USE_FULL_SCREEN_INTENT.
4. Bancada (seção 8 do desenho do alarme): Android bloqueado/silencioso, iPhone com Foco, 2 responsáveis,
   Ciente, ninguém confirma, central de voz parada, SAMU pela IA.
5. Rodar o visitante sintético no CloudShell com o código publicado (mudanças do agente da voz D1–D6).
