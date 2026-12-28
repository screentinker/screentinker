#!/bin/bash
# Gets the certificate for this relay from ZeroSSL, and renews it by itself from then on (certbot.timer).
# ZeroSSL and not Let's Encrypt: old LG TVs (webOS 4) trust its root (USERTrust, good until 2038) and not Let's Encrypt's.
set -euo pipefail
NAME=${1:-lock.bytetinker.com}; CA=https://acme.zerossl.com/v2/DV90
MINE=$(ip -4 -o addr show scope global | awk '{sub("/.*","",$4);print $4;exit}'); AT=$(curl -fsS -m 10 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$NAME&type=A" | jq -r '[.Answer[]?|select(.type==1)|.data]|join(" ")')   # the public answer, not /etc/hosts
[ "$AT" = "$MINE" ] || { echo "$NAME points to '${AT:-nothing yet}', not to this server ($MINE). Add the DNS record first (grey cloud), wait a minute, try again."; exit 1; }
read -rp "Your email for ZeroSSL (they use it for the account and expiry warnings; going on accepts their terms): " MAIL
[[ "$MAIL" == *@*.* ]] || { echo "That is not an email address."; exit 1; }
E=$(curl -fsS -m 20 --data-urlencode "email=$MAIL" https://api.zerossl.com/acme/eab-credentials-email) || { echo "ZeroSSL did not answer. Try again later."; exit 1; }
KID=$(jq -r '.eab_kid // empty' <<<"$E"); MAC=$(jq -r '.eab_hmac_key // empty' <<<"$E"); [ -n "$KID" ] && [ -n "$MAC" ] || { echo "ZeroSSL refused: $(jq -c '.error // .' <<<"$E")"; exit 1; }
cat > /usr/local/sbin/lock-relay-cert-installed <<'H'
#!/bin/sh
set -e
install -m 644 "$RENEWED_LINEAGE/fullchain.pem" /etc/ssl/lock/fullchain.pem
install -m 600 "$RENEWED_LINEAGE/privkey.pem" /etc/ssl/lock/key.pem
nginx -t && systemctl reload nginx
H
chmod 755 /usr/local/sbin/lock-relay-cert-installed
certbot certonly --non-interactive --webroot -w /var/www/acme -d "$NAME" --server "$CA" --eab-kid "$KID" --eab-hmac-key "$MAC" -m "$MAIL" --agree-tos --no-eff-email --key-type rsa --rsa-key-size 2048 --deploy-hook /usr/local/sbin/lock-relay-cert-installed
echo; openssl x509 -in /etc/ssl/lock/fullchain.pem -noout -issuer -enddate; echo "DONE."
