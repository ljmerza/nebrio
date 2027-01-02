# The small image of the isolated sessions (`--image small`): what an agent itself needs, and git. Built by the server from its own copy
# of this folder, never from one a session can write. The agent's program comes from this computer, mounted read-only at /opt/claude or /opt/codex.
FROM ubuntu:24.04

ARG NEBRIO_BOX_UID=1000
ARG NEBRIO_BOX_GID=1000

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssl curl git iptables iproute2 python3 \
      procps less unzip xz-utils nodejs npm ripgrep util-linux \
 && rm -rf /var/lib/apt/lists/*

# The session's user has the server user's ids, so files it makes in the folder stay the owner's.
RUN if getent passwd "$NEBRIO_BOX_UID" >/dev/null; then userdel -r "$(getent passwd "$NEBRIO_BOX_UID" | cut -d: -f1)"; fi \
 && if getent group "$NEBRIO_BOX_GID" >/dev/null; then groupdel "$(getent group "$NEBRIO_BOX_GID" | cut -d: -f1)" || true; fi \
 && groupadd -g "$NEBRIO_BOX_GID" sealed && useradd -u "$NEBRIO_BOX_UID" -g "$NEBRIO_BOX_GID" -M -d /nonexistent -s /bin/bash sealed

COPY setup.py said.py ask.py codex.py porch.sh porch.py agent.sh shut.py probe.py /usr/local/lib/nebrio-box/

# No setuid or setgid program anywhere; our own scripts root's alone.
RUN find / -xdev -perm /6000 -type f -exec chmod a-s {} + \
 && chown -R root:root /usr/local/lib/nebrio-box /usr/local && chmod -R go-w /usr/local/lib/nebrio-box /usr/local \
 && chmod 0755 /usr/local/lib/nebrio-box/porch.sh /usr/local/lib/nebrio-box/agent.sh /usr/local/lib/nebrio-box/probe.py \
 && mkdir -p /opt/claude /opt/codex /run/nebrio-box \
 && chmod 0755 /opt/claude /opt/codex \
 && mkdir -p /home/sealed && install -d -m 0700 -o "$NEBRIO_BOX_UID" -g "$NEBRIO_BOX_GID" /home/sealed/.claude /home/sealed/.codex
# (Volumes are mounted there: a new one takes its owner from the folder it is mounted on.)
