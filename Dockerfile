# API container for Render (or any Docker host). Builds only apps/api and packages/shared;
# the Expo apps and the admin console are not part of the image.
FROM node:22-slim

# Prisma's query engine needs OpenSSL.
RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Every workspace manifest is copied so the lockfile validates; only the API's dependencies are installed.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/ui/package.json packages/ui/
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY apps/member/package.json apps/member/
COPY apps/trainer/package.json apps/trainer/
RUN npm ci --include=dev --workspace @gym/api --workspace @gym/shared --ignore-scripts

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN cd apps/api && npx prisma generate

ENV NODE_ENV=production
# Render sets PORT; 10000 is its default.
ENV PORT=10000
EXPOSE 10000
CMD ["npm", "run", "start", "--workspace", "@gym/api"]
