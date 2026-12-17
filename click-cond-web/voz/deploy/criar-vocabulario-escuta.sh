#!/usr/bin/env bash
# Cria (ou atualiza) o vocabulário personalizado da escuta do porteiro no Amazon Transcribe, em sa-east-1.
# Rodar no CloudShell da conta 850401152034 (conferir a conta: o Chrome é compartilhado com a Volti).
# Idempotente: se o vocabulário já existe, faz update-vocabulary com o arquivo novo. NÃO roda no deploy.
#
#   bash criar-vocabulario-escuta.sh [--arquivo vocabulario-escuta-ptbr.txt] [--nome prestare-escuta-ptbr]
#                                    [--bucket <bucket em sa-east-1>] [--frases]
#
# Padrão: sobe a tabela (Phrase/SoundsLike/IPA/DisplayAs, gerada por gerar-vocabulario-escuta.mjs) para um
# bucket privado em sa-east-1 (criado se não existir, com bloqueio de acesso público) e cria com
# --vocabulary-file-uri. Com --frases, não usa S3: manda só a coluna Phrase em --phrases (formato lista).
# Espera o estado READY (até 15 min). Depois, para o voz usar: SSM /prestare/voz/VOZ_ESCUTA_VOCABULARIO
# = o nome, e deploy do voz.
set -euo pipefail

REGIAO=sa-east-1
CONTA_ESPERADA=850401152034
NOME=prestare-escuta-ptbr
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARQUIVO="$AQUI/vocabulario-escuta-ptbr.txt"
BUCKET="prestare-transcribe-vocabulario-$CONTA_ESPERADA"
FRASES=0

while [ $# -gt 0 ]; do
  case "$1" in
    --arquivo) ARQUIVO="$2"; shift 2 ;;
    --nome) NOME="$2"; shift 2 ;;
    --bucket) BUCKET="$2"; shift 2 ;;
    --frases) FRASES=1; shift ;;
    *) echo "argumento desconhecido: $1" >&2; exit 2 ;;
  esac
done

CONTA="$(aws sts get-caller-identity --query Account --output text)"
[ "$CONTA" = "$CONTA_ESPERADA" ] || { echo "conta $CONTA não é a da Prestare ($CONTA_ESPERADA)" >&2; exit 1; }
echo "conta $CONTA conferida; vocabulário $NOME em $REGIAO"

# Conferências locais (o CreateVocabulary falha tarde e com pouca explicação).
[ -f "$ARQUIVO" ] || { echo "não achei $ARQUIVO" >&2; exit 1; }
TAMANHO="$(wc -c < "$ARQUIVO")"
[ "$TAMANHO" -le 51200 ] || { echo "$ARQUIVO tem $TAMANHO bytes (limite 50 KB)" >&2; exit 1; }
[ "$(head -n 1 "$ARQUIVO")" = "$(printf 'Phrase\tSoundsLike\tIPA\tDisplayAs')" ] || { echo "cabeçalho da tabela inválido" >&2; exit 1; }
if grep -q $'\r' "$ARQUIVO"; then echo "$ARQUIVO tem CRLF; gere de novo (LF)" >&2; exit 1; fi
LINHAS="$(($(wc -l < "$ARQUIVO") - 1))"
echo "$ARQUIVO: $LINHAS frases, $TAMANHO bytes"

estado() {
  aws transcribe get-vocabulary --region "$REGIAO" --vocabulary-name "$NOME" \
    --query VocabularyState --output text 2>/dev/null || echo NENHUM
}

ESTADO="$(estado)"
# Um vocabulário em PENDING não aceita update: espera terminar.
for _ in $(seq 1 90); do [ "$ESTADO" = PENDING ] || break; sleep 10; ESTADO="$(estado)"; done
if [ "$ESTADO" = PENDING ]; then echo "o vocabulário segue PENDING; tente de novo depois" >&2; exit 1; fi
if [ "$ESTADO" = NENHUM ]; then ACAO=create-vocabulary; else ACAO=update-vocabulary; fi

if [ "$FRASES" = 1 ]; then
  # Formato lista: só a coluna Phrase (sem DisplayAs, que está vazio de qualquer forma).
  mapfile -t LISTA < <(tail -n +2 "$ARQUIVO" | cut -f1 | sed '/^$/d')
  aws transcribe "$ACAO" --region "$REGIAO" --vocabulary-name "$NOME" --language-code pt-BR \
    --phrases "${LISTA[@]}" >/dev/null
else
  if ! aws s3api head-bucket --bucket "$BUCKET" --region "$REGIAO" 2>/dev/null; then
    echo "criando o bucket privado $BUCKET em $REGIAO"
    aws s3api create-bucket --bucket "$BUCKET" --region "$REGIAO" \
      --create-bucket-configuration LocationConstraint="$REGIAO" >/dev/null
    aws s3api put-public-access-block --bucket "$BUCKET" --region "$REGIAO" --public-access-block-configuration \
      BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  fi
  URI="s3://$BUCKET/vocabularios/$NOME.txt"
  aws s3 cp "$ARQUIVO" "$URI" --region "$REGIAO" --content-type 'text/plain; charset=utf-8' >/dev/null
  echo "tabela em $URI"
  aws transcribe "$ACAO" --region "$REGIAO" --vocabulary-name "$NOME" --language-code pt-BR \
    --vocabulary-file-uri "$URI" >/dev/null
fi
echo "$ACAO enviado; esperando READY"

for _ in $(seq 1 90); do
  ESTADO="$(estado)"
  case "$ESTADO" in
    READY) echo "vocabulário $NOME READY em $REGIAO"; exit 0 ;;
    FAILED)
      aws transcribe get-vocabulary --region "$REGIAO" --vocabulary-name "$NOME" --query FailureReason --output text >&2
      exit 1 ;;
  esac
  sleep 10
done
echo "o vocabulário não ficou READY em 15 min (estado $ESTADO)" >&2
exit 1
