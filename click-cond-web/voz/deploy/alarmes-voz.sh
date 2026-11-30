#!/usr/bin/env bash
# Alarmes da portaria por voz e da API (frente INFRA, 30/11). Rodar no CloudShell da conta
# 850401152034 (conferir a conta antes: o Chrome é compartilhado com a Volti). Idempotente: put-metric-alarm
# e create-topic substituem/reaproveitam. NÃO roda no deploy.
#
#   EMAIL=voce@exemplo.com bash alarmes-voz.sh
#
# Pré-requisito: a API publicada com o batimento (POST /interno/interfone/voz/batimento) e o voz
# publicado com o batimento ligado. As métricas EMF saem no stdout da API (Elastic Beanstalk →
# CloudWatch Logs). O passo 0 confere se o namespace Prestare/Interfone já existe; se não existir, o
# EMF do stdout não está sendo extraído e os alarmes de dados ausentes vão disparar (ver o runbook,
# seção "Métricas EMF").
set -euo pipefail

EMAIL="${EMAIL:?informe EMAIL=destinatario dos alertas}"
REGIAO=sa-east-1
CONTA_ESPERADA=850401152034
AMBIENTE_EB=Clickprestareapi-env
TOPICO=prestare-alertas
NS=Prestare/Interfone
DOMINIO_VOZ=voz.prestarecondominios.com.br

CONTA="$(aws sts get-caller-identity --query Account --output text)"
[ "$CONTA" = "$CONTA_ESPERADA" ] || { echo "conta $CONTA não é a da Prestare ($CONTA_ESPERADA)" >&2; exit 1; }

# 0. As métricas existem? -------------------------------------------------------
echo "== métricas no namespace $NS:"
aws cloudwatch list-metrics --region "$REGIAO" --namespace "$NS" --query 'Metrics[].MetricName' --output text | tr '\t' '\n' | sort -u
echo "(esperado: VozBatimento, VozAriConectada, VozCertificadoDias, VozIaLotada... — sem elas, ver o runbook)"

# 1. Tópico SNS e assinatura (em sa-east-1 e em us-east-1, onde ficam as métricas do Route 53) -------
for r in "$REGIAO" us-east-1; do
  ARN="$(aws sns create-topic --region "$r" --name "$TOPICO" --query TopicArn --output text)"
  if ! aws sns list-subscriptions-by-topic --region "$r" --topic-arn "$ARN" \
      --query "Subscriptions[?Endpoint=='$EMAIL'] | length(@)" --output text | grep -q '^[1-9]'; then
    aws sns subscribe --region "$r" --topic-arn "$ARN" --protocol email --notification-endpoint "$EMAIL" >/dev/null
    echo "assinatura pedida em $r: CONFIRMAR o e-mail que a AWS mandou para $EMAIL"
  fi
done
SNS="arn:aws:sns:$REGIAO:$CONTA:$TOPICO"
SNS_USE1="arn:aws:sns:us-east-1:$CONTA:$TOPICO"

alarme() { # nome descrição métrica estatística período avaliações limite comparação faltando [dimensões...]
  local nome="$1" desc="$2" metrica="$3" estat="$4" periodo="$5" aval="$6" limite="$7" comp="$8" faltando="$9"
  shift 9
  aws cloudwatch put-metric-alarm --region "$REGIAO" --alarm-name "$nome" --alarm-description "$desc" \
    --namespace "${NAMESPACE:-$NS}" --metric-name "$metrica" --statistic "$estat" --period "$periodo" \
    --evaluation-periods "$aval" --threshold "$limite" --comparison-operator "$comp" \
    --treat-missing-data "$faltando" --alarm-actions "$SNS" --ok-actions "$SNS" "$@"
  echo "alarme $nome ok"
}

# 2. Voz: batimento ausente (voz parado OU sem caminho até a API) --------------------------------
alarme prestare-voz-sem-batimento "O serviço de voz não manda o batimento há 5 min (parado, sem ARI ou sem rede até a API)." \
  VozBatimento Sum 60 5 1 LessThanThreshold breaching
alarme prestare-voz-ari-caida "O voz está sem conexão com o Asterisk (ARI) há 3 min." \
  VozAriConectada Minimum 60 3 1 LessThanThreshold notBreaching
alarme prestare-voz-certificado "O certificado TLS do voz vence em menos de 20 dias (certbot não renovou?)." \
  VozCertificadoDias Minimum 3600 1 20 LessThanThreshold notBreaching
alarme prestare-voz-ia-lotada "A portaria virtual recusou chamada por lotação (VOZ_IA_MAX_SESSOES)." \
  VozIaLotada Sum 300 1 1 GreaterThanOrEqualToThreshold notBreaching
alarme prestare-voz-escuta-erro "Escutas do porteiro terminando com erro (Transcribe/mídia)." \
  EscutaFimErro Sum 900 1 3 GreaterThanOrEqualToThreshold notBreaching
alarme prestare-ia-falha "Conversas da portaria virtual terminando em erro." \
  IaPortaoFalha Sum 900 1 2 GreaterThanOrEqualToThreshold notBreaching

# 3. API: 5XX no ALB do Elastic Beanstalk -------------------------------------------------------
LB_ARN="$(aws elasticbeanstalk describe-environment-resources --region "$REGIAO" --environment-name "$AMBIENTE_EB" \
  --query 'EnvironmentResources.LoadBalancers[0].Name' --output text)"
LB_DIM="${LB_ARN#*:loadbalancer/}"   # app/<nome>/<id>
[ -n "$LB_DIM" ] && [ "$LB_DIM" != "None" ] || { echo "não achei o ALB do $AMBIENTE_EB" >&2; exit 1; }
NAMESPACE=AWS/ApplicationELB alarme prestare-api-alb-5xx "O ALB da API respondeu 5XX (ELB) 5+ vezes em 5 min." \
  HTTPCode_ELB_5XX_Count Sum 300 1 5 GreaterThanOrEqualToThreshold notBreaching --dimensions "Name=LoadBalancer,Value=$LB_DIM"
NAMESPACE=AWS/ApplicationELB alarme prestare-api-alvo-5xx "A API (alvos do ALB) respondeu 5XX 10+ vezes em 5 min." \
  HTTPCode_Target_5XX_Count Sum 300 1 10 GreaterThanOrEqualToThreshold notBreaching --dimensions "Name=LoadBalancer,Value=$LB_DIM"

# 4. Route 53: health check de fora em /controle/saude (precisa responder "ari":true) -------------
HC_ID="$(aws route53 list-health-checks --query "HealthChecks[?HealthCheckConfig.FullyQualifiedDomainName=='$DOMINIO_VOZ' && HealthCheckConfig.ResourcePath=='/controle/saude'].Id | [0]" --output text)"
if [ -z "$HC_ID" ] || [ "$HC_ID" = "None" ]; then
  HC_ID="$(aws route53 create-health-check --caller-reference "prestare-voz-saude-$(date +%s)" \
    --health-check-config "$(jq -nc --arg d "$DOMINIO_VOZ" '{Type:"HTTPS_STR_MATCH",FullyQualifiedDomainName:$d,Port:443,ResourcePath:"/controle/saude",SearchString:"\"ari\":true",RequestInterval:30,FailureThreshold:3,EnableSNI:true}')" \
    --query HealthCheck.Id --output text)"
  aws route53 change-tags-for-resource --resource-type healthcheck --resource-id "$HC_ID" --add-tags Key=Name,Value=prestare-voz-saude
fi
echo "health check $HC_ID"
# As métricas do Route 53 só existem em us-east-1.
aws cloudwatch put-metric-alarm --region us-east-1 --alarm-name prestare-voz-saude-externa \
  --alarm-description "voz.prestarecondominios.com.br/controle/saude sem \"ari\":true visto de fora (Route 53)." \
  --namespace AWS/Route53 --metric-name HealthCheckStatus --dimensions "Name=HealthCheckId,Value=$HC_ID" \
  --statistic Minimum --period 60 --evaluation-periods 3 --threshold 1 --comparison-operator LessThanThreshold \
  --treat-missing-data breaching --alarm-actions "$SNS_USE1" --ok-actions "$SNS_USE1"
echo "alarme prestare-voz-saude-externa ok (us-east-1)"

echo "== pronto. Conferir: aws cloudwatch describe-alarms --region $REGIAO --alarm-name-prefix prestare- --query 'MetricAlarms[].[AlarmName,StateValue]' --output table"
