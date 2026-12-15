# Development image for the ODH app: the Vite dev server, which builds the odh-autocoder package
# first. The build context is the repository root, since the app needs the workspace package and
# the root lockfile. Run it with the compose files in this directory (see README.md).

FROM node:24 AS deps

WORKDIR /opt/app

COPY package*.json ./
# npm workspaces: every workspace's package.json must be present for `npm clean-install`
COPY packages/odh-autocoder/package.json packages/odh-autocoder/
COPY apps/odh-app/package.json apps/odh-app/
RUN npm clean-install

FROM deps AS dev

WORKDIR /opt/app

COPY packages/odh-autocoder packages/odh-autocoder
COPY apps/odh-app apps/odh-app

ENV NODE_ENV=development
# The dev server's port in the container (vite.config.ts defaults to 5190 outside one)
ENV DEV_SERVER_PORT=3000

EXPOSE 3000

CMD ["npm", "run", "dev:odh"]
