/// Foto do cadastro de morador lida só de `foto_pessoa` (a foto do
/// reconhecimento). Não cai em `photo`/`profile_image`: depois de revogar a
/// biometria esses campos podem apontar para a URL já apagada.
String? fotoPessoaDe(Map<dynamic, dynamic> obj) {
  final v = obj['foto_pessoa']?.toString().trim();
  if (v == null || v.isEmpty || v == 'null' || v == 'undefined') return null;
  return v;
}

/// Relê o cadastro depois de voltar da tela de reconhecimento facial e
/// mantém o avatar guardado coerente: com foto, grava; sem foto, limpa.
/// Devolve a foto a mostrar (null = sem foto).
Future<String?> relerFotoAposReconhecimento({
  required Future<Map<dynamic, dynamic>> Function() buscar,
  required void Function(String url) gravarAvatar,
  required void Function() limparAvatar,
}) async {
  final foto = fotoPessoaDe(await buscar());
  if (foto != null) {
    gravarAvatar(foto);
  } else {
    limparAvatar();
  }
  return foto;
}
