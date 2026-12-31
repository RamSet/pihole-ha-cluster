# Quorum preview 1

Source for review by Pi-hole HA contributors. The fork's root installer still targets the original two-node design. **Do not run these components alongside an existing HA controller.** This preview does not ship a runnable installer, prebuilt FTL or a production update service.

## What changes

Two DNS and DHCP servers share one IPv4 address. An independent third etcd voter stores the lease journal. The preferred primary can return only through a coordinated transfer. Either server needs a majority and current state to serve DHCP. Loss of a majority can interrupt service.

* [Owner](owner.py) manages ownership, local fencing and a brief DNS overlap during planned transfers. Only one node should answer DHCP. The journal endpoint uses mutual TLS on loopback.
* [FTL patch](ftl/lease-commit.patch) connects DHCPv4 acknowledgement to the journal. It targets Pi-hole FTL v6.9.1 at `c7990ff1a8668670d64315e00875e6111fb554fa` and adds a libcurl dependency. Stock FTL alone cannot provide this guarantee.
* [Monitor](monitor.py) compares the journal on three distinct members at the same etcd revision. Comparing independent latest reads can flag normal lease changes as drift.
* [Coordinator](coordinator.py) and the shell templates show how staging, private certificates, service startup and dashboard verification fit together. They assume dedicated Debian 13 hosts, systemd, nftables, authenticated etcd, static addresses and trusted management transport. The witness also holds lease data and requires equivalent protection.

## Read-only review

Run `python3 stable.py` with Python 3.11 or later to compare the preview baseline with public GitHub stable releases for Core, Web and FTL. No token or administrator access is required. A test recommendation is not an approval or an installation. Major changes require manual review.

To check the patch without changing a Linux FTL checkout at the commit above, run `git apply --check /absolute/path/to/quorum-preview/ftl/lease-commit.patch` from that checkout.

## Compatibility and limits

The reference stack uses Core 6.7, Web 6.6.2 and patched FTL 6.9.1. For a new release, validate the combined versions in isolation. Verify dashboard authentication and navigation, blocklist refresh and database integrity, dynamic DHCP, forward and reverse records, UDP and TCP DNS, exclusive ownership and three matching replicas. Test rollback after both members have changed. Require a fresh recovery check before a supervised deployment.

Private infrastructure automation, test harnesses, inventories, signing material, databases and logs are excluded. The launcher is a build template with an archive digest placeholder. The coordinator expects separately supplied dependencies, dashboard assets, etcd tools and a verified patched FTL build. The sample guard pins the reference binary. Rebuilding requires independent validation and a new digest. No generic binary upgrade or migration path is included.

The repository license covers the original integration code. FTL and dnsmasq changes retain their upstream notices and terms in [FTL license](ftl/LICENSE) and [dnsmasq license](ftl/COPYING-v3).
