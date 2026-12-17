import 'package:click/pages/shared/morador/new_morador.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('toJson só leva prova_vida quando definido', () {
    expect(MoradorModel(nome: 'A').toJson().containsKey('prova_vida'), isFalse);
    expect(
        MoradorModel(nome: 'A', provaVida: 'sem_prova').toJson()['prova_vida'],
        'sem_prova');
    expect(MoradorModel(nome: 'A', provaVida: 'feita').toJson()['prova_vida'],
        'feita');
  });
}
