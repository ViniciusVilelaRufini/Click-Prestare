### Task 12: Verificação, SQL no RDS, publicação e conferência

**Files:** nenhum código novo. Relatório em `docs/operacao/fotos-ia-entrega-a-2026-12-17.md` e memória.

- [ ] **Step 1: Verificação completa no branch `feat/fotos-ia`**

Run, em `click-cond-web/`:
1. `npx prisma generate --schema=prisma/schema.prisma`.
2. `export DATABASE_URL=mysql://u:p@127.0.0.1:1/db NX_DAEMON=false && npx jest -c apps/api/jest.config.cts apps/api/src/app/facial apps/api/src/app/diagnostico apps/api/src/app/interfone apps/api/src/app/moradores apps/api/src/app/visitantes apps/api/src/app/prestadores apps/api/src/app/auth`.
3. `npx tsc -p apps/api/tsconfig.app.json --noEmit`.
4. `npx jest -c apps/portaria-web/jest.config.cts apps/portaria-web/src/app/shared apps/portaria-web/src/app/moradores apps/portaria-web/src/app/visitantes apps/portaria-web/src/app/prestadores apps/portaria-web/src/app/dashboard`.
5. `npx nx build portaria-web --skip-nx-cache`.
6. `npx jest -c apps/crm-web/jest.config.cts apps/crm-web/src/app/crm/tabs`.

No app: `flutter test` e `flutter analyze`.

Expected: tudo verde, salvo as falhas que já existiam antes. Cada uma é conferida com `git stash` ou no `origin/master` e listada no relatório.

- [ ] **Step 2: Revisão final do branch inteiro** (superpowers:requesting-code-review). Corrigir o que for real antes de publicar.

- [ ] **Step 3: SQL no RDS antes do push**
  1. Abrir o CloudShell no Chrome compartilhado e conferir que a conta é **850401152034** (Prestare, não Volti) antes de qualquer comando.
  2. Subir `prisma/sql/2026-12-17-fotos-ia-entrega-a.sql`.
  3. Rodar `source scripts/ops/tunel-rds.sh` e aplicar o arquivo pelo túnel.
  4. Conferir com o `SELECT` do fim do arquivo: as 8 colunas existem (7 em `fotos_avaliacao` e 1 em `moradores`) com os tipos da Task 1.
  5. Rodar o arquivo uma segunda vez: não dá erro, porque é idempotente.

- [ ] **Step 4: Publicar**
  1. Fazer merge de `feat/fotos-ia` em `master`.
  2. `git push origin master` e, 5 s depois, `git push origin master:main`.
  3. Conferir que o run do `deploy-api.yml` **deste commit** terminou `success` (Verify, health e CORS). Se a fila cancelar, rodar `gh workflow run deploy-api.yml --ref main`.
  4. Esperar o front da `main` ficar verde.

- [ ] **Step 5: Conferência em produção**
  - `GET https://www.prestarecondominios.com.br/mediapipe/blaze_face_short_range.tflite` → 200. O `.wasm` em `/mediapipe/wasm/` também → 200.
  - O chunk do console com "Chegue mais perto" está no ar. Procurar com acento escapado (`\xFA` etc.).
  - No Boa Vista, com morador de teste com aceite:
    1. Trocar a foto no console pela webcam e ver as dicas.
    2. No RDS, a linha de `fotos_avaliacao` desse hash tem `caixa_lida = 1` e `recortar = 1`.
    3. O rosto ficou `synced` no facial.
  - Editar só o telefone de outro morador e conferir que nada mudou no cache (`recortar` igual).
  - Ver o CRM com a origem "Foto salva" no custo do Rekognition.
  - Não reenviar rostos em massa e não mexer em cadastro real.

- [ ] **Step 6: App no emulador (sem lojas)**
  1. Usar o `Voltz_35` com `-gpu host -cores 4` e câmera frontal `webcam0`.
  2. Instalar o APK de debug.
  3. **Em Perfil > Editar:** tirar a selfie. A dica aparece, o desafio aparece e a captura é automática depois do desafio. Salvar. No RDS, `foto_sem_prova_vida` fica NULL.
  4. Repetir pela galeria: `foto_sem_prova_vida` fica igual ao `refFoto` da foto nova. A ficha do morador no console mostra o detalhe, e a Saúde não ganha item.
  5. **Em Novo visitante:** a câmera não pede desafio e "Usar esta foto" confirma quando a dica é ruim.
  6. Negar a permissão de câmera: cai no picker de hoje.

- [ ] **Step 7: Relatório e memória**

Relatório `docs/operacao/fotos-ia-entrega-a-2026-12-17.md` com os commits, o que foi conferido, o que ficou pendente e os limiares a calibrar com fotos reais (`LIMITES_GUIA` e `LimitesGuiaApp`). Atualizar a memória do projeto.

---

## Auto-revisão (feita)

**Cobertura do spec:**

| Requisito | Onde |
|---|---|
| A1: recorte e luz em `normalizarFotoParaTerminal` | Task 2 |
| A1: caixa e brilho no cache | Tasks 1 e 3 |
| A1: origem `salvar` com teto próprio | Task 3 |
| A1: envio só lê o cache | Task 4 |
| A1: avaliação quando a foto é salva | Tasks 4 e 5 |
| A1: sem reenvio em massa | marca `recortar`, Tasks 3 e 5, e Review Focus 3 |
| A1: Resolver de rosto com erro | Task 5 |
| A1: foto de interfone não é recortada de novo | Task 2 |
| A1: original intacta | Task 2, recorte só na cópia |
| A1: consentimento | Task 4 |
| A2: detector servido pelo console, sem CDN, sob demanda e com falha segura | Task 6 |
| A2: dicas em ordem e moldura | Tasks 6 e 7 |
| A2: confirmação | Tasks 7 e 8 |
| A2: `facial-capture` | Task 7 |
| A2: webcam e upload de Moradores, Visitantes/Prestadores, Funcionários (`prestadores-page`) e Liberar | Task 8 |
| A3: tela de câmera com ML Kit | Task 11 |
| A3: mesmas dicas e ordem | Task 10 |
| A3: prova de vida só do titular, piscar ou virar > 15°, ao acaso, captura automática | Tasks 10 e 11 |
| A3: todas as telas de `getPhoto` de rosto | Task 11 |
| A3: galeria marcada em coluna nova, só na ficha | Tasks 1, 9 e 11 |
| A3: emulador | Task 12 |
| Produção: SQL antes do push, main e master, conferência | Task 12 |

O placar do CRM foi incluído porque o spec pede que o custo apareça. Ele entra na Task 3.

**Decisões do Claude neste plano** (o "como", delegado):
- **Marca `recortar` no cache.** É o que separa foto nova de rosto já gravado, porque a varredura e a ficha também passam a guardar a caixa.
- **Avaliação ao salvar antes do sync.** A cadeia em segundo plano do salvamento espera a avaliação, com teto de 8 s, e só então dispara o sync. O sync e o envio ao terminal não chamam nem esperam o Rekognition. Sem isso, a primeira gravação sairia sem recorte.
- **`FotoQualidadeModule` próprio,** para o `FacialModule` usar o serviço sem ciclo com o `DiagnosticoModule`.
- **Marca da selfie como `refFoto`.** Fica sem resíduo quando a foto é trocada por outra via.
- **Câmera frontal com botão de virar** nos cadastros de terceiros.
- **Limiares de largura:** 0,15 no console e 0,30 no app.

**Tipos conferidos entre tarefas:**
- `RostoParaRecorte` aparece nas Tasks 2, 3 e 4.
- `TipoFotoFacial`, `avaliarFotoAoSalvar` e `syncDepoisDeFotoNova` aparecem nas Tasks 4 e 5.
- `DicaRosto`, `TEXTO_CONFIRMAR_FOTO`, `confirmarUsoDaFoto`, `dicaDaImagem` e `DETECTOR_ROSTO` aparecem nas Tasks 6, 7 e 8.
- `QuadroRosto`, `RostoNoQuadro` e `textoConfirmarFoto` aparecem nas Tasks 10 e 11.
- `prova_vida` e `foto_sem_prova_vida` aparecem nas Tasks 1, 9 e 11.
