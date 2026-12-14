#!/busybox sh
# A CGI for busybox httpd: the share of the volume at /data in use, as JSON, from df. Gatus reads
# it at http://127.0.0.1:9180/cgi-bin/disk-usage (config.yaml). The image has no PATH to rely on,
# so each tool is called through /busybox. When df gives no percentage, the body is empty. Gatus
# reads a missing number as 0, so the check also asks whether the body has the number.
printf 'Content-Type: application/json\r\n\r\n'
/busybox df -P -k /data | /busybox awk 'NR == 2 && $5 ~ /^[0-9]+%$/ { sub("%", "", $5); printf "{\"used_percent\":%d,\"used_kib\":%d,\"size_kib\":%d}\n", $5, $3, $2 }'
