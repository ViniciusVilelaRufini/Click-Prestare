import 'package:click/utils/rosto/dica_rosto.dart';
import 'package:flutter_test/flutter_test.dart';

RostoNoQuadro r({
  double esq = 0.3,
  double topo = 0.25,
  double larg = 0.4,
  double alt = 0.45,
  double? yaw = 0,
  double? pitch = 0,
}) =>
    RostoNoQuadro(
        esq: esq, topo: topo, larg: larg, alt: alt, yaw: yaw, pitch: pitch);

QuadroRosto q(List<RostoNoQuadro> rostos,
        {double? brilho = 120, double? nitidez = 100}) =>
    QuadroRosto(rostos: rostos, brilho: brilho, nitidez: nitidez);

void main() {
  test('ordem das dicas', () {
    expect(
        dicaDoQuadro(const QuadroRosto(rostos: [], brilho: 120, nitidez: 100)),
        DicaRosto.semRosto);
    expect(dicaDoQuadro(q([r(larg: 0.2)])), DicaRosto.chegueMaisPerto);
    expect(dicaDoQuadro(q([r(esq: 0.6)])), DicaRosto.centralize);
    expect(dicaDoQuadro(q([r(yaw: 30)])), DicaRosto.olheParaCamera);
    expect(dicaDoQuadro(q([r()], brilho: 50)), DicaRosto.faltaLuz);
    expect(dicaDoQuadro(q([r()], nitidez: 10)), DicaRosto.tremida);
    expect(dicaDoQuadro(q([r()])), DicaRosto.boa);
    expect(
        dicaDoQuadro(q([r(larg: 0.2)], brilho: 30)), DicaRosto.chegueMaisPerto);
  });

  test('mais de um: outro rosto com área ≥ 0,02 conta; menor não', () {
    expect(dicaDoQuadro(q([r(), r(esq: 0, larg: 0.2, alt: 0.2)])),
        DicaRosto.maisDeUm);
    expect(
        dicaDoQuadro(q([r(), r(esq: 0, larg: 0.1, alt: 0.1)])), DicaRosto.boa);
    // O principal é o maior, mesmo listado depois.
    expect(
        dicaDoQuadro(q([r(esq: 0, larg: 0.1, alt: 0.1), r()])), DicaRosto.boa);
  });

  test('pose: |yaw| e |pitch| acima de 20° pedem olhar para a câmera', () {
    expect(dicaDoQuadro(q([r(yaw: -25)])), DicaRosto.olheParaCamera);
    expect(dicaDoQuadro(q([r(pitch: 21)])), DicaRosto.olheParaCamera);
    expect(dicaDoQuadro(q([r(pitch: -21)])), DicaRosto.olheParaCamera);
    expect(dicaDoQuadro(q([r(yaw: 19, pitch: -19)])), DicaRosto.boa);
    expect(dicaDoQuadro(q([r(yaw: null, pitch: null)])), DicaRosto.boa);
  });

  test('centro vertical fora da faixa pede centralizar', () {
    expect(dicaDoQuadro(q([r(topo: 0.6)])), DicaRosto.centralize);
    expect(dicaDoQuadro(q([r(topo: -0.1)])), DicaRosto.centralize);
  });

  test('brilho e nitidez nulos não geram dica', () {
    expect(dicaDoQuadro(q([r()], brilho: null, nitidez: null)), DicaRosto.boa);
  });

  test('textos iguais aos do console', () {
    expect(textoDica[DicaRosto.faltaLuz], 'Falta luz');
    expect(textoDica, {
      DicaRosto.semRosto: 'Não achei um rosto',
      DicaRosto.maisDeUm: 'Só uma pessoa na foto',
      DicaRosto.chegueMaisPerto: 'Chegue mais perto',
      DicaRosto.centralize: 'Centralize o rosto',
      DicaRosto.olheParaCamera: 'Olhe para a câmera',
      DicaRosto.faltaLuz: 'Falta luz',
      DicaRosto.tremida: 'Fique parado: imagem tremida',
      DicaRosto.boa: 'Foto boa',
    });
    expect(textoConfirmarFoto,
        'A foto pode não funcionar no facial. Usar mesmo assim?');
  });
}
