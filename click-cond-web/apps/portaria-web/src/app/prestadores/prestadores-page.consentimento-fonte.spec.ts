import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { PrestadoresPageComponent } from './prestadores-page.component';
import { PrestadoresApi } from './prestadores.service';
import { VisitantesService } from '../visitantes/visitantes.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConsentimentosApi } from '../core/consentimentos.service';
import { ConfirmService } from '../shared/confirm.service';
import { AuthService } from '../auth/auth.service';

/**
 * C11 (12/12): desmarcar "Autorizo biometria" só gravava a declaração e o rosto do prestador seguia
 * no terminal. A tela agora diz a fonte (Prestadores_servico) para a API ressincronizar o rosto na hora.
 */
describe('PrestadoresPageComponent — declaração de biometria leva a fonte', () => {
  it('editar desmarcando a biometria manda fonte prestador_servico', () => {
    const registrarTerceiro = jest.fn(() => of({}));
    TestBed.configureTestingModule({
      imports: [PrestadoresPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: PrestadoresApi,
          useValue: { list: jest.fn(() => of([])), update: jest.fn(() => of({ id: 4 })), create: jest.fn(() => of({ id: 4 })), clearFoto: jest.fn() },
        },
        { provide: VisitantesService, useValue: { list: () => of([]), listarPessoas: () => of([]) } },
        { provide: ApartamentosApi, useValue: { list: () => of([]) } },
        { provide: ConsentimentosApi, useValue: { registrarTerceiro } },
        { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        // Sessão de síndico: só ele abre o editor de funcionário (12/12).
        { provide: AuthService, useValue: { porteiroInfo: signal({ nome: 'X', turno: 'Diurno', id_condominio: 1 }), token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOjcsImlkX2NvbmRvbWluaW8iOjEsInR5cGVBY2Nlc3MiOiJTaW5kaWNvIn0.x' } },
      ],
    });
    const c: any = TestBed.createComponent(PrestadoresPageComponent).componentInstance;
    c.editingId = 4;
    c.novo = { nome: 'Zé', telefone: '', email: '', senha: '', hasPortariaAccess: false, categorias: '', foto_pessoa: 'https://b/prestadores/z.jpg' };
    c.fotoPessoaBase64.set('https://b/prestadores/z.jpg');
    c.consentimentoTocado.set(true);
    c.consentimentoBiometria.set(false);
    c.salvar();
    expect(registrarTerceiro).toHaveBeenCalledWith(
      expect.objectContaining({ tipoPessoa: 'prestador', idPessoa: 4, biometria: false, fonte: 'prestador_servico' }),
    );
  });
});
