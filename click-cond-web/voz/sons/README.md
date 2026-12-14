# Sons do interfone

Mensagens tocadas ao visitante no facial (`sound:prestare/<nome>`), em
`/usr/share/asterisk/sounds/prestare/<nome>.sln` (signed linear 16 bits, 8 kHz):

| nome | texto |
|---|---|
| `apto-nao-encontrado` | Apartamento não encontrado. Confira o número e tente de novo. |
| `servico-indisponivel` | O interfone está indisponível no momento. |
| `ninguem-atendeu` | Ninguém atendeu. Tente novamente mais tarde. |
| `aguarde-para-chamar` | Aguarde um pouco para chamar novamente. |
| `beep` | tom de 1 kHz, 0,2 s (aviso aos 2:30 de conversa) |
| `portaria-virtual-indisponivel` | A portaria virtual está indisponível no momento. Use o aplicativo do morador ou o PIN do convite. |
| `aviso-registro` | Esta chamada e a sua imagem podem ser registradas. |
| `aviso-ia` | Portaria virtual Prestare. Esta conversa é atendida por um assistente virtual. A conversa e a sua imagem podem ser registradas. |
| `o-morador-esta-acompanhando` | O morador está acompanhando pela câmera. (LGPD: toca antes de o morador ver e ouvir pelo app — sem ele tocar, o observador não entra) |
| `vou-passar-para-o-morador` | Vou passar para o morador. (o morador assumiu a conversa da IA) |

Os arquivos não ficam no repositório. Para gerar de novo (Amazon Polly, voz
Camila neural; precisa de `polly:SynthesizeSpeech`, por exemplo no CloudShell):

```bash
bash deploy/gerar-sons.sh ./sons-geradas          # só gera
bash deploy/gerar-sons.sh --s3 ./sons-geradas     # gera e envia a s3://prestare-arquivos-850401152034/deploy/voz/sons/
bash deploy/gerar-sons.sh --s3 ./sons-geradas portaria-virtual-indisponivel   # só o som novo
```

`portaria-virtual-indisponivel` é tocado quando a portaria virtual não pode
atender (`VOZ_IA_ATIVA` desligada com a API mandando para a IA, sessões
lotadas ou erro do Bedrock). O aviso de gravação da conversa é falado pela
própria IA, na voz dela; com `VOZ_IA_AVISO_SOM=1` (C09, 12/12) ele toca antes
como `aviso-ia`, inteiro, antes de o áudio do visitante ir ao Bedrock, e a IA
só o diz se o som não tocar (gerar com `bash deploy/gerar-sons.sh --s3
./sons-geradas aviso-ia`).

Na EC2, copie os `.sln` para `/usr/share/asterisk/sounds/prestare/` (dono
`root:asterisk`, 644). O `instalar.sh` só avisa se algum estiver faltando.
Para ouvir: `asterisk -rx "core show file formats"` deve listar `sln`; um
`.sln` vira wav com `sox -t raw -r 8000 -e signed -b 16 -c 1 x.sln x.wav`.
