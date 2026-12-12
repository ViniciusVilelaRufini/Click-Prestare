# SIP-TLS e SRTP na perna facial → central (C22, 12/12)

**Situação:** a sinalização (UDP 5080) e a mídia (RTP 10000–20000) entre o
facial e a central trafegam em claro. A perna do app/console já é cifrada
(WebRTC, DTLS-SRTP). Quem está no caminho, na rede do condomínio ou no
provedor, consegue ouvir e ver a conversa com o Wireshark: a voz do visitante
(nome, unidade, motivo, CPF/RG ditado), a do morador e a da IA, e o vídeo
H.264 com o rosto.

**Por que não foi feito agora:** depende do aparelho. Falta confirmar na
bancada se o firmware do Intelbras SS 3530 e dos Dahua VTO aceita SIP sobre
TLS e SRTP (SDES), e como cada um se comporta com NAT e keepalive em TCP.
Com `media_encryption_optimistic=no`, a chamada cai em aparelho sem SRTP, então
nada muda no padrão antes da bancada.

## Passos

1. **Bancada (antes de qualquer mudança em produção).** Para cada modelo,
   confirmar:
   - REGISTER e INVITE por TLS, na 5061 ou em outra porta se o roteador
     atrapalhar;
   - SRTP SDES no áudio e no vídeo;
   - re-registro depois de reiniciar o aparelho;
   - DTMF/INFO de abrir.

2. **Central (opcional por aparelho, sem mudar o padrão):**
   - `asterisk/pjsip.conf`: `[transport-tls]` (`protocol=tls`,
     `bind=0.0.0.0:5061`, `cert_file=/etc/asterisk/keys/voz.crt`,
     `priv_key_file=/etc/asterisk/keys/voz.key`, `method=tlsv1_2`, com
     `local_net`/`external_*` iguais aos outros transportes). O certificado já
     é copiado para lá pelo `hook-renovacao.sh`.
   - API: flag por facial (ex.: `Facial_Devices.interfone_tls`, com SQL
     idempotente) devolvida em `/interno/interfone/contas`.
   - `src/contas.js`: com a flag, `transport=transport-tls`,
     `media_encryption=sdes` e `media_encryption_optimistic=no`; sem ela, segue
     `transport-udp-5080` como hoje.
   - `interfone-config.service.ts`: gravar no aparelho a porta e o transporte
     TLS só com a flag ligada.
   - Liberar a 5061/TCP no security group. No fail2ban, criar um jail para a
     5061 nos moldes do `asterisk-5080`.

3. **Modelos sem suporte:** VPN ou túnel no roteador do condomínio, ou VLAN
   isolada para o facial.

## Decisões do dono (enquanto a cifra não existe)

- Registrar no RIPD e no modelo de ameaças o risco residual da perna facial →
  central em claro.
- Decidir se a IA deixa de pedir e de repetir o CPF/RG falado quando a
  chamada vem de um facial sem cifra (hoje, todos). O documento já é opcional
  no fluxo: as ferramentas seguem sem ele, e o morador pode completar pelo app.
  Mudar isso mexe no prompt e precisa passar pelo visitante sintético.
