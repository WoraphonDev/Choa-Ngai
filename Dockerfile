# The image for both servers of KickRent (deploy/README.md): the main API (customer and shop sites) and the back office
# API, plus the built web pages that Caddy serves. One image, two commands (deploy/docker-compose.yml).
#   docker build --build-arg VITE_SITE_URL=https://example.com --build-arg UPLOAD_PUBLIC_URL=https://img.example.com -t chounngang .
# VITE_SITE_URL: the main site's address, for the back office's link to it (it lives on its own admin. domain).

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY vendor ./vendor
RUN npm ci --no-audit --no-fund
COPY . .
ARG VITE_SITE_URL=
ENV VITE_SITE_URL=$VITE_SITE_URL
# the bucket photos load from: the pages' CSP lets pictures come from this site and this address only (vite.config.js)
ARG UPLOAD_PUBLIC_URL=
ENV UPLOAD_PUBLIC_URL=$UPLOAD_PUBLIC_URL
# trial: every page says at its top that this is a trial site, and search engines keep none of it (src/trial-site.js). Empty: the real site
ARG SITE_KIND=
ENV SITE_KIND=$SITE_KIND
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# the web server: Caddy with the built pages (deploy/Caddyfile is mounted at run time)
FROM caddy:2-alpine AS web
COPY --from=build /app/dist /srv/dist

# the API servers (the default target)
FROM node:22-bookworm-slim AS app
ENV NODE_ENV=production
# Chromium and Thai fonts: the back office prints invoices to PDF with them (server/lib/invoice-pdf.js, QA M3).
# Chromium's sandbox needs to make namespaces, which Docker refuses by default: Chromium then stops with "No usable
# sandbox!" and no invoice is made. The back office container gets one more seccomp rule for this
# (deploy/seccomp-chromium.json, set in deploy/docker-compose.yml, FIX-29). Never answer that error with --no-sandbox.
# Debian's setuid helper (chromium-sandbox) is left out on purpose: Docker refuses it as well.
# Check on a server: docker compose exec admin node scripts/check-invoice-sandbox.mjs
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-noto-core fonts-thai-tlwg \
    && rm -rf /var/lib/apt/lists/*
ENV INVOICE_CHROMIUM=/usr/bin/chromium
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# mock-beam is left out on purpose (.dockerignore): nothing on the real site can pretend a payment
# the servers import shared code from src/ (choices, trips, money), the pretend PMS (left off in production) and db/
COPY --from=build /app/server ./server
COPY --from=build /app/src ./src
COPY --from=build /app/mock-pms ./mock-pms
COPY --from=build /app/db ./db
COPY --from=build /app/scripts/check-production-config.mjs ./scripts/check-production-config.mjs
COPY --from=build /app/scripts/check-invoice-sandbox.mjs ./scripts/check-invoice-sandbox.mjs
# moves files kept on the disk to the bucket (deploy/README.md, step 4)
COPY --from=build /app/scripts/storage/copy-to-bucket.mjs ./scripts/storage/copy-to-bucket.mjs
RUN mkdir -p /app/uploads && chown node:node /app/uploads
USER node
EXPOSE 8787 8789
CMD ["node", "server/index.js"]
