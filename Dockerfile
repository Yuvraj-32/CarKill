FROM node:24-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Only what the game needs, so documents and videos never end up in the image.
COPY server ./server
COPY shared ./shared
COPY client ./client

USER node
EXPOSE 3000

CMD ["node", "server/index.js"]
