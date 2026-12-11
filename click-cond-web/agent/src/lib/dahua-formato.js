'use strict';

const { formatarHoraSP, isoComOffsetSP } = require('./relogio-sp');

// N2: hora de parede de Brasília, não do fuso do Windows (ver lib/relogio-sp.js).
function formatDahuaTime(date) {
  return formatarHoraSP(date);
}

function parseDahuaINI(text) {
  const lines = text.split(/\r?\n/);
  const records = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split('=');
    if (parts.length < 2) continue;
    const key = parts[0].trim();
    const value = parts.slice(1).join('=').trim();
    const match = key.match(/^records\[(\d+)\]\.(.+)$/);
    if (match) {
      const idx = parseInt(match[1], 10);
      const field = match[2];
      if (!records[idx]) {
        records[idx] = {};
      }
      records[idx][field] = value;
    }
  }
  return records.filter(Boolean);
}

/** CreateTime do aparelho (epoch unix, string) → ISO. Se o relógio estiver
 *  zerado (aparelho sem NTP volta a 2000 ao perder energia), usa agora. */
function dahuaEpochToISO(createTime) {
  const sec = parseInt(createTime, 10);
  if (!sec || sec < 1577836800 /* 2020-01-01 */) return new Date().toISOString();
  return new Date(sec * 1000).toISOString();
}

/**
 * ISO 8601 com offset explícito ("2026-08-17T11:30:00-03:00"), formato que o
 * ISAPI exige em startTime/endTime — firmwares recusam o sufixo "Z".
 */
function hikIsoComOffset(date) {
  return isoComOffsetSP(date);
}

module.exports = { formatDahuaTime, parseDahuaINI, dahuaEpochToISO, hikIsoComOffset };
