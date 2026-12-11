# Visitante: cadastro no painel "Liberar" e detalhe com cards clicáveis

Data: 11/12/2026 · Escopo: só front (`click-cond-web/apps/portaria-web`), sem mudança de API nem de banco.

## Por quê

1. O painel **Liberar acesso de visitante** do Dashboard só libera quem já tem cadastro. Para cadastrar, o porteiro
   precisa que a busca falhe, clicar num link pequeno e ir para a página Visitantes — perde o painel e o nome digitado.
2. No **detalhe do visitante** (página Visitantes), os blocos mostram só um resumo. O porteiro quer clicar num bloco e
   ver o detalhe daquela área. É só leitura: mostrar mais, não agir.

## Abordagens consideradas

**Detalhe clicável**
- **A (escolhida)** — navegação dentro do próprio modal: o clique troca o conteúdo por um card de detalhe com
  "← Voltar" e trilha (`Nome › Entradas`). Sem modal empilhado (o console já teve briga de z-index), espaço para lista.
- B — acordeão no lugar: quebra a grade de 4 KPIs e alonga um modal já longo.
- C — segundo modal por cima: janelas empilhadas, risco de camadas.

**Cadastro no painel**
- **A (escolhida)** — abas "Já cadastrado | Novo visitante" no próprio painel, formulário enxuto, mesmo
  `VisitantesService.create` da página Visitantes.
- B — extrair o formulário da página Visitantes para um componente compartilhado: melhor a longo prazo, mas mexe em
  arquivo de 3.600 linhas coberto por dezenas de specs.
- C — manter o salto para /visitantes com botão sempre visível: barato, mas tira o porteiro do Dashboard.

## Parte 1 — Painel "Liberar acesso de visitante" (dashboard-page)

- Duas abas no topo do corpo do painel: **Já cadastrado** (fluxo atual, intocado) e **Novo visitante**.
- O link "Cadastrar Novo Visitante" da busca vazia passa a trocar para a aba Novo (não navega mais), levando o termo
  digitado para o campo Nome (se o termo parecer documento, vai para Documento).
- Formulário enxuto, campos:
  - Nome (obrigatório), Documento (CPF/RG, validado com a mesma regra da página Visitantes — reaproveitar o util
    existente, não reescrever), Tipo visitante/prestador (padrão visitante).
  - Foto do rosto: câmera (getUserMedia, mesmo padrão de `capturarFoto` da página Visitantes) ou arquivo
    (`compressImage`). Caixa de consentimento de biometria aparece só com foto, como na página Visitantes;
    vai no corpo como `consentimento_biometria` só se o operador mexeu nela.
  - Apartamento de destino (mesma lista `apartamentos()` já carregada pelo painel).
  - Janela "Liberado a partir de / até" com os mesmos padrões e avisos da aba Já cadastrado
    (término vazio = permanente, aviso em vermelho; término ≤ início = erro).
- Rodapé da aba Novo: **Pedir autorização ao morador** (`pedir_autorizacao: true`, nasce sem liberação) e
  **Cadastrar e liberar** (cria liberado). Sem término, "Cadastrar e liberar" pede confirmação (`ConfirmService`),
  igual à página Visitantes.
- Duplicado: antes de criar, se já existe pessoa com o mesmo nome normalizado, oferece "Usar o cadastro existente",
  que leva para a aba Já cadastrado com a pessoa selecionada e o apartamento mantido.
- Retorno da API: `aviso_bloqueio` e `reaproveitado` viram toast de aviso (mesmos textos da página Visitantes).
  Sucesso mostra a faixa verde do painel ("cadastrado e liberado" / "pedido enviado ao morador"), recarrega o
  dashboard e fecha em 2 s, como hoje. A janela "ao vivo" do pedido continua só na página Visitantes (fora do escopo).
- Fora do escopo do painel: foto de documento, tag RFID, dias da semana, categorias, bloqueio — continuam só na página
  Visitantes. Um link discreto "Cadastro completo" leva para `/visitantes?novo=true`.

## Parte 2 — Detalhe do visitante com cards clicáveis (visitantes-page)

- Estado novo no componente: `detalheFoco` (signal) = `null` (visão geral) ou uma das chaves abaixo. Zera ao abrir
  ou fechar o modal. "← Voltar" e Esc voltam para a visão geral (Esc na visão geral fecha, como hoje).
- Cabeçalho do modal fica; o conteúdo rolável troca pela sub-tela com trilha `Nome › Área`.
- Cards clicáveis (cursor, hover e foco de teclado com Enter/Espaço, `role="button"`, `aria-label`):

| Card | Sub-tela mostra |
|---|---|
| Entradas | eventos `entrada` da timeline: data/hora, terminal, método, confiança, unidade |
| Saídas | eventos `saida`, mesmos campos |
| Permanência média | pares entrada→saída (mesma regra de pareamento do cálculo atual) com a duração de cada; entradas sem saída aparecem como "em aberto" |
| Método | contagem facial × PIN e a lista de eventos de cada método |
| Apartamento visitado (cada linha) | unidade, morador, primeira/última visita, nº de registros e os eventos da timeline com aquele `idApartamento` |
| Unidade de destino | unidade atual, morador que autorizou, eventos nessa unidade |
| Autorizado por | quem autorizou (`criadoPor`), unidade, janela, dias permitidos, se tem PIN ativo (sem mostrar o código) |
| Janela de acesso | início/término por extenso, situação, dias permitidos/aviso de um dia, entrada/saída registradas, vaga vinculada |
| Recusas (se houver) | eventos `negado` com observação |

- Só dados que `GET /visitantes/:id/detalhes` já devolve. Sem chamada nova.
- **Prestadores:** a página `/prestadores` é o mesmo `VisitantesPageComponent` com `modo: 'prestador'`, então o
  detalhe clicável vale igual lá. Os textos da sub-tela respeitam o modo (`isPrestadorModo()`): "Prestador" em vez
  de "Visitante" onde o rótulo citar o tipo. O cadastro fixo de empresas (`/prestadores/cadastro`,
  `PrestadoresPageComponent`) é outra tela e fica fora do escopo.
- No painel do Dashboard, a aba Novo tem Visitante/Prestador (`is_visitante`/`is_prestador`), padrão Visitante.
- Visual: componentes Prestare Dark já usados no modal (`ps-pessoa-kpi`, `ps-tag`, `ps-label`), sem cores novas.

## Restrições

- Não mexer no fluxo existente da aba Já cadastrado nem no formulário da página Visitantes.
- Console é zoneless: estado que muda fora de evento grava em signal.
- Specs existentes do dashboard e de visitantes continuam passando; cada parte ganha spec própria.

## Fica com quem implementar

- Nome dos arquivos de util/spec, se a sub-tela do detalhe vira componente próprio ou bloco no template (preferir
  componente próprio se o template passar de ~250 linhas novas).
- Texto exato dos rótulos, desde que siga o tom do console.

## Adendo (11/12, pedido do dono) — "Ligar para o facial" no painel Liberar

Escolha do dono: **A — atalho**. Alternativas recusadas: B (formulário do painel recebe as sugestões da IA: duplica
regras e desliga o cadastro da chamada) e C (painel mostra o formulário da chamada: dois formulários na tela).

- Aba "Novo visitante" ganha o bloco **Ligar para o facial**: lista dos faciais do condomínio (mesma fonte do
  `LigarFacialComponent`, `InterfoneApi.faciaisParaLigar()`), com ponto conectado/desconectado e botão Ligar
  (desabilitado se desconectado ou se já há chamada/discagem/atendimento, igual à tela Interfone). Interfone
  desligado no condomínio (sem faciais) → o bloco não aparece.
- Ao ligar: o painel Liberar fecha; o painel global da chamada (shell) assume com vídeo; quando a ligação conecta
  (`estado === 'em_chamada'`), o **cadastro da chamada abre sozinho** (equivale ao clique em "Iniciar cadastro").
- O que o porteiro já digitou na aba Novo (nome, documento, apartamento) entra no cadastro da chamada como
  **digitado pelo porteiro** (não como sugestão da IA): a IA não sobrescreve esses campos (regra atual do formulário
  para campo editado). Campo vazio continua recebendo a sugestão da IA. Tipo Prestador → tipo `servico`.
- Chamada que não conecta: nada abre, o pré-preenchimento é descartado.
- Cadastro, foto do facial, consentimento e "Cadastrar e abrir portão" seguem o fluxo atual da chamada (sem mudança de API).

### Revisão do adendo (11/12, dono testou como porteiro): a ligação fica DENTRO do painel Liberar

O dono testou a opção A e não quer sair do painel: "quero que essa área se otimize para o processo de ligação com
facial". Substitui o "painel Liberar fecha" acima:

- Ao clicar Ligar no bloco do facial, o painel Liberar **continua aberto** e entra em **modo ligação** (pode alargar,
  p.ex. 520 px): cabeçalho com o facial e o tempo; **vídeo do portão**; **Abrir portão / Mudo / Encerrar**; e o
  **cadastro da chamada** (o mesmo `app-cadastro-chamada`, com pré-preenchimento + sugestões da IA + foto do facial +
  "Cadastrar e abrir portão"). As abas e o formulário próprio do painel somem enquanto durar o modo ligação.
- Enquanto a ligação está hospedada no painel, o painel global da chamada (shell) **não mostra** a ligação nem o
  cadastro (um formulário só na tela; um `app-cadastro-chamada` só montado).
- Fechar o painel (X, Esc, scrim) durante a ligação **não encerra a chamada**: ela volta para o painel global, com o
  que já foi digitado preservado se possível. Depois que a chamada termina, o painel mostra o cadastro na janela de
  5 min como hoje; Cadastrar concluído → painel fecha (ou volta à aba Já cadastrado).
