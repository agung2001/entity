[← README](../README.md)

# Deploy the server (Docker)

```bash
cp .env.example .env        # set ENTITY_ADMIN_EMAIL + a long ENTITY_ADMIN_PASSWORD
docker compose up -d --build
docker compose logs -f entity
```

```mermaid
flowchart LR
  U["Browser<br/>https://entity.example.com"] --> N["nginx<br/>TLS + Host + X-Forwarded-Proto"]
  N -->|"127.0.0.1:1020"| E["entity container<br/>uid 10001 · read-only rootfs"]
  E --> V["named volume entity-data → /data"]
  E -.->|"/__entity/events, buffering off"| U
```

The admin account is created only while the account store is empty. Add teammates from
the container (the password is read from the environment, never argv):

```bash
docker compose exec -e ENTITY_NEW_PASSWORD='a long password' entity \
  node server/users.cjs add teammate@example.com "Teammate"
```

Then sign in, create a workspace, and add the teammate's email under Workspace
settings → Members. The **email** is the identity — it is what their account signs
in with and what the roster matches, so a row without one grants nothing. Clients
connect with **Connect remote** — see [Remote workspaces](remote-sync.md).

A server-wide `admin`/`owner` account may open **every** workspace on the server;
a `member` sees only the workspaces whose roster names their email. Give admin only
to someone who should reach all of them:

## The published image

Tagged builds publish to GitHub Container Registry:

```bash
docker pull ghcr.io/agung2001/entity:v0.0.1
```

Use it as the `image:` in a compose file (or `docker run`) instead of building locally.
The image is `linux/amd64` and runs as uid 10001 with no writable root filesystem;
mount `/data` for workspaces and keep the same `ENTITY_ADMIN_*` and
`ENTITY_SECURE_COOKIE` settings as the compose example. If the GHCR package is private,
either authenticate with `docker login ghcr.io` or make the package public in its
GitHub package settings.

## The marketing site (optional)

`website/` is the marketing site, served by a profile-gated nginx container
(`website` in `docker-compose.yml`). The image is nginx and one config: it carries no
content and no pages, so publishing a post never rebuilds it.

```bash
npm run website:publish                        # render the pages (first run builds the renderer)
docker compose --profile website up -d --build # serve them on 1021
```

`npm run website:publish` runs the renderer as a one-shot container (`site-build`, its
own profile, never started by `up`). It reads `WEBSITE_POSTS_DIR`, writes
`WEBSITE_DIST_DIR`, and the site is live the moment it exits — nginx is already serving
that directory. It also **requires `WEBSITE_URL`** (your real origin, no trailing
slash), because the canonical tags, the sitemap, `robots.txt`, the RSS feed and the
social card URLs are absolute: compose refuses to start the build without it rather
than publishing pages that point at the reserved `entity.example.com` host. Generated images are served from `WEBSITE_MEDIA_DIR` with a one-year
immutable cache. All three are host paths: set them in `.env`, keep them outside this
checkout, and let the backup job cover them. The container's healthcheck fails until the
first successful publish, which is the honest state for an empty site.

Google Analytics 4 is opt-in at build time: set `WEBSITE_GA_ID=G-…` (or a `GT-…`
Google Tag ID, or a `GTM-…` Google Tag Manager container ID) in the host's untracked
`.env` before `npm run website:publish`.
Leave it empty to ship no tag; an invalid value is ignored with a warning. The ID is
never committed to this public repository. If a Content-Security-Policy is ever added
to `website/nginx.conf`, allow `https://www.googletagmanager.com` for scripts and
`https://*.google-analytics.com` / `https://*.analytics.google.com` for collection.

The site's own nginx (`website/nginx.conf`) is the one place its bytes are handled: it
compresses HTML, CSS, JS, SVG and XML, gives a fingerprinted bundle a year and the
hand-named screenshots a week, and marks every document `no-cache` — a page names the
bundles it was built with, so a cached document outlives its own files. A proxy in front
of it therefore does not have to compress anything, and a deploy is picked up on the next
request rather than whenever a browser decides to look again.

It listens on **1021** (`WEBSITE_PORT`). The app container and image are unchanged, and
a plain `docker compose up` still starts the app alone.

## Same domain as the app

The site can share the app's hostname: the site owns `/`, the app moves to `/app`. The
renderer reads that prefix off the URL at startup, so `npm run dev` stays at `/` and a
self-hosted install at the root is unchanged. `scripts/deploy.sh up` starts both.

| path | upstream | |
| --- | --- | --- |
| `/` | 1021 | the static site |
| `/app` | 1020 | leave the prefix on — the server accepts `/app/…` |
| `/__entity` | 1020 | SSE — buffering off, HTTP/1.1 |
| `/api` | 1020 | the desktop client's remote sync |

```nginx
location /app/ {
  proxy_pass http://127.0.0.1:1020;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto https;
}

location /__entity/ {
  proxy_pass http://127.0.0.1:1020;
  proxy_http_version 1.1;
  proxy_set_header Host $host;
  proxy_buffering off;   # /__entity/events
}

location /api/ {
  proxy_pass http://127.0.0.1:1020;
  proxy_set_header Host $host;
}

location / {
  proxy_pass http://127.0.0.1:1021;
}
```

In nginx proxy manager these are custom locations on the one proxy host, forwarded to
the host's LAN address (the proxy container cannot see `127.0.0.1:1021`): `/app` →
1020, `/__entity` → 1020 with `proxy_buffering off`, `/api` → 1020, and `/` → 1021.
No rewrite: the server strips `/app` itself.

## Reverse proxy

`docker-compose.yml` publishes **port 1020** (and 1021 for the optional site). Point nginx
at the app:

```nginx
proxy_pass http://127.0.0.1:1020;
proxy_set_header Host $host;
proxy_set_header X-Forwarded-Proto https;
proxy_buffering off;   # for /__entity/events
```

Keep `ENTITY_SECURE_COOKIE=true` behind TLS.

## What the image is

- uid **10001**, read-only root filesystem, tmpfs `/tmp`, `cap_drop: ALL`,
  `no-new-privileges`.
- Production Node modules only (the ZIP backup path needs `yazl` and `unzipper`), no
  build tooling.
- Data is the named volume `entity-data` at `/data` (`ENTITY_HOME`).
- No harness binaries: chat runs happen in the desktop app, and a terminal is not
  offered server-side. The server is for files, entities, members and sync.

## Related

- [Remote workspaces](remote-sync.md)
- [Security](security.md)
- [Quickstart](quickstart.md) — the desktop side
