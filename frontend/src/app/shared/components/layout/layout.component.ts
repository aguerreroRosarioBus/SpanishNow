import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { RouterOutlet, RouterLink, Router, NavigationCancel, NavigationEnd, NavigationError, ResolveEnd } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs/operators';
import { NavbarTopComponent } from '../navbar-top/navbar-top.component';
import { SidebarNavComponent } from '../sidebar-nav/sidebar-nav.component';
import { SettleDirective } from '../settle/settle.directive';
import { SkeletonComponent } from '../settle/skeleton.component';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-layout',
  standalone: true,
  imports: [SettleDirective, SkeletonComponent, TranslatePipe, RouterOutlet, RouterLink, NavbarTopComponent, SidebarNavComponent],
  templateUrl: './layout.component.html',
  styleUrl: './layout.component.scss'
})
export class LayoutComponent {
  private router = inject(Router);
  private authService = inject(AuthService);
  currentUser = this.authService.currentUser;
  impersonating = this.authService.impersonating;
  readonly year = new Date().getFullYear();

  private url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects)
    ),
    { initialValue: this.router.url }
  );

  /** Pantallas de acceso: sin barra lateral ni datos de usuario, con el pie público. */
  isAuthPage = computed(() => this.url().startsWith('/auth/'));
  /** El reproductor es el único lugar donde el contenido usa el ancho de 1180px. */
  isPlayer = computed(() => /^\/student\/course\/[^/]+\/play/.test(this.url()));
  isLiveRoom = computed(() => /^\/live\/\d+(?:\?|$)/.test(this.url()));
  isWorkspace = computed(() => this.isPlayer() || this.isLiveRoom());
  showSidebar = computed(() => !this.isAuthPage() && !!this.authService.currentUser());
  /** El pie público solo se ve fuera de la app autenticada. */
  showFooter = computed(() => !this.authService.currentUser() || this.isAuthPage());

  /** Cuenta las pantallas abiertas: cada una espera a tener sus datos y aparece completa. */
  activation = signal(0);
  private settle = viewChild(SettleDirective);
  private kept = 0;
  activated(): void { this.activation.update(count => count + 1); }

  userCollapsed = signal(false);
  /** En el reproductor la barra lateral se pliega sola. */
  sidebarCollapsed = computed(() => this.isWorkspace() || this.userCollapsed());
  sidebarOpen = signal(false);

  constructor() {
    this.router.events.subscribe(event => {
      if (event instanceof ResolveEnd) {
        // La pantalla nueva ya está descargada y todavía no reemplazó a la actual
        const path = (url: string) => url.split(/[?#]/)[0];
        this.kept = this.activation() && path(event.urlAfterRedirects) !== path(this.router.url) ? this.activation() : 0;
        if (this.kept) this.settle()?.keep();
      } else if (event instanceof NavigationEnd || event instanceof NavigationCancel || event instanceof NavigationError) {
        // Misma pantalla con otros datos (de una conversación a otra) o navegación fallida: no hubo `activate` que cierre la espera
        if (this.kept && this.kept === this.activation()) this.activated();
        this.kept = 0;
      }
    });
    // Al navegar en móvil se cierra el menú desplegable
    this.router.events.pipe(filter(e => e instanceof NavigationEnd)).subscribe(() => this.sidebarOpen.set(false));
  }

  stopImpersonating(): void {
    this.authService.stopImpersonating();
  }

  toggleSidebar(): void {
    this.sidebarOpen.update(v => !v);
  }

  toggleCollapse(): void {
    this.userCollapsed.update(v => !v);
  }
}
