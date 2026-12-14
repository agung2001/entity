# The marketing site: the same Vite build `npm run website:build` runs here,
# baked into an nginx image. The build context is the repo root, because the
# site imports the app's token sheet and its typeface from `src/`.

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

# Every file the build reads: the site itself (its two vite configs live in it),
# the tokens it imports, the font that sheet points at, and the build script.
COPY website ./website
COPY src/styles/tokens.css ./src/styles/tokens.css
COPY src/assets/fonts/geist.woff2 ./src/assets/fonts/geist.woff2
COPY scripts/build-blog.mjs ./scripts/build-blog.mjs

RUN npm run website:build

FROM nginx:1.27-alpine
# `dist/` is already a static tree: index.html, blog/, assets/, 404.html, rss.xml.
# The one config file adds nothing but the 404 mapping; the compose service runs
# this read-only.
COPY website/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/website/dist /usr/share/nginx/html
