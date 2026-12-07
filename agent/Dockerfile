# infra agent: the infra CLI + the agent loop. Build from the repo root:
#   docker build -f agent/Dockerfile -t ghcr.io/asheryram/infra-agent:1 .
# It drives the host's Docker through the mounted socket, so host paths must be mounted at the SAME paths
# (/etc/infra, /srv/deployments, /var/lib/infra, /var/log/infra): compose files written here are run by the host daemon.
FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg jq openssl python3 python3-cryptography gettext-base \
 && install -m 0755 -d /etc/apt/keyrings \
 && curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc \
 && echo "deb [signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian bookworm stable" > /etc/apt/sources.list.d/docker.list \
 && apt-get update && apt-get install -y --no-install-recommends docker-ce-cli docker-compose-plugin \
 && rm -rf /var/lib/apt/lists/*
COPY bin /opt/infra/bin
COPY scripts /opt/infra/scripts
COPY platform /opt/infra/platform
COPY agent/agent.py /opt/infra/agent/agent.py
LABEL infra.managed=true
ENV INFRA_ROOT=/opt/infra PYTHONUNBUFFERED=1
ENTRYPOINT ["python3", "/opt/infra/agent/agent.py"]
