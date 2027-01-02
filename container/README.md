# The Nebrio server in a container

Here Nebrio doesn't work on your computer itself but in a container on it, and the agents with it. That goes on Linux and, with Docker Desktop, on a Mac or Windows. The image has the program and the agents. Everything
personal (settings, paired devices, keys, the agents' sign-ins, conversations, projects) lies in one volume, `nebrio-host-data`, and outlasts the image.

Nebrio isn't made by, or connected with, the makers of the agents it runs.

## Start it

You need Docker with Compose, and a release or checkout of the server. In its folder `container/`:

```sh
docker compose build --pull --no-cache && docker compose up -d
docker exec -it nebrio-host nebrio status
docker exec -it nebrio-host nebrio accounts sign-in
```

The last one runs Claude Code's own sign-in; with `--agent codex`, that of Codex. The page it names opens in any browser. Nebrio sees nothing of it.

## Let a phone in

Nothing is open to your network until you say so. Write the address at which phones reach this computer into a file `.env` in `container/`, with the name phones shall show:

```sh
COMPOSE_PATH_SEPARATOR=:
COMPOSE_FILE=compose.yaml:compose.phone.yaml
NEBRIO_PHONE_ADDRESS=192.168.1.20
NEBRIO_NAME=attic-box
```

Then start it again, and show a code for the phone:

```sh
docker compose up -d
docker exec -it nebrio-host nebrio pair
```

- Ports 6327 (the app) and 6328 (web links) are then open **on that address alone**. Name an address of your home network or VPN, never a public one, and don't let your router pass it on from
  the internet: the container often sees Docker's address in place of the caller's, so there the server can't turn away strangers from outside by itself.
- `docker exec nebrio-host nebrio way-in off` closes it again, and it stays closed over restarts and rebuilds until you say `on`, or name another address.
- An address of another kind (a VPN name, a port that a router gives) needs a compose file of your own: `ports` with the address to open, `NEBRIO_PHONE_ADDRESS` with the one phones use, as `attic-box.vpn.example:7327`.

## What else can stand in `.env`

| Line | Does |
|---|---|
| `TZ=Europe/Berlin` | the time zone schedules go by; else UTC |
| `AGENTS=claude-code` | the one agent you use; `codex` for the other, `none` for an image to look at. Without this line it has both (build again) |
| `PACKAGES=build-essential python3` | further Debian packages your projects need (build again) |
| `USER_ID=1000` | the number of the user it runs as: what `id -u` says, if you mount a folder of yours on Linux (build again) |
| `NEBRIO_PORTS=6330-6331` | the two ports phones use, one after the other, where something else has 6327 and 6328. Chosen once: with other ones, phones have to be paired again |
| `NEBRIO_PROJECTS=/home/priya/projects` | your projects in a folder of the computer; add `:compose.projects.yaml` to `COMPOSE_FILE`. **Before the first start**: the server keeps the folder it began with |

A server that already runs with another `USER_ID` can't write its volume any more; it says so and how to go back.

## Update

Neither the server nor an agent updates itself in here, and no finished image is published. Fetch the new release's files into this folder (or `git pull`), then:

```sh
docker compose build --pull --no-cache && docker compose up -d
```

That also brings the newest version of each agent; without `--no-cache` the agents would stay as they were, without `up -d` the old container would run on. Pairings, sign-ins and settings stay. Sessions that run are asked to end first, for up to 10 seconds; go on with them in the app.

## Is it well?

`docker ps` says `healthy` when the server answers and holds its volume, and `docker inspect --format '{{json .State.Health}}' nebrio-host` what it said last. Without a way in for phones it is
healthy too, and says so.

| You see | Do |
|---|---|
| "nothing is mounted at /data" | start it with the volume, as `compose.yaml` does |
| "this volume is in use by another container" | stop that one, or give this one a new, empty volume |
| "its volume is full" | make room on Docker's disk, or delete projects you don't need |
| "it was started as root" | leave out `--user` |
| anything else | `docker logs nebrio-host`, `docker exec nebrio-host nebrio doctor` |

## Without Compose

```sh
docker build --pull -f container/Dockerfile -t nebrio-host .
docker run -d --name nebrio-host --hostname attic-box --restart unless-stopped --stop-timeout 30 \
  --cap-drop ALL --security-opt no-new-privileges -v nebrio-host-data:/data \
  -e NEBRIO_PHONE_ADDRESS=192.168.1.20 -p 192.168.1.20:6327-6328:6327-6328 nebrio-host
```

The first in the folder above `container/`. Without the last line's `-e` and `-p` no phone gets in. A volume copied to a second computer is the **same** one twice; don't run both.

## A second server on one computer

It takes another name, a new, empty volume and other ports: to phones it is another computer. Copy `.env` to `second.env` and give it these lines of its own:

```sh
NEBRIO_CONTAINER=nebrio-second
NEBRIO_NAME=attic-second
NEBRIO_PORTS=6330-6331
```

Then `docker compose --env-file second.env up -d`, and `nebrio-second` in place of `nebrio-host` in every line of this page.

## Good to know

- **Isolated sessions** aren't there: they need a container program of their own, and whoever holds Docker's socket holds your computer. So never mount it. Install Nebrio on the computer
  itself to have them. Here the container is what protects.
- An agent in it reaches the internet and your home network as any program does, and everything in the volume, its own sign-in among it.
- Commits need a name: `docker exec -it nebrio-host git config --global user.name "…"`, and `user.email`.
- Use a volume, as above, and not a folder of the computer, for `/data`: on a Mac and on Windows such a folder can't hold the server's sockets.

## Take it off

```sh
docker compose down                  # the container; the volume stays
docker volume rm nebrio-host-data    # everything personal too: pairings, sign-ins, conversations, projects
docker image rm nebrio-host
```

Then remove the computer in the app.
