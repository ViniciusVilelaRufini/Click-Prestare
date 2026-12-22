const DATA_URL = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

/** Bytes de uma foto JPEG em data URL até `max`; null para qualquer outra coisa. */
export function jpegDaDataUrl(foto: unknown, max: number): Buffer | null {
  if (typeof foto !== 'string' || foto.length > max * 1.4) return null;
  const m = DATA_URL.exec(foto);
  const b = m && Buffer.from(m[1], 'base64');
  return b && b.length <= max && b[0] === 0xff && b[1] === 0xd8 ? b : null;
}
