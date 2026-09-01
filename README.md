<div align="center">

![GeoGenesis — an interactive globe that unfolds into a flat map](screenshots/demo.gif)

# GeoGenesis (Angular 21)

An interactive D3 globe with a satisfying orthographic → equirectangular unfold animation. Drag to spin, click to flatten.

> **Part of the [Cartography Featured Project](https://andrewvoirol.com/work/cartography) on [andrewvoirol.com](https://andrewvoirol.com) • [Live Interactive Lab](https://andrewvoirol.com/lab/geogenesis)**

</div>

---

![Globe view in dark mode](screenshots/globe-dark.png)

## Quick Start

```bash
git clone https://github.com/andrewvoirol/geogenesis.git
cd geogenesis
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## How It Works

Drag the globe to explore. Hit **[ UNFOLD ]** to watch it smoothly morph into a flat equirectangular world map — the animation blends the two projections using a custom D3 projection mutator while the outline morphs from circle to rectangle via interpolated SVG `rx`/`ry`.

The globe preserves your current longitude during the transition (no jarring snap to the Pacific). `clipAngle(90)` switching is delayed to avoid single-frame visual pops at the hemisphere boundary.

Toggle light/dark mode with the switch in the top-right corner.

<div align="center">

| | |
|---|---|
| ![Unfolded flat map](screenshots/map-unfolded.png) | ![Light mode](screenshots/globe-light.png) |

</div>

## Tech Stack

| | |
|---|---|
| **Framework** | Angular 21 (standalone, zoneless) |
| **Visualization** | D3.js 7 + TopoJSON |
| **Styling** | Tailwind CSS 4 |
| **Build** | Angular CLI (`@angular/build`) |
| **Language** | TypeScript 5.9 |

## Project Structure

```
├── index.html              # Shell with star field CSS
├── index.tsx               # Angular bootstrap
├── index.css               # Tailwind entry
├── src/
│   ├── app.component.ts    # Root: theme toggle, unfold state
│   ├── app.component.html  # Layout, star background, controls
│   └── components/
│       └── map-view/       # D3 globe/map with projection blending
├── angular.json
├── tsconfig.json
└── postcss.config.js
```

## License

[MIT](LICENSE)
