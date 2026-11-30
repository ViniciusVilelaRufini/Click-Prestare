import { registerLocaleData } from '@angular/common';
import { ɵfindLocaleData } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { MoradoresPageComponent } from '../moradores/moradores-page.component';
import { MoradoresApi } from '../moradores/moradores.service';
import { VeiculosApi } from '../moradores/veiculos.service';
import { VeiculosPageComponent } from '../veiculos/veiculos-page.component';
import { OcorrenciasPageComponent } from '../ocorrencias/ocorrencias-page.component';
import { OcorrenciasApi } from '../ocorrencias/ocorrencias.service';
import { ApartamentosApi } from '../apartamentos/apartamentos.service';
import { ConfirmService } from './confirm.service';
import { AuthService } from '../auth/auth.service';
import { ToastService } from './toast.service';
import { GuaritaService } from '../guarita/guarita.service';

registerLocaleData(ɵfindLocaleData('en'), 'pt');

const esc = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true }));

/** Task 15: Esc fecha o drawer/modal de Moradores, Veículos e Ocorrências (uma camada por vez). */
describe('Esc nos drawers e modais (Moradores, Veículos, Ocorrências)', () => {
  afterEach(() => TestBed.resetTestingModule());

  describe('Moradores', () => {
    function montar() {
      TestBed.configureTestingModule({
        imports: [MoradoresPageComponent],
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
          { provide: VeiculosApi, useValue: { listByMorador: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
          { provide: ApartamentosApi, useValue: { list: jest.fn(() => of([])) } },
          { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
          { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 1 }), token: '' } },
          { provide: ToastService, useValue: { success: jest.fn(), error: jest.fn(), warning: jest.fn(), info: jest.fn() } },
          { provide: ActivatedRoute, useValue: { queryParams: of({}) } },
        ],
      });
      const f = TestBed.createComponent(MoradoresPageComponent);
      return f.whenStable().then(() => f.componentInstance);
    }

    it('com a câmera por cima do drawer: 1º Esc fecha a câmera, 2º o drawer', async () => {
      const tela = await montar();
      tela.showForm = true;
      tela.activeCamera.set('pessoa');
      esc();
      expect(tela.activeCamera()).toBeNull();
      expect(tela.showForm).toBe(true);
      esc();
      expect(tela.showForm).toBe(false);
    });

    it('fecha o modal de exportação', async () => {
      const tela = await montar();
      tela.showExportModal.set(true);
      esc();
      expect(tela.showExportModal()).toBe(false);
    });
  });

  describe('Veículos', () => {
    it('fecha o drawer do veículo', () => {
      TestBed.configureTestingModule({
        imports: [VeiculosPageComponent],
        providers: [
          { provide: VeiculosApi, useValue: { listAll: jest.fn(() => of([])), listTags: jest.fn(() => of([])) } },
          { provide: MoradoresApi, useValue: { list: jest.fn(() => of([])) } },
          { provide: ConfirmService, useValue: { ask: jest.fn(() => Promise.resolve(true)) } },
          { provide: AuthService, useValue: { porteiroInfo: () => ({ id_condominio: 3 }) } },
          { provide: GuaritaService, useValue: { listarGuaritas: () => of([]) } },
        ],
      });
      const tela = TestBed.createComponent(VeiculosPageComponent).componentInstance;
      tela.modalVeiculo.set(true);
      esc();
      expect(tela.modalVeiculo()).toBe(false);
    });
  });

  describe('Ocorrências', () => {
    it('Categorias/SLA (modal) fecha antes do drawer do formulário', () => {
      const api: any = {
        acesso: jest.fn(() => of({ operar: true, administrar: true, conversar: true })),
        list: jest.fn(() => of([])),
        categorias: jest.fn(() => of([])),
        funcionarios: jest.fn(() => of([])),
        listMessages: jest.fn(() => of([])),
      };
      TestBed.configureTestingModule({
        imports: [OcorrenciasPageComponent],
        providers: [
          provideRouter([]),
          { provide: OcorrenciasApi, useValue: api },
          { provide: ConfirmService, useValue: { ask: jest.fn(async () => true) } },
        ],
      });
      const tela = TestBed.createComponent(OcorrenciasPageComponent).componentInstance;
      tela.showForm = true;
      tela.showCategorias = true;
      esc();
      expect(tela.showCategorias).toBe(false);
      expect(tela.showForm).toBe(true);
      esc();
      expect(tela.showForm).toBe(false);
    });
  });
});
