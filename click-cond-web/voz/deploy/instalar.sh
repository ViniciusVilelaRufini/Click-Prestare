#!/usr/bin/env bash
# Instala/atualiza a central de voz nesta EC2 (Ubuntu 24.04, Asterisk do apt,
# coturn, Node 22). Rodado como root pelo deploy-voz.yml via SSM, de dentro da
# release extraída:
#   bash /opt/prestare-voz/releases/<sha>/deploy/instalar.sh <sha>
#
# Segredos: SSM Parameter Store /prestare/voz/{VOZ_TOKEN_SECRET,VOZ_INTERNAL_TOKEN,
# VOZ_TURN_SECRET,VOZ_ARI_SENHA}. Opcionais da portaria virtual: /prestare/voz/VOZ_IA_*
# (ausentes = vazios). Certificado e sons já ficam na máquina (hook do
# certbot e geração única); este script só confere.
set -euo pipefail

SHA="${1:?uso: instalar.sh <sha>}"
REL="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BASE=/opt/prestare-voz
REGIAO=sa-east-1
DOMINIO=voz.prestarecondominios.com.br
export IP_PUBLICO=54.21.36.213

log() { echo "[instalar $(date +%H:%M:%S)] $*"; }
falhar() { echo "[instalar] ERRO: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || falhar "rode como root"
command -v asterisk >/dev/null || falhar "asterisk não instalado"
id asterisk >/dev/null 2>&1 || falhar "usuário asterisk não existe"
command -v turnserver >/dev/null || falhar "coturn não instalado"
NODE_BIN="$(command -v node)" || falhar "node não instalado"
AWS_BIN=/snap/bin/aws
[ -x "$AWS_BIN" ] || AWS_BIN="$(command -v aws)" || falhar "aws-cli não instalado"

log "release $SHA em $REL"

# 1. Segredos do SSM ---------------------------------------------------------
for nome in VOZ_TOKEN_SECRET VOZ_INTERNAL_TOKEN VOZ_TURN_SECRET VOZ_ARI_SENHA; do
  valor="$("$AWS_BIN" ssm get-parameter --region "$REGIAO" --name "/prestare/voz/$nome" \
    --with-decryption --query Parameter.Value --output text)"
  [ -n "$valor" ] && [ "$valor" != "None" ] || falhar "parâmetro /prestare/voz/$nome vazio"
  export "$nome=$valor"
done
log "segredos lidos do SSM"

# 1b. Portaria virtual (opcionais): ausente = vazio; outro erro do SSM falha -
# Sem VOZ_IA_ATIVA=1 a portaria virtual fica desligada (trava do voz); sem
# VOZ_IA_PROVA_NUMEROS e VOZ_IA_PROVA_CONTAS a prova fica desligada. Ausentes
# usam o padrão do config.js (VOZ_IA_MAX_SESSOES=10, VOZ_IA_VIGIA=encerrar...).
# Escuta do porteiro: sem VOZ_ESCUTA_ATIVA=1 fica desligada (VOZ_ESCUTA_MAX=5,
# VOZ_ESCUTA_MAX_S=300, VOZ_ESCUTA_REGIAO=sa-east-1, VOZ_ESCUTA_TAXA=16000,
# VOZ_ESCUTA_VOCABULARIO vazio = sem vocabulário personalizado).
# Guarda do WSS (C20, 12/12): sem VOZ_WS_TOKEN_OBRIGATORIO=1 o handshake sem token ainda passa.
OPCIONAIS=()
for nome in VOZ_IA_ATIVA VOZ_IA_MAX_SESSOES VOZ_IA_MAX_POR_CONDOMINIO VOZ_IA_VIGIA VOZ_IA_CONFERIR_NOME VOZ_IA_SOLETRACAO VOZ_IA_ECO_MS VOZ_IA_ECO_RESGATE VOZ_IA_ECO_GUARDA_MS VOZ_IA_AVISO_SOM \
            VOZ_IA_REGIAO VOZ_IA_MODELO VOZ_IA_VOZ VOZ_IA_SENSIBILIDADE \
            VOZ_IA_PROVA_NUMEROS VOZ_IA_PROVA_CONTAS VOZ_IA_PRECOS \
            VOZ_ESCUTA_ATIVA VOZ_ESCUTA_MAX VOZ_ESCUTA_MAX_S VOZ_ESCUTA_REGIAO VOZ_ESCUTA_TAXA VOZ_ESCUTA_VOCABULARIO \
            VOZ_WS_TOKEN_OBRIGATORIO; do
  erro_ssm="$(mktemp)"
  # get-parameters (plural): nome inexistente sai com código 0 e vem em
  # InvalidParameters (valor "None"); código ≠ 0 é erro de verdade (permissão,
  # rede). O get-parameter do snap na EC2 saía ≠ 0 sem "ParameterNotFound" no
  # stderr quando o parâmetro não existia (deploy de 30/11 falhou assim).
  if valor="$("$AWS_BIN" ssm get-parameters --region "$REGIAO" --names "/prestare/voz/$nome" \
    --with-decryption --query 'Parameters[0].Value' --output text 2>"$erro_ssm")"; then
    codigo_ssm=0
  else
    codigo_ssm=$?
  fi
  # Só o código de saída decide: aviso no stderr com saída 0 (ex.: deprecação) não é falha.
  if [ "$codigo_ssm" -ne 0 ] && ! grep -q ParameterNotFound "$erro_ssm"; then
    detalhe="$(tr '\n' ' ' < "$erro_ssm" | cut -c1-200)"
    rm -f "$erro_ssm"
    falhar "/prestare/voz/$nome não lido do SSM ($detalhe)"
  fi
  rm -f "$erro_ssm"
  [ "$valor" = "None" ] && valor=""
  [ -n "$valor" ] || continue
  # O EnvironmentFile não aceita aspas: a tabela de preços (JSON) vai em base64.
  [ "$nome" = VOZ_IA_PRECOS ] && valor="$(printf '%s' "$valor" | base64 -w0)"
  if [[ ! "$valor" =~ ^[A-Za-z0-9._:,=+/-]+$ ]]; then
    log "AVISO: /prestare/voz/$nome tem caractere não permitido; ignorado"
    continue
  fi
  export "$nome=$valor"
  OPCIONAIS+=("$nome")
done
log "portaria virtual: ${#OPCIONAIS[@]} parâmetro(s) opcional(is) ${OPCIONAIS[*]:-}"

# 2. IP privado (IMDSv2) -----------------------------------------------------
TOKEN_IMDS="$(curl -fsS -X PUT http://169.254.169.254/latest/api/token \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 60')"
IP_PRIVADO="$(curl -fsS -H "X-aws-ec2-metadata-token: $TOKEN_IMDS" \
  http://169.254.169.254/latest/meta-data/local-ipv4)"
[[ "$IP_PRIVADO" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || falhar "IP privado inválido: $IP_PRIVADO"
export IP_PRIVADO
log "IP privado $IP_PRIVADO"

# 3. Código ------------------------------------------------------------------
DEST="$BASE/releases/$SHA"
mkdir -p "$BASE/releases"
if [ "$REL" != "$DEST" ]; then
  rm -rf "$DEST" && mkdir -p "$DEST" && cp -a "$REL/." "$DEST/"
fi
cd "$DEST"
npm ci --omit=dev --no-audit --no-fund --loglevel=error
ln -sfn "$DEST" "$BASE/atual"
# Guarda as 3 releases mais recentes (nunca a atual).
for antiga in $(ls -1dt "$BASE"/releases/*/ 2>/dev/null | tail -n +4); do
  [ "${antiga%/}" = "$DEST" ] || rm -rf "${antiga%/}"
done
PREENCHER=("$NODE_BIN" "$DEST/deploy/preencher.mjs")
log "código instalado em $DEST"

# 4. Ambiente do serviço -----------------------------------------------------
export VOZ_API_BASE=https://api.prestarecondominios.com.br/api
export VOZ_ARI_URL=http://127.0.0.1:8088
export VOZ_ARI_USUARIO=prestare
export VOZ_PJSIP_ARQUIVO=/etc/asterisk/pjsip_prestare.conf
export VOZ_CONTROLE_PORTA=443
export VOZ_CERT_DIR=/etc/prestare-voz/tls
"${PREENCHER[@]}" --env /etc/prestare-voz.env.novo \
  VOZ_API_BASE VOZ_INTERNAL_TOKEN VOZ_TOKEN_SECRET VOZ_ARI_SENHA VOZ_ARI_URL \
  VOZ_ARI_USUARIO VOZ_PJSIP_ARQUIVO VOZ_CONTROLE_PORTA VOZ_CERT_DIR "${OPCIONAIS[@]}"
chown root:root /etc/prestare-voz.env.novo
chmod 600 /etc/prestare-voz.env.novo
mv -f /etc/prestare-voz.env.novo /etc/prestare-voz.env

# 5. Asterisk ----------------------------------------------------------------
# instalar_conf <modelo> <destino> <dono:grupo> -> devolve 0 se mudou
instalar_conf() {
  local modelo="$1" destino="$2" dono="$3" tmp
  tmp="$(mktemp)"
  # Chamada dentro de `if`: o set -e não vale aqui, então cada passo confere.
  "${PREENCHER[@]}" "$modelo" "$tmp" || { rm -f "$tmp"; falhar "não preenchi $modelo"; }
  [ -s "$tmp" ] || { rm -f "$tmp"; falhar "$modelo ficou vazio"; }
  if [ -f "$destino" ] && cmp -s "$tmp" "$destino"; then
    rm -f "$tmp"
    return 1
  fi
  install -o "${dono%%:*}" -g "${dono##*:}" -m 640 "$tmp" "$destino" || falhar "não instalei $destino"
  rm -f "$tmp"
  log "atualizado $destino"
  return 0
}

[ -d /etc/asterisk.original-ubuntu ] || cp -a /etc/asterisk /etc/asterisk.original-ubuntu
MUDOU_ASTERISK=0
for f in pjsip.conf extensions.conf http.conf ari.conf rtp.conf modules.conf logger.conf manager.conf; do
  if instalar_conf "$DEST/asterisk/$f" "/etc/asterisk/$f" root:asterisk; then MUDOU_ASTERISK=1; fi
done
# Arquivo de contas: o serviço (root) reescreve no lugar; o Asterisk só lê.
if [ ! -f /etc/asterisk/pjsip_prestare.conf ]; then
  echo "; preenchido pelo prestare-voz" > /etc/asterisk/pjsip_prestare.conf
  MUDOU_ASTERISK=1
fi
chown root:asterisk /etc/asterisk/pjsip_prestare.conf
chmod 640 /etc/asterisk/pjsip_prestare.conf

for arq in /etc/asterisk/keys/voz.crt /etc/asterisk/keys/voz.key /etc/prestare-voz/tls/fullchain.pem /etc/prestare-voz/tls/privkey.pem; do
  [ -s "$arq" ] || falhar "certificado ausente: $arq (rodar o certbot e o hook de renovação)"
done
for som in apto-nao-encontrado servico-indisponivel ninguem-atendeu aguarde-para-chamar beep portaria-virtual-indisponivel aviso-registro aviso-ia o-morador-esta-acompanhando vou-passar-para-o-morador; do
  ls /usr/share/asterisk/sounds/prestare/"$som".* >/dev/null 2>&1 \
    || log "AVISO: som prestare/$som ausente (ver deploy/gerar-sons.sh)"
done

# 6. coturn ------------------------------------------------------------------
MUDOU_TURN=0
if instalar_conf "$DEST/coturn/turnserver.conf" /etc/turnserver.conf root:turnserver; then MUDOU_TURN=1; fi
if [ -f /etc/default/coturn ] && ! grep -q '^TURNSERVER_ENABLED=1' /etc/default/coturn; then
  sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn
fi
# 12/12 (C21): o relay do TURN só alcança esta máquina na faixa RTP (nftables). Conferida com nft -c
# antes de aplicar; se não passar, só avisa: o turnserver.conf já limita os destinos à própria central.
install -d -m 755 /etc/prestare-voz
TURN_NFT="$(mktemp)"
if "${PREENCHER[@]}" "$DEST/coturn/prestare-turn.nft" "$TURN_NFT" && command -v nft >/dev/null \
  && nft -c -f "$TURN_NFT"; then
  install -m 644 "$TURN_NFT" /etc/prestare-voz/turn.nft
  install -m 644 "$DEST/deploy/prestare-turn-nft.service" /etc/systemd/system/prestare-turn-nft.service
  systemctl daemon-reload
  systemctl enable prestare-turn-nft.service >/dev/null 2>&1 || log "AVISO: prestare-turn-nft não habilitada no boot"
  nft -f /etc/prestare-voz/turn.nft || log "AVISO: regra do relay do TURN não aplicada"
else
  log "AVISO: regra do relay do TURN não passou na conferência (nft -c); segue sem ela"
fi
rm -f "$TURN_NFT"

# 7. fail2ban ----------------------------------------------------------------
# 12/12: a configuração nova é testada (fail2ban-client -t) antes do restart; se não passar, volta a
# anterior e o deploy segue (o fail2ban não pode ficar parado por um erro de digitação).
if [ -d /etc/fail2ban/jail.d ]; then
  JAIL=/etc/fail2ban/jail.d/prestare-voz.conf
  if ! cmp -s "$DEST/fail2ban/prestare-voz.conf" "$JAIL"; then
    rm -f "$JAIL.anterior"
    [ -f "$JAIL" ] && cp -a "$JAIL" "$JAIL.anterior"
    install -m 644 "$DEST/fail2ban/prestare-voz.conf" "$JAIL"
    touch /var/log/asterisk/messages && chown asterisk:asterisk /var/log/asterisk/messages
    if fail2ban-client -t >/dev/null 2>&1; then
      systemctl restart fail2ban || log "AVISO: fail2ban não reiniciou"
    else
      log "AVISO: configuração nova do fail2ban não passou no teste; mantida a anterior"
      if [ -f "$JAIL.anterior" ]; then mv -f "$JAIL.anterior" "$JAIL"; else rm -f "$JAIL"; fi
    fi
    rm -f "$JAIL.anterior"
  fi
fi

# 7b. nginx (TLS 8089 → só /ws do Asterisk; a ARI nunca sai do loopback) ----
if ! command -v nginx >/dev/null; then
  log "instalando nginx"
  DEBIAN_FRONTEND=noninteractive apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -y -q nginx
fi
# O site padrão ocuparia a porta 80, que o certbot --standalone usa na renovação.
rm -f /etc/nginx/sites-enabled/default
# 12/12: configuração que não passa no nginx -t volta a anterior antes de falhar: o nginx no ar segue
# com a velha e um reboot depois não sobe com um arquivo quebrado (a 8089 é o app e o console).
SITE=/etc/nginx/sites-available/prestare-voz.conf
rm -f "$SITE.anterior"
[ -f "$SITE" ] && cp -a "$SITE" "$SITE.anterior"
install -m 644 "$DEST/nginx/prestare-voz.conf" "$SITE"
ln -sfn "$SITE" /etc/nginx/sites-enabled/prestare-voz.conf
if ! nginx -t; then
  if [ -f "$SITE.anterior" ]; then mv -f "$SITE.anterior" "$SITE"; fi
  falhar "configuração do nginx inválida (mantida a anterior)"
fi
rm -f "$SITE.anterior"

# 7c. Hook de renovação do certificado (sobrescrito sempre; idempotente) -----
install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
install -m 755 "$DEST/deploy/hook-renovacao.sh" /etc/letsencrypt/renewal-hooks/deploy/prestare.sh

# 7d. journald: registros técnicos por no máximo 30 dias -------------------
# C07 (12/12): a política de privacidade promete 30 dias para os registros técnicos; o journald só
# tinha teto por tamanho e guardava, sem prazo, nomes abreviados e as falas de consentimento.
# Revisão (12/12): MaxRetentionSec só apaga arquivos já arquivados, e o ativo só gira por tamanho ou
# por MaxFileSec (padrão 1 mês); com pouco volume a fala ficava até ~60 dias. MaxFileSec=1day fecha o
# arquivo todo dia, e o teto real vira 31 dias. ForwardToSyslog=no corta a cópia que o rsyslog do
# Debian/Ubuntu grava em /var/log/syslog, que segue o logrotate e não esta configuração.
install -d -m 755 /etc/systemd/journald.conf.d
JOURNALD_CONF='[Journal]
MaxRetentionSec=30day
MaxFileSec=1day
ForwardToSyslog=no
'
if ! printf '%s' "$JOURNALD_CONF" | cmp -s - /etc/systemd/journald.conf.d/prestare.conf; then
  printf '%s' "$JOURNALD_CONF" > /etc/systemd/journald.conf.d/prestare.conf
  systemctl restart systemd-journald || log "AVISO: systemd-journald não reiniciou"
  log "journald: retenção de 30 dias, arquivo diário, sem repassar ao syslog"
fi
# rsyslog com imjournal lê o journal direto e não depende do ForwardToSyslog: aí o /var/log/syslog
# volta a ter cópia com o prazo do logrotate. Não mexemos no arquivo do pacote; só avisamos.
if command -v rsyslogd >/dev/null 2>&1   && grep -rqs '^[^#]*imjournal' /etc/rsyslog.conf /etc/rsyslog.d; then
  log "AVISO: rsyslog lê o journal (imjournal); confira se /etc/logrotate.d/rsyslog guarda no máximo 30 dias"
fi

# 8. systemd -----------------------------------------------------------------
sed "s#__NODE__#$NODE_BIN#" "$DEST/deploy/prestare-voz.service" > /etc/systemd/system/prestare-voz.service.novo
mv -f /etc/systemd/system/prestare-voz.service.novo /etc/systemd/system/prestare-voz.service
install -m 755 "$DEST/deploy/rota-mtu.sh" /usr/local/sbin/prestare-rota-mtu
install -m 644 "$DEST/deploy/prestare-rota-mtu.service" /etc/systemd/system/prestare-rota-mtu.service
install -m 644 "$DEST/deploy/prestare-rota-mtu.timer" /etc/systemd/system/prestare-rota-mtu.timer
systemctl daemon-reload
systemctl enable asterisk coturn nginx prestare-voz >/dev/null 2>&1
systemctl enable --now prestare-rota-mtu.timer >/dev/null 2>&1 || log "AVISO: timer do MTU não ativou"
/usr/local/sbin/prestare-rota-mtu || log "AVISO: rota com MTU 1400 não aplicada"
# A placa também no systemd-networkd (vale a partir do próximo boot, sem recarregar a
# rede agora): sem isso o DHCP da AWS (MTU 9001) devolve a placa a 9001 e o vídeo
# para celular no 4G volta a sair preto até o timer corrigir (bancada 01/12).
DEV_MTU=$(ip route show default | sed -nE '1s/.* dev ([^ ]+).*//p')
if [ -n "$DEV_MTU" ] && [ -f "/run/systemd/network/10-netplan-$DEV_MTU.network" ]; then
  install -d -m 755 "/etc/systemd/network/10-netplan-$DEV_MTU.network.d"
  printf '[Link]
MTUBytes=1400

[DHCPv4]
UseMTU=no
' > "/etc/systemd/network/10-netplan-$DEV_MTU.network.d/prestare-mtu.conf"
else
  log "AVISO: rede da placa sem arquivo do netplan; MTU fica só pelo timer"
fi

# 9. Reinícios (Asterisk só quando a configuração mudou: derruba chamadas) ----
# O stop/restart do prestare-voz DRENA (SIGTERM: recusa chamadas novas e espera as em curso até
# VOZ_DRENAR_MAX_S, padrão 335 s: a conversa inteira da IA). Antes de reiniciar o Asterisk, drena o voz primeiro.
if [ "$MUDOU_ASTERISK" = 1 ] || ! systemctl is-active --quiet asterisk; then
  if systemctl is-active --quiet prestare-voz; then
    log "drenando prestare-voz antes do asterisk (até ~5,5 min)"
    systemctl stop prestare-voz || log "AVISO: prestare-voz não parou limpo"
  fi
  log "reiniciando asterisk"
  systemctl restart asterisk
  for _ in $(seq 1 30); do
    asterisk -rx 'core show uptime' >/dev/null 2>&1 && break
    sleep 1
  done
fi
if [ "$MUDOU_TURN" = 1 ] || ! systemctl is-active --quiet coturn; then
  log "reiniciando coturn"
  systemctl restart coturn
fi
log "reiniciando prestare-voz (drena as chamadas em curso, até ~5,5 min)"
systemctl restart prestare-voz
# 12/12 (C20): o nginx novo pergunta ao guarda do serviço (127.0.0.1:8090) em todo handshake do
# /ws. Recarregar antes do restart deixava o app e o console sem WSS durante a drenagem (o processo
# antigo não tem a 8090); agora só recarrega com o guarda respondendo (qualquer código HTTP serve).
for _ in $(seq 1 20); do
  codigo="$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:8090/ws-auth 2>/dev/null || true)"
  [ -n "$codigo" ] && [ "$codigo" != 000 ] && break
  sleep 1
done
[ -n "$codigo" ] && [ "$codigo" != 000 ] || log "AVISO: guarda do WSS (127.0.0.1:8090) não respondeu; o WSS do app e do console vai dar 500"
# Depois do Asterisk: se ele ainda escutava na 8089 (versão antiga com TLS),
# já soltou a porta.
if systemctl is-active --quiet nginx; then
  systemctl reload nginx
else
  systemctl restart nginx
fi

# 10. Conferência ------------------------------------------------------------
SAUDE=""
for _ in $(seq 1 30); do
  SAUDE="$(curl -fsS --max-time 3 --resolve "$DOMINIO:443:127.0.0.1" "https://$DOMINIO/controle/saude" 2>/dev/null || true)"
  [[ "$SAUDE" == *'"ari":true'* ]] && break
  sleep 2
done
asterisk -rx 'pjsip show transports' || true
systemctl --no-pager --lines=0 status asterisk coturn nginx prestare-voz || true
# A ARI não pode responder pela 8089 pública.
ARI_FORA="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 --resolve "$DOMINIO:8089:127.0.0.1" \
  "https://$DOMINIO:8089/ari/api-docs/resources.json" || true)"
[ "$ARI_FORA" = "404" ] || falhar "a 8089 respondeu $ARI_FORA para /ari (esperado 404)"
[[ "$SAUDE" == *'"ari":true'* ]] || {
  journalctl -u prestare-voz --no-pager -n 40 || true
  falhar "saúde do serviço não confirmou ARI: ${SAUDE:-sem resposta}"
}
# As travas que o serviço subiu (ia.ativa, escuta.ativa e máximos) têm de bater com o SSM lido acima.
"$NODE_BIN" "$DEST/deploy/conferir-saude.mjs" "$SAUDE" || falhar "saúde diverge do SSM: $SAUDE"
log "ok: $SAUDE"
