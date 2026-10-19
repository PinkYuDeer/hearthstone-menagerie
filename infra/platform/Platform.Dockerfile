FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY services/platform ./services/platform
COPY protocol ./protocol
COPY lib ./lib
COPY dist ./dist
ENV NODE_ENV=production
USER node
EXPOSE 4180
CMD ["node", "services/platform/main.ts"]
