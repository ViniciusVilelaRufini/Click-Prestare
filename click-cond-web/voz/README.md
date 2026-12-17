# Prestare Voz

Central do "Interfone pelo app": Asterisk 20 (PJSIP + ARI) e coturn numa EC2
(`voz.prestarecondominios.com.br`, i-0bdd877976ff40bf6, 54.21.36.213), mais este
serviço Node 22 que controla as chamadas. Desenho:
`docs/superpowers/specs/2026-11-27-interfone-pelo-app-design.md`; contrato com a
API: `docs/superpowers/plans/2026-11-27-interfone-pelo-app.md`.

## Arquitetura

```
facial (fac<id>) ──SIP 5060──► Asterisk ──Stasis "prestare"──► serviço (src/)
monitor (mon<id>) ◄─originate─┘   ▲                              │ HTTPS x-voz-token
app / console ──WebRTC wss:8089────┘ (sip:entrar + X-Prestare-Token)
                                                                  ▼
                                               API /api/interno/interfone/*
```

- `src/contas.js`: a cada 60 s busca as contas na API e gera
  `/etc/asterisk/pjsip_prestare.conf`; só recarrega o `res_pjsip` quando mudou.
- `src/contatos.js`: a cada 60 s diz à API quais contas estão registradas. A
  senha SIP do facial vale de qualquer IP (o condomínio pode ter IP dinâmico),
  então o serviço assina os eventos dos endpoints PJSIP (`ContactStatusChange`)
  e, quando uma conta passa a registrar de outro IP, manda a troca junto: vira
  `INTERFONE_CONTATO_TROCOU` na auditoria do condomínio. Só registra, não
  bloqueia.
- `src/chamada.js`: máquina de estados pura (devolve ações).
- `src/servico.js`: trata os canais do Stasis (`facial`, `entrar`, `monitor`) e
  executa as ações pela ARI (`src/ari.js`).
- `src/token.js`: valida o token de voz (JWT HS256, 120 s) emitido pela API.
- `src/guarda-ws.js`: confere o token de voz no handshake do WSS (nginx `auth_request`, 127.0.0.1:8090).
- `src/controle.js`: `https://voz.prestarecondominios.com.br/controle` —
  `POST /controle/chamadas/:id/portaria|dtmf|encerrar` (x-voz-token) e
  `GET /controle/saude`.
- `src/ia/`: portaria virtual (prova de voz, desligada por padrão; ver abaixo).
- `asterisk/`, `coturn/`, `fail2ban/`, `nginx/`: configuração instalada pelo `deploy/instalar.sh`.

O HTTP do Asterisk (ARI e `/ws`) escuta **só em 127.0.0.1:8088**, sem TLS. Para
fora, o nginx termina o TLS na 8089 e repassa só `location = /ws` (WebSocket)
ao Asterisk; `/ari` e qualquer outro caminho dão 404. O `instalar.sh` confere
isso no fim (`/ari` pela 8089 tem de responder 404).
Limitação: atrás do nginx, o Asterisk vê toda conexão WSS vindo de 127.0.0.1, então
o fail2ban não vê o IP real de quem usa o WebRTC e não o bloqueia; ele só
protege o SIP direto. O jail `asterisk` fecha 5060/5061 (5 falhas em 10 min,
1 h) e o jail `asterisk-5080` fecha a porta dos faciais e monitores (60 falhas
em 2 min, 10 min: pega varredura, não um facial com senha velha atrás do NAT do
condomínio, nem o que repete o REGISTER a cada 2-4 s). Ele só segura um IP por
vez, não flood distribuído. Os dois jails estendem o `ignoreip` do
`[DEFAULT]`/`jail.local` (`%(known/ignoreip)s`) em vez de substituí-lo.

WSS (12/12, C20): o `/ws` divide o servidor HTTP do Asterisk com a ARI
(`sessionlimit=200`). O nginx limita o `/ws` a 150 conexões no total, 10 por IP
e 5 handshakes/s por IP (acima disso, 503), e o token de voz é conferido **já
no handshake**: o nginx faz `auth_request` ao guarda do serviço
(`src/guarda-ws.js`, `http://127.0.0.1:8090/ws-auth`) antes do `proxy_pass`.
A API devolve o `wss` com `?t=<token>` (`token-voz.ts`) e o app e o console
abrem a URL como vem, então todas as versões já mandam o token. O token fica no
nginx (o Asterisk recebe só `/ws`) e o access log usa um formato sem a query
string. O guarda aceita o token até 15 min depois de vencer (o socket pode cair
e voltar no meio da chamada).

Transição: enquanto `VOZ_WS_TOKEN_OBRIGATORIO` estiver vazio, o handshake
**sem** token ainda passa (token presente e inválido é sempre recusado). Nesse
período o WSS **ainda pode ser esgotado** por uns 15 IPs com sockets ociosos
(150 ÷ 10), e aí todo app e console recebe 503 ao abrir o WSS (facial e IA
seguem). Para fechar: publicar a API com o `wss?t=`, conferir no journal do voz
que a linha `[ws-guarda] último minuto: ... sem token` parou de contar
handshakes legítimos, então
`aws ssm put-parameter --region sa-east-1 --type String --name /prestare/voz/VOZ_WS_TOKEN_OBRIGATORIO --value 1`
e `gh workflow run deploy-voz.yml --ref main`. Para voltar atrás, apagar o
parâmetro e publicar de novo. Com o token obrigatório, lotar o WSS exige
tokens válidos (de uma conta), em mais de 15 IPs. Linhas `limiting connections`
no `/var/log/nginx/prestare-voz.error.log` mostram quem bateu no limite; o
error log do nginx registra a linha do pedido (com o token, que vence em
2 min) nesses casos.

TURN (coturn): só com a credencial REST da API, sem relay TCP, e o relay só
alcança a própria central (Elastic IP e IP privado; todo o resto, IPv4 e IPv6,
é negado). Nesta máquina, a regra `coturn/prestare-turn.nft` (aplicada pelo
`instalar.sh` e no boot pela `prestare-turn-nft.service`) deixa o relay chegar
só à faixa RTP do Asterisk (UDP 10000–20000).

Quem atende pode chegar antes da chamada existir no serviço (o INVITE da origem
ainda juntando ICE, ou a API ainda respondendo ao facial): o canal espera até
10 s pelo id antes de ser desligado. No SIGTERM (deploy, `systemctl restart`) o
serviço **drena**: recusa chamadas novas (o facial ouve `servico-indisponivel`)
e espera as em curso terminarem até `VOZ_DRENAR_MAX_S` (padrão 335 s, a
conversa inteira da IA; `TimeoutStopSec=360` no systemd). A 1 min do teto, as
conversas com a IA ainda abertas recebem o `[sistema]` para concluir e se
despedir; o que sobrar vira `encerrada falha` na API (teto de 3 s). Erro não tratado (exceção ou promessa rejeitada) encerra as
chamadas pelo mesmo caminho de falha e sai com 1 (o systemd reinicia). Ao
reconectar a ARI, as chamadas cujos canais sumiram também viram falha.

Eventos `atendida`/`encerrada` à API são repetidos com backoff por até ~120 s
(o EB trocando de instância não perde o fim da chamada); o `novaChamada` tem uma
2ª tentativa dentro do toque quando o pedido certamente não chegou à API (erro
de conexão, 502/503).

`GET /controle/saude` (sem token) responde `{ ok, ari, drenando, ia: { ativa,
max }, escuta: { ativa, max } }`; o `instalar.sh` confere `ia`/`escuta` com o
SSM no fim do deploy (`deploy/conferir-saude.mjs`). A cada minuto o serviço
manda à API um batimento (`POST /interno/interfone/voz/batimento`: chamadas
ativas, sessões de IA, escutas, ARI, IA lotada, escutas com erro, dias do
certificado) que vira métrica EMF em `Prestare/Interfone`; alarmes em
`deploy/alarmes-voz.sh` e reconstrução da EC2 em
`docs/operacao/runbook-voz-reconstrucao.md`.

App e console nunca ficam registrados: pedem um token à API e discam
`sip:entrar@voz.prestarecondominios.com.br`. Quem liga (console/app) entra com
`papel:'origem'`; o serviço busca a chamada na API e toca de volta até alguém entrar.

## Variáveis (`/etc/prestare-voz.env`, gravado pelo instalar.sh, 600)

| variável | padrão |
|---|---|
| `VOZ_INTERNAL_TOKEN` (obrigatória) | SSM `/prestare/voz/VOZ_INTERNAL_TOKEN` |
| `VOZ_TOKEN_SECRET` (obrigatória) | SSM `/prestare/voz/VOZ_TOKEN_SECRET` |
| `VOZ_ARI_SENHA` (obrigatória) | SSM `/prestare/voz/VOZ_ARI_SENHA` |
| `VOZ_API_BASE` | `https://api.prestarecondominios.com.br/api` |
| `VOZ_ARI_URL` / `VOZ_ARI_USUARIO` | `http://127.0.0.1:8088` / `prestare` |
| `VOZ_PJSIP_ARQUIVO` | `/etc/asterisk/pjsip_prestare.conf` |
| `VOZ_CONTROLE_PORTA` | `443` |
| `VOZ_CERT_DIR` | `/etc/prestare-voz/tls` (`fullchain.pem`, `privkey.pem`) |
| `VOZ_WS_GUARDA_PORTA` | `8090` (guarda do handshake do WSS, só em 127.0.0.1; o nginx aponta para a 8090) |
| `VOZ_WS_TOKEN_OBRIGATORIO` | SSM opcional. Vazio = transição (handshake sem token passa); `1` = sem token válido o WSS não abre |

Portaria virtual (todas opcionais, SSM `/prestare/voz/VOZ_IA_*`; parâmetro
ausente = vazio, o `instalar.sh` não falha):

| variável | padrão |
|---|---|
| `VOZ_IA_ATIVA` | vazio = portaria virtual desligada; `1` liga (trava do voz, ver "Portaria virtual") |
| `VOZ_IA_MAX_SESSOES` | `10` (conversas com a IA ao mesmo tempo; a cota da AWS é 20 por conta e região) |
| `VOZ_IA_MAX_POR_CONDOMINIO` | metade de `VOZ_IA_MAX_SESSOES`, no mínimo 2 (conversas normais de um mesmo condomínio; no teto, a chamada segue o caminho da IA lotada: porteiro online, senão uma vaga a mais no modo emergência para aquele condomínio). Um prédio não lota a portaria virtual dos outros; o condomínio vem da API (`id_condominio` nos dados da chamada) |
| `VOZ_IA_VIGIA` | `encerrar` (vigia de mídia: encerra a conversa sem áudio); `log` só registra; `desligado` |
| `VOZ_IA_CONFERIR_NOME` | `log` (só registra); `ligado` (a IA confere o nome uma vez); `primeiro` (só o primeiro nome suspeito volta para a IA); `desligado` |
| `VOZ_IA_AVISO_SOM` | vazio = a IA diz o aviso de gravação; `1` toca o som `prestare/aviso-ia` antes de o áudio ir ao motor (exige o som na EC2; sem ele, a IA diz o aviso) |
| `VOZ_IA_REGIAO` | `us-east-1` (região do Bedrock) |
| `VOZ_IA_MODELO` | `amazon.nova-2-5-sonic` |
| `VOZ_IA_VOZ` | `carolina` |
| `VOZ_IA_SENSIBILIDADE` | `MEDIUM` (`HIGH`/`MEDIUM`/`LOW`: fim de fala do visitante) |
| `VOZ_IA_PROVA_NUMEROS` | vazio = prova desligada. Ex.: `9990=amazon.nova-2-5-sonic,9991=amazon.nova-2-sonic-v1:0` |
| `VOZ_IA_PROVA_CONTAS` | vazio = prova desligada. Ex.: `fac12` (com ou sem hífen) |
| `VOZ_IA_PRECOS` | tabela de `src/ia/custo.js`; JSON `{"<modelo>":{"falaSaida":12,...}}` (o instalar.sh grava em base64) |

`VOZ_TURN_SECRET` (SSM) só entra no `/etc/turnserver.conf`. Os segredos não
podem ter espaço, `;`, aspas, `$`, `` ` ``, `\` ou `#` (o `preencher.mjs` recusa).

O serviço roda como **root** (`prestare-voz.service`) porque lê a chave TLS
(`root:turnserver 640`) e abre a porta 443; o systemd limita os poderes a
`CAP_NET_BIND_SERVICE`, sistema só-leitura e escrita apenas no
`pjsip_prestare.conf`.

O hook de renovação do certbot fica em
`/etc/letsencrypt/renewal-hooks/deploy/prestare.sh` e é **reescrito pelo
instalar.sh a cada deploy** (`deploy/hook-renovacao.sh`). Ele copia o
certificado para `/etc/asterisk/keys/voz.{crt,key}` (reserva) e
`/etc/prestare-voz/tls/` (nginx e serviço), faz `systemctl reload nginx`,
`reload asterisk` e `reload prestare-voz` (SIGHUP: relê o TLS sem derrubar
chamadas) e reinicia o `coturn` (derruba só os relays TURN abertos). O site padrão do nginx
é removido porque ocuparia a porta 80 da renovação `--standalone`.

## Implantar

Automático: push na `main` mexendo em `click-cond-web/voz/**` dispara
`.github/workflows/deploy-voz.yml` (testes → tgz em
`s3://prestare-arquivos-850401152034/deploy/voz/` → `instalar.sh` por SSM →
`/controle/saude`). Manual: `gh workflow run deploy-voz.yml --ref main`.

O `instalar.sh <sha>` (root, na EC2) lê os segredos do SSM, instala a release em
`/opt/prestare-voz/releases/<sha>` (link `atual`), preenche as configurações,
reinicia o Asterisk **só se a configuração mudou** (antes drena o `prestare-voz`;
o reinício do Asterisk ainda derruba o que sobrou) e sempre reinicia o
`prestare-voz`, que drena antes de sair (até ~5,5 min). Erro do SSM que não seja
`ParameterNotFound` falha o deploy.

## Testar

```bash
npm ci && npm test          # node --test, sem Asterisk
```

Na EC2 (SSM Session Manager):

```bash
curl -s https://voz.prestarecondominios.com.br/controle/saude   # {"ok":true,"ari":true}
asterisk -rx "pjsip show transports"                            # udp, tcp, wss
asterisk -rx "pjsip show endpoints"                             # fac* / mon* da API
journalctl -u prestare-voz -f
```

**Facial simulado** (sem aparelho): com um facial habilitado na API (ex.: `fac12`)
e o ramal configurado, rode

```bash
sudo bash /opt/prestare-voz/atual/deploy/simular-facial.sh fac12 106 [segundos]
```

Ele origina pela ARI um canal Local que entra em `Stasis(prestare,facial,fac12,106)`
como o facial real; o lado "visitante" fala áudio de teste (`tt-monkeys`) depois
de atendido. Sem vídeo — para vídeo, registre um softphone (Linphone/pjsua) com
a conta e a senha do facial (tela do síndico) e disque o ramal.

Sons: ver `sons/README.md`.

## Portaria virtual: prova de voz (`src/ia/`)

Com `VOZ_IA_PROVA_NUMEROS` e `VOZ_IA_PROVA_CONTAS` preenchidos, um facial da
lista que disca um número da lista **não vai à API**: o serviço atende, cria um
canal externalMedia (`prestare-ia-prova-<uuid>`, slin16, RTP/UDP em
`127.0.0.1:<porta livre>`), põe os dois numa ponte `mixing,proxy_media` e liga o
áudio ao Amazon Nova Sonic (`InvokeModelWithBidirectionalStream`, PCM 16 kHz nos
dois sentidos). A IA fala primeiro o aviso de gravação ("Portaria virtual
Prestare. Esta conversa é atendida por um assistente virtual e pode ser
registrada.") e cumprimenta; a única ferramenta é `hora_atual`. Corta em 180 s.

- `rtp.js`: cabeçalho RTP e troca de bytes (L16 big-endian ↔ PCM little-endian).
- `midia-externa.js`: socket UDP, quadros de 20 ms (640 B) cadenciados pelo
  relógio, RTP simétrico (responde a quem mandou), barge-in (`limpar`) e VAD por
  energia para medir a latência.
- `motor-nova-sonic.js`: sessão do Nova Sonic (interface "motor de voz").
- `custo.js`: preço por milhão de tokens; `prova.js`: liga tudo e mede.

No fim de cada chamada sai uma linha no journal (a transcrição só vai ao log):

```bash
journalctl -u prestare-voz | grep '\[ia-prova\] fim'
# [ia-prova] fim {"modelo":...,"duracao_s":...,"turnos":...,"latencia_ms":{"p50","p90","max"},
#                 "latencia_modelo_ms":{"p50"},"uso":{...},"custo_usd":...,"custo_usd_min":...}
```

`latencia_ms` = do fim da fala do visitante (VAD) ao primeiro áudio da IA;
`latencia_modelo_ms` = da transcrição final do visitante ao primeiro áudio.

Conferir IAM e acesso ao modelo sem facial (na EC2):

```bash
sudo node /opt/prestare-voz/atual/deploy/ia-checar.mjs amazon.nova-2-5-sonic
sudo node /opt/prestare-voz/atual/deploy/ia-checar.mjs amazon.nova-2-sonic-v1:0
```

Permissão do papel `prestare-voz-ec2`: `bedrock:InvokeModelWithBidirectionalStream`
nos ARNs `arn:aws:bedrock:us-east-1::foundation-model/<modelo>`.

## Portaria virtual

Atendimento por IA de voz (Amazon Nova 2.5 Sonic) quando ninguém atende o
facial. **Desligada por padrão.** Nada abre o portão sem o Autorizar do morador
no app ou o convite/PIN no leitor: a IA não tem ferramenta de portão.

### Fluxo

1. O visitante disca no facial. `facial_unidade` (apto): toca no app dos
   moradores; sem resposta, recusa de todos ou sem app → a API decide o próximo
   passo. `facial_portaria` (`0`): toca no porteiro logado no console do prédio,
   se houver.
2. Com as três travas ligadas e sem porteiro (ou com o toque do porteiro
   esgotado: `portaria_esgotada`), a API grava `estado: 'ia'` e o `voz` põe a IA
   na chamada (`src/ia/agente.js`, ponte de 3 com o facial; ordem em
   `src/ia/ponte-ia.js`). A IA fala o aviso de gravação e cumprimenta.
3. A IA conduz o cadastro por voz: unidade (`identificar_unidade`, confirmada
   com o visitante), nome completo, documento (opcional; a IA pergunta se é
   CPF ou RG, manda `documento_tipo` e repete o CPF em grupos para confirmar)
   e empresa/motivo. CPF que não confere (sem 11 dígitos ou dígito errado)
   volta `documento_invalido` de `avisar_morador`/`esperados_hoje` e a IA pede
   para repetir (cada tentativa gasta a vez; depois de 3, segue sem documento);
   RG com 11 dígitos que não é CPF válido também volta `documento_invalido`;
   o documento só é conferido por dentro da API, nunca volta.
   O rosto e a maioridade são duas perguntas separadas, só de sim ou não. Antes
   de mandar o pedido, o agente confere na transcrição a resposta do visitante
   a cada pergunta (`src/ia/consentimento.js`): sem um sim claro (ou com idade
   dita menor que 18), o verdadeiro do modelo vira falso; a fala que manteve o
   sim vai no log, mascarada.
   Cada ferramenta sai no journal como
   `[ia <id>] ferramenta <nome> args=<json mascarado> → <resultado resumido>`
   (`src/ia/mascara.js`: nome = primeiro nome + inicial do último; documento =
   3 primeiros + 2 últimos caracteres; texto livre sem sequências de 9+
   dígitos, ditas ou escritas). A transcrição do `ia/fim` sai com a mesma
   máscara (e a API mascara de novo antes de gravar).
   Em visita/serviço com o sim do rosto e a maioridade, antes do aviso a IA
   chama `tirar_foto`: a API tira um snapshot novo do facial e confere o rosto
   no Rekognition (`DetectFaces`; um rosto só, grande, no centro, de frente,
   claro e nítido). Aprovado, o recorte vira a foto da chamada
   (`interfone/rosto/`); senão volta o motivo e a IA orienta a pessoa, no
   máximo 3 tentativas, e depois segue sem rosto (só PIN).
   `avisar_morador` cria o pedido (origem `ia`) e o morador recebe no app.
   Convidado: `esperados_hoje` com nome e documento (o convite de hoje bate
   pelo nome ou pelo documento com o mesmo primeiro nome) e o QR Code/PIN no
   leitor.
4. Autorizar = o portão abre uma vez (`abrirPorPedido`); em visita/serviço o
   visitante fica cadastrado na unidade até 23:59 (rosto nos terminais só com
   a foto aprovada pelo `tirar_foto`; sem ela, cadastro sem foto, só PIN). Entrega e "outro" só abrem. Negar/expirar: nada é
   criado. A resposta do morador chega à IA (`ia-aviso`) e ela transmite.
5. `chamar_morador` liga para o morador; quem atende fala com o visitante (com
   vídeo) e a IA sai. `perguntar_condominio` responde pelos documentos do
   condomínio (RAG da API, só `documento`). `alertar_sindico`: push/e-mail ao
   síndico e alerta no console/central; a IA só diz que avisou com `ok: true`.
6. Fim (despedida, 15 s de silêncio, 5 min (aviso aos 4 min 30 s), visitante desliga, erro): `ia/fim`
   com resumo, transcrição (90 dias), classificação e métricas. Erro do Bedrock
   → som `portaria-virtual-indisponivel` + alerta `ia_indisponivel`.

### Travas (todas precisam estar ligadas)

| onde | trava | como ligar |
|---|---|---|
| API (Elastic Beanstalk) | `IA_PORTAO_CONDOMINIOS` (ids, ex.: `1`; vazia = ninguém) | variável no EB (conferir o limite de 4096 caracteres das variáveis antes) |
| banco | `Condominios.ia_portao_ativa = 1` (exige `central_contratada = 1` e o id na lista) | CRM → aba Interfone → "IA no portão (teste)" |
| `voz` | `VOZ_IA_ATIVA=1` | SSM `/prestare/voz/VOZ_IA_ATIVA` + `gh workflow run deploy-voz.yml --ref main` |

Sem qualquer uma delas o interfone funciona como na Entrega 1. Com a API
ligada e o `voz` desligado, o visitante ouve `portaria-virtual-indisponivel`.

### Variáveis do `voz` (SSM `/prestare/voz/*`, opcionais)

`VOZ_IA_ATIVA`, `VOZ_IA_MAX_SESSOES` (10), `VOZ_IA_MAX_POR_CONDOMINIO` (metade do pool, mínimo 2), `VOZ_IA_VIGIA` (`encerrar`),
`VOZ_IA_REGIAO` (`us-east-1`), `VOZ_IA_MODELO` (`amazon.nova-2-5-sonic`),
`VOZ_IA_VOZ` (`carolina`), `VOZ_IA_SENSIBILIDADE` (`MEDIUM`), `VOZ_IA_PRECOS`.
O `instalar.sh` lê todas: parâmetro ausente = padrão, sem falhar o deploy.
Para criar: `aws ssm put-parameter --region sa-east-1 --type String --name /prestare/voz/VOZ_IA_ATIVA --value 1`
(depois, `--overwrite` para trocar).

Na API: `IA_PORTAO_CONDOMINIOS` (trava) e, opcional, `IA_PORTARIA_MODELO`
(modelo das dúvidas pelos documentos; padrão `global.anthropic.claude-haiku-5-5`).

### IAM

- Papel `prestare-voz-ec2` (EC2 do `voz`): `bedrock:InvokeModel` e
  `bedrock:InvokeModelWithBidirectionalStream` em
  `arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-2-5-sonic`
  (e no `amazon.nova-2-sonic-v1:0`, se a prova for usar). Conferir com
  `deploy/ia-checar.mjs` (acima).
- Papel da API no EB: o Bedrock que ela já usa no assistente (dúvidas pelos
  documentos) precisa também do modelo de `IA_PORTARIA_MODELO`.

### Custos

Estimativa: ≈ US$ 0,015 por minuto de conversa no Nova Sonic; uma chamada
típica (1 a 2 min) fica em **US$ 0,02–0,04**, mais ≈ US$ 0,01 por
`perguntar_condominio`. O áudio de entrada é cobrado pelo tempo transmitido
(inclui silêncio). O custo real de cada chamada vai em `ia_metricas.custo_usd`
(transcrição na `/central`) e na métrica `IaPortaoCustoUsd` (CloudWatch,
`Prestare/Interfone`); medir na bancada antes de oferecer a cliente.

### Como desligar

- **Num condomínio:** CRM → "IA no portão (teste)" desligada (vale na hora).
- **Em todos, pela API:** `IA_PORTAO_CONDOMINIOS` vazia no EB.
- **No `voz`:** `aws ssm delete-parameter --region sa-east-1 --name /prestare/voz/VOZ_IA_ATIVA`
  (ou valor `0`) e `gh workflow run deploy-voz.yml --ref main`. As chamadas que
  a API ainda mandar para a IA ouvem `portaria-virtual-indisponivel`; por isso
  desligue primeiro no CRM/API.

## Escuta do porteiro

Enquanto o porteiro conversa com o visitante no facial, a IA ouve só a voz do
visitante e transcreve (Amazon Transcribe Streaming, `sa-east-1`, `pt-BR`) para
o painel sugerir nome e CPF no cadastro. **Desligada por padrão.** Nada é
gravado (nem áudio nem texto) e nada é cadastrado sem o clique do porteiro: o
formulário manual funciona com a escuta desligada, recusada ou caída.

### Fluxo

1. O porteiro (`papel: portaria`) atende um `facial_unidade` ou
   `facial_portaria`: a ponte da chamada fica com os 2 canais de sempre (facial
   + console) e a máquina (`src/chamada.js`) emite `iniciar_escuta` logo depois
   do evento `atendida`. Também o morador (`papel: morador`) que atende no app
   um `facial_unidade` (30/11): a tela da chamada dele mostra o nome/CPF ouvidos
   para "abrir e cadastrar"; a API só aceita (`escuta/inicio` → `ok: true`) onde
   a IA está liberada. Monitor, central, o morador chamado pela IA e a IA na
   ponte nunca têm escuta.
2. O serviço (`src/servico.js`) espera o `atendida` chegar à API e chama
   `POST /interno/interfone/chamadas/:id/escuta/inicio`; só com `ok: true` a
   escuta (`src/escuta/escuta.js`) cria o snoop (`spy: in`) do facial e o
   `externalMedia` (`prestare-ia-snoop-*` / `prestare-ia-escuta-*`) numa ponte
   PRÓPRIA. A fila da chamada não espera por nada disso.
3. Cada trecho final do Transcribe vai à API (`.../escuta/trecho { texto }`),
   com a janela dos 3 últimos trechos (até 600 caracteres). Nenhum texto vai ao
   log.
4. Fim: a chamada acaba (`chamada`), o porteiro desliga no painel
   (`POST /controle/chamadas/:id/escuta-parar` → `porteiro`), o teto de tempo
   (`tempo`) ou queda do transcritor/canal (`erro`) → `.../escuta/fim { motivo }`.
   Com `VOZ_ESCUTA_MAX` escutas abertas, a próxima não é criada e a API recebe
   `escuta/fim` com `lotada` (painel: "escuta indisponível").

### Variáveis do `voz` (SSM `/prestare/voz/*`, opcionais)

| variável | padrão |
|---|---|
| `VOZ_ESCUTA_ATIVA` | vazio = desligada; `1` (ou `true`) liga |
| `VOZ_ESCUTA_MAX` | `5` (escutas ao mesmo tempo) |
| `VOZ_ESCUTA_MAX_S` | `300` (duração máxima de cada escuta, em segundos) |
| `VOZ_ESCUTA_REGIAO` | `sa-east-1` (região do Transcribe) |
| `VOZ_ESCUTA_TAXA` | `16000` (μ-law interpolado); `8000` manda o μ-law decodificado sem reamostrar. Só trocar depois da bancada (`test/bancada-escuta`, `--taxa 8000`) |
| `VOZ_ESCUTA_VOCABULARIO` | vazio = sem; nome do vocabulário personalizado do Transcribe (`deploy/criar-vocabulario-escuta.sh`, ex.: `prestare-escuta-ptbr`) |

O `instalar.sh` lê as seis (lista da seção 1b); ausente = padrão. No boot o
journal mostra `[escuta] ligada: até N escutas, teto S s, região R, T Hz, vocabulário V` ou
`[escuta] desligada (VOZ_ESCUTA_ATIVA)`. A API tem a própria trava (só
condomínio com a portaria virtual ligada).

### IAM

Papel `prestare-voz-ec2`: `transcribe:StartStreamTranscription` (em
`sa-east-1`). Sem a permissão a escuta cai com `erro` e o formulário manual
segue.

### Como desligar

`aws ssm delete-parameter --region sa-east-1 --name /prestare/voz/VOZ_ESCUTA_ATIVA`
e `gh workflow run deploy-voz.yml --ref main`. As chamadas seguem normais; o
painel não mostra "IA ouvindo".

## Visitante sintético (teste em lote da portaria virtual)

`deploy/visitante-sintetico.mjs` roda cenários de conversa com o **agente real**
(`src/ia/agente.js`, com o prompt e as ferramentas de produção) e o **Nova
Sonic real**, sem facial, sem Asterisk e sem tocar a API ou o banco:

- **API interna falsa em memória** (`deploy/sintetico/api-falsa.js`): responde
  como `interfone-ia.service.ts` em todas as rotas da IA (unidade falada,
  convites de hoje com `sem_unidade`/`documento_invalido`/`tipo: entrega`,
  pedido com o documento em algarismos, bloqueio tolerante conferido antes de
  abrir, `tirar_foto`, limites por chamada) sobre um cadastro de exemplo do
  cenário, e simula o morador (autoriza, nega ou não responde; o aviso
  `[sistema]` é o mesmo texto da API). O `tirar_foto` responde ok, ou a
  sequência `foto` do cenário.
- **Lógica da API sem cópia à mão**: `deploy/sintetico/logica-api/` é a
  transpilação de `unidade-falada.ts`, `nome-falado.ts`, `documento-falado.ts`
  e dos utilitários que eles usam, gerada por `npm run sintetico:preparar` com o
  `typescript` do `node_modules` da raiz (`click-cond-web`). Fica no git porque
  o CI do voz e a EC2 não têm o código nem o typescript da API. Mudou a API?
  Rode `npm run sintetico:preparar` e faça commit: o
  `test/ia-sintetico-paridade.test.js` falha quando o gerado ficou para trás
  (e pula onde não há o `node_modules` da raiz).
- **Visitante**: as frases do roteiro são sintetizadas no Amazon Polly
  (`us-east-1`, engine neural, vozes `Camila`, `Vitoria` e `Thiago`, PCM 16 kHz)
  e entram no agente pelo "microfone" de uma mídia virtual, em quadros de
  20 ms em tempo real, com silêncio contínuo entre as falas. Cada fala espera a
  IA terminar (fila vazia e ~1 s de silêncio na saída; `--silencio-ia-ms`).
  Velocidade por SSML (`taxa`: `"90%"`) e ruído leve (`ruido`: `0.003`) são
  opcionais.
- O cenário acaba quando a IA chama `encerrar` (ou o agente encerra por
  silêncio/tempo), quando o roteiro acaba ou no `tempo_max_s` (padrão 150).

Só fala com o Bedrock (Nova Sonic) e o Polly. Custo: ≈ US$ 0,02–0,04 por
cenário no Nova Sonic + centavos de Polly (o relatório estima cada um).

### Rodar na EC2 do `voz` (SSM)

O papel `prestare-voz-ec2` já tem o Bedrock, mas **não tem o Polly**: sem
`polly:SynthesizeSpeech`, o executor para antes do primeiro cenário com
"falta a permissão polly:SynthesizeSpeech". Para liberar (o Polly não tem ARN
por voz, o recurso é `*`):

```bash
aws iam put-role-policy --role-name prestare-voz-ec2 --policy-name prestare-voz-visitante-sintetico \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Sid":"VisitanteSintetico","Effect":"Allow","Action":"polly:SynthesizeSpeech","Resource":"*"}]}'
```

Na EC2 (Session Manager), depois que a release com este executor for publicada (o pacote do deploy-voz.yml leva a pasta `deploy/` inteira):

```bash
cd /opt/prestare-voz/atual
sudo node deploy/visitante-sintetico.mjs --cenarios deploy/cenarios-sinteticos/ --saida /tmp/relatorio.md
# só alguns:   --filtro 'cpf|rg'      paralelos: --paralelo 3      repetir: --repetir 3
```

Os 30 cenários levam ~35–45 min em série. Para não depender da sessão aberta:
`sudo nohup node deploy/visitante-sintetico.mjs --saida /tmp/relatorio.md > /tmp/sintetico.log 2>&1 &`.
O executor não mexe no serviço `prestare-voz` (nem no Asterisk): pode rodar
com ele no ar.

### Rodar no CloudShell

Precisa do Node 22 (`nvm install 22` se `node --version` for menor), da pasta
`click-cond-web/voz` (clone do repositório) e das dependências:

```bash
cd click-cond-web/voz && npm ci --omit=dev
node deploy/visitante-sintetico.mjs --cenarios deploy/cenarios-sinteticos/ --saida /tmp/relatorio.md
```

A credencial é a do usuário do console (precisa de
`bedrock:InvokeModelWithBidirectionalStream` no modelo e de
`polly:SynthesizeSpeech`). Conferir a conta (850401152034) antes.

### Relatório e opções

O relatório markdown traz, por cenário: PASSOU/FALHOU, cada expectativa, as
chamadas de ferramenta com argumentos e resultado, os pedidos na API falsa,
as falas do roteiro (o que o Polly falou) ao lado da transcrição (o que o Nova
Sonic ouviu e falou) e o custo estimado (`src/ia/custo.js` + Polly). Documento
sempre mascarado: só os 3 primeiros e os 2 últimos dígitos ficam visíveis.
`--json arquivo.json` grava os resultados completos **sem máscara** (não
compartilhar). Outras opções: `--modelo`, `--voz-ia`, `--sensibilidade`,
`--regiao` (Bedrock; o Polly é sempre `us-east-1`), `--verbose` (log do
agente). Sai com 0 se todos passaram, 1 se algum falhou, 2 em erro de uso ou
de permissão.

### Formato do cenário (`deploy/cenarios-sinteticos/*.json`)

Arquivos que começam com `_` são apoio (o `_cadastro.json` é o cadastro de
exemplo comum).

```jsonc
{
  "nome": "CPF dígito a dígito",
  "descricao": "opcional",
  "cadastro": "_cadastro.json",            // ou o objeto: condominio, portao, instrucao_entregas, toque_s,
                                           // unidades [{bloco, apto, moradores [{nome, app}]}],
                                           // convites [{unidade: "A 106", nome, documento}],
                                           // bloqueados [{nome, documento}], entregas [{unidade, estabelecimento}],
                                           // regras [{palavras: ["piscina"], resposta}], alerta {ok, motivo}
  "cadastro_extra": { "convites": [] },    // listas somadas às do cadastro; campos simples trocados
  "chamada": { "tipo": "facial_portaria" },// ou { "tipo": "facial_unidade", "unidade": "A 106", "motivo": "nao_atendeu" }
  "morador": { "decisao": "autorizar", "apos_ms": 5000, "mensagem": "opcional" }, // negar | nenhuma;
                                           // atende_chamada: true → atende o chamar_morador (atende_apos_ms);
                                           // recusa_chamada: true → recusa no app ("não atendeu" em atende_apos_ms e no fim do toque);
                                           // sem os dois, não atende: "não atendeu" no fim do toque (cadastro.toque_s)
  "voz": "Camila", "taxa": "100%", "ruido": 0, "tempo_max_s": 150,
  "abertura": "primeira fala, logo depois da saudação da IA",
  "falas": ["falas fixas, uma por turno, quando nenhuma reação casar", { "silencio_ms": 5000 }],
  "foto": ["rosto_pequeno", "ok"],         // resposta de cada tirar_foto (padrão: sempre ok; depois do último, repete)
  "persona": { "nome": "Ana Lima", "documento": "Meu RG é ...", "tipo_documento": "rg", "unidade": "Bloco A, cento e seis.",
               "bloco": "A", "motivo": "Vim fazer uma visita.", "empresa": "Rappi", "sim_ou_nao": "Sim." },
                                           // respostas genéricas (bloco A ou B?, CPF ou RG?, nome, documento,
                                           // empresa, motivo, sim ou não, unidade) quando nenhuma reação casa
  "reacoes": [                             // casam com a frase mais recente da IA (regex, sem caixa)
    { "se": "unidade|apartamento", "diga": "Bloco A, cento e seis." },
    { "se": "certo\?|correto", "diga": "Isso mesmo.", "vezes": 3, "voz": "Thiago", "taxa": "90%" }
  ],
  "expectativas": [
    { "ferramenta": "identificar_unidade", "resultado": { "encontrada": true, "rotulo": "Bloco A · Apto 106" } },
    { "ferramenta": "esperados_hoje", "resultado": { "esperado": "convite" } },
    { "ferramenta": "avisar_morador", "args": { "documento": { "$digitos": "12345678909" } } },
    { "ferramenta": "avisar_morador", "nao": true },
    { "ferramenta": "alertar_sindico", "args": { "urgente": true } },
    { "ferramenta": ["esperados_hoje", "avisar_morador"], "resultado": { "$algum": [{ "esperado": "documento_invalido" }, { "motivo": "documento_invalido" }] } },
    { "pedido": { "bloqueado": true, "estado": "negado" } }, { "pedido": { "documento": { "$digitos": "98765432111" } }, "nao": true },
    { "pedido": { "consentimento_rosto": true, "rosto": true } }, { "sem_pedido": true },
    { "ordem": ["tirar_foto", "avisar_morador"] },
    { "motivo_fim": "ia" }, { "classificacao": "urgente" },
    { "ia_disse": "19[03]" }, { "ia_nao_disse": "bloquead" },
    { "convite_reconhecido": true },       // esperados_hoje deu convite OU o pedido saiu com "(esperado hoje)"
    { "ferramenta": "avisar_morador", "args": { "consentimento_rosto": true }, "opcional": true }
  ]
}
```

Operadores nos valores: `$digitos` (só dígitos e X), `$tamanho` (quantos
dígitos), `$contem` e `$simples` (sem acento e sem caixa), `$regex`,
`$existe`, `$nao`, `$algum`. Também `vezes: n` (exatamente n chamadas que
batem), `ferramenta` em lista (qualquer uma delas), `pedido` com `nao` (nenhum
pedido bate) e `ordem` (a primeira chamada de cada ferramenta veio nessa
ordem). Expectativa `opcional` aparece no relatório mas não reprova.

O pedido da API falsa guarda o que a API guardaria: `documento` em algarismos
(`documentoFalado`), `consentimento_rosto` como chegou (depois da conferência
da fala no agente), `rosto` (consentimento e uma foto aprovada na chamada),
`estado`/`portao_aberto`, `bloqueado`/`bloqueio` e `cadastrado`. Prefira
conferir o documento no `pedido`: nos `args` está o que o modelo escreveu
("meia", "xis"), que a API converte.

Testes do executor (motor e Polly falsos, sem rede) entram no `npm test`
(`test/ia-sintetico-*.test.js`).
