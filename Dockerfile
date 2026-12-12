# syntax=docker/dockerfile:1
ARG NODE_BASE=node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f
FROM ${NODE_BASE} AS source
WORKDIR /opt/folio
COPY package.json package-lock.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages
COPY scripts ./scripts

FROM source AS build
COPY docs/screenshots ./docs/screenshots
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund
RUN npm run build

FROM source AS dependencies
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts --no-audit --no-fund --omit=dev

FROM ${NODE_BASE} AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4180 DATA_DIR=/data
WORKDIR /opt/folio
COPY --from=dependencies /opt/folio/node_modules ./node_modules
COPY --from=source /opt/folio/package.json ./
COPY --from=source /opt/folio/apps/server ./apps/server
COPY --from=source /opt/folio/apps/mcp ./apps/mcp
COPY --from=source /opt/folio/packages ./packages
COPY --from=build /opt/folio/apps/web/dist ./apps/web/dist
COPY --from=build /opt/folio/apps/site/dist ./apps/site/dist
RUN mkdir -p /data/vaults /data/state /data/config /data/backups && chown -R node:node /data && chmod 0700 /data /data/*
USER node
EXPOSE 4180
# A direct loopback request keeps the probe small and refuses redirects.
HEALTHCHECK --interval=30s --timeout=6s --start-period=20s --start-interval=3s --retries=3 CMD ["node","-e","require('node:http').get('http://127.0.0.1:'+process.env.PORT+'/readyz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1));setTimeout(()=>process.exit(1),4000).unref()"]
CMD ["node","apps/server/main.ts"]
