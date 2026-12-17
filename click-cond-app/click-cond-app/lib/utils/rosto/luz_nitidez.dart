/// Brilho e nitidez de um recorte em tons de cinza (o plano Y da câmera, ou
/// a luminância calculada do BGRA). Dart puro.
library;

import 'dart:typed_data';

/// Média dos pixels (0–255), amostrando a cada [passo] linhas e colunas.
double brilhoMedio(Uint8List y, int largura, int altura, {int passo = 4}) {
  if (largura <= 0 || altura <= 0 || y.length < largura * altura) return 0;
  final p = passo < 1 ? 1 : passo;
  var soma = 0;
  var n = 0;
  for (var lin = 0; lin < altura; lin += p) {
    final base = lin * largura;
    for (var col = 0; col < largura; col += p) {
      soma += y[base + col];
      n++;
    }
  }
  return n == 0 ? 0 : soma / n;
}

/// Variância do Laplaciano (4 vizinhos) na grade de [passo] em [passo]
/// pixels — como se a imagem fosse reduzida por [passo]. Imagem lisa dá 0;
/// quanto mais borda nítida, maior.
double nitidezLaplaciano(Uint8List y, int largura, int altura,
    {int passo = 4}) {
  if (largura <= 0 || altura <= 0 || y.length < largura * altura) return 0;
  final p = passo < 1 ? 1 : passo;
  var soma = 0.0;
  var somaQuad = 0.0;
  var n = 0;
  for (var lin = p; lin + p < altura; lin += p) {
    for (var col = p; col + p < largura; col += p) {
      final i = lin * largura + col;
      final l = 4 * y[i] -
          y[i - p] -
          y[i + p] -
          y[i - p * largura] -
          y[i + p * largura];
      soma += l;
      somaQuad += l * l;
      n++;
    }
  }
  if (n == 0) return 0;
  final media = soma / n;
  final v = somaQuad / n - media * media;
  return v < 0 ? 0 : v;
}
