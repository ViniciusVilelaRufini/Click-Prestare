# Dar baixa baseado no painel "Na portaria agora" — design (15/12)

Pedido do dono: o atalho "Dar baixa" abre uma lista simples (nome, "Visitante", documento, botão).
O painel expandido "Na portaria agora" já tem linhas ricas, filtros e baixa em lote. Basear um no outro e melhorar.

## Decisões
1. **Um componente, dois modos.** `NaPortariaExpandidaComponent` ganha `modo: 'painel' | 'baixa'` (padrão `painel`)
   e `buscaInicial`. A gaveta "Dar baixa" passa a ser esse componente em `modo="baixa"`. Mesma fonte de dados
   (`listarPessoas()` filtrado por `noLocal`), mesma ação (`checkOut(id)`), mesmas linhas, busca, filtros
   (Todos/Visitantes/Prestadores, unidade, Só atrasados) e "Dar baixa nos atrasados (N)". O modo `painel` não muda.
2. **O que só o modo baixa tem** (o porteiro abriu para registrar uma saída):
   - título "Registrar saída" / "Selecione quem está saindo · N no local · M passaram do horário";
   - foco na busca ao abrir; o nome vindo do botão "Baixa" do cartão entra como busca inicial (como hoje);
   - **Enter** na busca com exatamente 1 resultado pede a confirmação dessa pessoa e põe o foco no "Confirmar"
     (Enter de novo confirma). Nunca pula a confirmação;
   - Esc com uma confirmação aberta cancela só a confirmação (marca o evento; o dashboard já respeita);
   - ordem: atrasados primeiro (o mais atrasado no topo), depois **quem entrou por último**;
   - documento mascarado na linha, como a gaveta de hoje (`maskDoc`, a mesma máscara da API);
   - busca por documento também no servidor com 3+ dígitos (`BuscaDocumentoNoServidor`, como hoje), porque a lista
     vem com o CPF mascarado;
   - "Dar baixa" com o estilo de perigo (ação principal da gaveta); Ficha e Ligar continuam iguais ao painel;
   - depois de uma baixa individual, limpa a busca e volta o foco para ela (próxima saída);
   - vazio com busca: `Nenhum resultado para "x".`
3. **Dashboard:** saem os signals/métodos da lista antiga (`pessoasNoLocal`, `filtradasBaixa`, `confirmarBaixa`…).
   Ficam `showBaixaModal`, `buscaPessoaBaixa` (busca inicial), `abrirModalBaixa`, `abrirBaixaDe`, `fecharModalBaixa`.
   Ao registrar saída o dashboard recarrega com `load(true)` (a recarga não se perde se já havia GET no ar).
   Esc: a ficha aberta de dentro da gaveta fecha primeiro, como no painel.
4. **Camadas:** a gaveta fica em z-80 como o painel, para a ficha (z-90) abrir por cima.

## Fora
- Sem dado novo: nenhum campo além do que a lista já traz; documento continua mascarado para porteiro e síndico.
- Painel expandido sem as extras do modo baixa (pergunta aberta: levar foco/Enter/busca no servidor para ele também?).

## Segurança da ação
- `processando` trava toda ação enquanto há uma baixa em curso (sem baixa dupla por duplo clique ou Enter repetido).
- Lote: uma chamada por pessoa; falha parcial diz quantas saíram e quantas falharam, e mantém na lista quem não saiu.
