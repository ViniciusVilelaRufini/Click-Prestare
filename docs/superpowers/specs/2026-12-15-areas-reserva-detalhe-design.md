# Áreas sociais — detalhe da reserva (15/12/2026)

Pedido do dono: clicar no card da reserva (aba "Solicitações de reserva") e ver mais sobre a reserva e, principalmente, sobre o morador.

## Decisões
1. **API: rota nova `GET /areasSociais/agendamento/detalhe?id=`** (não engordar a lista). A lista roda a cada 30 s para o prédio inteiro; foto e contato de todos os titulares iriam junto sem ninguém abrir. O detalhe só sai quando alguém clica.
2. **Mesmas travas da lista:** `assertOperador` (síndico, funcionário, porteiro do console) + `tenant.assertEntidade(area.id_condominio)`. Reserva de outro condomínio = 403; id inexistente = 404. Morador nunca acessa.
3. **Porteiro e síndico veem o mesmo.** O porteiro já vê nome, foto, telefone, e-mail e unidade de todo morador na tela Moradores (`GET condominios/:id/moradores`, só `assertOperador`). O detalhe não mostra nada além disso: **sem CPF** (nem mascarado), sem documento, sem tag/QR, sem data de nascimento.
4. **Fonte dos dados do titular = cadastro de Moradores deste condomínio** (a linha desta unidade, senão a do condomínio). Users é global: e-mail/telefone/foto da conta só entram se a conta não tiver vínculo com outro condomínio (mesma regra de `findAll`/`findOne` de moradores). Sem linha em Moradores: só o nome.
5. **"Titular" e não "quem pediu".** Reserva feita pela portaria/síndico grava como dono o morador mais antigo da unidade (ou o próprio operador, se a unidade não tem morador). O painel diz isso quando `criado_por` ≠ titular (`em_nome_da_unidade`).
6. **Outros moradores da unidade:** só nome e vínculo (proprietário/inquilino/dependente), via Apartamentos_Users + Moradores deste condomínio. Útil para o porteiro reconhecer quem chega.
7. **Dados da reserva mostrados** (só o que existe no schema): espaço, data, horário, status, quem agendou e quando, quem aprovou/recusou/cancelou e quando, motivo, convidados (só a quantidade — não há lista de convidados no modelo), confirmação de presença (exige? confirmada quando? lembrete enviado quando?), última atualização.
8. **Regras do espaço** que valem para a reserva: capacidade, precisa de aprovação, cobra taxa (só a flag `precisa_pagamento` — não há registro de pagamento por reserva), limite mensal, regras de uso (texto, recolhido), e **acesso pelo facial por reserva**: se `controle_acesso_facial = 1`, "os moradores da unidade entram pelo facial do espaço de HH:MM a HH:MM em dd/mm" (janela = a da reserva, sem margem, como `janelaReserva` do facial.service).
9. **Não modelado, fica fora (e vira pergunta ao dono):** lista nominal de convidados, aceite dos termos, pagamento, check-in/ocupação por reserva.
10. **Fila e detalhe com o mesmo mapeamento:** o item da fila vira um helper (`itemDaFilaConsole`) usado pela lista e pelo detalhe, para não divergir.

## Console
- Card: o nome do espaço vira um `<button>` com área de clique esticada sobre o card inteiro (padrão "stretched link": sem botão dentro de botão); os botões de ação ficam por cima (`relative z-10`). Clique em qualquer ponto do card, ou Enter/Espaço no botão focado, abre. O anel de foco desenha o card inteiro.
- Painel `ps-drawer` (640 px) com `role="dialog"`, `aria-modal`, `aria-labelledby`; X e Esc fecham (`fecharComEsc`, camada 1; recusa camada 5 por cima). Capa no padrão da ficha do morador (`ps-mor-hero` + avatar com iniciais).
- Abre na hora com o que o card já tem e carrega o resto (estado "Carregando…", erro com "Tentar de novo"). O status vem da lista (`computed` pelo id): a recarga de 30 s e as ações atualizam o painel; depois de uma ação o detalhe é relido (quem decidiu/quando).
- Ações dentro do painel, nas mesmas condições do card: Aprovar/Recusar (pendente), Confirmar presença (aguardando), Cancelar reserva (aprovada ainda não terminada). A API continua decidindo a permissão.
- Só tokens do tema / classes `ps-*`; sem cores proibidas. Legível em 1366×768 (corpo rolável, rodapé fixo).
