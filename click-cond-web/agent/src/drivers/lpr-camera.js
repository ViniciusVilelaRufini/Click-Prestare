'use strict';

/**
 * agent/src/drivers/lpr-camera.js — câmera de leitura de placa (LPR) Intelbras/Dahua e Hikvision.
 *
 * Quem lê a placa é a câmera; aqui só se assina o aviso dela na rede do condomínio e se repassa placa, cor, marca e
 * tipo do veículo. Quem decide se abre é a nuvem. Não herda o ouvinte de rostos (`resolverDriverDeEventos`): o evento
 * daqui tem `placa`, nunca `UserID`.
 */

const { escutarUmaVez, fimDoObjeto } = require('./camera-ip');
const { criarAvisoDeQueda } = require('./comum/queda');
const { familiaDoFabricante } = require('../lib/fabricante');

const DAHUA_CODIGOS = new Set(['TrafficJunction', 'TrafficGate', 'TrafficParking', 'TrafficManualSnap', 'ANPR']);
const CAMINHO = {
  dahua: `/cgi-bin/eventManager.cgi?action=attach&codes=[${[...DAHUA_CODIGOS].join(',')}]&heartbeat=5`,
  hikvision: '/ISAPI/Event/notification/alertStream',
};
const ESPERA_MIN_MS = 2000;
const ESPERA_MAX_MS = 60000;
/** Senha recusada: insistir rápido bloqueia o usuário na câmera. */
const ESPERA_SENHA_MS = 5 * 60000;

/** Texto curto de verdade; "Unknown", "Other" e códigos numéricos não dizem nada ao porteiro. */
function texto(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && s.length <= 60 && !/^(unknown|other|unregistered|undefined|null|none|\d+)$/i.test(s) ? s : undefined;
}

function leitura(placa, cor, marca, tipo) {
  const p = typeof placa === 'string' ? placa.trim() : '';
  if (!p || /^(unknown|unlicensed|noplate|no plate|\W*)$/i.test(p)) return null;
  return { placa: p.slice(0, 20), cor: texto(cor), marca: texto(marca), tipo: texto(tipo) };
}

/** "Code=TrafficJunction;action=Pulse;index=0;data={...}" */
function lerDahua(buf) {
  const eventos = [];
  let resto = buf;
  for (;;) {
    const m = /Code=(\w+);action=(\w+);index=\d+(;data=\s*(?=\{))?/.exec(resto);
    if (!m) return { eventos, resto: resto.slice(-200) };
    const depois = m.index + m[0].length;
    if (!m[3]) {
      // O ";data={" ainda pode estar chegando no próximo pedaço.
      if (/^(;(d(a(t(a(=\s*)?)?)?)?)?)?$/.test(resto.slice(depois))) return { eventos, resto: resto.slice(m.index) };
      resto = resto.slice(depois);
      continue;
    }
    const fim = fimDoObjeto(resto, depois);
    if (fim < 0) return { eventos, resto: resto.slice(m.index) };
    let d = null;
    try {
      d = JSON.parse(resto.slice(depois, fim));
    } catch {
      /* dados tortos: sem placa confiável */
    }
    resto = resto.slice(fim);
    if (!d || !DAHUA_CODIGOS.has(m[1]) || m[2] === 'Stop') continue;
    const carro = d.TrafficCar || {};
    const veiculo = d.Vehicle || {};
    const objeto = d.Object && /plate/i.test(String(d.Object.ObjectType || '')) ? d.Object : {};
    const l = leitura(
      carro.PlateNumber || d.PlateNumber || objeto.Text,
      carro.VehicleColor || d.VehicleColor,
      carro.VehicleSign || veiculo.Text,
      veiculo.Category || carro.VehicleSize,
    );
    if (l) eventos.push(l);
  }
}

/** "<EventNotificationAlert>…<ANPR>…</ANPR></EventNotificationAlert>" */
function lerHikvision(buf) {
  const eventos = [];
  let resto = buf;
  const FIM = '</EventNotificationAlert>';
  for (;;) {
    const ate = resto.indexOf(FIM);
    if (ate < 0) {
      const ini = resto.lastIndexOf('<EventNotificationAlert');
      return { eventos, resto: ini >= 0 ? resto.slice(ini) : resto.slice(-200) };
    }
    const bloco = resto.slice(0, ate);
    resto = resto.slice(ate + FIM.length);
    const campo = (n) => (new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`, 'i').exec(bloco) || [])[1];
    if (!/anpr/i.test(String(campo('eventType') || ''))) continue;
    const l = leitura(campo('licensePlate') || campo('plateNumber'), campo('color'), undefined, campo('vehicleType'));
    if (l) eventos.push(l);
  }
}

function lerPlacas(familia, buf) {
  return familia === 'hikvision' ? lerHikvision(buf) : lerDahua(buf);
}

/** Contrato do Supervisor: assina, reabre sozinho com espera crescente e devolve a função que para. */
function escutar(device, aoEvento, opcoes = {}) {
  const familia = familiaDoFabricante(device.fabricante);
  const queda = criarAvisoDeQueda(opcoes.log || console);
  const controle = {};
  let parado = false;
  let espera = ESPERA_MIN_MS;
  let timer = null;
  const abrir = async () => {
    let vivo = false;
    let proxima = null;
    try {
      await escutarUmaVez(device, {
        caminho: CAMINHO[familia],
        ler: (buf) => lerPlacas(familia, buf),
        aoEvento: (l) => {
          if (!parado) Promise.resolve(aoEvento(l)).catch(() => {});
        },
        aoVivo: () => {
          if (vivo) return;
          vivo = true;
          espera = ESPERA_MIN_MS;
          queda.voltou(`[agente] ${device.nome}: leitura de placa voltou`);
          if (opcoes.aoConectar) opcoes.aoConectar();
        },
        controle,
      });
    } catch (err) {
      if (parado) return;
      queda.caiu(`[agente] ${device.nome}: sem leitura de placa (${(err && err.message) || err})`);
      if (err && err.acessoRecusado) proxima = ESPERA_SENHA_MS;
    }
    if (parado) return;
    timer = setTimeout(abrir, proxima || espera);
    if (timer.unref) timer.unref();
    espera = Math.min(espera * 2, ESPERA_MAX_MS);
  };
  void abrir();
  return () => {
    parado = true;
    if (timer) clearTimeout(timer);
    if (controle.fechar) controle.fechar();
  };
}

/** Só marcas cujo aviso de placa conhecemos; as outras seguem sem ouvinte. */
function atende(device) {
  return Object.prototype.hasOwnProperty.call(CAMINHO, familiaDoFabricante(device && device.fabricante));
}

/** Corpo do evento para a nuvem (`/event`). O horário é o da nuvem: o relógio da câmera costuma estar fora. */
function corpoDaPlaca(device, l, agora) {
  return {
    deviceId: device.id,
    placa: l.placa,
    event: 'recognized',
    timestamp: agora.toISOString(),
    ...(l.cor ? { veiculo_cor: l.cor } : {}),
    ...(l.marca ? { veiculo_marca: l.marca } : {}),
    ...(l.tipo ? { veiculo_tipo: l.tipo } : {}),
  };
}

module.exports = { id: 'lpr-camera', atende, corpoDaPlaca, escutar, lerPlacas };
