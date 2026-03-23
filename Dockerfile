FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY . .
EXPOSE 3457
ENV PORT=3457
CMD ["npx", "tsx", "server.ts"]
