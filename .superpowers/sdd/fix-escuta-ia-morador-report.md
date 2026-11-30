# Escuta do morador chamado pela IA + ponte nova (30/11)

Voz: chamada.js entrouNaIa pede iniciar_escuta se papel=morador. servico.js: a escuta espera a IA sair (aoTerminar, motivo morador); então mover_ponte (ponte nova com [facial, morador], definirVideo, destrói a antiga; log "[chamada N] morador da IA movido para ponte nova"), depois escuta_apos_ia. Falha na troca: segue na ponte antiga.
API: doMorador aceita facial_portaria com ia_iniciada_em; cadastrar-e-abrir e tirar-foto idem. R-versao e R-cpf3 intactos. O atender do app é o mesmo endpoint (grava versão).
App: sem mudança (visaoDoApp já mapeia facial_portaria -> facial_unidade).
Testes: voz 616 ok; API interfone 1047 ok; tsc ok.
Publicar: voz + API. App não.
