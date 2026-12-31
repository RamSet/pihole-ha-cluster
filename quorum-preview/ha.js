(() => {
  const nodes = JSON.parse(document.querySelector("#ha-config").dataset.nodes);
  async function update() {
    let state;
    try {
      const response = await fetch("ha-api?action=status", {cache:"no-store", signal:AbortSignal.timeout(3500)});
      if (!response.ok || response.redirected) throw Error();
      state = await response.json();
      if (!state.ready || !state.quorum || !state.node.vip_held || !state.node.dhcp_active ||
          !state.dns || !(Math.abs((Date.parse(response.headers.get("date")) || Date.now())-Date.parse(state.timestamp)) < 12000)) throw Error();
    } catch { state = null; }
    document.querySelector("#summary").textContent = state ?
      "Quorum confirmed · Virtual IP " + state.node.vip + " · " + state.timestamp : "Status unavailable or changing. Checking again…";
    nodes.forEach(({ip},i)=>{
      const active = state && state.node.ip === ip;
      document.querySelector("#node-status-"+i).textContent = active ? "Active" : state ? "Not owner" : "Unknown";
      document.querySelector("#node-stats-"+i).textContent = active ? "DNS and DHCP active" : "Local readiness unverified";
      document.querySelector("#node-box-"+i).className = "small-box " + (active ? "bg-green" : "bg-gray");
      document.querySelector("#node-footer-"+i).removeAttribute("href");
    });
  }
  update();
  setInterval(update,5000);
})();
