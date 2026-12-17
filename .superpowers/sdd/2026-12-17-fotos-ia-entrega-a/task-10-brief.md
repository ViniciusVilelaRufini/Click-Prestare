### Task 10: App — regra das dicas, luz, nitidez e prova de vida (Dart puro)

**Files:**
- Create: `lib/utils/rosto/dica_rosto.dart`
- Create: `lib/utils/rosto/luz_nitidez.dart`
- Create: `lib/utils/rosto/prova_de_vida.dart`
- Test: `test/rosto_dica_test.dart`, `test/rosto_luz_nitidez_test.dart` e `test/rosto_prova_de_vida_test.dart`

**Interfaces:**
- Produces, em `dica_rosto.dart`:
  - `enum DicaRosto { semRosto, maisDeUm, chegueMaisPerto, centralize, olheParaCamera, faltaLuz, tremida, boa }`
  - `const Map<DicaRosto, String> textoDica`, com os mesmos textos do console.
  - `const textoConfirmarFoto = 'A foto pode não funcionar no facial. Usar mesmo assim?'`
  - `class RostoNoQuadro { final double esq, topo, larg, alt; final double? yaw, pitch, olhoEsq, olhoDir; const RostoNoQuadro({...}); }`. São frações do quadro; olhos são a probabilidade de estarem abertos.
  - `class QuadroRosto { final List<RostoNoQuadro> rostos; final double? brilho; final double? nitidez; }`
  - `class LimitesGuiaApp`:
    - `static const areaOutroRosto = 0.02, larguraMin = 0.30, centroXMin = 0.3, centroXMax = 0.7, centroYMin = 0.2, centroYMax = 0.75, poseMaxGraus = 20.0, brilhoMin = 70.0, nitidezMin = 40.0`;
    - `larguraMin` é 0,30 porque na selfie o rosto ocupa mais o quadro que no terminal.
  - `DicaRosto dicaDoQuadro(QuadroRosto q)`, na mesma ordem do console; a pose usa `|yaw|` e `|pitch|`.
- Produces, em `luz_nitidez.dart`: `double brilhoMedio(Uint8List y, int largura, int altura, {int passo = 4})` e `double nitidezLaplaciano(Uint8List y, int largura, int altura, {int passo = 4})`. Recebem o plano Y, ou a luminância do BGRA.
- Produces, em `prova_de_vida.dart`:
  - `enum Desafio { piscar, virar }`
  - `enum EstadoProva { esperandoRosto, emAndamento, cumprida, expirou }`
  - `const olhoFechadoMax = 0.2, olhoAbertoMin = 0.8, viradaMinGraus = 15.0`
  - `const Map<Desafio, String> textoDesafio = { Desafio.piscar: 'Pisque os olhos', Desafio.virar: 'Vire o rosto devagar para o lado' }`
  - `class ProvaDeVida { ProvaDeVida(this.desafio, {this.prazo = const Duration(seconds: 20)}); static Desafio sortear(Random r); EstadoProva alimentar(RostoNoQuadro? rosto, Duration desdeInicio); }`
    - **piscar:** cumpre quando vê um quadro com os dois olhos < 0,2 e depois um com os dois > 0,8;
    - **virar:** o yaw base é o do primeiro quadro com rosto; cumpre quando `|yaw − base| > 15`;
    - depois de `prazo` sem cumprir, `expirou`;
    - uma vez `cumprida`, fica `cumprida`.

- [ ] **Step 1: Escrever os testes que falham**

```dart
test('ordem das dicas', () {
  expect(dicaDoQuadro(QuadroRosto(rostos: [], brilho: 120, nitidez: 100)), DicaRosto.semRosto);
  expect(dicaDoQuadro(q([r(larg: 0.2)])), DicaRosto.chegueMaisPerto);
  expect(dicaDoQuadro(q([r(esq: 0.6)])), DicaRosto.centralize);
  expect(dicaDoQuadro(q([r(yaw: 30)])), DicaRosto.olheParaCamera);
  expect(dicaDoQuadro(q([r()], brilho: 50)), DicaRosto.faltaLuz);
  expect(dicaDoQuadro(q([r()], nitidez: 10)), DicaRosto.tremida);
  expect(dicaDoQuadro(q([r()])), DicaRosto.boa);
  expect(dicaDoQuadro(q([r(larg: 0.2)], brilho: 30)), DicaRosto.chegueMaisPerto);
});
test('textos iguais aos do console', () => expect(textoDica[DicaRosto.faltaLuz], 'Falta luz'));
test('brilho e nitidez', () {
  expect(brilhoMedio(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64), 100);
  expect(nitidezLaplaciano(Uint8List(64 * 64)..fillRange(0, 4096, 100), 64, 64), 0);
  expect(nitidezLaplaciano(tabuleiro(64, 64), 64, 64), greaterThan(40));
});
test('piscar: fechado depois aberto cumpre; só aberto não', () {
  final p = ProvaDeVida(Desafio.piscar);
  expect(p.alimentar(r(olhos: 0.9), ms(0)), EstadoProva.emAndamento);
  expect(p.alimentar(r(olhos: 0.1), ms(300)), EstadoProva.emAndamento);
  expect(p.alimentar(r(olhos: 0.95), ms(600)), EstadoProva.cumprida);
});
test('virar: 10° não cumpre, 16° cumpre');
test('sem rosto → esperandoRosto; 20 s sem cumprir → expirou');
test('sortear usa o Random dado (Random(1) e Random(2) dão desafios definidos)');
```

- [ ] **Step 2: Rodar e ver falhar**

Run: `flutter test test/rosto_dica_test.dart test/rosto_luz_nitidez_test.dart test/rosto_prova_de_vida_test.dart`
Expected: FAIL (arquivos ausentes).

- [ ] **Step 3: Implementar**

Implementar conforme as Interfaces.

- [ ] **Step 4: Rodar e ver passar**

Run: o mesmo do Step 2, mais `flutter analyze lib/utils/rosto`.
Expected: PASS, e "No issues found".

- [ ] **Step 5: Commit**

```bash
git add lib/utils/rosto test/rosto_*_test.dart
git commit -m "feat(app): regra das dicas do rosto, luz, nitidez e prova de vida"
```

---

