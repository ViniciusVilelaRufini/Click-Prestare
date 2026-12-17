const construidos: any[] = [];
jest.mock('@aws-sdk/client-rekognition', () => {
  const real = jest.requireActual('@aws-sdk/client-rekognition');
  return {
    ...real,
    RekognitionClient: jest.fn().mockImplementation((opcoes: unknown) => {
      construidos.push(opcoes);
      return { send: jest.fn(async () => ({})) };
    }),
  };
});

import { opcoesClienteRekognition, PRAZO_REKOGNITION_MS } from '../../interfone/foto-rosto';
import {
  ColecaoRekognition,
  ComparadorColecao,
  idExterno,
  LIMIAR_DUPLICADO,
  lerIdExterno,
  MAX_ROSTOS_BUSCA,
  nomeColecao,
} from './colecao-rekognition';
import { reiniciarAvisoAmbiente } from './ambiente-colecao';

/** Cliente falso: grava cada comando (nome da classe e input) e responde pela fila ou pela função. */
function clienteFalso(responder: (nome: string, input: any) => any) {
  const enviados: Array<{ nome: string; input: any }> = [];
  const send = jest.fn(async (cmd: any, op?: { abortSignal?: AbortSignal }) => {
    expect(op?.abortSignal).toBeInstanceOf(AbortSignal);
    const nome = cmd?.constructor?.name;
    enviados.push({ nome, input: cmd?.input });
    return responder(nome, cmd?.input);
  });
  return { send, enviados };
}

const erro = (name: string) => Object.assign(new Error(name), { name });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);

describe('colecao-rekognition', () => {
  // C1 + I4: o lado Amazon só fala com a Amazon em produção (--xray ou PRESTARE_AMBIENTE=producao).
  beforeEach(() => {
    process.env['PRESTARE_AMBIENTE'] = 'producao';
  });
  afterEach(() => {
    delete process.env['PRESTARE_AMBIENTE'];
    reiniciarAvisoAmbiente();
  });

  it('nomeColecao(12) = "prestare-cond-12"; idExterno("pessoa", 7) = "pessoa:7"; lerIdExterno("x:1") = null; lerIdExterno("visitante:9") = { tipo: "visitante", id: 9 }', () => {
    expect(nomeColecao(12)).toBe('prestare-cond-12');
    expect(idExterno('pessoa', 7)).toBe('pessoa:7');
    expect(lerIdExterno('x:1')).toBeNull();
    expect(lerIdExterno('visitante:9')).toEqual({ tipo: 'visitante', id: 9 });
    expect(lerIdExterno('morador:1')).toEqual({ tipo: 'morador', id: 1 });
    expect(lerIdExterno('prestador:3')).toEqual({ tipo: 'prestador', id: 3 });
    // Funcionário nunca entra; id inválido, vazio e nulo também não.
    expect(lerIdExterno('funcionario:4')).toBeNull();
    expect(lerIdExterno('pessoa:0')).toBeNull();
    expect(lerIdExterno('pessoa:-2')).toBeNull();
    expect(lerIdExterno('pessoa:1.5')).toBeNull();
    expect(lerIdExterno('pessoa:abc')).toBeNull();
    expect(lerIdExterno('pessoa:7:extra')).toBeNull();
    expect(lerIdExterno('')).toBeNull();
    expect(lerIdExterno(null)).toBeNull();
    expect(lerIdExterno(undefined)).toBeNull();
  });

  it('garantirColecao: CreateCollection; ResourceAlreadyExistsException conta como sucesso', async () => {
    const ok = clienteFalso(() => ({ StatusCode: 200 }));
    await new ColecaoRekognition(ok as any).garantirColecao('prestare-cond-1');
    expect(ok.enviados).toEqual([{ nome: 'CreateCollectionCommand', input: { CollectionId: 'prestare-cond-1' } }]);

    const existe = clienteFalso(() => Promise.reject(erro('ResourceAlreadyExistsException')));
    await expect(new ColecaoRekognition(existe as any).garantirColecao('prestare-cond-1')).resolves.toBeUndefined();

    const negado = clienteFalso(() => Promise.reject(erro('AccessDeniedException')));
    await expect(new ColecaoRekognition(negado as any).garantirColecao('prestare-cond-1')).rejects.toMatchObject({
      name: 'AccessDeniedException',
    });
  });

  it('buscar: SearchFacesByImage com FaceMatchThreshold 95 e MaxFaces 5; devolve faceId, ExternalImageId e Similarity', async () => {
    expect(LIMIAR_DUPLICADO).toBe(95);
    expect(MAX_ROSTOS_BUSCA).toBe(5);
    const c = clienteFalso(() => ({
      FaceMatches: [
        { Similarity: 99.1, Face: { FaceId: 'f-1', ExternalImageId: 'pessoa:7' } },
        { Similarity: 96, Face: { FaceId: 'f-2', ExternalImageId: 'morador:3' } },
        { Similarity: 97, Face: {} },
      ],
    }));
    const r = await new ColecaoRekognition(c as any).buscar('prestare-cond-2', JPEG);
    expect(c.enviados).toHaveLength(1);
    expect(c.enviados[0].nome).toBe('SearchFacesByImageCommand');
    expect(c.enviados[0].input).toEqual({
      CollectionId: 'prestare-cond-2',
      Image: { Bytes: JPEG },
      FaceMatchThreshold: 95,
      MaxFaces: 5,
    });
    expect(r).toEqual([
      { faceId: 'f-1', idExterno: 'pessoa:7', semelhanca: 99.1 },
      { faceId: 'f-2', idExterno: 'morador:3', semelhanca: 96 },
    ]);

    const vazio = clienteFalso(() => ({}));
    await expect(new ColecaoRekognition(vazio as any).buscar('c', JPEG)).resolves.toEqual([]);
  });

  it('buscar: InvalidParameterException (sem rosto na imagem) → []; outro erro lança', async () => {
    const semRosto = clienteFalso(() => Promise.reject(erro('InvalidParameterException')));
    await expect(new ColecaoRekognition(semRosto as any).buscar('c', JPEG)).resolves.toEqual([]);
    const fora = clienteFalso(() => Promise.reject(erro('ThrottlingException')));
    await expect(new ColecaoRekognition(fora as any).buscar('c', JPEG)).rejects.toMatchObject({ name: 'ThrottlingException' });
  });

  it('buscar: prazo estourado lança (abort + corrida com o relógio)', async () => {
    const send = jest.fn((_cmd: any, _op?: any) => new Promise<any>(() => undefined));
    const c = new ColecaoRekognition({ send } as any, 20);
    await expect(c.buscar('c', JPEG)).rejects.toMatchObject({ name: 'PrazoRekognition' });
    expect((send.mock.calls[0][1] as any).abortSignal.aborted).toBe(true);
  });

  it('indexar: IndexFaces com MaxFaces 1, QualityFilter "AUTO" e ExternalImageId; sem FaceRecords → null', async () => {
    const c = clienteFalso(() => ({ FaceRecords: [{ Face: { FaceId: 'novo-1' } }] }));
    await expect(new ColecaoRekognition(c as any).indexar('prestare-cond-3', JPEG, 'morador:5')).resolves.toBe('novo-1');
    expect(c.enviados[0].nome).toBe('IndexFacesCommand');
    expect(c.enviados[0].input).toEqual(
      expect.objectContaining({
        CollectionId: 'prestare-cond-3',
        Image: { Bytes: JPEG },
        ExternalImageId: 'morador:5',
        MaxFaces: 1,
        QualityFilter: 'AUTO',
      }),
    );
    const sem = clienteFalso(() => ({ FaceRecords: [], UnindexedFaces: [{}] }));
    await expect(new ColecaoRekognition(sem as any).indexar('c', JPEG, 'pessoa:1')).resolves.toBeNull();
    const semId = clienteFalso(() => ({ FaceRecords: [{ Face: {} }] }));
    await expect(new ColecaoRekognition(semId as any).indexar('c', JPEG, 'pessoa:1')).resolves.toBeNull();
  });

  it('apagarRostos: DeleteFaces em lotes de até 4096; lista vazia não chama; ResourceNotFoundException conta como sucesso', async () => {
    const ids = Array.from({ length: 5000 }, (_, i) => `f-${i}`);
    const c = clienteFalso(() => ({}));
    await new ColecaoRekognition(c as any).apagarRostos('prestare-cond-4', ids);
    expect(c.enviados.map((e) => e.nome)).toEqual(['DeleteFacesCommand', 'DeleteFacesCommand']);
    expect(c.enviados[0].input.CollectionId).toBe('prestare-cond-4');
    expect(c.enviados[0].input.FaceIds).toHaveLength(4096);
    expect(c.enviados[1].input.FaceIds).toHaveLength(904);
    expect([...c.enviados[0].input.FaceIds, ...c.enviados[1].input.FaceIds]).toEqual(ids);

    const nada = clienteFalso(() => ({}));
    await new ColecaoRekognition(nada as any).apagarRostos('c', []);
    expect(nada.send).not.toHaveBeenCalled();

    const sumiu = clienteFalso(() => Promise.reject(erro('ResourceNotFoundException')));
    await expect(new ColecaoRekognition(sumiu as any).apagarRostos('c', ['f-1'])).resolves.toBeUndefined();

    const negado = clienteFalso(() => Promise.reject(erro('AccessDeniedException')));
    await expect(new ColecaoRekognition(negado as any).apagarRostos('c', ['f-1'])).rejects.toMatchObject({
      name: 'AccessDeniedException',
    });
  });

  it('apagarColecao: DeleteCollection; ResourceNotFoundException conta como sucesso', async () => {
    const c = clienteFalso(() => ({ StatusCode: 200 }));
    await new ColecaoRekognition(c as any).apagarColecao('prestare-cond-5');
    expect(c.enviados).toEqual([{ nome: 'DeleteCollectionCommand', input: { CollectionId: 'prestare-cond-5' } }]);
    const sumiu = clienteFalso(() => Promise.reject(erro('ResourceNotFoundException')));
    await expect(new ColecaoRekognition(sumiu as any).apagarColecao('c')).resolves.toBeUndefined();
    const fora = clienteFalso(() => Promise.reject(erro('InternalServerError')));
    await expect(new ColecaoRekognition(fora as any).apagarColecao('c')).rejects.toMatchObject({ name: 'InternalServerError' });
  });

  it('listarRostos: ListFaces segue o NextToken; coleção inexistente → []', async () => {
    const paginas: Record<string, any> = {
      '': { Faces: [{ FaceId: 'a' }, { FaceId: 'b' }], NextToken: 't2' },
      t2: { Faces: [{ FaceId: 'c' }, {}], NextToken: 't3' },
      t3: { Faces: [{ FaceId: 'd' }] },
    };
    const c = clienteFalso((_n, input) => paginas[input.NextToken ?? '']);
    await expect(new ColecaoRekognition(c as any).listarRostos('prestare-cond-6')).resolves.toEqual(['a', 'b', 'c', 'd']);
    expect(c.enviados.map((e) => e.nome)).toEqual(['ListFacesCommand', 'ListFacesCommand', 'ListFacesCommand']);
    expect(c.enviados[0].input).toEqual(expect.objectContaining({ CollectionId: 'prestare-cond-6' }));
    expect(c.enviados[0].input.NextToken).toBeUndefined();
    expect(c.enviados[1].input.NextToken).toBe('t2');
    expect(c.enviados[2].input.NextToken).toBe('t3');

    const sumiu = clienteFalso(() => Promise.reject(erro('ResourceNotFoundException')));
    await expect(new ColecaoRekognition(sumiu as any).listarRostos('c')).resolves.toEqual([]);
    const negado = clienteFalso(() => Promise.reject(erro('AccessDeniedException')));
    await expect(new ColecaoRekognition(negado as any).listarRostos('c')).rejects.toMatchObject({ name: 'AccessDeniedException' });
  });

  /** Roda com `REKOGNITION_REGIAO` trocado e devolve o valor de antes (ou a ausência dele). */
  async function comRegiao(valor: string | undefined, fn: () => Promise<void>) {
    const antes = process.env['REKOGNITION_REGIAO'];
    if (valor === undefined) delete process.env['REKOGNITION_REGIAO'];
    else process.env['REKOGNITION_REGIAO'] = valor;
    try {
      await fn();
    } finally {
      if (antes === undefined) delete process.env['REKOGNITION_REGIAO'];
      else process.env['REKOGNITION_REGIAO'] = antes;
    }
  }

  it('cliente criado com opcoesClienteRekognition() (região sa-east-1 por padrão)', async () => {
    await comRegiao(undefined, async () => {
      construidos.length = 0;
      const c = new ColecaoRekognition();
      await c.listarRostos('prestare-cond-7');
      await c.apagarColecao('prestare-cond-7');
      // Um cliente só, criado sob demanda com as mesmas opções do detector (região, role, prazo, uma tentativa).
      expect(construidos).toHaveLength(1);
      expect(construidos[0]).toEqual(opcoesClienteRekognition());
      expect(construidos[0]).toMatchObject({
        region: 'sa-east-1',
        maxAttempts: 1,
        requestHandler: expect.objectContaining({ requestTimeout: PRAZO_REKOGNITION_MS }),
      });
    });
  });

  it('região fixa: REKOGNITION_REGIAO fora de sa-east-1 → toda ação lança antes de falar com a Amazon', async () => {
    await comRegiao('us-east-1', async () => {
      construidos.length = 0;
      const injetado = clienteFalso(() => ({}));
      const c = new ColecaoRekognition(injetado as any);
      const jpeg = Buffer.from([0xff, 0xd8, 0xff]);
      for (const acao of [
        () => c.garantirColecao('c'),
        () => c.buscar('c', jpeg),
        () => c.indexar('c', jpeg, 'pessoa:1'),
        () => c.apagarRostos('c', ['f1']),
        () => c.apagarColecao('c'),
        () => c.listarRostos('c'),
        () => c.listarColecoes(),
      ]) {
        await expect(acao()).rejects.toMatchObject({ name: 'RegiaoRekognitionProibida' });
      }
      expect(injetado.send).not.toHaveBeenCalled();
      await expect(new ColecaoRekognition().listarRostos('c')).rejects.toMatchObject({ name: 'RegiaoRekognitionProibida' });
      expect(construidos).toHaveLength(0);
    });
  });

  it('região fixa: o cliente nasce com region sa-east-1 (REKOGNITION_REGIAO = sa-east-1 explícito)', async () => {
    await comRegiao(' sa-east-1 ', async () => {
      construidos.length = 0;
      await new ColecaoRekognition().listarRostos('c');
      expect(construidos[0]).toMatchObject({ region: 'sa-east-1' });
    });
  });
  it('M5: listarColecoes: ListCollections segue o NextToken e devolve só os nomes; outro erro lança', async () => {
    const paginas: Record<string, any> = {
      '': { CollectionIds: ['prestare-cond-1', 'outra'], NextToken: 'n2' },
      n2: { CollectionIds: ['prestare-cond-9', 7, ''] },
    };
    const c = clienteFalso((_n, input) => paginas[input.NextToken ?? '']);
    await expect(new ColecaoRekognition(c as any).listarColecoes()).resolves.toEqual(['prestare-cond-1', 'outra', 'prestare-cond-9']);
    expect(c.enviados.map((e) => e.nome)).toEqual(['ListCollectionsCommand', 'ListCollectionsCommand']);
    expect(c.enviados[0].input.NextToken).toBeUndefined();
    expect(c.enviados[1].input.NextToken).toBe('n2');
    const negado = clienteFalso(() => Promise.reject(erro('AccessDeniedException')));
    await expect(new ColecaoRekognition(negado as any).listarColecoes()).rejects.toMatchObject({ name: 'AccessDeniedException' });
  });

  it('M6: ComparadorColecao: REKOGNITION_REGIAO fora de sa-east-1 → lança RegiaoRekognitionProibida sem mandar as fotos', async () => {
    await comRegiao('us-east-1', async () => {
      construidos.length = 0;
      const injetado = clienteFalso(() => ({ FaceMatches: [{ Similarity: 99 }] }));
      await expect(new ComparadorColecao(injetado as any).semelhanca(JPEG, JPEG)).rejects.toMatchObject({ name: 'RegiaoRekognitionProibida' });
      expect(injetado.send).not.toHaveBeenCalled();
      await expect(new ComparadorColecao().semelhanca(JPEG, JPEG)).rejects.toMatchObject({ name: 'RegiaoRekognitionProibida' });
      expect(construidos).toHaveLength(0);
    });
  });

  it('M6: ComparadorColecao: em sa-east-1 compara com CompareFaces e o cliente nasce com region sa-east-1', async () => {
    await comRegiao(undefined, async () => {
      const injetado = clienteFalso(() => ({ FaceMatches: [{ Similarity: 42 }, { Similarity: 97.5 }] }));
      await expect(new ComparadorColecao(injetado as any).semelhanca(JPEG, JPEG)).resolves.toBe(97.5);
      expect(injetado.enviados.map((e) => e.nome)).toEqual(['CompareFacesCommand']);
      construidos.length = 0;
      await new ComparadorColecao().semelhanca(JPEG, JPEG);
      expect(construidos).toHaveLength(1);
      expect(construidos[0]).toMatchObject({ region: 'sa-east-1', maxAttempts: 1 });
    });
  });
  it('C1/I4: fora de produção (sem --xray nem PRESTARE_AMBIENTE=producao) toda ação lança ColecaoDesligada sem falar com a Amazon nem criar cliente', async () => {
    delete process.env['PRESTARE_AMBIENTE'];
    await comRegiao(undefined, async () => {
      construidos.length = 0;
      const injetado = clienteFalso(() => ({}));
      const c = new ColecaoRekognition(injetado as any);
      for (const acao of [
        () => c.garantirColecao('c'),
        () => c.buscar('c', JPEG),
        () => c.indexar('c', JPEG, 'pessoa:1'),
        () => c.apagarRostos('c', ['f1']),
        () => c.apagarColecao('c'),
        () => c.listarRostos('c'),
        () => c.listarColecoes(),
      ]) {
        await expect(acao()).rejects.toMatchObject({ name: 'ColecaoDesligada' });
      }
      expect(injetado.send).not.toHaveBeenCalled();
      await expect(new ColecaoRekognition().listarColecoes()).rejects.toMatchObject({ name: 'ColecaoDesligada' });
      const comp = clienteFalso(() => ({ FaceMatches: [{ Similarity: 99 }] }));
      await expect(new ComparadorColecao(comp as any).semelhanca(JPEG, JPEG)).rejects.toMatchObject({ name: 'ColecaoDesligada' });
      await expect(new ComparadorColecao().semelhanca(JPEG, JPEG)).rejects.toMatchObject({ name: 'ColecaoDesligada' });
      expect(comp.send).not.toHaveBeenCalled();
      expect(construidos).toHaveLength(0);
    });
  });

  it('C1/I4: liberado com --xray na linha de comando (sem PRESTARE_AMBIENTE)', async () => {
    delete process.env['PRESTARE_AMBIENTE'];
    const argv = process.argv;
    process.argv = [...argv, '--xray'];
    try {
      await comRegiao(undefined, async () => {
        const injetado = clienteFalso(() => ({ CollectionIds: ['prestare-cond-1'] }));
        await expect(new ColecaoRekognition(injetado as any).listarColecoes()).resolves.toEqual(['prestare-cond-1']);
        const comp = clienteFalso(() => ({ FaceMatches: [{ Similarity: 96 }] }));
        await expect(new ComparadorColecao(comp as any).semelhanca(JPEG, JPEG)).resolves.toBe(96);
      });
    } finally {
      process.argv = argv;
    }
  });
});
