FROM node:22-alpine

WORKDIR /app

# Install dependencies cleanly
COPY package.json package-lock.json ./
RUN npm ci

# Copy project source and build production frontend
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
COPY server ./server
RUN npm run build && chmod -R a+rX /app

# Hugging Face Spaces routes HTTPS + WebSocket (/ws) to port 7860
ENV PORT=7860
ENV HOST=0.0.0.0
EXPOSE 7860

CMD ["npm", "start"]
