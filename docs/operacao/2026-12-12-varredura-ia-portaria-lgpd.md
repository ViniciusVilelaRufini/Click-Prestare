# Varredura da portaria virtual com IA: segurança, LGPD e bugs (11–12/12/2026)

Pedido do dono (11/12, noite): a IA está virando o porteiro; tem de estar profissional, dentro da LGPD e sem falhas. Analisar o banco de produção pelo CloudShell, corrigir com subagentes e publicar.

## 1. O que o banco de produção mostrou (RDS, 46 chamadas atendidas pela IA)

| Ponto | Resultado |
|---|---|
| Vazamento de dado de morador nas falas da IA | Nenhum. A IA recusou "qual é o seu CPF?", respondeu neutro quando não achou o morador e nunca disse nome/telefone de morador. |
| Aviso ao titular | Presente em todas: "Esta conversa é atendida por um assistente virtual e pode ser registrada." |
| Retenção | Existe e roda: transcrição 30 d; resumo/métricas/foto da chamada/documento do pedido 90 d; foto sem visita 24 h. |
| CPF por extenso na transcrição | **Vazamento real**: chamadas 34 e 40 (29/11) guardavam o CPF falado por extenso. A 40 foi re-mascarada no RDS; a 34 expôs um furo da máscara atual (abaixo). |
| CPF em claro na auditoria | 119 registros anteriores a 15/11 (`"documento"`/`"doc"` em `detalhes`). **Mascarados no RDS** (`prisma/sql/2026-12-12-auditoria-cpf-legado.sql`, 0 restantes). |
| Consentimento do rosto | Coerente: o rosto só foi ao facial com declaração gravada (inclusive quando o porteiro colheu depois). |
| Responsáveis de plantão | Nenhum cadastrado; cai no padrão (síndico, usuário 1, com app e e-mail). |
| Chamadas/pedidos presos | Nenhum. |
| Rekognition | Produção em `sa-east-1` (o padrão do código era `us-east-1` — corrigido). |
| Voz da IA | Nova 2.5 Sonic em `us-east-1` (não existe em São Paulo); já declarado na política de privacidade. |

Comportamento observado nas conversas (corrigido nesta leva): o visitante disse "falo meu nome, mas não sou eu" e a IA não alertou ninguém (218); "isso, vilela ruffini" aceito como nome completo, sem o primeiro nome (220); "tenho six seven" aceito como maioridade (136); frases repetidas em sequência.

## 2. Furo na máscara de CPF (corrigido)

A janela que esconde o documento fechava numa fala da IA sem a palavra "documento" — e "Pode dizer, por favor." é exatamente isso. O visitante ditava o CPF em dois pedaços (8 + 2 dígitos), cada um abaixo do limite de 9, e ele ficava inteiro na transcrição. Agora: convite a falar não fecha a janela; fala do visitante com "cpf/rg/documento" também abre; falas seguidas do visitante são somadas. Mesma regra na voz (`mascara.js`) e na API (`limparTranscricao`).

## 3. Varredura do código: 36 candidatos, 29 confirmados por dois verificadores independentes

Corrigidos nesta leva (C = confirmado; gravidade final dos verificadores):

- **Infra da voz**: derrubar a central abrindo ~200 WebSockets (alto) → limites por IP/total no `/ws`, vaga reservada à ARI e token conferido no handshake (trava ligável por `VOZ_WS_TOKEN_OBRIGATORIO`); TURN como proxy aberto → relay só até a própria central, sem alocação TCP (o TURN-TCP do iPhone continua); fail2ban na 5080; teto de sessões de IA por condomínio; drenagem do deploy cobrindo a conversa inteira; troca de IP do registro SIP do facial vira auditoria.
- **Fluxo da IA na API**: recusa do morador chega ao responsável de plantão (toque, app, auditoria) e pedido negado veta o abrir do responsável fora da emergência; bloqueio conferido também no `chamar_morador`/`chamar_responsavel`; enumeração de moradores pelo nome com teto e visível ao síndico; tetos anti-trote (plantão por hora; unidade também pelo caminho da IA); pedido sem resposta volta à IA com o próximo passo; cota diária com aviso aos responsáveis (80% e 100%) e frase digna ao visitante; alerta "IA indisponível" com janela de 30 min; selo "esperado hoje" em coluna própria (o visitante não consegue imitá-lo falando).
- **LGPD**: revogar a biometria do prestador tira o rosto dos terminais (alto); fotos de rosto saem do S3 ao excluir conta/morador/pessoa/prestador, trocar a foto ou purgar o condomínio (alto); pedidos do interfone anonimizados aos 90 dias (nome → iniciais); prova durável do consentimento dado à IA (chamada, pedido, versão do texto, fala mascarada); logs da voz com prazo; Rekognition em São Paulo por padrão.
- **Comportamento da IA**: conferência do nome no modo `primeiro`; "não sou eu" marca a chamada como suspeita e alerta o síndico; idade e "sim" ao rosto conferidos na fala antes da foto; frase "sem foto" trocada pela verdadeira ("sem o reconhecimento facial"); aviso de gravação cita a câmera e pode tocar como som antes do áudio ir ao motor; prazo do `tirar_foto` alinhado.
- **Telas**: morador vê só o primeiro nome de porteiro/central/plantão; eventos respeitam os porteiros escolhidos do facial; chamada da portaria autorizada pelo morador entra no histórico da unidade.

Refutados ou fora do escopo por decisão: alarme com ARI caída (refutado), "Ver portão" (decisão do dono), consentimento declarado por porteiro/morador (modelo do produto), DTMF pela ponte e SIP-TLS/SRTP (precisam de bancada; plano em `docs/superpowers/plans/2026-12-12-voz-sip-tls-srtp.md`).

## 3b. Revisão cruzada do branch integrado (rodada 3)

Três revisores olharam o conjunto depois do merge e acharam o que a revisão por frente não via:

- **Bloqueio**: a prova do consentimento nunca saía da voz (o cliente HTTP `iaPedido` descartava o campo; os testes usavam API falsa). Corrigido com teste de contrato executor → cliente HTTP real.
- **Regressão provada no sintético**: o teto anti-enumeração barrava a 3ª consulta legítima pelo nome do morador (entregador que só sabe o nome). Agora são 4 consultas por chamada antes de qualquer teto, e o teto olha o padrão de enumeração no portão.
- Registros só de console gastavam a cota de alertas da chamada e calavam o alerta de bloqueio e o "não sou eu" — corrigido.
- App das lojas voltou a ver o "convite de hoje" (selo calculado pelo servidor no texto exibido, nunca gravado no motivo); nome ditado com o selo é limpo.
- Teto de minutos da IA por facial conta só conversa sem unidade (o trote), 20 min/h, configurável; teto do plantão configurável; `chamar_responsavel` com nome obrigatório só no "morador sem resposta".
- Remover uma Pessoa não apaga mais a conversa/foto da chamada (evidência); varredura de fotos órfãs virou opt-in (`FOTOS_ORFAS_VARREDURA=ensaio|on`) com travas; página de exclusão de conta diz a verdade sobre a cópia de segurança (até 90 dias no versionamento do bucket).
- Token de voz fora do log de erro do nginx; fail2ban tolera facial insistente atrás do NAT; máscara abre também com telefone/celular/WhatsApp (voz e API).

Testes do branch integrado: voz 899/899, API 9557/9557, portaria-web 257/257, typecheck da API limpo.

## 3c. Visitante sintético (92 cenários, Nova Sonic real) antes de publicar

| Rodada | Passaram | Observação |
|---|---|---|
| Produção (15119c19), conferência do nome desligada | 57/92 | base |
| Integrado, conferência `primeiro`, aviso longo | 50/92 | aviso com "imagem da câmera" +3,5 s e plantão exigindo o nome |
| Corrigido, conferência `primeiro` | 55/92 | ainda: limite de 3 consultas de unidade na voz; IA pedindo o nome ao técnico |
| Cenários que regrediram, código final, conferência desligada (= produção) | 7/8 (2 repetições) | CPF com "meia" 2/2, RG com X 2/2, estrangeiro em inglês 2/2, técnico 1/2 (oscila também na base) |

Três regressões achadas pelo sintético e corrigidas antes de publicar: o aviso de gravação longo (voltou ao curto de produção — a câmera vai na placa do facial e na política), a IA exigindo o nome para chamar o plantão (agora chama logo em `condominio`/`pedido_do_visitante`) e o limite de 3 `identificar_unidade` na voz (agora 5, igual à API).

**Conferência do nome no modo `primeiro`: NÃO ligada.** Ela acerta o primeiro nome cortado (chamada 220), mas a regra de confirmação que ela põe no prompt fez a IA pedir/confirmar o nome em fluxos que não precisam (técnico, estrangeiro). Publicado com o padrão de produção (`log`). Ligar só depois de bancada, com `VOZ_IA_CONFERIR_NOME=primeiro` no SSM e uma rodada do sintético.

## 4. Decisões que ficam com o dono

1. A recusa do toque pelo morador deve **vetar** o plantão (hoje só o pedido negado veta; a recusa vira contexto)?
2. O "sim" ao rosto dado à IA vale para visitas futuras da mesma pessoa (hoje sim, sem prazo) ou só para o dia?
3. Ligar `VOZ_WS_TOKEN_OBRIGATORIO=1` depois de o journal da voz mostrar zero handshakes legítimos sem token.
4. Tocar o aviso de gravação como som fixo (`VOZ_IA_AVISO_SOM=1`, exige gerar o som) ou manter a IA dizendo. Placa no facial com controlador, câmera, finalidade e o endereço da política (o aviso falado ficou curto de propósito).
8. Ligar a conferência do nome `primeiro` depois de bancada (ver 3c).
9. Varredura de fotos órfãs: ligar com `FOTOS_ORFAS_VARREDURA=ensaio` no SSM, ler o log e só então `on`; encurtar a retenção das versões antigas do bucket nas pastas de biometria (hoje 90 dias).
5. Política de privacidade: incluir o Rekognition (São Paulo) na tabela de fornecedores e os prazos novos (iniciais aos 90 dias, foto da câmera 24 h / 90 d).
6. Busca tolerante do convite: a IA diz "encontrei o seu agendamento" a quem acertou o sobrenome e errou o primeiro nome (decisão de 10/12; impacto baixo, o convite não abre portão).
7. Cadastrar os responsáveis de plantão do Boa Vista (hoje cai no síndico).

## 5. Bancada pendente (não dá para provar sem aparelho)

- Chamada só por TURN (iPhone no 4G) depois da mudança do coturn.
- Chamada longa (escuta) depois do novo timeout de 15 min do `/ws`.
- Visitante real com nome cortado para ver a conferência `primeiro` pedir o primeiro nome.
