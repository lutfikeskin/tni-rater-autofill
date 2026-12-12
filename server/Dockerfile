# The usage-log server only (no extension code, no dev dependencies): Node built-ins, the server's own files.
# Railway builds this (RAILWAY_DOCKERFILE_PATH=server/Dockerfile) and mounts its volume at /data.
# HOST=0.0.0.0 means the server refuses to start unless RATER_TOKEN is set (server/index.mjs,
# startupError): confirm the variable in Railway before deploying (docs/hosting.md).
#
# The process runs as root (the image's default). Running it as the image's `node` user
# (`USER node` before CMD) is the intended hardening, but not until the volume's ownership is
# verified: Railway mounts /data root-owned, and a non-root process that can't write there would
# lose every upload (500 "could not store events") instead of failing safe. Before adding
# `USER node`, check `ls -ld /data` and a test write as `node` in the running container (or add an
# entrypoint that chowns /data first), then redeploy and confirm /v1/events still stores.
FROM node:22-alpine
WORKDIR /app
COPY server/index.mjs server/dashboard.mjs server/sales.mjs server/agent-defaults.mjs server/address.mjs server/privacy.html server/
COPY server/service/provider.mjs server/service/requests.mjs server/service/schema.mjs server/service/sanitize.mjs server/service/
COPY server/service/capacity.mjs server/service/store.mjs server/service/respond.mjs server/service/export.mjs server/service/pages.mjs server/service/
COPY server/service/sessions.mjs server/service/ai-summary.mjs server/service/stats.mjs server/service/reader.mjs server/service/
# The event contract the server shares with the extension (src/usage-schema.js, no imports).
COPY src/usage-schema.js src/
# Railway's edge names the client in X-Real-IP: the upload rate limit counts by that address
# (otherwise every agent would share the edge's).
ENV HOST=0.0.0.0 DATA_DIR=/data NODE_ENV=production RATER_CLIENT_IP_HEADER=x-real-ip
CMD ["node", "server/index.mjs"]
