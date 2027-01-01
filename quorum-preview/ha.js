(() => {
  const nodes = JSON.parse(document.querySelector("#ha-config").dataset.nodes);
  const fmt = new Intl.DateTimeFormat(undefined, {timeZoneName:"short",hour:"numeric",minute:"2-digit",second:"2-digit",hour12:true});
  const stamp = iso => fmt.format(new Date(iso));
  async function update() {
    let state, peer, now;
    try {
      const response = await fetch("ha-api?action=status", {cache:"no-store", signal:AbortSignal.timeout(3500)});
      if (!response.ok || response.redirected) throw Error();
      state = await response.json();
      now = Date.parse(response.headers.get("date")) || Date.now();
      if (!state.ready || !state.quorum || !state.node.vip_held || !state.node.dhcp_active ||
          !state.dns || !(Math.abs(now-Date.parse(state.timestamp)) < 12000)) throw Error();
      peer = state.peer;
    } catch { state = null; }
    document.querySelector("#summary").textContent = state ?
      "Quorum confirmed · Virtual IP " + state.node.vip + " · Updated " + stamp(state.timestamp) : "Status unavailable or changing. Checking again…";
    nodes.forEach(({ip},i)=>{
      const active = state && state.node.ip === ip;
      const fresh = state && peer && peer.current === true && peer.ip === ip && peer.owner === state.node.ip &&
        now-Date.parse(peer.timestamp) >= -2000 && now-Date.parse(peer.timestamp) < 50000;
      const standby = fresh && peer.ready === true;
      document.querySelector("#node-status-"+i).textContent = active ? "Active" : standby ? "Standby" : fresh ? "Check peer" : "Unverified";
      document.querySelector("#node-stats-"+i).textContent = active ? "DNS and DHCP active" :
        standby ? "Lease journal in sync · " + stamp(peer.timestamp) :
        fresh ? "HA checks failed · " + stamp(peer.timestamp) : "Waiting for a current health check";
      document.querySelector("#node-box-"+i).className = "small-box " + (active ? "bg-green" : standby ? "bg-green" : fresh ? "bg-yellow" : "bg-gray");
      const footer = document.querySelector("#node-footer-"+i);
      footer.removeAttribute("href");
      footer.textContent = ip;
    });
  }
  update();
  setInterval(update,5000);
})();
