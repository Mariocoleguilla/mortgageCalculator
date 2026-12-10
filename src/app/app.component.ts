import { Component, HostListener } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { HeaderComponent } from './components/header/header.component';
import { FooterComponent } from './components/footer/footer.component';
import { SidebarComponent } from './components/sidebar/sidebar.component';
import { filter } from 'rxjs';

@Component({
    selector: 'app-root',
    templateUrl: './app.component.html',
    styleUrls: ['./app.component.sass'],
    standalone: true,
    imports: [RouterOutlet, HeaderComponent, FooterComponent, SidebarComponent],
})
export class AppComponent {
  isSidebarOpen = false;

  constructor(router: Router) {
    // Close the drawer on small screens after navigating (scrolling to top is done by the router)
    router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => {
      if (window.innerWidth < 1024) {
        this.isSidebarOpen = false;
      }
    });
  }

  toggleSidebar() {
    this.isSidebarOpen = !this.isSidebarOpen;
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.isSidebarOpen = false;
  }
}
