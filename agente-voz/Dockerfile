FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY clientes ./clientes-ejemplo
ENV NODE_ENV=production PORT=8080 CLIENTES_DIR=/datos/clientes DATA_DIR=/datos/data
RUN mkdir -p /datos && chown node:node /datos
USER node
VOLUME ["/datos"]
EXPOSE 8080
CMD ["sh", "-c", "mkdir -p /datos/clientes /datos/data && [ -f /datos/clientes/demo.json ] || cp /app/clientes-ejemplo/demo.json /datos/clientes/; exec node src/server.js"]
