#!/bin/bash
# uso: rodar-lab.sh <nome> <paralelo> <repetir> <filtro> [opcoes extras]
cd "$(dirname "$0")/.." || exit 1
N=$1; P=$2; R=$3; F=$4; shift 4
nohup node deploy/visitante-sintetico.mjs --cenarios deploy/cenarios-sinteticos/ --paralelo "$P" --repetir "$R" --filtro "$F" --saida ~/lab-$N.md "$@" > ~/lab-$N.log 2>&1 &
echo "iniciado $N pid $!"
