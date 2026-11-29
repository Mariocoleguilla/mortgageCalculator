import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { MortgageService } from 'src/app/services/mortgage.service';

@Component({
  selector: 'app-features',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './features.component.html',
  styleUrls: ['./features.component.sass']
})
export class FeaturesComponent implements OnInit {
  formData: any = null;

  features = [
    {
      id: 'amortization-table',
      icon: '📋',
      title: 'Tabla de Amortización',
      description: 'Consulta el desglose detallado de cada cuota de tu hipoteca: capital, intereses y capital pendiente periodo a periodo.',
      route: '/table',
      color: '#4caf50'
    },
    {
      id: 'amortization-simulator',
      icon: '📉',
      title: 'Simulador de Amortización',
      description: 'Simula el impacto de una amortización anticipada sobre tu hipoteca y descubre cuánto puedes ahorrar en intereses.',
      route: '/simulator',
      color: '#2196f3'
    },
    {
      id: 'recurring-simulator',
      icon: '🔄',
      title: 'Simulador de Cuota Recurrente',
      description: 'Calcula el ahorro de aumentar tu cuota mensual con un pago extra periódico y ve cómo se reduce el plazo de tu hipoteca.',
      route: '/recurring-simulator',
      color: '#9c27b0'
    },
    {
      id: 'prepay-vs-save',
      icon: '⚖️',
      title: '¿Amortizar o ahorrar?',
      description: 'Compara si te compensa más adelantar dinero a la hipoteca o dejarlo en una cuenta remunerada, teniendo en cuenta su TIN, los impuestos y las comisiones.',
      route: '/prepay-vs-save',
      color: '#0d9488'
    },
    {
      id: 'savings-calculator',
      icon: '💰',
      title: 'Calculadora de Ahorro',
      description: 'Calcula cuánto dinero te sobra al mes tras pagar la cuota de la hipoteca y tus gastos comunes (luz, agua, comunidad, seguros, etc.).',
      route: '/savings-calculator',
      color: '#ff9800'
    }
  ];

  constructor(
    private router: Router,
    private mortgageService: MortgageService
  ) {}

  ngOnInit(): void {
    this.formData = this.mortgageService.formData.value;
  }

  navigateTo(route: string): void {
    this.router.navigate([route]);
  }
}
