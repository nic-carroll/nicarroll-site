# Lightweight Node 22 Alpine container serving public static pages and Google SSO protected owner tools
FROM node:22-alpine
WORKDIR /app
COPY server.mjs ./
COPY public/ ./public/
COPY private/ ./private/
ENV NODE_ENV=production
ENV PORT=8080
USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
