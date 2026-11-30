# Runbook — reconstruir a EC2 do voz (interfone) e manter a observabilidade

Frente INFRA, 30/11/2026. Vale para a central de voz `voz.prestarecondominios.com.br`
(Asterisk + coturn + nginx + serviço `prestare-voz`). Todos os comandos rodam no
**CloudShell da conta 850401152034, região sa-east-1** (conferir a conta antes: o Chrome é
compartilhado com a Volti). Nada aqui roda no deploy automático.

| Item | Valor |
|---|---|
| Instância | `i-0bdd877976ff40bf6` (Ubuntu 24.04) |
| IP elástico | `54.21.36.213` (o `instalar.sh` usa este IP como `IP_PUBLICO`) |
| DNS | `voz.prestarecondominios.com.br` → o IP elástico |
| Papel da instância | `prestare-voz-ec2` (SSM, S3 do deploy, Bedrock, Transcribe, SSM Parameter Store) |
| Segredos | SSM `/prestare/voz/{VOZ_TOKEN_SECRET,VOZ_INTERNAL_TOKEN,VOZ_TURN_SECRET,VOZ_ARI_SENHA}` + opcionais `VOZ_IA_*`, `VOZ_ESCUTA_*` |
| Release | `s3://prestare-arquivos-850401152034/deploy/voz/voz-<sha>.tgz` |
| Portas | UDP 5060 e 5080 (SIP), UDP 10000-20000 (RTP), UDP/TCP 3478 e UDP 50000-50999 (TURN), TCP 443 (controle), TCP 8089 (WSS), TCP 80 (só renovação do certbot) |

## 1. Prevenção: AMI diária com o DLM

Uma imagem por dia, 7 guardadas. A reconstrução parte da última AMI (minutos) em vez de instalar
tudo do zero (horas).

```bash
aws ec2 create-tags --resources i-0bdd877976ff40bf6 --tags Key=backup-voz,Value=diario

aws iam get-role --role-name AWSDataLifecycleManagerDefaultRoleForAMIManagement >/dev/null 2>&1 \
  || aws dlm create-default-role --resource-type image

aws dlm create-lifecycle-policy --region sa-east-1 \
  --description "prestare-voz AMI diaria" --state ENABLED \
  --execution-role-arn "arn:aws:iam::850401152034:role/AWSDataLifecycleManagerDefaultRoleForAMIManagement" \
  --policy-details '{
    "PolicyType": "IMAGE_MANAGEMENT",
    "ResourceTypes": ["INSTANCE"],
    "TargetTags": [{"Key": "backup-voz", "Value": "diario"}],
    "Parameters": {"NoReboot": true},
    "Schedules": [{
      "Name": "diaria-06h-utc",
      "CreateRule": {"Interval": 24, "IntervalUnit": "HOURS", "Times": ["06:00"]},
      "RetainRule": {"Count": 7},
      "CopyTags": true,
      "TagsToAdd": [{"Key": "origem", "Value": "dlm-prestare-voz"}]
    }]
  }'
```

`NoReboot: true` não derruba chamadas (06:00 UTC = 03:00 em Brasília). Conferir no dia seguinte:
`aws ec2 describe-images --owners self --filters Name=tag:origem,Values=dlm-prestare-voz --query 'Images[].[ImageId,CreationDate]' --output table`.

## 2. Reconstruir a partir da AMI

1. Anotar o que a instância atual usa (se ainda existir):
   ```bash
   aws ec2 describe-instances --instance-ids i-0bdd877976ff40bf6 \
     --query 'Reservations[0].Instances[0].[InstanceType,SubnetId,SecurityGroups[].GroupId,IamInstanceProfile.Arn,KeyName]'
   ```
2. Subir a nova a partir da AMI mais recente (mesmo tipo, sub-rede, grupo de segurança e perfil):
   ```bash
   AMI=$(aws ec2 describe-images --owners self --filters Name=tag:origem,Values=dlm-prestare-voz \
     --query 'sort_by(Images,&CreationDate)[-1].ImageId' --output text)
   aws ec2 run-instances --image-id "$AMI" --instance-type <tipo> --subnet-id <subnet> \
     --security-group-ids <sg> --iam-instance-profile Arn=<perfil> \
     --metadata-options HttpTokens=required \
     --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=prestare-voz},{Key=backup-voz,Value=diario}]'
   ```
3. Mover o IP elástico (o DNS e os faciais continuam apontando para o mesmo IP):
   ```bash
   ALOC=$(aws ec2 describe-addresses --public-ips 54.21.36.213 --query 'Addresses[0].AllocationId' --output text)
   aws ec2 associate-address --allocation-id "$ALOC" --instance-id <nova> --allow-reassociation
   ```
4. Trocar `INSTANCE_ID` em `.github/workflows/deploy-voz.yml` e disparar um deploy
   (`gh workflow run deploy-voz.yml --ref main`): o `instalar.sh` grava o IP privado novo nas
   configurações (Asterisk, coturn), lê o SSM, confere certificado, sons e a saúde.
5. Conferir: `curl -s https://voz.prestarecondominios.com.br/controle/saude` →
   `{"ok":true,"ari":true,"drenando":false,"ia":{...},"escuta":{...}}`; os faciais voltam a
   registrar em até 60 s (`asterisk -rx 'pjsip show contacts'` pelo SSM).
6. Desligar a antiga (não terminar antes do passo 5).

## 3. Reconstruir do zero (sem AMI)

1. Ubuntu 24.04 com o perfil `prestare-voz-ec2`, IMDSv2 obrigatório, IP elástico associado (passo 2.3).
2. Pacotes: `apt-get install -y asterisk coturn nginx fail2ban certbot` + Node 22 (NodeSource) +
   aws-cli (`snap install aws-cli --classic`). O SSM Agent já vem na imagem da Canonical.
3. Certificado (a porta 80 livre; o `instalar.sh` remove o site padrão do nginx):
   ```bash
   systemctl stop nginx || true
   certbot certonly --standalone -d voz.prestarecondominios.com.br --non-interactive --agree-tos -m <email>
   ```
   Rodar o deploy (passo 2.4): ele instala o hook em `/etc/letsencrypt/renewal-hooks/deploy/prestare.sh`.
   Na primeira vez, rodar o hook à mão para copiar o certificado e depois o deploy de novo:
   `RENEWED_LINEAGE=/etc/letsencrypt/live/voz.prestarecondominios.com.br sh /etc/letsencrypt/renewal-hooks/deploy/prestare.sh`.
4. Sons: `deploy/gerar-sons.sh` (Polly, uma vez; ficam em `/usr/share/asterisk/sounds/prestare/`).
5. SSM: os parâmetros já existem (não dependem da máquina). Conferir:
   `aws ssm get-parameters-by-path --path /prestare/voz/ --query 'Parameters[].Name'`.
   O `instalar.sh` falha o deploy em qualquer erro do SSM que não seja `ParameterNotFound`.
6. Grupo de segurança: as portas da tabela do topo; nada da 8088 (a ARI só escuta em 127.0.0.1).

## 4. Renovação do certificado

O certbot (timer do Ubuntu) renova sozinho; o hook copia os arquivos, faz `reload` do nginx, do
Asterisk e do `prestare-voz` (SIGHUP: relê o TLS do controle **sem derrubar chamadas**) e reinicia o
coturn (derruba só relays TURN abertos). O alarme `prestare-voz-certificado` avisa com menos de 20
dias (métrica `VozCertificadoDias`, que o voz manda no batimento). Forçar:
`certbot renew --force-renewal` pelo SSM.

## 5. Observabilidade e alarmes

Métricas EMF (namespace `Prestare/Interfone`), publicadas pela API a partir do batimento por minuto
do voz e dos eventos:

| Métrica | Origem | Alarme |
|---|---|---|
| `VozBatimento` | 1 por minuto do voz | ausente 5 min → `prestare-voz-sem-batimento` (voz parado ou sem rota até a API) |
| `VozAriConectada` | batimento | 0 por 3 min → `prestare-voz-ari-caida` |
| `VozChamadasAtivas`, `VozSessoesIa`, `VozEscutas`, `VozDrenando` | batimento | (painel) |
| `VozIaLotada` | batimento (recusas por `VOZ_IA_MAX_SESSOES`) | ≥ 1 em 5 min → `prestare-voz-ia-lotada` |
| `VozEscutaErro`, `VozEscutaLotada` | batimento | (painel) |
| `EscutaFimErro`, `EscutaLotada` | fim da escuta na API | ≥ 3 em 15 min → `prestare-voz-escuta-erro` |
| `VozCertificadoDias` | batimento | < 20 → `prestare-voz-certificado` |
| `IaMinutosDia`, `IaCotaEstourada` (dimensão `condominio`) | fim de cada conversa da IA | (painel; cota em `COTA_MINUTOS_IA_DIA`) |
| `IaPortaoFalha` | fim da IA com erro | ≥ 2 em 15 min → `prestare-ia-falha` |
| `HTTPCode_ELB_5XX_Count`, `HTTPCode_Target_5XX_Count` | ALB do EB | `prestare-api-alb-5xx`, `prestare-api-alvo-5xx` |
| Route 53 `HealthCheckStatus` (us-east-1) | `https://voz…/controle/saude` com `"ari":true` | `prestare-voz-saude-externa` |

Criar/atualizar tudo (idempotente, pede o e-mail do SNS):

```bash
EMAIL=<destinatario> bash click-cond-web/voz/deploy/alarmes-voz.sh
```

Depois **confirmar a assinatura** nos dois e-mails da AWS (sa-east-1 e us-east-1).

### Métricas EMF

A API escreve as linhas EMF no stdout (Elastic Beanstalk → CloudWatch Logs). O passo 0 do script
lista o namespace: se `VozBatimento` não aparecer uns minutos depois de API e voz publicadas, o
stream do EB não está sendo extraído como EMF (o mesmo vale para o `IaPortaoCustoUsd` de antes).
Conferir em CloudWatch → Logs → grupo `/aws/elasticbeanstalk/Clickprestareapi-env/var/log/web.stdout.log`
se as linhas `{"_aws":...}` chegam; se chegarem e a métrica não, criar um filtro de métrica ou ligar
o EMF no agente do CloudWatch da instância (`logs.metrics_collected.emf`) antes de confiar nos
alarmes de dados ausentes.

## 6. Cota diária de minutos da IA

Por condomínio, no `estado_compartilhado` (vale entre as instâncias da API). Padrão
`COTA_MINUTOS_IA_DIA = 240` min/dia (código: `interfone/interfone.service.ts`); a variável
`IA_PORTAO_COTA_MINUTOS_DIA` sobrescreve, mas o env do EB está no limite de 4096 caracteres — mudar
pelo código. Estourada, a chamada segue como sem a IA (porteiro online; sem porteiro, o caminho de
antes). Consultar o uso de hoje (SQL no RDS pelo túnel):

```sql
SELECT chave, valor, expira_em FROM estado_compartilhado WHERE chave LIKE 'interfone:ia:minutos:%';
```

## 7. Deploy da API sem derrubar

A política fica em `click-cond-web/.ebextensions/deploy.config` (RollingWithAdditionalBatch, lote 1,
com saúde). Opção definida **direto no ambiente** vence a do `.ebextensions`; conferir uma vez:

```bash
aws elasticbeanstalk describe-configuration-settings --application-name <app> \
  --environment-name Clickprestareapi-env \
  --query 'ConfigurationSettings[0].OptionSettings[?Namespace==`aws:elasticbeanstalk:command`]'
```

Se `DeploymentPolicy` vier com outro valor depois de um deploy com o `.ebextensions`, ela está fixada
no ambiente: remover só essa opção (não mexe nas variáveis, não esbarra no limite de 4096):

```bash
aws elasticbeanstalk update-environment --environment-name Clickprestareapi-env \
  --options-to-remove Namespace=aws:elasticbeanstalk:command,OptionName=DeploymentPolicy
```

## 8. Deploy do voz sem derrubar

`systemctl restart prestare-voz` (deploy) drena: recusa chamadas novas e espera as em curso até
`VOZ_DRENAR_MAX_S` (180 s). Para publicar fora de horário de pico, ver `/controle/saude`
(`drenando`) e o painel `VozChamadasAtivas`. O Asterisk só reinicia quando a configuração dele muda
(aí o voz drena antes).
