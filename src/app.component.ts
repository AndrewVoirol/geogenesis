
import { Component, ChangeDetectionStrategy, signal, effect, inject, Renderer2 } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { MapViewComponent } from './components/map-view/map-view.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [MapViewComponent],
  templateUrl: './app.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {
  private readonly document = inject(DOCUMENT);
  private readonly renderer = inject(Renderer2);

  theme = signal<'light' | 'dark'>('dark');
  isMapUnfolded = signal(false);

  constructor() {
    effect(() => {
      if (this.theme() === 'dark') {
        this.renderer.addClass(this.document.documentElement, 'dark');
      } else {
        this.renderer.removeClass(this.document.documentElement, 'dark');
      }
    });
  }

  toggleMapState(): void {
    this.isMapUnfolded.update(v => !v);
  }

  toggleTheme(): void {
    this.theme.update(current => (current === 'dark' ? 'light' : 'dark'));
  }
}
