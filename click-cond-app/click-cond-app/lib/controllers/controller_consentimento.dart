import 'dart:convert';
import 'package:click/utils/api_config.dart';
import 'package:click/utils/api_client.dart';

/// Consentimento LGPD do titular.
///
/// O estado vive no SERVIDOR, não no aparelho: é prova de consentimento e
/// precisa sobreviver a reinstalar o app e trocar de celular.

/// O que falta aceitar. Chamado no login e no bootstrap.
apiConsentimentoPendente() async {
  var url = ApiConfig.buildUri('/consentimentos/pendentes');
  try {
    var response = await ApiClient.get(url);
    if (response.statusCode == 200) {
      final body = jsonDecode(response.body);
      return body is Map ? body : null;
    }
    return null;
  } catch (e) {
    // Sem resposta do servidor, NÃO bloqueia o app: deixar o morador preso
    // numa tela de aceite por causa de rede instável é pior que perguntar de
    // novo na próxima abertura.
    return null;
  }
}

apiRegistrarConsentimento({required bool privacidade, required bool biometria}) async {
  var url = ApiConfig.buildUri('/consentimentos');
  try {
    var response = await ApiClient.post(
      url,
      body: jsonEncode({ "privacidade": privacidade, "biometria": biometria }),
    );
    return response.statusCode == 200;
  } catch (e) {
    return false;
  }
}

/// Situação da biometria do titular, para a tela "Reconhecimento facial":
/// `{respondida, aceita}` de `/consentimentos/pendentes`. Sem resposta do
/// servidor devolve null (a tela mostra "Tentar de novo").
Future<Map?> apiSituacaoBiometria() async {
  var url = ApiConfig.buildUri('/consentimentos/pendentes');
  try {
    var response = await ApiClient.get(url);
    if (response.statusCode != 200) return null;
    final body = jsonDecode(response.body);
    final biometria = body is Map ? body['biometria'] : null;
    return biometria is Map ? biometria : null;
  } catch (e) {
    return null;
  }
}

/// O titular autoriza (`true`) ou revoga (`false`) só a biometria, a qualquer
/// momento, sem mexer no aceite de privacidade. Revogar tira o rosto dos
/// faciais e apaga a foto do reconhecimento no servidor.
Future<bool> apiResponderBiometria(bool aceito) async {
  var url = ApiConfig.buildUri('/consentimentos/biometria');
  try {
    var response = await ApiClient.post(url, body: jsonEncode({"aceito": aceito}));
    return response.statusCode == 200;
  } catch (e) {
    return false;
  }
}
