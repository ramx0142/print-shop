# Node LTS on Debian — includes glibc that better-sqlite3's prebuilt binaries target,
# so npm install won't need to compile anything.
FROM node:20-bookworm-slim

WORKDIR /app

# Only manifest files first, so Docker caches the npm install layer between deploys.
COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
