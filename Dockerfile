FROM node:22-bookworm-slim AS build
WORKDIR /opt/bonds
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:22-bookworm-slim
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/var/lib/bonds DEMO_KEY_DIR=/var/lib/bond-keys
WORKDIR /opt/bonds
RUN mkdir -p /var/lib/bonds /var/lib/bond-keys && chown node:node /var/lib/bonds /var/lib/bond-keys
COPY --from=build /opt/bonds/node_modules ./node_modules
COPY --from=build /opt/bonds/dist ./dist
COPY server ./server
COPY src/demo-options.json src/permissions.json src/invoiceDefaults.mjs ./src/
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server/index.mjs"]
