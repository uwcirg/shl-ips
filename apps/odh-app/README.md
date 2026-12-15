# odh-app

A standalone page for recording health-related work information. The user describes their current and past jobs in their own words. Each one is matched to standard occupation and industry codes by the NIOSH autocoder, and the user reviews the codes before saving. The result can be downloaded as a FHIR R4 Bundle of [Occupational Data for Health](http://hl7.org/fhir/us/odh/) Observations.

A dropdown above the form switches between the package's job coders. One gives each job separate occupation and industry fields (`JobFieldsCoder`). The other, which is experimental, codes one free-text description as both (`JobDescriptionCoder`). Values entered so far are kept when switching. To offer another coder, add it to `JOB_CODERS` in `src/routes/+page.svelte`.

The form and the autocoder endpoint come from [`odh-autocoder`](../../packages/odh-autocoder). This app only adds the page, its own secrets, an access check, and the coder choice. It has no accounts, storage or other features of the main app.

## Setup

```bash
cp .env.example .env   # then set AUTOCODER_API_KEY
```

| Variable | |
|---|---|
| `AUTOCODER_API_KEY` | Required. NIOSH autocoder subscription key. Read on the server at runtime and never sent to the browser. |
| `AUTOCODER_API_URL` | Optional. Autocoder endpoint; defaults to the staging instance. |
| `ORIGIN` | Production behind a proxy: the app's public URL, for example `https://odh.example.org` |

Never commit `.env`.

## Running

From the repository root (this also builds the package):

```bash
npm install
npm run dev:odh      # http://localhost:5190
npm run build:odh    # production build in apps/odh-app/build
npm run test:odh
```

Or in this directory, once the package is built: `npm run dev`, `npm run build`, `npm test`, `npm run check`.

Running the production build:

```bash
node --env-file=.env build    # or set the variables in the environment; PORT defaults to 3000
```

### In Docker

The dev server can also run in a container. Run these from this directory, with `.env` set up as above. `Dockerfile` builds from the repository root, because the app needs the workspace package and the root lockfile. The repository is mounted into the container, so changes reload as they do outside it.

```bash
# On 127.0.0.1:${EXTERNAL_PORT:-5190}
docker compose -f docker-compose.yaml -f docker-compose.static-ingress.yaml up --build

# Behind Traefik, at https://${SERVER_NAME} (needs the external_web network)
docker compose -f docker-compose.yaml -f docker-compose.traefik-ingress.yaml up --build
```

| Variable (`.env`) | |
|---|---|
| `EXTERNAL_PORT` | Static ingress: the port to publish on, default 5190 |
| `SERVER_NAME` | Traefik ingress: the host name to route to the app. The dev server only accepts requests for this name and localhost. |
| `COMPOSE_PROJECT_NAME` | Traefik ingress: names the router, so each deployment on a host needs a different one |

`.env` isn't copied into the image (see `Dockerfile.dockerignore`). Compose passes it to the container at runtime.

## Access control

`/api/nio-autocoder` only answers requests that come from this app's own pages. It checks the browser's `Sec-Fetch-Site` header, falling back to `Origin` or `Referer` (see `src/lib/server/sameOrigin.ts`). Other websites can't use your API key quota through it. This isn't authentication, though: a script that sends those headers itself gets through. If the app is public and the quota matters, add rate limiting or real auth in `authorize`.

## Moving to its own repository

The app depends on `odh-autocoder` by version (`^0.1.0`), not by path. Once the package is published somewhere the new repository can install from, split this directory out:

```bash
git subtree split --prefix=apps/odh-app -b odh-app
```

Then add a registry config (`.npmrc`) if needed.
