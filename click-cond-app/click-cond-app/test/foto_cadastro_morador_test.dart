import 'package:click/utils/foto_cadastro_morador.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('fotoPessoaDe ignora photo e profile_image', () {
    expect(fotoPessoaDe({'photo': 'http://velha', 'profile_image': 'http://velha2'}), isNull);
    expect(fotoPessoaDe({'foto_pessoa': ' ', 'photo': 'x'}), isNull);
    expect(fotoPessoaDe({'foto_pessoa': 'null'}), isNull);
    expect(fotoPessoaDe({'foto_pessoa': 'http://nova'}), 'http://nova');
  });

  test('revogada: foto_pessoa vazia limpa o avatar e não reaproveita Users.photo', () async {
    final gravadas = <String>[];
    var limpou = 0;
    final r = await relerFotoAposReconhecimento(
      buscar: () async => {'foto_pessoa': '', 'photo': 'http://apagada', 'profile_image': 'http://apagada'},
      gravarAvatar: gravadas.add,
      limparAvatar: () => limpou++,
    );
    expect(r, isNull);
    expect(gravadas, isEmpty);
    expect(limpou, 1);
  });

  test('autorizada: foto_pessoa relida vira o avatar', () async {
    final gravadas = <String>[];
    var limpou = 0;
    final r = await relerFotoAposReconhecimento(
      buscar: () async => {'foto_pessoa': 'http://nova'},
      gravarAvatar: gravadas.add,
      limparAvatar: () => limpou++,
    );
    expect(r, 'http://nova');
    expect(gravadas, ['http://nova']);
    expect(limpou, 0);
  });
}
