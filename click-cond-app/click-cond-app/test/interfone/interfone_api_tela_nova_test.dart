import 'dart:convert';

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _json = {'content-type': 'application/json; charset=utf-8'};

const _entrada = {
  'id': 77,
  'token': 'tok',
  'wss': 'wss://voz/ws',
  'sip_uri': 'sip:entrar@voz',
  'ice': [],
};

void main() {
  late List<http.Request> pedidos;

  void responder(http.Response Function(http.Request r) fn) {
    pedidos = [];
    ApiClient.client = MockClient((r) async {
      pedidos.add(r);
      return fn(r);
    });
  }

  setUp(() => ApiClient.tokenProvider = () => 'sessao');
  tearDown(ApiClient.restaurarPadroes);

  group('ItemHistoricoInterfone (contrato 30/11, item 1)', () {
    test('lê os campos novos', () {
      final i = ItemHistoricoInterfone.fromJson({
        'id': 3,
        'tipo': 'facial_unidade',
        'inicio': '2026-11-30T15:00:00.000Z',
        'resultado': 'atendida_morador',
        'porta_aberta': true,
        'titulo': 'Carlos Souza',
        'origem': 'portaria_virtual',
        'estado_rotulo': 'Você abriu',
        'estado_tom': 'ok',
        'nao_atendida': false,
        'porta_aberta_em': '2026-11-30T15:01:00.000Z',
        'motivo': 'Visita',
        'empresa': null,
        'id_visita': 12,
        'pode_cadastrar': false,
        'duracao_s': 42,
      });
      expect(i.titulo, 'Carlos Souza');
      expect(i.origem, 'portaria_virtual');
      expect(i.estadoRotulo, 'Você abriu');
      expect(i.estadoTom, 'ok');
      expect(i.naoAtendida, isFalse);
      expect(i.portaAbertaEm, DateTime.utc(2026, 11, 30, 15, 1));
      expect(i.motivo, 'Visita');
      expect(i.empresa, isNull);
      expect(i.idVisita, 12);
      expect(i.podeCadastrar, isFalse);
      expect(i.duracaoS, 42);
    });

    test('API antiga (sem os campos): tudo nulo/false', () {
      final i = ItemHistoricoInterfone.fromJson({
        'id': 3,
        'tipo': 'unidade_portaria',
        'resultado': 'nao_atendida',
        'porta_aberta': false,
      });
      expect(i.titulo, isNull);
      expect(i.origem, isNull);
      expect(i.estadoRotulo, isNull);
      expect(i.estadoTom, isNull);
      expect(i.naoAtendida, isFalse);
      expect(i.portaAbertaEm, isNull);
      expect(i.idVisita, isNull);
      expect(i.podeCadastrar, isFalse);
      expect(i.duracaoS, isNull);
    });

    test('origem desconhecida e tom desconhecido viram null', () {
      final i = ItemHistoricoInterfone.fromJson({'id': 1, 'tipo': 'facial_unidade', 'origem': 'x', 'estado_tom': 'y'});
      expect(i.origem, isNull);
      expect(i.estadoTom, isNull);
    });
  });

  group('InterfoneApi — tela nova', () {
    test('painel lê faciais, portaria, pendentes e não atendidas', () async {
      responder((_) => http.Response(
          jsonEncode({
            'faciais': [
              {'id': 5, 'nome': 'Facial principal', 'conectado': true},
              {'id': 6, 'nome': 'Garagem', 'conectado': false},
            ],
            'portaria_online': false,
            'pendentes': [
              {
                'id_pedido': 9,
                'id_chamada': 40,
                'nome': 'Joana',
                'foto_url': 'https://f/j.jpg',
                'tipo': 'entrega',
                'empresa': 'iFood',
                'criado_em': '2026-11-30T15:00:00.000Z',
              },
            ],
            'nao_atendidas_novas': 2,
          }),
          200,
          headers: _json));
      final p = await InterfoneApi.painel(7);
      expect(pedidos.single.method, 'GET');
      expect(pedidos.single.url.path, endsWith('/interfone/painel'));
      expect(pedidos.single.url.queryParameters['id_apartamento'], '7');
      expect(p, isNotNull);
      expect(p!.faciais, hasLength(2));
      expect(p.faciais.first.nome, 'Facial principal');
      expect(p.faciais.first.conectado, isTrue);
      expect(p.portariaOnline, isFalse);
      expect(p.pendentes.single.idPedido, 9);
      expect(p.pendentes.single.idChamada, 40);
      expect(p.pendentes.single.empresa, 'iFood');
      expect(p.pendentes.single.tipo, 'entrega');
      expect(p.naoAtendidasNovas, 2);
    });

    test('painel é null em erro (API antiga: 404)', () async {
      responder((_) => http.Response('{}', 404, headers: _json));
      expect(await InterfoneApi.painel(7), isNull);
    });

    test('detalhe lê o item enriquecido e os nomes', () async {
      responder((_) => http.Response(
          jsonEncode({
            'id': 3,
            'tipo': 'facial_unidade',
            'titulo': 'Carlos',
            'foto_url': 'https://f/g.jpg',
            'atendida_por_nome': 'Ana',
            'porta_aberta_por_nome': 'Ana',
            'facial_nome': 'Portão social',
          }),
          200,
          headers: _json));
      final d = await InterfoneApi.detalhe(3, 7);
      expect(pedidos.single.url.path, endsWith('/interfone/chamadas/3/detalhe'));
      expect(pedidos.single.url.queryParameters['id_apartamento'], '7');
      expect(d!.titulo, 'Carlos');
      expect(d.fotoUrl, 'https://f/g.jpg');
      expect(d.atendidaPorNome, 'Ana');
      expect(d.portaAbertaPorNome, 'Ana');
      expect(d.facialNome, 'Portão social');
    });

    test('detalhe é null em 404', () async {
      responder((_) => http.Response('{}', 404, headers: _json));
      expect(await InterfoneApi.detalhe(3, 7), isNull);
    });

    test('marcarVisto faz POST com a unidade', () async {
      responder((_) => http.Response('{}', 200, headers: _json));
      expect(await InterfoneApi.marcarVisto(7), isTrue);
      expect(pedidos.single.method, 'POST');
      expect(pedidos.single.url.path, endsWith('/interfone/historico/visto'));
      expect(pedidos.single.url.queryParameters['id_apartamento'], '7');
    });

    test('marcarVisto sem rede não lança', () async {
      ApiClient.client = MockClient((_) async => throw Exception('rede'));
      expect(await InterfoneApi.marcarVisto(7), isFalse);
    });

    test('ligarPortao manda unidade e facial e lê DadosEntrada', () async {
      responder((_) => http.Response(jsonEncode(_entrada), 200, headers: _json));
      final r = await InterfoneApi.ligarPortaoComMotivo(7, 5);
      expect(pedidos.single.url.path, endsWith('/interfone/ligar-portao'));
      // R-versao (01/12): com a versão do interfone do aparelho (a escuta do "Ver portão" liga a partir da 4).
      expect(jsonDecode(pedidos.single.body), {'id_apartamento': 7, 'id_facial': 5, 'interfone_versao': kInterfoneVersaoApp});
      expect(r.dados!.id, 77);
    });

    test('ligarPortao com 409 facial_offline devolve o motivo', () async {
      responder((_) => http.Response(jsonEncode({'motivo': 'facial_offline'}), 409, headers: _json));
      final r = await InterfoneApi.ligarPortaoComMotivo(7, 5);
      expect(r.dados, isNull);
      expect(r.motivo, 'facial_offline');
    });
  });

  test('DadosEntrada.comVideoSendrecv marca a oferta de vídeo sendrecv', () {
    final d = DadosEntrada.fromJson(_entrada);
    expect(d.videoSendrecv, isFalse);
    final v = d.comVideoSendrecv();
    expect(v.videoSendrecv, isTrue);
    expect(v.id, 77);
    expect(v.sipUri, 'sip:entrar@voz');
  });
}
