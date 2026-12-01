#!/bin/sh
# On the customer's own servers the installer mounts a certificate at /etc/nighty-tls. With it, Nighty serves
# HTTPS on 8443 and port 8081 redirects to it. Without it (the hosted service), nothing changes.
set -eu
if [ -s /etc/nighty-tls/cert.pem ] && [ -s /etc/nighty-tls/key.pem ]; then
  https_port="${NIGHTY_HTTPS_PORT:-443}"
  cat > /etc/nginx/conf.d/nighty-tls.conf <<CONF
server {
  listen 8443 ssl;
  http2 on;
  server_name _;
  ssl_certificate /etc/nighty-tls/cert.pem;
  ssl_certificate_key /etc/nighty-tls/key.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  ssl_session_cache shared:nighty:10m;
  add_header Strict-Transport-Security "max-age=31536000" always;
  include /etc/nginx/nighty-site.inc;
}
server {
  listen 8081;
  server_name _;
  location = /healthz { access_log off; return 200 "ok\n"; add_header Content-Type text/plain; }
  location / { return 301 https://\$host:${https_port}\$request_uri; }
}
CONF
  echo "nighty: HTTPS enabled on 8443"
fi
