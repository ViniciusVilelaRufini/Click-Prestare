export type EstadoCamera = 'desligada' | 'conectando' | 'ao_vivo' | 'sem_sinal';

export const ROTULO_ESTADO: Record<EstadoCamera, string> = {
  desligada: 'Desligada',
  conectando: 'Conectando',
  ao_vivo: 'Ao vivo',
  sem_sinal: 'Sem sinal',
};
