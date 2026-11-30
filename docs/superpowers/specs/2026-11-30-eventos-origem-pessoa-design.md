# Eventos de acesso: origem e pessoa em colunas próprias — design (30/11)

Mapa completo de escritores, leitores e espaços de id: `.superpowers/sdd/eventos-mapa.md`.
Plano: `docs/superpowers/plans/2026-11-30-eventos-origem-pessoa.md`.

## Problema

`Acessos_Facial` guarda duas informações em campos que não foram feitos para elas:

1. **Origem** no texto `face_id`: `trigger_manual`, `ponte_auto`, `interfone`, `interfone:pedido|portaria|morador:<id>`,
   `cred:<id>`, `credencial_qr`, `delivery:<id>`, `delivery_portao`, `G<t>-<serial>`, ou o próprio código lido
   (PIN cru, tag, placa). Leitores fazem parse (`origemDoAcesso`), `SUBSTRING(face_id,1,10)`, `face_id IN (...)` sem
   índice, e adivinham a chamada da abertura direta por janela de tempo.
2. **Pessoa** polimórfica: `id_pessoa` + `tipo_pessoa` aponta para Moradores, Prestadores_servico, Pessoas, Visitas,
   Visitantes, Users ou Funcionarios_Portaria conforme o caminho. Um mesmo visitante tem eventos com o id da Pessoa
   (negados, ponte, interfone) e com o id da Visita (entrada/saída). `funcionario` mistura Moradores e Prestadores.
   Hoje só funciona porque `pessoas`/`visitas` começam em 2 000 000/1 000 000 (offset operacional).
   Bugs já causados: ficha migrada sem as entradas faciais de sucesso; alternância/dedup do facial sem achar o
   último sucesso do visitante; foto de prestador no evento de morador-funcionário; anti-passback entre pessoas
   diferentes de mesmo id.

## Decisão

Colunas tipadas, **gravadas por quem cria o evento** (só a API — o agente não muda), com backfill dos eventos
existentes. Leitores passam às colunas com *fallback* para o legado quando a coluna está NULL. `face_id`,
`id_pessoa` e `tipo_pessoa` continuam sendo gravados exatamente como hoje durante a transição (leitores antigos,
Express dev, scripts). Tudo aditivo; rollback = voltar a API (as colunas ficam, inofensivas).

### Colunas novas em `Acessos_Facial`

| coluna | tipo | FK / onDelete | índice | conteúdo |
|---|---|---|---|---|
| `origem` | VARCHAR(30) NULL | — | — (YAGNI; nenhum leitor filtra só por origem sem condomínio/id) | valor fechado abaixo; NULL = evento antigo não deduzido |
| `id_chamada` | INT NULL | `Interfone_Chamadas.id` SET NULL (`fk_acfac_chamada`) | `idx_acfac_chamada` | chamada do interfone da abertura (pedido, portaria, morador, direta) |
| `id_pedido` | INT NULL | `Interfone_Pedidos.id` SET NULL (`fk_acfac_pedido`) | `idx_acfac_pedido` | pedido autorizado pelo morador |
| `id_morador` | INT NULL | `Moradores.id` SET NULL (`fk_acfac_morador`) | `idx_acfac_morador_ts (id_morador, timestamp)` | morador e morador-funcionário |
| `id_pessoa_ref` | INT NULL | `pessoas.id` SET NULL (`fk_acfac_pessoa_ref`) | `idx_acfac_pessoa_ref_ts (id_pessoa_ref, timestamp)` | visitante/prestador/entregador cadastrado (modelo novo) |
| `id_visita` | INT NULL | `visitas.id` SET NULL (`fk_acfac_visita`) | `idx_acfac_visita` | a visita julgada/aberta (quando conhecida) |
| `id_visitante` | INT NULL | `Visitantes.id` SET NULL (`fk_acfac_visitante`) | `idx_acfac_visitante` | legado (flag desligada, `visitante_X`); some quando Visitantes for aposentada |
| `id_prestador` | INT NULL | `Prestadores_servico.id` SET NULL (`fk_acfac_prestador`) | `idx_acfac_prestador_ts (id_prestador, timestamp)` | prestador da Gestão de Acesso (`tipo_pessoa='funcionario'`) |
| `id_operador_user` | INT NULL | `Users.id` SET NULL (`fk_acfac_op_user`) | `idx_acfac_op_user` | quem acionou manualmente (síndico/admin) |
| `id_operador_portaria` | INT NULL | `Funcionarios_Portaria.id` SET NULL (`fk_acfac_op_portaria`) | `idx_acfac_op_portaria` | porteiro do console que acionou |

SET NULL em todas: o evento é registro de acesso físico e não some com o cadastro (mesma política de
`fk_acfac_device` RESTRICT e do `nome_pessoa` snapshot). Nota LGPD (fora do escopo): apagar a conta zera
`id_morador` mas mantém `nome_pessoa`.

Prisma (fonte `click-cond-web/prisma/schema.prisma`; NUNCA editar o gerado): os 10 campos escalares + 9 `@relation`
com `onDelete: SetNull` e os `map:` acima, back-relations `acessosFacial Acessos_Facial[]` (nomes de relação
explícitos: `"AcessoMorador"`, `"AcessoPessoaRef"`, `"AcessoVisita"`, `"AcessoVisitante"`, `"AcessoPrestador"`,
`"AcessoOperadorUser"`, `"AcessoOperadorPortaria"`, `"AcessoChamada"`, `"AcessoPedido"`) em Moradores, Pessoas, Visitas,
Visitantes, Prestadores_servico, Users, Funcionarios_Portaria, Interfone_Chamadas, Interfone_Pedidos, e os índices.
Depois: `npx prisma generate --schema=prisma/schema.prisma` (de `click-cond-web`).

### Valores fechados de `origem` (`common/evento-acesso.util.ts` `ORIGENS_EVENTO`)

`facial` · `qrcode` (QR estático do morador) · `qrcode_dinamico` (P1/P2, `cred:`) · `pin` (PIN da visita lido como
QR) · `tag` · `placa` · `guarita` (receptor Linear) · `manual` (porteiro/síndico acionou) · `portaria_virtual`
(pedido do interfone autorizado pelo morador) · `portaria_interfone` (porteiro cadastrou/abriu na chamada) ·
`morador_interfone` (morador cadastrou/abriu na chamada, inclusive "abrir para a entrega") · `interfone_direto`
(porteiro/central/morador abriu a chamada sem cadastro; quem foi está em `Interfone_Chamadas`) · `delivery_portao`.

VARCHAR + union TS + teste, sem ENUM/CHECK (mesma escolha de `Credenciais_Acesso.origem`): valor novo não exige ALTER.
Não existe origem `botoeira` real (botão físico não gera evento); evento de ponte herda a origem da leitura.
`evento` (`entrada/saida/negado/acionado_auto/acionado_manual/falha_acionamento`) e `tipo_dispositivo` não mudam.

### Regra de preenchimento por escritor

Todos passam por `registrarEvento(device, dados)` com `dados.refs?: RefsEvento`; a Guarita monta o mesmo objeto.

| escritor | origem | refs |
|---|---|---|
| `triggerDevice` | `manual` | `id_operador_portaria = sub` se `tipo_sub==='funcionario_portaria'`, senão `id_operador_user = sub`; operador da central (`papel`) → nenhum |
| webhook, QR dinâmico (d, e sucesso) | `qrcode_dinamico` | morador → `id_morador`; visita → `id_pessoa_ref` + `id_visita` da credencial |
| webhook, QR estático | `qrcode` (morador) / `pin` (achou visita pelo `codigo_acesso`) / `qrcode` (ninguém) | idem |
| webhook, tag / placa / external_id | `tag` / `placa` / `facial` | pelo **espaço resolvido no ramo** (`EspacoPessoa`): Moradores → `id_morador`; Prestadores_servico → `id_prestador`; Pessoas → `id_pessoa_ref`; Visitantes → `id_visitante`; vaga da placa com visita → também `id_visita` |
| webhook, negados após identificar (f) | da leitura | refs da pessoa + `id_visita` se a credencial já escolheu a visita |
| webhook, sucesso/concorrência visitante (h, i) | da leitura | migrado: `id_visita = v.id`, `id_pessoa_ref = v.id_pessoa`; legado: `id_visitante = v.id` |
| webhook, sucesso morador/funcionário (g) | da leitura | `id_morador` ou `id_prestador` |
| ponte (j) | da leitura | os mesmos refs da leitura (+ `id_visita` se houver) |
| interfone pedido | `portaria_virtual` | `id_pedido`, `id_chamada`, e (com visita) `id_visita`, `id_pessoa_ref` |
| interfone cadastro portaria / morador | `portaria_interfone` / `morador_interfone` | `id_chamada`, `id_visita = r.idVisita`, `id_pessoa_ref = r.idPessoa` (entrega: só `id_chamada`) |
| interfone abrir direto | `interfone_direto` | `id_chamada = c.id` |
| DTMF (`registrarAberturaExterna`) | igual ao ctx | igual ao ctx |
| `completarEvento` (W3) | — | onde `id_pedido = p.id` (fallback `face_id` marcador) e `id_pessoa_ref IS NULL`: grava `id_pessoa_ref`, `id_visita` além do legado |
| delivery portão | `delivery_portao` | nenhum (passe do entregador) |
| guarita | `guarita` | `id_morador` do dono |

Proteção: se o `create` falhar com P2003 (FK — cadastro apagado entre a resolução e a gravação), `registrarEvento`
regrava sem os ids (mantém `origem`) e loga warn. Registrar o acesso nunca derruba o webhook nem a abertura.

`id_pessoa` legado continua com o mesmo valor de hoje (inclusive o id da Visita em h/i) até a fase opcional C.

### SQL aditivo — `prisma/sql/2026-11-30-eventos-origem-pessoa.sql`

Convenção do repo (`2026-11-27-interfone.sql`): cada passo idempotente via `information_schema` + `PREPARE`,
`SET SESSION lock_wait_timeout = 10`, MySQL 8.4, aplicar pelo CloudShell + túnel ANTES do deploy, depois rodar o
`-verificacao.sql` (todas as linhas `OK`). Núcleo (cada linha vira um passo condicional no arquivo):

```sql
ALTER TABLE `Acessos_Facial`
  ADD COLUMN `origem` VARCHAR(30) NULL AFTER `face_id`,
  ADD COLUMN `id_chamada` INT NULL, ADD COLUMN `id_pedido` INT NULL,
  ADD COLUMN `id_morador` INT NULL, ADD COLUMN `id_pessoa_ref` INT NULL,
  ADD COLUMN `id_visita` INT NULL, ADD COLUMN `id_visitante` INT NULL,
  ADD COLUMN `id_prestador` INT NULL,
  ADD COLUMN `id_operador_user` INT NULL, ADD COLUMN `id_operador_portaria` INT NULL;   -- INSTANT

ALTER TABLE `Acessos_Facial`
  ADD INDEX `idx_acfac_chamada` (`id_chamada`), ADD INDEX `idx_acfac_pedido` (`id_pedido`),
  ADD INDEX `idx_acfac_morador_ts` (`id_morador`, `timestamp`),
  ADD INDEX `idx_acfac_pessoa_ref_ts` (`id_pessoa_ref`, `timestamp`),
  ADD INDEX `idx_acfac_visita` (`id_visita`), ADD INDEX `idx_acfac_visitante` (`id_visitante`),
  ADD INDEX `idx_acfac_prestador_ts` (`id_prestador`, `timestamp`),
  ADD INDEX `idx_acfac_op_user` (`id_operador_user`), ADD INDEX `idx_acfac_op_portaria` (`id_operador_portaria`),
  ALGORITHM=INPLACE, LOCK=NONE;

ALTER TABLE `Acessos_Facial`
  ADD CONSTRAINT `fk_acfac_chamada`     FOREIGN KEY (`id_chamada`)     REFERENCES `Interfone_Chamadas` (`id`)    ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_pedido`      FOREIGN KEY (`id_pedido`)      REFERENCES `Interfone_Pedidos` (`id`)     ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_morador`     FOREIGN KEY (`id_morador`)     REFERENCES `Moradores` (`id`)             ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_pessoa_ref`  FOREIGN KEY (`id_pessoa_ref`)  REFERENCES `pessoas` (`id`)               ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_visita`      FOREIGN KEY (`id_visita`)      REFERENCES `visitas` (`id`)               ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_visitante`   FOREIGN KEY (`id_visitante`)   REFERENCES `Visitantes` (`id`)            ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_prestador`   FOREIGN KEY (`id_prestador`)   REFERENCES `Prestadores_servico` (`id`)   ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_op_user`     FOREIGN KEY (`id_operador_user`)     REFERENCES `Users` (`id`)                 ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT `fk_acfac_op_portaria` FOREIGN KEY (`id_operador_portaria`) REFERENCES `Funcionarios_Portaria` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
```
As FKs entram com as colunas vazias (sem órfão possível); a tabela é pequena (só teste) — a cópia do ADD FOREIGN KEY
é segundos. `-verificacao.sql`: uma linha por coluna, índice e FK (`OK`/`FALTA`).

### SQL de backfill — `prisma/sql/2026-11-30-eventos-origem-pessoa-backfill.sql`

Idempotente (só toca `... IS NULL`); roda **duas vezes**: logo após o ALTER e depois do deploy (pega o que a API
antiga gravou no intervalo). Começa por uma pré-checagem que **para** se as faixas não valerem:

```sql
SELECT 'Visitantes < 1M' item, IF(COALESCE(MAX(id),0) < 1000000,'OK','FALHA') status FROM Visitantes
UNION ALL SELECT 'visitas em [1M,2M)', IF(COALESCE(MIN(id),1000000) >= 1000000 AND COALESCE(MAX(id),0) < 2000000,'OK','FALHA') FROM visitas
UNION ALL SELECT 'pessoas >= 2M', IF(COALESCE(MIN(id),2000000) >= 2000000,'OK','FALHA') FROM pessoas;
-- Qualquer FALHA: não rodar a parte de pessoas (as regras de faixa abaixo); a de origem pode rodar.
```

Origem (ordem importa — marcadores primeiro, depois tipo do aparelho):
```sql
UPDATE Acessos_Facial af JOIN Interfone_Pedidos p
   ON p.id = CAST(SUBSTRING(af.face_id, 18) AS UNSIGNED) AND p.id_condominio = af.id_condominio
   SET af.id_pedido = p.id, af.id_chamada = p.id_chamada
 WHERE af.face_id LIKE 'interfone:pedido:%' AND af.id_pedido IS NULL;
UPDATE Acessos_Facial SET origem = 'portaria_virtual' WHERE origem IS NULL AND face_id LIKE 'interfone:pedido:%';
UPDATE Acessos_Facial af JOIN Interfone_Chamadas c
   ON c.id = CAST(SUBSTRING(af.face_id, 20) AS UNSIGNED) AND c.id_condominio = af.id_condominio
   SET af.id_chamada = c.id WHERE af.face_id LIKE 'interfone:portaria:%' AND af.id_chamada IS NULL;
UPDATE Acessos_Facial SET origem = 'portaria_interfone' WHERE origem IS NULL AND face_id LIKE 'interfone:portaria:%';
UPDATE Acessos_Facial af JOIN Interfone_Chamadas c
   ON c.id = CAST(SUBSTRING(af.face_id, 19) AS UNSIGNED) AND c.id_condominio = af.id_condominio
   SET af.id_chamada = c.id WHERE af.face_id LIKE 'interfone:morador:%' AND af.id_chamada IS NULL;
UPDATE Acessos_Facial SET origem = 'morador_interfone' WHERE origem IS NULL AND face_id LIKE 'interfone:morador:%';
UPDATE Acessos_Facial SET origem = 'interfone_direto'  WHERE origem IS NULL AND face_id = 'interfone';
UPDATE Acessos_Facial SET origem = 'manual'            WHERE origem IS NULL AND face_id = 'trigger_manual';
UPDATE Acessos_Facial SET origem = 'qrcode_dinamico'   WHERE origem IS NULL AND (face_id LIKE 'cred:%' OR face_id = 'credencial_qr');
UPDATE Acessos_Facial SET origem = 'delivery_portao'   WHERE origem IS NULL AND (face_id LIKE 'delivery:%' OR face_id = 'delivery_portao');
UPDATE Acessos_Facial SET origem = 'guarita'           WHERE origem IS NULL AND tipo_dispositivo = 'guarita';
UPDATE Acessos_Facial SET origem = 'placa'             WHERE origem IS NULL AND tipo_dispositivo = 'lpr';
UPDATE Acessos_Facial SET origem = 'tag'               WHERE origem IS NULL AND tipo_dispositivo = 'tag_reader';
UPDATE Acessos_Facial SET origem = IF(tipo_pessoa IN ('visitante','prestador'), 'pin', 'qrcode')
 WHERE origem IS NULL AND tipo_dispositivo = 'qrcode_reader';
UPDATE Acessos_Facial SET origem = 'facial'
 WHERE origem IS NULL AND face_id REGEXP '^(morador|visitante|prestador_servico|pessoa)_[0-9]+$';
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.qrcode_acesso = af.face_id
   SET af.origem = 'qrcode' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('morador','funcionario');
-- Terminal facial com face_id = face_id do cadastro (user_id numérico do Control iD) → facial:
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.face_id = af.face_id
   SET af.origem = 'facial' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('morador','funcionario');
UPDATE Acessos_Facial af JOIN pessoas p ON p.id = af.id_pessoa AND p.face_id = af.face_id
   SET af.origem = 'facial' WHERE af.origem IS NULL AND af.tipo_pessoa IN ('visitante','prestador');
```

Pessoa (após a pré-checagem OK):
```sql
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
   SET af.id_morador = m.id WHERE af.id_morador IS NULL AND af.tipo_pessoa = 'morador';
-- funcionario: prestador pelo face_id OU só um dos dois lados casa (id + condomínio + nome do snapshot)
UPDATE Acessos_Facial af JOIN Prestadores_servico p ON p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
   SET af.id_prestador = p.id
 WHERE af.id_prestador IS NULL AND af.id_morador IS NULL AND af.tipo_pessoa = 'funcionario'
   AND (af.face_id REGEXP '^prestador_servico_[0-9]+$' OR (af.nome_pessoa LIKE CONCAT(p.nome, '%')
        AND NOT EXISTS (SELECT 1 FROM Moradores m WHERE m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
                          AND LOWER(m.tipo) = 'funcionario' AND af.nome_pessoa LIKE CONCAT(m.nome, '%'))));
UPDATE Acessos_Facial af JOIN Moradores m ON m.id = af.id_pessoa AND m.id_condominio = af.id_condominio
   SET af.id_morador = m.id
 WHERE af.id_morador IS NULL AND af.id_prestador IS NULL AND af.tipo_pessoa = 'funcionario'
   AND af.face_id NOT REGEXP '^prestador_servico_' AND af.nome_pessoa LIKE CONCAT(m.nome, '%')
   AND NOT EXISTS (SELECT 1 FROM Prestadores_servico p WHERE p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
                     AND af.nome_pessoa LIKE CONCAT(p.nome, '%'));
UPDATE Acessos_Facial af JOIN pessoas p ON p.id = af.id_pessoa AND p.id_condominio = af.id_condominio
   SET af.id_pessoa_ref = p.id
 WHERE af.id_pessoa_ref IS NULL AND af.tipo_pessoa IN ('visitante','prestador','entregador') AND af.id_pessoa >= 2000000;
UPDATE Acessos_Facial af JOIN visitas v ON v.id = af.id_pessoa AND v.id_condominio = af.id_condominio
   SET af.id_visita = v.id, af.id_pessoa_ref = v.id_pessoa
 WHERE af.id_visita IS NULL AND af.tipo_pessoa IN ('visitante','prestador') AND af.id_pessoa BETWEEN 1000000 AND 1999999;
UPDATE Acessos_Facial af JOIN Visitantes vt ON vt.id = af.id_pessoa AND vt.id_condominio = af.id_condominio
   SET af.id_visitante = vt.id
 WHERE af.id_visitante IS NULL AND af.tipo_pessoa IN ('visitante','prestador') AND af.id_pessoa < 1000000;
-- Pedido com visita: a visita e a Pessoa dela
UPDATE Acessos_Facial af JOIN Interfone_Pedidos p ON p.id = af.id_pedido JOIN visitas v ON v.id = p.id_visita
   SET af.id_visita = v.id, af.id_pessoa_ref = COALESCE(af.id_pessoa_ref, v.id_pessoa)
 WHERE af.id_visita IS NULL AND p.tipo <> 'entrega';
-- Cadastro na chamada (portaria/morador): a visita da Pessoa com entrada a ±120 s, só se houver UMA
CREATE TEMPORARY TABLE tmp_acfac_visita AS
  SELECT af.id AS id_evento, MIN(v.id) AS id_visita, COUNT(*) AS n
    FROM Acessos_Facial af JOIN visitas v
      ON v.id_pessoa = af.id_pessoa_ref AND v.id_condominio = af.id_condominio
     AND v.data_entrada BETWEEN af.timestamp - INTERVAL 120 SECOND AND af.timestamp + INTERVAL 120 SECOND
   WHERE af.origem IN ('portaria_interfone','morador_interfone') AND af.id_visita IS NULL
   GROUP BY af.id;
UPDATE Acessos_Facial af JOIN tmp_acfac_visita t ON t.id_evento = af.id AND t.n = 1 SET af.id_visita = t.id_visita;
DROP TEMPORARY TABLE tmp_acfac_visita;
```

**Fica NULL (não dá para deduzir com segurança):**
- `origem` de `face_id` `desconhecido`, `ponte_auto`, e de leituras do terminal facial cujo `face_id` não casa
  com nenhum padrão/cadastro (QR/PIN lido pelo facial sem cadastro; cadastro já apagado). Leitores caem no parse legado.
- `id_chamada` da abertura `interfone` direta (a chamada só seria adivinhada por janela de tempo — fica a heurística
  de leitura `chamadaDaAberturaDireta` para esses antigos).
- `id_visita` dos negados/ponte de visitante gravados com o id da Pessoa (o evento não diz qual visita foi julgada)
  e dos cadastros de chamada com 0 ou 2+ visitas na janela.
- `funcionario` quando os dois lados (Moradores e Prestadores) casam id + condomínio + nome, ou nenhum casa.
- `operador`: `sub` é Users.id ou Funcionarios_Portaria.id e o evento não diz qual (a `audit_logs`
  `MANUAL_OVERRIDE` guarda o nome).
- Qualquer id que aponte para cadastro já apagado (o JOIN não casa; a FK proibiria de qualquer forma).
O `-backfill-verificacao.sql` conta o que ficou NULL por `tipo_dispositivo`/`tipo_pessoa` (informativo).

### Leitores: compatibilidade

`common/evento-acesso.util.ts` dá:
- `origemEfetiva(a)` → o mesmo tipo `OrigemAcesso` de `origemDoAcesso`, montado das colunas
  (`portaria_virtual`+`id_pedido` → `pedido_interfone`, `interfone_direto`+`id_chamada` → `{tipo:'interfone', idChamada}` …)
  e, com `origem` NULL, `origemDoAcesso(a.face_id)`. Troca mecânica nos leitores R10, R12, R16, R22, R23, R25, R31.
- `wherePessoaDoEvento(espaco, id)` → `{ OR: [{ <coluna>: id }, { <coluna>: null, tipo_pessoa, id_pessoa: id }] }`
  (fallback legado enquanto houver linha NULL) e `chavePessoaDoEvento(a)` (`mor:12`, `pes:2000001`, …) para agrupar.
- Leitores de decisão do webhook (dedup, alternância, anti-passback, presença) passam a filtrar pela coluna do
  espaço resolvido: corrige a mistura Pessoa × Visita e prestador × morador.
- `resolverInfoVisitantesPorIdAcessoFacial` e `chamadaDaAberturaDireta` ficam só para linhas com coluna NULL.
Contratos de resposta (dashboard, relatórios, ficha, feed do app, CSV) **não mudam**: console e app não precisam
de versão nova. O feed passa a preencher `id_visita` direto da coluna (mesmo campo).

## Ordem de deploy

1. CloudShell + túnel, conta 850401152034: `2026-11-30-eventos-origem-pessoa.sql` → `-verificacao.sql` (tudo OK) →
   pré-checagem + `-backfill.sql` → `-backfill-verificacao.sql`. A API em produção continua funcionando (colunas
   novas NULL; Prisma antigo não as seleciona; INSERT antigo grava NULL).
2. Push (master + main): API que **grava os dois** (colunas + legado) e cujos leitores usam as colunas com fallback.
   Pode ir num deploy só porque todo leitor aceita coluna NULL; se preferir separar, escritores primeiro, leitores no
   deploy seguinte.
3. Depois do deploy verde (passo "Verify deployed version"): rodar o backfill de novo (pega o intervalo).
4. Opcional, mais tarde (fase C, outro plano): parar de gravar marcadores em `face_id` (fica o id do rosto/rótulo da
   credencial; abertura sem credencial grava `''`), remover os fallbacks legados dos leitores, `id_pessoa` legado
   passa a ser sempre o id do espaço único ou deixa de ser lido. Só quando o Express dev e os scripts também
   tiverem migrado.

## Rollback

- Código: republicar a versão anterior da API (lê/grava só o legado; ignora as colunas). Nenhum dado legado foi
  alterado pelo backfill (ele só escreve colunas novas).
- Banco (só depois do código voltar): `2026-11-30-eventos-origem-pessoa-rollback.sql` — idempotente: DROP das 9 FKs,
  dos 9 índices e das 10 colunas. Se o código novo ainda estiver no ar, NÃO rodar (o Prisma pediria colunas que
  não existem e quebraria toda rota que lê eventos).

## Impacto

- **API**: `prisma/schema.prisma`, 4 SQL, `common/evento-acesso.util.ts` (novo), `common/origem-acesso.util.ts`
  (`interfone` ganha `idChamada?`), facial.service (registrarEvento + ~20 ramos do webhook + 9 leitores),
  interfone-acoes/interfone-cadastro/interfone-foto, delivery-portao, guarita-eventos, dashboard, relatórios +
  espinha + export, visitantes, moradores, mobile-auth (feed), areas-sociais, entrada-interfone.
- **Console**: nada obrigatório (DTOs iguais). Opcional: acrescentar os campos à interface `AcessoFacial`.
- **App**: nada (feed e `/facial/acessos/*` mantêm o formato). Sem versão nova.
- **Agente**: nada — só a API grava; ele continua mandando `external_id`/`qrcode`/`card_uid`/`placa`/frames.
- **Express dev / scripts**: nada (colunas aditivas).

## Riscos

1. Faixas de id: se algum banco (dev/clone) não tiver os offsets, a parte "pessoa" do backfill erra — por isso a
   pré-checagem que para.
2. `facial.service.ts` (8,5 mil linhas) concentra escritores e leitores de decisão; mudar alternância/anti-passback
   muda quem abre a porta. Tarefas próprias, testes de regressão do webhook (73 specs) verdes antes do merge.
3. FK no INSERT: cadastro apagado no meio do webhook → P2003 → regravação sem refs (testado).
4. Janela entre SQL e deploy: eventos gravados sem colunas até o backfill 2; leitores de decisão caem no fallback.
5. `funcionario`/`operador` antigos ficam parcialmente NULL — aceitável (sem dados reais).
