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

/// Caixa em frações (0–1) de um quadro.
typedef CaixaFracao = ({double esq, double topo, double larg, double alt});

/// Leva uma caixa medida no quadro endireitado para o buffer bruto da
/// câmera, que precisa girar [rotacaoGraus] no sentido horário para ficar
/// em pé (a rotação que se passa ao ML Kit).
CaixaFracao fracaoNoBufferBruto(int rotacaoGraus, CaixaFracao c) {
  switch (rotacaoGraus % 360) {
    case 90:
      return (
        esq: c.topo,
        topo: 1 - (c.esq + c.larg),
        larg: c.alt,
        alt: c.larg,
      );
    case 180:
      return (
        esq: 1 - (c.esq + c.larg),
        topo: 1 - (c.topo + c.alt),
        larg: c.larg,
        alt: c.alt,
      );
    case 270:
      return (
        esq: 1 - (c.topo + c.alt),
        topo: c.esq,
        larg: c.alt,
        alt: c.larg,
      );
    default:
      return c;
  }
}

/// Recorta [caixa] (frações do buffer) de um quadro em tons de cinza e
/// reduz, por média de blocos, para no máximo [alvo] px de largura — como o
/// console, que mede no recorte do rosto desenhado com 64 px. Aceita o
/// plano Y (1 byte por pixel) ou BGRA ([bytesPorPixel] 4, usa a
/// luminância). Devolve null quando a caixa não cai dentro do quadro.
({Uint8List y, int largura, int altura})? recorteCinzaReduzido(
  Uint8List bytes, {
  required int largura,
  required int altura,
  required int bytesPorLinha,
  int bytesPorPixel = 1,
  required CaixaFracao caixa,
  int alvo = 64,
}) {
  final x0 = (caixa.esq * largura).floor().clamp(0, largura);
  final y0 = (caixa.topo * altura).floor().clamp(0, altura);
  final x1 = ((caixa.esq + caixa.larg) * largura).ceil().clamp(0, largura);
  final y1 = ((caixa.topo + caixa.alt) * altura).ceil().clamp(0, altura);
  final cw = x1 - x0;
  final ch = y1 - y0;
  if (cw < 2 || ch < 2) return null;
  if (bytes.length < (y1 - 1) * bytesPorLinha + x1 * bytesPorPixel) {
    return null;
  }

  final ow = cw < alvo ? cw : alvo;
  final fator = cw / ow;
  final oh = (ch / fator).round().clamp(1, ch);
  // Dentro de cada bloco, até ~4 × 4 amostras: basta para a média e não
  // pesa no quadro de 720p.
  final saltoBloco = (fator / 4).floor().clamp(1, 1 << 20);

  int lum(int lin, int col) {
    final i = lin * bytesPorLinha + col * bytesPorPixel;
    if (bytesPorPixel == 1) return bytes[i];
    // BGRA → luminância (0,114 B + 0,587 G + 0,299 R), em inteiros.
    return (29 * bytes[i] + 150 * bytes[i + 1] + 77 * bytes[i + 2]) >> 8;
  }

  final saida = Uint8List(ow * oh);
  for (var oy = 0; oy < oh; oy++) {
    final ya = y0 + (oy * fator).floor();
    var yb = y0 + ((oy + 1) * fator).floor();
    if (yb > y1) yb = y1;
    if (yb <= ya) yb = ya + 1;
    for (var ox = 0; ox < ow; ox++) {
      final xa = x0 + (ox * fator).floor();
      var xb = x0 + ((ox + 1) * fator).floor();
      if (xb > x1) xb = x1;
      if (xb <= xa) xb = xa + 1;
      var soma = 0;
      var n = 0;
      for (var lin = ya; lin < yb; lin += saltoBloco) {
        for (var col = xa; col < xb; col += saltoBloco) {
          soma += lum(lin, col);
          n++;
        }
      }
      saida[oy * ow + ox] = n == 0 ? 0 : (soma / n).round();
    }
  }
  return (y: saida, largura: ow, altura: oh);
}
