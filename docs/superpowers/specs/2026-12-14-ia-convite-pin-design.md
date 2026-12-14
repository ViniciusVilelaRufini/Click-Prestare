# Portaria virtual: convidado entra pelo PIN do convite — desenho

Pedido do dono em 14/12/2026, depois de um teste real: o visitante Vinícius tinha convite para hoje, mas estava
sem foto. A IA tirou a foto e pediu ao morador para autorizar. O dono quer: "o visitante já estava autorizado,
é só cadastrar a foto e liberar".

## Por que hoje pede ao morador

O desenho `2026-12-14-ia-completa-cadastro-design.md` (item 4) grava a foto só depois de o morador autorizar:
nome e CPF ditos não provam quem a pessoa é, e quem diz o nome de outra pessoa não pode pôr o próprio rosto no
cadastro dela. O dono escolheu a prova: **o PIN do convite** (só o convidado o recebeu).

## Decisões

1. **Quando a IA pede o PIN.** Só quando `esperados_hoje` responder `convite` (convite no horário). Depois do
   cadastro de sempre (nome, motivo, documento, esperados_hoje, rosto e idade, `tirar_foto`), e antes de avisar o
   morador, a IA pergunta uma vez: "Você tem o PIN do convite? Se tiver, diga os seis números."
   Sem PIN ("não sei", "não tenho"): segue como hoje (`avisar_morador`).
2. **Sem ferramenta nova.** O `avisar_morador` ganha o campo opcional `pin_convite` (6 dígitos). A IA nunca repete
   o PIN em voz alta.
3. **O servidor confere.** O PIN bate se for o `codigo_acesso` de uma visita da unidade que vale agora (a mesma
   régua do `esperados_hoje`: dia permitido, no horário, liberada) e cuja pessoa é a que falou (mesmo casamento de
   nome e documento do `esperados_hoje`). O PIN de outro convite da unidade não vale e não dá pista.
4. **PIN certo.** O pedido nasce já **autorizado pelo convite** (`respondido_por_nome` = "Convite (PIN)", sem
   morador), e segue o mesmo caminho do Autorizar do morador:
   - bloqueio de pessoa: nunca abre;
   - abre o portão pela chamada;
   - cadastro: a foto desta chamada vai para a pessoa do convite com as regras de sempre (consentimento, nome
     completo batendo, sem foto de rosto) e vai para o facial;
   - histórico e console mostram a entrada "pelo convite (PIN)".
   O morador recebe **só um aviso** ("Vinícius entrou pelo convite"), sem card com botões. A IA diz que o portão
   foi liberado.
5. **PIN errado.** O servidor responde `pin_incorreto` sem criar pedido. A IA pede para repetir uma vez; no segundo
   erro, deixa o PIN de lado e avisa o morador como hoje (o pedido sai sem o PIN).
6. **Força bruta.** No máximo 2 PINs errados por chamada. No condomínio, 6 PINs errados em 1 hora desligam a
   conferência de PIN pela IA por 1 hora (a IA passa a avisar o morador) e geram o alerta de suspeita ao síndico.
   O PIN nunca vai em claro para log nem auditoria.
7. **Sintético:** cenários novos — convite com PIN certo, PIN errado duas vezes, sem PIN.

## Fora do escopo

QR pela câmera; PIN digitado no teclado do facial durante a chamada (o leitor já aceita o PIN fora da chamada);
convite fora do horário (segue com o morador).

## Calls do construtor (Claude)

Limites de tentativas (2 por chamada, 6/h no condomínio), o texto da pergunta e do aviso ao morador, e o rótulo
"Convite (PIN)".
