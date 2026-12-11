import 'dart:convert';
import 'package:click/services/firebase_service.dart';
import 'package:http/http.dart' as http;
import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/foundation.dart';
import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_config.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/local_storage.dart';
import 'package:click/utils/troca_email.dart';

final _kTimeout = ApiConfig.timeout;

Uri _buildUri(String path, [Map<String, String>? params]) =>
    ApiConfig.buildUri(path, params);

apiSaveApto(String route, String nameObj, dynamic obj, bool isEdit) async {
  final endUri = isEdit ? 'update' : 'insert';
  final url = _buildUri('/$route/$endUri');
  final body = json.encode({
    "id_condominio": Singleton.instance.id_condominio.toString(),
    nameObj: obj,
  });
  try {
    final response = await ApiClient.post(url, body: body)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      return jsonDecode(response.body) as Map<String, dynamic>;
    }
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    throw parsed["message"] ?? "Houve um erro, tente novamente!";
  } catch (e) {
    rethrow;
  }
}

// Cadastro de familiar (tipo "Membro") feito pelo próprio morador proprietário.
// Retorna "" em caso de sucesso, ou a mensagem de erro do backend.
apiSaveFamiliar(dynamic morador) async {
  final url = _buildUri('/moradores/insert-familiar');
  final body = json.encode({
    "id_condominio": Singleton.instance.id_condominio.toString(),
    "morador": morador,
  });
  try {
    final response = await ApiClient.post(url, body: body)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      return "";
    }
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    return parsed["message"] ?? "Houve um erro, tente novamente!";
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
}

apiGetAllMoradores(String tipo, String id_apto) async {
  final url = _buildUri('/apartamentos/get-moradores', {'id_apto': id_apto, 'tipo': tipo});
  try {
    final response = await ApiClient.get(url)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      final parsed = jsonDecode(response.body);
      return (parsed == null || parsed == "") ? [] : parsed;
    }
    return [];
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
}

loginMorador(String login, String password) async {
  try {
    final url = _buildUri('/moradores/login');
    final body = json.encode({'login': login, 'password': password});
    // skip401Handling: nesse endpoint, 401 = senha errada (não token expirado).
    // Sem isso, errar a senha mostraria snackbar "sessão expirou" pro usuário.
    final response = await ApiClient.post(url,
            headers: {"Content-Type": "application/json"},
            body: body,
            skip401Handling: true)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      final parsed = jsonDecode(response.body) as Map<String, dynamic>;
      storageMorador(parsed);
      return "";
    }
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    return parsed["message"] ?? "Houve um erro, tente novamente!";
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
}

getCondominiosMorador() async {
  final url = _buildUri('/moradores/list-condominios');
  try {
    final response = await ApiClient.get(url)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      return jsonDecode(response.body);
    }
    return [];
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
}

/// Autoedição do perfil do morador. [senhaAtual] vai junto do e-mail quando
/// ele troca o próprio e-mail de acesso — a API recusa a troca sem ela.
/// Devolve "" no sucesso ou a mensagem de erro da API.
updateMoradorApi(dynamic morador, {String? senhaAtual}) async {
  final url = _buildUri('/moradores/update');
  final body = json.encode({
    "id_condominio": Singleton.instance.id_condominio.toString(),
    "morador": comSenhaAtual(morador, senhaAtual),
  });
  http.Response response;
  try {
    response = await ApiClient.post(url, body: body)
        .timeout(_kTimeout);
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
  if (response.statusCode == 200) {
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    storageMorador(parsed);
    return "";
  }
  return mensagemDeErroApi(response.body);
}

updatePasswordMoradorApi(String senhaAtual, String senha) async {
  final url = _buildUri('/moradores/new-password');
  final fcm = await FirebaseService.instance.tokenDoAparelho();
  final body = json.encode({"senha_atual": senhaAtual, "senha": senha, if (fcm != null) "fcm_token": fcm});
  http.Response response;
  try {
    // 401 aqui é "Senha atual incorreta.", não sessão vencida: sem o skip o
    // ApiClient deslogava o usuário em vez de mostrar a mensagem.
    response = await ApiClient.post(url, body: body, skip401Handling: true)
        .timeout(_kTimeout);
  } catch (e) {
    throw "Houve um erro, tente novamente!";
  }
  if (response.statusCode == 200) {
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    atualizarTokenSessao(parsed);
    return "";
  }
  throw mensagemDeErroApi(response.body);
}

updateAsinaturaMoradorApi(
    String idCondominio, String plano, String codigo) async {
  final url = _buildUri('/moradores/update-assinatura');
  final body = json.encode({
    "assinatura": {
      "id_plano": plano,
      "codigo": codigo,
      "plataforma": kIsWeb ? "Web" : "Mobile",
    }
  });
  try {
    final response = await ApiClient.post(url, body: body)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      final parsed = jsonDecode(response.body) as Map<String, dynamic>;
      Singleton.instance.dias_restantes_morador = parsed["dias_restantes"] ?? 10;
      Singleton.instance.vencimento_morador = parsed["vencimento_formatado"] ?? "";
      return;
    }
    final parsed = jsonDecode(response.body) as Map<String, dynamic>;
    throw parsed["message"] ?? "Houve um erro, tente novamente!";
  } catch (e) {
    throw "Houve um erro, tente novamente!";
  }
}

apiGetAllMoradoresGeral(int idCondominio) async {
  final url = _buildUri('/moradores/get-all', {'id_condominio': idCondominio.toString()});
  try {
    final response = await ApiClient.get(url)
        .timeout(_kTimeout);
    if (response.statusCode == 200) {
      final parsed = jsonDecode(response.body);
      return (parsed == null || parsed == "") ? [] : parsed;
    }
    return [];
  } catch (e) {
    return "Houve um erro, tente novamente!";
  }
}

// Reenvia as credenciais de acesso ao morador.
//
// Usa a rota REST por id em vez de mandar e-mail/nome/documento no corpo: o
// backend resolve os dados do próprio morador e o TenantGuard garante que o
// operador só alcança moradores do condomínio dele. A versão antiga aceitava
// um e-mail arbitrário, o que permitia disparar "boas-vindas" para qualquer
// endereço.
apiSendCredentialsGeral(int idMorador) async {
  final r = await apiSendCredentialsResultado(idMorador);
  if (r.ok) return true;
  throw r.mensagemOu('Houve um erro, tente novamente!');
}

/// Igual a [apiSendCredentialsGeral], com a recusa da API para a tela —
/// ex.: 400 de morador menor de 18 anos ou sem data de nascimento.
Future<ResultadoApi> apiSendCredentialsResultado(int idMorador) async {
  final idCondominio = Singleton.instance.id_condominio;
  final url = _buildUri('/condominios/$idCondominio/moradores/$idMorador/send-credentials');
  try {
    final response = await ApiClient.post(url)
        .timeout(_kTimeout);
    return ResultadoApi.daResposta(response.statusCode, response.body);
  } catch (e) {
    return const ResultadoApi.falha();
  }
}
