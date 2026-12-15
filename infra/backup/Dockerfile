# Imagem de backup: mesmo cliente do servidor (pg_dump 18) + "age" para criptografia.
FROM postgres:18.7-alpine
ARG AGE_VERSION=v1.4.0
ARG TARGETARCH=amd64
# sha256 dos pacotes oficiais do age (github.com/FiloSottile/age/releases), conferidos em 15/12/2026
ARG AGE_SHA256_amd64=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd
ARG AGE_SHA256_arm64=2d6f8a8c3eb30f365103993601a71fce71e57eeccf6a4c43c42192f899eab436
RUN set -eux; \
    url="https://github.com/FiloSottile/age/releases/download/${AGE_VERSION}/age-${AGE_VERSION}-linux-${TARGETARCH}.tar.gz"; \
    wget -qO /tmp/age.tgz "$url"; \
    eval "expected=\$AGE_SHA256_${TARGETARCH}"; \
    echo "${expected}  /tmp/age.tgz" | sha256sum -c -; \
    tar -xzf /tmp/age.tgz -C /tmp; \
    install -m 0755 /tmp/age/age /tmp/age/age-keygen /usr/local/bin/; \
    rm -rf /tmp/age /tmp/age.tgz
COPY backup.sh restore.sh entrypoint.sh /usr/local/bin/
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/restore.sh /usr/local/bin/entrypoint.sh
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
