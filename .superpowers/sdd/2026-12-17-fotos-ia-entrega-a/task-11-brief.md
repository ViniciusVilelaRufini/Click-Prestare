### Task 11: App — tela de câmera do rosto e troca do `getPhoto` nas telas de rosto

**Files:**
- Modify: `pubspec.yaml`. Adicionar `camera` e `google_mlkit_face_detection` com versão **exata** (sem `^`): a estável mais recente compatível com Dart ≥ 3.4, Android `flutter.minSdkVersion` e iOS 16. Conferir no `pubspec.lock`.
- Modify: `android/app/src/main/AndroidManifest.xml`, adicionando `<uses-permission android:name="android.permission.CAMERA"/>`. O `NSCameraUsageDescription` do iOS já existe.
- Create:
  - `lib/utils/rosto/fonte_camera_rosto.dart`, com a interface e a implementação real `FonteCameraMlKit`;
  - `lib/pages/shared/camera_rosto/camera_rosto_page.dart`;
  - `lib/utils/foto_rosto.dart`.
- Modify: `lib/utils/utils.dart`. Extrair o diálogo de `getPhoto` para `Future<String?> escolherOrigemFoto(BuildContext context)`, que devolve 'camera', 'galeria' ou null. `getPhoto` passa a usá-la e não muda de comportamento.
- Modify, telas de rosto:
  - `lib/pages/shared/morador/edit_morador.dart:149` (titular)
  - `lib/pages/sindico/edit_sindico.dart:103` (titular)
  - `lib/pages/shared/morador/new_morador.dart:213` (inclui dependentes)
  - `lib/pages/shared/visitantes/new_visitante.dart:181`
  - `lib/pages/shared/prestador de servico/new_prestador.dart:134`
  - `lib/pages/shared/funcionarios/new_funcionario_1.dart:98`
  - `lib/pages/shared/funcionarios/edit_funcionario.dart:134`
  - `reconhecimento_facial_page.dart` não tira foto: manda para Perfil > Editar, que é o `edit_morador`.
  - Áreas sociais, encomendas, condomínio e signup **não** mudam.
- Modify: `MoradorModel` em `lib/pages/shared/morador/new_morador.dart:671`. Campo `String? provaVida`; o `toJson` só inclui `'prova_vida'` quando não é nulo.
- Test: `test/camera_rosto_page_test.dart`, `test/foto_rosto_test.dart` e `test/morador_model_prova_vida_test.dart`

**Interfaces:**
- Consumes: Task 10 inteira.
- Produces:
  - `abstract class FonteCameraRosto { Future<void> iniciar({required bool frontal}); Stream<QuadroRosto> get quadros; Widget preview(); Future<XFile> capturar(); Future<void> parar(); }`. `iniciar` lança quando não há câmera, permissão ou ML Kit.
  - `FonteCameraMlKit`:
    - `ResolutionPreset.high`; `ImageFormatGroup.nv21` no Android e `bgra8888` no iOS;
    - `FaceDetector` com `enableClassification: true` e `performanceMode: fast`;
    - analisa no máximo 5 quadros por segundo, descartando quadros enquanto o anterior ainda roda;
    - brilho e nitidez saem do plano Y no recorte do rosto, com `luz_nitidez.dart`.
  - `sealed class SaidaCameraRosto`, com `class FotoCapturada extends SaidaCameraRosto { final XFile arquivo; final bool provaDeVidaFeita; }` e `class CameraIndisponivel extends SaidaCameraRosto {}`.
  - `class CameraRostoPage extends StatefulWidget { const CameraRostoPage({super.key, required this.provaDeVida, this.fonte, this.sorteio}); }`. Faz `Navigator.pop` com `SaidaCameraRosto?`, e null quando cancela.
    - A câmera abre na frontal, com botão "Virar câmera".
    - Mostra a dica, a moldura verde quando boa e, com `provaDeVida`, o texto do desafio sorteado.
    - **Com `provaDeVida`:** o botão fica escondido até o desafio ser cumprido. Depois, captura sozinho no primeiro quadro `boa`; se em 5 s nenhum quadro for bom, aparece "Usar esta foto" com `textoConfirmarFoto`. Se o desafio expirar, sorteia outro.
    - **Sem `provaDeVida`:** "Usar esta foto" fica sempre habilitado e confirma quando a dica não é `boa`.
    - Se `iniciar` lançar, faz `pop(CameraIndisponivel())`.
  - `class FotoRosto { final XFile arquivo; final bool provaDeVidaFeita; }`
  - `Future<FotoRosto?> getFotoRosto(BuildContext context, {bool titular = false, Future<String?> Function(BuildContext)? escolher, Future<XFile?> Function(ImageSource)? picker})`. Os dois últimos parâmetros existem para teste.
    - **Galeria:** `pickImage(gallery)` → `FotoRosto(x, provaDeVidaFeita: false)`.
    - **Câmera:** abre `CameraRostoPage(provaDeVida: titular)`.
      - `FotoCapturada` → `FotoRosto`.
      - `CameraIndisponivel` → `pickImage(ImageSource.camera)` (o fallback de hoje) → `FotoRosto(x, provaDeVidaFeita: false)`.
    - Fechar ou cancelar devolve null.
  - **`edit_morador`:** usa `getFotoRosto(context, titular: true)` e passa a mandar `MoradorModel(provaVida: r.provaDeVidaFeita ? 'feita' : 'sem_prova', ...)` **só quando a foto mudou**.
  - **`edit_sindico`:** usa `titular: true` e não manda o campo. A foto do síndico não vai ao facial.
  - **Demais telas:** `titular: false`, usando `.arquivo` no lugar do `XFile` de antes.

- [ ] **Step 1: Escrever os testes que falham**

```dart
// camera_rosto_page_test.dart — FonteFalsa com StreamController<QuadroRosto>, capturar() devolve XFile('x.jpg')
testWidgets('mostra a dica do quadro', (t) async { /* quadro sem rosto → find.text('Não achei um rosto') */ });
testWidgets('titular: botão escondido; desafio cumprido + quadro bom → pop(FotoCapturada(provaDeVidaFeita: true))', (t) async {});
testWidgets('titular: desafio cumprido e 5 s sem quadro bom → "Usar esta foto" pede confirmação');
testWidgets('terceiro: "Usar esta foto" com dica ruim pede textoConfirmarFoto; "Cancelar" não captura');
testWidgets('iniciar lança → pop(CameraIndisponivel)');
// foto_rosto_test.dart
testWidgets('galeria → FotoRosto(provaDeVidaFeita: false)');
testWidgets('câmera indisponível → cai no picker da câmera e provaDeVidaFeita false');
testWidgets('fechar o diálogo → null, sem abrir câmera nem picker');
// morador_model_prova_vida_test.dart
test('toJson só leva prova_vida quando definido', () {
  expect(MoradorModel(nome: 'A').toJson().containsKey('prova_vida'), isFalse);
  expect(MoradorModel(nome: 'A', provaVida: 'sem_prova').toJson()['prova_vida'], 'sem_prova');
});
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `flutter test test/camera_rosto_page_test.dart test/foto_rosto_test.dart test/morador_model_prova_vida_test.dart`
Expected: FAIL.

- [ ] **Step 3: Implementar**

Fazer o `flutter pub add` com as versões exatas e implementar conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: `flutter test` (suíte toda) e `flutter analyze`.
Expected:
- os testes novos PASS;
- nenhuma falha nova (anotar as que já falhavam antes, como `assembleias_list_test.dart`);
- `flutter analyze` sem issues novas.

- [ ] **Step 5: Commit**

```bash
git add pubspec.yaml pubspec.lock android/app/src/main/AndroidManifest.xml lib test
git commit -m "feat(app): câmera do rosto com dicas ao vivo e prova de vida na selfie do titular"
```

---

