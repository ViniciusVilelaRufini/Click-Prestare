// 14/12 (spec 2026-12-14-assumir-pedido-ia-ao-vivo): API da tela ao vivo do pedido da portaria virtual.
import 'dart:convert';

import 'package:click/services/interfone/interfone_api.dart';
import 'package:click/utils/api_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Map<String, dynamic> _pedido() => {
      'id': 40,
      'estado': 'pendente',
      'nome_falado': 'Rodrigo',
      'motivo': 'Entrega',
      'tipo': 'entrega',
      'mensagem': null,
      'respondido_por_nome': null,
      'respondido_em': null,
      'portao_aberto': false,
    };

void main() {
  late List<String> chamadas;
  tearDown(ApiClient.restaurarPadroes);

  void responder(int status, Object corpo) {
    chamadas = [];
    ApiClient.tokenProvider = () => 'sessao';
    ApiClient.client = MockClient((r) async {
      chamadas.add('${r.method} ${r.url.path}');
      return http.Response(jsonEncode(corpo), status);
    });
  }

  test('observarPedido com a IA na linha: entrada de observador e o pedido', () async {
    responder(200, {
      'ao_vivo': true,
      'entrada': {
        'id': 77,
        'token': 'tok',
        'wss': 'wss://voz/ws',
        'sip_uri': 'sip:entrar@voz',
        'ice': [
          {'urls': ['turn:voz:3478?transport=tcp'], 'username': 'u', 'credential': 'c'}
        ],
      },
      'pedido': _pedido(),
    });
    final o = await InterfoneApi.observarPedido(40);
    expect(chamadas, ['POST /api/interfone/pedidos/40/observar']);
    expect(o.aoVivo, isTrue);
    expect(o.entrada!.id, 77);
    expect(o.entrada!.token, 'tok');
    expect(o.entrada!.ice.single.urls, ['turn:voz:3478?transport=tcp']);
    expect(o.pedido.nome, 'Rodrigo');
  });

  test('observarPedido sem a IA na linha: só o pedido', () async {
    responder(200, {'ao_vivo': false, 'pedido': _pedido()});
    final o = await InterfoneApi.observarPedido(40);
    expect(o.aoVivo, isFalse);
    expect(o.entrada, isNull);
    expect(o.pedido.pendente, isTrue);
  });

  test('observarPedido com ao_vivo sem entrada válida vira sem vídeo', () async {
    responder(200, {'ao_vivo': true, 'pedido': _pedido()});
    expect((await InterfoneApi.observarPedido(40)).aoVivo, isFalse);
  });

  test('observarPedido: 409/403 lançam PedidoPortaoErro com o motivo', () async {
    responder(409, {'motivo': 'pedido_respondido'});
    await expectLater(
      InterfoneApi.observarPedido(40),
      throwsA(isA<PedidoPortaoErro>().having((e) => e.status, 'status', 409).having((e) => e.motivo, 'motivo', 'pedido_respondido')),
    );
  });

  test('assumirPedido: POST e o pedido; 409 pedido_assumido lança com o motivo', () async {
    responder(200, _pedido());
    expect((await InterfoneApi.assumirPedido(40)).id, 40);
    expect(chamadas, ['POST /api/interfone/pedidos/40/assumir']);
    responder(409, {'motivo': 'pedido_assumido'});
    await expectLater(
      InterfoneApi.assumirPedido(40),
      throwsA(isA<PedidoPortaoErro>().having((e) => e.motivo, 'motivo', 'pedido_assumido')),
    );
  });
}
