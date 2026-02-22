# zjail

TypeScript/Bun reimplementation scaffold of `ajail`, using ZFS datasets and snapshots as the atomic filesystem unit.

## Status

This scaffold includes:

- `run` command with ephemeral clone lifecycle from `<zfs_parent>/fs/<name>@base`
- `session` command for persistent tmux-backed datasets under `<zfs_parent>/jails/<session>`
- `list`, `stop`, `destroy`, `snapshot`, and `reset` session commands
- isolated network mode via `slirp4netns` (`--jail-net`)
- Bun compile target for distributing a single binary

Current gap:

- `--clone` workflow is reserved but not implemented yet.

## Layout

- `src/index.ts`: entrypoint
- `src/cli.ts`: command routing and usage
- `src/args.ts`: run-mode argument parser
- `src/run.ts`: bubblewrap launch + ephemeral clone lifecycle
- `src/sessions.ts`: persistent session lifecycle
- `src/zfs.ts`: ZFS command wrappers
- `src/config.ts`: `~/.zjail/config` loader
- `mkfs/ubuntu-zfs.sh`: build Ubuntu rootfs dataset + `@base` snapshot

## Prerequisites

- Linux with user namespaces
- `zfs`
- `bwrap`
- `tmux` (for `session`)
- `nsenter` (for `session` attach)
- `slirp4netns` (for `--jail-net`)
- `debootstrap` (for `mkfs/ubuntu-zfs.sh`)

## Configure

Create `~/.zjail/config`:

```ini
zfs_parent=tank/zjail
```

## Build an Ubuntu base dataset

```bash
cd mkfs
sudo ./ubuntu-zfs.sh --zfs-parent tank/zjail --fs-name default -p vim,git,curl
```

This creates:

- dataset: `tank/zjail/fs/default`
- snapshot: `tank/zjail/fs/default@base`

## Run from source

```bash
bun run start -- --fs=default -- bash -l
```

## Build distributable binary

```bash
bun run build
```

Output binary:

- `dist/zjail`

## Command examples

```bash
# ephemeral jail
zjail --fs=default -- bash -l

# start/attach named persistent session
zjail session work --fs=default

# list sessions
zjail ls

# snapshot a session dataset
zjail snapshot work before-upgrade
```
