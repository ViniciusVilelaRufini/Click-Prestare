import 'dart:typed_data';

import 'package:click/utils/rosto/luz_nitidez.dart';
import 'package:flutter_test/flutter_test.dart';

Uint8List tabuleiro(int largura, int altura) {
  final y = Uint8List(largura * altura);
  for (var lin = 0; lin < altura; lin++) {
    for (var col = 0; col < largura; col++) {
      y[lin * largura + col] = ((lin ~/ 4) + (col ~/ 4)).isEven ? 0 : 255;
    }
  }
  return y;
}

void main() {
  test('brilho e nitidez', () {
    expect(
        brilhoMedio(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64), 100);
    expect(
        nitidezLaplaciano(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64),
        0);
    expect(nitidezLaplaciano(tabuleiro(64, 64), 64, 64), greaterThan(40));
  });

  test('brilho médio de metade preta e metade branca fica no meio', () {
    final y = Uint8List(64 * 64);
    y.fillRange(0, 64 * 32, 0);
    y.fillRange(64 * 32, 64 * 64, 200);
    expect(brilhoMedio(y, 64, 64), closeTo(100, 1));
  });

  test('imagem vazia ou pequena não quebra', () {
    expect(brilhoMedio(Uint8List(0), 0, 0), 0);
    expect(nitidezLaplaciano(Uint8List(4), 2, 2), 0);
  });
}
