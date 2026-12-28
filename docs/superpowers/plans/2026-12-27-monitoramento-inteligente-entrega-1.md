# Entrega 1: uma pessoa, um boneco + câmera fora do lugar

**Spec:** `docs/superpowers/specs/2026-12-27-monitoramento-inteligente-design.md`. Executado na própria sessão, em
`feat/monitoramento`, só em localhost. Testes: `npx jest -c apps/portaria-web/jest.config.cts --maxWorkers=30% monitoramento`.

**Medido antes (27/12, `compararComMolde`, sem afinar):** câmera no lugar 0,34 a 0,76; terminal virado 0,06; 1.040 posições
erradas: mediana 0,0, p95 até 0,21, máximo 0,40. Limites: casa ≥ 0,30; não casa < 0,20; entre os dois, não opina.

1. `semelhanca.ts` — `compararComMolde(imagem, camera, ver, passos?) → { camera, nota } | null` (null = gente demais na frente).
2. `lugar-da-camera.ts` — `LugarDaCamera.ler(nota | null)`, `estado: 'conferindo' | 'no_lugar' | 'fora'`, `recomecar()`.
   2 leituras boas seguidas = no lugar; 3 ruins seguidas = fora; dúvida não muda o estado.
3. `sincronia.ts` — `Sincronia.anotar(rastros, agora)`, `comparar(a, b): 'juntos' | 'separados' | null`.
4. `mesma-pessoa.ts` — `MesmaPessoa.ler(rastros, identidades, contexto)`, `junta(a, b): 'sim' | 'talvez' | null`.
   Ordem das provas: nome certo; posição, se as duas câmeras estão no lugar; movimento junto; na mesma sala e cada câmera
   com uma pessoa só = talvez.
5. `agora-no-local.ts` recebe `junta`; a lista diz "talvez" e o total vira "1 a 2 pessoas" enquanto não houver prova.
6. `palco-3d.ts` — confere cada câmera a cada 0,7 s; fora do lugar: sai da imagem, não cria boneco, não é seguida, e volta
   sozinha só ao lugar em que foi calibrada. `visao-3d` e a página mostram o aviso.
7. Conferir com os prints de 27/12 na bancada; depois ao vivo com o dono.

**O que mais pode dar errado (com teste):** pessoa tampando a câmera não é câmera fora do lugar; luz apagada não apaga o
estado certo; uma pessoa na webcam e outra no terminal não viram uma; câmera que cai e volta é conferida de novo; terceira
pessoa entrando não separa quem já estava junto.
