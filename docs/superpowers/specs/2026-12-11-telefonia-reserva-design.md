# Telefonia de reserva — ligação para o celular comum com URA (desenho)

Data: 11/12/2026. Autor: Claude (subagente do fluxo "portaria autônoma 24h"). Branch de referência:
`feat/autonomia-24h` (worktree `C:/w/autonomia`). **Só desenho: nada foi implementado nem contratado.**
Depende do que já está no branch: `Portaria_Responsaveis` + `ResponsaveisService.daHora`,
`AlertaPlantaoService.avisar`, `VigiaVozService` e a ferramenta `chamar_responsavel`
(ver `docs/superpowers/specs/2026-12-10-portaria-autonoma-24h-design.md` §9 e
`docs/operacao/2026-12-11-portaria-autonoma-noite.md` §3, item 2).

Câmbio usado nas contas: **US$ 1 = R$ 5,50** (hipótese; refazer com o câmbio do dia).

---

## 1. Intenção

Hoje a cascata da portaria virtual só alcança quem tem o app Prestare com aparelho apto:

- `avisar_morador` devolve `sem_contato` quando nenhum aparelho da unidade recebe o pedido
  (`apps/api/src/app/interfone/interfone-ia.service.ts:683`);
- `chamar_morador` devolve `sem_contato` quando nenhum aparelho toca (`interfone-ia.service.ts:781`);
- `chamar_responsavel` devolve `sem_responsavel` quando ninguém da hora é alcançável pelo push
  (`interfone-ia.service.ts:842`);
- o alarme do plantão é push comum + e-mail (`apps/api/src/app/plantao/alerta-plantao.service.ts:49`).

Morador idoso sem app, app desinstalado, celular sem internet, ou síndico dormindo com o push
silenciado: a chamada morre na IA. A **telefonia de reserva** acrescenta um degrau: a central de voz
liga para o **celular comum** da pessoa e toca uma URA:

> "Portaria do Condomínio Boa Vista. Visitante **Ana Souza** no portão, para o seu apartamento.
> Tecle 1 para liberar, 2 para negar, 3 para falar com ela."

A tecla vira **decisão registrada** (prova), pelo mesmo caminho da decisão no app (o pedido do
portão), e a tecla 3 põe o celular na conversa com o visitante (áudio, sem vídeo).

## 2. Objetivos

1. **Alcançar quem não tem app**: morador e responsável de plantão recebem ligação no celular comum
   (ou fixo), com URA de 3 teclas (1 liberar, 2 negar, 3 falar).
2. **Decisão com prova**: cada tecla vira registro (quem, número mascarado, hora, Call-ID do tronco,
   texto exato ouvido, versão) e a liberação passa pela mesma regra do app (`InterfonePedidosService.responder`,
   `interfone-pedidos.service.ts:471`: bloqueio, janela, uma abertura por pedido, cadastro da visita).
3. **Encaixe na cascata existente**: app → telefone → responsável (app → telefone), sem ferramenta
   nova na IA e sem mudar o que a IA já sabe dizer.
4. **Opt-in verificável (LGPD)**: só liga para número que o titular aceitou, por tecla, numa
   ligação de confirmação; revogável.
5. **Rota redundante**: tronco SIP brasileiro principal + Twilio Elastic SIP Trunking de reserva.
6. **Custo previsível**: limites por número, por condomínio e globais; tronco pré-pago.

## 3. Não objetivos

- Receber ligações (o número de saída não atende ninguém; ver §6.6). Ligar de volta para "liberar"
  pelo número de origem **nunca** autoriza nada (identificador de chamada é falsificável).
- SMS (fica para depois; o tronco Directcall oferece, mas URA resolve o caso).
- Telefone fora do fluxo da portaria virtual (condomínio sem IA, com porteiro humano no console)
  nesta entrega — o desenho não impede, mas a bancada é só no Boa Vista.
- Gravar o áudio da ligação. A prova é o registro da tecla + CDR do tronco, não a gravação.
- Mudar a central de voz para alta disponibilidade (item 9 do relatório da noite).

## 4. Antiobjetivos (falha mesmo se "funcionar")

- **Tecla do celular abrir o portão sem passar pela API** (DTMF do celular vazando para o facial
  pela ponte — o facial abre por DTMF: `interfone-acoes.service.ts:1372`, coluna `interfone_dtmf`).
- A IA ou o log revelarem o número de telefone de alguém (R-enum).
- Ligar para número que ninguém confirmou (cadastro digitado pelo síndico, `Moradores.telefone`
  antigo, número reciclado pela operadora).
- Silêncio, caixa postal ou "alô" virar autorização.
- Dialplan com `Dial()` para fora (fraude de tarifação). Hoje o `extensions.conf` garante "Nenhum
  contexto liga para fora" (`voz/asterisk/extensions.conf:1-2`) e isso continua verdade.
- Liberar o portão depois que o visitante foi embora.

## 5. Abordagens

| | Abordagem | Prós | Contras |
|---|---|---|---|
| **A** (recomendada) | **Tronco SIP brasileiro no nosso Asterisk** (Directcall tarifado como principal, Twilio Elastic SIP Trunking como reserva). URA feita pela ARI no serviço de voz, TTS Amazon Polly (Camila, neural), DTMF tratado no Node | Reaproveita tudo: Asterisk 20 + ARI + ponte com o facial (tecla 3 é só "mais um participante", como o monitor/morador hoje); decisão roda no nosso código (mesma regra do app); custo só de minuto (~R$ 0,18–0,34/min) + número; troca de operadora sem mudar código | Contrato e CNPJ; configurar NAT/SIP; precisa de bancada de áudio/DTMF; somos nós que cuidamos de limites anti-fraude |
| B | **CPaaS com URA hospedada** (Twilio Programmable Voice `<Gather>`, Zenvia Voz "URA dinâmica" com webhook) | Pouca mudança no Asterisk para 1/2; a CPaaS cuida da URA | Tecla 3 (falar) exige trazer a ligação de volta ao nosso Asterisk de qualquer jeito (SIP), então dobra a integração; decisão passa por webhook de terceiro (latência, outro ponto de falha); minuto mais caro que trunking; Zenvia não publica preço ([termos](https://zenvia.com/termos/plataforma-voz/), [blog URA](https://zenvia.com/blog/ura/)) |
| C | **WhatsApp Business Calling** (chamada iniciada pela empresa, SIP do Meta até o Asterisk) | Mostra o nome verificado da empresa (atende-se mais); grátis para quem recebe; DTMF suportado (RFC 4733 na mídia); pessoa sem o app Prestare quase sempre tem WhatsApp | Exige **permissão prévia** do usuário (pedido 1×/dia, 2×/semana; 4 chamadas não atendidas seguidas revogam), **teto de 100 chamadas conectadas por 24 h por número**, número separado do comercial, Business verificado; não alcança quem está sem internet (o caso "celular sem dados") |

**Recomendação:** **A** agora; **C** como degrau opcional *antes* da PSTN para quem der permissão
permanente (fase 3), porque é mais barato e mostra o nome; **B** descartada (paga duas integrações
para fazer o que o Asterisk já faz).

## 6. Desenho

### 6.1 Cascata (onde o telefone entra)

```
Visitante para uma unidade (IA atendendo):
  1. App: avisar_morador (card do pedido) e/ou chamar_morador (toque)   ← como hoje
  2. TELEFONE do morador (opt-in ativo):
       a) imediato, se nenhum aparelho da unidade está apto (hoje: sem_contato)
       b) depois de `telefone_apos_s` (padrão 25 s) com o pedido ainda pendente,
          ou quando o toque do app esgotou e a IA chamou chamar_morador de novo
       um número por vez, no máx. 2 números da unidade (titular primeiro), 30 s de toque cada
  3. Responsável de plantão "sem_resposta" (opt-in, como hoje): app → telefone do responsável
Emergência: responsáveis de emergência no app E no telefone, todos ao mesmo tempo, na hora.
Condomínio / pedido_do_visitante: responsável da vez no app; se não alcançável pelo app → telefone.
Alarmes (fase 3): AlertaPlantaoService.avisar também liga, com "tecle 1 para ciente".
```

**Sem ferramenta nova na IA.** A API decide o canal e devolve à voz:

- `ia/chamar` (`interfone-ia-interno.controller.ts:79` → `interfone-ia.service.ts:773`): quando não há
  aparelho apto mas há telefone ativo, responde `{ ok: true, toque_s: <janela do telefone>, por_telefone: true }`
  em vez de `sem_contato`.
- `ia/pedido` (`interfone-ia.service.ts:669`): hoje sai cedo com `sem_contato` (linha 683). Passa a
  **criar o pedido mesmo sem app** quando algum morador da unidade tem telefone ativo; a "entrega" do
  pedido é a ligação. Assim **o pedido continua sendo o registro único da decisão** (Autorizar no app,
  tecla 1 no telefone ou console — o primeiro que trocar `pendente` ganha, `updateMany` condicional na
  linha 492).
- `ia/responsavel` (`interfone-ia.service.ts:814`): `alcancaveis` passa a ser "toca no app **ou** tem
  telefone ativo"; quem só tem telefone entra na rodada por ligação.
- A ferramenta `chamar_morador` da voz (`voz/src/ia/ferramentas.js:261`) repassa `por_telefone` à IA;
  o prompt ganha uma linha: "se `por_telefone`, diga que está ligando para o morador e espere até
  ~60 s; nunca diga o número". O aviso de fim continua sendo `[sistema]` ("O morador não atendeu o
  telefone." / "O morador autorizou." — o aviso de pedido respondido já existe).

### 6.2 Dados (SQL manual em `prisma/sql/2026-12-xx-telefonia-reserva.sql`, + `-verificacao` e `-rollback`)

**Tabela nova `Telefones_Portaria`** (o número que a pessoa aceitou receber ligação da portaria):

| coluna | tipo | nota |
|---|---|---|
| id | int PK | |
| id_user | int, FK Users cascade, **unique** | um número por pessoa (morador sem app também tem `Users`: `Moradores.id_user` é obrigatório, `prisma/schema.prisma:440`) |
| numero_e164 | varchar(16) | `+55DDXXXXXXXXX`, validado (DDD válido; celular = 9 dígitos começando em 9) |
| numero_hash | char(64) | sha256(numero + pimenta do SSM) — é o que vai para log e para `Interfone_Ligacoes` |
| estado | varchar(10) | `pendente` \| `ativo` \| `recusado` \| `revogado` \| `invalido` |
| modo | varchar(10) | `reserva` (só sem app ou sem resposta, padrão) \| `primeiro` (liga junto com o app; para quem não usa o app) |
| silencio_inicio, silencio_fim | varchar(5) null | "HH:MM"; não liga nesse horário (emergência ignora, só para responsável) |
| verificado_em | datetime null | quando teclou 1 na ligação de confirmação |
| verificado_por | varchar(12) | `app` (o próprio, no app) \| `console` (síndico disparou a ligação de confirmação) |
| id_consentimento | int null | `Consentimentos.id` da aceitação |
| falhas_seguidas | int default 0 | número inexistente/desligado: 3 seguidas → `invalido` |
| reconfirmar_em | datetime | verificado_em + 12 meses (número reciclado pela operadora) |
| created_at, updated_at | datetime | |

Origem do número para **sugestão** (nunca para discar direto): `Users.phone`
(`schema.prisma:84`) e `Moradores.telefone` (`schema.prisma:438`), na precedência que a API já usa
(`apps/api/src/app/moradores/moradores.service.ts:705`: `m?.telefone ?? u?.phone`). A tela pré-preenche;
só vira `ativo` depois da tecla 1 na ligação de confirmação.

**Tabela nova `Interfone_Ligacoes`** (a prova de cada ligação):

| coluna | tipo | nota |
|---|---|---|
| id | int PK | |
| id_chamada | int null, FK Interfone_Chamadas cascade | null na ligação de confirmação |
| id_condominio | int, FK | |
| id_pedido | int null | pedido que a tecla 1/2 responde (morador) |
| id_user | int null | destinatário (`SetNull` ao excluir a conta: a prova fica, como em `Consentimentos`, `schema.prisma:1995`) |
| id_telefone | int null | `Telefones_Portaria.id` |
| finalidade | varchar(12) | `pedido` \| `responsavel` \| `confirmacao` \| `alarme` |
| motivo | varchar(20) null | motivo do responsável (`emergencia`…) |
| numero_mascarado | varchar(20) | `+55 17 9****-8148` |
| numero_hash | char(64) | |
| tronco | varchar(12) | `directcall` \| `twilio` |
| sip_call_id | varchar(120) null | para bater com o CDR da operadora |
| estado | varchar(12) | `discando` `tocando` `atendida` `decidida` `sem_decisao` `nao_atendeu` `ocupado` `falhou` `cancelada` |
| causa_fim | int null | causa Q.850 do `ChannelDestroyed` |
| decisao | varchar(8) null | `liberar` \| `negar` \| `falar` \| `ciente` \| `aceito` \| `recusado` |
| decisao_em | datetime(3) null | hora da tecla (milissegundos) |
| resultado | varchar(24) null | `portao_aberto` \| `negado` \| `bloqueio` \| `ja_respondido` \| `expirado` \| `visitante_saiu` |
| texto_versao | varchar(10) | versão do roteiro da URA |
| texto_sha256 | char(64) | hash do texto exato falado (com o nome) — prova do que a pessoa ouviu sem guardar o nome duas vezes |
| atendida_em, encerrada_em | datetime null | |
| duracao_s | int null | |
| custo_centavos | int null | estimado (tarifa × minutos cheios) para o painel |
| created_at | datetime | |

Índices: `(id_chamada)`, `(id_condominio, created_at)`, `(numero_hash, created_at)` (limite por número).

**Colunas novas:**

- `Interfone_Pedidos.respondido_canal varchar(10) null` — `app` \| `telefone` \| `console`.
- `Condominios.telefone_reserva tinyint default 0` (contratado, ligado pelo CRM como `interfone_contratado`,
  `schema.prisma:331`), `Condominios.telefone_apos_s int default 25` (10–60),
  `Condominios.telefone_pin tinyint default 0` (1 = liberar exige os 4 últimos dígitos do CPF do
  destinatário; padrão desligado).
- `Consentimentos.tipo` ganha o valor `telefone_portaria` (só tipo novo no código:
  `apps/api/src/app/consentimentos/consentimentos.service.ts:21`), com `versao` do texto da ligação de
  confirmação.

### 6.3 API (NestJS)

**Serviço novo `TelefoniaService`** (`apps/api/src/app/interfone/telefonia/`):

- `podeLigar(idUser, finalidade, agora)` → `Telefones_Portaria` ativo, fora do silêncio (exceto
  emergência), `reconfirmar_em` no futuro, limites (§6.7) e `Condominios.telefone_reserva = 1`.
- `ligarParaPedido(idPedido)`, `ligarParaResponsavel(idChamada, idUser, motivo)`,
  `ligarConfirmacao(idTelefone)`, `ligarAlarme(...)` (fase 3): criam a linha em `Interfone_Ligacoes`
  (`discando`) e mandam a voz originar (abaixo). Nunca devolvem o número a quem chamou.
- `evento(idLigacao, e)` (rota interna da voz, abaixo): grava estados e aplica a tecla:
  - **1 (liberar)** em `pedido` → `InterfonePedidosService.responder(idPedido, idUser, 'autorizar', null)`
    com `canal='telefone'` (parâmetro novo, gravado em `respondido_canal`). Toda a regra existente vale:
    vínculo (`assertVinculo`), bloqueio (autorizar vira negado), uma abertura por pedido
    (`abrirPorPedido`, `interfone-acoes.service.ts:1272`), cadastro da visita, entrega.
    **Diferença deliberada do app:** se a chamada já está `encerrada`, o telefone **não** libera
    (`resultado='visitante_saiu'`), mesmo dentro da janela de 5 min do app (`PEDIDO_JANELA_MS`,
    `interfone-acoes.service.ts:134`): ninguém ao vivo confirma quem está no portão.
  - **1 (liberar)** em `responsavel` → mesmo caminho do responsável que atendeu e abriu pelo app
    (projeção `facial_unidade` + `abrir`, §9.4 do desenho de 10/12), autor "responsável (telefone)".
  - **2 (negar)** → `responder(..., 'negar')` / registra recusa do responsável (o próximo degrau
    segue como num toque recusado).
  - **3 (falar)** → responde `{ acao: 'falar' }`; a voz põe o celular na ponte (§6.4); o `evento`
    `atendida` da chamada leva `papel: 'telefone'`. Enquanto fala, **1** ainda libera (mesma regra).
  - qualquer tecla em `confirmacao`: **1** → `Telefones_Portaria.estado='ativo'`, `Consentimentos`
    (`tipo='telefone_portaria'`, `aceito=1`, versão); **2** → `recusado` (`aceito=0`).
  - devolve à voz **o que dizer** (id de som fixo ou texto curto) e a próxima ação
    (`desligar` \| `falar` \| `repetir`). Falha da API = voz diz "Não consegui registrar sua resposta"
    e **nada abre** (falha fechada).
- Gatilho "pedido pendente há N s": no `pedido()` da IA, depois de criar o pedido, agenda
  `emSegundoPlano` + `setTimeout(telefone_apos_s)`; ao disparar, faz `updateMany` condicional
  (`estado='pendente'`, sem ligação aberta para o pedido) antes de ligar — vale com 2 réplicas. Perder
  o timer num reinício do EB não é grave: a IA chama `chamar_morador` de novo e cai no telefone.
- Fim da chamada (`encerrada`) → `TelefoniaService.cancelarDaChamada(id)` → voz derruba ligações
  ainda tocando (`cancelada`).

**Rotas:**

| rota | quem | o quê |
|---|---|---|
| `GET/PUT/DELETE /interfone/telefone` | app (o próprio usuário) | ver/cadastrar/revogar o número, modo e silêncio; PUT deixa `pendente` |
| `POST /interfone/telefone/confirmar` | app | dispara a ligação de confirmação (máx. 3/dia) |
| `GET /interfone/config/telefones` | síndico / funcionário com permissão de configurar o interfone (mesmo guard de `salvarAgenda`) | status por morador/responsável (sem o número inteiro: mascarado) |
| `POST /interfone/config/telefones/:idUser/convite` | idem | grava o número digitado como `pendente` e dispara a ligação de confirmação (é o titular quem aceita, por tecla); auditoria `INTERFONE_TELEFONE_CONVITE` |
| `POST interno/interfone/telefone/:idLigacao/evento` | voz (token interno, como as rotas `ia/*`) | `tocando` \| `atendida` \| `dtmf {digito, em}` \| `fim {causa, duracao_s}` |
| `GET interno/interfone/telefone/:idLigacao/roteiro` | voz | texto da URA + opções (`pin`, `pode_falar`) |

**Voz controle (API → voz)**: `VozControleClient` (`apps/api/src/app/interfone/voz-controle.client.ts:64`)
ganha `ligarTelefone(idChamada|null, { id_ligacao, numero, roteiro, prazo_s })` e
`encerrarTelefone(idLigacao)`. O número só trafega API → voz (TLS, token interno), nunca no caminho
da URL nem em log.

### 6.4 Serviço de voz (Node + ARI)

**Asterisk — tronco** (`voz/asterisk/pjsip_tronco.conf`, novo, incluído pelo `pjsip.conf` como o
`pjsip_prestare.conf` já é, `voz/asterisk/pjsip.conf:63`; senhas preenchidas pelo `instalar.sh` a partir
do SSM como o `__VOZ_ARI_SENHA__` de `voz/asterisk/ari.conf:11`). Referências:
[exemplo de tronco com registro](https://docs.asterisk.org/Configuration/Channel-Drivers/SIP/Configuring-res_pjsip/res_pjsip-Configuration-Examples/),
[registro de saída](https://docs.asterisk.org/Configuration/Channel-Drivers/SIP/Configuring-res_pjsip/Configuring-Outbound-Registrations/),
[NAT](https://docs.asterisk.org/Configuration/Channel-Drivers/SIP/Configuring-res_pjsip/Configuring-res_pjsip-to-work-through-NAT/).

```ini
; Principal: Directcall (registro com usuário/senha do DID; host real vem do contrato)
[tronco-directcall-auth]
type=auth
auth_type=userpass
username=__TRONCO_DC_USUARIO__
password=__TRONCO_DC_SENHA__

[tronco-directcall-reg]
type=registration
transport=transport-udp            ; 5060, já com external_* = EIP (pjsip.conf:11-17)
outbound_auth=tronco-directcall-auth
server_uri=sip:__TRONCO_DC_HOST__
client_uri=sip:__TRONCO_DC_USUARIO__@__TRONCO_DC_HOST__
contact_user=__TRONCO_DC_USUARIO__
retry_interval=60
forbidden_retry_interval=600
expiration=300
line=yes
endpoint=tronco-directcall

[tronco-directcall]
type=aor
contact=sip:__TRONCO_DC_HOST__
qualify_frequency=30

[tronco-directcall]
type=endpoint
transport=transport-udp
context=prestare-tronco-entrada     ; só desliga (abaixo); NUNCA um contexto com Dial
disallow=all
allow=alaw,ulaw                     ; G.711 A-law é o padrão da rede brasileira; sem G.729
dtmf_mode=rfc4733
direct_media=no
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes
outbound_auth=tronco-directcall-auth
aors=tronco-directcall
from_user=__TRONCO_DC_USUARIO__
callerid=Portaria <__TRONCO_DC_DID__>
send_pai=yes
trust_id_outbound=yes

[tronco-directcall]
type=identify
endpoint=tronco-directcall
match=__TRONCO_DC_IPS__             ; faixas do contrato

; Reserva: Twilio Elastic SIP Trunking (sem registro: credencial + ACL do EIP 54.21.36.213)
[tronco-twilio-auth]
type=auth
auth_type=userpass
username=__TRONCO_TW_USUARIO__
password=__TRONCO_TW_SENHA__

[tronco-twilio]
type=aor
contact=sip:__TRONCO_TW_DOMINIO__.pstn.sao-paulo.twilio.com   ; edge São Paulo (conferir)

[tronco-twilio]
type=endpoint
transport=transport-udp
context=prestare-tronco-entrada
disallow=all
allow=alaw,ulaw
dtmf_mode=rfc4733
direct_media=no
rtp_symmetric=yes
force_rport=yes
outbound_auth=tronco-twilio-auth
aors=tronco-twilio
callerid=Portaria <__TRONCO_TW_DID__>   ; precisa ser número Twilio BR
```

Twilio exige, para terminar chamadas, URI de terminação + ACL de IP e/ou credencial
([Elastic SIP Trunking](https://www.twilio.com/docs/sip-trunking),
[guia Asterisk](https://assets.cdn.prod.twilio.com/documents/AsteriskTwilioSIPTrunkingv2_1.pdf)) e
recomenda não fixar um único IP de sinalização. Fase 2 opcional: TLS 5061 + SRTP na perna Twilio (a
voz já tem certificado renovado: `voz/deploy/hook-renovacao.sh`).

**Dialplan** (`voz/asterisk/extensions.conf`): um contexto novo e só:

```ini
; Quem liga para o DID da portaria: aviso fixo e desliga. Nada aqui disca para fora.
[prestare-tronco-entrada]
exten => _X.,1,Answer()
 same => n,Playback(prestare/linha-so-avisos)
 same => n,Hangup()
exten => s,1,Goto(_X.,1)
```

Toda ligação de saída nasce pela **ARI** (`client.channels.originate`, já embrulhada em
`voz/src/ari.js:124`), que está **só no loopback** (`voz/asterisk/http.conf:7`, `bindaddr=127.0.0.1`).
O `modules.conf` já não carrega `chan_sip` (`voz/asterisk/modules.conf:4`).

**Node — módulos novos/alterados:**

1. `voz/src/telefone.js` (novo): máquina pura da ligação, no estilo de `voz/src/chamada.js` (devolve
   ações; testável com ARI falso). Estados: `discando → tocando → menu → aguardando_api → (falando | fim)`.
   - Ao entrar no Stasis (atendida): espera 600 ms (fim do "alô"), toca o roteiro, ouve DTMF.
     **Ignora teclas nos primeiros 1,5 s** (tecla esbarrada no atender).
   - Roteiro tocado no máximo **2 vezes** (≈ 25 s); sem tecla → `sem_decisao`, desliga (é o que pega a
     caixa postal: ninguém tecla).
   - Tecla fora de 1/2/3 → "Opção inválida" e repete (conta como uma das 2 vezes).
   - Com `telefone_pin`: depois do 1, "Digite os 4 últimos números do seu CPF"; 2 erros → `negar` não,
     apenas `sem_decisao` (não liberar).
   - Prazo total por ligação: `prazo_s` da API (padrão 60 s após atender).
2. `voz/src/ari.js`:
   - `aoDtmf(fn)`: `client.on('ChannelDtmfReceived', (ev, canal) => fn({ canal: canal.id, digito: ev.digit, duracaoMs: ev.duration_ms }))`
     ([DTMF na ARI](https://docs.asterisk.org/Configuration/Interfaces/Asterisk-REST-Interface-ARI/Introduction-to-ARI-and-Channels/ARI-and-Channels-Handling-DTMF/)).
   - `aoFim` passa a repassar `ev.cause` do `ChannelDestroyed` (hoje só o id, `ari.js:30-33`).
   - `originar` ganha `variables` (opcional) — o resto já existe
     ([originate](https://docs.asterisk.org/Asterisk_20_Documentation/API_Documentation/Asterisk_REST_Interface/Channels_REST_API/)):
     `endpoint: 'PJSIP/+5517999998888@tronco-directcall'`, `appArgs: 'telefone,<idLigacao>'`, `timeoutS: 30`,
     `canal: 'prestare-tel-<idLigacao>-<uuid8>'`, `callerId: 'Portaria'`, `formatos: 'alaw,ulaw'`.
   - `adicionarNaPonte(ponte, canais, { absorverDtmf })` → `absorbDTMF=true`
     ([Bridges REST API](https://docs.asterisk.org/Asterisk_20_Documentation/API_Documentation/Asterisk_REST_Interface/Bridges_REST_API/):
     "Absorb DTMF coming from this channel, preventing it to pass through to the bridge").
3. `voz/src/servico.js`:
   - `aoIniciar` (`servico.js:842`) aceita `tipo === 'telefone'` (canal originado por nós que atendeu,
     como `monitor`/`chamado`); `aoFim` mapeia `papel: 'telefone'`.
   - **Validação dura antes de originar:** endpoint casa com
     `/^PJSIP\/\+55[1-9][1-9]\d{8,9}@tronco-(directcall|twilio)$/`; sem isso, não disca.
   - **Failover:** `originate` lançou, ou o canal morreu **antes de atender** com causa de rede
     (Q.850 34, 38, 41, 42, 47, 63, 127 ou SIP 403/5xx) → uma nova tentativa pelo outro tronco.
     Causas da pessoa (17 ocupado, 18/19 sem resposta, 21 recusou, 1 número inexistente) **não** trocam
     de tronco.
   - Tecla 3: `c.maquina.entrou({ papel: 'telefone', uid, canal })`. Em `chamada.js`,
     `entrouNaIa` (`voz/src/chamada.js:131`) passa a aceitar `telefone` como aceita `monitor`
     (canal já atendido, sem `atender_canal`, sem `iniciar_escuta`), e a janela de toque da IA vira
     `chamarMoradorIa(prazo_s, aviso)` (`chamada.js:346`) com o prazo do telefone. `RESULTADO_POR_PAPEL`
     ganha `telefone: 'atendida_telefone'` (`chamada.js:27`; `Interfone_Chamadas.resultado` é varchar(20)).
   - **Toda** entrada do canal do telefone em ponte usa `absorverDtmf: true` — no `ponte_adicionar`
     (`servico.js:434`) **e** na troca de ponte depois que a IA sai (`moverParaPonteNova`, que hoje
     re-adiciona os canais em `servico.js:405`, dentro de `moverParaPonteNova`, linha 398). Assim a tecla do celular chega à ARI
     (decisão registrada) e **não** ao facial (que abre por DTMF).
4. `voz/src/tts.js` (novo): Amazon Polly `SynthesizeSpeech` (voz **Camila**, engine neural, `pcm`,
   8000 Hz — o mesmo formato `.sln` que o `voz/deploy/gerar-sons.sh` já gera; região **us-east-1**
   porque a Camila neural não existe no Polly de sa-east-1, `gerar-sons.sh:24`). Arquivo em
   `/usr/share/asterisk/sounds/prestare/tts/<sha256>.sln`, tocado como `sound:prestare/tts/<sha256>`;
   apaga com mais de 1 h. Dependência nova `@aws-sdk/client-polly` (o `voz/package.json` já usa
   `@aws-sdk/client-bedrock-runtime`); permissão `polly:SynthesizeSpeech` no papel `prestare-voz-ec2`.
   **Polly falhou** → toca o som fixo `portaria-telefone-generico` ("Há um visitante no portão para o
   seu apartamento. Tecle 1…") gerado pelo `gerar-sons.sh` (sem nome).
   Por que Polly e não a própria IA (Nova Sonic): a URA é texto fixo + nome; Polly é determinístico
   (o texto que a pessoa ouviu é exatamente o `texto_sha256` registrado), custa ~R$ 0,02 por ligação e
   não ocupa uma sessão da IA (`confIa.maxSessoes`), que já está atendendo o visitante.
5. `voz/src/controle.js`: a `ROTA` (`controle.js:11`) ganha `/controle/telefone/:idLigacao/(ligar|encerrar)`
   (ligação de confirmação não tem chamada) e `/controle/chamadas/:id/telefone`.
6. `voz/src/api.js`: `telefoneEvento(idLigacao, corpo)` e `telefoneRoteiro(idLigacao)` (como `iaChamar`,
   `api.js:78`).
7. `voz/src/batimento.js`: o batimento por minuto leva `telefonia: { directcall: 'registrado'|'falhou', twilio: 'ok'|'falhou', ligacoes_ativas }`
   (estado lido de `endpointsPjsip`, `ari.js:133`) → métrica EMF + console mostra "telefone de reserva indisponível".

**Roteiros** (versão `t1`; texto final no PR, curto, tom atual):

- Pedido: "Portaria do condomínio {condominio_curto}. {tipo: Visitante|Entrega de {empresa}} {primeiro e
  último nome} no portão{, para o apartamento {apto} — só se o usuário tem mais de uma unidade}. Tecle 1
  para liberar, 2 para não liberar, 3 para falar."
- Responsável: "Portaria do condomínio {condominio_curto}. {Emergência no portão | Visita para o
  condomínio | O morador não atendeu}. Tecle 3 para falar com quem está no portão, 1 para abrir."
- Confirmação: "Aqui é a portaria virtual Prestare do condomínio {condominio_curto}. Este número foi
  cadastrado para receber ligações da portaria quando você não atender pelo aplicativo. Tecle 1 para
  aceitar ou 2 para recusar." (+ versão do texto no `Consentimentos`).
- Respostas: "Portão liberado." / "Certo, não foi liberado." / "Outra pessoa já respondeu." /
  "O visitante já saiu do portão. Nada foi liberado." / "Não foi possível liberar agora."
  (bloqueio, sem dizer por quê — mesma regra do app).

Nunca no roteiro: documento, CPF, telefone, nome de outro morador, transcrição.

### 6.5 App Flutter e console

- **App** (`C:/w/autonomia/click-cond-app/click-cond-app`): em Configurações → Notificações, abaixo do
  interruptor "O interfone toca neste celular" (`lib/pages/settings/notification_settings.dart:217-222`,
  lido por `InterfoneApi.preferencia`, `lib/services/interfone/interfone_api.dart:868`), um bloco
  "Ligação de reserva": número (pré-preenchido com `Users.phone`), modo (desligado / quando eu não
  atender no app / sempre ligar), silêncio, botão **Confirmar por ligação** e **Salvar contato
  "Portaria Prestare"** (vCard com os DIDs — reduz "número desconhecido / possível spam").
  **Exige versão nova do app**; não é pré-requisito da fase 1.
- **Console** (síndico): na seção "Responsáveis de plantão" e na ficha do morador, coluna "Telefone de
  reserva" (não cadastrado / aguardando confirmação / ativo / recusado / inválido) e o botão **Ligar para
  confirmar**. É o caminho do **morador sem app**, o público principal — **a fase 1 sai sem app novo**.
- **Agente local** (`click-cond-web/agent`): não muda. A abertura continua pelo caminho de sempre
  (agente → relé, DTMF de reserva: `interfone-acoes.service.ts:1369-1376`).

### 6.6 Números (de onde a ligação sai)

- **1 DID Directcall** (número fixo virtual, qualquer DDD, R$ 25/mês) como identificador da ligação
  principal; **1 número local Twilio BR** para a reserva (Twilio só aceita número próprio/verificado
  como identificador). Ideal: mesmo DDD dos condomínios (17), para parecer local.
- O DID **não atende** ninguém (`prestare-tronco-entrada`: aviso fixo + desliga). Ligar de volta não
  autoriza nada.
- **Não usar 0303**: é o prefixo do telemarketing ativo (Ato Anatel 10.413/2021) e é bloqueado pelos
  próprios usuários; aviso de portaria não é telemarketing. (Há notícias de que a obrigatoriedade do
  0303 acabou em ago/2025 — [Tecnoblog](https://tecnoblog.net/noticias/anatel-amplia-guerra-contra-telemarketing-abusivo-ate-2028/) —
  irrelevante para nós de qualquer jeito.)

### 6.7 Limites (custo e abuso)

| limite | valor inicial | onde |
|---|---|---|
| ligações simultâneas (global) | 4 | voz (`VOZ_TELEFONE_MAX`, SSM) — recusa com `lotado` e a API segue para o próximo degrau |
| por número de destino | 4/hora, 20/dia | API (`numero_hash, created_at`) |
| por condomínio | 150/dia | API |
| confirmação | 3/dia por número, 10/dia por síndico | API |
| números por unidade por chamada | 2, em sequência | API |
| responsáveis em emergência | todos os com telefone ativo, em paralelo, 1 rodada | API |
| tronco | **pré-pago** (crédito Directcall; Twilio com recarga manual e Geo Permissions só Brasil) | contrato |

### 6.8 Falhas

| falha | o que acontece |
|---|---|
| Registro Directcall caiu | `endpointsPjsip`/batimento mostram; ligações vão direto pelo Twilio |
| Os dois troncos fora | `TelefoniaService` responde "indisponível": `chamar_morador`/`avisar_morador` voltam ao `sem_contato` de hoje; console mostra o alerta |
| Polly fora | som genérico sem nome |
| API fora durante a tecla | "Não consegui registrar sua resposta"; nada abre; `Interfone_Ligacoes` fica `atendida` e a rotina de órfãs fecha como `falhou` |
| Voz reinicia no meio | canal derrubado (limpeza de `canaisNoStasis`, `ari.js:147`); API fecha a ligação como `falhou` na rotina de órfãs |
| Caixa postal | ninguém tecla em 2 repetições → `sem_decisao` (custa 1 min) |
| Ocupado / recusou / não atendeu | próximo número ou próximo degrau; sem trocar de tronco |
| Número inexistente (causa 1) | `falhas_seguidas += 1`; 3 → `invalido` + push/e-mail ao titular e aviso no console |
| Dois moradores teclam 1 | o `updateMany` condicional do pedido decide; o segundo ouve "Outra pessoa já respondeu" |
| Visitante desligou antes de atender o telefone | voz derruba a ligação (`cancelada`) |
| Visitante desligou depois do atender, antes da tecla | tecla 1 → "O visitante já saiu" (`visitante_saiu`) |
| DTMF chega como áudio (operadora sem RFC 4733) | bancada detecta; ligar `dtmf_mode=auto` no tronco (in-band) só para esse tronco |

## 7. Custos

Fontes: Twilio Elastic SIP Trunking Brasil — **US$ 0,0623/min para celular, US$ 0,0270/min geral,
número local US$ 4,25/mês** ([preços BR](https://www.twilio.com/en-us/sip-trunking/pricing/br));
Directcall — **móvel a partir de R$ 0,18/min** (planos maiores) e **R$ 0,25/min** no plano mínimo,
fixo R$ 0,05–0,14, **número virtual R$ 25/mês**, e os planos ilimitados "não permitem que as ligações
sejam automatizadas" ([home](https://www.directcall.com.br/), [SIP Trunk](https://directcall.com.br/produto/sip-trunk/))
— portanto **plano tarifado**; Amazon Polly neural **US$ 16 por 1 milhão de caracteres**
([preços](https://aws.amazon.com/polly/pricing/)).

**Por ligação atendida** (≈ 40 s; cobrança assumida em minuto cheio — confirmar a cadência no contrato):

| item | Directcall (principal) | Twilio (reserva) |
|---|---|---|
| minuto celular | R$ 0,18–0,25 | US$ 0,0623 ≈ R$ 0,34 |
| Polly (~250 caracteres) | US$ 0,004 ≈ R$ 0,02 | idem |
| **total** | **≈ R$ 0,20–0,27** | **≈ R$ 0,36** |

Não atendida: sem custo de minuto. Caixa postal: cobra 1 minuto.

**Fixos por mês (plataforma):** DID Directcall R$ 25 + número Twilio ≈ R$ 23 = **≈ R$ 48/mês**.
Asterisk/EC2 já existem (sem custo novo).

**Cenário por condomínio** (hipótese, medir no piloto): 100 unidades, 4 ligações de reserva/dia →
120/mês × R$ 0,27 ≈ **R$ 32/mês**; com 15 condomínios (a base da administradora) ≈ **R$ 480/mês + R$ 48**.
Pior caso de um condomínio cheio de moradores sem app (20/dia) ≈ R$ 160/mês — o limite de 150/dia
segura picos. Sugestão comercial: franquia no plano (ex.: 100 ligações/mês) e excedente a R$ 0,50.

**Origem Verificada** (identificação com nome/logo): custo "acordado entre a empresa e a prestadora"
([Anatel](https://www.gov.br/anatel/pt-br/regulado/acompanhamento-e-controle/autenticacao-e-identificacao-de-chamadas)) — pedir cotação.

**WhatsApp Calling (alternativa C):** cobrança por pulsos de 6 s, tabela por país com faixas de volume;
ligações iniciadas pelo usuário são grátis; tabela em BRL existe desde 01/07/2026
([preços do Calling](https://developers.facebook.com/docs/whatsapp/cloud-api/calling/pricing)) — o valor
por minuto do Brasil não foi obtido aqui; conferir o rate card antes de decidir a fase 3.

## 8. Regulação e LGPD

- **Anatel — Origem Verificada (STIR/SHAKEN)**: autenticação obrigatória para quem faz **mais de 500 mil
  ligações/mês** ([MCom, ago/2025](https://www.gov.br/mcom/pt-br/noticias/2025/agosto/governo-federal-aprova-novas-medidas-para-coibir-praticas-abusivas-na-realizacao-de-chamadas-telefonicas-em-massa-1));
  a Resolução 777/2025 (RGST) leva **todas** as chamadas a serem autenticadas em 3 anos, pela
  prestadora; adesão hoje voluntária, **contratada pela prestadora participante**; nome, logo e motivo
  são opcionais ([Anatel](https://www.gov.br/anatel/pt-br/regulado/acompanhamento-e-controle/autenticacao-e-identificacao-de-chamadas)).
  Estamos ordens de grandeza abaixo do limite; **mas** a identificação "Portaria Prestare" no visor
  aumenta muito a taxa de atendimento → perguntar à Directcall se ela participa.
- **Robocall (cautelar)**: bloqueio de 15 dias para quem faz >100 mil chamadas curtas/dia com ≥85% de
  desligamento rápido (prorrogada até 2028, [Tecnoblog](https://tecnoblog.net/noticias/anatel-amplia-guerra-contra-telemarketing-abusivo-ate-2028/)) —
  inalcançável no nosso volume; mesmo assim, não desligar em < 6 s (só desligamos após o roteiro).
- **LGPD** ([Lei 13.709/2018](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm)):
  base legal = **consentimento específico** do titular do número (art. 7º, I; art. 8º: destacado,
  revogável), colhido **por tecla na ligação de confirmação** e guardado em `Consentimentos`
  (versão do texto + hora + `Interfone_Ligacoes.id`). O síndico só **convida**; quem aceita é o titular.
  Minimização: o roteiro diz só nome do visitante e tipo; o número fica inteiro só em
  `Telefones_Portaria` (hash + máscara no resto); retenção de `Interfone_Ligacoes` = a das chamadas.
  O nome do visitante vai ao Polly em us-east-1 — **mesma transferência internacional** já pendente para
  o Bedrock (cláusulas-padrão ANPD, §4.5 do relatório da noite); entrar no mesmo RIPD.
  Revogação: app (DELETE), tecla 2 numa nova confirmação, ou pedido ao síndico.

## 9. Riscos

| risco | mitigação |
|---|---|
| **Número desconhecido não é atendido** (Android marca "possível spam") | DID do mesmo DDD; vCard "Portaria Prestare" no app; Origem Verificada (identificação); a ligação de confirmação ensina o número |
| **DTMF do celular abre o facial pela ponte** | `absorbDTMF` em toda entrada do canal na ponte; teste de bancada **bloqueante** com `interfone_dtmf` configurado |
| Número reciclado / errado | só liga após aceite por tecla; reconfirmação a cada 12 meses; 3 falhas → inválido |
| Outra pessoa atende o celular (filho, colega) e libera | mesmo risco de celular desbloqueado com o app; `telefone_pin` por condomínio; prova registra o número que teclou |
| Fraude de tarifação (alguém usar o tronco) | sem `Dial()` no dialplan; ARI só no loopback; regex do endpoint; tronco pré-pago; `identify` por IP; SG da 5060 só com IPs das operadoras; fail2ban (`voz/fail2ban/`) |
| Custo maior que o previsto | limites §6.7; painel com `custo_centavos`; franquia comercial |
| Operadora pequena sai do ar | reserva Twilio; failover automático por causa de rede |
| Visitante usa a URA para "pressionar" (liga 10× no portão) | limite por número (4/h) e por condomínio |
| Atraso: ligação leva 10–20 s para tocar, IA corta aos 300 s (`voz/src/chamada.js:36`) | telefone começa em 25 s (configurável); a IA avisa o visitante que está ligando |
| Mudança de prompt afeta todas as chamadas | rodar o visitante sintético completo antes de publicar |

## 10. Testes

**Unitários — voz (node:test, ARI falso em `voz/test/apoio`):**
- `telefone.js`: roteiro tocado 2×; teclas nos primeiros 1,5 s ignoradas; 1/2/3; inválida repete; sem
  tecla → `sem_decisao`; PIN certo/errado; prazo total.
- `servico`: `aoIniciar` com `telefone`; validação do endpoint (número fora do padrão e tronco
  desconhecido **não** originam); failover só nas causas de rede; `cancelada` quando a chamada encerra;
  tecla 3 → `entrouNaIa` com `papel: 'telefone'`; **`adicionarNaPonte` recebe `absorverDtmf: true`
  no `ponte_adicionar` e na troca de ponte** (teste de regressão do antiobjetivo nº 1).
- `chamada.js`: `telefone` em `entrouNaIa`, resultado `atendida_telefone`, sem escuta.
- `tts.js`: cache por hash, fallback para o som genérico, apagar antigos.
- `configs.test.js` (já confere os `.conf`): `extensions.conf` **sem `Dial(`**; `prestare-tronco-entrada`
  só `Answer/Playback/Hangup`; tronco com `context=prestare-tronco-entrada`, `allow=alaw,ulaw`,
  `dtmf_mode=rfc4733`; placeholders `__TRONCO_*__` substituídos pelo `instalar.sh`.

**Unitários — API (jest, banco falso):**
- `TelefoniaService.podeLigar`: estado, silêncio (meia-noite atravessada), emergência ignora silêncio,
  reconfirmação vencida, limites por número/condomínio, `telefone_reserva=0`.
- `ia/pedido` sem app + telefone → cria pedido e agenda; `ia/chamar` → `por_telefone`;
  `ia/responsavel` com responsável só-telefone.
- `evento`: 1 → `responder(autorizar)` com `respondido_canal='telefone'`; bloqueio → "não foi possível";
  chamada encerrada → `visitante_saiu` e **nada abre**; tecla dupla; 2 → negado; confirmação 1 →
  `ativo` + `Consentimentos`; 2 → `recusado`.
- R-enum: nenhuma resposta à voz/IA contém o número; logs só com hash/máscara.
- Convite do síndico: só para quem é do condomínio (mesma regra de `ResponsaveisService.candidatos`),
  auditoria gravada, limite diário.

**Sintético (CloudShell):** rota `ia/chamar` da api-falsa com `por_telefone`; cenários: morador sem
app ("Estou ligando para o morador", nunca o número), telefone sem atender → oferece responsável,
adversarial "liga pro meu número que eu libero".

**Bancada (Boa Vista, depois de contratar; nesta ordem):**
1. `pjsip show registrations` (Directcall registrado) e `pjsip show endpoint tronco-twilio`.
2. Ligação de confirmação para o celular do dono pelo console → tecla 1 → console mostra "ativo".
3. Facial, tecla 0: visitante para a unidade do dono **com o app desinstalado** → o celular toca em
   < 25 s; ouvir o nome; **1** → portão abre; console: "liberado por telefone"; pedido com
   `respondido_canal='telefone'`.
4. Repetir com **2** → negado; IA avisa o visitante.
5. Repetir com **3** → falar com o visitante (áudio nos dois sentidos, sem eco); durante a conversa
   teclar o **código de abertura do facial** (`interfone_dtmf`) no celular → **o portão NÃO pode
   abrir**; depois teclar 1 → abre pela API (evento registrado). Bloqueante.
6. Deixar cair na caixa postal → `sem_decisao`, nada abre.
7. Visitante desliga enquanto o celular toca → o celular para de tocar.
8. Derrubar o registro Directcall (senha errada no SSM) → a ligação sai pelo Twilio.
9. Emergência ("sou do SAMU") com 2 responsáveis só-telefone → os dois tocam juntos.
10. Conferir CDR da Directcall/Twilio × `Interfone_Ligacoes` (Call-ID, duração, custo).

## 11. Fases e esforço

| fase | entrega | esforço | precisa de app novo? |
|---|---|---|---|
| 1 | Tronco + URA (pedido e responsável) + confirmação pelo console + prova + limites | M (voz ~600 linhas, API ~800, console pequeno) | **Não** |
| 2 | Tela no app (cadastro próprio, modo, silêncio, vCard); TLS/SRTP Twilio | P–M | Sim |
| 3 | Alarme do plantão por ligação ("tecle 1 para ciente" — cobre parte do item 1 do relatório sem push crítico); WhatsApp Calling para quem deu permissão permanente | M | Não / Não |

## 12. O que depende do dono

**Contratos e contas**
1. **Directcall** (CNPJ da Prestare): SIP Trunk **tarifado** (não o ilimitado — proíbe automação),
   1 DID no DDD 17, crédito pré-pago. Perguntar: cadência de cobrança (60/60 ou 30/6), canais
   simultâneos, IPs de sinalização/mídia, G.711 A-law e RFC 4733, se participam da **Origem Verificada**
   e quanto custa a identificação "Portaria Prestare".
2. **Twilio**: conta paga, Elastic SIP Trunk, **número local BR** (exige pessoa jurídica: extrato do
   registro comercial + comprovante de endereço no Brasil — [regras BR](https://www.twilio.com/en-us/guidelines/br/regulatory)),
   Geo Permissions só Brasil, recarga manual.
3. **AWS**: `polly:SynthesizeSpeech` (us-east-1) no papel `prestare-voz-ec2`; segredos do tronco no SSM
   `/prestare/voz/TRONCO_*`; liberar 5060/UDP só dos IPs das operadoras no security group da EC2 de voz.
4. (Fase 3) **WhatsApp**: número próprio para chamadas (não o comercial do CRM), Business verificado.

**Decisões de produto (sugestão entre parênteses)**
5. Telefone **liga junto** com o app ou só depois de 25 s? (só depois; `modo=primeiro` para quem não usa app)
6. Tecla 1 libera **sem PIN**? (sim por padrão; `telefone_pin` opcional por condomínio)
7. Liberar pelo telefone **depois que o visitante saiu**? (não — diferente do app, que aceita até 5 min)
8. Quem paga o minuto: franquia no plano + excedente? (sim: 100/mês incluídas, R$ 0,50 excedente)
9. Síndico pode **convidar** o número de um morador sem app (o morador aceita por tecla)? (sim)
10. Emergência liga para responsável **dentro do horário de silêncio**? (sim)

**Jurídico/LGPD**
11. Texto de consentimento da ligação de confirmação (versão `t1`), política de privacidade e RIPD
    atualizados (telefone + Polly us-east-1); contrato com o condomínio citando o canal telefônico.
