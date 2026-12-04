#!/usr/bin/env bash
# #993: a throwaway OpenLDAP directory for test/ldap-real-directory.test.js.
#
#   eval "$(server/test/helpers/ldap-directory.sh up)"     # start it, print the env the test reads
#   node --test test/ldap-real-directory.test.js
#   server/test/helpers/ldap-directory.sh down               # remove the container and the certificates
#
# The container never restarts on its own (--restart no), listens on 127.0.0.1 only, and `down`
# removes it. Its TLS certificate is issued by a CA generated here, for "localhost" and 127.0.0.1, so
# the test exercises a real certificate check with a pinned CA. The URLs it prints use 127.0.0.1, so
# nothing depends on how "localhost" resolves (often ::1 first).
#
# Fixture (dc=acme,dc=test):
#   cn=admin,dc=acme,dc=test             the service account (password: $LDAP_TEST_BIND_PASSWORD)
#   uid=pat,ou=people   pat@acme.test    password Pat-Directory-Pw-77, member of cn=signage
#   uid=sam,ou=people   sam@acme.test    password Sam-Directory-Pw-77, NOT a member
#   cn=signage,ou=groups                 groupOfNames
set -euo pipefail

NAME=st-ldap-test-993
IMAGE=osixia/openldap:1.5.0
DIR="${LDAP_TEST_DIR:-${TMPDIR:-/tmp}/st-ldap-test-993}"
LDAPS_PORT="${LDAP_TEST_LDAPS_PORT:-16636}"
LDAP_PORT="${LDAP_TEST_LDAP_PORT:-16389}"
ADMIN_PW="${LDAP_TEST_BIND_PASSWORD:-Admin-Directory-Pw-1}"

down() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
  rm -rf "$DIR"
}

up() {
  down
  mkdir -p "$DIR/certs"
  (
    cd "$DIR/certs"
    openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.crt -subj '/CN=ScreenTinker test CA' >/dev/null 2>&1
    openssl req -newkey rsa:2048 -nodes -keyout server.pkcs8.key -out server.csr -subj '/CN=localhost' >/dev/null 2>&1
    # The image's slapd (GnuTLS) refuses a PKCS#8 key in its TLS setup; give it the traditional form.
    openssl rsa -in server.pkcs8.key -traditional -out server.key >/dev/null 2>&1
    printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nextendedKeyUsage=serverAuth\n' > ext.cnf
    openssl x509 -req -in server.csr -CA ca.crt -CAkey ca.key -CAcreateserial -days 2 -out server.crt -extfile ext.cnf >/dev/null 2>&1
    chmod 644 ./*
  )
  docker run -d --name "$NAME" --restart no \
    -p "127.0.0.1:${LDAPS_PORT}:636" -p "127.0.0.1:${LDAP_PORT}:389" \
    -e LDAP_ORGANISATION=Acme -e LDAP_DOMAIN=acme.test -e LDAP_ADMIN_PASSWORD="$ADMIN_PW" \
    -e LDAP_TLS_CRT_FILENAME=server.crt -e LDAP_TLS_KEY_FILENAME=server.key -e LDAP_TLS_CA_CRT_FILENAME=ca.crt \
    -e LDAP_TLS_VERIFY_CLIENT=never \
    -v "$DIR/certs:/container/service/slapd/assets/certs:ro" \
    "$IMAGE" --copy-service >/dev/null
  # The image starts slapd once to configure itself, then again for real: wait for the second.
  for _ in $(seq 1 90); do
    if docker logs "$NAME" 2>&1 | grep -q 'First start is done'; then break; fi
    sleep 1
  done
  for _ in $(seq 1 60); do
    if docker exec "$NAME" ldapsearch -x -H ldap://localhost -b dc=acme,dc=test -D cn=admin,dc=acme,dc=test -w "$ADMIN_PW" -s base >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -i "$NAME" ldapadd -x -H ldap://localhost -D cn=admin,dc=acme,dc=test -w "$ADMIN_PW" >/dev/null <<'LDIF'
dn: ou=people,dc=acme,dc=test
objectClass: organizationalUnit
ou: people

dn: ou=groups,dc=acme,dc=test
objectClass: organizationalUnit
ou: groups

dn: uid=pat,ou=people,dc=acme,dc=test
objectClass: inetOrgPerson
uid: pat
cn: Pat Example
sn: Example
displayName: Pat Example
mail: pat@acme.test
userPassword: Pat-Directory-Pw-77

dn: uid=sam,ou=people,dc=acme,dc=test
objectClass: inetOrgPerson
uid: sam
cn: Sam Outside
sn: Outside
displayName: Sam Outside
mail: sam@acme.test
userPassword: Sam-Directory-Pw-77

dn: cn=signage,ou=groups,dc=acme,dc=test
objectClass: groupOfNames
cn: signage
member: uid=pat,ou=people,dc=acme,dc=test
LDIF
  echo "export LDAP_TEST_URL=ldaps://127.0.0.1:${LDAPS_PORT}"
  echo "export LDAP_TEST_STARTTLS_URL=ldap://127.0.0.1:${LDAP_PORT}"
  echo "export LDAP_TEST_CA_FILE=$DIR/certs/ca.crt"
  echo "export LDAP_TEST_BIND_PASSWORD=$ADMIN_PW"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
