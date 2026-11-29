# API de Rebin (Node.js + Express + TypeScript)
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json vitest.config.ts ./
COPY src ./src
COPY scripts ./scripts
COPY tests ./tests
RUN npm run build

FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY db ./db
USER node
EXPOSE 3000
# Aplica las migraciones (se pueden repetir sin perder datos) y arranca la API.
CMD ["sh", "-c", "node dist/scripts/migrar.js && exec node dist/src/index.js"]
