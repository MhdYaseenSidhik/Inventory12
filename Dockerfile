FROM node:20-alpine AS build
WORKDIR /app
COPY package.json ./
COPY scripts ./scripts
COPY public ./public
RUN node scripts/build.mjs

FROM node:20-alpine
WORKDIR /app
ENV PORT=8080
COPY --from=build /app/dist ./dist
COPY scripts/serve.mjs ./scripts/serve.mjs
COPY package.json ./
EXPOSE 8080
CMD ["node", "scripts/serve.mjs"]
