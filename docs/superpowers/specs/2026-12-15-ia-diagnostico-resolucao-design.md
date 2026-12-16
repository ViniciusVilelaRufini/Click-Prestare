# IA que entende e resolve o problema — fichas de diagnóstico

- **Data:** 15/12/2026
- **Status:** design para aprovação do dono
- **Base:** IA de suporte do "Pedir ajuda" (Bedrock, RAG, `apps/api/src/app/suporte-ia/`), passo a passo na tela
  (84 roteiros, publicado em 76701039), catálogo de ações de suporte (`apps/api/src/app/suporte/suporte-catalogo.ts`)
  e o banco de ideias `2026-12-15-roteiros-diagnostico-ideias.md` (23 problemas).

## 1. Intenção

Hoje a IA do "Pedir ajuda" **ensina** (passo a passo na tela, base de conhecimento) e lê o estado técnico da
portaria. O dono quer que ela **entenda o problema real e conserte**: "às vezes a foto do morador não está boa e o
porteiro não sabe — a IA tem que indicar isso, e às vezes pode resolver também". Não só o facial: os problemas do dia
a dia do sistema web, para **porteiro e síndico**.

E quer as duas formas de agir:
- **quando alguém pede** — no chat "Pedir ajuda" ou num chamado aberto (inclusive o automático de facial offline);
- **sem ninguém pedir** — avisar na hora (ex.: foto ruim no momento em que é tirada) e manter uma lista do que está
  errado no condomínio antes de alguém reclamar.

Por quê: suporte humano não escala com muitos condomínios, o porteiro não tem como saber o que está errado por trás
da tela, e um problema que a IA conserta na hora não vira chamado.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- A IA identifica de quem/de quê é o problema (pessoa, visita, PIN, encomenda, aparelho, login), roda a
  verificação completa daquele assunto e explica em português simples o que achou.
- Para cada achado, oferece a **correção que resolve de verdade**, e executa conforme a regra de autonomia.
- Avisos proativos: foto conferida na hora; painel "Saúde do condomínio"; chamado automático já chega diagnosticado.
- Toda execução fica registrada (o que verificou, o que achou, o que corrigiu, se resolveu) — base da retroalimentação.

**Não-objetivos (agora)**
- A IA mudar roteiros, prompt ou regras sozinha a partir do histórico (a retroalimentação gera números e sugestões;
  quem muda é a Prestare).
- Diagnóstico de financeiro, assembleias, comunicados, reservas (sem problemas técnicos recorrentes; o passo a passo
  e a base já cobrem o "como faz").
- Abrir porta, apagar cadastro, revogar biometria, desativar pessoa.

**Anti-objetivos (seria fracasso mesmo funcionando)**
- A IA "consertar" algo que piora a segurança: liberar quem não devia entrar, abrir porta, reativar quem foi
  bloqueado de propósito.
- Mandar mensagem a morador/visitante sem uma pessoa da portaria ou o síndico ter confirmado.
- Expor dado pessoal além do necessário (CPF, telefone, e-mail completos; foto nunca vai para o modelo).
- Diagnóstico que diz "está tudo certo" quando não verificou (cada verificação diz se rodou, falhou ou não se aplica).

## 3. Abordagens consideradas

| | Como é | Prós | Contras |
|---|---|---|---|
| A | Ferramentas soltas: ~15 consultas pequenas e algumas ações; a IA monta a investigação | cobre o imprevisto | investigação diferente a cada vez, mais erro, difícil medir/retroalimentar |
| B | Um roteiro fixo por problema (os 23 da lista) | sempre igual, fácil medir | cobre só a lista; problema novo = código novo |
| **C (escolhida)** | **~7 fichas por assunto**: cada ficha confere tudo daquele assunto de forma fixa e devolve achados + correções; a IA escolhe as fichas pela conversa, explica e aplica | cobre os 23 e muitos outros com poucas peças; determinístico e registrado | cada ficha é grande; exige boa identificação do alvo |

O dono escolheu C em 15/12 com a condição: **"ela tem que ser capaz de arrumar o problema"** — ficha sem correção
real é incompleta.

## 4. Desenho

### 4.1 Peças

1. **Motor de diagnóstico** (API, módulo novo `diagnostico/`): registra as fichas, roda uma ficha para um alvo,
   guarda a execução e emite as correções.
2. **Fichas** (uma classe por assunto). Contrato:
   - entrada: condomínio (sempre o da conversa/chamado), alvo (ex.: `{tipo:'morador', id}`), quem pediu
     (porteiro/síndico/sistema);
   - saída: `verificacoes[]` (nome, `ok | problema | alerta | nao_se_aplica | nao_verificado`, texto simples, detalhe
     técnico curto), `achados[]` (os problemas, em ordem de provável causa) e `correcoes[]`.
   - Uma ficha nunca lança: verificação que falhou vira `nao_verificado` com o motivo.
3. **Correções**: cada uma tem `id` (emitido pela execução, válido ~15 min, preso àquele alvo), título simples,
   **autonomia** e o executor (método de serviço existente ou novo). A IA não inventa ação: só executa `id`s que a
   ficha emitiu.
4. **Ferramentas novas da IA** (além de `estado_portaria`, `iniciar_guia`, `chamar_atendente`):
   - `buscar(texto, tipo?)` — acha pessoa/visita/encomenda/aparelho no condomínio pelo que o porteiro disse
     (nome, unidade, PIN, placa). Até 5 candidatos (nome, tipo, unidade). Mais de um: a IA pergunta qual.
   - `diagnosticar(ficha, alvo)` — roda a ficha e devolve o resumo (sem foto, sem CPF/telefone/e-mail completos).
   - `corrigir(id_correcao)` — aplica conforme a autonomia (abaixo).
5. **Chat**: mensagem nova do tipo `diagnostico` no console e no CRM — lista curta do que foi verificado (✓/✗) e,
   quando há correção que precisa de confirmação, um **botão** ("Pedir foto nova à Ana pelo app"). O botão chama a
   API com a identidade de quem clicou; a API confere permissão e executa.
6. **Proativo**: conferência da foto na hora, painel "Saúde do condomínio", varredura periódica e chamados
   automáticos diagnosticados (4.5).
7. **Registro**: tabela de execuções (4.6).

### 4.2 Regra de autonomia (no código, não no prompt)

| Autonomia | Quando | Exemplos |
|---|---|---|
| **sozinha** | só reenvia/ressincroniza o que já está decidido; não muda dado de cadastro; não chega a ninguém de fora; reversível | regravar rosto/PIN no facial (`syncMorador`, `syncVisitante`, `syncPessoa`, `syncPrestadorServico`), conferir e corrigir aparelho (`conferencia.corrigir`), acertar relógio, atualizar agente |
| **confirmar** (botão no chat) | chega a morador/visitante (push, e-mail, WhatsApp), muda cadastro/estado, ou tira um aparelho do ar | pedir foto nova ao morador, enviar link de definir senha, reenviar aviso de encomenda, push de teste no celular do morador, reiniciar facial/agente, destravar login de porteiro |
| **guia** | precisa da pessoa na tela (foto no balcão, corrigir unidade) | inicia o passo a passo correspondente (os 84 roteiros) |
| **nunca → escalar** | segurança ou físico | abrir porta, apagar, revogar biometria, desbloquear quem foi bloqueado, reativar desativado; relé/fechadura/energia/rede |

Permissão é a do humano: correção "confirmar" de síndico (ex.: destravar login de porteiro) não aparece como botão
para o porteiro; a IA diz que é com o síndico. Correção "sozinha" só roda quando a conversa é do condomínio do alvo.
Toda correção grava auditoria (`SUPORTE_IA`, com quem pediu/confirmou).

### 4.3 As fichas

Cada linha: o que verifica → correção (autonomia). O inventário de 15/12 (arquivos e métodos) está na seção 7.

**F1 — Pessoa e acesso pelo facial** (morador, dependente, funcionário-morador, visitante, prestador, pessoa)
- cadastro ativo, unidade vinculada, tipo; menor de 18 com/sem termo do responsável
- consentimento de biometria (morador: último `Consentimentos` biometria; terceiro: `Consentimentos_Terceiros`);
  `revogado_pelo_operador`
- **foto: existe? qualidade** (Rekognition `avaliarRosto`, motivos sem_rosto/mais_de_um/rosto_pequeno/
  fora_do_centro/de_lado/escuro/borrado) — reaproveita `foto-rosto.ts`, bytes por `StorageService.lerArquivoBytes`
- `face_sync_status/error` e, por aparelho, se o rosto deveria estar lá (regra do terminal: categoria e horário;
  visita: janela/dias/validade; prestador: dias da semana)
- rosto presente no aparelho (só onde há listagem — Dahua — e só sob demanda: lista daquele aparelho)
- últimas tentativas (24 h) nos aparelhos: liberado × negado com motivo (baixa confiança, sem visita, bloqueado) ×
  "não identificado" no horário em que a pessoa diz ter tentado
- aparelho online e agente online
- **correções:** regravar rosto (sozinha) · pedir foto nova ao morador pelo app (confirmar, **novo**) · tirar foto no
  balcão (guia: `cadastrar-foto-facial-morador`, `cadastrar-foto-facial-funcionario` etc.) · lembrar o morador de
  aceitar a biometria no app (confirmar, **novo**) · visita vencida: renovar (guia `nova-visita-visitante`) ·
  aparelho/agente fora → F4 · baixa confiança recorrente com foto boa → escalar (ajuste de `confianca_minima`)

**F2 — Convite, PIN e QR**
- visita: liberada? janela/dias, saída já registrada, PIN ainda existe (`codigo_acesso`), `validarCodigo`
- PIN gravado em cada facial (`Facial_Credenciais`: gravada/erro/conflito; `ids_alheios`), capacidade do terminal
  (`cap.senha`, `qr_no_facial`), versão do agente com `credencial_facial`
- convite: estado (aguardando/preenchido/confirmado/recusado), `expira_em`
- **correções:** regravar PIN/QR no facial (sozinha) · PIN em conflito com usuário do instalador → escalar ·
  visita vencida → guia nova visita · link do passe: mostrar de novo ao porteiro (`linkVisita`, sozinha — só leitura
  do link vivo)

**F3 — Conta do app e avisos** (morador; funcionário do app)
- tem conta, já usou o app (`jaAcessouApp`), e-mail e data de nascimento, menor sem acesso, condomínio ativo/em análise
- falhas de login recentes (`audit_logs LOGIN_FALHA`), redefinições recentes (`Redefinicoes_Senha`)
- celulares com aviso registrado (`Users_Devices`, plataforma, versão do interfone/card), preferências de aviso
  (`notif_*`, `interfone_receber`)
- **correções:** enviar link para definir senha (confirmar; `sendCredentials` só no modo **link** — o modo que troca
  a senha fica de fora) · push de teste no celular do morador (confirmar, **novo**: `diagnosticarPush` hoje só para o
  próprio usuário) · morador sem celular registrado → orientar (abrir o app e permitir avisos) · aviso desligado
  pelo morador → orientar (só ele religa)

**F4 — Aparelhos e agente**
- `SuporteService.estado`: agente online, versão, fila offline, atualização; por aparelho online, ouvinte,
  último erro, desvio do relógio; conferência facial × nuvem (Dahua)
- **correções:** atualizar agente (sozinha) · acertar relógio (sozinha) · conferir e corrigir cadastros (sozinha) ·
  reiniciar facial (confirmar) · reiniciar agente (confirmar) · PC desligado/sem internet → orientar porteiro ·
  sem energia/rede/relé → escalar
- O chamado automático de facial offline (≥ 10 min) passa a rodar F4 sozinho e anexar o resultado.

**F5 — Encomenda e delivery**
- encomenda: status, `notificado`/`notificado_em`, unidade certa, quem da unidade tem app e aviso de encomenda ligado
- delivery: status e linha do tempo (`DeliveryEventos`), autorização pendente há quanto tempo, quem foi avisado
- **correções:** reenviar aviso da encomenda (confirmar; `EncomendasService.notificar`) · unidade errada → guia
  `corrigir-unidade-encomenda` · ninguém da unidade tem app → orientar interfone · delivery parado → guia do
  detalhe/ações

**F6 — Interfone e portaria remota**
- moradores da unidade e quem pode tocar (`podemTocar`: app, VoIP, `interfone_receber`, versão), últimas chamadas da
  unidade (`Interfone_Chamadas`: resultado, motivo, quem tocou), pedidos de autorização (`Interfone_Pedidos`,
  autorização de visitante), porteiros online no console
- **correções:** push de teste (confirmar, mesmo da F3) · morador com app antigo/aviso desligado → orientar ·
  console sem som → orientar (clicar na tela) · ninguém responsável → avisar síndico (confirmar)

**F7 — Console e login de porteiro**
- porteiro ativo, turno, trava por tentativas (`login-trava`), falhas recentes, último acesso; erros e tela do
  console (contexto do "Pedir ajuda"), versão
- **correções:** destravar login (confirmar, **só síndico**, **novo**) · reativar porteiro → guia do síndico
  (`ativar-desativar-porteiro`) · esqueceu a senha → orientar o "Esqueci minha senha" · console travado → orientar
  recarregar; escalar com os erros

### 4.4 Na conversa

Exemplo (porteiro): "a Ana do 204 não está conseguindo entrar"
1. IA → `buscar("Ana 204")` → 1 candidata (Ana Souza, morador, A-204).
2. IA → `diagnosticar('pessoa', {morador: 812})` → foto `de_lado`; rosto gravado; 3 tentativas "não identificado"
   hoje no facial da entrada.
3. IA responde: "A foto da Ana está de lado, por isso o facial não reconhece. Dá para pedir uma foto nova pelo app
   ou tirar agora no balcão." + mensagem `diagnostico` com ✓/✗ e os botões **Pedir foto nova pelo app** e
   **Tirar a foto agora (passo a passo)**.
4. Rosto que só não chegou ao aparelho: a IA regrava sozinha e diz "Regravei a foto da Ana no facial da entrada;
   peça para ela tentar de novo em 1 minuto."

A IA pergunta antes de rodar quando o alvo é ambíguo; nunca roda ficha de outro condomínio. Quando nada explica o
problema, diz o que verificou e chama atendente com o diagnóstico anexado (a operadora vê no CRM).

**Privacidade (muda a regra atual do prompt):** a IA passa a poder citar **nome e unidade** da pessoa que está sendo
diagnosticada — o porteiro já vê isso no console. Continua proibido: CPF, telefone e e-mail completos (mascarados),
senha, e a foto (só o motivo vai para o modelo). Rekognition em sa-east-1, como já declarado.

### 4.5 Sem ninguém pedir

1. **Foto conferida na hora** (console): ao tirar/enviar foto em morador, visitante, prestador, funcionário e
   liberação rápida, a tela mostra o veredito ("Rosto de lado — peça para olhar para a câmera e tire de novo") sem
   bloquear o salvar. Endpoint de conferência que recebe a imagem e devolve só o motivo.
2. **Painel "Saúde do condomínio"** (console, porteiro e síndico; resumo no Dashboard): itens abertos por tipo —
   fotos ruins, rostos com erro/pendentes, aguardando aceite de biometria, moradores sem app, aparelhos fora/relógio
   desviado, PIN não gravado, encomendas sem aviso há mais de X h. Cada item tem **Resolver** (abre o chat com a IA
   já naquele alvo, ou aplica a correção "sozinha" direto).
3. **Varredura periódica** por condomínio (rodízio, fora do horário de pico): avalia fotos ainda não avaliadas (ou que
   mudaram), sync com erro, credenciais com erro. Guarda o resultado por foto (hash), para não pagar Rekognition duas
   vezes pela mesma imagem.
4. **Chamados automáticos** (facial offline e futuras categorias técnicas de ocorrência) rodam a ficha e anexam o
   diagnóstico; se a correção "sozinha" resolve, o chamado fecha com a nota.

### 4.6 Registro e retroalimentação

- Tabela de execuções: ficha, alvo, quem pediu (porteiro/síndico/sistema/IA), verificações e achados (JSON curto,
  sem dado pessoal além de ids), correções oferecidas/aplicadas e resultado, conversa/chamado, duração.
- "Resolveu?" (sim/não) no fim do diagnóstico no chat; e **voltou em 7 dias** (mesmo alvo, mesmo achado) conta como
  falha.
- CRM: placar por ficha e por correção (taxa de resolução, achado mais comum, verificação que nunca encontra nada,
  padrões por condomínio/aparelho). Mudança de comportamento continua sendo decisão humana.

### 4.7 Peças novas que o sistema ainda não tem (do inventário)

- **Pedir foto nova ao morador**: aviso no app (push) com o motivo, e estado "foto a refazer" no cadastro até chegar
  foto nova. O morador troca a foto em "Editar perfil" no app atual (ver 8.5).
- **Lembrete de aceite da biometria** (push).
- **Push de teste para outro usuário** a pedido do operador (hoje só o próprio).
- **Destravar login de porteiro** (apagar a trava `login-trava:<hash>`), só síndico.
- **Busca unificada** de alvo (pessoa/visita/encomenda/aparelho) por texto no condomínio.
- **Leitura consolidada** "por que esta pessoa não abre" e "por que este PIN não abre" (hoje as peças estão separadas).
- Registro de envio de push/e-mail **não** entra agora (o diagnóstico usa o que existe: aparelhos registrados,
  `notificado`, redefinições, audit). Fica como lacuna conhecida.

## 5. Restrições

- Nada atrasa o caminho do portão: fichas só leem fora do fluxo de liberação; correções usam os mesmos serviços e
  locks de hoje (`facial:conferir:{id}`, lock por pessoa no sync).
- Teto de resposta da IA hoje é 20 s: ficha que demora (lista do aparelho, Rekognition) roda com prazo próprio e
  devolve `nao_verificado` em vez de travar; a conferência do aparelho fica sob demanda.
- Custo: Rekognition ~US$ 0,001 por imagem; só avalia foto nova/alterada (hash).
- Correção só do condomínio da conversa; permissão de quem confirma conferida na API.
- Banco: tabelas novas (execuções, avaliação de foto, foto a refazer) entram por SQL manual no RDS antes do push
  (fluxo de sempre).
- Testes em produção: só leitura e correções "sozinha"/"confirmar" que não chegam a morador real; "pedir foto",
  push de teste e reinícios só com o dono.

## 6. Ordem de entrega (proposta)

1. Motor + F1 (pessoa/acesso, com foto) + F4 (aparelhos) + ferramentas `buscar/diagnosticar/corrigir` + mensagem
   `diagnostico` com botões + registro.
2. F2 (PIN/convite) + F5 (encomenda/delivery) + F7 (login porteiro, destravar).
3. F3 (conta do app, push de teste) + F6 (interfone) + pedir foto nova/lembrete de aceite.
4. Proativo: foto na hora, painel Saúde do condomínio, varredura, chamado automático diagnosticado.
5. Placar no CRM e "voltou em 7 dias".

## 7. Inventário que embasa o desenho (15/12, caminhos em `click-cond-web/`)

- Foto/sync por pessoa: colunas `foto_pessoa`, `face_sync_status` (synced/pending/error/revoked),
  `face_sync_error` em Moradores, Visitantes, Prestadores_servico, Pessoas; `classificarSync` (facial.service.ts).
- Sync idempotente: `syncMorador` / `syncVisitante` / `syncPessoa` / `syncPrestadorServico` (facial.service.ts);
  pendente sem agente, retry a cada 30 min (`tickSyncRetry`).
- Qualidade de foto: `apps/api/src/app/interfone/foto-rosto.ts` (`avaliarRosto`, `conferirFoto`,
  `DetectorRekognition`, sa-east-1, prazo 6 s).
- Eventos: `Acessos_Facial` (`evento` entrada/saida/negado; motivo no texto entre parênteses; "desconhecido"),
  `listAcessosPessoa`.
- Regras de terminal: `categoriasPermitidasNoDispositivo`; janela de visita `escolha-visita.util.ts`,
  `prestadorNoDiaAutorizado`.
- PIN: `Visitas/Visitantes.codigo_acesso`, `Facial_Credenciais`, `validarCodigo`, `credencialDoTerminal`,
  `linkVisita`.
- Aparelhos: `SuporteService.estado`, catálogo de 15 ações (`suporte-catalogo.ts`), `conferirDispositivo`,
  chamado offline em `handleDeviceStatusTransition`.
- App: `jaAcessouApp`, `sendCredentials` (modo link/senha), `Redefinicoes_Senha`, `Users_Devices`,
  `diagnosticarPush` (só o próprio), `notif_*`, `interfone_receber`.
- Encomendas: `notificado`/`notificado_em`, `EncomendasService.notificar`. Delivery: `DeliveryEventos`, status.
- Interfone: `Interfone_Chamadas`, `Interfone_Pedidos`, `podemTocar`, porteiros online.
- Login porteiro: `loginPortaria`, trava 8 falhas/10 min por 15 min (`login-trava`), `MSG_FUNCIONARIO_DESATIVADO`,
  `alterarLoginPortaria` (síndico).

## 8. Decisões tomadas na revisão (chamadas minhas — o dono pode mudar)

1. **Consentimento manda em tudo que é biometria.**
   - A varredura periódica e o painel avaliam pelo Rekognition só a foto de quem tem base: morador com aceite de
     biometria vigente, e terceiro com declaração aceita e maior de idade. Ficam fora quem revogou ou foi revogado,
     quem ainda não aceitou e menor sem termo do responsável. Essas pessoas aparecem no painel como "aguardando
     aceite", sem avaliar a foto.
   - A conferência na hora (4.5.1) roda no momento da coleta, com a pessoa presente. A imagem não é guardada, só o
     veredito.
   - "Regravar rosto" (sozinha) chama os `sync*` de sempre, que reavaliam o consentimento e não gravam sem base. A
     ficha nem oferece a correção quando a verificação de consentimento deu problema.
2. **A operadora da Prestare, no CRM, pode confirmar botões** da conversa que está atendendo, como já executa as
   ações do catálogo de suporte.
   - Auditoria com a identidade da operadora.
   - Vale só para o condomínio da conversa.
   - Correção "só síndico" (destravar login de porteiro) continua só do síndico ou da operadora; o porteiro nunca.
3. **Chamado automático não fecha por "achar" que resolveu.**
   - A ficha anexa o diagnóstico e o que tentou. Quem fecha é a regra que já existe: o aparelho volta online e o
     chamado vai para Solucionado.
   - Uma correção aplicada pede reverificação (ping/telemetria) após alguns minutos. O resultado entra na nota do
     chamado.
4. **Tempo de resposta.**
   - Turno que roda `diagnosticar` ou `corrigir` tem teto próprio maior (até ~45 s) e o console mostra
     "Verificando…".
   - Cada verificação lenta (Rekognition, lista do aparelho) tem prazo próprio e cai em `nao_verificado`.
   - Nada de fila assíncrona na primeira entrega.
5. **Foto nova pelo app: o app já permite.** A tela "Editar perfil" do app do morador troca `foto_pessoa`
   (`click-cond-app/lib/pages/shared/morador/edit_morador.dart`). O push "foto a refazer" orienta "abra o app >
   Perfil > Editar > foto" e não exige versão nova do app. O atalho direto para a tela fica para quando houver
   versão nova.

## 9. O que fica para quem constrói

Formato exato das tabelas, nomes de arquivos/classes, prazos por verificação, texto das mensagens (em pt-BR simples,
nome exato dos botões da tela), layout do painel e da mensagem `diagnostico` seguindo o tema Prestare Dark do console,
e quais verificações de cada ficha entram na primeira entrega, dentro da ordem da seção 6.
