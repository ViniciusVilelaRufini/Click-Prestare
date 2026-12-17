# Bancada de voz da escuta do porteiro

Mede a escuta da IA no cadastro do visitante (chamada do facial atendida pelo porteiro) com voz sintetizada de verdade.
Cada cenário passa pelo mesmo caminho da produção a partir da linha:

Polly (PCM 8 kHz) → ruído leve opcional → μ-law 8 kHz → `paraPcm16k` de `voz/src/ia/g711.js` (interpolação linear;
com `--taxa 8000`, `ulawParaPcm8k`, sem reamostrar) → `criarEscuta` (`voz/src/escuta/escuta.js`, com ARI, API e mídia
falsas) → `criarTranscritor` (`voz/src/escuta/transcribe.js`: Transcribe Streaming em sa-east-1, pt-BR, 16 ou 8 kHz,
vocabulário opcional, só as falas finais) → trecho com as últimas 3 falas, uma por linha →
réplica do `ouvirFalasNovas` do serviço → `ouvirFala` (`apps/api/.../escuta-porteiro.ts`).

O código de produção entra por bundle (`npm run bundle`): `extrator.cjs`, `voz-producao.mjs`, `transcribe-producao.mjs` e
`bundle-info.json`, que guarda o branch e o commit de origem de cada parte. Para medir outro worktree, use
`npm run bundle -- --raiz C:/w/escuta/click-cond-web`. Para juntar a extração da API de um worktree com o voz de outro,
use `npm run bundle -- --raiz-extrator C:/w/escuta/click-cond-web` (o voz fica o de `--raiz`, padrão este repositório).

O pacote (`npm run pacote -- <destino.zip>`) leva também `vocabulario/` com `vocabulario-escuta-ptbr.txt` e
`criar-vocabulario-escuta.sh` (gerados em `voz/deploy`).

## Rodar no CloudShell (conta 850401152034)

1. Envie o `bancada-escuta.zip` pelo menu Actions → Upload file e descompacte em `~`
   (o `/tmp` some quando o CloudShell reinicia).
2. `cd ~/bancada-escuta && npm i --omit=dev`: instala só `@aws-sdk/client-polly`, `@aws-sdk/client-sts` e
   `@aws-sdk/client-transcribe-streaming`.
3. `node teste.mjs`: roda o autoteste sem AWS. Um teste é pulado fora do repositório.
4. `node rodar.mjs`: rodada limpa com os 40 cenários, 3 em paralelo e em tempo real.
5. `node rodar.mjs --ruido --saida resultado-ruido.json`: mesma rodada com ruído leve (0,01 do fundo de escala).
   Para escolher outro nível, use `--ruido 0.03`.

O script aborta se `GetCallerIdentity` não devolver a conta 850401152034. Ele escolhe a região do Polly onde
Camila, Vitória e Thiago têm voz neural: testa sa-east-1 e, sem ela, us-east-1. A voz que não tiver neural usa a
standard. Nenhuma credencial é impressa. O áudio fica só na memória, a menos que você passe `--salvar-audio`; nesse
caso grava o WAV de 16 kHz que o Transcribe ouviu em `/tmp/bancada-escuta/`.

Outras opções:

- `--so 03,12`: roda só os cenários indicados;
- `--voz Thiago`: usa a mesma voz em todos;
- `--paralelo 1..8`;
- `--velocidade 2`: envia o áudio 2x mais rápido. Com valor maior, a fila da escuta (5 s) pode descartar áudio, e
  os descartes aparecem em "avisos";
- `--cauda-ms 2500`: silêncio depois da última fala;
- `--simular`: roda sem AWS, com tom no lugar da voz e transcrição perfeita. Serve para medir só a extração.
- `--taxa 8000|16000` (padrão 16000): taxa do PCM ao Transcribe (o `VOZ_ESCUTA_TAXA` da produção);
- `--vocabulario prestare-escuta-ptbr`: usa o vocabulário personalizado (criado antes com
  `bash vocabulario/criar-vocabulario-escuta.sh`; o `VOZ_ESCUTA_VOCABULARIO` da produção).

Cada cenário guarda também `ids_em_ordem`: se a escuta mandou um trecho por fala com os ids 1, 2, 3... na ordem.

Mantenha o terminal ativo: o CloudShell ocioso cai e encerra o processo.

## Saída

O placar mostra, para cada cenário, o que foi falado, a transcrição obtida e o nome e o CPF extraídos ao lado do
esperado, com ✓ ou ✗. No fim vêm as taxas de acerto de nome, de CPF (contando falso positivo nos cenários sem CPF)
e de transcrição exata, além das taxas por tag.

A transcrição exata desconsidera caixa, acento, pontuação e o formato dos números: "cinco dois nove", "529" e
"5 2 9" contam como iguais. O arquivo `resultado.json` guarda tudo, inclusive as sugestões na ordem em que saíram.

Os cenários ficam em `cenarios.json`. O campo `pausa_ms` é o silêncio depois de cada fala. Os CPFs foram gerados
com dígito verificador válido e são só de teste.

## Custo estimado por rodada (40 cenários)

- Polly: cerca de 3.700 caracteres. Na voz neural (US$ 16 por milhão), isso dá **~US$ 0,06**; na standard,
  ~US$ 0,015.
- Transcribe Streaming: cerca de 10 minutos de áudio somando as pausas, com cobrança mínima de 15 s por stream.
  A US$ 0,024–0,04 por minuto, dá **~US$ 0,25–0,40**.
- Total: **~US$ 0,30–0,50 por rodada** (de 30 a 50 centavos de dólar). A rodada com `--ruido` custa o mesmo, e o
  STS é grátis. Com 3 em paralelo, leva 4–5 minutos.
