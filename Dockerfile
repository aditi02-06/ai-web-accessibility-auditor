FROM node:22-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package*.json ./
RUN npm ci --include=dev && npx playwright install --with-deps chromium

COPY . .
RUN npm run build \
  && npm prune --omit=dev \
  && groupadd --system --gid 10001 accessai \
  && useradd --system --uid 10001 --gid accessai --create-home accessai \
  && chown -R accessai:accessai /app /ms-playwright

USER 10001:10001
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=8080
EXPOSE 8080
CMD ["npm", "run", "start", "--", "--hostname", "0.0.0.0"]