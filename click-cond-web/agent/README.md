# Agente Local — Click Portaria

Faz a ponte entre a nuvem (AWS) e os dispositivos de controle de acesso
(facial, catraca, botoeira, leitores) que ficam na **rede local do condomínio**.

## Por que isso existe

O backend roda na nuvem. Os aparelhos ficam na LAN com IP privado
(`192.168.x.x`), que **não é acessível pela internet**. A nuvem não consegue
abrir conexão direta até o aparelho.

O agente resolve isso conectando **para fora**: ele faz polling da nuvem,
recebe comandos ("abra a porta", "cadastre este rosto", "ping"), executa no
aparelho da LAN e devolve o resultado. Como o tráfego é **só de saída**, não é
preciso liberar nenhuma porta no roteador do condomínio.

```
[ Condomínio - LAN ]                         [ Nuvem - AWS ]
  Facial / Catraca / Botoeira                       API
        ▲                                            ▲
        │ http LAN                                   │ HTTPS (saída)
        │                                            │
     ┌──┴───────────  Agente Local  ─────poll───────►┘
     │  (Raspberry Pi / mini PC sempre ligado)
```

## Requisitos

- Máquina sempre-ligada na mesma rede dos aparelhos. Pode ser o **PC da
  portaria**, ou um mini PC / Raspberry Pi.

Há dois jeitos de instalar. **A opção A (executável) é a recomendada** — não
precisa instalar nada na máquina da portaria.

## Opção A — Executável (.exe), sem instalar Node ⭐

O executável embute o próprio Node: é só copiar e rodar.

**1. Gere o executável** (uma vez, em qualquer máquina com Node 20+):
```bash
cd click-cond-web/agent
npm run build:exe        # gera click-agent.exe (Windows) / click-agent (Linux/macOS)
```

**2. Na máquina da portaria**, crie uma pasta (ex.: `C:\ClickAgente`) e copie:
- `click-agent.exe`
- `.env` (copie de `.env.example` e preencha — veja abaixo)
- `install-windows.bat` (opcional, para iniciar com o Windows)

**3. Configure (só 2 valores).** Você **não** precisa editar arquivo: rode o
`click-agent.exe` por uma **janela de terminal** uma vez e ele pergunta e salva
o `.env` sozinho. Ele pede:
- **URL da API** (ex.: `https://api.prestarecondominios.com.br`).
- **Um token** — no portal, **Terminais de Dispositivos** → **"Copiar URL Webhook"**
  em **qualquer** dispositivo e cole (pode colar a URL inteira). Esse único token
  gerencia **todos** os dispositivos do condomínio (modo condomínio).

> O IP/usuário/senha de cada aparelho **não** vão no agente — já ficam na nuvem
> (você cadastra uma vez no portal) e descem automaticamente.

**4. Inicie:** depois de configurado, dê dois cliques no `click-agent.exe` (ou
rode `install-windows.bat` como Administrador para iniciar junto com o Windows).

Em poucos segundos o portal mostra **"Agente conectado"** no card do device.

## Opção B — Via Node (Raspberry Pi, Linux, dev)

Requer Node.js 18+ (o agente não tem dependências npm em runtime — só para
gerar o bundle). Copie a pasta `agent/`, rode `npm run build` (gera
`dist/click-agent.cjs`), `cp .env.example .env`, preencha os mesmos campos
acima e rode `node dist/click-agent.cjs` (ou `npm start`).

## Rodar como serviço (iniciar com a máquina)

### Windows (executável)

Rode `install-windows.bat` **como Administrador**, na mesma pasta do
`click-agent.exe`. Ele registra uma tarefa que sobe o agente no boot.
Para remover: `schtasks /Delete /TN ClickPortariaAgent /F`.

### Linux (systemd)

`/etc/systemd/system/click-agent.service`:

```ini
[Unit]
Description=Click Portaria - Agente Local
After=network-online.target

[Service]
WorkingDirectory=/opt/click-agent
ExecStart=/usr/bin/node /opt/click-agent/dist/click-agent.cjs
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now click-agent
journalctl -u click-agent -f   # acompanhar logs
```

## Como os eventos chegam à nuvem (aparelho → agente → nuvem)

Nos **terminais faciais**, os eventos (rosto reconhecido) **também passam pelo
agente** — o aparelho **não** manda nada direto para a nuvem e **não** precisa
de internet nem de URL de webhook configurada nele:

- **Intelbras / Dahua**: o agente mantém aberto o stream de eventos do aparelho
  (`/cgi-bin/eventManager.cgi?action=attach`) e repassa cada acesso.
- **Hikvision**: idem, pelo `alertStream` do ISAPI.
- **Control iD**: o agente consulta o `access_logs` do aparelho a cada poucos
  segundos (polling).

Cada acesso é enviado pelo agente para a API (`POST
/api/facial/agent/condo/<token>/event`). Se a internet cair, o agente guarda
os eventos em disco (`events-queue.jsonl`) e reenvia quando a nuvem voltar; se
o agente perder o aparelho (queda de rede/energia, ou o stream fechar e
reabrir), ele relê o log interno do terminal e reenvia o que faltou, marcado
como histórico (`backlog`) — a nuvem audita com o horário original, sem
reacionar a porta.

A URL do botão **"Copiar URL Webhook"** continua servindo para duas coisas: é
de onde sai o **token** do agente (o trecho final) e é o endpoint para
aparelhos de outro tipo que saibam fazer push HTTP por conta própria. Para os
faciais das três marcas acima ela **não** deve ser configurada no aparelho.

### Status online/offline e motivo da falha

O agente pinga cada aparelho a cada ~5 s (em paralelo, prazo de 5 s por
aparelho) e reporta o status. Quando o aparelho não responde, vai junto o
**motivo**: `credencial` (usuário/senha recusados), `sem_resposta` (desligado,
IP errado, cabo), `recusado` (há uma máquina no IP, mas a porta está fechada)
ou `protocolo_inesperado` (respondeu, mas não como a marca cadastrada
responderia — marca/modelo errado ou outro equipamento naquele IP).

Os comandos (abrir porta, cadastrar rosto...) rodam **em paralelo entre
aparelhos** e **em ordem dentro do mesmo aparelho**: um terminal desligado não
atrasa a abertura do portão ao lado.

## Auto-atualização

O executável (Opção A), **em modo condomínio** (`AGENT_TOKEN`), se atualiza
sozinho: na partida e a cada 6h ele consulta a última versão publicada e, se
houver uma mais nova, baixa (só de um release `agent-v*` do repositório do
agente no github.com — o CDN de assets do GitHub só vale como redirecionamento
—, ou do host da própria API, com TLS validado de verdade), confere o SHA-256
e troca o próprio arquivo; a saída para subir a versão nova espera o fim do
ciclo de comandos em curso (um cadastro no aparelho não é cortado no meio).
Se a versão nova não conseguir completar nem um poll em 3 tentativas
seguidas, o agente reverte sozinho para a anterior, e marca essa versão como
recusada (não tenta baixá-la de novo enquanto a nuvem não publicar outra). Se
ela cair antes mesmo de rodar esse código, quem reverte é o laço de serviço
(`run-agent-service.cmd`): 3 saídas com erro com `atualizacao.json` presente
trazem o `click-agent.old.exe` de volta, e o exe antigo marca a versão como
recusada ao subir. Só age rodando como o `.exe` empacotado (Node SEA) — via
`node dist/click-agent.cjs` (Opção B) fica de fora, sem efeito nenhum. O modo
legado por dispositivo (`DEVICE_TOKENS`, sem `AGENT_TOKEN`) também fica de
fora — só o modo condomínio tem esse wiring hoje. Ver `src/core/atualizador.js`
para o protocolo completo.

**"Atualizar agora" e estado na tela:** quando o poll do condomínio traz `verificar_atualizacao: true` (botão do portal), o agente roda na hora a mesma verificação das 6h — uma por vez e no máximo uma forçada por minuto (`src/core/verificacao-forcada.js`) — e a telemetria leva `atualizacao: { estado, versao_alvo, erro, em }` (`ocioso`, `verificando`, `em_dia`, `baixando`, `instalando`, `falhou` ou `indisponivel`), enviada também a cada mudança de estado (no máximo uma por segundo), sem esperar os 60s.

**Pré-requisito para a troca funcionar de verdade:** a instalação precisa ter
um laço de reinício — `run-agent-service.cmd` com `goto loop` ao lado do exe,
gerado pelo instalador (`install-windows.bat`, ver "Rodar como serviço"
acima). Trocar o arquivo e sair não adianta nada se ninguém sobe a versão
nova em seguida; sem esse laço, o agente detecta a ausência dele e **pula a
troca**, só logando um aviso pra reinstalar pelo portal. Os dois instaladores
(`install-windows.bat` e o `instalar-agente-<condominio>.bat` do portal)
geram exatamente o `run-agent-service.cmd` versionado nesta pasta, param a
tarefa/processo antes de reescrevê-lo e tiram da tarefa o limite padrão de 72h
e as condições de bateria do `schtasks`. Rodar o instalador do portal de novo
também ATUALIZA uma instalação antiga (sempre baixa o exe atual).

### Publicando uma versão nova

1. Suba `AGENT_VERSION` em `src/versao.js` (formato `AAAA.MM.DD` ou
   `AAAA.MM.DD.N` para mais de um release no mesmo dia).
2. Gere o executável: `npm run build:exe` (dentro de `agent/`) — produz
   `click-agent.exe` e `click-agent.exe.sha256` na pasta `agent/`.
3. Publique o release no GitHub, com a tag `agent-v<versão>` (ex.:
   `agent-v2026.09.24`) e os dois arquivos como assets:
   ```bash
   cd agent
   gh release create agent-v<versao> dist/../click-agent.exe click-agent.exe.sha256 --latest
   ```
   A API (`GET /api/facial/agent/condo/:token/versao`, ver
   `apps/api/.../facial/agent-version.service.ts`) lê o último release desse
   jeito: tag `agent-v<versão>` e os assets `click-agent.exe` +
   `click-agent.exe.sha256` — nomes exatos, senão a API não reconhece o
   release como uma versão publicada (cai em "nenhuma versão disponível").
   Cache de 10 min: um release novo pode levar até esse tempo para os
   agentes verem.

## Tela inteira (forma B)

A operadora da Prestare vê e, com "Controlar", comanda pelo CRM a tela inteira
do PC onde o agente está instalado. Só existe em condomínio liberado pela
Prestare no CRM (interruptor "Tela inteira do computador", coluna
`Condominios.tela_pc_liberada`) e só no exe Windows: o build embute o ajudante
nativo `prestare-tela.exe` (C# 5, `tela-nativa/`, compilado pelo `csc.exe` do
.NET Framework 4.x que vem no Windows) como asset do SEA. Sem o asset, o agente
não declara a capacidade `tela` e nada disto roda.

- **Instalação** (`src/core/tela.js`): no primeiro poll com
  `tela.habilitada: true` de cada partida, o agente cria `tela\` ao lado do exe
  (SYSTEM e Administradores F, Usuários RX — o `.env` continua fora do alcance
  do usuário), copia `click-agent-tela.exe` (o próprio exe) e
  `prestare-tela.exe`, grava `porta.txt` e registra a tarefa `PrestareTela`
  (logon de qualquer usuário, grupo Usuários, sem elevação, uma instância por
  sessão), que roda `prestare-tela.exe --lancador`. Na primeira criação roda a
  tarefa na hora. Trocas de versão são por rename (`*.old.exe`).
- **Remoção:** 3 polls seguidos com `tela.habilitada: false` (interruptor
  desligado) mandam os ajudantes saírem e apagam a tarefa. Os arquivos ficam.
  À mão: `schtasks /Delete /TN "PrestareTela" /F`.
- **Canal local:** `127.0.0.1:8789` (`TELA_PORTA` no `.env`; ocupada → 8790 a
  8799). O agente só fala com o processo que o **sistema** confirma ser o
  `tela\click-agent-tela.exe` com o mesmo PID do `ola` (netstat + CIM,
  `src/core/tela-processo.js`); sessão do Windows e usuário vêm do sistema.
- **Início:** o poll traz `tela.iniciar` com um token curto; o agente repassa
  ao ajudante livre daquela sessão do Windows com a URL do **próprio `.env`**.
  O token nunca vai para o log.
- **No PC:** o ajudante (`click-agent-tela.exe --tela`) abre o
  `prestare-tela.exe --captura`, que mostra a faixa "Suporte da Prestare (...)
  está vendo esta tela" com o botão **Encerrar** antes de qualquer captura; só
  depois o ajudante conecta na API (socket.io, `/api/socket.io`). Encerrar
  (botão ou **Ctrl+Shift+F12**) vence mesmo sem internet. A entrada local tem
  prioridade: com mouse ou teclado físico há menos de 1 s, o comando da
  operadora é descartado. A URL da API vem do `tela\api.txt` (gravado pelo
  agente), nunca do canal local.
- **Logs:** o que o ajudante registra aparece no log do agente com o prefixo
  `[tela]` (e em `agente.registros`).
- **Build:** `npm run build:exe` compila o nativo antes do blob
  (`sea-config.gerado.json`); `node build-exe.mjs --seco` só compila e gera o
  config. Teste rápido do nativo: `dist\prestare-tela.exe --autoteste`.
- **Testes:** `npm test` compila e roda o nativo de verdade
  (`test/tela-nativa.test.js`). `PULAR_TELA_NATIVA=1 npm test` pula essa parte
  (máquina sem área de trabalho ou CI lento); os testes de fonte continuam.

## Fabricantes — status de validação

Endpoints validados contra a documentação pública dos fabricantes (jun/2026).
Validação contra documentação ≠ teste em hardware — confirme com o aparelho
físico no piloto.

| Fabricante | Comando via HTTP | Observação |
|---|---|---|
| **control_id** | ✅ validado | REST com sessão (`/login.fcgi`, `/execute_actions.fcgi`, `/user_set_image.fcgi`). Recomendado. |
| **hikvision** | ✅ validado | ISAPI (`/ISAPI/AccessControl/RemoteControl/door/1`) com **Digest auth** (automático). |
| **genérico** | ✅ | `POST /open_door` e `/persons` — para botoeiras/relés HTTP comuns. |
| **intelbras / dahua** | ✅ validado em campo (SS 3530 MF FACE W) | CGIs com **Digest auth** (`accessControl.cgi`, `AccessUser.cgi`, `AccessFace.cgi`); eventos pelo stream `eventManager.cgi?action=attach`, lidos pelo agente (não é webhook). Outros modelos/firmwares: confirmar no piloto. |
| **zkteco** | ❌ não é HTTP | Usa TCP/UDP 4370 (PULL/PUSH SDK). |
| **topdata** | ❌ não é HTTP | Usa TCP 3570 (SDK Inner). |
| **henry** | ❌ não é HTTP | Protocolo proprietário (SDK Henry). |

Para os fabricantes **❌**, o agente retorna um erro claro em vez de fingir
sucesso. Acione-os por uma **botoeira/relé HTTP genérico** acoplado, ou
implemente um bridge SDK (fora do escopo deste agente).

> ⚠️ A mesma lógica existe no backend (`facial-device-client.service.ts`, modo
> direto) — ao ajustar um fabricante, atualize os dois.
