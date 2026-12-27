FROM node:22-slim
RUN mkdir -p /key /run/sign && chown 20001:20001 /key /run/sign && chmod 700 /key
# To draw the QR code of a meeting-room code (qr.js), and to check a passkey (browsers.js). No install scripts.
RUN npm install --prefix /app --omit=dev --ignore-scripts --no-audit --no-fund qrcode@1.5.4 @simplewebauthn/server@14.2.1
COPY sig.js signer.js pages.js qr.js browsers.js release.pub spare.pub /app/
USER 20001:20001
CMD ["node", "/app/signer.js"]
