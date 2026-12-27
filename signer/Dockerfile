FROM node:22-slim
RUN mkdir -p /key /run/sign && chown 20001:20001 /key /run/sign && chmod 700 /key
# Only to draw the QR code of a meeting-room code (qr.js). No install scripts.
RUN npm install --prefix /app --omit=dev --ignore-scripts --no-audit --no-fund qrcode@1.5.4
COPY sig.js signer.js pages.js qr.js release.pub spare.pub /app/
USER 20001:20001
CMD ["node", "/app/signer.js"]
