# The site is code (this repository) plus content (a host directory). Neither is
# baked into an image: `build` renders on demand and `runtime` is nginx + config,
# with the rendered site mounted read-only. The build context is the repo root
# because the shell renders through the app's own files under `src/` — its token
# sheet, its typeface, its mark drawing and its connector marks — rather than
# copies of them.

FROM node:22-bookworm-slim AS build
WORKDIR /app

# Only the manifests first, so editing a page does not re-install the tree.
COPY package.json package-lock.json ./
# ELECTRON_SKIP_BINARY_DOWNLOAD: `npm ci` runs electron's postinstall, which
# fetches a ~100 MB binary this build never runs and the image would throw away.
# ponytail: the whole lockfile is installed, not a site-only one — the packages
# the build needs are already in it. Split out a `website/package.json` when the
# install time starts to matter.
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund

# The shell the build renders through. Posts and the output directory are mounted
# at run time, so this image carries no content and no rendered page. `site-head.mjs`
# is the second half of the build: the head every page writes.
COPY website ./website
COPY scripts/build-blog.mjs ./scripts/build-blog.mjs
COPY scripts/site-head.mjs ./scripts/site-head.mjs

# The app's own files the pages import (`website/vite.config.js` aliases `@` to
# `src/` for exactly this). Named one by one so the site image stays small and its
# cache survives app changes it does not read — which also means a page that
# imports something new from `src/` fails the build here instead of shipping a
# second copy of the drawing. Add the file when `npm test` or the build names it.
COPY src/styles/tokens.css ./src/styles/tokens.css
COPY src/assets/fonts/geist.woff2 ./src/assets/fonts/geist.woff2
COPY src/lib/markSvg.js ./src/lib/markSvg.js
COPY src/components/IntegrationMark.vue ./src/components/IntegrationMark.vue
COPY src/assets/connectors/maka.png ./src/assets/connectors/maka.png
COPY src/assets/connectors/habitify.png ./src/assets/connectors/habitify.png
COPY src/assets/connectors/orca.png ./src/assets/connectors/orca.png
COPY src/assets/connectors/treg.svg ./src/assets/connectors/treg.svg

# `docker compose run --rm site-build` (or `npm run website:publish`) renders the
# posts into the mounted `website/dist`, which nginx then serves.
CMD ["npm", "run", "website:build"]

FROM nginx:1.27-alpine
# Nothing but the config: `/usr/share/nginx/html` is the mounted site directory.
# The one config adds the 404 mapping and the immutable cache for generated media.
COPY website/nginx.conf /etc/nginx/conf.d/default.conf
# Generated images are a second mount, and it cannot sit inside the site mount: with
# a read-only root filesystem Docker would have to create that mount point inside the
# read-only site directory. `/srv/media` exists in the image for the mount to land on,
# and the config aliases `/blog/media/` to it.
RUN mkdir -p /srv/media
