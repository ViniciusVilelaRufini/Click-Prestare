#!/usr/bin/env bash
# Gera as mensagens faladas ao visitante (Amazon Polly, voz Camila, pt-BR) no
# formato .sln do Asterisk (signed linear 16 bits, 8 kHz) — o PCM que o Polly
# devolve já é esse formato, sem conversão — e o "beep" (tom de 1 kHz, 0,2 s).
#
#   bash gerar-sons.sh [pasta] [nome...]        padrão: /usr/share/asterisk/sounds/prestare
#   bash gerar-sons.sh --s3 [pasta] [nome...]   também envia para s3://.../deploy/voz/sons/
#
# Sem nomes, gera todos; com nomes, só esses (ex.: o som novo da portaria virtual):
#   bash gerar-sons.sh --s3 /tmp/sons portaria-virtual-indisponivel
#
# Precisa de aws-cli com polly:SynthesizeSpeech (ex.: CloudShell) e node.
# O serviço toca como sound:prestare/<nome>; o Asterisk acha o arquivo em
# /usr/share/asterisk/sounds/prestare/<nome>.sln para qualquer idioma.
set -euo pipefail

ENVIAR_S3=0
if [ "${1:-}" = "--s3" ]; then ENVIAR_S3=1; shift; fi
DESTINO="${1:-/usr/share/asterisk/sounds/prestare}"
[ "$#" -gt 0 ] && shift
SO=("$@")
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REGIAO=sa-east-1
REGIAO_POLLY=us-east-1  # voz neural Camila não existe no Polly de sa-east-1
BUCKET=prestare-arquivos-850401152034

declare -A TEXTOS=(
  [apto-nao-encontrado]="Apartamento não encontrado. Confira o número e tente de novo."
  [servico-indisponivel]="O interfone está indisponível no momento."
  [ninguem-atendeu]="Ninguém atendeu. Tente novamente mais tarde."
  [aguarde-para-chamar]="Aguarde um pouco para chamar novamente."
  # Portaria virtual: a IA não pôde atender (desligada, lotada ou erro do Bedrock).
  [portaria-virtual-indisponivel]="A portaria virtual está indisponível no momento. Use o aplicativo do morador ou o PIN do convite."
  # R-lgpd (30/11; texto com a imagem desde 14/12): tocado só para o visitante no início da escuta (porteiro/00 e morador no app).
  [aviso-registro]="Esta chamada e a sua imagem podem ser registradas."
  # C09 (12/12): o aviso da portaria virtual tocado antes da IA (VOZ_IA_AVISO_SOM=1); o mesmo texto do
  # AVISO_GRAVACAO de src/ia/prompt.js (teste em configs.test.js).
  [aviso-ia]="Portaria virtual Prestare. Esta conversa é atendida por um assistente virtual. A conversa e a sua imagem podem ser registradas."
  # Observador (14/12, LGPD): tocado na ponte antes de o morador começar a ver e ouvir pelo app.
  [o-morador-esta-acompanhando]="O morador está acompanhando pela câmera."
  # Observador (14/12): o morador assumiu a conversa; a IA sai.
  [vou-passar-para-o-morador]="Vou passar para o morador."
)

# quer <nome>: sem nomes na linha de comando, todos; senão só os citados.
quer() {
  [ "${#SO[@]}" -eq 0 ] && return 0
  local n
  for n in "${SO[@]}"; do [ "$n" = "$1" ] && return 0; done
  return 1
}
for n in "${SO[@]}"; do
  [ "$n" = beep ] || [ -n "${TEXTOS[$n]:-}" ] || { echo "som desconhecido: $n" >&2; exit 1; }
done

mkdir -p "$DESTINO"
GERADOS=()
for nome in "${!TEXTOS[@]}"; do
  quer "$nome" || continue
  aws polly synthesize-speech --region "$REGIAO_POLLY" \
    --engine neural --voice-id Camila --language-code pt-BR \
    --output-format pcm --sample-rate 8000 \
    --text "${TEXTOS[$nome]}" "$DESTINO/$nome.sln" >/dev/null
  echo "gerado $DESTINO/$nome.sln"
  GERADOS+=("$DESTINO/$nome.sln")
done
if quer beep; then
  node "$AQUI/tom.mjs" "$DESTINO/beep.sln" 1000 0.2
  echo "gerado $DESTINO/beep.sln"
  GERADOS+=("$DESTINO/beep.sln")
fi

if [ -d /etc/asterisk ] && id asterisk >/dev/null 2>&1; then
  chown -R root:asterisk "$DESTINO" 2>/dev/null || true
  chmod 755 "$DESTINO" && chmod 644 "${GERADOS[@]}"
fi

if [ "$ENVIAR_S3" = 1 ]; then
  for arq in "${GERADOS[@]}"; do
    aws s3 cp "$arq" "s3://$BUCKET/deploy/voz/sons/$(basename "$arq")" --region "$REGIAO" --only-show-errors
  done
  echo "enviado para s3://$BUCKET/deploy/voz/sons/"
fi
