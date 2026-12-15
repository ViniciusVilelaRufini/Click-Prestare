# Delivery: a IA escuta a ligação com o facial e preenche o formulário (15/12/2026)

## Por quê (dono)
Na ligação para o facial feita pelo "Entregador chegou", a IA deve entender o que o entregador fala e completar o formulário, como o cadastro do Interfone já faz com nome e CPF. Ela **não** conduz a conversa (a IA que fala sozinha já existe, no "0" do facial) nem mostra lista do que perguntar.

## Como é hoje
- A escuta (`interfone-escuta.service.ts` → `trecho`) roda `sugestoesDaFala` (`fala-escutada.ts`), que já extrai nome, CPF, motivo e `entrega.empresa`.
- Para o porteiro, `interfone:sugestao` leva só `{ id, nome?, cpf? }`. A empresa se perde.
- A unidade falada existe (`unidade-falada.ts`: `acharUnidade(texto, aptos)`), usada pela portaria virtual, mas não pela escuta do porteiro.
- No Delivery, o nome ouvido já vai para a busca do entregador (`nomeOuvidoHospedado`).

## O que muda
1. **API:** `interfone:sugestao` passa a levar também:
   - `empresa?: string`, vinda de `entrega.empresa` (mesmo texto de `EMPRESAS_ENTREGA`);
   - `unidade?: { id_apartamento: number; rotulo: string }`, só quando `acharUnidade` com as unidades do condomínio da chamada acha **exatamente uma**. Ambígua, outro portão ou nada → não manda.
   - A unidade e a empresa seguem a regra de `juntarSugestao` (a primeira confirmada fica), como nome e CPF.
   - O evento sai quando qualquer um dos quatro campos vier.
   - Chamadas atendidas pelo morador não mudam.
2. **Console, store:** a sugestão do cadastro (`sugestao`) ganha `empresa` e `unidade`. O cadastro do Interfone ignora os dois campos novos, sem mudar a tela dele.
3. **Console, Delivery (modo ligação):**
   - um selo "IA ouvindo" com o estado da escuta (`ouvindo` / `indisponivel` / `encerrada`), igual ao do cadastro do Interfone;
   - **Unidade:** se nenhuma unidade foi escolhida, escolhe a ouvida;
   - **Plataforma:** se nenhuma foi escolhida, marca o botão da empresa ouvida. Se não for um dos botões, usa "Outra" com o nome;
   - **Nome:** como já é, só que o nome também vai para o "Nome" do cadastro rápido quando a busca não acha ninguém, com a regra atual de não sobrescrever;
   - Nunca troca o que o porteiro digitou ou escolheu. Se a IA ouvir algo diferente depois, só atualiza o que ela mesma preencheu e o porteiro não mexeu.

## Fora
Lista de perguntas, transcrição na tela, IA falando, mudanças no cadastro do Interfone.

## Abordagem
Uma só: estender a sugestão que já existe. As outras (IA conduzindo, transcrição) o dono descartou.
