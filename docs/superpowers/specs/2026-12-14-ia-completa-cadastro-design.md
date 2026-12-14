# IA completa o cadastro incompleto do visitante — desenho

Aprovado pelo dono em 14/12/2026 ("aprovado, pode aproveitar e seguir publicando").

## Intenção

O visitante que já tem cadastro no condomínio, mas incompleto (sem foto, sem CPF), deve ouvir da portaria
virtual o que falta e poder completar na hora. Exemplo do dono: "Sou o Vinícius Vilela, já tenho cadastro,
mas falta minha foto" → a IA identifica o cadastro, vê que falta a foto e pede para tirar. Se o visitante
não quiser, segue o atendimento normal, sem insistir.

## Como é hoje

- A IA não sabe nada do cadastro: coleta nome, documento (opcional), motivo, consentimento do rosto, idade e
  foto de todo visitante.
- O servidor, depois que o morador autoriza (`InterfoneCadastroService.cadastrar`), reaproveita a Pessoa:
  `pessoaPeloDocumento` (documento + primeiro nome, ou CPF válido único + sobrenomes) e, sem ela,
  `homonimaDaUnidade(..., 'fala')` (Pessoa SEM documento com visita na unidade e o mesmo nome; achada pela
  tolerância = `vinculo`). A reaproveitada sem foto de rosto ganha a foto da chamada quando
  `nomeCompletoBate` (nunca pela tolerância nem com `doc_origem = 'ia'`) e não tem visita aberta.
- Pessoa existente nunca ganha documento por aqui.

## Decisões

1. **Sem ferramenta nova.** `esperados_hoje` já é chamado em toda visita/serviço com o nome completo (e o
   documento, se dito), com a unidade identificada, antes do rosto e do aviso. A resposta passa a levar,
   quando o tipo não é entrega nem outro, o campo `cadastro`:
   - ausente: não achou, achou mais de uma, achou só pela tolerância do nome, Pessoa bloqueada ou erro;
   - `{ achado: true, falta: [] }`: achou e nada a completar;
   - `{ achado: true, falta: ['foto'] | ['cpf'] | ['foto','cpf'] }`.
   Nunca devolve nome, documento, foto, unidade ou id.
2. **A régua é a mesma do cadastro** (uma função pura compartilhada): a IA só diz "falta" o que o servidor
   vai de fato completar ao ser autorizado.
   - `foto`: `nomeCompletoBate` + sem foto de rosto (`temFotoDeRosto` falso) + sem visita aberta.
   - `cpf`: Pessoa sem `doc_identificacao` + `nomeCompletoBate` + nenhum documento dito nesta consulta.
3. **Completar o CPF (mudança no servidor).** No cadastro do pedido autorizado, a Pessoa reaproveitada SEM
   documento, com o nome completo batendo (não tolerância, não sobrenomes), ganha o CPF dito com a mesma
   régua da Pessoa nova (`cpfParaPessoaNova`: 11 dígitos válidos e de ninguém do condomínio), com
   `doc_origem = 'ia'`, escrita condicional (`doc_identificacao` nulo) e auditoria (sem o CPF). RG e outros
   documentos não são gravados (igual à Pessoa nova).
4. **Gravação só depois da liberação** (morador autoriza; convite já reaproveita a visita). Nada é gravado
   na consulta. Motivo: quem diz o nome de outra pessoa não pode pôr o próprio rosto no cadastro dela.
5. **Fala (prompt):** com `cadastro.achado` e `falta` com `foto`, antes da pergunta do rosto a IA diz numa
   frase que encontrou o cadastro e que está sem foto, e faz a pergunta do rosto de sempre (é o "quer
   tirar?"); sim → idade → `tirar_foto` (como hoje); não → `FALA_SEM_ROSTO` e segue, sem insistir. Com
   `falta` com `cpf`, a IA diz que o cadastro está sem CPF e convida "Se quiser, diga o número do seu CPF";
   confirma como hoje e manda no `avisar_morador`; se não quiser, segue. Nunca lê dado do cadastro de volta.
   Sem `cadastro` ou com `falta` vazia: fluxo de hoje.
6. **Paridade do sintético:** a API falsa ganha `cadastro.pessoas` e usa a mesma função pura (transpilada
   pelo `sintetico:preparar`). Cenários novos: falta foto e aceita; falta foto e recusa; falta CPF e diz;
   cadastro completo; homônimo/tolerância (sem `cadastro`).

## Fora do escopo

Trocar foto existente pela IA; completar telefone ou RG; ferramenta de consulta própria; app.
