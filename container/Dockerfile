# The Nebrio server in a container: how to run it stands in README.md beside this file.
#
#   docker build --pull -f container/Dockerfile -t nebrio-host .          in the folder of the release or checkout
#
# Words for the build (--build-arg WORD=…):
#   AGENTS=codex     which agents lie in the image: claude-code, codex, none, or both, which is so without a word. The others aren't fetched
#   PACKAGES="…"     further Debian packages your projects need
#   USER_ID=1000     the number of the user it runs as: yours, when a folder of yours is mounted
#
# No key, sign-in or name goes into the image: the server makes its identity at the first start, in the volume, and the agents are signed in there.
# Steps marked `--network=none` have all they need by then; so whatever comes from outside comes in a step that names it.

ARG AGENTS=both

# Node 24 is the oldest the server is made for. The same image builds and runs, so the native part fits.
FROM node:24-trixie-slim AS node

# ---- The agents, each by its maker's own way (its npm package) and unchanged. The first line of each asks the registry which version is the newest:
# the builder keeps the step below it until that answer changes, so a rebuild brings a new version and only then. npm compares each package with the
# registry's fingerprint; the fingerprints of the files as they came are kept beside them.
FROM node AS claude-code
ADD https://registry.npmjs.org/@anthropic-ai/claude-code/latest /newest.json
RUN npm install --global --no-audit --no-fund --prefix /opt/nebrio-agents/claude-code "@anthropic-ai/claude-code@$(node -p 'require("/newest.json").version')" \
 && find /opt/nebrio-agents/claude-code -type f -exec sha256sum {} + > /opt/nebrio-agents/claude-code.sha256

FROM node AS codex
ADD https://registry.npmjs.org/@openai/codex/latest /newest.json
RUN npm install --global --no-audit --no-fund --prefix /opt/nebrio-agents/codex "@openai/codex@$(node -p 'require("/newest.json").version')" \
 && find /opt/nebrio-agents/codex -type f -exec sha256sum {} + > /opt/nebrio-agents/codex.sha256

# A shelf for each word that AGENTS may be. The builder fills only the one that is asked for, and fetches only what goes on it.
FROM node AS shelf-none
RUN --network=none mkdir /opt/nebrio-agents

FROM shelf-none AS shelf-claude-code
COPY --from=claude-code /opt/nebrio-agents/ /opt/nebrio-agents/

FROM shelf-none AS shelf-codex
COPY --from=codex /opt/nebrio-agents/ /opt/nebrio-agents/

FROM shelf-claude-code AS shelf-both
COPY --from=codex /opt/nebrio-agents/ /opt/nebrio-agents/

FROM shelf-${AGENTS} AS agents

# ---- The server's program. node-pty has no ready build for Linux, so it is built here; the compiler stays behind.
FROM node AS program
RUN apt-get update \
 && apt-get install --yes --no-install-recommends g++ make python3
WORKDIR /opt/nebrio-host/program
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
RUN --network=none npm_config_nodedir=/usr/local npm rebuild node-pty
COPY . .
# `.package-lock.json` is npm's own list of what it has just put in: package-lock.json says the same.
# What node-pty brings for Windows is of no use here, and its licences aren't in ours (products/host.json). The program that makes the notices works
# during the build alone, so it goes beside the server.
# Whatever rights the files had where they were unpacked: everybody may read, nobody but root may change.
RUN --network=none rm -r node_modules/.package-lock.json node_modules/node-pty/deps node_modules/node-pty/prebuilds/win32-* node_modules/node-pty/third_party \
 && mv notices /opt/nebrio-notices \
 && chmod -R u=rwX,go=rX . \
 && chmod 0755 nebrio nb container/first.sh

# ---- All that lies in the image, but for its notices.
FROM node AS filled
ARG PACKAGES=""
ARG USER_ID=1000
#   ca-certificates  whom an encrypted connection may trust: for git and the agents' commands
#   curl             what the agents' commands fetch with
#   git              the projects; what changed; copies for sessions
#   less             git shows long output with it
#   openssh-client   git over ssh
#   procps           `ps` and `pkill` for the agents' commands
#   ripgrep          searching in projects
#   tzdata           the time zone the owner names (TZ), for every program
#   util-linux       `flock`, by which one container holds a volume
# What the packages wrote of their being put in goes in the same step, so that no layer has it: apt's lists and all the logs, an empty mark of adduser's.
# And the base image's own script that keeps services from starting while packages are put in: nothing is put in after this, and no service manager is here.
RUN apt-get update \
 && apt-get install --yes --no-install-recommends ca-certificates curl git less openssh-client procps ripgrep tzdata util-linux ${PACKAGES} \
 && rm -rf /var/lib/apt/lists/* /run/adduser /usr/sbin/policy-rc.d \
 && find /var/log -type f -delete

# An ordinary user, with no right to become another. The base image's own has the usual number and goes. /data is made as this user's, because a new
# volume takes its owner from the folder it is mounted on.
RUN --network=none case "$USER_ID" in ''|0*|*[!0-9]*) echo "USER_ID has to be a number above 0: the one that 'id -u' says." >&2; exit 1;; esac \
 && userdel --remove node \
 && groupadd --non-unique --gid "$USER_ID" nebrio \
 && useradd --non-unique --uid "$USER_ID" --gid "$USER_ID" --home-dir /data/home --no-create-home --shell /bin/bash nebrio \
 && install --directory --owner="$USER_ID" --group="$USER_ID" --mode=0700 /data

COPY --from=agents /opt/nebrio-agents/ /opt/nebrio-agents/
COPY --from=program /opt/nebrio-host/ /opt/nebrio-host/
# The commands, where every shell looks. Only an agent on the shelf gets one.
RUN --network=none ln -s /opt/nebrio-host/program/nebrio /usr/local/bin/nebrio \
 && ln -s /opt/nebrio-host/program/nb /usr/local/bin/nb \
 && for program in /opt/nebrio-agents/*/bin/*; do if [ -e "$program" ]; then ln -s "$program" /usr/local/bin/; fi; done

# ---- The notices, made out of what is really there: the server, the agents, Node and Debian's packages. A file that nobody accounts for, or a package
# from PACKAGES that Debian's books don't have, ends the build and is named.
FROM program AS notices
ARG PACKAGES=""
RUN --network=none --mount=type=bind,from=filled,source=/,target=/filled node /opt/nebrio-notices/src/main.ts make nebrio-host-image \
  --built /filled --version-file version.json --lock package-lock.json --asked "$PACKAGES" --out /made

# ---- The image: the same, and its notices where `nebrio licences` looks for them.
FROM filled
ARG USER_ID=1000
COPY --from=notices /made/ /opt/nebrio-host/program/

# container: tells the server where it runs, also under a container program that leaves no other sign.
# NEBRIO_STATE: a folder beside the home and the projects and not around them, since the server closes all of its state to sessions and devices.
# DISABLE_UPDATES: Claude Code's own word (code.claude.com/docs/en/env-vars) for no updating from inside; a rebuild brings the new version.
ENV container=oci \
    DISABLE_UPDATES=1 \
    HOME=/data/home \
    LANG=C.UTF-8 \
    NEBRIO_STATE=/data/state \
    SHELL=/bin/bash

# Neither VOLUME nor EXPOSE, on purpose. The first would give whoever forgets the volume one without a name, which the next container doesn't find;
# as it is, the container says so and stops. The second would open the ports to everybody with `docker run -P`.
WORKDIR /data
USER ${USER_ID}:${USER_ID}

# How often: a server that hangs is noticed within three minutes. How long: `nebrio status` takes 20 s at most, and a small computer 5 to start it.
# From the start: the first one makes its keys and folders in that time also on a slow computer.
HEALTHCHECK --interval=30s --timeout=30s --start-period=60s --retries=3 CMD ["node", "/opt/nebrio-host/program/container/healthy.ts"]

ENTRYPOINT ["/opt/nebrio-host/program/container/first.sh"]
