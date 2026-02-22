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

Initialize config + dataset layout:

```bash
zjail init --zfs-parent=tank/zjail
```

If `--zfs-parent` is omitted, `zjail init` will use the first detected zpool and default to `<pool>/zjail`.

Validate environment and setup:

```bash
zjail doctor
```

## Running Without `sudo` (`zfs allow`)

If you want `zjail` to run as your user account, delegate permissions only on a dedicated subtree (for example `tank/zjail`) and do not delegate on the pool root.

Inspect current delegation:

```bash
sudo zfs allow tank/zjail
```

Grant broad control on `tank/zjail` and descendants (where supported):

```bash
sudo zfs allow -u "$USER" create,destroy,snapshot,clone,rollback,promote,mount,mountpoint,canmount,rename tank/zjail
```

Important Linux caveat:

- OpenZFS on Linux does not support delegating `mount`, `unmount`, `mountpoint`, `canmount`, `rename`, and `share`.
- Because of that, fully passwordless non-root control via delegation alone may not be achievable on Linux for all workflows.

Safer pattern:

- Use `zfs allow` for what your platform can delegate.
- If Linux delegation limits block required operations, use a tightly scoped `sudo` wrapper for `zfs` limited to your `zfs_parent` prefix instead of broad root access.

## Ubuntu/AppArmor `bwrap` Fix

If you see errors like:

- `bwrap: setting up uid map: Permission denied`
- doctor warning: `bwrap:userns`

you are likely hitting AppArmor restrictions on unprivileged user namespaces.

Quick test:

```bash
bwrap --unshare-user --uid 0 --gid 0 --ro-bind / / -- /usr/bin/true
```

If that fails with uid map permission errors, apply an AppArmor profile for `/usr/bin/bwrap`:

```bash
sudo tee /etc/apparmor.d/usr.bin.bwrap >/dev/null <<'EOF'
abi <abi/4.0>,
include <tunables/global>

profile /usr/bin/bwrap flags=(default_allow) {
  userns,
  include if exists <local/usr.bin.bwrap>
}
EOF

sudo apparmor_parser -r /etc/apparmor.d/usr.bin.bwrap
sudo systemctl reload apparmor
```

Re-test:

```bash
bwrap --unshare-user --uid 0 --gid 0 --ro-bind / / -- /usr/bin/true; echo "exit:$?"
```

Temporary workaround (less preferred):

```bash
sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0
```

## Build an Ubuntu base dataset

```bash
sudo ./mkfs/ubuntu-zfs.sh --zfs-parent tank/zjail --fs-name default -p vim,git,curl
```

This creates:

- dataset: `tank/zjail/fs/default`
- snapshot: `tank/zjail/fs/default@base`

## Edit a base filesystem interactively

Use `fs-edit` to enter a shell directly in `zfs_parent/fs/<name>` (no host CWD mount), make persistent changes, and optionally snapshot on exit.

```bash
# edit default filesystem and prompt for snapshot when exiting shell
zjail fs-edit --fs=default

# run a one-shot command, then auto-snapshot
zjail fs-edit --fs=default --snapshot-tag=post-upgrade -- apt update
```

## Run from source

```bash
bun run start -- --fs=default -- bash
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
zjail --fs=default -- bash

# start/attach named persistent session
zjail session work --fs=default

# list sessions
zjail ls

# clean stale ephemeral datasets
zjail gc --dry-run
zjail gc

# snapshot a session dataset
zjail snapshot work before-upgrade
```
