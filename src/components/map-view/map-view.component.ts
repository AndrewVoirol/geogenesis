import {
  Component,
  ChangeDetectionStrategy,
  input,
  AfterViewInit,
  OnDestroy,
  ElementRef,
  viewChild,
  effect,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import * as d3 from 'd3';
import * as topojson from 'topojson-client';

// ─── Raw projection math ─────────────────────────────────────

function orthoRaw(lambda: number, phi: number): [number, number] {
  return [Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

function equiRaw(lambda: number, phi: number): [number, number] {
  return [lambda, phi];
}

// ─── Component ───────────────────────────────────────────────

@Component({
  selector: 'app-map-view',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './map-view.component.html',
  styleUrls: ['./map-view.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full h-full' },
})
export class MapViewComponent implements AfterViewInit, OnDestroy {
  // ── Inputs ──
  theme = input<'light' | 'dark'>('dark');
  isUnfolded = input.required<boolean>();

  // ── Template refs ──
  globeContainer = viewChild<ElementRef<HTMLDivElement>>('globeContainer');

  // ── Public signals ──
  unfoldProgress = signal(0);

  // ── Projections & paths ──
  private svg!: d3.Selection<SVGSVGElement, unknown, null, undefined>;
  private projectionMutate!: (...args: any[]) => d3.GeoProjection;
  private projection!: d3.GeoProjection;
  private path!: d3.GeoPath;

  // ── SVG elements ──
  private clipRect!: d3.Selection<SVGRectElement, any, null, undefined>;
  private outlineRect!: d3.Selection<SVGRectElement, any, null, undefined>;
  private graticuleEl!: d3.Selection<SVGPathElement, any, null, undefined>;
  private backLandEl!: d3.Selection<SVGPathElement, any, null, undefined>;
  private frontLandEl!: d3.Selection<SVGPathElement, any, null, undefined>;

  // ── Country data ──
  private allCountries: any;
  private countryFeatures: any[] = [];
  private centroids = new Map<any, [number, number]>();

  // ── State ──
  private clipId = `gc-${Math.random().toString(36).slice(2, 9)}`;

  /**
   * When true, clipAngle(90) is active on the main projection for clean
   * globe hemisphere rendering. During transition, this is toggled off
   * with a DELAY (not instant) to prevent the visual "snap."
   */
  private useGlobeClip = true;

  private idleTimer: d3.Timer | undefined;
  private animationTimer: d3.Timer | undefined;
  private world: any;
  private resizeObserver!: ResizeObserver;
  private width = signal(0);
  private height = signal(0);
  private currentT = 0;
  private currentRotation: [number, number, number] = [0, -20, 0];
  private initialized = false;

  // ── Constructor ──
  constructor() {
    effect(() => {
      this.theme();
      if (this.initialized) this.applyStyles();
    });
    effect(() => {
      const u = this.isUnfolded();
      if (this.initialized) this.animateTransition(u);
    });
    effect(() => {
      this.width();
      this.height();
      if (this.initialized) this.handleResize();
    });
  }

  // ── Lifecycle ──

  async ngAfterViewInit(): Promise<void> {
    try {
      this.world = await d3.json(
        'https://unpkg.com/world-atlas@2/countries-110m.json'
      );
      const container = this.globeContainer()?.nativeElement;
      if (!container) return;

      this.resizeObserver = new ResizeObserver((entries) => {
        if (entries[0]) {
          const { width, height } = entries[0].contentRect;
          this.width.set(width);
          this.height.set(height);
        }
      });
      this.resizeObserver.observe(container);

      const rect = container.getBoundingClientRect();
      this.width.set(rect.width);
      this.height.set(rect.height);

      this.prepareData();
      this.initProjection();
      this.initSvg(container);
      this.setupDrag();
      this.startIdleRotation();
      this.initialized = true;
      this.renderFrame();

      if (this.isUnfolded()) {
        this.animateTransition(true);
      }
    } catch (error) {
      console.error('Failed to load world data:', error);
    }
  }

  ngOnDestroy(): void {
    this.idleTimer?.stop();
    this.animationTimer?.stop();
    this.resizeObserver?.disconnect();
  }

  // ── Data ──

  private prepareData(): void {
    // @ts-ignore
    this.allCountries = topojson.feature(
      this.world,
      this.world.objects.countries
    );
    this.countryFeatures = this.allCountries.features;
    for (const f of this.countryFeatures) {
      this.centroids.set(f, d3.geoCentroid(f));
    }
  }

  // ── Projection ──

  private initProjection(): void {
    this.projectionMutate = d3.geoProjectionMutator((t: number) => {
      return (lambda: number, phi: number): [number, number] => {
        const o = orthoRaw(lambda, phi);
        const e = equiRaw(lambda, phi);
        return [
          (1 - t) * o[0] + t * e[0],
          (1 - t) * o[1] + t * e[1],
        ];
      };
    });

    this.projection = this.projectionMutate(0)
      .scale(this.getScale(0))
      .translate([this.width() / 2, this.height() / 2])
      .precision(0.3)
      .rotate(this.currentRotation);
    // clipAngle(90) is set by startIdleRotation()

    this.path = d3.geoPath().projection(this.projection);
  }

  private getScale(t: number): number {
    const w = this.width();
    const h = this.height();
    const minDim = Math.min(w, h);
    const orthoScale = minDim / 2.2;
    const equiScale =
      Math.min(w / (2 * Math.PI), h / Math.PI) * 0.85;
    return orthoScale + (equiScale - orthoScale) * t;
  }

  /**
   * Projection center in [longitude, latitude] degrees.
   * D3 convention: rotate([λ, φ]) centers the projection on [-λ, -φ].
   */
  private getCenter(): [number, number] {
    const r = this.projection.rotate();
    return [-r[0], -r[1]];
  }

  // ── SVG scaffold ──

  private initSvg(container: HTMLDivElement): void {
    const w = this.width();
    const h = this.height();

    this.svg = d3
      .select(container)
      .append('svg')
      .attr('width', w)
      .attr('height', h);

    // ClipPath rect (circle → rectangle morph)
    const defs = this.svg.append('defs');
    this.clipRect = defs
      .append('clipPath')
      .attr('id', this.clipId)
      .append('rect');

    // Clipped content group
    const content = this.svg
      .append('g')
      .attr('clip-path', `url(#${this.clipId})`);

    // Graticule
    this.graticuleEl = content
      .append('path')
      .datum(d3.geoGraticule10())
      .attr('fill', 'none');

    // Back hemisphere countries (below front)
    this.backLandEl = content.append('path');

    // Front hemisphere countries (on top)
    this.frontLandEl = content.append('path');

    // Visible outline frame (NOT inside clip)
    this.outlineRect = this.svg.append('rect').attr('fill', 'none');
  }

  // ── Rendering ──

  private renderFrame(): void {
    this.updateOutline();
    this.updatePaths();
    this.applyStyles();
  }

  /**
   * Morph outline from circle (globe) to rectangle (flat map).
   * Uses SVG <rect> with interpolated rx/ry for the circle→rectangle transition.
   */
  private updateOutline(): void {
    const t = this.currentT;
    const w = this.width();
    const h = this.height();
    const R = this.getScale(0);
    const equiS = this.getScale(1);
    const mapW = equiS * 2 * Math.PI;
    const mapH = equiS * Math.PI;

    const rectW = 2 * R + (mapW - 2 * R) * t;
    const rectH = 2 * R + (mapH - 2 * R) * t;
    const rx = R * (1 - t) + 3 * t;
    const ry = rx;
    const x = w / 2 - rectW / 2;
    const y = h / 2 - rectH / 2;

    // Clip (1px padding for anti-aliasing)
    this.clipRect
      .attr('x', x - 1)
      .attr('y', y - 1)
      .attr('width', rectW + 2)
      .attr('height', rectH + 2)
      .attr('rx', rx + 1)
      .attr('ry', ry + 1);

    // Visible stroke
    this.outlineRect
      .attr('x', x)
      .attr('y', y)
      .attr('width', rectW)
      .attr('height', rectH)
      .attr('rx', rx)
      .attr('ry', ry);
  }

  /**
   * Render map paths.
   *
   * Three modes:
   * - GLOBE (useGlobeClip=true): clipAngle(90) active. Single merged path.
   *   Clean horizon clipping, no dissolving at edges.
   * - TRANSITION: No clipAngle. Hemisphere split with WIDE threshold (100°)
   *   to prevent countries from popping out at the boundary.
   * - FLAT (t > 0.95): No clipAngle. All countries in one path.
   */
  private updatePaths(): void {
    if (!this.svg) return;
    const t = this.currentT;

    // Graticule
    this.graticuleEl.attr('d', this.path);

    if (this.useGlobeClip) {
      // ─── GLOBE MODE ───
      // clipAngle(90) handles hemisphere visibility.
      // Single merged path — all countries together.
      this.frontLandEl
        .datum(this.allCountries)
        .attr('d', this.path);
      this.backLandEl.attr('d', null);
      return;
    }

    if (t > 0.95) {
      // ─── FLAT MODE ───
      // Projection is ≥95% equirectangular. All countries visible.
      this.frontLandEl
        .datum(this.allCountries)
        .attr('d', this.path);
      this.backLandEl.attr('d', null);
      return;
    }

    // ─── TRANSITION MODE ───
    // No clipAngle. Countries split into front/back with a WIDE 100°
    // threshold. This keeps countries 10° past the visual horizon in
    // the "front" group, preventing the pop when a country's centroid
    // crosses the 90° boundary during the rotation animation.
    const center = this.getCenter();
    const frontThreshold = (100 * Math.PI) / 180;

    const front: any[] = [];
    const back: any[] = [];

    for (const f of this.countryFeatures) {
      const c = this.centroids.get(f)!;
      const dist = d3.geoDistance(c, center);
      (dist <= frontThreshold ? front : back).push(f);
    }

    this.frontLandEl
      .datum({ type: 'FeatureCollection', features: front } as any)
      .attr('d', this.path);

    if (t > 0.2) {
      this.backLandEl
        .datum({ type: 'FeatureCollection', features: back } as any)
        .attr('d', this.path);
    } else {
      this.backLandEl.attr('d', null);
    }
  }

  /** Apply fills, strokes, opacities based on theme and transition progress. */
  private applyStyles(): void {
    if (!this.svg) return;
    const isDark = this.theme() === 'dark';
    const t = this.currentT;

    // ── Outline ──
    const outlineAlpha = isDark ? 0.18 - t * 0.04 : 0.14 - t * 0.03;
    this.outlineRect
      .attr(
        'stroke',
        isDark
          ? `rgba(255,255,255,${outlineAlpha.toFixed(3)})`
          : `rgba(0,0,0,${outlineAlpha.toFixed(3)})`
      )
      .attr('stroke-width', 1.5);

    // ── Graticule ──
    const gratAlpha = isDark ? 0.05 + t * 0.14 : 0.04 + t * 0.11;
    this.graticuleEl
      .attr(
        'stroke',
        isDark
          ? `rgba(255,255,255,${gratAlpha.toFixed(3)})`
          : `rgba(0,0,0,${gratAlpha.toFixed(3)})`
      )
      .attr('stroke-width', 0.4);

    // ── Land ──
    const landColor = isDark ? '#e0e0e0' : '#1a1a2e';
    this.frontLandEl.attr('fill', landColor).attr('opacity', 1);

    // Back hemisphere: fades in during the transition.
    const backAlpha =
      t < 0.25 ? 0 : Math.min(1, (t - 0.25) / 0.4);
    this.backLandEl
      .attr('fill', landColor)
      .attr('opacity', backAlpha);
  }

  // ── Transition animation ──

  /**
   * Animate between globe (t=0) and flat map (t=1).
   *
   * Key design decisions:
   * 1. ROTATION: The globe's LONGITUDE is preserved — the map unfolds from
   *    whatever the globe was showing. Only the latitude TILT is leveled
   *    (to produce a horizontally level flat map). This eliminates the
   *    "snap to Pacific" that occurred when forcing rotation to [0,0,0].
   *
   * 2. CLIP SWITCH: clipAngle(90) is NOT removed instantly. It's kept for
   *    the first ~8% of elapsed time (when the projection is 99.8%
   *    orthographic), then removed. This prevents the one-frame "snap"
   *    where countries change appearance due to clip removal.
   *
   * 3. FOLD-BACK: Near the end of a fold-back (last 8%), clipAngle(90)
   *    is RESTORED early so the globe re-enters clean rendering smoothly.
   */
  private animateTransition(unfold: boolean): void {
    const endT = unfold ? 1 : 0;
    if (Math.abs(this.currentT - endT) < 0.001) {
      // Already at target state — restart idle if needed
      if (!unfold && this.currentT < 0.01 && !this.idleTimer) {
        this.startIdleRotation();
      }
      return;
    }

    this.animationTimer?.stop();
    this.idleTimer?.stop();

    const startT = this.currentT;
    const startRotation = [...this.projection.rotate()] as [
      number,
      number,
      number,
    ];

    // ────────────────────────────────────────────────────────────
    // ROTATION FIX: Keep the current LONGITUDE. Only level the
    // latitude tilt. The flat map will be centered on whatever
    // meridian the globe was showing — no jarring snap across
    // the Pacific or Atlantic.
    // ────────────────────────────────────────────────────────────
    const endRotation: [number, number, number] = unfold
      ? [startRotation[0], 0, 0] // Keep longitude, level tilt
      : [startRotation[0], -20, 0]; // Keep longitude, add natural tilt

    const duration = 2200;

    this.animationTimer = d3.timer((elapsed) => {
      const raw = Math.min(1, elapsed / duration);
      const eased = d3.easeCubicInOut(raw);

      this.currentT = startT + (endT - startT) * eased;

      // ── Delayed clip mode switching ──
      // UNFOLD: keep clipAngle(90) for first ~8% of elapsed time.
      // At raw=0.08, eased ≈ 0.002, so the projection is 99.8%
      // orthographic. The visual change from removing clipAngle
      // is imperceptible.
      if (unfold && this.useGlobeClip && raw > 0.08) {
        this.useGlobeClip = false;
        this.projection.clipAngle(null);
      }

      // FOLD: restore clipAngle(90) near the end (last 8%).
      // At raw=0.92, eased ≈ 0.998, so t ≈ 0.002. The projection
      // is 99.8% orthographic — safe to switch back.
      if (!unfold && !this.useGlobeClip && raw > 0.92) {
        this.useGlobeClip = true;
        this.projection.clipAngle(90);
      }

      // Update blended projection
      this.projectionMutate(this.currentT);

      // Interpolate rotation (longitude stays fixed, tilt levels)
      const r: [number, number, number] = [
        startRotation[0] +
          (endRotation[0] - startRotation[0]) * eased,
        startRotation[1] +
          (endRotation[1] - startRotation[1]) * eased,
        startRotation[2] +
          (endRotation[2] - startRotation[2]) * eased,
      ];

      this.projection
        .scale(this.getScale(this.currentT))
        .translate([this.width() / 2, this.height() / 2])
        .rotate(r);

      this.currentRotation = r;
      this.unfoldProgress.set(this.currentT);
      this.renderFrame();

      if (raw >= 1) {
        this.animationTimer!.stop();
        if (!unfold) {
          this.startIdleRotation();
        }
      }
    });
  }

  // ── Idle rotation ──

  private startIdleRotation(): void {
    this.idleTimer?.stop();

    // Restore clipAngle(90) for clean globe rendering.
    this.useGlobeClip = true;
    this.projection.clipAngle(90);

    this.idleTimer = d3.timer(() => {
      const rotate = this.projection.rotate();
      this.currentRotation = [
        rotate[0] + 0.06,
        rotate[1],
        rotate[2],
      ];
      this.projection.rotate(this.currentRotation);
      this.updatePaths();
    });
  }

  // ── Drag ──

  private setupDrag(): void {
    const drag = d3
      .drag<SVGSVGElement, unknown>()
      .on('start', () => {
        this.idleTimer?.stop();
      })
      .on('drag', (event) => {
        const rotate = this.projection.rotate();
        const k = 75 / this.projection.scale();
        this.currentRotation = [
          rotate[0] + event.dx * k,
          rotate[1] - event.dy * k,
          rotate[2],
        ];
        this.projection.rotate(this.currentRotation);
        this.updatePaths();
      })
      .on('end', () => {
        if (this.currentT < 0.01) {
          this.startIdleRotation();
        }
      });

    // @ts-ignore
    this.svg.call(drag);
  }

  // ── Resize ──

  private handleResize(): void {
    const w = this.width();
    const h = this.height();

    this.projection
      .scale(this.getScale(this.currentT))
      .translate([w / 2, h / 2]);

    this.svg?.attr('width', w).attr('height', h);
    this.renderFrame();
  }
}