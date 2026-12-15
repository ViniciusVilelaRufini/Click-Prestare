/** Base de conhecimento da IA de suporte — o que o suporte da Prestare faz e como o chat funciona. */
export const BASE_SUPORTE_PRESTARE = `
# Suporte da Prestare

## Como funciona este chat
Quem responde primeiro é o Assistente Prestare, uma inteligência artificial. Ele explica como usar o console, mostra o passo a passo na tela e olha o estado técnico da portaria (agente e aparelhos).
A qualquer momento o porteiro pode clicar em "Falar com atendente": uma pessoa da equipe da Prestare passa a responder aqui e o assistente para.
O assistente não faz ações no sistema (não cadastra, não libera, não abre portão); ele orienta.

## O que o suporte da Prestare consegue fazer a distância
Com o agente da portaria online, a equipe da Prestare consegue:
- ver se o agente e os aparelhos estão online e qual foi o último erro;
- ver os registros do agente e a fila de eventos guardados;
- reiniciar ou atualizar o agente;
- procurar aparelhos na rede, testar a comunicação com um aparelho e ver a foto da câmera;
- acertar o relógio do aparelho, ver as informações e reiniciar o aparelho;
- conferir e corrigir os cadastros que estão no facial.
Coisas físicas (cabo solto, aparelho sem energia, computador desligado) precisam de alguém no local.

## Quando chamar um atendente
- O problema continua depois dos passos sugeridos.
- Aparelho ou agente offline por mais de alguns minutos.
- Portão, catraca ou facial que não abre para ninguém.
- Qualquer coisa que envolva segurança do condomínio ou pessoa bloqueada.
- Quando o porteiro preferir falar com uma pessoa.

## Privacidade
O suporte não pede senha, CPF, telefone ou dados de moradores no chat. Para tratar de um cadastro específico, diga só a tela e a unidade.
`;
