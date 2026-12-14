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
(`website` in `docker-compose.yml`). Add `COMPOSE_PROFILES=website` to `.env`, then:

```bash
docker compose --profile website up -d --build
```

It has its own image: `website/Dockerfile` runs `npm run website:build` (Vite, then
the blog prerender) and copies the static output into nginx, so its first build takes a
few minutes longer than the app. It listens on **1021** (`WEBSITE_PORT`). The app
container and image are unchanged, and a plain `docker compose up` still starts the
app alone.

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
