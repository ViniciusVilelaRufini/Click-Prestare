import 'dart:convert';

import 'package:click/services/plantao/alarme_plantao_api.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _json = {'content-type': 'application/json; charset=utf-8'};

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late List<http.Request> pedidos;

  void responder(int status, Object? corpo) {
    ApiClient.client = MockClient((r) async {
      pedidos.add(r);
      return http.Response(corpo == null ? '' : jsonEncode(corpo), status, headers: _json);
    });
  }

  setUp(() {
    pedidos = [];
    ApiClient.tokenProvider = () => 'sessao';
  });
  tearDown(ApiClient.restaurarPadroes);

  test('versão do alarme que este app registra é 1', () {
    expect(kAlarmeVersaoApp, 1);
  });

  group('deveFecharAlarme', () {
    test('só "tocando" mantém a tela', () {
      expect(deveFecharAlarme('tocando'), isFalse);
      expect(deveFecharAlarme('ciente'), isTrue);
      expect(deveFecharAlarme('encerrado'), isTrue);
      expect(deveFecharAlarme(''), isTrue);
    });
  });

  test('detalhe lê a resposta da rota GET /plantao/alarmes/:id', () async {
    responder(200, {
      'id': 12,
      'motivo': 'alarme',
      'titulo': 'Pânico acionado',
      'corpo': 'Portão 1',
      'condominio': 'Res. Boa Vista',
      'criado_em': '2026-12-11T06:02:11Z',
      'estado': 'tocando',
      'ciente_nome': null,
      'sou_alvo_agora': true,
      'repeticoes': 2,
    });
    final d = await AlarmePlantaoApi.detalhe(12);
    expect(pedidos.single.url.path, '/api/plantao/alarmes/12');
    expect(d!.id, 12);
    expect(d.motivo, 'alarme');
    expect(d.titulo, 'Pânico acionado');
    expect(d.condominio, 'Res. Boa Vista');
    expect(d.criadoEm, DateTime.utc(2026, 12, 11, 6, 2, 11));
    expect(d.estado, 'tocando');
    expect(d.souAlvoAgora, isTrue);
    expect(d.repeticoes, 2);
  });

  test('detalhe com erro devolve null', () async {
    responder(500, {'message': 'x'});
    expect(await AlarmePlantaoApi.detalhe(12), isNull);
  });

  group('ciente', () {
    test('200 → ok, POST na rota certa', () async {
      responder(200, {'estado': 'ciente'});
      final r = await AlarmePlantaoApi.ciente(5);
      expect(r.tipo, TipoResultadoAlarme.ok);
      expect(pedidos.single.method, 'POST');
      expect(pedidos.single.url.path, '/api/plantao/alarmes/5/ciente');
    });

    test('409 ja_ciente traz o nome de quem assumiu (também dentro de message)', () async {
      responder(409, {'motivo': 'ja_ciente', 'ciente_nome': 'Carlos'});
      var r = await AlarmePlantaoApi.ciente(5);
      expect(r.tipo, TipoResultadoAlarme.jaCiente);
      expect(r.cienteNome, 'Carlos');

      responder(409, {
        'message': {'motivo': 'ja_ciente', 'ciente_nome': 'Bia'},
      });
      r = await AlarmePlantaoApi.ciente(5);
      expect(r.cienteNome, 'Bia');
    });

    test('410 → encerrado; 401 → sem sessão; 403 → proibido; rede → falha', () async {
      responder(410, {'motivo': 'encerrado'});
      expect((await AlarmePlantaoApi.ciente(5)).tipo, TipoResultadoAlarme.encerrado);
      responder(401, {'message': 'Unauthorized'});
      expect((await AlarmePlantaoApi.ciente(5)).tipo, TipoResultadoAlarme.semSessao);
      responder(403, {'message': 'Forbidden'});
      expect((await AlarmePlantaoApi.ciente(5)).tipo, TipoResultadoAlarme.proibido);
      ApiClient.client = MockClient((_) async => throw Exception('sem rede'));
      expect((await AlarmePlantaoApi.ciente(5)).tipo, TipoResultadoAlarme.falha);
    });

    test('401 não derruba a sessão do app (o alarme fica na tela)', () async {
      responder(401, {'message': 'Unauthorized'});
      await AlarmePlantaoApi.ciente(5);
      // Com o tratamento padrão o ApiClient apagaria a sessão e iria ao login.
      expect(ApiClient.tokenProvider(), 'sessao');
    });
  });

  test('não posso: 200 ok; 409 sem ja_ciente → não é a vez', () async {
    responder(200, {});
    expect((await AlarmePlantaoApi.naoPosso(5)).tipo, TipoResultadoAlarme.ok);
    expect(pedidos.last.url.path, '/api/plantao/alarmes/5/nao-posso');
    responder(409, {'motivo': 'nao_e_a_vez'});
    expect((await AlarmePlantaoApi.naoPosso(5)).tipo, TipoResultadoAlarme.naoEAVez);
  });

  test('textos das respostas', () {
    expect(textoDoResultado(const ResultadoAlarme(TipoResultadoAlarme.jaCiente, cienteNome: 'Carlos')),
        'Carlos já está cuidando');
    expect(textoDoResultado(const ResultadoAlarme(TipoResultadoAlarme.jaCiente)), 'Outro responsável já está cuidando');
    expect(textoDoResultado(const ResultadoAlarme(TipoResultadoAlarme.encerrado)), 'Alarme encerrado');
    expect(textoDoResultado(const ResultadoAlarme(TipoResultadoAlarme.semSessao)), 'Entre no app para confirmar');
  });

  test('teste: 200 traz o id; 429 teto; 403 não responsável', () async {
    responder(201, {'ok': true, 'id': 77});
    var r = await AlarmePlantaoApi.teste();
    expect(r.tipo, TipoResultadoAlarme.ok);
    expect(r.id, 77);
    expect(pedidos.last.url.path, '/api/plantao/alarmes/teste');
    responder(429, {'motivo': 'teto'});
    expect((await AlarmePlantaoApi.teste()).tipo, TipoResultadoAlarme.teto);
    responder(403, {'motivo': 'nao_responsavel'});
    expect((await AlarmePlantaoApi.teste()).tipo, TipoResultadoAlarme.proibido);
  });

  test('meu-plantao: lê responsavel/alarmes; erro → null', () async {
    responder(200, {'responsavel': true, 'alarmes': true});
    final m = await AlarmePlantaoApi.meuPlantao();
    expect(pedidos.last.url.path, '/api/plantao/meu-plantao');
    expect(m!.responsavel, isTrue);
    expect(m.alarmes, isTrue);
    responder(404, {'message': 'Cannot GET'});
    expect(await AlarmePlantaoApi.meuPlantao(), isNull);
  });
}
