# Changelog

All notable changes to pihole-ha, newest first. Versions are the `vMAJOR.MINOR.PATCH` release tags in git; the current one drives the "update available" badge in the HA panel.

## v3.19.56 — 2026-12-31
- Show sync logs in pihole-ha logs pihole-ha logs followed only the daemon and dashboard, so config sync and pull messages never appeared. It now shows every pihole-ha program.
- Copy the cluster key with your own ssh keys cluster-key runs under sudo, so ssh ran as root and used root's keys and known_hosts, which usually reach no peer. On nodes with password login off every copy failed. It now connects as the user who ran sudo.

## v3.19.55 — 2026-12-21
- Sign the next build as soon as the primary gets its key
- Show a failing config sync in the panel

## v3.19.54 — 2026-12-16
- Forward the Pi-hole session, not another app's cookie

## v3.19.53 — 2026-12-16
- Say why a Pushover save or test failed

## v3.19.52 — 2026-11-30
- Show the VIP holder on every node's panel

## v3.19.51 — 2026-11-27
- Release the VIP when the Pi-hole container stops
- Name the last-pull temp file per process, not per script

## v3.19.50 — 2026-11-26
- Announce a VIP claim only when the address was actually added

## v3.19.49 — 2026-11-26
- Keep the DNS-only VIP when one gateway ping is lost

## v3.19.48 — 2026-11-19
- Stop reading dig's timeout text as a resolved address

## v3.19.47 — 2026-11-18
- Reach this node's Pi-hole API when its access list excludes loopback

## v3.19.46 — 2026-11-17
- Find this node's own Pi-hole API on whatever address it listens

## v3.19.45 — 2026-11-17
- Send failover notifications in Docker, and say why a write was refused

## v3.19.44 — 2026-11-16
- Keep the last-pull record whole when two sync pulls overlap

## v3.19.43 — 2026-11-16
- Set the VIP address from the panel, and make VIP settings reach every node

## v3.19.42 — 2026-11-16
- Show an unreadable reply instead of guessing it was the login page

## v3.19.41 — 2026-11-16
- Refuse to update inside the container, and keep logs out of API replies
- Remove browser-test snapshots that were committed by accident

## v3.19.40 — 2026-11-15
- Stop telling a DNS-only cluster its VIP needs Pi-hole DHCP

## v3.19.39 — 2026-11-15
- Leave the DHCP Master box out of a DNS-only cluster

## v3.19.38 — 2026-11-15
- Take what the forks got right: a clean port, an owed reload, DHCP env

## v3.19.37 — 2026-11-15
- Repair a config directory an older installer locked to 0700

## v3.19.36 — 2026-11-15
- Stop a saved peer password from locking the panel out of its own config

## v3.19.35 — 2026-11-15
- Ask pihole-FTL for one process at a time, and require the second node

## v3.19.34 — 2026-11-14
- Reach this node's API at its own address when loopback has nothing on it

## v3.19.33 — 2026-11-12
- Stop advertising the VIP as the DHCP server identifier

## v3.19.32 — 2026-11-12
- Report a failed spawn as one, not as a missing curl

## v3.19.31 — 2026-11-12
- Let the viewer choose the clock instead of pinning it

## v3.19.30 — 2026-11-12
- Say why a control failed instead of leaving it looking busy

## v3.19.29 — 2026-11-10
- Give the swapped gravity.db the ownership FTL needs

## v3.19.28 — 2026-11-09
- Let the sync speak in the container log

## v3.19.27 — 2026-11-06
- Deliver the FTL reload, instead of reporting one that never happened

## v3.19.26 — 2026-11-04
- Make the stranded-VIP probe interval a knob

## v3.19.25 — 2026-11-04
- Fix the probe rate limit I got backwards, and warn when two nodes serve DHCP

## v3.19.24 — 2026-11-03
- Probe for a stranded VIP on its own clock, and hand over only to a node that can serve

## v3.19.23 — 2026-11-03
- Treat a port as a number, whatever the environment hands over

## v3.19.22 — 2026-11-03
- Match the docs assertion on text the prose cannot rewrap

## v3.19.21 — 2026-11-03
- Correct the PID-namespace advice, and document the way out of it

## v3.19.20 — 2026-11-03
- Keep a stranded VIP until the node we defer to can actually hold it

## v3.19.19 — 2026-11-02
- Pick up a VIP that nobody is holding

## v3.19.18 — 2026-11-02
- Stop claiming a VIP another daemon owns, and say what "Unknown IP" compared

## v3.19.17 — 2026-11-01
- Keep announcing the VIP while holding it

## v3.19.16 — 2026-10-31
- Let a node be told its own address, for Pi-hole on a bridge network

## v3.19.15 — 2026-10-31
- Announce the VIP so the LAN learns it moved

## v3.19.14 — 2026-10-30
- Record a sync that found nothing to do, not just one that changed something

## v3.19.13 — 2026-10-29
- Rebuild when the published payload is gone, and stop Docker throwing it away

## v3.19.12 — 2026-10-29
- Put VERSION in the sidecar image it was being staged from

## v3.19.11 — 2026-10-29
- Stop calling every node in a DNS-only cluster "Standby"

## v3.19.10 — 2026-10-27
- Document the per-node web port in the Docker node list

## v3.19.9 — 2026-10-27
- Give the Pi-hole container what the HA page actually reads

## v3.19.8 — 2026-10-26
- Say when config from the environment is being ignored, and when a node last synced

## v3.19.7 — 2026-10-18
- Say why the sidecar build needs Pi-hole to answer the Docker bridge

## v3.19.6 — 2026-10-18
- Stop the panel injection hijacking or deadlocking Pi-hole's own startup

## v3.19.5 — 2026-10-18
- Name the Docker traps the example walks people into

## v3.19.4 — 2026-10-17
- Identify the Pi-hole container by what runs in it, not by its image name

## v3.19.3 — 2026-10-13
- Ship synced upstreams as JSON, and stop ignoring a mistyped sync toggle

## v3.19.2 — 2026-10-12
- Compare the synced lists too, not just the scalar settings

## v3.19.1 — 2026-10-12
- Stop when asked, and stop restarting FTL for settings that did not change

## v3.19.0 — 2026-10-10
- Keep a pause local, and stop the publisher role moving on one missed check
- Document the blocking checks that shipped in 3.18

## v3.18.1 — 2026-09-30
- Refuse a blocklist that applies to nobody, and say when a publish is refused

## v3.18.0 — 2026-09-30
- Refuse to spread a blocklist that blocks nothing, and notice when one does

## v3.17.0 — 2026-09-27
- Converge on the newest priority order instead of announcing it once

## v3.16.7 — 2026-09-24
- Make the VIP the default in a DHCP-HA install, not the thing you opt into

## v3.16.6 — 2026-09-24
- The kill switch must not take DNS off the network either
- Follow the master-aware stand-down in the tests that assumed the helper
- Fix the failure modes a homelab actually hits
- Sign what standbys actually decide from, and stop publishing secrets
- Follow the repo a node was installed from, not upstream
- Add a tool to create the config-sync key and push it to peers

## v3.16.5 — 2026-09-24
- Cover the DNS-health precondition in the loop harness, and normalise the interval
- Stop a peer, or the LAN, from taking over a node
- Say why a join failed, and test the loop that decides who holds the VIP

## v3.16.4 — 2026-09-24
- Identify a scanned node by its own address, not by the VIP it is holding
- Standing down must give back the VIP and DHCP, not just stop taking over

## v3.16.3 — 2026-09-20
- Read Pi-hole's API by shape, not by the whitespace it happens to use

## v3.16.2 — 2026-09-19
- Say why our own Pi-hole API check failed, and stop assuming peers are on port 80

## v3.16.1 — 2026-09-19
- Stop calling every unrecognised auth reply a wrong password
- Declare the peer maps in tests the way the daemon does

## v3.16.0 — 2026-09-18
- Hand Pi-hole API sessions back instead of abandoning them, so restarts stop exhausting the seats
- A node no longer authenticates to itself, so it stops reporting itself as locked
- Docker can finally tune failover timing and `STANDBY_ONLY`

## v3.15.0 — 2026-09-18
- Detect whether a peer needs a password, instead of discovering it by failing a login
- Notice when a password is added or removed on a live cluster, without waiting for a restart
- Skip the login entirely on a peer that needs none, and flag a stored password that is now unused

## v3.14.1 — 2026-09-18
- Keep the Pi-hole password the installer asks for, instead of discarding it
- Store this node's own password too, so it stops reporting itself as locked

## v3.14.0 — 2026-09-18
- A node that cannot log in to a peer no longer seizes DHCP and the VIP from it
- New `STANDBY_ONLY` in nodes.conf: a node that will never take over
- Stop reporting "API unreachable" for a peer whose API is answering and refusing the login

## v3.13.5 — 2026-09-18
- Read the last line of auth.conf even when the file has no trailing newline

## v3.13.4 — 2026-09-17
- Stop reporting a peer that has no Pi-hole password as having rejected ours
- Make pressing Save retry straight away, even when the password is unchanged

## v3.13.3 — 2026-09-17
- Say why a password save was refused, instead of silently restoring the password box
- Tell a rejected session apart from not being able to check the session at all
- Stop a busy node's session check timing out at 2s and being reported as a bad password

## v3.13.2 — 2026-09-17
- Stop the Auth row spinning forever when a peer login never succeeds
- Say why a login failed in the panel, not just in the log
- Name the common trap by name: auth.conf is per-node, so a password saved on one node is not on the others
- Retry a peer login immediately when its password changes, instead of waiting out the backoff

## v3.13.1 — 2026-09-17
- Make the login timeout tunable in Docker too, via `PIHOLE_HA_AUTH_TIMEOUT`
- Point a login-timeout message at the knob that exists on that deployment

## v3.13.0 — 2026-09-17
- Wait longer for a peer login, and show a countdown instead of appearing to hang
- Say why a login failed: too slow, wrong password, unreachable, or out of API seats
- Back off after a failed login instead of re-hashing the password every 10 seconds
- New `AUTH_TIMEOUT` (default 10s) and `AUTH_RETRY_SEC` (default 60s) in `nodes.conf`

## v3.12.17 — 2026-09-16
- Keep sync timers firing after a reboot once the interval is changed

## v3.12.16 — 2026-08-27
- Report the local payload again in the diagnostics

## v3.12.15 — 2026-08-27
- Report the hash that actually changes, and stop failed builds inflating the version

## v3.12.14 — 2026-08-26
- Let each node choose where its sync files are stored

## v3.12.13 — 2026-08-24
- Reclaim the old memory-disk payload when updating, not only on a fresh install

## v3.12.12 — 2026-08-24
- Stop the config payload from filling memory on small systems

## v3.12.11 — 2026-08-23
- Say what actually failed when the HA panel cannot load

## v3.12.10 — 2026-08-22
- Fix the installer failing on Arch and misreporting the Pi-hole port

## v3.12.9 — 2026-08-21
- Make Docker nodes honour the sync interval you set

## v3.12.8 — 2026-08-20
- Fix Docker nodes both claiming the primary role, and a stalled first start

## v3.12.7 — 2026-08-20
- Stop Docker nodes crash-looping when config syncs

## v3.12.6 — 2026-08-20
- Sync local CNAME records to the standby nodes

## v3.12.5 — 2026-08-05
- Stop a daemon restart from deleting the sync manifest and payload

## v3.12.4 — 2026-08-05
- Restart a stopped sync timer instead of stalling until the next role change
- Name a publisher holding no manifest as the fault in the debug bundle

## v3.12.3 — 2026-08-05
- Collect sync state, sync logs and a cluster manifest table in the debug bundle
- Never mistake the VIP for the node's own address
- Fix DHCP notifications silently dying on a root-only notify.conf
- Uninstall: remove pihole-ha-monitor, and unpatch the sidebar robustly
- Stop reporting a connection error when the dashboard answered
- inject: set sidebar.lp mode explicitly after patching

## v3.12.2 — 2026-08-01
- Log every DHCP lease-hook invocation and skip reason

## v3.12.1 — 2026-08-01
- Enable both sync timers on every node so role changes cannot break sync
- Fix sync timers never firing when installed or enabled after boot

## v3.12.0 — 2026-08-01
- Make Add Node work from either side, and probe before joining

## v3.11.0 — 2026-08-01
- Drive DHCP state through the platform layer, document join/leave
- Make cluster join/leave safe and add it to the UI
- Replace per-tick forks in check_peer with bash builtins

## v3.10.17 — 2026-07-19
- Uninstall: revert host changes so Pi-hole is left as it was

## v3.10.16 — 2026-07-17
- Overview: stack state badge above last-check date on narrow screens

## v3.10.15 — 2026-07-17
- Overview: render system-state + last-check as right-aligned label badges

## v3.10.14 — 2026-07-17
- Notify: make ignored-host highlight red in every theme

## v3.10.13 — 2026-07-17
- Notify: label the picker legend so bold red = ignored is explicit

## v3.10.12 — 2026-07-17
- Notify: highlight ignored hosts in the picker instead of a mirror list

## v3.10.11 — 2026-07-17
- Notify: show host name beside each ignored MAC

## v3.10.10 — 2026-07-17
- Picker: carry all MACs of a multi-MAC reservation, not just the first

## v3.10.9 — 2026-07-17
- Fix static-host picker: parse dnsmasq reservations robustly

## v3.10.8 — 2026-07-17
- Pushover 'Config Synced': show build time in local time, not UTC

## v3.10.7 — 2026-07-17
- Auth status: distinguish 'no password' from 'authenticated'

## v3.10.6 — 2026-07-17
- VIP: make the 'orbit' flavor self-explanatory (clarify it's the VIP)

## v3.10.5 — 2026-07-17
- Panel: subtle astrophysics flavor for cluster state

## v3.10.4 — 2026-07-17
- Revert "Add subtle Star Trek touches: hidden 'lcars' and 'engage' commands"

## v3.10.3 — 2026-07-17
- Add subtle Star Trek touches: hidden 'lcars' and 'engage' commands

## v3.10.2 — 2026-07-16
- Fix build/check time display: emit UTC, render in viewer's local time (#3)
- README: document sync-publisher failover + content-versioned catch-up

## v3.10.1 — 2026-07-15
- sync-pull: adopt a higher config-version even when content is unchanged

## v3.10.0 — 2026-07-15
- Drive catch-up by content-version, not pull-count (fixes multi-node lease loss)

## v3.9.2 — 2026-07-15
- sync-pull: apply dhcp.hosts/dns.hosts after the FTL restart, not before

## v3.9.1 — 2026-07-15
- sync-pull: never apply an empty DHCP-reservation or custom-DNS list

## v3.9.0 — 2026-07-15
- Restore auto-promoting sync publisher with catch-up on primary recovery

## v3.8.5 — 2026-07-14
- pihole-ha update: exec the installer + point the UI at the new command

## v3.8.4 — 2026-07-14
- pihole-ha status: read local status file first; document the command

## v3.8.3 — 2026-07-14
- Add global 'pihole-ha' management command (update from anywhere)

## v3.8.2 — 2026-07-13
- Docker: inject the HA panel without a bind-mounted script

## v3.8.1 — 2026-07-13
- Docker: set DHCP_HA in generated config instead of defaulting to DHCP-HA
- Polish CHANGELOG: curated release notes and themed pre-3.0 summary
- Add CHANGELOG.md with full history; auto-maintain it on release

## v3.8.0 — 2026-07-11
- Filter new-device DHCP notifications by hostname (case-insensitive), alongside the existing MAC ignore list — a match on either silences the alert.
- Added an unofficial / non-affiliation notice to the README.

## v3.7.1 — 2026-07-07
- Hardened Pushover notifications: the full message is always sent, and the per-kind mute tag is carried out-of-band so it can neither truncate an alert nor be smuggled into one.

## v3.7.0 — 2026-07-07
- Restored per-kind Pushover mute controls — silence individual notification types (failover, VIP, sync, new-device, …) without disabling Pushover entirely. Changes replicate to peers.

## v3.6.1 — 2026-07-07
- The HA panel now follows Pi-hole's light/dark theme automatically instead of forcing a light background.
- Documented the join-by-IP fallback and "node not found" troubleshooting in the README.

## v3.6.0 — 2026-07-06
- Installer no longer misses live nodes sitting behind a slow `:8887` (raised the scan timeout).
- The panel shows the update command on its own line when a node is behind.

## v3.5.0 — 2026-07-06
- Installer offers to join a node by IP when auto-discovery finds no existing cluster.

## v3.4.1 — 2026-07-06
- Ensure `openssl` is installed for sync signing, and warn clearly if it's missing.

## v3.4.0 — 2026-07-06
- Config-sync payloads are now HMAC-signed and verified on pull; untrusted DHCP data is escaped before use.

## v3.3.0 — 2026-07-06
- Failover timing is tunable in `nodes.conf` (check interval, activate/deactivate delays).
- Documented sync-manifest failover to a healthy peer.

## v3.2.0 — 2026-07-06
- Hardened config sync with robust DHCP-host parsing and manifest failover.

## v3.1.1 — 2026-07-06
- Version badge is rendered server-side, so it never briefly shows "unknown".

## v3.1.0 — 2026-07-06
- Added the `pihole-ha-debug` diagnostics collector for troubleshooting.
- Clarified that config sync is change-gated, not on a fixed clock.

## v3.0.0 — 2026-07-06 — first public release
- **Failover / VIP:** health-based VIP failover for DNS-only deployments, with split-brain protection; the VIP toggle is allowed in DNS-only mode via mode-aware authority.
- **Auth:** fixed panel reads and writes failing on password-protected Pi-holes; closed a Pi-hole API session leak that exhausted `webserver.api.max_sessions` (including peer-session cleanup after propagation).
- **Web UI:** fixed the panel wiping the password field while typing; added the version badge and update-available indicator.
- **Installer:** added `--update` and `--uninstall`; reliable removal of a node from the cluster; no longer aborts when Docker is installed but not running; patches the sidebar without `python3`; auto-detects DHCP-HA vs DNS-only.
- **Other:** `PIN_DNS` opt-out for system-DNS pinning; the `./release` helper; README and license cleanup.

---

## Pre-3.0.0 — private development (2026-02 – 2026-06)

Before the first public release the project was built out in a private repo and wasn't yet on a semver scheme. This is a condensed summary of that work by area, rather than a commit-by-commit log.

### DHCP failover
- Priority-based automatic failover with anti-flap, instant primary activation, and FTL-crash recovery.
- Manual DHCP master override and a cluster-wide HA enable/disable kill-switch, both propagated to every node.
- Health checks run even when HA is disabled, so the dashboard always reflects real peer state; check interval tuned to 10s.

### Virtual IP
- Optional floating VIP with auto-detected interface, advertised as both DNS server and DHCP server-id.
- Self-healing dnsmasq VIP config that survives Pi-hole upgrades.
- VIP control restricted to the active DHCP master.

### Config sync
- HTTP pull model replacing the original SSH-based sync — no keys, no rsync, no shared filesystem.
- Change-gated payloads covering the gravity DB, DHCP static leases, custom DNS records, adlists, and FTL settings.
- Any node can be promoted to sync publisher, with auto-promotion when the configured primary is down.
- Bootstrap protection so a freshly rebuilt primary can't overwrite good standby config.
- `sync.conf` (interval and per-component toggles) replicated across the cluster.

### Web UI
- Native panel embedded in Pi-hole's admin page at `/admin/ha`, served through a same-origin API proxy that fixes HTTPS mixed-content.
- Priority-order control, per-card descriptions, and sync/settings toggles.

### Notifications
- Built-in Pushover support (replacing an external script), HTML-formatted with a per-node health breakdown.
- Reliable delivery during failover — resolves `pushover.net` via peers or the system resolver when local DNS is flapping.
- `notify.conf` synced across nodes, per-kind mute toggles, and new-device alerts enriched with a MAC-vendor lookup.

### MAC vendor lookup
- Local IEEE OUI database first with a throttled API fallback; the DB self-updates monthly.
- Resolves sub-allocated MACs (MA-M / MA-S / IAB), not just 24-bit OUIs, and uses Pi-hole's own `macvendor.db`.

### Installer & cluster management
- Unified installer, a cluster join/leave API with a "Leave Cluster" button, and a dynamic `nodes.conf` (no hardcoded IPs).
- Auto-detects the Pi-hole web port and existing VIP, resolves port conflicts, and supports a Docker sidecar deployment.

### Security & hardening
- API authentication using Pi-hole's own password; structured logging, input validation, and config versioning.
- Fixes for RCE / XSS / injection vectors and removal of credentials that had been committed.
- `resolv.conf` pinned to `127.0.0.1` and a hardened VIP-claim path.
