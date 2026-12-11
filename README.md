# Akshit Kumar Lall Portfolio

Single-page portfolio site built with plain HTML, CSS, and JavaScript.

## Run locally

Use any local HTTP server from the project root:

```powershell
python -m http.server 3000
```

Then open http://localhost:3000

## Main files

- index.html: main portfolio page
- next-gen-camera.html: standalone Next Gen Camera page
- css/neo-brutal.css: main style overrides
- css/labs.css: styles for lab sub-pages
- js/video-manager.js: lazy-loading behavior for project videos
- assets/previews/: short, compressed clips + poster frames used by project cards (full videos load only in the project modal)
- projects.json: project card and modal data
- css/x-world.css + js/x-world.js (with js/x-world-land.js for the terrain, road and tree layout, and js/x-world-drive.js for the car, signposts and trees): one three.js scene (loaded lazily from the importmap) behind About, Reviews, the life timeline, Résumé and Contact. Scrolling flies the camera out of a cloud bank over a valley, dives to the car, drives it past one signpost per milestone, parks it at a lookout, then crosses the meadow to a boy daydreaming in the grass. css/x-journey.css styles the timeline cards. Assets: the car is assets/cardrift/mazda_rx7_stylised.glb; assets/meadow/ holds the boy cut-out, cloud bank, wind/birdsong loop and engine loop (ElevenLabs generations) and meadow-still.webp, the still shown for reduced motion and devices without WebGL2. Add `?md-q=high|medium|low|static` to force a quality tier or the still.
- robots.txt and sitemap.xml: search crawler access and public page URLs
- 404.html: GitHub Pages not-found response

## Contact

- Email: akshitkumarlal@gmail.com
- LinkedIn: https://linkedin.com/in/akshitkumarlall
- GitHub: https://github.com/akshit-python-programmer

## Adding media

- Images: add a `.webp` version (max ~1600px wide) and reference that instead of large PNG/JPG files.
- Images shown much smaller than their source get right-sized copies in `assets/x/` via `python3 -I tools/make_responsive.py .` (add new ones to that script, then use them with `srcset`/`sizes`).
- Icons: every page uses the local Font Awesome subset `assets/vendor/fontawesome/fa-x.css`. After adding a new `fa-*` icon anywhere, rebuild it with `python3 -I tools/fa_subset.py <fontawesome-free-7 dir> .`
- Project card video: create a small preview clip and poster, e.g.

```bash
ffmpeg -ss 0 -i input.mp4 -t 10 -an -vf "scale='min(640,iw)':-2,fps=24" -c:v libx264 -crf 30 -movflags +faststart assets/previews/name.mp4
ffmpeg -ss 1 -i assets/previews/name.mp4 -frames:v 1 -quality 70 assets/previews/name.webp
```
