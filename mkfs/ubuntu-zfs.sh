#!/usr/bin/env bash
set -euo pipefail

SUITE="noble"
MIRROR="http://archive.ubuntu.com/ubuntu"
VARIANT="minbase"
PACKAGES=""
TARGET_USER=""
ZFS_PARENT=""
FS_NAME="default"
SNAPSHOT_TAG="base"
FORCE=0

usage() {
  cat <<USAGE
Usage: sudo $0 [OPTIONS]

Create an Ubuntu rootfs directly in a ZFS dataset and snapshot it for zjail.

Required:
  --zfs-parent DATASET      ZFS parent, e.g. tank/zjail

Options:
  --fs-name NAME            Filesystem name under <zfs-parent>/fs (default: $FS_NAME)
  -s, --suite SUITE         Ubuntu suite (default: $SUITE)
  -m, --mirror URL          Ubuntu mirror (default: $MIRROR)
  -p, --packages PKGS       Comma-separated package list (optional)
  -u, --user USER           Chown resulting rootfs to USER
  --snapshot-tag TAG        Snapshot name (default: $SNAPSHOT_TAG)
  --force                   Destroy existing dataset/snapshot if present
  -h, --help                Show help

Example:
  sudo $0 --zfs-parent tank/zjail --fs-name default -p vim,git,curl
USAGE
}

die() {
  echo "Error: $1" >&2
  exit 1
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --zfs-parent)
      ZFS_PARENT="$2"
      shift 2
      ;;
    --fs-name)
      FS_NAME="$2"
      shift 2
      ;;
    -s|--suite)
      SUITE="$2"
      shift 2
      ;;
    -m|--mirror)
      MIRROR="$2"
      shift 2
      ;;
    -p|--packages)
      PACKAGES="$2"
      shift 2
      ;;
    -u|--user)
      TARGET_USER="$2"
      shift 2
      ;;
    --snapshot-tag)
      SNAPSHOT_TAG="$2"
      shift 2
      ;;
    --force)
      FORCE=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      die "Unknown option: $1"
      ;;
  esac
done

[[ $EUID -eq 0 ]] || die "Must run as root (sudo)."
command -v zfs >/dev/null || die "zfs command not found"
command -v debootstrap >/dev/null || die "debootstrap not found"

[[ -n "$ZFS_PARENT" ]] || die "--zfs-parent is required"

if [[ -n "$TARGET_USER" ]]; then
  id "$TARGET_USER" >/dev/null 2>&1 || die "User '$TARGET_USER' does not exist"
fi

DATASET="$ZFS_PARENT/fs/$FS_NAME"
SNAPSHOT="$DATASET@$SNAPSHOT_TAG"

echo "Preparing dataset: $DATASET"
if zfs list -H "$DATASET" >/dev/null 2>&1; then
  if [[ "$FORCE" -eq 1 ]]; then
    echo "Destroying existing dataset due to --force: $DATASET"
    zfs destroy -r "$DATASET"
  else
    die "Dataset already exists: $DATASET (use --force to replace it)"
  fi
fi

zfs create -p "$DATASET"
MOUNTPOINT="$(zfs get -H -o value mountpoint "$DATASET")"

[[ "$MOUNTPOINT" != "none" && "$MOUNTPOINT" != "legacy" && "$MOUNTPOINT" != "-" ]] || \
  die "Dataset $DATASET has unsupported mountpoint '$MOUNTPOINT'"

if [[ -n "$(ls -A "$MOUNTPOINT" 2>/dev/null || true)" ]]; then
  die "Mountpoint is not empty: $MOUNTPOINT"
fi

echo "Building Ubuntu rootfs in $MOUNTPOINT"
echo "  Suite: $SUITE"
echo "  Mirror: $MIRROR"
echo "  Variant: $VARIANT"
[[ -n "$PACKAGES" ]] && echo "  Extra packages: $PACKAGES"

DEBOOTSTRAP_ARGS=("--variant=$VARIANT")
if [[ -n "$PACKAGES" ]]; then
  DEBOOTSTRAP_ARGS+=("--include=$PACKAGES")
fi

debootstrap "${DEBOOTSTRAP_ARGS[@]}" "$SUITE" "$MOUNTPOINT" "$MIRROR"

mkdir -p "$MOUNTPOINT/etc/apt/apt.conf.d"
cat > "$MOUNTPOINT/etc/apt/apt.conf.d/99-single-uid.conf" <<'APT_EOF'
APT::Sandbox::User "root";
APT_EOF

mkdir -p "$MOUNTPOINT/etc/dpkg/dpkg.cfg.d"
cat > "$MOUNTPOINT/etc/dpkg/dpkg.cfg.d/99-single-uid" <<'DPKG_EOF'
force-unsafe-io
DPKG_EOF

rm -rf "$MOUNTPOINT/dev/"*
find "$MOUNTPOINT" -perm /6000 -type f -exec chmod ug-s {} \; 2>/dev/null || true
chmod -R u+r "$MOUNTPOINT"

if [[ -n "$TARGET_USER" ]]; then
  echo "Changing ownership to $TARGET_USER"
  chown -R "$TARGET_USER:$(id -gn "$TARGET_USER")" "$MOUNTPOINT"
fi

if zfs list -H -t snapshot "$SNAPSHOT" >/dev/null 2>&1; then
  if [[ "$FORCE" -eq 1 ]]; then
    echo "Destroying existing snapshot due to --force: $SNAPSHOT"
    zfs destroy "$SNAPSHOT"
  else
    die "Snapshot already exists: $SNAPSHOT (use --force to replace it)"
  fi
fi

echo "Creating snapshot: $SNAPSHOT"
zfs snapshot "$SNAPSHOT"

echo
echo "Ubuntu rootfs dataset created: $DATASET"
echo "Base snapshot created:         $SNAPSHOT"
echo "Use in zjail with:             --fs=$FS_NAME"
