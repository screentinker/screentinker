FROM node:22-slim
COPY relay.js sig.js emergency.pub spare.pub /app/
RUN mkdir /data && chown 20002:20002 /data
USER 20002:20002
CMD ["node", "/app/relay.js"]
