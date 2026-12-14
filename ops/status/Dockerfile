# The status page: Gatus with this directory's config.yaml. Railway builds it (README.md).
# Pinned by version and digest: a moved tag cannot change what runs.
#
# Gatus's image holds only its binary. busybox adds a shell, df and a small web server, which
# the disk check needs (disk-usage.sh).
FROM busybox:1.37.0-musl@sha256:f6a95d611e0a8780fabdb2aec43e31275b2720dfefa3e41b16835bfc42454478 AS busybox

FROM twinproduction/gatus:v5.38.0@sha256:085ed63da963728965d00a3c78aa6167e3bf135218485b893201758e079e8415

COPY --from=busybox /bin/busybox /busybox
COPY config.yaml /config/config.yaml
COPY --chmod=755 disk-usage.sh /www/cgi-bin/disk-usage
COPY --chmod=755 start.sh /start.sh

# Mount the Railway volume at /data. Railway sets PORT; the image's default is 8080.
ENV GATUS_CONFIG_PATH=/config/config.yaml \
    GATUS_SQLITE_PATH=/data/gatus.db

ENTRYPOINT ["/busybox", "sh", "/start.sh"]
