# PIN digitado e QR do passe no próprio terminal facial — design

Data: 13/12/2026 · Pedido do dono: "pelo facial, você já consegue digitar o PIN e liberar o visitante" — e "as duas opções" (PIN digitado e QR mostrado na câmera), funcionando no Intelbras SS 3530 do Boa Vista e, plug-and-play como o resto, em outros faciais modernos (Hikvision, outros Intelbras/Dahua, Control iD).

## 1. Intenção e porquê

Hoje o visitante sem rosto no facial (recusou a biometria na portaria com IA, menor de idade, convite "sem facial", foto ruim) recebe um PIN de 6 dígitos com a instrução "Digite no leitor do portão" — mas num portão que só tem o terminal facial **ninguém valida esse PIN**: o PIN nunca vai ao aparelho, e o agente local descarta do evento tudo que não é rosto (levantamento de 13/12, seção 8). O PIN só funciona num leitor de QR/PIN separado (`qrcode_reader`) ou com um porteiro digitando no console. Na portaria autônoma isso deixa o visitante sem como entrar e torna mentirosa a fala da IA "se o morador autorizar, a entrada é só pelo PIN".

Sucesso: um visitante com visita válida chega a um portão que só tem o facial e entra **digitando o PIN** na tela do terminal ou **mostrando o QR do passe** para a câmera — inclusive sem internet no condomínio — com a mesma validade, horários, bloqueios e registro de entrada que o rosto tem hoje.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos**
- O1. PIN digitado no terminal facial abre a porta para a visita válida (SS 3530 primeiro; Dahua/Intelbras, Hikvision e Control iD pelo mesmo mecanismo).
- O2. QR do passe mostrado à câmera do terminal abre a porta (onde o modelo/firmware lê QR).
- O3. Plug-and-play: o condomínio não configura nada por fabricante; o sistema descobre o que cada terminal suporta e se adapta (o que gravar, que instrução mandar ao visitante).
- O4. Entrada registrada como hoje (evento, histórico, baixa da visita, saída, PIN apagado na saída quando a regra manda), com o método ("PIN no facial", "QR no facial").
- O5. Funciona offline: a decisão de abrir é do aparelho, com o que foi gravado nele.

**Não-objetivos (agora)**
- Verificação remota/online (o terminal perguntar à nuvem a cada leitura). Fica para uma fase 2 onde o fabricante documenta (Hikvision `remoteCheck`, Control iD modo online), porque exige internet no portão e muda o modelo de confiança.
- QR dinâmico (o P1 que muda a cada 30 s) validado pelo facial. O facial compara QR com cartões gravados localmente; um código que muda não cabe nisso sem a verificação remota.
- Cartão RFID físico para visitante.
- Senha mestra do aparelho (abre ignorando usuário, validade e horário: descartada).

**Anti-objetivos (falharia mesmo "funcionando")**
- Um PIN/QR que continua abrindo depois do fim da visita, da saída ou de um bloqueio.
- Apagar do terminal usuários que o instalador cadastrou à mão (IDs numéricos são comuns em cadastros manuais).
- Visitante recebendo uma instrução que o terminal do portão dele não aceita (ex.: "digite só o PIN" num aparelho que pede ID + senha).
- Abrir para a pessoa errada: um PIN/QR resolvendo para outra visita.

## 3. Restrições descobertas (com fonte)

| Fabricante | Senha por usuário | O que o visitante digita | QR | Usos limitados no aparelho |
|---|---|---|---|---|
| Intelbras SS 3530 / Dahua (API CGI) | `Password`, até 8 dígitos numéricos (manual SS 3530; Dahua HTTP API 3.26 §12.4.1) | **ID do usuário + senha** (manual: "é necessário que o usuário insira também a ID do usuário") | Tratado como **cartão local** (`AccessCard.cgi`, `CardNo`; fichas somam "cartões/QR codes"). No SS 3530 o manual marca o QR como "reservado para uso futuro" — **pode não ler no firmware atual** | `UserType=2` + `UseTime` (já usado no rosto) |
| Intelbras SS 3532/3540/3542 | igual | ID + senha | Sim (cartão/QR, até 5 por usuário) | igual |
| Hikvision MinMoe (ISAPI) | `UserInfo.password` | Depende do modo por usuário: `employeeNoAndPw` (ID + senha) ou `faceOrPw`/`cardOrfaceOrPw` (só a senha) | Só modelos "-QR"/com módulo; `QRCodeEnabled`; ligado a cartão | `maxOpenDoorTime` |
| Control iD iDFace | `password` (ID + senha) e objeto `pins` (**só o PIN**) | só o PIN (via `pins`) | Sim, pela câmera; `cards` (numérico) ou `qrcodes` (texto) | não documentado |

Outras restrições do sistema (levantamento de código):
- O PIN da visita (`codigo_acesso`) tem 6 dígitos (100000–999999) e é **único no banco inteiro** entre visitas abertas ou com término futuro (`gerarPinUnicoVisita`, `common/visita-passagem.util.ts`). Um PIN por pessoa ativo (`desativarOutrosCodigosVisita`).
- Os usuários que gravamos no aparelho têm ID `pessoa_N`/`visitante_N`/… (não digitável). A limpeza de "fantasmas" reconhece os nossos pelo regex de prefixo (`agent/src/drivers/comum/fantasmas.js`, `NOSSO_EXTERNAL_ID`).
- Visitante sem rosto hoje **não vai ao aparelho** (`syncPessoa`, `facial.service.ts` ~4525).
- O agente só repassa `{external_id, confidence, timestamp}`; Dahua ao vivo só lê `_DoorFace_`; Hikvision exige `employeeNo`; Control iD lê `access_logs` sem olhar `pin_value`/`qrcode_value`.
- O passe público (`credenciais.service.ts` `lerPassePublico`) mostra hoje o QR dinâmico P1 (para leitores `qrcode_reader`), atrás da flag `qr_app_habilitado`.
- O contador de usos na nuvem não existe; só o aparelho conta usos do rosto.
- Capacidades por fabricante já existem na API (`apps/api/src/app/facial/fabricantes.ts`); no agente não há declaração de capacidades por driver.

## 4. Abordagens consideradas

1. **Credencial local no aparelho (escolhida para PIN e QR).** Para cada visita com PIN que vale naquele portão, o sistema grava no terminal uma credencial própria (usuário com a senha = PIN e, onde houver QR, um "cartão" com o conteúdo do QR da visita), com a validade e os usos da visita. O aparelho decide sozinho; o evento volta pelo agente e a nuvem registra. Funciona offline e em todos os fabricantes que têm senha/cartão por usuário. Custo: o QR do facial é estático por visita (como o PIN); a instrução muda conforme o fabricante (ID + senha vs só o PIN).
2. **Verificação remota (fase 2).** O terminal manda a leitura (QR/PIN) à nuvem e espera "abre/não abre". Permite o QR dinâmico P1 e regras só da nuvem, mas exige internet no portão e só está documentado em Hikvision e Control iD; no Intelbras não há resposta via HTTP documentada. Descartado por ora.
3. **Senha mestra / senha geral.** Descartado: abre ignorando validade, usuário e horário.

O dono escolheu "as duas opções" (PIN digitado e QR na câmera), multi-fabricante e plug-and-play → abordagem 1 para ambas, abordagem 2 como evolução.

## 5. Design

### 5.1 A "credencial de portão" da visita
Uma visita com PIN válido (`codigo_acesso` não nulo, `liberado = 1`, não bloqueada, dentro da janela/dias que já valem para o rosto) gera, para cada terminal facial do condomínio onde ela pode entrar (mesma regra de categoria/portão que o rosto usa hoje), **um usuário só** no aparelho para esse visitante, com rosto (se houver consentimento e foto), senha e QR juntos. Decisão minha após a revisão: um usuário separado para a credencial dobraria os usos no aparelho sem internet (entra pelo rosto e repassa o PIN); com um usuário só, o `UseTime`/`maxOpenDoorTime` é um contador para todas as formas. Visitante **com** PIN passa a ter no aparelho o ID = PIN em vez de `pessoa_N`; visitante sem PIN segue como hoje. Campos:
- **ID no aparelho = o PIN** (6 dígitos numéricos, único entre visitas válidas). Assim, em aparelhos que exigem "ID + senha", o visitante só precisa saber o PIN.
- **Senha = o PIN** (Dahua/Intelbras, Hikvision em modo "só senha" ou "ID + senha"); **Control iD: objeto `pins` = PIN** (digita só o PIN).
- **QR**: um número de cartão da visita (`numero_qr_facial`), numérico, aleatório, de 12 dígitos, único no banco entre credenciais válidas, gravado como cartão desse usuário (Dahua/Intelbras `AccessCard` `CardNo`; Hikvision `CardInfo` `cardNo`; Control iD `cards` numérico). O QR do facial mostrado ao visitante codifica esse número.
- **Validade** = a mesma janela que o rosto usaria (`validFrom`/`validTo` da `escolherVisita`, com o fim do dia quando há `dias_semana`). **Usos** = o mesmo `userTimes` do rosto onde o aparelho suporta.
- Visitante **com** rosto também ganha senha e QR no mesmo usuário (alternativas ao rosto); visitante **sem** rosto passa a ter o usuário só com senha e QR.
- Quando a visita troca de PIN (novo convite, PIN refeito), o usuário antigo sai e entra o novo (o rosto vai junto).
- **Conflito de ID** (decisão minha): o PIN pode coincidir com o ID de um usuário que o instalador cadastrou à mão. (a) A geração do PIN evita os IDs numéricos já vistos nos terminais do condomínio (a nuvem guarda esse inventário a partir do `list_users` que a limpeza de fantasmas já faz); (b) se ainda assim o agente encontrar no aparelho um usuário com aquele ID que não é nosso, **não grava por cima**: aquele terminal fica sem a credencial dessa visita, o console avisa, e a instrução ao visitante para aquele portão volta ao texto de hoje. Nunca sobrescreve nem apaga usuário que não está na tabela de credenciais.
- A credencial sai do aparelho quando a visita deixa de valer: saída com PIN apagado, fim da janela + tolerância, bloqueio, cancelamento, PIN trocado ou zerado, visita negada — nos mesmos pontos em que o PIN é zerado ou o rosto é removido hoje.

Mapeamento persistente: uma tabela registra cada credencial gravada (`id_visita`, `id_device`, `id_no_aparelho` = PIN, `numero_qr`, `gravada_em`, `removida_em`). Ela serve para (a) resolver o evento mesmo depois de o PIN ter sido zerado (replay offline), (b) a limpeza de fantasmas reconhecer que um usuário numérico no aparelho é nosso (nunca apagar um numérico que não está nessa tabela), (c) a remoção.

### 5.2 Capacidades plug-and-play
Cada driver do agente passa a declarar capacidades (`credencial: { senha: 'id_e_senha' | 'so_pin' | null, qr: 'cartao' | null, usos: bool }`), e a API mantém a matriz por fabricante em `fabricantes.ts` (fonte da verdade para a nuvem; o agente reporta o que de fato confirmou no aparelho). QR no facial (decisão do dono, 13/12: **ligar tudo direto**, pela documentação oficial de cada fabricante): vale a lista de modelos que a documentação oficial diz que leem QR, em `fabricantes.ts` (SS 3530: a ficha técnica diz "cartão/QR code", o manual marca o ajuste de QR como "reservado" — entra como suportado pela ficha). O console tem, por terminal, "QR no facial: lê / não lê" com um teste guiado ("mostre o QR de teste para a câmera") para corrigir um modelo que se comporte diferente da documentação; marcado "não lê", aquele portão deixa de receber o QR na instrução. Com isso:
- a nuvem só manda credencial para terminal que suporta;
- a instrução ao visitante é montada pelo que o portão dele aceita (ver 5.5);
- o console mostra, por terminal: "PIN no facial: sim (ID + senha)", "QR no facial: não suportado neste firmware".

Modo de verificação do terminal: para a senha/QR funcionarem ao lado do rosto, o terminal precisa estar em "face OU senha OU cartão" (Dahua/Intelbras `AccessControl[0].Method` 32/35; Hikvision por usuário via `userVerifyMode`, sem mexer no aparelho; Control iD padrão). O agente **lê** o modo e reporta; se não aceitar senha/cartão, o console mostra o aviso com um botão "Ajustar o modo do terminal" (o agente aplica). Não muda configuração do aparelho sozinho sem um clique de quem administra.

### 5.3 Agente (por driver)
- Comando novo (ou extensão do `enroll`) `credencial_visita` com `{idNoAparelho, senha, numeroQr, validFrom, validTo, userTimes, nome}` e `remover_credencial`.
- Dahua/Intelbras: usuário `UserID = PIN`, `Password = PIN`, `UserType`/`UseTime` como o rosto; cartão em `AccessCard.cgi?action=insertMulti` com `CardNo = numeroQr`, `UserID = PIN`. Remover: usuário (leva o cartão).
- Hikvision: `UserInfo` com `employeeNo = PIN`, `password = PIN`, `Valid`, `maxOpenDoorTime`, `userVerifyMode` que aceite senha e cartão ao lado do rosto; cartão em `CardInfo`.
- Control iD: usuário com `registration = PIN`, `pins.value = PIN`, `cards.value = numeroQr`, `begin_time`/`end_time`.
- Eventos: o ouvinte passa a ler também as aberturas por senha/cartão/QR (Dahua: `AccessControl` com `Method`; Hikvision: `currentVerifyMode`/minor; Control iD: `access_logs.pin_value/qrcode_value/card_value`) e repassa `{external_id: UserID, metodo: 'senha'|'qr'|'cartao'|'face', ...}`. Replay offline igual (o `AccessControlCardRec` da Dahua já traz todos os métodos).
- Fantasmas: o agente não decide sozinho que um ID numérico é nosso; a nuvem manda a lista dos que são (da tabela de 5.1).

### 5.4 API
- Sincronização: junto do `syncPessoa`/remoções, gravar/remover a credencial de portão por visita e terminal (com retentativa no `tickSyncRetry`, como o rosto). Visitante sem rosto deixa de ser "nada a fazer" quando tem PIN válido.
- Evento: `external_id` numérico de 6 dígitos vindo de um facial, que está na tabela de credenciais daquele terminal, resolve para a visita mapeada e segue o **mesmo caminho do PIN** já existente (janela, dias, bloqueio, liberado, autorização remota, baixa, saída, apagar PIN na saída). Origem do evento: "PIN no facial" / "QR no facial" (novos rótulos no histórico e no console). Como o aparelho já abriu, uma recusa da nuvem vira evento "abriu fora da regra" + remoção imediata da credencial (anomalia, aviso à portaria).
- Brute force: a trava atual (`trava-forca-bruta-leitor.ts`) não alcança o teclado do facial (a decisão é local). O agente repassa as tentativas negadas de senha/cartão quando o aparelho as reporta; a nuvem conta como hoje e avisa a portaria/plantão. Decisão minha: o bloqueio por tentativas do próprio aparelho **não** é ligado automaticamente (em vários modelos ele trava o teclado para todos e um curioso deixaria os visitantes legítimos sem entrar na portaria autônoma); o console mostra a opção com essa explicação, e só o administrador liga.
- Geração do número do QR do facial: junto com o PIN (mesmos pontos: `gerarPinUnicoVisita` e chamadores), zerado quando o PIN é zerado.

### 5.5 O que o visitante vê
- **Mensagem do PIN** (app "Enviar PIN", convite, lista do morador, e o que a IA fala): montada pelo tipo do terminal do portão:
  - Intelbras/Dahua: "No facial, toque em Senha, digite **123456** no ID e de novo **123456** na senha."
  - Hikvision em "só senha" / Control iD: "No facial, toque no teclado e digite **123456**."
  - Portão com leitor de PIN (`qrcode_reader`): o texto de hoje.
  - Condomínio com mais de um tipo de portão: a instrução de cada um, curta.
- **Texto pronto pela API** (decisão minha): a API devolve a instrução já montada (`instrucao_pin`, por portão) em todo lugar que devolve o PIN; o app usa esse texto quando vier e, nas versões antigas, segue com o texto atual. A versão nova do app vai só para o emulador até o dono pedir TestFlight/lojas.
- **Passe** (decisão minha sobre `qr_app_habilitado`): o QR do facial **não** depende dessa opção (ela protege o QR dinâmico dos leitores e o QR do morador); o link do passe passa a existir também quando o condomínio tem terminal com QR no facial confirmado, e vai junto da mensagem do PIN. Onde algum terminal do condomínio aceita QR no facial, mostra o QR do facial (estático, com o número da visita) com "Mostre este QR para a câmera do facial"; se o condomínio também tem leitor `qrcode_reader`, o QR dinâmico P1 continua para ele (o passe indica qual é qual, ou usa um só se o leitor aceitar o número — decisão do construtor após testar o leitor).
- A IA da portaria: "se o morador autorizar, a entrada é pelo PIN no facial" só quando o portão suporta; senão a fala atual.

### 5.6 Segurança e LGPD
- Nenhum dado biométrico novo. PIN e número do QR são credenciais de acesso físico: nunca em log (já é a regra para o PIN), mascarados em relatórios.
- Um PIN de 6 dígitos digitado localmente tem a mesma força do PIN de hoje; a chance de um chute abrir é (visitas válidas no condomínio) / 900.000 por tentativa. Mitigar com o bloqueio por tentativas do aparelho onde existir e a contagem na nuvem quando o aparelho reportar negadas.
- O QR do facial é estático por visita (um print funciona enquanto a visita valer) — mesma exposição do PIN, limitada pela validade, usos e remoção. Por isso **não** substitui o P1 dinâmico nos leitores dedicados.
- A credencial é removida do aparelho em todos os pontos onde o PIN é zerado; a limpeza de fantasmas remove credenciais órfãs (da tabela) e nunca toca em IDs numéricos que não são nossos.

## 6. Implantação e conferência no SS 3530 do Boa Vista
Decisão do dono (13/12): **jeito B — tudo ligado ao publicar**, em todos os fabricantes, implementado pela documentação oficial de cada um (Dahua HTTP API/manuais Intelbras, Hikvision ISAPI/MinMoe, Control iD Access API). Não há chave de liberação por fabricante. Risco aceito pelo dono: um modelo que se comporte diferente da documentação pode receber a instrução e não abrir; a correção é pelo console (5.2) ou por uma versão nova do driver.
Os testes automáticos cobrem cada fabricante contra o simulador (`agent/harness/mock-device.js`, estendido com senha, cartão/QR e os eventos de cada um, seguindo a documentação). No SS 3530 do Boa Vista, depois de publicar, conferir:
1. Usuário com `UserID` numérico de 6 dígitos e `Password`: abre por "Senha → ID → senha"? Convive com os usuários `pessoa_N`?
2. Com `UserType=2`/`UseTime`, a abertura por senha desconta os usos?
3. O evento ao vivo e o replay trazem `UserID` e o `Method` de senha?
4. O SS 3530 deste firmware lê QR? Um QR com o texto igual a um `CardNo` gravado abre? Tamanho/formato aceitos?
5. Modo de verificação atual do terminal e se mudar para "face ou senha ou cartão" afeta o reconhecimento facial.
6. Bloqueio por tentativas de senha erradas (existe? configurável?).
Se o item 4 falhar no SS 3530, o terminal é marcado "não lê QR" no console e o PIN segue.

## 7. Decidido pelo dono
- As duas formas (PIN digitado e QR na câmera).
- Funcionar no SS 3530 e em outros faciais modernos (Hikvision, outros Intelbras/Dahua, Control iD), plug-and-play como o resto.
- Jeito B: tudo ligado ao publicar, em todos os fabricantes, pela documentação oficial de cada um (sem esperar aparelho real de Hikvision/Control iD).

## 8. Decisões minhas (o dono pode corrigir)
- Credencial local no aparelho, não verificação remota (funciona offline e em todos; remota é fase 2).
- ID no aparelho = PIN, senha = PIN (o visitante só decora um número; mesma força do PIN de hoje).
- Um usuário só por visitante no aparelho (rosto + senha + QR), para os usos não dobrarem offline.
- Conflito de PIN com ID manual: evitar na geração; se acontecer, não grava por cima e aquele portão fica sem a credencial.
- QR no facial pela lista de modelos que a documentação diz que leem; o console corrige um terminal que não leia.
- Bloqueio por tentativas do aparelho só com o clique do administrador.
- Instrução do PIN montada pela API; app novo só no emulador até o dono pedir.
- QR do facial independente de `qr_app_habilitado`.
- QR do facial = número de 12 dígitos por visita, estático, separado do PIN.
- Não mudar o modo de verificação do terminal sem um clique do administrador.
- Visitante com rosto também ganha PIN/QR no facial (alternativa ao rosto).

## 9. Deixado para o construtor
- Nome e forma exata da tabela de credenciais, dos comandos do agente e dos rótulos de origem.
- Se o comando é novo ou extensão do `enroll`.
- Como o passe escolhe entre QR do facial e P1 quando os dois existem, depois de testar o leitor.
- Ordem de entrega por fabricante (sugestão: Intelbras/Dahua primeiro, por ser o aparelho do Boa Vista); todos publicados ligados, com testes de contrato contra o `harness/mock-device.js` estendido pela documentação de cada fabricante.
- Fontes de documentação a seguir: Dahua HTTP API 3.26 (§12.4 AccessUser/AccessCard, eventos `AccessControl`/`Method`), manuais Intelbras SS 3530/3532/3540, Hikvision ISAPI MinMoe (`UserInfo`, `CardInfo`, `AcsCfg`, `AcsEvent`, `userVerifyMode`), Control iD Access API (`users`, `pins`, `cards`, `qrcodes`, `access_logs`, modo de QR `qrcode_legacy_mode_enabled`).
