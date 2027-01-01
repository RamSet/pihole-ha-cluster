# Pi-hole HA with a quorum witness

**Release candidate 1 · Fresh Debian 13 amd64 installations · IPv4**

Two servers share a virtual IP (VIP) for DNS and DHCP. A third machine stores a replica of the lease journal and votes on ownership. Clients use one DNS address. The preferred primary waits for synchronization before taking service back.

Use the files in this directory. The top-level installer and Docker stack implement a different design. Never run both controllers together.

## Before you start

* Use three clean Debian 13 amd64 systems with systemd, static addresses, accurate clocks and distinct short hostnames. Put the two DNS nodes on the same broadcast domain, preferably on different physical hosts. Place the witness in an independent failure domain. The witness holds lease data and needs persistent storage.
* Reserve an unused VIP outside the DHCP pool. The router, VIP, nodes and existing reservations must not overlap the pool. Use a working upstream resolver that does not forward back to this pair. Check that the switch permits VIP movement, gratuitous ARP and DHCP from either server.
* Restrict TCP 2379 and 2380 to the three members. Allow management SSH only from the coordinator. Allow TCP/UDP 53 and DHCPv4 on the client LAN and TCP 443 from trusted administration clients. Do not expose the dashboard or quorum to the Internet. The owner needs permission to create nftables netdev ingress and egress hooks, assign addresses and send ARP. Do not allow another service to flush its rules.
* Use a trusted Debian 13 coordinator with Python 3.11+, OpenSSL, Bash, tar, gzip, flock and OpenSSH. Its root account must already have verified, noninteractive SSH aliases to root on the nodes. Check host keys independently. Alternatively, a local Proxmox coordinator can use a numeric `ct` field instead of `ssh` for a local LXC. Both fields together mean SSH to the hypervisor, then attach to its container.
* Start on an isolated segment. Keep console access, backups and an independent resolver. Do not stage on top of an existing Pi-hole. No automatic import or rollback of an existing deployment is provided.

## 1. Build once

Use an ordinary user on a clean Debian 13 amd64 builder. Allow a few GiB of free space and an executable temporary directory. The builder can also be the coordinator. The following commands start from GitHub.

```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates build-essential cmake pkgconf patch xxd bzip2 python3 openssl libcurl4-openssl-dev nettle-dev libreadline-dev libidn2-dev libunistring-dev libgmp-dev libssl-dev libncurses-dev libzstd-dev zlib1g-dev
git clone --branch preview/quorum --depth 1 https://github.com/nokevah/pihole-ha-cluster.git
cd pihole-ha-cluster/quorum-preview
bash build.sh
sha256sum pihole-ha.run
```

The naming prompts require the preview branch. Earlier release archives lack them. The build verifies all five downloads against [sources.sha256](sources.sha256), applies the [FTL journal patch](ftl/lease-commit.patch), compiles with TLS and packages the dashboard, quorum binaries and Core database schema. It generates the FTL digest guard and an embedded archive checksum. Output hashes may differ between builds. Verify the hash after transferring the installer over a trusted channel. The embedded checksum detects corruption and does not establish publisher identity.

For an offline builder, run `bash fetch.sh` on a connected machine and copy the whole directory including `downloads/` to the builder. Use `bash build.sh --offline`. No private build service, GitHub token, prebuilt Pi-hole binary or local source checkout is required.

## 2. Prepare the nodes and inventory

On each target run the following as root. The witness only needs the first two commands.

```bash
apt-get update
apt-get install -y python3 openssl iproute2 ca-certificates
apt-get install -y nftables bind9-dnsutils iputils-arping jq curl libcurl4t64 libreadline8t64 libidn2-0 libunistring5 libgmp10 libnettle8t64 libhogweed6t64
```

On the coordinator, from the build directory, use a private root-owned directory for deployment. Copy only the installer and the example inventory.

```bash
sudo install -d -m700 /root/quorum-install
sudo install -m700 pihole-ha.run /root/quorum-install/
sudo install -m600 example.json /root/quorum-install/inventory.json
sudo -i
cd /root/quorum-install
editor inventory.json
```

Replace **every** example address, hostname, SSH alias and interface in [example.json](example.json). Use the exact output of `hostname -s` on each member. The documentation subnet is not a working network. Keep `snapshot` set to `seed`. Check that root can run `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes dns-a hostname -s` with each actual alias. Never commit inventories, generated files, keys or lease data.

## 3. Initialize and stage

```bash
bash pihole-ha.run init inventory.json
bash pihole-ha.run check inventory.json
bash pihole-ha.run stage inventory.json
```

In a terminal, `init` asks for the **virtual service hostname** (the client entry point), then the **primary** and **secondary server hostnames**. Press Enter to keep each default. It saves these short labels in the private inventory. For unattended installs, set `service_hostname` (default `dns-01`), `primary.hostname` and `secondary.hostname` and run `init` with stdin redirected from `/dev/null`. The installer checks existing OS names and leaves them unchanged.

With the example inventory, `dns-01.home.arpa` follows the floating address, while `dns-a.home.arpa` and `dns-b.home.arpa` always identify individual machines. DHCP advertises the floating IPv4 address. Before staging, remove conflicting seed records and check both nodes’ `/etc/hosts` for loopback aliases. Use the fixed IP followed by the fully qualified name and short name. Review custom DNS directives manually.

Both nodes receive identical local records. Setting `dns.piholePTR=NONE` disables automatic interface naming, so explicit records control reverse lookups. Add explicit names for any other interfaces that need PTR answers. Activation and `verify` check all three short and full names and their IPv4 PTR answers through the shared address over UDP and TCP. Repeat verification after each handover. These steps apply to fresh installations only. Keep existing deployments’ inventories unchanged.

`check` verifies node identity and prerequisites. `init` creates a local seed directory once, containing an empty lease file, a one-hour lease policy and a database with one test denial, `blocked.ha.test`. It does not contact the nodes. **No public blocking lists are enabled by default.** Add any initial reservations or reviewed policy to the seed before staging. Keep the directory private.

`stage` creates private trust material, issues long-lived certificates, sets up services and starts quorum. DNS and DHCP remain off. Preserve the inventory unchanged. The only allowed addition for activation is the confirmation below. A partial stage requires inspection or restoring the fresh guests. Do not erase state to bypass the identity check.

## 4. Activate and verify

First confirm the old DHCP server is off, the VIP is free and no unexpired client leases can conflict. If replacing an existing DHCP deployment, reconcile all leases and reservations before cutover. An empty seed cannot do that for you. The installer cannot verify external DHCP ownership.

Only after confirming these conditions, create an activation copy and run the following as root.

```bash
umask 077
python3 - <<'PY'
import json
with open('inventory.json') as f:
    inventory = json.load(f)
inventory['activation'] = 'previous-dhcp-fenced'
with open('activate.json', 'x') as f:
    json.dump(inventory, f)
PY
bash pihole-ha.run activate activate.json
bash pihole-ha.run verify inventory.json
```

Expect one active owner and one standby, authenticated dashboard checks and a healthy quorum. Point static clients at the VIP. New DHCP leases advertise it automatically. From a test client query `dig @VIP blocked.ha.test` and expect `0.0.0.0`. Verify a permitted external domain through your actual upstream. Renew a disposable client's lease and check its name and reverse lookup using `dig @VIP name.your-domain` and `dig @VIP -x ADDRESS`.

## Dashboard and operations

Open `https://VIP/admin/ha`, substituting the virtual IP. Each DNS node has a distinct self-signed web certificate. Verify both fingerprints over a trusted management channel. On each DNS node run `sudo openssl x509 -in /var/lib/pihole-ha/web.crt -noout -fingerprint -sha256`. Trust the verified certificates in your client or use a trusted proxy with both certificates pinned. Failover changes the certificate. To retrieve the generated shared password locally on a trusted console, run the following on a DNS node. Do not paste the output into support requests.

```bash
sudo sed -n 's/^FTLCONF_webserver_api_password=//p' /var/lib/pihole-ha/web.env
```

* Run `sudo pihole-ha doctor` and `sudo python3 /var/lib/pihole-ha/monitor.py replicas` on either DNS node. The second command compares all three journals at one revision. A missing member prevents full verification even when two voters are serving.
* Check `sudo journalctl -u pha-owner -u pha-ftl -u pha-quorum --since today` and `sudo bash /var/lib/pihole-ha/audit.sh` for service and certificate issues. The witness runs only the quorum service. Certificates have a roughly 20-year lifetime. Protect the keys and plan replacement before expiry or after suspected compromise.
* Two voters are required. A hard outage can interrupt DNS during ownership expiry and promotion. If ownership is unclear, isolate conflicting servers and restore quorum before restarting services. Never force two DHCP owners or replace the live journal with an older copy.
* For a lab failover test, record a client lease, power off the primary and verify the same A and PTR answers on the VIP **before** renewing. Restart the primary, wait for handback and run `verify` and `replicas` again. Avoid this test on a busy LAN.
* To abandon a cutover, fence both new DNS nodes from the client LAN first. Confirm both have stopped serving, reconcile leases issued since activation, then restore the prior service from verified backups. Keep the three members' storage intact until recovery is confirmed.

## Scope and updates

This candidate provides DHCPv4 lease replication, local DNS continuity, quorum, HTTPS and a read-only HA dashboard. It does not synchronize later dashboard changes, subscriptions or static reservations. Maintain identical configuration on both members. IPv6 DHCP, Docker, non-Linux witnesses, automatic upgrades, unattended node replacement and the private compatibility lab are outside this release. Do not run stock `pihole -up` against the custom FTL.

Run `python3 stable.py` to check upstream release tags. A newer version still requires compatibility validation. The baseline uses Core 6.7 schema, Web 6.6.2, patched FTL 6.9.1, Mbed TLS 4.3.0 and etcd 3.6.18. This distribution supplies integration source and build instructions. Upstream terms apply to fetched components. See [FTL licensing](ftl/LICENSE), [dnsmasq licensing](ftl/COPYING-v3) and the repository license.

### Reading the HA dashboard

Both cards are green when the owner serves DNS and DHCP and the other node is ready to take over. **Active** shows the current owner. **Standby** requires a recent report from the other node, agreement on the owner, inactive DNS and DHCP on the standby, and a matching lease journal at one revision across all three members. This check does not compare blocklists or static settings. Times use the browser's time zone.

**Check peer** means a recent check failed. **Unverified** means the dashboard cannot confirm the state. It stops trusting a peer reading after 50 seconds and the active reading after 12 seconds. A grey card alone does not establish a DNS outage.

The preview installer starts `pha-display.service` on each DNS node. Every 15 seconds the standby overwrites its own `dashboard/<role>` entry through the existing authenticated etcd connection. The entry contains a timestamp, the owner address and a readiness flag. The active node checks it and the three journal replicas. On the witness, `pha-witness-check.service` reads the owner on each member over mutual TLS every 15 seconds. It writes a timestamp, owner address and revision to `dashboard/witness` only when all three agree. The active node requires a matching revision and a witness observation less than 45 seconds old. Missing confirmation prevents a green Standby card even when two nodes can still serve traffic. This does not change quorum or failover rules. No extra port is needed. This service cannot promote a node through the display protocol and its output is never used to decide ownership.

For persistent failures the service logs a warning after five minutes and records recovery. Check `journalctl -u pha-display` on each node. For external alerts, monitor the service itself as well as the age of `/run/pihole-ha/peer.json` on the active node. A stopped process cannot log its own failure. The preview does not include a push delivery service.
