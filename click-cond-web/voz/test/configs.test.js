import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { preencherModelo, arquivoEnv, validarValor } from '../deploy/preencher.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (rel) => readFileSync(path.join(RAIZ, rel), 'utf8');

/** Seções de um .conf do Asterisk: { nome: [linhas sem comentário] } (nomes repetidos são juntados). */
function secoes(texto) {
  const r = {};
  let atual = null;
  for (const bruta of texto.split('\n')) {
    const linha = bruta.replace(/;.*$/, '').trim();
    if (!linha) continue;
    const m = /^\[([^\]]+)\]/.exec(linha);
    if (m) { atual = m[1]; r[atual] ??= []; continue; }
    if (atual) r[atual].push(linha);
  }
  return r;
}

test('pjsip.conf: transportes udp/tcp/wss com IP público, anonymous WebRTC no contexto prestare-entrar', () => {
  const s = secoes(ler('asterisk/pjsip.conf'));
  for (const t of ['transport-udp', 'transport-tcp']) {
    assert.ok(s[t].includes('bind=0.0.0.0:5060'), t);
    assert.ok(s[t].includes('external_media_address=54.21.36.213'), t);
    assert.ok(s[t].includes('external_signaling_address=54.21.36.213'), t);
    assert.ok(s[t].includes('local_net=172.31.0.0/16'), t);
  }
  // Faciais e monitores usam a 5080: o SIP ALG dos roteadores mexe na 5060 e
  // engole as respostas (bancada SS 3530, 28/11).
  const alt = s['transport-udp-5080'];
  assert.ok(alt, 'transport-udp-5080');
  for (const l of ['protocol=udp', 'bind=0.0.0.0:5080', 'external_media_address=54.21.36.213',
    'external_signaling_address=54.21.36.213', 'local_net=172.31.0.0/16']) {
    assert.ok(alt.includes(l), l);
  }
  assert.ok(s['transport-wss'].includes('protocol=wss'));
  const anon = s.anonymous;
  for (const l of ['type=endpoint', 'context=prestare-entrar', 'webrtc=yes', 'allow=ulaw,alaw,h264', 'max_video_streams=1']) {
    assert.ok(anon.includes(l), l);
  }
  assert.ok(!/opus/.test(ler('asterisk/pjsip.conf')), 'sem opus: o Ubuntu não traz codec_opus');
  assert.match(ler('asterisk/pjsip.conf'), /^#include pjsip_prestare\.conf$/m);
  assert.ok(!/max_contacts/.test(ler('asterisk/pjsip.conf')), 'max_contacts vem só do render das contas');
  assert.ok(!/password=/.test(ler('asterisk/pjsip.conf')), 'nenhuma senha fixa');
});

test('extensions.conf: facial e entrar vão ao Stasis prestare; nada disca para fora', () => {
  const txt = ler('asterisk/extensions.conf');
  const s = secoes(txt);
  // _X! aceita ramal de 1 dígito (casas 1–9); _X. exigiria 2 ou mais.
  assert.ok(s['prestare-facial'].includes('exten => _X!,1,Stasis(prestare,facial,${CHANNEL(endpoint)},${EXTEN})'));
  assert.ok(s['prestare-entrar'].includes('exten => entrar,1,Stasis(prestare,entrar,${PJSIP_HEADER(read,X-Prestare-Token)})'));
  assert.ok(s['prestare-monitor'].includes('exten => _X!,1,Hangup()'));
  assert.ok(s['prestare-facial-teste'].some((l) => l.startsWith('exten => _X!,1,')));
  assert.ok(!/_X\./.test(txt), 'nenhum padrão _X. sobrando');
  assert.ok(s['prestare-facial-teste'].some((l) => l.includes('Stasis(prestare,facial,${GLOBAL(PRESTARE_CONTA_TESTE)},${EXTEN})')));
  assert.ok(!/\bDial\(/.test(txt), 'sem Dial');
  assert.ok(!/\binclude\s*=>/.test(txt), 'sem include entre contextos');
});

test('http.conf: Asterisk só em 127.0.0.1:8088, sem TLS e sem /httpstatus', () => {
  const g = secoes(ler('asterisk/http.conf')).general;
  assert.ok(g.includes('bindaddr=127.0.0.1'));
  assert.ok(g.includes('bindport=8088'));
  assert.ok(g.includes('tlsenable=no'));
  assert.ok(g.includes('enable_status=no'));
  assert.ok(!g.some((l) => l.startsWith('tlsbindaddr')), 'nada escutando fora do loopback');
});

test('nginx: TLS na 8089 repassando só /ws ao Asterisk; o resto é 404', () => {
  const n = ler('nginx/prestare-voz.conf');
  assert.match(n, /listen 8089 ssl;/);
  assert.match(n, /ssl_certificate \/etc\/prestare-voz\/tls\/fullchain\.pem;/);
  assert.match(n, /ssl_certificate_key \/etc\/prestare-voz\/tls\/privkey\.pem;/);
  assert.match(n, /location = \/ws \{[^}]*proxy_pass http:\/\/127\.0\.0\.1:8088\/ws;/);
  assert.match(n, /proxy_set_header Upgrade \$http_upgrade;/);
  assert.match(n, /proxy_set_header Connection "upgrade";/);
  assert.match(n, /location \/ \{\s*return 404;\s*\}/);
  // 12/12 (C20): além do /ws, só o guarda do token (interno, no loopback do serviço).
  const passes = [...n.matchAll(/proxy_pass ([^;]+);/g)].map((m) => m[1]);
  assert.deepEqual(passes.sort(), ['http://127.0.0.1:8088/ws', 'http://127.0.0.1:8090/ws-auth']);
  assert.ok(!/\/ari/.test(n), 'ARI nunca é repassada');
});

test('nginx: handshake do /ws passa pelo guarda do token de voz antes de ocupar vaga do Asterisk (C20, revisão)', () => {
  const n = ler('nginx/prestare-voz.conf');
  const semComentario = n.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
  const ws = /location = \/ws \{([^}]*)\}/.exec(semComentario)[1];
  const auth = /auth_request (\S+);/.exec(ws);
  assert.ok(auth, 'auth_request no /ws');
  const guarda = new RegExp(`location = ${auth[1].replace(/\//g, '\\/')} \\{([^}]*)\\}`).exec(semComentario)?.[1];
  assert.ok(guarda, 'location do guarda');
  assert.match(guarda, /\binternal;/, 'guarda não é alcançável de fora');
  assert.match(guarda, /proxy_pass http:\/\/127\.0\.0\.1:8090\/ws-auth;/);
  assert.match(guarda, /proxy_pass_request_body off;/);
  assert.match(guarda, /proxy_set_header X-Original-URI \$request_uri;/);
  // Guarda parado não pode segurar o handshake: prazo curto.
  assert.ok(Number(/proxy_read_timeout (\d+)s;/.exec(guarda)[1]) <= 5);
  // O token não segue para o Asterisk (nem para o log dele).
  assert.match(ws, /set \$args "";/);
  // Nem para o access log: formato próprio sem a query string ($request e $args levariam o token e o nome).
  const fmt = /log_format (\w+) ([^;]+);/.exec(semComentario);
  assert.ok(fmt, 'log_format próprio');
  assert.ok(!/\$request\b|\$args|\$request_uri|\$query_string|\$arg_/.test(fmt[2]), `formato sem query: ${fmt[2]}`);
  assert.match(semComentario, new RegExp(`access_log \\S+ ${fmt[1]};`));
  // Por IP: entre 8 e 10 (revisão do C20); 150 / 10 = 15 IPs para lotar, e sem token nem isso.
  const porIp = Number(/limit_conn voz_ws_ip (\d+);/.exec(ws)[1]);
  assert.ok(porIp >= 8 && porIp <= 10, `por IP ${porIp}`);
  // instalar.sh: o nginx com o guarda só recarrega depois do serviço novo no ar (o antigo não tem a 8090).
  const i = ler('deploy/instalar.sh');
  const reinicio = i.indexOf('systemctl restart prestare-voz');
  const recarga = i.indexOf('systemctl reload nginx');
  assert.ok(reinicio > 0 && recarga > reinicio, 'reload do nginx depois do restart do prestare-voz');
  assert.match(i.slice(reinicio, recarga), /127\.0\.0\.1:8090\/ws-auth/, 'espera o guarda responder antes do reload');
});

// 12/12 (revisão da integração): o access log já sai sem a query, mas o error log grava
// `request: "GET /ws?t=<JWT> ..."` em toda linha de erro do /ws e do guarda (recusa de limit_conn/limit_req,
// connect() failed no restart do Asterisk ou do guarda, auth request inesperado). O JWT leva o nome de quem
// atende e o guarda ainda o aceita por 15 min na reconexão: nessas locations o error log fica em crit e as
// recusas dos limites vão em info (abaixo do crit, não chegam ao disco).
test('nginx: o token de voz (JWT com nome) não vai ao error log — /ws e guarda em crit, recusas dos limites em info', () => {
  const n = ler('nginx/prestare-voz.conf');
  const semComentario = n.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
  const ws = /location = \/ws \{([^}]*)\}/.exec(semComentario)[1];
  const guarda = /location = \/_voz_ws_guarda \{([^}]*)\}/.exec(semComentario)[1];
  for (const [nome, bloco] of [['/ws', ws], ['guarda', guarda]]) {
    assert.match(bloco, /error_log \/var\/log\/nginx\/prestare-voz\.error\.log crit;/, `${nome}: error_log em crit`);
  }
  assert.match(ws, /limit_conn_log_level info;/);
  assert.match(ws, /limit_req_log_level info;/);
});

test('nginx: /ws com teto global abaixo do sessionlimit do Asterisk (a ARI sempre tem vaga), por IP e por taxa (C20)', () => {
  const n = ler('nginx/prestare-voz.conf');
  const semComentario = n.split('\n').map((l) => l.replace(/#.*$/, '')).join('\n');
  // Zonas no contexto http (o arquivo é incluído pelo sites-enabled dentro do http {}): fora do server.
  const antesDoServer = semComentario.slice(0, semComentario.indexOf('server {'));
  const zonaTotal = /limit_conn_zone \$server_name zone=(\w+):\d+[km];/.exec(antesDoServer);
  const zonaIp = /limit_conn_zone \$binary_remote_addr zone=(\w+):\d+[km];/.exec(antesDoServer);
  const zonaReq = /limit_req_zone \$binary_remote_addr zone=(\w+):\d+[km] rate=(\d+)r\/([sm]);/.exec(antesDoServer);
  assert.ok(zonaTotal && zonaIp && zonaReq, 'zonas limit_conn_zone (total e IP) e limit_req_zone antes do server');
  const ws = /location = \/ws \{([^}]*)\}/.exec(semComentario)[1];
  const total = new RegExp(`limit_conn ${zonaTotal[1]} (\\d+);`).exec(ws);
  const porIp = new RegExp(`limit_conn ${zonaIp[1]} (\\d+);`).exec(ws);
  assert.ok(total, 'limit_conn total no /ws');
  assert.ok(porIp, 'limit_conn por IP no /ws');
  assert.match(ws, new RegExp(`limit_req zone=${zonaReq[1]} burst=\\d+ nodelay;`));
  assert.match(ws, /limit_conn_status 503;/);
  assert.match(ws, /limit_req_status 503;/);
  // O teto do /ws fica abaixo do sessionlimit do HTTP do Asterisk, que é o mesmo da ARI do serviço.
  const limite = Number(/^sessionlimit=(\d+)$/m.exec(ler('asterisk/http.conf'))[1]);
  assert.ok(Number(total[1]) <= limite - 40, `teto ${total[1]} deixa menos de 40 vagas para a ARI (sessionlimit ${limite})`);
  // Por IP: folga para o CGNAT da operadora (vários moradores no mesmo IP), mas bem abaixo do teto.
  assert.ok(Number(porIp[1]) >= 8 && Number(porIp[1]) <= Number(total[1]) / 10, `por IP ${porIp[1]}`);
  // Tempo para concluir o TLS e o upgrade (slowloris no handshake).
  assert.match(semComentario, /client_header_timeout (\d+)s;/);
  assert.ok(Number(/client_header_timeout (\d+)s;/.exec(semComentario)[1]) <= 15);
  // Conexão parada cai antes de 1 h, mas acima da chamada mais longa (toques + IA 305 s + conversa 180 s).
  const leitura = Number(/proxy_read_timeout (\d+)s;/.exec(ws)[1]);
  assert.ok(leitura >= 900 && leitura < 3600, `proxy_read_timeout ${leitura}`);
  // instalar.sh: configuração inválida do nginx volta a anterior antes de falhar (o nginx no ar segue com a velha).
  const i = ler('deploy/instalar.sh');
  const bloco = i.slice(i.indexOf('# 7b. nginx'), i.indexOf('# 7c.'));
  assert.match(bloco, /nginx -t/);
  assert.match(bloco, /mv -f "\$SITE\.anterior" "\$SITE"/, 'volta a anterior');
  assert.ok(bloco.indexOf('mv -f "$SITE.anterior"') < bloco.indexOf('falhar "configuração do nginx'), 'antes de falhar');
});

test('hook de renovação copia os certificados e recarrega nginx, asterisk, prestare-voz e coturn', () => {
  const h = ler('deploy/hook-renovacao.sh');
  assert.match(h, /\/etc\/asterisk\/keys\/voz\.crt/);
  assert.match(h, /\/etc\/asterisk\/keys\/voz\.key/);
  assert.match(h, /\/etc\/prestare-voz\/tls\/fullchain\.pem/);
  assert.match(h, /-g turnserver -m 640 .*\/etc\/prestare-voz\/tls\/privkey\.pem/);
  assert.match(h, /systemctl reload nginx/);
  assert.match(h, /systemctl reload prestare-voz/);
  assert.match(h, /systemctl restart coturn/);
  const i = ler('deploy/instalar.sh');
  assert.match(i, /\/etc\/letsencrypt\/renewal-hooks\/deploy\/prestare\.sh/);
  assert.match(i, /rm -f \/etc\/nginx\/sites-enabled\/default/, 'site padrão ocuparia a porta 80 do certbot');
  assert.match(i, /nginx -t/);
  assert.match(i, /systemctl reload nginx/);
});

test('simular-facial.sh não põe a senha da ARI no argv do curl', () => {
  const s = ler('deploy/simular-facial.sh');
  assert.ok(!/curl[^\n]*-u /.test(s), 'sem -u na linha do curl');
  assert.match(s, /--config -/);
});

test('ari.conf: usuário prestare com senha do SSM', () => {
  const s = secoes(ler('asterisk/ari.conf'));
  assert.ok(s.prestare.includes('type=user'));
  assert.ok(s.prestare.includes('password=__VOZ_ARI_SENHA__'));
});

test('rtp.conf: faixa 10000–20000, ICE e candidato com o IP público', () => {
  const s = secoes(ler('asterisk/rtp.conf'));
  assert.ok(s.general.includes('rtpstart=10000'));
  assert.ok(s.general.includes('rtpend=20000'));
  assert.ok(s.general.includes('icesupport=yes'));
  assert.ok(s.ice_host_candidates.includes('__IP_PRIVADO__ => 54.21.36.213'));
});

test('modules.conf não carrega chan_sip', () => {
  assert.ok(secoes(ler('asterisk/modules.conf')).modules.includes('noload => chan_sip.so'));
});

test('turnserver.conf: auth por segredo, faixa 50000–50999, IP externo', () => {
  const linhas = ler('coturn/turnserver.conf').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  for (const l of ['use-auth-secret', 'static-auth-secret=__VOZ_TURN_SECRET__', 'realm=voz.prestarecondominios.com.br',
    'listening-port=3478', 'min-port=50000', 'max-port=50999', 'external-ip=54.21.36.213/__IP_PRIVADO__', 'no-cli', 'fingerprint']) {
    assert.ok(linhas.includes(l), l);
  }
  assert.ok(linhas.includes('denied-peer-ip=0.0.0.0-255.255.255.255'));
});

test('turnserver.conf: relay só até a própria central, sem TCP, e só com credencial (C21)', () => {
  const linhas = ler('coturn/turnserver.conf').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  // Todo destino é negado; só a central (Elastic IP, que é o candidato ICE do Asterisk, e o IP privado) passa.
  // No coturn a lista de liberados vence a de negados.
  assert.ok(linhas.includes('denied-peer-ip=0.0.0.0-255.255.255.255'), 'IPv4 inteiro negado');
  assert.ok(linhas.includes('denied-peer-ip=::-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'), 'IPv6 inteiro negado');
  const liberados = linhas.filter((l) => l.startsWith('allowed-peer-ip=')).map((l) => l.split('=')[1]).sort();
  assert.deepEqual(liberados, ['54.21.36.213', '__IP_PRIVADO__'].sort());
  assert.ok(linhas.includes('no-tcp-relay'), 'sem relay TCP (RFC 6062): o WebRTC só usa relay UDP');
  assert.ok(linhas.includes('no-multicast-peers'));
  assert.ok(linhas.includes('use-auth-secret'));
  for (const proibida of ['no-auth', 'allow-loopback-peers', 'lt-cred-mech']) {
    assert.ok(!linhas.some((l) => l === proibida || l.startsWith(`${proibida}=`)), proibida);
  }
  // No IP da própria máquina o relay só alcança a faixa RTP do Asterisk (nada de SSH, SIP ou o próprio TURN).
  const nft = ler('coturn/prestare-turn.nft');
  assert.match(nft, /^table inet prestare_turn$/m, 'cria a tabela vazia antes de apagar (idempotente)');
  assert.match(nft, /^delete table inet prestare_turn$/m);
  assert.match(nft, /type filter hook output priority filter; policy accept;/);
  const regra = /meta skuid "?turnserver"? udp sport 50000-50999 ip daddr \{ __IP_PRIVADO__, 54\.21\.36\.213 \} udp dport != 10000-20000 drop/;
  assert.match(nft, regra);
  const rtp = secoes(ler('asterisk/rtp.conf')).general;
  assert.ok(rtp.includes('rtpstart=10000') && rtp.includes('rtpend=20000'), 'a faixa da regra é a do rtp.conf');
  // instalar.sh: confere (nft -c) antes de aplicar; falha só avisa (o coturn já limita os destinos).
  const i = ler('deploy/instalar.sh');
  const bloco = i.slice(i.indexOf('# 6. coturn'), i.indexOf('# 7. fail2ban'));
  assert.match(bloco, /coturn\/prestare-turn\.nft/);
  assert.match(bloco, /nft -c -f/);
  assert.ok(bloco.indexOf('nft -c -f') < bloco.indexOf('nft -f'), 'confere antes de aplicar');
  assert.match(bloco, /AVISO: regra do relay do TURN/);
  // Vale também depois de um reboot (unidade oneshot antes do coturn).
  const u = ler('deploy/prestare-turn-nft.service');
  assert.match(u, /^Type=oneshot$/m);
  assert.match(u, /^ExecStart=\/usr\/sbin\/nft -f \/etc\/prestare-voz\/turn\.nft$/m);
  assert.match(u, /^Before=coturn\.service$/m);
  assert.match(i, /systemctl enable prestare-turn-nft\.service/);
});

/** Seções de um .conf do fail2ban (ini): { jail: { chave: valor } }. */
function jails(texto) {
  const r = {};
  let atual = null;
  for (const bruta of texto.split('\n')) {
    const linha = bruta.replace(/#.*$/, '').trim();
    if (!linha) continue;
    const m = /^\[([^\]]+)\]$/.exec(linha);
    if (m) { atual = m[1]; r[atual] = {}; continue; }
    const kv = /^([a-z_]+)\s*=\s*(.*)$/.exec(linha);
    assert.ok(atual && kv, `linha fora do formato: ${linha}`);
    r[atual][kv[1]] = kv[2];
  }
  return r;
}

test('fail2ban: a 5080 (porta dos faciais e monitores) também é banida, com limiar de varredura', () => {
  const j = jails(ler('fail2ban/prestare-voz.conf'));
  // [asterisk] fica como sempre (padrão do jail.conf: 5060,5061).
  assert.equal(j.asterisk.enabled, 'true');
  assert.equal(j.asterisk.logpath, '/var/log/asterisk/messages');
  assert.ok(!('port' in j.asterisk), '[asterisk] segue nas portas do jail.conf');
  // Segurança 12/12 (C24): jail próprio só para a 5080, sem allports.
  const f = j['asterisk-5080'];
  assert.ok(f, 'jail asterisk-5080');
  assert.equal(f.enabled, 'true');
  assert.equal(f.filter, 'asterisk');
  assert.equal(f.port, '5080');
  assert.equal(f.protocol, 'udp');
  assert.equal(f.logpath, '/var/log/asterisk/messages');
  assert.ok(!('banaction' in f), 'sem allports: o NAT do condomínio não perde RTP/TURN/8089');
  // Facial com senha velha (re-REGISTER a cada ~30-60 s) não chega ao limiar; varredura chega.
  assert.ok(Number(f.maxretry) >= 20, `maxretry ${f.maxretry}`);
  // 12/12 (revisão da integração): há faciais que repetem o REGISTER logo depois do 401 (a cada 2–4 s);
  // atrás do NAT do condomínio, o ban derrubava todos os faciais e monitores do prédio. Um a cada 2 s
  // leva a janela inteira para chegar ao limiar (60 em 120 s); a varredura (dezenas por segundo) chega.
  assert.ok(Number(f.maxretry) >= 60, `maxretry ${f.maxretry}`);
  assert.ok(Number(f.findtime) / Number(f.maxretry) <= 2, `limiar ${f.maxretry}/${f.findtime}s bane facial que repete a cada 2-4 s`);
  assert.ok(Number(f.maxretry) / Number(f.findtime) >= 0.1, `limiar ${f.maxretry}/${f.findtime}s pega varredura`);
  assert.ok(Number(f.findtime) / Number(f.maxretry) < 30, 'um facial errando a cada 30 s não é banido');
  assert.ok(Number(f.bantime) <= 900, `bantime ${f.bantime}: curto, o NAT pode ser do condomínio`);
  // Nunca banir a própria máquina (TURN e WSS chegam com IP privado/loopback).
  for (const nome of ['asterisk', 'asterisk-5080']) {
    // 12/12 (revisão da integração): o ignoreip do jail substituía o do [DEFAULT]/jail.local da EC2. O
    // %(known/ignoreip)s estende o padrão (o %(ignoreip)s puro é auto-referência: InterpolationDepthError
    // no fail2ban-client -t, conferido com o configparserinc do fail2ban 1.1.0).
    assert.match(j[nome].ignoreip ?? '', /^%\(known\/ignoreip\)s /, `${nome}: estende o ignoreip padrão`);
    assert.match(j[nome].ignoreip ?? '', /127\.0\.0\.1\/8/, `${nome}: ignoreip loopback`);
    assert.match(j[nome].ignoreip ?? '', /172\.31\.0\.0\/16/, `${nome}: ignoreip VPC`);
  }
  // O jail.conf do pacote deixa o ignoreip comentado: sem um [DEFAULT] com ele, o %(known/ignoreip)s não
  // resolve (InterpolationMissingOptionError). Este [DEFAULT] só o define vazio; o jail.local, lido
  // depois do jail.d, prevalece.
  assert.deepEqual(j.DEFAULT, { ignoreip: '' }, '[DEFAULT] daqui só com o ignoreip vazio');
  // O instalar.sh testa a configuração antes de reiniciar e volta a anterior se ela não passar.
  const i = ler('deploy/instalar.sh');
  const bloco = i.slice(i.indexOf('# 7. fail2ban'), i.indexOf('# 7b. nginx'));
  assert.match(bloco, /fail2ban-client -t/);
  assert.ok(bloco.indexOf('fail2ban-client -t') < bloco.indexOf('systemctl restart fail2ban'), 'testa antes de reiniciar');
  assert.match(bloco, /JAIL=\/etc\/fail2ban\/jail\.d\/prestare-voz\.conf/);
  assert.match(bloco, /mv -f "\$JAIL\.anterior" "\$JAIL"/, 'volta a anterior');
  assert.match(ler('README.md'), /jail `asterisk-5080`/);
});

test('unidade systemd se chama prestare-voz e lê o EnvironmentFile', () => {
  const u = ler('deploy/prestare-voz.service');
  assert.match(u, /^EnvironmentFile=\/etc\/prestare-voz\.env$/m);
  assert.match(u, /^ExecStart=__NODE__ src\/index\.js$/m);
  assert.match(u, /^ReadWritePaths=\/etc\/asterisk\/pjsip_prestare\.conf$/m);
  assert.match(u, /^WorkingDirectory=\/opt\/prestare-voz\/atual$/m);
});

test('instalar.sh lê os quatro segredos do SSM', () => {
  const s = ler('deploy/instalar.sh');
  assert.match(s, /for nome in VOZ_TOKEN_SECRET VOZ_INTERNAL_TOKEN VOZ_TURN_SECRET VOZ_ARI_SENHA/);
  assert.match(s, /--name "\/prestare\/voz\/\$nome"/);
  assert.match(s, /--with-decryption/);
  assert.match(s, /chmod 600 \/etc\/prestare-voz\.env/);
});

test('preencher troca os marcadores e recusa ausentes ou perigosos', () => {
  assert.equal(preencherModelo('a=__X__\nb=__Y_2__\n', { X: 'um', Y_2: 'dois/+=' }), 'a=um\nb=dois/+=\n');
  assert.throws(() => preencherModelo('a=__X__', {}), /X ausente/);
  for (const ruim of ['tem espaço', 'linha\nnova', 'com;comentario', "aspa'", 'dolar$', 'cerquilha#']) {
    assert.throws(() => validarValor('V', ruim), /não permitido/, ruim);
  }
  assert.equal(arquivoEnv(['A', 'B'], { A: '1', B: 'https://x/api' }), "A='1'\nB='https://x/api'\n");
});

test('scripts de shell passam no bash -n', (t) => {
  const bash = spawnSync('bash', ['--version']);
  if (bash.error || bash.status !== 0) return t.skip('bash indisponível');
  for (const nome of readdirSync(path.join(RAIZ, 'deploy')).filter((n) => n.endsWith('.sh'))) {
    const r = spawnSync('bash', ['-n', path.join(RAIZ, 'deploy', nome)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${nome}: ${r.stderr}`);
  }
});

test('tom do beep: 0,2 s a 8 kHz em 16 bits, sem estalo nas pontas', async () => {
  const { gerarTom } = await import('../deploy/tom.mjs');
  const buf = gerarTom({ hz: 1000, segundos: 0.2 });
  assert.equal(buf.length, 1600 * 2);
  assert.equal(buf.readInt16LE(0), 0);
  assert.equal(buf.readInt16LE(buf.length - 2), 0);
  let pico = 0;
  for (let i = 0; i < buf.length; i += 2) pico = Math.max(pico, Math.abs(buf.readInt16LE(i)));
  assert.ok(pico > 15000 && pico <= 16384, `pico ${pico}`);
});

test('gerar-sons.sh tem os quatro textos do plano', () => {
  const s = ler('deploy/gerar-sons.sh');
  for (const t of ['Apartamento não encontrado. Confira o número e tente de novo.', 'O interfone está indisponível no momento.',
    'Ninguém atendeu. Tente novamente mais tarde.', 'Aguarde um pouco para chamar novamente.']) {
    assert.ok(s.includes(t), t);
  }
  assert.match(s, /--voice-id Camila/);
  assert.match(s, /--sample-rate 8000/);
});

test('rota da internet com MTU 1400: vídeo do facial cabe em link PPPoE (bancada 28/11)', () => {
  const r = ler('deploy/rota-mtu.sh');
  assert.match(r, /MTU=1400/);
  assert.match(r, /ip route show default/);
  assert.match(r, /ip route replace/);
  // Idempotente: não mexe se já estiver certo.
  assert.match(r, /mtu \$MTU/);
  const svc = ler('deploy/prestare-rota-mtu.service');
  assert.match(svc, /^Type=oneshot$/m);
  assert.match(svc, /^ExecStart=\/usr\/local\/sbin\/prestare-rota-mtu$/m);
  const tm = ler('deploy/prestare-rota-mtu.timer');
  assert.match(tm, /^OnBootSec=/m);
  assert.match(tm, /^OnUnitActiveSec=1min$/m);
  const i = ler('deploy/instalar.sh');
  assert.match(i, /install -m 755 "\$DEST\/deploy\/rota-mtu\.sh" \/usr\/local\/sbin\/prestare-rota-mtu/);
  assert.match(i, /systemctl enable --now prestare-rota-mtu\.timer/);
});

test('MTU 1400 vai na placa: a rota que o DHCP recria sem MTU não escapa (bancada 01/12, iPhone no 4G)', () => {
  const r = ler('deploy/rota-mtu.sh');
  assert.match(r, /ip link set dev "\$DEV" mtu "\$MTU"/);
  // Só baixa: nunca sobe uma placa que já esteja menor.
  assert.match(r, /if \[ "\$ATUAL" -gt "\$MTU" \]/);
  // A checagem da rota não pode sair antes de acertar a placa.
  assert.ok(r.indexOf('ip link set') < r.indexOf('*" mtu $MTU"*) exit 0'));
  const i = ler('deploy/instalar.sh');
  assert.match(i, /MTUBytes=1400/);
  assert.match(i, /UseMTU=no/);
  assert.match(i, /10-netplan-\$DEV_MTU\.network\.d\/prestare-mtu\.conf/);
  // Não recarrega a rede no deploy (vale no próximo boot).
  assert.doesNotMatch(i, /networkctl (reload|reconfigure)/);
});

// ----------------------------------------------------- portaria virtual (Task 10)

test('instalar.sh grava os opcionais da portaria virtual do SSM (ausente = vazio, sem falhar)', () => {
  const s = ler('deploy/instalar.sh');
  const laco = s.match(/for nome in (VOZ_IA_[\s\S]*?); do/);
  assert.ok(laco, 'laço dos opcionais');
  const nomes = laco[1].replace(/\\n/g, ' ').split(/\s+/).filter(Boolean);
  for (const n of ['VOZ_IA_ATIVA', 'VOZ_IA_MAX_SESSOES', 'VOZ_IA_VIGIA', 'VOZ_IA_REGIAO', 'VOZ_IA_MODELO', 'VOZ_IA_VOZ',
    'VOZ_IA_SENSIBILIDADE', 'VOZ_IA_PROVA_NUMEROS', 'VOZ_IA_PROVA_CONTAS', 'VOZ_IA_PRECOS']) {
    assert.ok(nomes.includes(n), n);
  }
  // Toda variável VOZ_IA_* que o config.js lê é gravada pelo instalar.sh.
  const lidas = [...new Set([...ler('src/config.js').matchAll(/env\.(VOZ_IA_[A-Z_]+)/g)].map((m) => m[1]))];
  for (const n of lidas) assert.ok(nomes.includes(n), `${n} lida no config.js e não gravada`);
  assert.match(s, /grep -q ParameterNotFound/, 'parâmetro ausente não derruba o deploy');
  // Os opcionais entram no /etc/prestare-voz.env.
  assert.match(s, /VOZ_CERT_DIR "\$\{OPCIONAIS\[@\]\}"/);
});

test('som portaria-virtual-indisponivel: gerado pelo gerar-sons.sh (Polly, Camila) e conferido pelo instalar.sh', () => {
  const g = ler('deploy/gerar-sons.sh');
  assert.ok(g.includes('[portaria-virtual-indisponivel]="A portaria virtual está indisponível no momento. Use o aplicativo do morador ou o PIN do convite."'));
  assert.match(g, /--voice-id Camila/);
  assert.match(ler('deploy/instalar.sh'), /for som in [^\n]*portaria-virtual-indisponivel/);
  assert.match(ler('sons/README.md'), /`portaria-virtual-indisponivel`/);
  // É o nome que o serviço toca quando a IA não atende.
  assert.match(ler('src/chamada.js'), /portaria-virtual-indisponivel/);
});

// C09 (12/12): o aviso de gravação como som fixo tem exatamente o texto que a IA diria (AVISO_GRAVACAO).
test('som aviso-ia: gerado pelo gerar-sons.sh com o texto do AVISO_GRAVACAO e conferido pelo instalar.sh', async () => {
  const { AVISO_GRAVACAO } = await import('../src/ia/prompt.js');
  const g = ler('deploy/gerar-sons.sh');
  assert.ok(g.includes(`[aviso-ia]="${AVISO_GRAVACAO}"`));
  assert.match(ler('deploy/instalar.sh'), /for som in [^\n]*aviso-ia/);
  assert.match(ler('sons/README.md'), /`aviso-ia`/);
  assert.match(ler('src/ia/agente.js'), /sound:prestare\/aviso-ia/);
});

test('README do voz tem a seção "Portaria virtual" com travas, variáveis, IAM, custos e como desligar', () => {
  const r = ler('README.md');
  const secao = r.split(/^## Portaria virtual$/m)[1];
  assert.ok(secao, 'seção ## Portaria virtual');
  for (const t of ['IA_PORTAO_CONDOMINIOS', 'ia_portao_ativa', 'VOZ_IA_ATIVA', 'VOZ_IA_MAX_SESSOES', 'VOZ_IA_VIGIA',
    'bedrock:InvokeModel', 'bedrock:InvokeModelWithBidirectionalStream', 'amazon.nova-2-5-sonic', 'prestare-voz-ec2',
    'US$ 0,02', 'Como desligar']) {
    assert.ok(secao.includes(t), t);
  }
});

// Observador (14/12): os dois sons novos são gerados e conferidos na instalação (sem o aviso, ninguém observa).
test('sons do observador: gerados pelo gerar-sons.sh e conferidos pelo instalar.sh', () => {
  const g = readFileSync(new URL('../deploy/gerar-sons.sh', import.meta.url), 'utf8');
  const i = readFileSync(new URL('../deploy/instalar.sh', import.meta.url), 'utf8');
  for (const som of ['o-morador-esta-acompanhando', 'vou-passar-para-o-morador']) {
    assert.ok(g.includes(`[${som}]=`), som);
    assert.match(i, new RegExp(`for som in [^\n]*${som}`), som);
  }
});
