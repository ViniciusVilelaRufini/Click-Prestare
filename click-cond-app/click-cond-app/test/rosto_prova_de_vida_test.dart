import 'dart:math';

import 'package:click/utils/rosto/dica_rosto.dart';
import 'package:click/utils/rosto/prova_de_vida.dart';
import 'package:flutter_test/flutter_test.dart';

RostoNoQuadro r({double? olhos = 0.9, double? yaw = 0}) => RostoNoQuadro(
    esq: 0.3,
    topo: 0.25,
    larg: 0.4,
    alt: 0.45,
    yaw: yaw,
    pitch: 0,
    olhoEsq: olhos,
    olhoDir: olhos);

Duration ms(int v) => Duration(milliseconds: v);

void main() {
  test('textos dos desafios', () {
    expect(textoDesafio[Desafio.piscar], 'Pisque os olhos');
    expect(textoDesafio[Desafio.virar], 'Vire o rosto devagar para o lado');
  });

  test('piscar: fechado depois aberto cumpre; só aberto não', () {
    final p = ProvaDeVida(Desafio.piscar);
    expect(p.alimentar(r(olhos: 0.9), ms(0)), EstadoProva.emAndamento);
    expect(p.alimentar(r(olhos: 0.1), ms(300)), EstadoProva.emAndamento);
    expect(p.alimentar(r(olhos: 0.95), ms(600)), EstadoProva.cumprida);

    final soAberto = ProvaDeVida(Desafio.piscar);
    for (var i = 0; i < 10; i++) {
      expect(soAberto.alimentar(r(olhos: 0.95), ms(i * 100)),
          EstadoProva.emAndamento);
    }
  });

  test('piscar: um olho só fechado não conta; olho desconhecido não conta', () {
    final p = ProvaDeVida(Desafio.piscar);
    p.alimentar(
        const RostoNoQuadro(
            esq: 0.3,
            topo: 0.25,
            larg: 0.4,
            alt: 0.45,
            olhoEsq: 0.1,
            olhoDir: 0.9),
        ms(0));
    expect(p.alimentar(r(olhos: 0.95), ms(100)), EstadoProva.emAndamento);
    expect(p.alimentar(r(olhos: null), ms(200)), EstadoProva.emAndamento);
    expect(p.alimentar(r(olhos: 0.95), ms(300)), EstadoProva.emAndamento);
  });

  test('virar: 10° não cumpre, 16° cumpre', () {
    final p = ProvaDeVida(Desafio.virar);
    expect(p.alimentar(r(yaw: 2), ms(0)), EstadoProva.emAndamento);
    expect(p.alimentar(r(yaw: 12), ms(200)), EstadoProva.emAndamento);
    expect(p.alimentar(r(yaw: -8), ms(400)), EstadoProva.emAndamento);
    expect(p.alimentar(r(yaw: 18), ms(600)), EstadoProva.cumprida);

    final esq = ProvaDeVida(Desafio.virar);
    esq.alimentar(r(yaw: 0), ms(0));
    expect(esq.alimentar(r(yaw: -16), ms(100)), EstadoProva.cumprida);
  });

  test('virar: base é o primeiro quadro com rosto, mesmo depois de sem rosto',
      () {
    final p = ProvaDeVida(Desafio.virar);
    expect(p.alimentar(null, ms(0)), EstadoProva.esperandoRosto);
    expect(p.alimentar(r(yaw: 20), ms(100)), EstadoProva.emAndamento);
    expect(p.alimentar(r(yaw: 30), ms(200)), EstadoProva.emAndamento);
    expect(p.alimentar(r(yaw: 36), ms(300)), EstadoProva.cumprida);
  });

  test('sem rosto → esperandoRosto; 20 s sem cumprir → expirou', () {
    final p = ProvaDeVida(Desafio.piscar);
    expect(p.alimentar(null, ms(0)), EstadoProva.esperandoRosto);
    expect(p.alimentar(r(), ms(1000)), EstadoProva.emAndamento);
    expect(p.alimentar(r(), const Duration(seconds: 20)), EstadoProva.expirou);
    expect(p.alimentar(null, const Duration(seconds: 21)), EstadoProva.expirou);

    final semRosto = ProvaDeVida(Desafio.virar);
    expect(semRosto.alimentar(null, const Duration(seconds: 25)),
        EstadoProva.expirou);
  });

  test('prazo configurável', () {
    final p = ProvaDeVida(Desafio.piscar, prazo: const Duration(seconds: 2));
    expect(p.alimentar(r(), ms(1999)), EstadoProva.emAndamento);
    expect(p.alimentar(r(), ms(2000)), EstadoProva.expirou);
  });

  test('uma vez cumprida, fica cumprida (até depois do prazo)', () {
    final p = ProvaDeVida(Desafio.virar);
    p.alimentar(r(yaw: 0), ms(0));
    expect(p.alimentar(r(yaw: 20), ms(100)), EstadoProva.cumprida);
    expect(p.alimentar(null, ms(200)), EstadoProva.cumprida);
    expect(p.alimentar(r(yaw: 0), const Duration(seconds: 30)),
        EstadoProva.cumprida);
  });

  test(
      'sortear usa o Random dado (Random(1) e Random(2) dão desafios definidos)',
      () {
    expect(ProvaDeVida.sortear(Random(1)), Desafio.piscar);
    expect(ProvaDeVida.sortear(Random(2)), Desafio.virar);
  });
}
