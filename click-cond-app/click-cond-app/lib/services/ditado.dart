import 'package:speech_to_text/speech_to_text.dart';

/// Fala → texto pelo reconhecedor do próprio celular: o app não grava nem envia áudio.
class Ditado {
  final SpeechToText _fala = SpeechToText();

  /// Começa a ouvir. false = sem permissão ou sem reconhecedor.
  /// [aoTerminar] também chega por silêncio, erro ou tempo esgotado.
  Future<bool> iniciar({required void Function(String) aoOuvir, required void Function() aoTerminar}) async {
    if (!await _fala.initialize()) return false;
    // O SpeechToText é um só para o app inteiro e o `initialize` ignora os
    // ouvintes depois da primeira vez: sem isto quem ouvia era a tela anterior.
    _fala.statusListener = (s) {
      if (s == 'done' || s == 'notListening') aoTerminar();
    };
    _fala.errorListener = (_) => aoTerminar();
    await _fala.listen(
      localeId: 'pt_BR',
      listenOptions: SpeechListenOptions(partialResults: true),
      onResult: (r) => aoOuvir(r.recognizedWords),
    );
    return true;
  }

  Future<void> parar() => _fala.stop();
}
