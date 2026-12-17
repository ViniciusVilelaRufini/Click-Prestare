import 'dart:async';
import 'dart:convert';

import 'package:click/controllers/controller_documento.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  setUp(() {
    Singleton.instance.id_condominio = 22;
    ApiClient.tokenProvider = () => 'Bearer t';
  });
  tearDown(ApiClient.restaurarPadroes);

  test('apiLerDocumento: manda imagem e id_apartamento; 429 vira a mensagem do limite', () async {
    ApiClient.client = MockClient((req) async {
      expect(req.method, 'POST');
      expect(jsonDecode(req.body), {'imagem': 'data:image/jpeg;base64,AA', 'id_apartamento': 12});
      expect(req.url.path, endsWith('/condominios/22/documento/ler'));
      return http.Response('{"message":"x"}', 429);
    });
    final r = await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '12');
    expect(r.leitura, isNull);
    expect(r.erro, 'Limite diário de leituras atingido. Preencha à mão.');
  });

  test('200 devolve a leitura', () async {
    ApiClient.client = MockClient((req) async => http.Response(
          jsonEncode({
            'leitura': {'tipo': 'cin', 'nome': 'Lia Souza', 'cpf': '52998224725', 'nascimento': '2015-03-10', 'rg': null, 'orgao_emissor': null},
            'confianca': {'nome': 'alta'},
          }),
          200,
          headers: {'content-type': 'application/json; charset=utf-8'},
        ));
    final r = await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '12');
    expect(r.erro, isNull);
    expect(r.leitura!.nome, 'Lia Souza');
    expect(r.leitura!.cpf, '52998224725');
  });

  test('403, 500, 503, corpo inválido e falha de rede viram o erro genérico', () async {
    for (final resposta in [
      http.Response('{"message":"Leitura de documento só no cadastro de dependente da sua unidade."}', 403),
      http.Response('{}', 500),
      http.Response('{"message":"Leitura de documento indisponível"}', 503),
      http.Response('<html>', 200),
    ]) {
      ApiClient.client = MockClient((_) async => resposta);
      final r = await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '12');
      expect(r.leitura, isNull);
      expect(r.erro, 'Não deu para ler o documento. Preencha à mão.');
    }
    ApiClient.client = MockClient((_) async => throw TimeoutException('x'));
    final r = await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '12');
    expect(r.erro, 'Não deu para ler o documento. Preencha à mão.');
  });

  test('id_apto que não é número vai como null (a API recusa)', () async {
    ApiClient.client = MockClient((req) async {
      expect((jsonDecode(req.body) as Map)['id_apartamento'], isNull);
      return http.Response('{}', 403);
    });
    await apiLerDocumento(imagemDataUrl: 'data:image/jpeg;base64,AA', idApto: '');
  });
}
