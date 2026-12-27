import 'dart:convert';

import 'package:click/theme/app_spacing.dart';
import 'package:click/utils/local_storage.dart';
import 'package:flutter/material.dart';

/// A foto do usuário no início e no Editar perfil: a mesma peça nas duas telas,
/// então ela viaja e cresce de uma para a outra.
class FotoPerfilVoo extends StatelessWidget {
  const FotoPerfilVoo({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) => Hero(
        tag: 'foto-perfil',
        // Trajeto reto: o arco padrão jogava a foto para fora do cabeçalho.
        createRectTween: (a, b) => RectTween(begin: a, end: b),
        // A foto do início nos dois sentidos, para não trocar no meio.
        flightShuttleBuilder: (_, __, sentido, de, para) => FittedBox(
          fit: BoxFit.cover,
          child: SizedBox.square(
            dimension: 104,
            child: ((sentido == HeroFlightDirection.push ? para : de).widget as Hero).child,
          ),
        ),
        child: child,
      );
}

/// Editar perfil enquanto carrega: a foto já conhecida no lugar definitivo, para
/// ter onde pousar, e o indicador embaixo.
class PerfilCarregando extends StatelessWidget {
  const PerfilCarregando({super.key, required this.chave, required this.fundo});

  /// A mesma chave usada depois de carregar: é a mesma peça, não pisca.
  final GlobalKey chave;
  final Color fundo;

  static ImageProvider _foto() {
    final foto = getUserPhoto().trim();
    const padrao = AssetImage('assets/images/defaultUser.png');
    if (foto.isEmpty || foto == 'null' || foto == 'undefined') return padrao;
    if (foto.startsWith('http')) return NetworkImage(foto);
    try {
      return MemoryImage(base64Decode(foto.split('base64,').last.replaceAll(RegExp(r'\s+'), '')));
    } catch (_) {
      return padrao;
    }
  }

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.all(AppSpacing.lg),
        child: Column(children: [
          FotoPerfilVoo(
            key: chave,
            child: CircleAvatar(radius: 52, backgroundColor: fundo, backgroundImage: _foto()),
          ),
          const Expanded(child: Center(child: CircularProgressIndicator())),
        ]),
      );
}
