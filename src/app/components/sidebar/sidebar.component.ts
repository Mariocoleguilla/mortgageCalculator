import { Component, Input, Output, EventEmitter, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterModule } from '@angular/router';
import { AuthService } from 'src/app/services/auth.service';
import { filter, firstValueFrom, Subscription } from 'rxjs';
import { MortgageService } from 'src/app/services/mortgage.service';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterModule],
  templateUrl: './sidebar.component.html',
  styleUrls: ['./sidebar.component.sass']
})
export class SidebarComponent implements OnInit, OnDestroy {
  @Input() isOpen = false;
  @Output() closeSidebar = new EventEmitter<void>();

  user: any = null;

  readonly links = [
    { route: '/table', icon: '📋', label: 'Tabla de amortización' },
    { route: '/simulator', icon: '📉', label: 'Amortización anticipada' },
    { route: '/prepay-vs-save', icon: '⚖️', label: '¿Amortizar o ahorrar?' },
    { route: '/savings-calculator', icon: '💰', label: 'Calculadora de ahorro' },
  ];
  private authSub!: Subscription;

  constructor(
    private authService: AuthService,
    private mortgageService: MortgageService,
    private router: Router
  ) {}

  ngOnInit(): void {
    this.authSub = this.authService.user$.subscribe(u => {
      this.user = u;
    });
  }

  ngOnDestroy(): void {
    this.authSub?.unsubscribe();
  }

  toggleSidebar(): void {
    this.isOpen = !this.isOpen;
  
    if (!this.isOpen) {
      this.closeSidebar.emit();
    }
  }

  /** On drawer-sized screens close the menu after picking a link; on desktop keep it pinned. */
  closeOnMobile(): void {
    if (window.innerWidth < 1024 && this.isOpen) {
      this.toggleSidebar();
    }
  }

  async login(): Promise<void> {
    try {
      await this.authService.loginWithGoogle();
      // Wait for the cloud data; if a mortgage was saved, leave the empty form for the tools
      await firstValueFrom(this.mortgageService.loading$.pipe(filter(loading => !loading)));
      if (this.mortgageService.hasMortgageData && this.router.url.startsWith('/home')) {
        this.router.navigate(['/features']);
      }
    } catch (error) {
      console.error('Sidebar Google Login failed:', error);
    }
  }

  async logout(): Promise<void> {
    try {
      await this.authService.logout();
      if (this.isOpen) {
        this.toggleSidebar();
      }
    } catch (error) {
      console.error('Sidebar Logout failed:', error);
    }
  }
}