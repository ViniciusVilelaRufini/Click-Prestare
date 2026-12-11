import 'package:click/pages/singleton.dart';
import 'package:click/services/firebase_service.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// F12: o card ao vivo do iPhone guarda a própria cópia da sessão no
/// keychain. Depois da troca de senha a API recusa o JWT antigo (401) e os
/// botões do card paravam: a cópia precisa receber o token novo.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  final original = FirebaseService.instance.definirSessaoCard;
  final obterOriginal = FirebaseService.instance.obterTokenFcm;

  setUp(() async {
    await ensureStorageReady();
    storageMorador({'token': 'velho', 'user': {'id': 1, 'nome': 'Ana'}});
  });

  tearDown(() async {
    FirebaseService.instance.definirSessaoCard = original;
    FirebaseService.instance.obterTokenFcm = obterOriginal;
    await storageLogout();
    Singleton.instance.reset();
  });

  test('trocar a senha entrega o token novo ao card do iPhone', () async {
    final entregues = <String>[];
    FirebaseService.instance.definirSessaoCard = (jwt, base) async => entregues.add(jwt);

    atualizarTokenSessao({'token': 'novo'});
    await Future<void>.delayed(Duration.zero);

    expect(getToken(), 'novo');
    expect(entregues, ['novo']);
  });

  // Regressão 11/12 (I1): a troca de senha apaga aparelhos no servidor; o
  // app registra o token de push de novo na hora, sem esperar reabrir.
  test('trocar a senha registra de novo o token de push', () async {
    var pedidos = 0;
    FirebaseService.instance.definirSessaoCard = (jwt, base) async {};
    FirebaseService.instance.obterTokenFcm = () async {
      pedidos++;
      return null; // sem token: não chega a chamar a API
    };

    atualizarTokenSessao({'token': 'novo'});
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(pedidos, 1);
  });

  test('tokenDoAparelho devolve o token, ou null quando o Firebase falha', () async {
    FirebaseService.instance.obterTokenFcm = () async => ' tok ';
    expect(await FirebaseService.instance.tokenDoAparelho(), 'tok');
    FirebaseService.instance.obterTokenFcm = () async => throw Exception('sem play');
    expect(await FirebaseService.instance.tokenDoAparelho(), isNull);
  });

  test('resposta sem token não mexe na sessão do card', () async {
    final entregues = <String>[];
    FirebaseService.instance.definirSessaoCard = (jwt, base) async => entregues.add(jwt);

    atualizarTokenSessao({'message': 'ok'});
    await Future<void>.delayed(Duration.zero);

    expect(getToken(), 'velho');
    expect(entregues, isEmpty);
  });

  test('falha da ponte com o Swift não lança', () async {
    FirebaseService.instance.definirSessaoCard = (_, __) async => throw Exception('canal fechado');
    await FirebaseService.instance.atualizarSessaoDoCard('novo');
  });
}
