#!/bin/sh
# MTU 1400 na saída para a internet. O Asterisk repassa o vídeo do facial sem
# reempacotar: pacotes de ~1450 bytes + SRTP/extensões viram ~1500 e não passam
# em links PPPoE (limite ~1480) nem em redes móveis (4G/5G só IPv6 com tradução
# 464XLAT); o provedor não avisa por ICMP, então o sistema nunca aprende o limite.
# Com MTU 1400 o kernel fragmenta esses pacotes e o app remonta.
#
# Bancada 01/12 (iPhone no 4G com vídeo preto): só a rota não bastava. A renovação
# do DHCP recria a rota padrão SEM o MTU, ao lado da nossa; o kernel passava a usar
# a recriada (placa em 9001, o padrão da AWS) e a checagem antiga olhava só a
# primeira rota e saía achando que estava tudo certo. Agora o MTU vai na PLACA:
# vale para qualquer rota, inclusive as que o DHCP recriar. Idempotente: roda no
# boot e a cada minuto.
set -eu
MTU=1400
R=$(ip route show default | head -1)
[ -n "$R" ] || exit 0
DEV=$(echo "$R" | sed -nE 's/.* dev ([^ ]+).*/\1/p')
[ -n "$DEV" ] || exit 0
ATUAL=$(cat "/sys/class/net/$DEV/mtu")
if [ "$ATUAL" -gt "$MTU" ]; then
  ip link set dev "$DEV" mtu "$MTU"
  ip route flush cache || true
  logger -t prestare-rota-mtu "placa $DEV com mtu $MTU (estava $ATUAL)"
fi
# A rota com o MTU explícito continua (proteção extra se a placa voltar a 9001).
case "$R" in
  *" mtu $MTU"*) exit 0 ;;
esac
# shellcheck disable=SC2086
ip route replace $(echo "$R" | sed -E 's/ mtu (lock )?[0-9]+//') mtu $MTU
logger -t prestare-rota-mtu "rota padrão com mtu $MTU"
