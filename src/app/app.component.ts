import { Component, HostListener } from '@angular/core';
import { AsyncPipe } from '@angular/common';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { HeaderComponent } from './components/header/header.component';
import { FooterComponent } from './components/footer/footer.component';
import { SidebarComponent } from './components/sidebar/sidebar.component';
import { filter } from 'rxjs';
import { MortgageService } from './services/mortgage.service';
import { AuthService } from './services/auth.service';

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.sass'],
    standalone: true,
    imports: [AsyncPipe, RouterOutlet, HeaderComponent, FooterComponent, SidebarComponent],
})
export class AppComponent {
  isSidebarOpen = false;
  /** Firebase is restoring the session or downloading the user's data. */
  readonly loading$ = this.mortgageService.loading$;
  readonly authReady$ = this.authService.authReady$;
  readonly cloudError$ = this.mortgageService.cloudError$;

  constructor(router: Router, private mortgageService: MortgageService, private authService: AuthService) {
    // Close the drawer on small screens after navigating (scrolling to top is done by the router)
    router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
      if (window.innerWidth < 1024) {
        this.isSidebarOpen = false;
      }
    });
  }

  dismissCloudError() {
    this.mortgageService.dismissCloudError();
  }

  toggleSidebar() {
    this.isSidebarOpen = !this.isSidebarOpen;
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.isSidebarOpen = false;
  }
}
