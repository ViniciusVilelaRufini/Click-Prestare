import 'package:click/pages/shared/prestador de servico/termino_prestador.dart';
import 'package:click/pages/shared/prestador de servico/new_prestador.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final agora = DateTime(2026, 12, 11, 21, 30);

  test('padrão é 1 ano e cabe no teto de 365 dias da API', () {
    final t = terminoRapido(OpcaoTermino.ano, agora);
    expect(t.isAfter(agora.add(const Duration(days: 363))), isTrue);
    expect(t.difference(agora).inDays < 365, isTrue);
    expect(terminoPadraoPrestador(agora), t);
  });

  test('hoje vai até 23:59 do dia', () {
    expect(terminoRapido(OpcaoTermino.hoje, agora), DateTime(2026, 12, 11, 23, 59, 59));
  });

  test('1 semana e 1 mês terminam no fim do dia', () {
    expect(terminoRapido(OpcaoTermino.semana, agora), DateTime(2026, 12, 18, 23, 59, 59));
    expect(terminoRapido(OpcaoTermino.mes, agora), DateTime(2027, 1, 11, 23, 59, 59));
  });

  test('data escolhida no calendário vira fim do dia, limitada a 365 dias', () {
    expect(fimDoDia(DateTime(2027, 3, 1)), DateTime(2027, 3, 1, 23, 59, 59));
    expect(limitarTermino(DateTime(2030, 1, 1), agora), terminoRapido(OpcaoTermino.ano, agora));
  });

  test('formata dd/MM/yyyy e lê o término da API', () {
    expect(formatarTermino(DateTime(2027, 1, 5)), '05/01/2027');
    expect(lerTermino(null), isNull);
    expect(lerTermino(''), isNull);
    expect(lerTermino('2027-01-06T02:59:59.000Z')!.toUtc(), DateTime.utc(2027, 1, 6, 2, 59, 59));
    expect(textoTerminoPrestador(null), isNull);
    expect(textoTerminoPrestador('2027-01-06T02:59:59.000Z', agora: agora), startsWith('Válido até '));
    expect(textoTerminoPrestador('2026-01-06T02:59:59.000Z', agora: agora), startsWith('Venceu em '));
  });

  test('vai para a API em ISO UTC', () {
    final t = DateTime(2027, 1, 5, 23, 59, 59);
    expect(terminoParaApi(t), t.toUtc().toIso8601String());
  });

  test('PrestadorModel manda data_hora_termino para a API', () {
    final json = PrestadorModel(nome: 'Diarista', data_hora_termino: '2027-01-06T02:59:59.000Z').toJson();
    expect(json['data_hora_termino'], '2027-01-06T02:59:59.000Z');
    expect(PrestadorModel(nome: 'X').toJson().containsKey('data_hora_termino'), isFalse);
  });
}
