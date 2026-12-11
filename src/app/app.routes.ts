import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { FormMortgageComponent } from './components/form-mortgage/form-mortgage.component';
import { mortgageDataGuard } from './guards/mortgage-data.guard';

/** The mortgage form is the landing page; every tool is loaded on demand. */
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  { path: 'home', component: FormMortgageComponent, title: 'Calcula tu hipoteca' },
  {
    path: '',
    canActivateChild: [mortgageDataGuard],
    children: [
      {
        path: 'features',
        title: 'Herramientas',
        loadComponent: () => import('./components/features/features.component').then(m => m.FeaturesComponent),
      },
      {
        path: 'table',
        title: 'Tabla de amortización',
        loadComponent: () => import('./components/mortgage-amortization-table/mortgage-amortization-table.component')
          .then(m => m.MortgageAmortizationTableComponent),
      },
      {
        path: 'simulator',
        title: 'Amortización anticipada',
        loadComponent: () => import('./components/prepayment-simulator/prepayment-simulator.component')
          .then(m => m.PrepaymentSimulatorComponent),
      },
      // Old link of the recurring-payment simulator, now a mode of the prepayment simulator
      {
        path: 'recurring-simulator',
        redirectTo: () => inject(Router).createUrlTree(['/simulator'], { queryParams: { modo: 'periodico' } }),
      },
      {
        path: 'prepay-vs-save',
        title: '¿Amortizar o ahorrar?',
        loadComponent: () => import('./components/prepay-vs-save/prepay-vs-save.component').then(m => m.PrepayVsSaveComponent),
      },
      {
        path: 'savings-calculator',
        title: 'Calculadora de ahorro',
        loadComponent: () => import('./components/savings-calculator/savings-calculator.component')
          .then(m => m.SavingsCalculatorComponent),
      },
    ],
  },
  {
    path: '**',
    title: 'Página no encontrada',
    loadComponent: () => import('./components/error/error.component').then(m => m.ErrorComponent),
  },
];
