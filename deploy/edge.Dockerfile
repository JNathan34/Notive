# syntax=docker/dockerfile:1
FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
# High container ports avoid granting bind capabilities. A plain copy drops the
# file capability attached to the upstream binary on some distributions.
RUN cp /usr/bin/caddy /usr/local/bin/notive-edge \
    && mkdir -p /data/caddy /config/caddy \
    && chown -R 1000:1000 /data /config \
    && chmod 0700 /data /config
COPY Caddyfile.hosted /etc/caddy/Caddyfile
USER 1000:1000
ENTRYPOINT ["/usr/local/bin/notive-edge"]
CMD ["run","--config","/etc/caddy/Caddyfile","--adapter","caddyfile"]
