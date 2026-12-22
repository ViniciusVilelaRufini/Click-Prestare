# Ao religar a AWS: checklist

A AWS da Prestare foi pausada de propósito em 20/12/2026 às 17:55 para zerar gastos
(memória `aws-pausado-2026-12-20`, nota do vault "Procedimento - Religar a AWS pausada").
Esta lista põe tudo de volta no ar e publica o que ficou pronto durante a pausa, **nesta ordem**.
Marque cada caixa ao terminar. Tempo total estimado: 3 a 4 horas, mais os testes em aparelho.

Regras que valem do começo ao fim:
- Conta **850401152034** (Prestare), nunca a do Volti. O Chrome é compartilhado: confira no canto superior direito do console da AWS.
- No CloudShell, passe **`--region sa-east-1`** em todo comando (o padrão dele é `us-east-1`).
- O SQL vai **antes** do push que precisa dele. O RDS é privado: aplicar pelo CloudShell com `source tunel-rds.sh` (`scripts/ops/tunel-rds.sh`, porta 3307) e `mysql_prestare < arquivo.sql`.
- Depois de cada push, confira se o run do **seu** commit terminou `success` com "Verify deployed version", e não só "o último run".

---

## 1. Religar (30 a 40 min)

- [ ] **1.1 Ver o estado atual.** O RDS religa sozinho depois de 7 dias parado (por volta de **27/12**). Conferir antes de mandar ligar:
  ```bash
  aws rds describe-db-instances --region sa-east-1 --db-instance-identifier database-1 --query 'DBInstances[0].DBInstanceStatus'
  aws ec2 describe-instances --region sa-east-1 --instance-ids i-0bdd877976ff40bf6 --query 'Reservations[0].Instances[0].State.Name'
  ```
- [ ] **1.2 Banco.** Se estiver `stopped`:
  ```bash
  aws rds start-db-instance --region sa-east-1 --db-instance-identifier database-1
  aws rds wait db-instance-available --region sa-east-1 --db-instance-identifier database-1
  ```
  Leva de 5 a 10 min. Só siga quando estiver `available`.
- [ ] **1.3 Voz (IA porteira e interfone).**
  ```bash
  aws ec2 start-instances --region sa-east-1 --instance-ids i-0bdd877976ff40bf6
  aws ec2 wait instance-status-ok --region sa-east-1 --instance-ids i-0bdd877976ff40bf6
  ```
  O EIP 54.21.36.213 continuou associado, então o DNS `voz.prestarecondominios.com.br` não muda.
- [ ] **1.4 API (Elastic Beanstalk `Clickprestareapi-env`).** Voltar para mínimo 1 e máximo 2, com atualização contínua:
  ```bash
  aws elasticbeanstalk update-environment --region sa-east-1 --environment-name Clickprestareapi-env --option-settings \
    Namespace=aws:autoscaling:asg,OptionName=MinSize,Value=1 \
    Namespace=aws:autoscaling:asg,OptionName=MaxSize,Value=2 \
    Namespace=aws:autoscaling:updatepolicy:rollingupdate,OptionName=RollingUpdateEnabled,Value=true \
    Namespace=aws:autoscaling:updatepolicy:rollingupdate,OptionName=MinInstancesInService,Value=1
  aws elasticbeanstalk wait environment-updated --region sa-east-1 --environment-names Clickprestareapi-env
  ```
  **Não acrescente** nenhuma variável de ambiente (o limite é de 4096 caracteres e o update falha em silêncio).
- [ ] **1.5 Conferir que o update pegou.** O `wait` pode voltar sem erro mesmo com falha:
  ```bash
  aws elasticbeanstalk describe-environments --region sa-east-1 --environment-names Clickprestareapi-env \
    --query 'Environments[0].[Status,Health,VersionLabel]'
  aws elasticbeanstalk describe-events --region sa-east-1 --environment-name Clickprestareapi-env --max-items 15
  aws autoscaling describe-auto-scaling-groups --region sa-east-1 \
    --query "AutoScalingGroups[?contains(AutoScalingGroupName,'Clickprestareapi')].[MinSize,MaxSize,length(Instances)]"
  ```
  Esperado: `Ready`, `Green`, Min 1 / Max 2 e 1 instância. Versão esperada: `api-704b0805` (o último push em `main`, de 20/12 às 12:34, antes da pausa). Se for outra, anote. A seção 3 publica por cima.

## 2. Conferências de saúde (20 min)

- [ ] `curl -s https://api.prestarecondominios.com.br/api/health` responde OK (o host antigo `api.clickprestarecondominios.com.br` também).
- [ ] Console (www.prestarecondominios.com.br): login do síndico do Boa Vista, Dashboard e Moradores carregam e as fotos aparecem (S3 pela role, sem chave).
- [ ] CRM: login, e a aba Atendimento abre (o proxy do Vercel aponta para a API).
- [ ] App no celular: login de morador, tela inicial, notificação de teste chega (Firebase).
- [ ] **Agente do Boa Vista reconectou:** Console > Terminais mostra o agente online e os faciais online. Ao reconectar, ele dispara a carga dos pendentes sozinho.
- [ ] **Voz:** no CloudShell, `voz "systemctl is-active asterisk prestare-voz coturn nginx prestare-rota-mtu.timer"` (todos `active`; há também `click-cond-web/voz/deploy/conferir-saude.mjs`) (função do `~/voz.sh`). Depois, uma ligação de teste para a IA porteira do Boa Vista: ela atende e cumprimenta.
- [ ] **Interfone:** chamada pelo facial até o app (lembrete: ligar para o 1106 avisa o celular da Erika).
- [ ] Redis `prestare-realtime` (não foi pausado): o console recebe evento ao vivo (abrir um acesso de teste e ver aparecer).
- [ ] Alarmes do CloudWatch voltaram para OK (a pausa deve ter disparado alguns).

## 3. Publicar os comunicados (branch `feat/comunicado-segmentado`, worktree `C:/w/comunicados`) (45 min)

Agora o branch tem, além do recorte por bloco/unidade, anexos e confirmação de leitura: **e-mail para quem
não tem o app** (só na publicação, teto de 500 por comunicado; sem SMTP vira no-op) e **"Marcar todas / Limpar / Marcar bloco"** no console e no app.

- [ ] 3.1 `SHOW CREATE TABLE Comunicados; SHOW CREATE TABLE Apartamentos; SHOW CREATE TABLE Users;` e conferir que os ids são `INT` com sinal.
- [ ] 3.2 Aplicar `click-cond-web/prisma/sql/2026-11-15-comunicado-segmentado.sql` e depois `...-verificacao.sql`. **Aplicar o primeiro duas vezes** (tem que ser idempotente) e rodar a verificação de novo.
- [ ] 3.3 Rodar os testes do branch (comunicados + auth da API, console e `flutter test` dos comunicados).
- [ ] 3.4 Push **só em `master`**. Esperar o `ci.yml` do master terminar o job `deploy` com "Verify deployed version" verde.
  - Atenção: o `deploy` do `ci.yml` **depende dos testes da API**. Se o job `api` ficar vermelho, a publicação é pulada. Nesse caso, **não** empurre a `main`: corrija primeiro.
- [ ] 3.5 `GET /api/comunicados` (com token de síndico) já devolve o campo `alvo`.
- [ ] 3.6 Só então, push em `main` (console no Amplify). Console novo com API velha grava tudo como "todos" e manda push ao condomínio inteiro.
- [ ] 3.7 Depois do primeiro comunicado segmentado, **nunca reverter a API** (vazaria para todos). Só corrigir para frente.

## 4. Publicar o branch `feat/pendencias-dez` (worktree `C:/w/pendencias`) (20 min)

São dois commits sobre a `main` de 20/12, **sem SQL**:
- `f4878915`: o tick diário apaga a coleção de rostos de condomínio ativo que não tem facial ativo;
- `9082eccf`: confirmação de "Tirar a foto" numa caixa de perigo no CRM (sem `window.confirm`).

- [ ] 4.1 Trazer a `master` já com os comunicados (`git merge origin/master`) e rodar `rostos-colecao.service.spec.ts` + `crm-atendimento.component.spec.ts`.
- [ ] 4.2 Push em `master`, 5 s depois em `main`. Conferir o `deploy-api.yml` do commit verde.
- [ ] 4.3 No dia seguinte, o log mostra o tick de coleções sem erro (e nenhuma coleção de condomínio **com** facial apagada).

## 5. Conferências pendentes das fotos (Entrega C, rostos duplicados/trocados) (15 min, no dia seguinte à religação)

- [ ] Log da API com `indexadas` (a coleção `prestare-cond-<id>` voltou a indexar).
- [ ] Contadores `rekognition:uso:<dia>:indexar` e `:buscar` subindo, sem salto absurdo.
- [ ] Colunas novas da coleção aparecendo no CRM.
- [ ] Achados de duplicado/trocado na Saúde do Boa Vista. **Não descartar nenhum achado sem o dono.**
- [ ] Com o dono, num condomínio **de teste**: desligar a varredura e ver a coleção ser apagada.
- [ ] Calibrar `LIMIAR_DUPLICADO` (95) e `SEMELHANCA_MIN_MESMA_PESSOA` (90) quando houver fotos reais.
- [ ] Roteiro manual de exclusão de condomínio: incluir `DeleteCollection` da coleção dele.

## 6. App 1.2.62 (build 117) (30 min, depois da seção 3)

- [ ] **Android:** o AAB já está gerado em `Desktop/Click-with-Prestare/app-release-1.2.62-b117.aab` (feito do branch dos comunicados, assinatura AA:D1:52:D2). Subir na Play **só depois** da API dos comunicados no ar (passo 3.5 ok).
- [ ] **iPhone:** com os comunicados já na `master`, `gh workflow run ios-release.yml --ref master -f destino=testflight`. Esperar o run verde e o build aparecer no TestFlight.
- [ ] Conferir no app instalado: Perfil > Editar mostra Autorizar/Negar a biometria; câmera do rosto com dicas ao vivo; comunicado com anexo abre.

## 7. Testes em aparelho que ficaram pendentes (1 a 2 h, com o dono)

| Teste | Como fazer | O que deve acontecer |
|---|---|---|
| **Escuta do CPF em partes** (aa12d73b) | Ligar para a IA porteira do Boa Vista, dizer metade do CPF, uma frase qualquer ("espera aí") e depois "o resto do meu CPF é..." com a outra metade, tudo em menos de 45 s | A IA junta as partes e reconhece o CPF (antes só funcionava o CPF inteiro numa fala) |
| **Botão "Tirar a foto"** (c757dfa8, 8261e449, 9082eccf) | Na Saúde, num achado de cadastro duplicado, pedir no chat para tirar a foto de um dos dois. Repetir pelo CRM | Aparece a caixa de confirmação (no CRM, caixa de perigo). Só depois de confirmar a foto sai e o rosto sai dos faciais. Um segundo clique ouve "Esse aviso já está sendo resolvido." |
| **Remover facial** (beec39c6, 058e935c) | Console > Terminais: Remover um facial de teste com acessos registrados, e Desativar/Reativar outro | O resultado aparece no próprio card ("Removendo…", depois a recusa com o motivo ou o sucesso). Desativados ficam escondidos até "mostrar desativados" |
| **E-mail de comunicado** | Publicar um comunicado para uma unidade que tenha um morador **sem o app** e com e-mail válido (pode ser um e-mail seu) | O e-mail chega com o texto, aviso de anexo e rodapé de descadastro. Quem tem o app recebe só o push. A auditoria registra a contagem, sem endereços |
| **Anexos no app web** | Abrir o app pela versão web, entrar num comunicado com PDF e imagem anexados | Os anexos abrem. Um link vencido recarrega o comunicado e tenta o link novo. Anexo grande não trava a página |

## 8. Depois

- [ ] Atualizar as memórias `aws-pausado-2026-12-20` (AWS religada em <data>) e `comunicado-segmentado-pronto` (publicado).
- [ ] Atualizar a nota do vault "Procedimento - Religar a AWS pausada" com o que divergiu desta lista.
- [ ] Próximas entregas prontas para decidir: `docs/superpowers/plans/2026-12-21-conferencia-faciais-nuvem.md` e a bancada `docs/operacao/bancada-tela-pc-roteiro.md`.
