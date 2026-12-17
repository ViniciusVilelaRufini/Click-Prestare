import 'dart:typed_data';

import 'package:click/utils/rosto/luz_nitidez.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('fracaoNoBufferBruto', () {
    const c = (esq: 0.1, topo: 0.2, larg: 0.3, alt: 0.4);
    test('0° não muda', () {
      expect(fracaoNoBufferBruto(0, c), c);
    });
    test('90°: o topo vira a esquerda', () {
      final r = fracaoNoBufferBruto(90, c);
      expect(r.esq, closeTo(0.2, 1e-9));
      expect(r.topo, closeTo(0.6, 1e-9)); // 1 - (0,1 + 0,3)
      expect(r.larg, closeTo(0.4, 1e-9));
      expect(r.alt, closeTo(0.3, 1e-9));
    });
    test('270°', () {
      final r = fracaoNoBufferBruto(270, c);
      expect(r.esq, closeTo(0.4, 1e-9)); // 1 - (0,2 + 0,4)
      expect(r.topo, closeTo(0.1, 1e-9));
      expect(r.larg, closeTo(0.4, 1e-9));
      expect(r.alt, closeTo(0.3, 1e-9));
    });
    test('180°', () {
      final r = fracaoNoBufferBruto(180, c);
      expect(r.esq, closeTo(0.6, 1e-9));
      expect(r.topo, closeTo(0.4, 1e-9));
      expect(r.larg, closeTo(0.3, 1e-9));
      expect(r.alt, closeTo(0.4, 1e-9));
    });
  });

  group('recorteCinzaReduzido', () {
    test('plano Y: pega só a caixa e reduz para ~64 px de largura', () {
      // 640 x 480, metade esquerda 50, metade direita 200; linhas com 8
      // bytes a mais (bytesPorLinha > largura).
      const w = 640, h = 480, bpl = 648;
      final y = Uint8List(bpl * h);
      for (var lin = 0; lin < h; lin++) {
        for (var col = 0; col < w; col++) {
          y[lin * bpl + col] = col < 320 ? 50 : 200;
        }
      }
      final dir = recorteCinzaReduzido(y,
          largura: w,
          altura: h,
          bytesPorLinha: bpl,
          caixa: (esq: 0.6, topo: 0.1, larg: 0.3, alt: 0.5))!;
      expect(dir.largura, 64);
      expect(dir.altura, closeTo(240 / 3, 2));
      expect(brilhoMedio(dir.y, dir.largura, dir.altura, passo: 1), 200);

      final esq = recorteCinzaReduzido(y,
          largura: w,
          altura: h,
          bytesPorLinha: bpl,
          caixa: (esq: 0.0, topo: 0.0, larg: 0.4, alt: 0.4))!;
      expect(brilhoMedio(esq.y, esq.largura, esq.altura, passo: 1), 50);
    });

    test('BGRA: usa a luminância', () {
      const w = 100, h = 100;
      final b = Uint8List(w * h * 4);
      for (var i = 0; i < w * h; i++) {
        b[i * 4] = 0; // B
        b[i * 4 + 1] = 0; // G
        b[i * 4 + 2] = 255; // R
        b[i * 4 + 3] = 255; // A
      }
      final r = recorteCinzaReduzido(b,
          largura: w,
          altura: h,
          bytesPorLinha: w * 4,
          bytesPorPixel: 4,
          caixa: (esq: 0.2, topo: 0.2, larg: 0.5, alt: 0.5))!;
      // Vermelho puro ≈ 0,299 × 255 ≈ 76.
      expect(brilhoMedio(r.y, r.largura, r.altura, passo: 1), closeTo(76, 2));
    });

    test('caixa fora do quadro é cortada; caixa vazia dá null', () {
      final y = Uint8List(100 * 100)..fillRange(0, 10000, 90);
      final r = recorteCinzaReduzido(y,
          largura: 100,
          altura: 100,
          bytesPorLinha: 100,
          caixa: (esq: 0.8, topo: -0.2, larg: 0.5, alt: 0.5))!;
      expect(r.largura, 20);
      expect(brilhoMedio(r.y, r.largura, r.altura, passo: 1), 90);
      expect(
          recorteCinzaReduzido(y,
              largura: 100,
              altura: 100,
              bytesPorLinha: 100,
              caixa: (esq: 1.2, topo: 0, larg: 0.5, alt: 0.5)),
          isNull);
    });
  });
}
