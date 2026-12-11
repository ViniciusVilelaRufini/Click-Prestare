import 'package:click/services/plantao/alarme_nativo.dart';
import 'package:click/services/plantao/prontidao_alarme.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Android pronto: tudo liberado, sem faltas', () {
    final p = prontidaoAndroid(const EstadoAlarmeAndroid(notificacoes: true, telaCheia: true, canal: true));
    expect(p.pronto, isTrue);
    expect(p.faltas, isEmpty);
    expect(p.observacoes, contains(textoSilencioTotalAndroid));
  });

  test('Android: diz o que falta (tela cheia, canal, notificações)', () {
    final p = prontidaoAndroid(const EstadoAlarmeAndroid(notificacoes: false, telaCheia: false, canal: false));
    expect(p.pronto, isFalse);
    expect(p.faltas, [textoFaltaNotificacoes, textoFaltaTelaCheia, textoFaltaCanal]);
  });

  test('iPhone: Time Sensitive desligado não está pronto', () {
    expect(prontidaoIos(autorizado: true, timeSensitiveDesligado: false).pronto, isTrue);
    final p = prontidaoIos(autorizado: true, timeSensitiveDesligado: true);
    expect(p.pronto, isFalse);
    expect(p.faltas, [textoFaltaTimeSensitive]);
    expect(p.observacoes, [textoChaveSilencioIos]);
    expect(prontidaoIos(autorizado: false, timeSensitiveDesligado: false).faltas, [textoFaltaNotificacoes]);
  });
}
