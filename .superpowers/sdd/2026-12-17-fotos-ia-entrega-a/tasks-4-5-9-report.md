# Relatório — Tasks 4, 5 e 9 (trilha da API)

Status: DONE_WITH_CONCERNS (preocupações pequenas, no fim).

## Commits (branch feat/fotos-ia)
- `993c2e2e` Task 4 — foto ao terminal usa só a caixa do cache; avaliação ao salvar antes do sync.
- `39b52b1c` Task 5 — foto nova ou trocada é avaliada ao salvar; Resolver de rosto com erro libera o recorte.
- `cb845c98` Task 9 — selfie do morador sem prova de vida fica marcada e aparece só na ficha.
(`6ab7d623`, entre eles, é um commit de docs do plano B que não é meu.)

## Task 4 (facial.service.ts / facial.module.ts)
- `FacialModule` importa `FotoQualidadeModule`. Construtor ganhou `@Optional() fotoQualidade?: FotoQualidadeService` no fim.
- Exportados: `TipoFotoFacial` e `ESPERA_AVALIACAO_SYNC_MS = 3000` (decisão do controlador).
- `fetchPhotoAsBase64`: `recorteDoCache(Buffer.from(bruta, 'base64'))` com `.catch(() => null)` e então
  `normalizarFotoParaTerminal(bruta, rosto)`. Os bytes são os mesmos que o `bytesDe` do avaliar hasheia
  (data URL base64 decodificada; URL baixada = arquivo bruto do bucket). O teste confere `equals(bytesOriginais)`.
  Nunca chama `avaliar`.
- `avaliarFotoAoSalvar(tipo, id)`: nunca lança; `sem_foto` (sem registro ou sem foto) → `sem_base` → `avaliar(foto,
  { origem: 'salvar', idCondominio })` → `avaliada`; exceção (banco ou avaliar) → `falhou`.
- Helpers extraídos (os `*AindaPodeTerRosto` passaram a usá-los, sem cópia): `moradorTemBaseParaRosto`,
  `declaracaoDoVisitante`, `declaracaoDaPessoa`, `declaracaoDoPrestador`. A base ao salvar não olha janela da
  visita, visitas ativas da Pessoa nem dia do prestador.
- `syncDepoisDeFotoNova`: `Promise.race` entre a avaliação e um `setTimeout(3000)` (unref, limpo no finally), depois
  `syncMorador/syncVisitante/syncPessoa/syncPrestadorServico(id)`.

## Task 5
- `fireFacialSync(id, fotoNova = false)` em moradores, prestadores e visitantes; `fireFacialSyncPessoa(id, fotoNova = false)`.
- Regra aplicada:
  - moradores: create → `true` (só é chamado com foto); update → `!!fotoPessoaUrl` (já é undefined quando a URL não mudou; null = remoção → sync de hoje).
  - prestadores: create → `!!fotoPes && fotoPes !== existing?.foto_pessoa`; update → `!!fotoPes && fotoPes !== atual.foto_pessoa`.
  - visitantes legado: `atualizarPessoa` por registro (`r.foto_pessoa`), `create` com a foto do PEDIDO (`fotoDoPedido`, antes da herança de cadastro anterior; no reaproveitamento de visita ativa compara com `existingActive.foto_pessoa`), `update` contra `refLegado.foto_pessoa`.
  - Pessoas/Visitas: `createViaPessoasVisitas` → `!!fotoPes`; `updateViaPessoasVisitas` → só se `pessoaData.foto_pessoa` sobreviveu (morador de pessoa compartilhada tem os dados ignorados) e difere da foto antes do update; `atualizarPessoaViaPessoasVisitas` contra `pessoa.foto_pessoa`.
  - `novaVisitaParaPessoaViaPessoasVisitas` não grava foto → inalterado. Check-in/out, liberar, autorizar, negar, remover inalterados.
- `mobile-auth.service.ts` `saveMorador`: o sync da foto trocada passou para `syncDepoisDeFotoNova('morador', id)`.
  Os syncs de ~7505/~7568 são de aprovar/revogar vaga e não gravam foto → inalterados (nenhuma foto nova ali).
- `FichaPessoa`: `Perfil.tipoFoto` em cada carga; `regravar(tipo, id, nome, sincronizar, quem)` faz
  `await this.facial.avaliarFotoAoSalvar(tipo, id)` antes de `sincronizar()`.
- Specs existentes ajustados (mock ganhou `syncDepoisDeFotoNova`/`avaliarFotoAoSalvar`, ou a asserção passou para o
  caminho novo): moradores-edicao-sem-reenvio, moradores-idade, prestador-upsert-por-nome, mobile-auth.foto-facial,
  arquivo-do-cliente, dados-de-terceiros, identidade-compartilhada, visitantes.create.pessoas-flag,
  visitantes.create.pessoas-visitas, consentimento-no-cadastro (o mock novo também registra 'sync' na ordem, então
  o teste continua provando declaração antes do sync/avaliação), create.pedir-autorizacao e
  atualizar-pessoa.preserva-liberacao (spies agora recebem `(id, true|false)`).

## Task 9
- `saveMorador` (edição): na `tx.moradores.update`, só com `autoedicao && photoUrl && photoUrl !== atual.foto_pessoa`
  grava `foto_sem_prova_vida = mor.prova_vida === 'sem_prova' ? refFoto(photoUrl) : null`. Síndico/porteiro pelo app,
  console e o caminho S22 (responsável do menor) nunca gravam.
- `ficha-pessoa.ts`: `export const TEXTO_SEM_PROVA_DE_VIDA` (texto exato do brief); carga do morador seleciona
  `foto_sem_prova_vida`; `Perfil.fotoSemProvaDeVida = marca === refFoto(foto_pessoa)`; o texto vai ao fim da
  verificação `foto` (qualquer estado), sem mexer em estado, achados ou correções.

## Testes
- Novos: `facial/facial-foto-recorte.spec.ts` (18), `moradores/moradores-foto-nova-recorte.spec.ts` (6),
  `visitantes/visitantes-foto-nova-recorte.spec.ts` (7), `auth/morador-foto-nova-recorte.spec.ts` (3),
  `auth/morador-foto-prova-vida.spec.ts` (5); acrescentados em `prestadores/prestador-fotos.spec.ts` (3) e
  `diagnostico/fichas/ficha-pessoa.spec.ts` (6 novos + avaliação conferida nos regravar de pessoa/prestador/visitante).
- Vi cada spec novo falhar antes de implementar (no visitantes e na ficha, com `git stash` da implementação).
- Suíte inteira da API: 913 suítes, 11469 testes passando. `npx tsc -p apps/api/tsconfig.app.json --noEmit` limpo.

## Decisões / desvios
1. `avaliarFotoAoSalvar` sem `FotoQualidadeService` injetado devolve `falhou` (não há como avaliar).
2. Spec do morador: "editar telefone sem trocar a foto → syncMorador direto" não é possível, porque o update de hoje
   não sincroniza quando só o telefone muda. Usei telefone + `id_apartamento` (que sincroniza) e um teste separado de
   "só telefone → nenhuma avaliação".
3. Spec do visitante legado: troquei "mudar o horário" por "mudar os dias" (o harness não cobre a conversão de horário).
4. Detalhe "sem prova de vida" entra também quando a verificação `foto` é `nao_se_aplica`/`nao_verificado`
   (é informação sobre a origem da foto, não sobre a qualidade).
5. Em `create` legado, foto herdada de cadastro anterior não conta como foto nova; foto reenviada pelo cliente (URL já
   existente, sem visita ativa para comparar) conta — "no create, basta ter foto".

## Preocupações
- `atualizarPessoa` legado com vários registros da mesma pessoa dispara uma avaliação por registro em paralelo; com
  cache vazio, mais de uma pode ir ao Rekognition para os mesmos bytes (custo de N imagens em vez de 1; registros por
  pessoa costumam ser poucos).
- `regravar` da ficha espera a avaliação inteira (sem o teto de 3 s), como o brief pede; com o Rekognition lento a
  correção demora até o prazo do detector.
- O `syncDepoisDeFotoNova` não olha `FACIAL_DISABLED`: com a integração desligada a avaliação ainda roda (o sync
  continua devolvendo `integration_disabled`).

## Correções da revisão (onda única, 17/12)
Commits: `43f9fbc4`, `99904590`, `24a93623`, `86f16cf5`, `d5eb79af`, `3b85a235`, `bb24b0c3`, `069a6395`.
1. `rostoPrincipal(faces)` (privado em foto-rosto.ts) → `{ f, c } | 'sem_rosto' | 'mais_de_um'`, usado por `avaliarRosto` e `rostoParaRecorte`. Refactor puro: interfone/foto-terminal/foto-qualidade verdes.
2. `RECORTE_MIN_PX = { largura: 240, altura: 300 }` exportado; região menor (largura OU altura) pula o `extract` — a foto vai inteira, clareada se escura. Testes: 1080x1440 com rosto de 6 % (sai igual a sem rosto) e a mesma escura (clareada, proporção da foto inteira).
3. Teste do SQL confere `TABLE_NAME = 'Moradores'` e ``ALTER TABLE `Moradores` `` (e recusa `moradores`); conferi que falha com a minúscula.
4. EXIF orientação 6 agora com só o quadrante de cima à direita branco e a caixa fora do centro (o recorte errado cai no preto); teste novo "900x1600, recorte pulado (≥ 90 %) e fator 1 → caminho antigo até 600x1200".
5. `avaliar` com origem `salvar` e linha antiga no cache: teto estourado, `motivo: 'falhou'` ou exceção/prazo devolvem o veredito do cache (`doCache: true`); sem linha no cache segue `nao_verificado`.
6. `fotoDoPedidoEhNova(enviada, gravada, reaproveitaveis)` em visitantes: data URL = nova; URL presente na lista de reaproveitáveis (comparação sem query string) = não nova; erro na consulta = nova. Usado no create legado (também contra a visita ativa reaproveitada) e no `createViaPessoasVisitas`. **Desvio:** com `arquivosDoServidor` (convite e "nova visita para pessoa" legado) a lista de autorização é o próprio corpo, então uso `fotosReaproveitaveisLegado/Pessoas(dto, aptos)` — senão toda foto de convite (nova, enviada pelo link) deixaria de ser avaliada. Testes: legado e Pessoas/Visitas com a URL já gravada → sem avaliação; convite com foto inédita → avaliada.
7. `FACIAL_DISABLED` → `syncDepoisDeFotoNova` vai direto ao sync, sem ler o cadastro nem avaliar (teste com o módulo carregado com a env `false`).
8. Comentário de `ESPERA_AVALIACAO_SYNC_MS` corrigido: a avaliação segue em segundo plano e grava `recortar`; o próximo sync já manda recortado.
9. Teste de `fetchPhotoAsBase64` com URL do bucket (axios e url-segura mockados): `recorteDoCache` recebe exatamente os bytes baixados.
10. `atualizarPessoa` legado: registros sem foto nova sincronizam na hora; dos com foto nova, o primeiro vai por `syncDepoisDeFotoNova` e os demais sincronizam depois que ele termina (avaliação uma vez, recorte já no cache). Teste com 3 registros.
11. `regravar` da ficha: `await comPrazo(() => avaliarFotoAoSalvar(tipo, id), PRAZO_FOTO_MS)`; teste com avaliação que nunca termina (fake timers).
12. Asserções negativas de `syncDepoisDeFotoNova` em prestador-upsert-por-nome (~60) e moradores-edicao-sem-reenvio (~106, ~133); títulos/comentário de mobile-auth.foto-facial atualizados. **Desvio:** em visitantes.create.pessoas-visitas (~170) o teste ESPERA `syncDepoisDeFotoNova` (create com foto); a negativa coerente ali é `syncPessoa` (sem sync direto), e foi essa que acrescentei.
13. Testes novos: `updateViaPessoasVisitas` com foto nova → `('pessoa', id_pessoa)`; morador em pessoa compartilhada (visita em outro apto) → foto ignorada, `syncPessoa` direto, sem avaliação.

Verificação: suíte inteira da API 913 suítes / 11486 testes passando; `tsc -p apps/api/tsconfig.app.json --noEmit` limpo. Sem push.

## Correções finais
- `enviarRostosAposAceite` (consentimentos.service.ts): morador com `face_sync_status !== 'synced'` usa `facial.syncDepoisDeFotoNova('morador', id)`; `synced` mantém `syncMorador` (re-aceite por política nova não vira avaliação em massa). Testes: pending chama syncDepoisDeFotoNova; synced chama syncMorador e não o outro. Spec biometria-titular ajustada.
- `saveMorador` (mobile-auth.service.ts) não sincroniza no create de dependente (só troca de foto, que já usa syncDepoisDeFotoNova); deixado como está.
- JSDoc de `resolveFoto` devolvido à função (visitantes.service.ts); comentário de `ESPERA_AVALIACAO_SYNC_MS` reescrito (facial.service.ts).
- API: 913 suítes / 11487 testes verdes; tsc limpo.
