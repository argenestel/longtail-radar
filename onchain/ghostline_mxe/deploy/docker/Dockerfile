# The devnet operator: one bundled file (deploy/docker/up.sh builds dist/operator.cjs first).
FROM node:22-bookworm-slim
WORKDIR /app
COPY operator.cjs /app/operator.cjs
USER node
ENV NODE_ENV=production
CMD ["node", "/app/operator.cjs"]
