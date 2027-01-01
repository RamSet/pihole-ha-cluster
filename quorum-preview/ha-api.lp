<?
local f=io.open("/run/pihole-ha/status.json","r")
if f then
  local status=f:read("*a"); f:close()
  local p=io.open("/run/pihole-ha/peer.json","r")
  if p then
    local peer=p:read("*a")
    status=status:gsub("}%s*$",function() return ',"peer":'..peer..'}' end)
  end
  if p then p:close() end
  mg.write(status)
else mg.write('{"ready":false}') end
?>
