#!/usr/bin/env bash
# A small virtual ISP made of Linux network namespaces: real routers, links and routing
# on one machine, so faults can be created on demand. Linux / WSL2, needs root.
#
#   this machine -- core -+- mirpur --- pallabi      (pallabi hangs off mirpur)
#                         +- uttara
#
# Every area router has two devices behind it: mains (no UPS) and ups (on battery).
set -euo pipefail

AREAS="mirpur pallabi uttara"
num()    { case $1 in mirpur) echo 1;; pallabi) echo 2;; uttara) echo 3;; *) echo "Unknown area: $1 (use: $AREAS)" >&2; exit 1;; esac; }
parent() { case $1 in pallabi) echo mirpur;; *) echo core;; esac; }

usage() {
  cat <<TXT
Usage: sudo bash isp_lab.sh <command> [area]
  up                    build the network
  down                  remove it
  status                ping every device
  power-off <area>      load shedding: only the mains device dies
  battery-flat <area>   run after power-off: the UPS runs out too
  fiber-cut <area>      cut the line towards the area
  restore <area>        undo every fault in the area
Areas: $AREAS
TXT
  exit 1
}

# link <ns1> <if1> <ip1> <ns2> <if2> <ip2>
link() {
  ip link add "$2" netns "$1" type veth peer name "$5" netns "$4"
  ip -n "$1" addr add "$3" dev "$2"; ip -n "$1" link set "$2" up
  ip -n "$4" addr add "$6" dev "$5"; ip -n "$4" link set "$5" up
}

router() {
  ip netns add "$1"
  ip -n "$1" link set lo up
  ip netns exec "$1" sysctl -qw net.ipv4.ip_forward=1
}

up() {
  down
  router lab-core
  ip link add lab0 type veth peer name up0 netns lab-core
  ip addr add 10.99.0.1/30 dev lab0; ip link set lab0 up
  ip -n lab-core addr add 10.99.0.2/30 dev up0; ip -n lab-core link set up0 up
  ip route add 10.99.0.0/16 via 10.99.0.2
  for a in $AREAS; do
    local n p; n=$(num "$a"); p=$(parent "$a")
    router "lab-$a"
    link "lab-$p" "to-$a" "10.99.10$n.1/30" "lab-$a" uplink "10.99.10$n.2/30"
    ip -n "lab-$a" route add default via "10.99.10$n.1"
    ip -n "lab-$p" route add "10.99.$n.0/24" via "10.99.10$n.2"
    [ "$p" = core ] || ip -n lab-core route add "10.99.$n.0/24" via "10.99.10$(num "$p").2"
    ip netns add "lab-$a-mains"; ip netns add "lab-$a-ups"
    link "lab-$a" mains "10.99.$n.1/30" "lab-$a-mains" eth0 "10.99.$n.2/30"
    link "lab-$a" ups   "10.99.$n.5/30" "lab-$a-ups"   eth0 "10.99.$n.6/30"
    ip -n "lab-$a-mains" route add default via "10.99.$n.1"
    ip -n "lab-$a-ups"   route add default via "10.99.$n.5"
  done
  status
}

down() {
  ip link del lab0 2>/dev/null || true
  for ns in $(ip netns list | awk '/^lab-/{print $1}'); do ip netns del "$ns"; done
}

status() {
  for a in $AREAS; do
    for d in "mains 2" "ups 6"; do
      set -- $d
      local target="10.99.$(num "$a").$2" state=DOWN
      ping -c1 -W1 "$target" >/dev/null 2>&1 && state=up
      printf '%-8s %-6s %-11s %s\n' "$a" "$1" "$target" "$state"
    done
  done
}

cmd=${1:-}; area=${2:-}
case $cmd in
  up|down|status) $cmd ;;
  power-off|battery-flat|fiber-cut|restore)
    [ -n "$area" ] || usage
    n=$(num "$area")
    case $cmd in
      power-off)    ip -n "lab-$area-mains" link set eth0 down ;;
      battery-flat) ip -n "lab-$area-mains" link set eth0 down
                    ip -n "lab-$area-ups" link set eth0 down
                    ip -n "lab-$area" link set uplink down ;;
      fiber-cut)    ip -n "lab-$area" link set uplink down ;;
      restore)      # taking an interface down also drops its default route
                    ip -n "lab-$area" link set uplink up
                    ip -n "lab-$area" route replace default via "10.99.10$n.1"
                    ip -n "lab-$area-mains" link set eth0 up
                    ip -n "lab-$area-mains" route replace default via "10.99.$n.1"
                    ip -n "lab-$area-ups" link set eth0 up
                    ip -n "lab-$area-ups" route replace default via "10.99.$n.5" ;;
    esac
    echo "$cmd $area: done" ;;
  *) usage ;;
esac
