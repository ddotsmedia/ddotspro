# One image recipe for every app: docker build -f infra/Dockerfile --build-arg APP=api .
# APP is web, api or worker. Images are built for ARM64 (Fargate Graviton).
FROM node:26-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /repo

FROM base AS build
ARG APP
COPY . .
RUN pnpm install --frozen-lockfile
RUN if [ "$APP" = "web" ]; then pnpm --filter @relay/web build; fi

FROM base AS run
ARG APP
ENV NODE_ENV=production APP=${APP}
# Staging keeps the whole workspace for simplicity; production will ship trimmed bundles.
COPY --from=build --chown=node /repo /repo
USER node
CMD ["sh", "-c", "exec pnpm --filter \"@relay/$APP\" start"]
