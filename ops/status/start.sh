#!/busybox sh
# Serves the disk usage of /data on the loopback interface, for Gatus's own "Status page disk"
# check, then runs Gatus. httpd goes to the background by itself, and runs as the unprivileged
# user 65534: reading df needs no more. When it cannot start, Gatus still runs, and that check
# fails and alerts.
/busybox httpd -p 127.0.0.1:9180 -u 65534:65534 -h /www
exec /gatus
