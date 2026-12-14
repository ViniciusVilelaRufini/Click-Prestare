# Pendências: estado preso quando uma parte some (varredura 14/12/2026)

Varredura feita em 14/12/2026 sobre o `origin/main` 348f6896, depois de corrigir a ligação presa no facial quando o console recarregava (F5) ou sumia: o console agora encerra no `pagehide` e a central de voz tem o vigia de áudio WebRTC (`voz/src/vigia-webrtc.js`).

Todos os itens abaixo têm o mesmo defeito: uma parte do sistema some sem avisar (aparelho, central, aba, mensagem perdida) e outra fica presa num estado errado. Nenhum prende para sempre algo crítico; todos foram confirmados no código.

Os itens graves dessa mesma varredura foram corrigidos à parte:
- dois comandos de abrir no portão (relé + DTMF);
- um aparelho por usuário;
- iPhone sem aviso quando o VoIP falha;
- card ao vivo preso no iPhone.

As linhas citadas são do commit da varredura e podem ter mudado. Confira no `origin/main` antes de corrigir.

## Como ler

- **Dura**: quanto tempo o estado errado fica até algo corrigir sozinho.
- **Já existe**: a rede de segurança que limita o estrago hoje.
- **Correção**: a ideia mais simples, sem redesenho.

---

## 1. Visita com entrada e sem saída fica "no condomínio" para sempre

- **Onde:**
  - `apps/api/src/app/dashboard/dashboard.service.ts` ~257-285: a contagem de ativos não tem limite de idade.
  - `apps/api/src/app/common/visita-passagem.util.ts` ~160-219: a visita só fecha se a mesma pessoa passar de novo na mesma unidade.
  - `apps/api/src/app/facial/facial.service.ts` ~3053-3075 (`estadoDoVisitante`): não tem o teto de 24 h que o sync usa (`escolha-visita.util.ts:37`).
- **Cenário:** o visitante sai por onde não há leitor, ou a saída se perde na fila do agente (teto de 5000 eventos numa queda longa).
- **Efeitos:**
  - **Terminal no modo `auto`:** a próxima passagem vira "saída", a alternância fica invertida e o rosto pode ser retirado do aparelho. O pior caso é o prestador com término de 365 dias.
  - **Anti-passback:** marca a entrada como suspeita, ou nega no modo `hard`.
  - **Tag:** continua "em uso" (`common/tag-em-uso.util.ts:12`).
  - **Contador "Visitantes no condomínio":** fica inflado.
- **Dura:** sem prazo.
- **Já existe:** o console avisa depois de 12 h ("o estado não expira sozinho", `visitantes-page.component.ts` ~1882) e há o alerta N3 de reentrada.
- **Correção:** uma rotina com `executarComLock` que fecha, com auditoria, as visitas abertas há mais de 24 h (ou no fim da janela "liberado até"), mais o mesmo teto de 24 h em `estadoDoVisitante`.

## 2. Ligação cancelada antes de conectar continua tocando no celular

- **Onde:**
  - `apps/api/src/app/interfone/interfone-acoes.service.ts` ~1525-1544 (`encerrarPortaria`): só chama `voz.encerrar`. Se a central de voz ainda não conhece a chamada, volta `{ ok: false }` e o banco fica como está.
  - O push que toca os celulares sai na criação da chamada (~1626-1635), antes de o console entrar no Asterisk.
  - No console, `emChamada` só é preenchida depois do POST de ligar, então o `pagehide` não encerra uma ligação que ainda está "discando" (`interfone.store.ts`).
- **Cenários:**
  - Console morre ou dá F5 entre o "Ligar" e a entrada na central.
  - App morre logo depois do ligar-portaria (não existe rota de encerrar para o app em `interfone-app.controller.ts`).
  - Qualquer "ligar" durante a drenagem da central de voz num deploy (até ~5,5 min): a API cria a chamada e toca os celulares, mas a central recusa a entrada do console (`voz/src/servico.js` ~820).
  - Ligação para o facial e "Ver portão" ficam "chamando". No "Ver portão", o morador fica bloqueado por `em_andamento`.
- **Dura:**
  - Celular: até 60 s (CallKit).
  - Banco: até a varredura de órfãs (toque + ~40 s).
- **Correção:**
  - Em `encerrarPortaria`, quando `voz.encerrar` devolver false e a chamada for originada por quem pede e ainda não atendida, fechar no banco como `cancelada` (com o aviso de fim aos celulares).
  - No console, guardar o id assim que o POST responder e encerrar no `pagehide` também durante a discagem.
  - Criar uma rota de encerrar para o app.

## 3. Facial que perde energia ou rede congela a tela do console/app

- **Onde:**
  - As contas dos faciais não têm `rtp_timeout` (`voz/src/contas.js` ~14-42).
  - O vigia novo só olha os canais WebRTC (`voz/src/servico.js`, `vigiarWebrtc`).
  - Os session timers estão desligados no console e no app.
- **Cenário:** cai a energia no portão no meio da conversa. O console ou o app fica com a imagem parada e ninguém percebe que acabou.
- **Dura:** até o teto de 180 s da conversa (`voz/src/chamada.js` `maxConversaS`). O monitor IP tem o mesmo problema.
- **Já existe:** o teto de 180 s. Na conversa com a IA, o agente corta por silêncio em ~15 s.
- **Correção:** rodar `vigiarAudioRecebido` também no `canalFacial` (o facial manda áudio o tempo todo), com a mesma janela de 20 s.

## 4. Central de voz que cai sem avisar a API

- **Onde:**
  - `voz/src/index.js` ~157-160: quando a ARI esgota as tentativas, o processo sai com `exit(1)` sem chamar `encerrarTodasPorFalha`. Em SIGKILL ou falta de memória acontece o mesmo.
  - No boot, os canais órfãos são derrubados sem avisar a API (~167-174).
  - Na drenagem, o teto é de 3 s (`ciclo-de-vida.js:53`), contra ~120 s de novas tentativas do evento; com a API lenta, o "encerrada" se perde.
- **Dura:**
  - Chamada aberta até a varredura de órfãs: 7 min se atendida, 12 min se passou pela IA, 9 min na IA (`interfone.service.ts` ~70-75).
  - Ela fecha como "falha", sem duração.
  - Abrir o portão numa chamada morta fica possível até 210 s depois de atendida (risco baixo: a tela já caiu).
- **Correção:**
  - Chamar `encerrarTodasPorFalha` antes do `exit(1)`.
  - No boot, avisar a API das chamadas cujos canais foram derrubados.
- **Relacionado:** API fora por mais de 120 s quando a central manda "encerrada" faz o evento ser descartado (`servico.js` ~669-671). A varredura fecha como "falha", com resultado e duração errados.

## 5. Console esquecido aberto conta como porteiro online

- **Onde:** `apps/api/src/app/realtime/realtime.gateway.ts` ~341-348: qualquer socket com token de portaria, em qualquer aba, entra na sala de presença. Não há sinal de que alguém está olhando.
- **Cenário:** aba esquecida aberta com a tela bloqueada. A chamada toca nesse console até `toque_portaria_s` (padrão 45 s) antes de a IA entrar.
- **Pior caso:** com a IA lotada (`interfone.service.ts` ~1055-1066), a chamada é desviada para essa portaria em vez de tentar a vaga de emergência.
- **Dura:** enquanto a aba existir. Notebook dormindo cai em ~45 s pelo ping do socket.io; aba esquecida não cai.
- **Correção:** o console manda um sinal de "presente" quando há interação ou a aba fica visível, e a presença só vale com esse sinal recente (ex.: 10 min).

## 6. Facial aparece "Conectado" mesmo fora do ar

- **Onde:**
  - `interfone_registrado` só muda quando chega o informe da central de voz (`interfone.service.ts` ~1376-1405).
  - O informe não sai se a ARI estiver desconectada (`voz/src/contatos.js:65`).
  - O `vigia-voz` só avisa condomínios com IA (`plantao/vigia-voz.service.ts:57`).
- **Cenário:** a central de voz ou o Asterisk cai. O flag fica em 1 para sempre, e o console oferece "Ligar" para um facial que não atende. O painel de dispositivos mostra "Conectado".
- **Dura:** até a central voltar a mandar o informe. Com a central viva e o aparelho morto, o status cai certo em ~90 s.
- **Correção:** gravar `registrado_visto_em` a cada informe e tratar como desconectado se tiver mais de 3 min. Precisa de coluna nova, ou seja, SQL manual no RDS antes do deploy.

## 7. Durante o deploy, a mesma passagem pode contar duas vezes

- **Onde:** o cooldown de 15 s do mesmo rosto fica num `Map` por processo (`apps/api/src/app/facial/access-state.service.ts:34`, usado em `facial.service.ts` ~8057-8068). No deploy (RollingWithAdditionalBatch) rodam 2 instâncias da API por alguns minutos.
- **Cenário:** a segunda leitura do mesmo rosto cai na outra instância e não é descartada. No terminal `auto`, quem entrou pode ganhar uma "saída" segundos depois e o rosto ser retirado. É provável, mas não foi testado.
- **Dura:** só durante o deploy (minutos).
- **Correção:** levar o cooldown para `EstadoCompartilhado.criarSeAusente`, que o interfone já usa para reservas e travas.
- **Do mesmo tipo, menos grave:**
  - O throttler em memória (`app.module.ts:61`) dobra o limite com 2 instâncias e zera no restart.
  - O limite de números errados por facial (`interfone.service.ts` ~457) também dobra.
  - O aviso "pedido sem resposta" da IA é um `setTimeout` (`interfone-ia.service.ts` ~684-687) e some num deploy no meio da chamada.

## 8. Pedido do portão sem como cancelar

- **Onde:** `apps/api/src/app/interfone/interfone-pedidos.service.ts` (409 ~432). Com um pedido pendente na chamada, o console não consegue pedir de novo, e não existe rota para cancelar.
- **Cenário:** o celular do morador está mudo e o operador fica travado esperando.
- **Dura:** até 15 min (5 min depois do fim da chamada, teto de 15 min; rotina a cada 30 s).
- **Correção:** rota "cancelar pedido" para o operador e para a IA, que leva o pedido a `expirado`.
- **Do mesmo fluxo:**
  - **Tela engana no app:** a tela do pedido carrega uma vez só (`pedido_portao.dart` ~136-146). Se o push `interfone_pedido_fim` se perder, ela continua mostrando AUTORIZAR, e o toque devolve 409 "expirado". O resultado é seguro, mas a tela engana.
  - **Pedido pendente no banco:** se o CRM descontratar a central com um pedido pendente, a rotina de vencidos pula o condomínio (~361) e o pedido fica `pendente` no banco.

---

## Não verificado (conferir antes de mexer)

- **ARI sem prazo:** o ari-client não tem timeout de HTTP e a fila da chamada é serial (`servico.js` ~200-203). Uma chamada à ARI que trave impede até o teto de 180 s de ser agendado, e a chamada fica presa na central de voz.
- **Realtime sem Redis:** se uma réplica subir sem `REDIS_URL`, as salas ficam em memória e `interfone:chamada`/`interfone:fim` não chegam aos consoles conectados na outra réplica.
- **Tela da chamada no app:** quando a consulta de estado vê "encerrada", só para de consultar e não fecha a tela (`tela_chamada.dart` ~388). Depende do BYE ou da queda do WebSocket.
- **Android:** o CallKit aceito com o app fechado pode ficar preso se a tela do Flutter não abrir.
- **Relógio do facial atrasado** estende a janela de acesso da reserva de área social (`validTo` gravado no aparelho).
- **`ANTI_PASSBACK_MODE` em produção** e se o Dahua repete o evento com a pessoa parada na frente (afeta o item 7).
