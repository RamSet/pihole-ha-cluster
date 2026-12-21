/* Pi-hole HA Cluster - Native Web UI JavaScript
 * Uses same-origin ha-api proxy to avoid cross-origin/mixed-content issues
 */
$(function () {
    "use strict";

    var $haCfg = $("#ha-config");
    var NODES = $haCfg.length ? JSON.parse($haCfg.attr("data-nodes")) : (window.HA_NODES || []);

    var GATEWAY_IP = ($haCfg.length ? $haCfg.attr("data-gateway") : window.HA_GATEWAY) || "";

    // Build PROMOTE_IDS dynamically from NODES
    var PROMOTE_IDS = {};
    NODES.forEach(function (n) {
        PROMOTE_IDS[n.ip] = "promote-" + n.ip.replace(/\./g, "_");
    });

    // Build MASTER_IDS dynamically from NODES
    var MASTER_IDS = { "auto": "master-auto" };
    NODES.forEach(function (n) {
        MASTER_IDS[n.ip] = "master-" + n.ip.replace(/\./g, "_");
    });

    var API = "ha-api";

    // ---- One API call at a time ----
    //
    // Every call below is served by ha-api.lp, which reaches the :8887 API by
    // spawning curl -- and pihole-FTL cannot spawn reliably from two of its web
    // threads at once. Measured on a live node with an otherwise empty Lua page
    // whose only work is io.popen("echo ok"): 500 requests one after another,
    // zero failures; the same page two at a time starts returning "Bad file
    // descriptor", and six at a time (which is what this page used to do on
    // every tick) fails about one request in fifty. Retrying inside the page
    // does not close it -- four attempts still leave a residue failing
    // outright -- so the fix is to stop asking FTL to spawn concurrently.
    //
    // Reads are coalesced: a poll already waiting in the queue will come back
    // just as fresh, so an identical one is handed the same promise instead of
    // being queued behind it. Everything not in this list is a write and always
    // goes, including two clicks on the same control.
    var READ_ACTIONS = ["status", "version", "sync-config", "sync-manifest",
                        "master-config", "priority-config", "vip-config",
                        "notify-config", "notify-dhcp-hosts", "ha-config"];
    var apiQueue = [];
    var apiBusy = false;

    function isReadAction(url) {
        var m = /[?&]action=([a-z-]+)/.exec(url || "");
        return !!m && READ_ACTIONS.indexOf(m[1]) !== -1;
    }

    function haAjax(opts) {
        if (isReadAction(opts.url)) {
            for (var i = 0; i < apiQueue.length; i++) {
                if (apiQueue[i].opts.url === opts.url) return apiQueue[i].d.promise();
            }
        }
        // A request that never finished would wedge the queue for good. ha-api
        // gives up on its own curl after 4s, so this is only a backstop.
        if (!opts.timeout) opts.timeout = 15000;
        var job = { opts: opts, d: $.Deferred() };
        apiQueue.push(job);
        apiPump();
        return job.d.promise();
    }

    function apiPump() {
        if (apiBusy || !apiQueue.length) return;
        apiBusy = true;
        var job = apiQueue.shift();
        $.ajax(job.opts)
            .done(function () { job.d.resolveWith(this, arguments); })
            .fail(function () { job.d.rejectWith(this, arguments); })
            .always(function () { apiBusy = false; apiPump(); });
    }

    // A hidden tab has nothing to show, and its polls are indistinguishable
    // from a second admin's at the far end: they are what turns one open page
    // into concurrent spawns. Polling resumes with a full refresh when the tab
    // comes back. document.hidden is treated as visible where it is missing.
    function whenVisible(fn) {
        return function () { if (document.hidden !== true) fn(); };
    }

    // Escape untrusted values before inserting into HTML (text or double-quoted attribute).
    function escapeHtml(s) {
        return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
            return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
        });
    }

    var statusData = null;
    var prevReach = {};        // per-node last-seen reachability (for redshift/blueshift)
    var syncCfg = null;
    var syncErr = null;
    var syncManifest = null;
    var notifyCfg = null;
    var masterCfg = null;
    var masterErr = null;
    var vipCfg = null;
    var vipErr = null;
    var vipDirty = false;      // the address field holds an unsaved edit
    var haCfg = null;
    var haErr = null;
    var authPending = {};  // ip -> Date.now() of the last auth save (bounds the spinner)
    // Long enough for the daemon to reload auth.conf on its next CHECK_INTERVAL
    // round and finish a password hash, short enough that a wrong password does
    // not look like a hang. The daemon clears its retry backoff when a password
    // actually changes, so this does not have to cover AUTH_RETRY_SEC.
    var AUTH_SPIN_MS = 30000;
    var saveError = {};  // ip -> why the last password save was refused

    // Whether this cluster manages DHCP, as the page was rendered (see
    // applyDhcpMode). Set before the first polls, which consult it.
    var dhcpManaged = $("#master-row").css("display") !== "none";

    // Initial polls
    pollStatus();
    pollSync();
    pollNotify();
    pollMaster();
    pollVip();
    pollHa();
    pollVersion();  // once on load; the backend caches the upstream check daily

    // Periodic polling, paused while the tab is hidden
    setInterval(whenVisible(pollStatus), 5000);
    setInterval(whenVisible(pollSync), 15000);
    setInterval(whenVisible(pollNotify), 15000);
    setInterval(whenVisible(pollMaster), 5000);
    setInterval(whenVisible(pollVip), 10000);
    setInterval(whenVisible(pollHa), 5000);
    $(document).on("visibilitychange", function () {
        if (document.hidden === true) return;
        pollStatus();
        pollSync();
        pollNotify();
        pollMaster();
        pollVip();
        pollHa();
    });

    // ---- Event bindings (CSP-safe, no inline onclick) ----
    // Clock format. Redraw from the state already in hand so the change is
    // visible at once instead of on the next poll, up to 15s later.
    $("#ha-clock-fmt").val(clockPref());
    $(document).on("change", "#ha-clock-fmt", function () {
        setClockPref($(this).val());
        pollStatus();
        renderSync();
    });
    $(document).on("click", "#toggle-ha", function () { window.haHaToggle(); });
    $(document).on("click", "#toggle-vip", function () { window.haVipToggle(); });
    $(document).on("click", "#vip-address-save", function () { window.haVipSave(); });
    $(document).on("input", "#vip-address", function () { vipDirty = true; });
    $(document).on("keydown", "#vip-address", function (e) { if (e.which === 13) window.haVipSave(); });
    $(document).on("click", "#toggle-enabled", function () { window.haToggle("enabled"); });
    $(document).on("click", "#toggle-gravity", function () { window.haToggle("gravity"); });
    $(document).on("click", "#toggle-dhcp", function () { window.haToggle("dhcp"); });
    $(document).on("click", "#toggle-dns", function () { window.haToggle("dns"); });
    $(document).on("click", "#toggle-settings", function () { window.haToggle("settings"); });
    $(document).on("click", "#toggle-notify", function () { window.haNotifyToggle(); });
    $(document).on("click", "#sync-now-btn", function () { window.haSyncNow(); });
    $(document).on("change", "#sync-interval", function () { window.haSyncInterval($(this).val()); });
    $(document).on("click", "#notify-save-btn", function () { window.haNotifySave(); });
    $(document).on("click", "#notify-test-btn", function () { window.haNotifyTest(); });
    $(document).on("click", "#master-auto", function () { window.haSetMaster("auto"); });
    $(document).on("click", ".ha-re-enable-btn", function () { window.haHaToggle(); });
    $(document).on("click", ".ha-auth-save", function () {
        window.haSetAuth($(this).data("ip"), $(this).data("idx"));
    });
    $(document).on("click", ".prio-up", function () {
        window.haMovePrio($(this).data("idx"), -1);
    });
    $(document).on("click", "#join-btn", function () { window.haJoinNode(); });
    $(document).on("keypress", "#join-ip", function (e) {
        if (e.which === 13) window.haJoinNode();
    });
    $(document).on("click", ".prio-remove", function () {
        window.haRemoveNode($(this).data("ip"));
    });
    $(document).on("click", ".prio-down", function () {
        window.haMovePrio($(this).data("idx"), 1);
    });
    NODES.forEach(function (n) {
        var ipId = n.ip.replace(/\./g, "_");
        $(document).on("click", "#master-" + ipId, function () { window.haSetMaster(n.ip); });
        $(document).on("click", "#promote-" + ipId, function () { window.haPromote(n.ip); });
    });

    // ---- DNS-only clusters have no DHCP master ----
    //
    // With DHCP_HA=false the router (or something else) hands out leases and
    // pihole-ha never switches DHCP anywhere, so the DHCP Master box is a row
    // of buttons that control nothing -- asked for by someone running exactly
    // that. The page is rendered with the box already left out, from nodes.conf;
    // the status file then keeps it honest if the mode changes while the page
    // is open. Its poll is skipped too, which is one fewer request every 5s.
    function applyDhcpMode() {
        if (!statusData || typeof statusData.dhcp_ha !== "boolean") return;
        if (statusData.dhcp_ha === dhcpManaged) return;
        dhcpManaged = statusData.dhcp_ha;
        $("#master-row").toggle(dhcpManaged);
        if (dhcpManaged) pollMaster();
    }

    // ---- Status polling ----

    function pollStatus() {
        haAjax({
            url: API + "?action=status",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && !data.error) {
                statusData = data;
                applyDhcpMode();
                $("#ha-error").hide();
            } else {
                // The dashboard answered, so the connection is fine -- saying
                // otherwise sends you looking at a service that is running.
                // The usual cause is the pihole-ha daemon being stopped: it
                // writes the status file this page reads, and on a node
                // deliberately outside the cluster that is the normal state.
                statusData = null;
                showHaError(data && data.error);
            }
        })
        .fail(function (xhr, textStatus) {
            statusData = null;
            showHaError(null, xhr, textStatus);
        })
        .always(function () {
            renderOverview();
            renderHealth();
        });
    }

    // ---- Sync polling ----
    // Fire each AJAX independently - each calls renderSync on completion
    // so we never miss an update due to $.when() race conditions

    function pollSync() {
        haAjax({
            url: API + "?action=sync-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            syncCfg = (data && !data.error) ? data : null;
            syncErr = syncCfg ? null : apiReason(data);
        })
        .fail(function (xhr, textStatus) {
            syncCfg = null;
            syncErr = apiReason(null, xhr, textStatus);
        })
        .always(renderSync);

        haAjax({
            url: API + "?action=sync-manifest",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            syncManifest = (data && !data.error) ? data : null;
        })
        .fail(function () { syncManifest = null; })
        .always(renderSync);
    }

    // ---- Render: Overview cards ----

    // Clock format for the timestamps on this page: the viewer's own locale by
    // default, with 24-hour or 12-hour pinnable per browser.
    //
    // A browser reports a region, not a clock preference -- an en-US locale
    // says AM/PM whatever the desktop clock is set to, and Chrome does not read
    // the OS 12/24-hour switch -- so following the locale alone leaves someone
    // who wants "22:25:45" while watching a failover no way to ask for it.
    // Hence the override, stored in the browser rather than on the node: it is
    // a property of who is looking, not of the cluster.
    var CLOCK_KEY = "pihole-ha-clock";

    function clockPref() {
        try {
            var v = localStorage.getItem(CLOCK_KEY);
            if (v === "12" || v === "24") return v;
        } catch (e) { /* private window or storage blocked: follow the locale */ }
        return "auto";
    }

    function setClockPref(v) {
        try { localStorage.setItem(CLOCK_KEY, v); } catch (e) { /* not fatal */ }
    }

    // Render a node timestamp (UTC "...Z") in the viewer's local time, so the
    // display is correct regardless of the node's own timezone. Falls back to
    // the raw string for anything unparseable (e.g. legacy naive timestamps).
    // The date always follows the locale; only the clock is pinned.
    function fmtTime(ts) {
        if (!ts) return "—";
        var d = new Date(ts);
        if (isNaN(d.getTime())) return ts;
        var pref = clockPref();
        try {
            if (pref === "24") return d.toLocaleString(undefined, { hour12: false });
            if (pref === "12") return d.toLocaleString(undefined, { hour12: true });
        } catch (e) { /* no Intl option support: locale default below */ }
        return d.toLocaleString();
    }

    // Why the last read of the pihole-ha API failed.
    //
    // Everything on this page except the status file is proxied by ha-api to the
    // pihole-ha API on 127.0.0.1:8887, so when that API is not answering, every
    // control fails at the same moment -- and the panel used to show that by
    // sitting on "Loading..." and letting the toggles do nothing. Reported from a
    // three-node cluster where the failover toggle, the DHCP master override, the
    // member list, the VIP toggle and the sync toggles were all dead and nothing
    // on the page said why. A failed read must not look like a pending one, and a
    // control that cannot act must say what stopped it.
    // What a reply that would not parse actually was.
    //
    // This used to say "almost always its login page" whatever came back, and
    // told the reader to log in again. On a Docker cluster that advice was
    // followed, changed nothing, and left neither the user nor us with anything
    // to go on -- the message described a guess, not the reply. Only a reply
    // that IS a page is called one now; anything else is shown, since the first
    // line of it is usually the whole diagnosis.
    function unparsedReply(xhr) {
        var body = (xhr && typeof xhr.responseText === "string") ? xhr.responseText : "";
        var http = (xhr && xhr.status) ? "HTTP " + xhr.status + ", " : "";
        if (!body.replace(/\s+/g, "")) {
            return "Pi-hole answered the panel with an empty reply (" + http + "0 bytes).";
        }
        if (/<!doctype|<html|<head|<body/i.test(body.slice(0, 2000))) {
            return "Pi-hole answered the panel with a web page instead of data " +
                   "— almost always its login page. Reload this page and log in again.";
        }
        var shown = body.replace(/\s+/g, " ").replace(/^ | $/g, "");
        if (shown.length > 200) shown = shown.slice(0, 200) + "…";
        return "the pihole-ha API sent a reply the panel cannot read (" + http +
               body.length + " bytes). It starts: " + shown;
    }

    // Every control reports a refusal through this, so none of them can print
    // the bare word again.
    function refusalText(data, fallback) {
        if (!data || !data.error) return fallback;
        return data.reason ? String(data.error) + " — " + String(data.reason)
                           : String(data.error);
    }

    function apiReason(data, xhr, textStatus) {
        // A refusal carries its cause in "reason" (which of four things went
        // wrong with the session); "unauthorized" alone tells nobody what to do.
        if (data && data.error) return refusalText(data, "");
        if (textStatus === "parsererror") return unparsedReply(xhr);
        if (xhr && xhr.status) {
            return "Pi-hole's web server returned HTTP " + xhr.status +
                   " for the ha-api page.";
        }
        return "the request to ha-api did not complete.";
    }

    function showPanelError($el, reason) {
        if (!$el || !$el.length) return;
        $el.find(".ha-api-error").remove();
        $el.append('<span class="ha-api-error" style="color:#dd4b39">' +
                   '<i class="fa fa-exclamation-triangle"></i> ' +
                   escapeHtml(reason || "no data from the pihole-ha API.") + '</span>');
    }

    // Clears only our own message: these spans are also where a click's own
    // result lands ("Saved", "Sync started"), and a poll must not eat that.
    function clearPanelError($el) {
        if ($el && $el.length) $el.find(".ha-api-error").remove();
    }

    // reason === null means the request itself failed; anything else is an
    // error string the dashboard returned, which means it is reachable.
    function showHaError(reason, xhr, textStatus) {
        var title, text;
        if (reason === null || reason === undefined) {
            // This request goes to Pi-hole's own web server (ha-api, same origin),
            // NOT to port 8887 -- the panel API reads the status file directly.
            // Blaming 8887 for any failure here sent at least one person off
            // debugging a socat listener that was healthy the whole time, so
            // name what actually failed instead.
            var code = xhr ? xhr.status : 0;
            title = "Cannot load HA status";
            if (textStatus === "parsererror") {
                text = escapeHtml(unparsedReply(xhr));
                title = /a web page instead of data/.test(text) ? "Not logged in" : "Unreadable reply";
            } else if (code === 404) {
                text = "Pi-hole's web server has no <code>ha-api</code> page " +
                       "(404). The admin files were likely replaced by a Pi-hole " +
                       "update. Re-run <code>sudo pihole-ha-inject</code> " +
                       "(or <code>sudo ./install.sh --update</code>) to put them back.";
            } else if (code === 401 || code === 403) {
                title = "Not logged in";
                text = "Pi-hole refused the panel's request (" + code + "). Reload " +
                       "this page and log in again.";
            } else if (code === 0) {
                text = "The request to Pi-hole's web server did not complete " +
                       "(it timed out, or the page was closed mid-request). If this " +
                       "persists, check that Pi-hole's web interface itself is healthy.";
            } else {
                text = "Pi-hole's web server returned HTTP " + code + " for the " +
                       "<code>ha-api</code> page. Check Pi-hole's own web interface " +
                       "first; this panel is served by it.";
            }
            text += " <br><small>This panel talks to Pi-hole's web server, not to " +
                    "port 8887 &mdash; a listener on 8887 being up does not rule this out.</small>";
        } else if (String(reason).indexOf("no status file") !== -1) {
            title = "HA daemon not running";
            text = "<code>pihole-ha-dash</code> is reachable, but the " +
                   "<code>pihole-ha</code> daemon is not running on this node &mdash; " +
                   "it writes the status this page reads. On a node deliberately kept " +
                   "outside the cluster, that is expected and this page has nothing to show.";
        } else {
            title = "HA service error";
            text = "The HA service reported: <code>" +
                   $("<div>").text(String(reason)).html() + "</code>";
        }
        $("#ha-error-title").text(title);
        $("#ha-error-text").html(text);
        $("#ha-error").show();
    }

    function renderOverview() {
        // Gateway + timestamp
        var gwOk = !!(statusData && statusData.gateway);
        var allReachable = !!(statusData && statusData.peers);
        if (statusData) {
            $("#gw-status").html(
                '<i class="fa fa-circle" style="color:' +
                (gwOk ? "#00a65a" : "#dd4b39") + '; font-size:10px"></i> ' +
                "Gateway " + GATEWAY_IP + ": " +
                '<strong>' + (gwOk ? "Reachable" : "UNREACHABLE") + '</strong>'
            );
            $("#ha-timestamp").text("Last check: " + fmtTime(statusData.timestamp));
        } else {
            $("#gw-status").html(
                '<i class="fa fa-circle" style="color:#aaa; font-size:10px"></i> Gateway: No data'
            );
            $("#ha-timestamp").text("");
        }

        // Node cards
        $.each(NODES, function (i, node) {
            var $box = $("#node-box-" + i);
            var $status = $("#node-status-" + i);
            var $stats = $("#node-stats-" + i);
            var $footer = $("#node-footer-" + i);

            if (!statusData || !statusData.peers) {
                $box.attr("class", "small-box bg-aqua no-user-select");
                $status.text("---");
                $stats.html("&nbsp;");
                $footer.html(node.ip + ' <i class="fa fa-arrow-circle-right"></i>');
                return;
            }

            var peer = statusData.peers[node.ip];
            var isLocal = node.ip === statusData.node.ip;
            var dhcpActive = isLocal
                ? statusData.node.dhcp_active
                : (peer && peer.dhcp === true);
            var reachable = peer && peer.ping === true;
            if (!reachable) allReachable = false;
            // Doppler flavor: a node moving away (down) is redshifted; one that
            // was gone and is back (approaching) is blueshifted.
            var doppler = "";
            if (!reachable) {
                doppler = '<span class="text-muted" style="font-style:italic" title="receding - node unreachable">redshifted</span>';
            } else if (prevReach[node.ip] === false) {
                doppler = '<span style="color:#3c8dbc;font-style:italic" title="returning - node recovered">blueshifted</span>';
            }
            prevReach[node.ip] = reachable;
            var vipEnabled = statusData.node.vip_enabled;
            // Each node knows only its own interface; peers report theirs.
            var vipHeld = vipEnabled && (isLocal
                ? statusData.node.vip_held === true
                : (peer && peer.vip_held === true));

            var manualMaster = statusData.dhcp_master && statusData.dhcp_master !== "auto";
            var isDesignatedMaster = manualMaster && statusData.dhcp_master === node.ip;

            var bgClass;
            // A DNS-only cluster never activates DHCP anywhere, so the labels
            // below would call every node "Standby" — the VIP holder included.
            var dnsOnly = statusData.dhcp_ha === false;
            if (!reachable) {
                bgClass = "bg-red";
                $status.text("UNREACHABLE");
            } else if (dnsOnly) {
                if (vipHeld) {
                    bgClass = "bg-green";
                    $status.text("Serving DNS (VIP)");
                } else if (!vipEnabled) {
                    // No VIP to move: every node answers for itself.
                    bgClass = "bg-green";
                    $status.text("Serving DNS");
                } else {
                    bgClass = "bg-aqua";
                    $status.text("Standby");
                }
            } else if (dhcpActive && isDesignatedMaster) {
                bgClass = "bg-green";
                $status.text("MANUAL MASTER");
            } else if (dhcpActive && node.priority === 1 && !manualMaster) {
                bgClass = "bg-green";
                $status.text("DHCP Active");
            } else if (dhcpActive) {
                bgClass = "bg-yellow";
                $status.text(manualMaster ? "Failover (master down)" : "Failover Active");
            } else {
                bgClass = "bg-aqua";
                $status.text(isDesignatedMaster ? "MASTER (activating...)" : "Standby");
            }

            $box.attr("class", "small-box " + bgClass + " no-user-select");

            // Stats line: clients and leases (+ Doppler flavor)
            var statParts = [];
            if (peer && typeof peer.clients === "number") {
                statParts.push(peer.clients + " clients");
            }
            if (peer && typeof peer.leases === "number") {
                statParts.push(peer.leases + " leases");
            }
            if (doppler) statParts.push(doppler);
            $stats.html(statParts.length ? statParts.join(" &bull; ") : "&nbsp;");

            var footerParts = [node.ip];
            if (isLocal) footerParts.push("(this node)");
            if (vipHeld) footerParts.push("VIP: " + statusData.node.vip);
            $footer.html(
                footerParts.join(" &bull; ") +
                ' <i class="fa fa-arrow-circle-right"></i>'
            );

            // Leave button - only on local node's card, only if >1 node
            var $leaveBtn = $("#leave-btn-" + i);
            if (isLocal && NODES.length > 1) {
                if (!$leaveBtn.length) {
                    $box.find(".inner").append(
                        '<button id="leave-btn-' + i + '" class="btn btn-xs btn-danger" ' +
                        'style="position:absolute;top:8px;right:8px;z-index:10" ' +
                        'data-ip="' + node.ip + '">Leave Cluster</button>'
                    );
                    $("#leave-btn-" + i).on("click", function () {
                        window.haRemoveNode($(this).data("ip"));
                    });
                }
            } else {
                $leaveBtn.remove();
            }
        });

        // System state (astrophysics flavor): equilibrium when balanced,
        // perturbation when a node is redshifted, orbital decay when this node
        // can't see the gateway (isolated). Colour carries the severity.
        var $eq = $("#ha-equilibrium");
        if (!statusData) {
            $eq.text("");
        } else if (!gwOk) {
            $eq.html('<span class="label label-danger" title="gateway unreachable - this node is isolated">Orbital decay</span>');
        } else if (!allReachable) {
            $eq.html('<span class="label label-warning" title="a node is redshifted - failover is holding">Gravitational perturbation</span>');
        } else {
            $eq.html('<span class="label label-success" title="all nodes healthy and in orbit">Gravitational equilibrium</span>');
        }
    }

    // ---- Render: Health check tables ----

    function renderHealth() {
        $.each(NODES, function (i, node) {
            var $tbody = $("#health-body-" + i);

            if (!statusData || !statusData.peers || !statusData.peers[node.ip]) {
                $tbody.html(
                    '<tr><td colspan="2" class="text-center text-muted">No data</td></tr>'
                );
                return;
            }

            var peer = statusData.peers[node.ip];
            var checks = [
                { name: "Ping", val: peer.ping },
                { name: "DNS :53", val: peer.dns }
            ];

            var html = "";
            $.each(checks, function (_, c) {
                var icon, label, color;
                if (c.val === true) {
                    color = "#00a65a"; icon = "fa-check-circle"; label = "OK";
                } else if (c.val === false) {
                    color = "#dd4b39"; icon = "fa-times-circle"; label = "FAIL";
                } else {
                    color = "#aaa"; icon = "fa-minus-circle"; label = "N/A";
                }
                html += '<tr><td>' + c.name + '</td>' +
                    '<td><i class="fa ' + icon + '" style="color:' + color + '"></i> ' +
                    '<span style="color:' + color + '">' + label + '</span></td></tr>';
            });

            // Pi-hole API row: distinguish auth denied from actual failure
            var aIcon, aLabel, aColor;
            if (peer.api === true) {
                aColor = "#00a65a"; aIcon = "fa-check-circle"; aLabel = "OK";
            } else if (peer.auth === "denied") {
                aColor = "#f0ad4e"; aIcon = "fa-lock"; aLabel = "Locked";
            } else if (peer.api === false) {
                aColor = "#dd4b39"; aIcon = "fa-times-circle"; aLabel = "FAIL";
            } else {
                aColor = "#aaa"; aIcon = "fa-minus-circle"; aLabel = "N/A";
            }
            // A failing API row with no reason is what sent a reporter chasing his
            // password while his Pi-hole was simply out of API seats.
            var apiWhy = (peer.api === false && peer.auth_why)
                ? '<br><span style="color:#888;font-size:11px">' + escapeHtml(peer.auth_why) + '</span>'
                : '';
            html += '<tr><td>Pi-hole API</td>' +
                '<td><i class="fa ' + aIcon + '" style="color:' + aColor + '"></i> ' +
                '<span style="color:' + aColor + '">' + aLabel + '</span>' + apiWhy + '</td></tr>';

            // DHCP row: false = intentionally off (standby), not a failure
            var dIcon, dLabel, dColor;
            if (peer.dhcp === true) {
                dColor = "#00a65a"; dIcon = "fa-check-circle";
                dLabel = "Active" + (typeof peer.leases === "number" ? " (" + peer.leases + " leases)" : "");
            } else if (peer.dhcp === false) {
                dColor = "#f0ad4e"; dIcon = "fa-pause-circle"; dLabel = "Standby";
            } else {
                dColor = "#aaa"; dIcon = "fa-minus-circle"; dLabel = "N/A";
            }
            html += '<tr><td>DHCP</td>' +
                '<td><i class="fa ' + dIcon + '" style="color:' + dColor + '"></i> ' +
                '<span style="color:' + dColor + '">' + dLabel + '</span></td></tr>';

            // Auth row: reflect the real state — no password (open), authenticated,
            // or password required / auth failed.
            if (peer.auth === "self") {
                // This node's own row. It needs no session from itself, but its
                // Pi-hole does have a password, and saying "no password" here read
                // as a fault to at least one operator.
                delete authPending[node.ip];
                delete saveError[node.ip];
                html += '<tr><td><i class="fa fa-lock" style="color:#00a65a"></i> Auth</td>' +
                    '<td><span style="color:#888">Password set (no login needed from itself)</span></td></tr>';
            } else if (peer.auth === "none") {
                delete authPending[node.ip];
                delete saveError[node.ip];
                html += '<tr><td><i class="fa fa-unlock-alt" style="color:#888"></i> Auth</td>' +
                    '<td><span style="color:#888">No password (open)</span></td></tr>';
            } else if (peer.auth === "ok") {
                delete authPending[node.ip];
                delete saveError[node.ip];
                html += '<tr><td><i class="fa fa-lock" style="color:#00a65a"></i> Auth</td>' +
                    '<td><span style="color:#00a65a">Authenticated</span></td></tr>';
            } else if (peer.auth === "denied" && authPending[node.ip] &&
                       (Date.now() - authPending[node.ip]) < AUTH_SPIN_MS) {
                // Password was just saved, waiting for pihole-ha to pick it up.
                // BOUNDED: this used to spin forever whenever the daemon never
                // reached "ok", which turned an ordinary misconfiguration into a
                // hang with nothing on screen to explain it.
                html += '<tr><td><i class="fa fa-lock" style="color:#f0ad4e"></i> Auth</td>' +
                    '<td><span style="color:#f0ad4e">' +
                    '<i class="fa fa-spinner fa-spin"></i> Authenticating\u2026</span></td></tr>';
            } else if (peer.auth === "denied") {
                delete authPending[node.ip];
                // Say WHY, in the daemon's words. It distinguishes a timeout from a
                // wrong password from exhausted API seats from "this node has no
                // password stored for that peer at all" — the last being the common
                // trap, since auth.conf is per-node and the panel writes it only on
                // the node serving the page.
                // A refused SAVE outranks the daemon's login reason: if the password
                // never reached disk, the daemon's view is describing the old state.
                var whyText = saveError[node.ip] || peer.auth_why;
                var whyHtml = whyText
                    ? '<br><span style="color:#888;font-size:11px">' + escapeHtml(whyText) + '</span>'
                    : '';
                html += '<tr><td><i class="fa fa-lock" style="color:#dd4b39"></i> Auth</td>' +
                    '<td><span style="color:#dd4b39">Password required</span>' + whyHtml + '<br>' +
                    '<div style="margin-top:4px;display:flex;gap:4px">' +
                    '<input type="password" class="form-control input-sm ha-auth-input" ' +
                    'id="auth-pw-' + i + '" placeholder="Password" style="width:120px;display:inline-block">' +
                    '<button class="btn btn-xs btn-primary ha-auth-save" data-ip="' + node.ip + '" data-idx="' + i + '">' +
                    '<i class="fa fa-key"></i> Save</button></div></td></tr>';
            }

            // Don't clobber an input the user is actively typing into (e.g. the
            // auth password field): if focus is inside this table, skip its
            // re-render this cycle. Other nodes still update normally.
            var active = document.activeElement;
            if (active && $tbody[0] && $tbody[0].contains(active)) {
                return;
            }

            $tbody.html(html);
        });
    }

    // ---- Render: Sync panel ----

    function renderSync() {
        // Panel is always visible - server-side Lua pre-populates initial state.
        // JS only updates when API data is available.
        if (!syncCfg) {
            // The toggles below are drawn from the config file on disk, so they
            // look live while every click fails. Say so once, here.
            showPanelError($("#sync-result"), syncErr);
        } else {
            clearPanelError($("#sync-result"));
        }
        if (syncCfg) {
            $("#toggle-enabled").toggleClass("on", syncCfg.enabled);
            $("#toggle-gravity").toggleClass("on", syncCfg.gravity);
            $("#toggle-dhcp").toggleClass("on", syncCfg.dhcp);
            $("#toggle-dns").toggleClass("on", syncCfg.dns);
            $("#toggle-settings").toggleClass("on", syncCfg.settings);

            // Update interval dropdown
            if (syncCfg.interval) {
                var $sel = $("#sync-interval");
                if ($sel.val() !== String(syncCfg.interval)) {
                    $sel.val(String(syncCfg.interval));
                }
            }

            var off = !syncCfg.enabled;
            $("#toggle-gravity, #toggle-dhcp, #toggle-dns, #toggle-settings").toggleClass("disabled", off);
            $(".ha-sync-component").toggleClass("disabled", off);
            $("#sync-now-btn").prop("disabled", off);

            // Update Sync Primary buttons
            if (syncCfg.primary) {
                $.each(PROMOTE_IDS, function (ip, elemId) {
                    var $btn = $("#" + elemId);
                    if (ip === syncCfg.primary) {
                        $btn.removeClass("btn-default").addClass("btn-success");
                    } else {
                        $btn.removeClass("btn-success").addClass("btn-default");
                    }
                });
            }
        }

        // Two different questions, and a standby cares about the second:
        // when did the publisher last BUILD, and when did this node last SYNC.
        var tsParts = [];
        if (syncManifest && syncManifest.timestamp) {
            tsParts.push("Last build: " + fmtTime(syncManifest.timestamp));
        }
        if (syncCfg && syncCfg.last_pull) {
            var lp = "Last synced: " + fmtTime(syncCfg.last_pull);
            if (syncCfg.last_pull_status === "unchanged") { lp += " (nothing to apply)"; }
            tsParts.push(lp);
        } else if (syncCfg && statusData && statusData.node &&
                   syncCfg.primary === statusData.node.ip) {
            // A publisher never pulls, so an empty "last synced" is not a fault
            // — but a blank label reads like one.
            tsParts.push("this node publishes (never pulls)");
        }
        if (tsParts.length) { $("#sync-ts").text(tsParts.join(" · ")); }
        // A refused or failed pull. Without this the only sign was the journal.
        var syncFailing = !!(syncCfg && syncCfg.enabled && syncCfg.last_error);
        $("#sync-error").remove();
        if (syncFailing) {
            $("#sync-panel .box-body").prepend('<div id="sync-error" class="alert alert-danger" style="padding:8px 12px;margin-bottom:12px">' +
                '<i class="fa fa-exclamation-triangle"></i> Sync is failing on this node' +
                (syncCfg.last_error_at ? " (last attempt " + escapeHtml(fmtTime(syncCfg.last_error_at)) + ")" : "") +
                ": " + escapeHtml(syncCfg.last_error) + '</div>');
        }

        // Cluster entanglement: entangled when sync is on and every peer is
        // reachable; decoherence (link lost) when a peer is unreachable.
        var $ent = $("#sync-entangled");
        var peersOk = !!(statusData && statusData.peers);
        if (peersOk) {
            $.each(NODES, function (i, node) {
                var p = statusData.peers[node.ip];
                if (!(p && p.ping === true)) peersOk = false;
            });
        }
        if (!(syncCfg && syncCfg.enabled)) {
            $ent.hide();
        } else if (syncFailing) {
            $ent.attr("class", "label label-danger").text("Sync halted").show();
        } else if (peersOk) {
            $ent.attr("class", "label label-success").text("Cluster entangled").show();
        } else {
            $ent.attr("class", "label label-warning").text("Decoherence").show();
        }
    }

    // ---- Toggle handler ----

    window.haToggle = function (key) {
        haAjax({
            url: API + "?action=toggle&key=" + encodeURIComponent(key),
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && !data.error) {
                $.extend(syncCfg, data);
                renderSync();
            } else {
                $("#sync-result")
                    .text("Toggle failed: " + refusalText(data, "unknown"))
                    .show();
            }
        })
        .fail(function (xhr, textStatus, err) {
            $("#sync-result")
                .text("Toggle failed: " + (err || textStatus))
                .show();
            setTimeout(function () {
                $("#sync-result").fadeOut();
            }, 5000);
        });
    };

    // ---- Sync Now handler ----

    window.haSyncNow = function () {
        var $btn = $("#sync-now-btn");
        var $res = $("#sync-result");
        $btn.prop("disabled", true);
        $res.text("Syncing...").show();

        haAjax({
            url: API + "?action=sync-now",
            timeout: 10000,
            dataType: "json"
        })
        .done(function (data) {
            $res.text(data && data.ok
                ? "Sync triggered (" + data.action + ")"
                : "Sync failed"
            );
        })
        .fail(function (xhr, textStatus, err) {
            $res.text("Error: " + (err || textStatus));
        })
        .always(function () {
            setTimeout(function () {
                $btn.prop("disabled", !syncCfg || !syncCfg.enabled);
                $res.fadeOut();
            }, 5000);
        });
    };

    // ---- Sync Interval handler ----

    window.haSyncInterval = function (minutes) {
        var $res = $("#interval-result");
        $res.text("Saving...").show();
        haAjax({
            url: API + "?action=set-interval&minutes=" + encodeURIComponent(minutes),
            timeout: 6000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.interval) {
                if (syncCfg) syncCfg.interval = data.interval;
                $res.text("Saved: " + data.interval + " min");
                // Only the confirmation fades; a refusal stays up to be read.
                setTimeout(function () { $res.fadeOut(); }, 4000);
            } else {
                $res.text(refusalText(data, "Failed"));
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.text("Error: " + (err || textStatus));
        });
    };

    // ---- Promote handler ----

    window.haPromote = function (ip) {
        // Don't promote to current primary
        if (syncCfg && syncCfg.primary === ip) return;

        var $res = $("#promote-result");
        // Disable all promote buttons during request
        $(".ha-promote-group .btn").prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Promoting...').show();

        haAjax({
            url: API + "?action=promote&ip=" + encodeURIComponent(ip),
            timeout: 10000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> Promoted</span>');
                if (syncCfg) syncCfg.primary = data.primary;
                renderSync();
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.html('<span style="color:#dd4b39">Error: ' + (err || textStatus) + '</span>');
        })
        .always(function () {
            $(".ha-promote-group .btn").prop("disabled", false);
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 4000);
            // Re-poll sync config to confirm propagation
            setTimeout(pollSync, 2000);
        });
    };

    // ---- Master polling ----

    function pollMaster() {
        if (!dhcpManaged) return;
        haAjax({
            url: API + "?action=master-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            masterCfg = (data && !data.error) ? data : null;
            masterErr = masterCfg ? null : apiReason(data);
        })
        .fail(function (xhr, textStatus) {
            masterCfg = null;
            masterErr = apiReason(null, xhr, textStatus);
        })
        .always(renderMaster);
    }

    // ---- Render: Master panel ----

    function renderMaster() {
        if (!masterCfg) {
            $("#master-status").text("unavailable");
            showPanelError($("#master-result"), masterErr);
            return;
        }
        clearPanelError($("#master-result"));
        var cur = masterCfg.dhcp_master || "auto";

        // Update button states
        $.each(MASTER_IDS, function (val, elemId) {
            var $btn = $("#" + elemId);
            if (val === cur) {
                $btn.removeClass("btn-default").addClass("btn-success");
            } else {
                $btn.removeClass("btn-success").addClass("btn-default");
            }
        });

        // Update status badge
        var $badge = $("#master-status");
        if (cur === "auto") {
            $badge.text("Automatic");
        } else {
            $badge.text("Manual: " + cur);
        }
    }

    // ---- Set Master handler ----

    window.haSetMaster = function (ip) {
        if (masterCfg && masterCfg.dhcp_master === ip) return;

        var $res = $("#master-result");
        $(".ha-promote-group .btn", "#master-panel").prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Setting...').show();

        haAjax({
            url: API + "?action=set-master&ip=" + encodeURIComponent(ip),
            timeout: 10000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> Applied</span>');
                if (masterCfg) masterCfg.dhcp_master = data.dhcp_master;
                renderMaster();
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.html('<span style="color:#dd4b39">Error: ' + (err || textStatus) + '</span>');
        })
        .always(function () {
            $(".ha-promote-group .btn", "#master-panel").prop("disabled", false);
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 4000);
            setTimeout(pollMaster, 2000);
        });
    };

    // ---- Priority polling ----

    var prioCfg = null;
    var prioErr = null;
    var PRIO_ROLES = ["PRIMARY", "SECONDARY", "TERTIARY"];

    pollPriority();
    setInterval(whenVisible(pollPriority), 5000);

    function pollPriority() {
        haAjax({
            url: API + "?action=priority-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            prioCfg = (data && !data.error) ? data : null;
            prioErr = prioCfg ? null : apiReason(data);
        })
        .fail(function (xhr, textStatus) {
            prioCfg = null;
            prioErr = apiReason(null, xhr, textStatus);
        })
        .always(renderPriority);
    }

    function renderPriority() {
        if (!prioCfg || !prioCfg.nodes) {
            $("#priority-status").text("unavailable");
            showPanelError($("#priority-rows"), prioErr);
            return;
        }
        var nodes = prioCfg.nodes.split(",");

        // Update status badge
        var shorts = nodes.map(function (ip) { return "." + ip.split(".").pop(); });
        $("#priority-status").text(shorts.join(" → "));

        var localIp = statusData && statusData.node ? statusData.node.ip : null;

        // A one-node list means this node is on its own — say so plainly
        // instead of showing a "cluster" of one with everything disabled.
        if (nodes.length === 1) {
            $("#standalone-detail").text(
                "It is not part of a cluster, so HA failover is off. Enter another Pi-hole HA " +
                "node below: if it already runs a cluster this node joins it, otherwise the two " +
                "of them start a new one."
            );
            $("#standalone-note").show();
        } else {
            $("#standalone-note").hide();
        }

        // Rebuild rows
        var html = "";
        nodes.forEach(function (ip, i) {
            var role = PRIO_ROLES[i] || ("NODE" + (i + 1));
            var bareIp = ip.split(":")[0];
            html += '<div class="priority-row" data-ip="' + ip + '" style="display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #eee">';
            html += '<span class="label label-default" style="min-width:28px;text-align:center">P' + (i + 1) + '</span>';
            html += '<strong style="min-width:120px">' + ip + '</strong>';
            html += '<span class="text-muted">' + role + '</span>';
            if (bareIp === localIp) {
                html += '<span class="label label-primary">this node</span>';
            }
            html += '<span style="margin-left:auto">';
            html += '<button class="btn btn-xs btn-default prio-up" data-idx="' + i + '"' + (i === 0 ? " disabled" : "") + '><i class="fa fa-arrow-up"></i></button>';
            html += '<button class="btn btn-xs btn-default prio-down" data-idx="' + i + '"' + (i === nodes.length - 1 ? " disabled" : "") + '><i class="fa fa-arrow-down"></i></button>';
            html += ' <button class="btn btn-xs btn-danger prio-remove" data-ip="' + bareIp + '" title="Remove from cluster"' + (nodes.length === 1 ? " disabled" : "") + '><i class="fa fa-times"></i></button>';
            html += '</span></div>';
        });
        $("#priority-rows").html(html);
    }

    window.haRemoveNode = function (ip) {
        var localIp = statusData && statusData.node ? statusData.node.ip : null;
        var isSelf = ip === localIp;
        var msg = isSelf
            ? "Remove this node (" + ip + ") from the cluster?\n\n" +
              "It will keep serving DNS on its own with HA failover switched off, " +
              "and will stop serving DHCP. You can add it back from any remaining node."
            : "Remove " + ip + " from the cluster?\n\n" +
              "It will keep serving DNS on its own with HA failover switched off. " +
              "You can add it back here later.";
        if (!confirm(msg)) return;

        var $res = $("#priority-result");
        $(".prio-up, .prio-down, .prio-remove").prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Removing ' + ip + '...').show();

        haAjax({
            url: API + "?action=leave&ip=" + encodeURIComponent(ip),
            timeout: 20000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                if (isSelf) {
                    alert("This node is now standalone. HA failover is off and it is no longer " +
                          "serving DHCP.\n\nTo bring it back, open the HA page on a node that is " +
                          "still in the cluster and add " + ip + ".");
                    location.reload();
                    return;
                }
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> ' + ip + ' removed</span>');
                prioCfg.nodes = data.nodes;
                renderPriority();
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.html('<span style="color:#dd4b39">Error: ' + (err || textStatus) + '</span>');
        })
        .always(function () {
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 5000);
            setTimeout(pollPriority, 2000);
        });
    };

    window.haJoinNode = function () {
        var ip = $.trim($("#join-ip").val() || "");
        var $res = $("#join-result");
        if (!/^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(ip)) {
            $res.html('<span style="color:#dd4b39">Enter an IP, optionally with :port</span>').show();
            return;
        }

        $("#join-btn").prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Adding ' + ip + '...').show();

        haAjax({
            url: API + "?action=join&ip=" + encodeURIComponent(ip),
            timeout: 20000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                // The backend picks the direction, so report what it actually did.
                var msg;
                if (data.action === "already_member") {
                    msg = ip + " is already a member";
                } else if (data.action === "joined_cluster") {
                    msg = "Joined the cluster at " + ip;
                    $("#join-ip").val("");
                } else if (data.action === "cluster_created") {
                    msg = "Cluster created with " + ip;
                    $("#join-ip").val("");
                } else {
                    msg = ip + " added";
                    $("#join-ip").val("");
                }
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> ' + msg + '</span>');
                if (data.nodes) { prioCfg.nodes = data.nodes; renderPriority(); }
                // Joining someone else's cluster rewrites our own membership and
                // restarts the daemon; reload so the whole page reflects it.
                if (data.action === "joined_cluster") {
                    setTimeout(function () { location.reload(); }, 1500);
                }
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.html('<span style="color:#dd4b39">Error: ' + (err || textStatus) + '</span>');
        })
        .always(function () {
            $("#join-btn").prop("disabled", false);
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 6000);
            setTimeout(pollPriority, 2000);
        });
    };

    window.haMovePrio = function (idx, dir) {
        if (!prioCfg || !prioCfg.nodes) return;
        var nodes = prioCfg.nodes.split(",");
        var swapIdx = idx + dir;
        if (swapIdx < 0 || swapIdx >= nodes.length) return;
        var tmp = nodes[idx];
        nodes[idx] = nodes[swapIdx];
        nodes[swapIdx] = tmp;
        haSetPriority(nodes.join(","));
    };

    window.haSetPriority = function (newOrder) {
        var $res = $("#priority-result");
        $(".prio-up, .prio-down").prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Updating...').show();

        haAjax({
            url: API + "?action=set-priority&nodes=" + encodeURIComponent(newOrder),
            timeout: 10000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> Updated</span>');
                prioCfg.nodes = data.nodes;
                renderPriority();
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus, err) {
            $res.html('<span style="color:#dd4b39">Error: ' + (err || textStatus) + '</span>');
        })
        .always(function () {
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 4000);
            setTimeout(pollPriority, 2000);
        });
    };

    // ---- VIP polling ----

    function pollVip() {
        haAjax({
            url: API + "?action=vip-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            vipCfg = (data && !data.error) ? data : null;
            vipErr = vipCfg ? null : apiReason(data);
        })
        .fail(function (xhr, textStatus) {
            vipCfg = null;
            vipErr = apiReason(null, xhr, textStatus);
        })
        .always(renderVip);
    }

    // ---- Render: VIP panel ----

    function renderVip() {
        if (!vipCfg) {
            $("#vip-status").text("unavailable");
            $("#toggle-vip").addClass("disabled");
            showPanelError($("#vip-result"), vipErr);
            return;
        }
        clearPanelError($("#vip-result"));
        var enabled = vipCfg.vip_enabled;
        var isMaster = vipCfg.is_master;
        $("#toggle-vip").toggleClass("on", enabled);
        $("#toggle-vip").toggleClass("disabled", !isMaster);
        // The address: never overwrite what someone is typing, and only the
        // node allowed to change it gets a live field.
        var $addr = $("#vip-address");
        if (!$addr.is(":focus") && !vipDirty) $addr.val(vipCfg.vip || "");
        $addr.prop("disabled", !isMaster);
        $("#vip-address-save").prop("disabled", !isMaster);
        $("#vip-unset").toggle(!vipCfg.vip);
        var $badge = $("#vip-status");
        var text = enabled ? "Enabled" : "Disabled";
        if (!isMaster) text += dhcpManaged ? " (only DHCP master can toggle)" : " (only the primary can toggle)";
        $badge.text(text);
    }

    // ---- VIP toggle handler ----

    // ---- VIP address ----

    // Each peer's answer is shown: "saved" must not mean "saved here".
    function vipPeerSummary(peers) {
        var missed = $.grep(peers || [], function (p) { return !p.ok; });
        if (!missed.length) return "";
        return " " + $.map(missed, function (p) { return p.ip; }).join(", ") +
               " did not answer and will pick it up when " +
               (missed.length > 1 ? "they return" : "it returns") + ".";
    }

    window.haVipSave = function () {
        var $res = $("#vip-address-result");
        var ip = $.trim($("#vip-address").val());
        if (vipCfg && !vipCfg.is_master) return;
        if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) {
            showPanelError($res, "enter an IPv4 address, e.g. 192.168.1.250");
            return;
        }
        clearPanelError($res);
        $res.find(".ha-vip-ok").remove();
        $("#vip-address-save").prop("disabled", true);
        haAjax({
            url: API + "?action=vip-set&ip=" + encodeURIComponent(ip),
            timeout: 20000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                vipDirty = false;
                if (vipCfg) { vipCfg.vip = data.vip; vipCfg.vip_enabled = data.vip_enabled; }
                renderVip();
                var missed = vipPeerSummary(data.peers);
                var msg = "Saved: " + data.vip + "." + missed +
                          (data.vip_enabled ? "" : " The VIP is switched off — turn it on above to use it.");
                $res.append($('<span class="ha-vip-ok"></span>')
                    .css("color", missed ? "#f39c12" : "#00a65a").text(msg));
            } else {
                showPanelError($res, apiReason(data));
            }
        })
        .fail(function (xhr, textStatus) {
            showPanelError($res, apiReason(null, xhr, textStatus));
        })
        .always(function () {
            $("#vip-address-save").prop("disabled", !!(vipCfg && !vipCfg.is_master));
        });
    };

    window.haVipToggle = function () {
        if (vipCfg && !vipCfg.is_master) {
            renderVip();
            return;
        }
        // Switching on a VIP with no address did nothing and said nothing.
        if (vipCfg && !vipCfg.vip_enabled && !vipCfg.vip) {
            showPanelError($("#vip-result"), "set a VIP address below first.");
            $("#vip-address").trigger("focus");
            return;
        }
        haAjax({
            url: API + "?action=vip-toggle",
            timeout: 5000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && !data.error) {
                if (vipCfg) $.extend(vipCfg, data);
                renderVip();
            } else {
                renderVip();  // revert toggle visual
                showPanelError($("#vip-result"), apiReason(data));
            }
        })
        .fail(function (xhr, textStatus) {
            renderVip();
            showPanelError($("#vip-result"), apiReason(null, xhr, textStatus));
        });
    };

    // ---- Notify polling ----

    function pollNotify() {
        haAjax({
            url: API + "?action=notify-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            notifyCfg = (data && !data.error) ? data : null;
        })
        .fail(function () { notifyCfg = null; })
        .always(renderNotify);
    }

    // Bold + red any picker row whose MACs are all in the ignored-MAC list,
    // so an ignored host is visible in-place instead of via a separate list.
    function refreshPickerHighlight() {
        var set = {};
        ($("#dhcp-ignored-macs").val() || "").split("\n").forEach(function (m) {
            m = m.trim().toLowerCase();
            if (m) set[m] = true;
        });
        $("#dhcp-host-picker .dhcp-pick-row").each(function () {
            var macs = String($(this).data("mac")).split(",");
            var ignored = macs.every(function (m) { return set[m.trim().toLowerCase()]; });
            $(this).toggleClass("ignored", ignored);
        });
    }

    function loadDhcpHostPicker() {
        haAjax({
            url: API + "?action=notify-dhcp-hosts",
            timeout: 5000,
            dataType: "json"
        })
        .done(function (hosts) {
            if (!hosts || !hosts.length) {
                $("#dhcp-host-picker").html('<small class="text-muted">No static hosts configured</small>');
                return;
            }
            var html = "";
            hosts.forEach(function (h) {
                var macs = h.macs || h.mac;
                var extra = macs.split(",").length - 1;
                html += '<div class="dhcp-pick-row" style="padding:2px 0;cursor:pointer" data-mac="' + escapeHtml(macs) + '">' +
                    '<code style="font-size:11px">' + escapeHtml(h.mac) + '</code>' +
                    (extra > 0 ? '<code class="text-muted" style="font-size:11px;margin-left:4px">+' + extra + '</code>' : '') +
                    '<span class="text-muted" style="margin-left:8px;font-size:12px">' +
                    (h.name ? escapeHtml(h.name) + ' ' : '') + '(' + escapeHtml(h.ip) + ')</span>' +
                    '</div>';
            });
            $("#dhcp-host-picker").html(html);
            refreshPickerHighlight();
        })
        .fail(function (xhr, textStatus) {
            $("#dhcp-host-picker").html('<small class="text-muted">Failed to load hosts: ' + escapeHtml(apiReason(null, xhr, textStatus)) + '</small>');
        });
    }

    $(document).on("click", "#toggle-dhcp-notify", function () {
        var isOn = $(this).hasClass("on");
        $(this).toggleClass("on", !isOn);
        if (!isOn) {
            $("#dhcp-notify-fields").show();
            loadDhcpHostPicker();
        } else {
            $("#dhcp-notify-fields").hide();
        }
    });

    $(document).on("click", ".dhcp-pick-row", function () {
        var macs = String($(this).data("mac")).split(",");
        var $ta = $("#dhcp-ignored-macs");
        var added = false;
        macs.forEach(function (mac) {
            mac = mac.trim();
            if (!mac) return;
            var current = $ta.val().trim();
            var lines = current ? current.split("\n").map(function (l) { return l.trim().toLowerCase(); }) : [];
            if (lines.indexOf(mac.toLowerCase()) === -1) {
                $ta.val(current ? current + "\n" + mac : mac);
                added = true;
            }
        });
        if (added) { $ta.data("dirty", true); refreshPickerHighlight(); }
    });

    // Render: Notify panel
    function renderNotify() {
        if (!notifyCfg) return;
        $("#toggle-notify").toggleClass("on", notifyCfg.enabled);
        $("#notify-fields").toggle(!!notifyCfg.enabled);
        var dhcpOn = notifyCfg.dhcp_enabled !== false;
        $("#toggle-dhcp-notify").toggleClass("on", dhcpOn);
        if (dhcpOn) {
            $("#dhcp-notify-fields").show();
            // Populate textarea if not already touched
            if (notifyCfg.dhcp_ignored_macs && !$("#dhcp-ignored-macs").data("dirty")) {
                $("#dhcp-ignored-macs").val(notifyCfg.dhcp_ignored_macs.replace(/,/g, "\n"));
            }
            if (notifyCfg.dhcp_ignored_hosts && !$("#dhcp-ignored-hosts").data("dirty")) {
                $("#dhcp-ignored-hosts").val(notifyCfg.dhcp_ignored_hosts.replace(/,/g, "\n"));
            }
            loadDhcpHostPicker();
        } else {
            $("#dhcp-notify-fields").hide();
        }
        var $badge = $("#notify-status");
        if (notifyCfg.enabled && notifyCfg.has_user && notifyCfg.has_token) {
            $badge.html('<i class="fa fa-check"></i> Active');
        } else if (notifyCfg.enabled) {
            $badge.html('<i class="fa fa-exclamation-triangle"></i> Incomplete');
        } else {
            $badge.text("Disabled");
        }
    }

    // Mark textarea dirty when user edits it manually
    $(document).on("input", "#dhcp-ignored-macs", function () {
        $(this).data("dirty", true);
        refreshPickerHighlight();
    });
    $(document).on("input", "#dhcp-ignored-hosts", function () {
        $(this).data("dirty", true);
    });

    // ---- Notify toggle handler ----

    window.haNotifyToggle = function () {
        haAjax({
            url: API + "?action=notify-toggle",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && !data.error) {
                if (notifyCfg) $.extend(notifyCfg, data);
                else notifyCfg = data;
                renderNotify();
            }
        });
    };

    // ---- Notify save handler ----

    window.haNotifySave = function () {
        var user = $("#notify-user").val();
        var token = $("#notify-token").val();
        var title = $("#notify-title").val() || "pihole-ha";
        var enabled = $("#toggle-notify").hasClass("on");
        var dhcpEnabled = $("#toggle-dhcp-notify").hasClass("on");
        // Convert textarea (one-per-line) to comma-separated for storage
        var dhcpMacs = $("#dhcp-ignored-macs").val()
            .split("\n").map(function (l) { return l.trim(); })
            .filter(function (l) { return l.length > 0; })
            .join(",");
        var dhcpHosts = $("#dhcp-ignored-hosts").val()
            .split("\n").map(function (l) { return l.trim(); })
            .filter(function (l) { return l.length > 0; })
            .join(",");
        if (user === "********") user = "";
        if (token === "********") token = "";
        var $res = $("#notify-result");
        var hasCreds = notifyCfg && notifyCfg.has_user && notifyCfg.has_token;
        if (!user && !token && !hasCreds) {
            $res.html('<span style="color:#dd4b39">Enter user key and token</span>');
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 3000);
            return;
        }
        haAjax({
            url: API + "?action=notify-save" +
                "&enabled=" + enabled +
                "&user=" + encodeURIComponent(user) +
                "&token=" + encodeURIComponent(token) +
                "&title=" + encodeURIComponent(title) +
                "&dhcp_enabled=" + dhcpEnabled +
                "&dhcp_macs=" + encodeURIComponent(dhcpMacs) +
                "&dhcp_hosts=" + encodeURIComponent(dhcpHosts),
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> Saved</span>');
                $("#dhcp-ignored-macs").data("dirty", false);
                $("#dhcp-ignored-hosts").data("dirty", false);
                pollNotify();
            } else {
                $res.html('<span style="color:#dd4b39">Save failed: ' + escapeHtml(apiReason(data)) + '</span>');
            }
        })
        .fail(function (xhr, textStatus) {
            $res.html('<span style="color:#dd4b39">Save failed: ' + escapeHtml(apiReason(null, xhr, textStatus)) + '</span>');
        })
        .always(function () {
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 3000);
        });
    };

    // ---- Notify test handler ----

    window.haNotifyTest = function () {
        var $btn = $("#notify-test-btn");
        var $res = $("#notify-result");
        $btn.prop("disabled", true);
        $res.html('<i class="fa fa-spinner fa-spin"></i> Sending...');
        haAjax({
            url: API + "?action=notify-test",
            timeout: 10000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && data.ok) {
                $res.html('<span style="color:#00a65a"><i class="fa fa-check"></i> Sent!</span>');
            } else {
                $res.html('<span style="color:#dd4b39">' + escapeHtml(refusalText(data, "Failed")) + '</span>');
            }
        })
        .fail(function (xhr, textStatus) {
            $res.html('<span style="color:#dd4b39">Failed to send: ' + escapeHtml(apiReason(null, xhr, textStatus)) + '</span>');
        })
        .always(function () {
            $btn.prop("disabled", false);
            setTimeout(function () { $res.fadeOut(function () { $res.text("").show(); }); }, 4000);
        });
    };

    // ---- HA polling ----

    function pollHa() {
        haAjax({
            url: API + "?action=ha-config",
            timeout: 4000,
            dataType: "json"
        })
        .done(function (data) {
            haCfg = (data && !data.error) ? data : null;
            haErr = haCfg ? null : apiReason(data);
        })
        .fail(function (xhr, textStatus) {
            haCfg = null;
            haErr = apiReason(null, xhr, textStatus);
        })
        .always(renderHa);
    }

    // ---- Version / update indicator ----
    function pollVersion() {
        haAjax({
            url: API + "?action=version",
            timeout: 6000,
            dataType: "json"
        })
        .done(function (d) {
            if (!d) return;
            // The version number is rendered server-side (always present); only
            // overwrite it with a valid value from the API, never with "unknown".
            if (d.local && d.local !== "unknown") $("#ha-version-local").text("v" + d.local);
            if (d.update_available && d.latest) {
                // Show the update command on its own line under the version so it
                // isn't missed - people forget the exact command.
                $("#ha-version-update").html(
                    ' &middot; <span style="color:#f0ad4e"><i class="fa fa-arrow-circle-up"></i> ' +
                    'update available (v' + escapeHtml(d.latest) + ')</span>' +
                    '<br><span style="color:#f0ad4e;font-size:12px">To update, run: ' +
                    '<code style="background:rgba(240,173,78,0.15);padding:1px 6px;border-radius:3px">' +
                    'sudo pihole-ha update</code></span>'
                );
            } else if (d.latest) {
                $("#ha-version-update").html(' &middot; <span style="color:#00a65a">up to date</span>');
            }
            // check disabled/unreachable (no latest): leave suffix empty - version still shows
        });
    }

    // ---- Render: HA panel ----

    function renderHa() {
        if (!haCfg) {
            $("#ha-status").text("unavailable");
            showPanelError($("#ha-result"), haErr);
            return;
        }
        clearPanelError($("#ha-result"));
        var enabled = haCfg.ha_enabled;
        $("#toggle-ha").toggleClass("on", enabled);
        var $badge = $("#ha-status");
        if (enabled) {
            $badge.text("Active");
            $("#ha-disabled-banner").hide();
        } else {
            $badge.text("DISABLED");
            $("#ha-disabled-banner").show();
        }
    }

    // ---- HA toggle handler ----

    window.haHaToggle = function () {
        haAjax({
            url: API + "?action=ha-toggle",
            timeout: 5000,
            dataType: "json"
        })
        .done(function (data) {
            if (data && !data.error) {
                if (haCfg) $.extend(haCfg, data);
                renderHa();
            } else {
                // Silence here is what "the toggle does nothing" looks like from
                // the browser: the switch springs back and no cause is given.
                renderHa();
                showPanelError($("#ha-result"), apiReason(data));
            }
        })
        .fail(function (xhr, textStatus) {
            renderHa();
            showPanelError($("#ha-result"), apiReason(null, xhr, textStatus));
        });
    };

    // ---- Auth password handler ----

    window.haSetAuth = function (ip, idx) {
        var pw = $("#auth-pw-" + idx).val();
        if (!pw) return;
        // Set flag and update DOM immediately (before AJAX) so any in-flight
        // pollStatus that completes won't flash the password field back
        authPending[ip] = Date.now();
        var $row = $("#auth-pw-" + idx).closest("tr");
        $row.find("td:last").html(
            '<span style="color:#f0ad4e">' +
            '<i class="fa fa-spinner fa-spin"></i> Authenticating\u2026</span>'
        );
        delete saveError[ip];
        haAjax({
            url: API + "?action=set-auth&ip=" + encodeURIComponent(ip) + "&password=" + encodeURIComponent(pw),
            // Must exceed the Lua page's 10s, which must exceed _validate_sid's 5s.
            timeout: 15000,
            dataType: "json"
        })
        .done(function (data) {
            if (!data || !data.ok) {
                // The save was refused. Saying nothing here is what made this look
                // like "the button does nothing" — the row just reverted to the
                // password box with no hint that anything had been rejected.
                saveError[ip] = (data && (data.reason || data.error)) || "the node refused the save";
                delete authPending[ip];
                pollStatus();
            }
        })
        .fail(function (xhr, textStatus) {
            if (textStatus === "timeout") {
                saveError[ip] = "timed out talking to this node — it may be busy; try again";
            } else if (xhr && xhr.status === 401) {
                saveError[ip] = (xhr.responseJSON && xhr.responseJSON.reason) ||
                    "this node did not accept your Pi-hole session";
            } else {
                saveError[ip] = "save failed (HTTP " + ((xhr && xhr.status) || "?") + ")";
            }
            delete authPending[ip];
            pollStatus();
        });
    };
});
