import { Component, DOCUMENT, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { NavbarComponent } from './navbar/navbar.component';
import { ErrorBannerComponent } from './components/error-banner/error-banner.component';
import { FooterComponent } from './components/footer/footer.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, NavbarComponent, ErrorBannerComponent, FooterComponent],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.scss']
})
export class AppComponent {
  // Tester pages come without the admin frame. Both areas are separate entry points.
  readonly testerPages = signal(/^\/test(\/|$)/.test(inject(DOCUMENT).location?.pathname ?? ''));
  title = 'OpenHD-Management-Frontend';
}
