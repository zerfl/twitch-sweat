FROM node:24-alpine

WORKDIR /usr/src/app
RUN corepack enable

COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile --prod

COPY src ./src

ENV NODE_ENV=production
USER node
CMD ["node", "src/main.ts"]
