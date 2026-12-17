import 'dart:convert';

import 'package:click/pages/singleton.dart';
import 'package:click/utils/api_client.dart';
import 'package:click/utils/api_config.dart';
import 'package:click/utils/leitura_documento.dart';

const String textoLimiteLeituraDocumento = 'Limite diário de leituras atingido. Preencha à mão.';
const String textoErroLeituraDocumento = 'Não deu para ler o documento. Preencha à mão.';

/// Lê a foto do documento do dependente (`POST condominios/:id/documento/ler`).
/// A foto vai só nesta chamada: nada é gravado no aparelho nem no servidor.
Future<({LeituraDocumento? leitura, String? erro})> apiLerDocumento({
  required String imagemDataUrl,
  required String idApto,
}) async {
  final url = ApiConfig.buildUri('/condominios/${Singleton.instance.id_condominio}/documento/ler');
  try {
    final res = await ApiClient.post(
      url,
      body: jsonEncode({'imagem': imagemDataUrl, 'id_apartamento': int.tryParse(idApto.trim())}),
    );
    if (res.statusCode == 429) return (leitura: null, erro: textoLimiteLeituraDocumento);
    if (res.statusCode < 200 || res.statusCode >= 300) return (leitura: null, erro: textoErroLeituraDocumento);
    final corpo = jsonDecode(utf8.decode(res.bodyBytes));
    if (corpo is! Map<String, dynamic>) return (leitura: null, erro: textoErroLeituraDocumento);
    return (leitura: LeituraDocumento.fromJson(corpo), erro: null);
  } catch (_) {
    return (leitura: null, erro: textoErroLeituraDocumento);
  }
}
