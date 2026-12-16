'use strict';

/**
 * agent/src/entrada.js — porta de entrada do bundle (dist/click-agent.cjs) e do exe SEA.
 *
 * `--tela` é o ajudante da tela inteira (forma B), que roda como `tela\click-agent-tela.exe --tela` na
 * sessão do usuário, lançado pelo `prestare-tela.exe --lancador`. Ele desvia ANTES de carregar o
 * `index.js`: o agente lê o `.env` e chama `main()` no carregamento, e o ajudante não tem `.env`, não fala
 * com aparelho nenhum e não se atualiza sozinho. Qualquer outra coisa é o agente de sempre.
 */
if (process.argv.slice(1).includes('--tela')) {
  require('./tela/ajudante').principal();
} else {
  require('./index');
}
