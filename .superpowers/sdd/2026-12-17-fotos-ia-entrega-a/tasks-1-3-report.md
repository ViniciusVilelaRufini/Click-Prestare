# Relatório — Tasks 1, 2 e 3 (trilha da API)

Status: DONE_WITH_CONCERNS (as preocupações são pequenas e estão no fim).

## Commits (branch feat/fotos-ia)
- `d4206d97` Task 1: colunas da caixa do rosto no cache e da selfie sem prova de vida.
- `ac9a89ec` Task 2: recorte no rosto e luz corrigida na cópia que vai ao terminal.
- `3dfab131` Task 3: o cache guarda a caixa do rosto, e a origem `salvar` tem teto próprio.

## O que foi feito
### Task 1
- `prisma/sql/2026-12-17-fotos-ia-entrega-a.sql` traz 8 blocos `SET @sql = IF(information_schema…)` + `PREPARE`. Também tem `lock_wait_timeout = 10`, o aviso "APLICAR ANTES DO DEPLOY" no cabeçalho e o SELECT de conferência das 8 colunas no fim.
- O schema ganhou 7 campos em `Fotos_Avaliacao` e `foto_sem_prova_vida String? @db.Char(64)` em `Moradores`. Os comentários ficam em linhas próprias, para os helpers do teste funcionarem.
- Teste novo: `apps/api/src/app/diagnostico/fotos-ia.schema.spec.ts`.

### Task 2
Em `foto-rosto.ts`:
- `RostoParaRecorte`.
- `rostoParaRecorte(faces)`: aplica os critérios de "um rosto só" do `avaliarRosto` e pega o maior rosto. Devolve a caixa mesmo quando o veredito é ruim. As frações ficam limitadas à parte visível e são arredondadas em 6 casas.
- `caixaDeFracao(r, W, H)`.

Em `foto-terminal.util.ts`:
- Constantes `LIMITE_RECORTE_TERMINAL` (600 × `LADO_MAX_RECORTE`) e `RECORTE_PULA_SE_COBRE` (0,9).
- `normalizarFotoParaTerminal(base64, rosto?)`:
  - valida a caixa (números finitos em [0, 1], largura e altura > 0);
  - troca W e H quando `orientation ≥ 5`;
  - calcula `caixaDoRecorte(caixaDeFracao(...))`, a regra de pular e `fatorClarear`;
  - aplica `rotate → extract? → modulate? → resize inside 600x800 sem ampliar → laço de qualidade`, que foi extraído para `jpegNoLimite` e é compartilhado com o caminho antigo;
  - em caso de erro, cai no caminho de hoje.
- Importa as constantes e funções de `foto-rosto.ts` e não copia nada.

### Task 3
Em `foto-qualidade.service.ts`:
- Itens novos: `OrigemAvaliacao` com `'salvar'`, `TETOS_REKOGNITION.salvarPorCondominio` (lido de `REKOGNITION_TETO_SALVAR`, padrão 300) e a chave `rekognition:teto:<dia>:salvar:<id>`. A origem `salvar` também conta no teto global, e o teto da origem é devolvido quando o global recusa.
- O detector embrulhado guarda os `faces` que recebe. O upsert grava `rosto_*`, `brilho` e `caixa_lida: 1`, e `recortar: 1` só com `salvar`. Nas outras origens a chave nem aparece.
- `salvar` com cache que tem `caixa_lida = 1` faz `update({ where: { hash }, data: { recortar: 1 } })` sem chamar o detector. Se esse update falhar, só gera log e o veredito do cache continua valendo. `salvar` com linha antiga conta como miss.
- `recorteDoCache(bytes)` só lê o cache e nunca lança.
- `usoPorDia` aceita `salvar`.

Módulo e CRM:
- Arquivo novo `foto-qualidade.module.ts`. O `DiagnosticoModule` importa e reexporta esse módulo e tirou o serviço de providers e exports.
- No CRM, `ORIGENS_IMAGEM` ganhou `'salvar'`, com o rótulo "Foto salva".

## Testes
- `fotos-ia.schema.spec.ts` + `diagnostico.schema.spec.ts`: 25 testes passando.
- `foto-rosto.spec.ts` + `foto-terminal.util.spec.ts`: 63 testes passando. Os testes novos cobrem a orientação EXIF 6 (pega a metade branca), a foto do interfone intacta, a foto escura (inclusive o caso "pula o recorte mas clareia") e a caixa inválida ou a imagem que não abre.
- `foto-qualidade.service.spec.ts` + `foto-qualidade.teto.spec.ts` + `diagnostico.module.spec.ts`: 44 testes passando.
- CRM `crm-diagnostico-ia.component.spec.ts`: 6 testes passando.
- Regressão nas pastas `diagnostico`, `interfone` e `facial`: 187 suítes e 4018 testes passando.
- `npx tsc -p apps/api/tsconfig.app.json --noEmit`: sem erros.
- Vi cada teste novo falhar antes de implementar.

## Desvios
1. **Nome da tabela `Moradores` com M maiúsculo no SQL.** O brief diz `moradores.foto_sem_prova_vida`, mas o model `Moradores` não tem `@@map` e os outros SQL do repo usam `Moradores`. No RDS (Linux), o nome da tabela diferencia maiúsculas, e `moradores` falharia. O teste só confere o texto do `ADD COLUMN`, então continua passando.
2. **`coluna_sql` não foi copiado para o teste da Task 1.** Ele não é usado ali, porque não há CREATE TABLE.
3. **Frações arredondadas em 6 casas em `rostoParaRecorte`.** Sem isso, `0.4 + 0.2 - 0.4` dá `0.2000000000000001` e o `toEqual` do brief falharia. A coluna é FLOAT de qualquer forma.
4. **Testes extras.** Cobrem estes casos:
   - `salvar` com cache ruim;
   - falha ao marcar `recortar`;
   - `caixa_lida = 0`;
   - `ficha` e `na_hora` não marcam;
   - teto global devolve a cota de `salvar`;
   - recorte pulado mas clareado;
   - `caixaDeFracao`.
5. **Ponto em que a origem `salvar` cai para miss.** Quando a linha do cache tem `ok = 0` com motivo desconhecido, ela já era tratada como miss antes, e continua assim para todas as origens.

## Preocupações
- **Task 4 precisa usar os mesmos bytes.** `recorteDoCache` calcula o hash sobre os bytes que recebe. A Task 4 precisa passar os mesmos bytes brutos que `avaliar` usou: o que `bytesDe` devolve, ou seja, data URL decodificada ou arquivo do bucket, antes do `paraJpeg`. Se ela passar os bytes depois de alguma conversão ou normalização, o cache nunca acerta.
- **Imagem JPEG com EXIF que "cabe".** Ela segue o caminho antigo e volta intacta, sem `rotate`, como já acontecia. Não mudei isso.
- **Caixa do cache que vem de PNG ou WebP.** `paraJpeg` endireita (`.rotate()`) antes do detector, e `normalizarFotoParaTerminal` aplica `rotate()` antes do `extract`. As duas coordenadas são da imagem endireitada, então a caixa continua coerente.
- **Arquivo não rastreado de fora da trilha.** `docs/superpowers/plans/2026-12-17-fotos-ia-entrega-b.md` está no worktree e não é meu. Não mexi nele.
