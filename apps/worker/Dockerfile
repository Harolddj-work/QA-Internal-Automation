FROM node:22-bookworm

WORKDIR /app

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./

COPY apps/api/package.json apps/api/package.json
COPY apps/worker/package.json apps/worker/package.json
COPY packages/shared/package.json packages/shared/package.json

RUN npm ci --include=dev

RUN npm exec --workspace=apps/worker -- playwright install --with-deps chromium

COPY . .

RUN npm run build --workspace=apps/worker

ENV NODE_ENV=production
ENV QA_HEADLESS=true

RUN mkdir -p /app/apps/worker/artifacts \
    && chown -R node:node /app \
    && chmod -R a+rX /ms-playwright

USER node

WORKDIR /app/apps/worker

CMD ["node", "dist/index.js"]