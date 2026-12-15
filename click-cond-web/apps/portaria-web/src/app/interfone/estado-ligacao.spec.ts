import { signal } from '@angular/core';
import { textoEstadoLigacao } from './estado-ligacao';

describe('textoEstadoLigacao (cabeçalho da ligação hospedada: Liberar e Delivery)', () => {
  function fonte() {
    return {
      discando: signal(false),
      chamadaHospedada: signal<unknown>(null),
      cadastroHospedado: signal<unknown>(null),
      estado: signal<string | null>(null),
      inicioConversa: signal<number | null>(null),
    };
  }

  it('discando: "Ligando…"; tocando: "Chamando o facial…"; em conversa: o tempo', () => {
    const f = fonte();
    f.discando.set(true);
    expect(textoEstadoLigacao(f, 0)).toBe('Ligando…');
    f.discando.set(false);
    f.chamadaHospedada.set({ id: 1 });
    f.estado.set('conectando');
    expect(textoEstadoLigacao(f, 0)).toBe('Chamando o facial…');
    f.estado.set('em_chamada');
    f.inicioConversa.set(1_000);
    expect(textoEstadoLigacao(f, 1_000 + 17_000)).toBe('Em conversa · 0:17');
    expect(textoEstadoLigacao(f, 1_000 + 65_000)).toBe('Em conversa · 1:05');
  });

  it('sem a ligação: vazio; só o cadastro dela aberto: "Ligação encerrada"', () => {
    const f = fonte();
    expect(textoEstadoLigacao(f, 0)).toBe('');
    f.cadastroHospedado.set({});
    expect(textoEstadoLigacao(f, 0)).toBe('Ligação encerrada');
  });
});
