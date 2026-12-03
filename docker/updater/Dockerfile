# The instance-updater sidecar (docs/instance-updater.md). Build from the repo root:
#   docker build -f docker/updater/Dockerfile -t screentinker-updater .
#
# docker:cli is alpine + busybox + the docker CLI with the compose plugin — everything
# scripts/updater/st-updater.sh needs in docker mode. It holds docker.sock, so it does nothing but
# watch for requests the app writes; it never pulls anything it was not asked to.
FROM docker:29-cli@sha256:4e60c31615e83523afbb59773b25d055c0da9edcd5f80a4c6a6eebad49de1a25
RUN apk add --no-cache curl
COPY scripts/updater/st-updater.sh /usr/local/bin/st-updater.sh
RUN chmod 755 /usr/local/bin/st-updater.sh
ENV UPDATER_MODE=docker \
    UPDATER_REQUEST_DIR=/data/updater/requests \
    UPDATER_STATUS_DIR=/updater
ENTRYPOINT ["/usr/local/bin/st-updater.sh"]
CMD ["watch"]
