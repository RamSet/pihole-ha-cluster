<?
-- Pi-hole already sends HTTP headers for Lua pages.
local f=io.open("/run/pihole-ha/status.json","r")
if f then mg.write(f:read("*a")); f:close() else mg.write('{"ready":false}') end
?>
