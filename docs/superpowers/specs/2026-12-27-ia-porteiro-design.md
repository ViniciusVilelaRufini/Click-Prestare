# IA para ajudar o porteiro: sete funções

Pedido em 27/12/2026. Regra geral: tudo aqui informa ou preenche; nada abre portão nem autoriza sozinho.

| Função | Onde | Como decide |
|---|---|---|
| Carros no portão | Dashboard, `placas/` | A câmera LPR lê; a regra diz morador, visitante, conhecido ou desconhecido. Vincular a placa a um visitante não libera acesso. |
| Várias encomendas numa foto | Encomendas, `ler-pilha` | A IA lê as etiquetas; o porteiro confere antes de registrar. |
| Crachá ou ordem de serviço | Funcionários e visitante prestador, `ler-prestador` | A IA preenche só campo vazio. |
| Resumo do visitante | Ficha, `ajuda-porteiro/` | Contagem por regra, últimos 90 dias. |
| Vale conferir | Dashboard, `ajuda-porteiro/` | Regras fixas: sem saída, fora do hábito, 5 negadas em 15 min. "Visto" vale 12 h. |
| Passagem de turno | Dashboard, `ajuda-porteiro/` | Números por regra; o texto da IA só vale se todos os números conferirem. |
| Aviso por voz | App do morador, `autorizacao-por-voz/` | Fala vira texto no celular; a IA separa as partes, o código calcula a data, o morador confirma. |

Abordagens descartadas: placa por foto ou webcam (o dono definiu a câmera LPR); IA decidindo o que é estranho (sem
explicação para o porteiro); mandar o áudio para a nuvem (o celular já transcreve).

Tabelas: `prisma/sql/2026-12-27-ia-porteiro.sql` (aplicar antes do deploy). Placas somem em 90 dias.

Efeito no acesso: antes o agente local não escutava câmera LPR. Agora escuta, então placa de veículo cadastrado e
ativo passa a abrir pela regra que já existia na nuvem (`facial.service.ts`).
