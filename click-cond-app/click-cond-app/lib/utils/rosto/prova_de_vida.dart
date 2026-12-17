/// Prova de vida simples da selfie do titular: um desafio sorteado
/// ("piscar" ou "virar") que uma foto parada não cumpre. Dart puro.
library;

import 'dart:math';

import 'package:click/utils/rosto/dica_rosto.dart';

enum Desafio { piscar, virar }

enum EstadoProva { esperandoRosto, emAndamento, cumprida, expirou }

/// Olhos com probabilidade de abertos abaixo disso contam como fechados.
const olhoFechadoMax = 0.2;

/// E acima disso, como abertos.
const olhoAbertoMin = 0.8;

/// Quanto o yaw precisa mudar (graus) em relação ao primeiro quadro.
const viradaMinGraus = 15.0;

const Map<Desafio, String> textoDesafio = {
  Desafio.piscar: 'Pisque os olhos',
  Desafio.virar: 'Vire o rosto devagar para o lado',
};

class ProvaDeVida {
  ProvaDeVida(this.desafio, {this.prazo = const Duration(seconds: 20)});

  final Desafio desafio;
  final Duration prazo;

  bool _viuFechado = false;
  double? _yawBase;
  bool _cumprida = false;

  static Desafio sortear(Random r) =>
      Desafio.values[r.nextInt(Desafio.values.length)];

  /// Alimenta um quadro (null = sem rosto) com o tempo desde o início do
  /// desafio e devolve o estado.
  EstadoProva alimentar(RostoNoQuadro? rosto, Duration desdeInicio) {
    if (_cumprida) return EstadoProva.cumprida;
    if (desdeInicio >= prazo) return EstadoProva.expirou;
    if (rosto == null) return EstadoProva.esperandoRosto;

    switch (desafio) {
      case Desafio.piscar:
        final e = rosto.olhoEsq;
        final d = rosto.olhoDir;
        if (e != null && d != null) {
          if (e < olhoFechadoMax && d < olhoFechadoMax) {
            _viuFechado = true;
          } else if (_viuFechado && e > olhoAbertoMin && d > olhoAbertoMin) {
            _cumprida = true;
          }
        }
      case Desafio.virar:
        final yaw = rosto.yaw;
        if (yaw != null) {
          final base = _yawBase;
          if (base == null) {
            _yawBase = yaw;
          } else if ((yaw - base).abs() > viradaMinGraus) {
            _cumprida = true;
          }
        }
    }
    return _cumprida ? EstadoProva.cumprida : EstadoProva.emAndamento;
  }
}
