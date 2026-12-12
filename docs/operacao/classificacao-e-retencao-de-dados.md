# Classificação e retenção de dados — Prestare

Última revisão: 2026-11-04 · Dono: o fundador · Revisão: semestral e a cada novo tipo de dado coletado. Papéis LGPD: o condomínio é o **controlador**; a Prestare é **operadora** (trata os dados a mando do condomínio). Controles relacionados: OC-3 e OC-4 em [objetivos-de-controle.md](objetivos-de-controle.md).

Nomes de modelos vêm de `click-cond-web/prisma/schema.prisma`; código em `click-cond-web/apps/api/src/app/`.

## 1. Classes

| Classe | Definição | Tratamento mínimo |
|---|---|---|
| **C4 Sensível** | Biometria e documentos de identificação | Prazo de vida definido, expurgo físico, consentimento, nunca em log, mascarado na interface |
| **C3 Pessoal** | Identifica pessoa: nome, e-mail, telefone, CPF, placa, apartamento, eventos de acesso | Acesso por papel e por condomínio (`TenantGuard`), auditoria |
| **C2 Credencial/segredo** | Senhas (hash), JWT, códigos MFA (hash), tokens internos, chaves de nuvem | Nunca no repositório; só hash quando persistido; rotação (ver plano de incidentes) |
| **C1 Interno** | Configuração do condomínio, regras de acesso, textos de comunicados | Acesso por papel |
| **C0 Público** | Conteúdo da landing, `/sobre` | Livre |

## 2. Inventário

| Dado | Onde | Classe | Retenção real |
|---|---|---|---|
| Foto de rosto de morador (`Moradores.foto_pessoa`, `face_id`) | S3 privado `prestare-arquivos-850401152034` (`moradores/`), entregue por URL assinada de até 1 h + banco + terminal facial | C4 | Enquanto o morador estiver vinculado; apagada ao revogar a biometria ou excluir a conta/morador (desde 12/12, C10: o arquivo sai junto, se nenhuma outra linha o referencia; a varredura diária de órfãos, quando ligada com `FOTOS_ORFAS_VARREDURA=on`, apaga o que falhar) |
| Foto de rosto e de documento de visitante/pessoa (`Visitantes`, `Pessoas`: `foto_pessoa`, `foto_documento`) | S3 (`visitantes/`, `convites/`) + banco | C4 | **90 dias** após o fim da visita (expurgo diário); só o arquivo e a coluna são apagados, o registro da visita permanece |
| Foto/documento de prestador (`Prestadores_servico`) | S3 + banco | C4 | Sem expurgo automático hoje — ver pendências |
| Número do documento (`doc_identificacao`, `documento`) | Banco | C3/C4 | Segue o registro; exibido mascarado na interface |
| Convites de visita (vencidos, abandonados, recusados) | Banco | C3 | **7 dias** após o fim da validade (`DIAS_RETENCAO_CONVITE`) |
| Cadastro de usuário (`Users`: nome, e-mail, CPF, telefone, foto, `fcm_token`) | Banco | C3 | Enquanto a conta existir; exclusão pelo titular remove a conta |
| Eventos de acesso (`Acessos_Facial`, visitas, `Auditoria`, `AuditLog`) | Banco | C3 | Sem prazo de expurgo definido hoje — ver pendências |
| Consentimentos | Banco (append-only) | C3 | Guardados como prova; a revogação é novo registro. Desde 12/12 (C06) a declaração da portaria virtual liga a chamada e o pedido (`id_chamada`, `id_pedido`), guarda as falas do sim mascaradas (`prova`) e a versão das perguntas da voz (`versao`); a cópia em `Interfone_Pedidos.consentimento_prova` sai aos 90 dias |
| Senhas | `Users.password`, `Funcionarios_Portaria`, `crm_admins` | C2 | bcrypt (hashes MD5 legados migram no login) |
| Código MFA | `Mfa_Challenges` | C2 | Hash bcrypt; vale 10 min, apagado ao ser usado |
| Dispositivo confiável MFA | `User_Trusted_Devices` | C2 | 30 dias; só o hash SHA-256 do token é guardado |
| Perguntas e respostas do assistente IA | Enviadas ao Bedrock (sa-east-1) ou ao Gemini na contingência | C3 | Ver pendências sobre o contrato de retenção do provedor |
| Logs da aplicação | CloudWatch Logs | C1 (podem conter ids) | 30 dias |
| Portaria virtual — conversa (`Interfone_Chamadas.ia_transcricao`, `ia_resumo`, `ia_metricas`) | Banco | C3 | Transcrição **30 dias**, resumo e métricas **90 dias** (`InterfoneFotoService.tickTranscricao`/`tickIa`); a classificação e o registro da chamada ficam |
| Portaria virtual — pedido ao morador (`Interfone_Pedidos`: `nome_falado`, `nome_ouvido`, `motivo`, `mensagem`, `documento`, `empresa`) | Banco | C3 | **90 dias** (C07/C12, 12/12): motivo, recado, documento e empresa apagados, nome reduzido às iniciais, nome ouvido apagado (`anonimizado_em`); ficam estado, horários, unidade e `respondido_por_nome` (auditoria de quem autorizou). Remover a Pessoa anonimiza na hora os pedidos das visitas dela, menos os de chamada em andamento ou com alerta `ia_suspeita`/`ia_urgente` aberto ou de até 90 dias (ficam como evidência até os 90 dias); a chamada (conversa, resumo, foto) nunca é zerada pela remoção, segue a retenção normal |
| Portaria virtual — alertas (`Guarita_Alertas` tipo `ia_suspeita`/`ia_urgente`) | Banco | C3 | A descrição (que copia o resumo da IA) vira a frase padrão aos **90 dias**; o alerta fica |
| Foto da câmera do portão (`Interfone_Chamadas.foto`, `Interfone_Pedidos.foto`) | S3 (`interfone/`) + banco | C4 | **24 h** sem visita vinculada; **90 dias** com visita (`tickFotosSemVisita`/`tickFotos`) |
| Logs da central de voz (journald da EC2 de voz) | EC2 `voz` | C3 (nomes abreviados, falas mascaradas) | **30 dias** (`MaxRetentionSec=30day` + `MaxFileSec=1day`, teto real de 31 dias; `ForwardToSyslog=no` para não haver cópia em `/var/log/syslog`, que seguiria o logrotate; desde 12/12, C07). Se o rsyslog da instância ler o journal por `imjournal`, o instalador avisa e o prazo do `/var/log/syslog` passa a depender de `/etc/logrotate.d/rsyslog` |
| Versões antigas de arquivos | Versionamento do bucket de arquivos | C3/C4 | 90 dias após deixar de ser a versão atual (regra de expiração de versões não correntes). Vale também para rosto e documento apagados: a API só cria o marcador de exclusão (sem permissão de apagar versões, conferido em 12/12) |
| Segredos (`/prestare/api/*`) | SSM Parameter Store, SecureString com KMS `alias/prestare-dados` | C2 | Até serem rotacionados; sem valor no repositório |
| Backups do RDS | AWS (criptografados) | C3/C4 | 7 dias (backup automático + PITR); a réplica Multi-AZ não é backup (ver [plano-recuperacao-desastre.md](plano-recuperacao-desastre.md)) |

## 3. Como o expurgo funciona (o que de fato roda)

### 3.1 Visitantes e pessoas — 90 dias

`VisitantesService.tickRetencaoDadosVisitantes(diasRetencao = 90)` em `visitantes/visitantes.service.ts`:

1. Roda 5 minutos após o boot e depois a cada 24 h (`setTimeout`/`setInterval`).
2. Seleciona visitas com `data_saida` anterior ao prazo (e, para `Pessoas`, sem visita aberta há mais de 90 dias).
3. Apaga os arquivos no storage com `StorageService.deleteUrl(url, PREFIXOS_FOTO_VISITANTE)` e zera `foto_pessoa`/`foto_documento` no banco.
4. Registra o total em log (`[LGPD Retenção]`) e em auditoria (`detalhes.prazoDias`).
5. A falha em uma etapa não interrompe a outra (o expurgo de `Pessoas` roda mesmo se o legado `Visitantes` falhar).

Teste: `visitantes/retencao-lgpd-pessoas.spec.ts`.

### 3.2 Proteção do próprio expurgo

`deleteUrl` em `common/storage/storage.service.ts` só apaga se:
- a URL pertence ao storage configurado (URL de outro host é ignorada; com o bucket privado, a chave é extraída da URL assinada ou do caminho guardado);
- a key não contém `..`;
- a key começa com um dos prefixos do dono: `PREFIXOS_FOTO_CONVITE` (`convites/`), `PREFIXOS_FOTO_VISITANTE` (`visitantes/`, `convites/`), `PREFIXOS_FOTO_MORADOR` (`moradores/`).

Motivo: o valor de foto pode vir do cliente; sem isso um `foto_url` forjado faria o expurgo apagar objetos arbitrários do bucket. Teste: `common/storage/storage-delete-prefixo.spec.ts`. A função devolve `false` sem lançar erro: o expurgo é best-effort e a falha só aparece como `warn` nos logs.

### 3.3 Convites — 7 dias

`ConvitesService.tickRetencaoConvites` (`convites/convites.service.ts`): mesmo ciclo diário (6 min após o boot), apaga a foto e o registro dos convites expirados (aguardando/preenchidos) e recusados, até 500 por rodada. Convite confirmado não é apagado: virou `Visitantes` e segue o prazo de 90 dias.

### 3.4 Biometria do morador

- Revogação do consentimento (`ConsentimentosService.revogarBiometria`): apaga a foto (`PREFIXOS_FOTO_MORADOR`) e registra a revogação sem editar o consentimento original. Teste: `consentimentos/revogar-biometria-foto.spec.ts`.
- Exclusão de conta (`POST /users/delete-account`, `auth/mobile-auth.service.ts`): remove o acesso web do funcionário e manda o terminal apagar o rosto (`unsyncMorador`, best-effort). Teste: `auth/delete-account-facial.spec.ts`.
- Rede de segurança: `tickFantasmas` (facial) remove rostos órfãos dos terminais Dahua e Intelbras, inclusive de prestadores, e audita como `FANTASMAS_REMOVIDOS`.
- Visitante, pessoa e prestador sem declaração de consentimento biométrico (nunca declarou ou revogou): o sync tira o rosto de todos os terminais (C11). Desde 12/12 cada remoção que aconteceu de fato vai para a auditoria do condomínio como `BIOMETRIA_SEM_DECLARACAO` ("Rosto retirado: sem declaração de consentimento", com o nome), para o síndico entender por que alguém deixou de entrar pelo rosto; o log da API leva só o id. Teste: `facial/prestador-revogacao-biometria.spec.ts`.

### 3.5 Condomínio que sai da base

`CrmCondominiosService.purgar` (`crm/crm-condominios.service.ts`): só aceita condomínio **já desativado** e a confirmação pelo nome; se houver histórico de acessos, exige opção explícita (`purgarHistoricoAcessos`). Desativação e reativação ficam em auditoria (`DEACTIVATE`/`REACTIVATE`).

## 4. Direitos do titular (LGPD art. 18)

| Pedido | Como atender hoje |
|---|---|
| Exclusão | Titular usa "excluir conta" no app; para visitante, o expurgo dos 90 dias ou pedido ao condomínio, que aciona o fundador |
| Revogação de biometria | Fluxo de revogação no app/portaria (`ConsentimentosService`) |
| Acesso / correção | Pelo condomínio (controlador) e, em apoio, pelo fundador via e-mail/WhatsApp |
| Portabilidade | Sob demanda, manual, pelo fundador |

Prazo interno de resposta ao condomínio: 5 dias úteis. Responsável: o fundador.

## 5. Riscos aceitos / pendentes

1. **Fotos**: desde 2026-11-04 ficam em bucket privado (Block Public Access, SSE-KMS com bucket key, versionamento, política só HTTPS, ACLs desabilitadas) e são servidas por URL assinada de até 1 h. Foram migrados 8 objetos do bucket público antigo `storage-click-dev` (outra conta, intocado e ainda público até ser desativado); 12 mídias de teste do WhatsApp não foram recuperáveis. Atenção: o versionamento guarda por 90 dias a versão anterior de um arquivo apagado ou substituído, então o expurgo de 90 dias só remove o dado de fato ao fim de mais 90 dias; considerar isso ao atender pedido de exclusão (apagar também as versões, se o titular exigir). **Conferido em 12/12 no IAM**: o role da API não tem `s3:ListBucketVersions` nem `s3:DeleteObjectVersion`, então todo `apagarChave`/`deleteUrl` (exclusão de conta, morador, pessoa, prestador, troca de foto, expurgo de 90 dias e varredura de órfãos) só cria o marcador de exclusão: o arquivo some do sistema na hora, e a versão anterior, inclusive de rosto e documento, fica recuperável por quem tem acesso ao bucket até a regra de versões não correntes a apagar (até 90 dias). A página pública `exclusao-de-conta.html` diz exatamente isso desde 12/12 ("apagado na hora; a cópia de segurança expira em até 90 dias"). Para encurtar, há duas opções pendentes de decisão: regra de ciclo de vida com expiração curta das versões não correntes só nas pastas de biometria (`moradores/`, `visitantes/`, `convites/`, `interfone/`, `prestadores/`), ou dar ao role `s3:ListBucketVersions` + `s3:DeleteObjectVersion` e apagar todas as versões dessas pastas na exclusão.
2. **Expurgo é best-effort**: se a remoção no S3 falhar, a coluna é zerada mas o objeto pode permanecer órfão. Desde 12/12 (C10) há a rede de segurança: `VarreduraFotosOrfasService` (`common/storage/fotos-sem-referencia.ts`), uma vez por dia no cluster (trava `storage:fotos-orfas`), lista `moradores/`, `visitantes/`, `convites/`, `interfone/` e `prestadores/` e apaga, em lotes de até 200, o objeto com mais de 7 dias que nenhuma coluna de foto do banco referencia (busca pela chave, em todas as tabelas de `COLUNAS_COM_ARQUIVO`). Exclusão de conta, morador, pessoa e prestador, troca de foto e purga do condomínio também apagam o arquivo na hora, depois do commit, com a mesma conferência de referência. A varredura precisa de `s3:ListBucket` no role da instância; sem ela, registra `Varredura de fotos órfãs interrompida` e não apaga nada. Coluna nova que guarde URL de foto precisa entrar em `COLUNAS_COM_ARQUIVO`.
   - **Desde 12/12 é opt-in**: só roda com `FOTOS_ORFAS_VARREDURA=on`. Ligar **pelo parâmetro `/prestare/api/FOTOS_ORFAS_VARREDURA` no SSM** (vira env no boot), nunca pela env do Elastic Beanstalk: o env do EB está no limite de 4096 caracteres e o `update-environment` falha sem aviso. Sem a variável, nenhum processo varre — a API local aponta para o RDS de produção com outro bucket e apagaria fotos válidas. Sem ela, a limpeza na hora (depois do commit) continua; só a retentativa diária fica parada. Por isso a página `exclusao-de-conta.html` não promete a rotina diária (12/12): se a remoção falhar na hora, aponta o canal do encarregado.
   - **Como ligar (12/12)**: 1) `FOTOS_ORFAS_VARREDURA=ensaio` no SSM: a passada lista as pastas e registra no log só a contagem por pasta (objetos, referenciados, candidatos e se alguma trava pararia), sem apagar e sem nomes de arquivo; usa a trava `storage:fotos-orfas:ensaio`, separada da real. 2) Conferido o ensaio, `on`. Se o estoque antigo de órfãos passar de 20% numa pasta, a trava de sanidade aborta a passada; para a limpeza inicial, pôr `/prestare/api/FOTOS_ORFAS_FRACAO_MAXIMA` (entre 0 e 1, por exemplo `1`) depois de conferir o ensaio, e **tirar** o parâmetro depois da primeira passada boa. A trava de "pasta com objetos e nenhuma referência" continua valendo mesmo com a liberação (é o sinal de banco errado). Pastas com menos de 50 objetos não passam pelas travas por pasta (um único órfão em `prestadores/` não pode parar tudo), mas a soma de todas as pastas passa pelas mesmas travas; para elas valem o lote de 200 e a releitura de referência antes de cada exclusão. Conferir no log do boot a linha `Varredura de fotos órfãs agendada (on|ensaio, trava de fração N%)` e, na primeira hora, a linha da passada (`ENSAIO`, `abortada` ou `apagado(s)`).
   - **Travas de sanidade**: a passada lista todas as pastas antes de apagar qualquer coisa e é abortada inteira (log `Varredura de fotos órfãs abortada, nada apagado`, nível ERROR) se uma pasta com candidatos não tiver nenhuma referência no banco, ou se mais de 20% dos objetos dela forem candidatos a órfão (`FOTO_ORFA_FRACAO_MAXIMA`).
   - **Pastas varridas e por que a lista de referências está completa** (conferido em 12/12 contra o schema e contra todo `uploadDataUrl`/`PutObject` da API): `moradores/` (Moradores, Users), `visitantes/` e `visitantes/registro` (Visitantes, Pessoas, Convites_Visita, Interfone_Pedidos), `convites/` (Convites_Visita, Pessoas, Visitantes), `interfone/` e `interfone/rosto` (Interfone_Chamadas, Interfone_Pedidos, Pessoas), `prestadores/` (Prestadores_servico). Não seguram arquivo de propósito: `AuditLog`/`Auditoria.detalhes` (URL da foto substituída só como registro), `Cards_Ao_Vivo.conteudo_json` (apagado 24 h após o fim, menos que a idade mínima de 7 dias) e `agente_comandos` (minutos). **Não são varridas** as pastas dos outros módulos (`areas-sociais/`, `atas/`, `assembleias/`, documentos, `encomendas/`, `financeiro/`, `ocorrencias/`, `delivery-portao/`, `funcionarios/`, `sindicos/`, `condominios/`, `whatsapp/`): parte das referências delas fica em texto livre (anexos, links) e a lista não está completa.
3. **Prestadores** e **eventos de acesso/auditoria** não têm prazo de expurgo automático. Decisão pendente de prazo (proposta inicial: 12 meses para eventos de acesso, 5 anos para auditoria e consentimentos), a ser fechada no próximo trimestre.
4. **Assistente IA**: confirmar e documentar a política de retenção/treinamento do Bedrock (esperado: não usa dados para treinar) e do Gemini antes de ligar a contingência para dados de clientes reais.
5. **Sem dados reais ainda**: tudo no RDS é teste; este documento vale para produção e deve ser reconferido contra o banco real no primeiro cliente.
6. Backups do RDS (7 dias) carregam dados já expurgados até saírem da janela de retenção. Com várias instâncias, o expurgo e demais tarefas agendadas rodam uma vez por cluster (trava `GET_LOCK`).
7. O expurgo roda dentro da API (timer em processo, com trava distribuída); se a API ficar fora do ar por dias, o expurgo atrasa. Os logs `[LGPD Retenção]` devem aparecer a cada dia — ausência é sinal de alerta.
