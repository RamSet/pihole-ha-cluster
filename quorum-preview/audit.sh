set -eu
cd /var/lib/pihole-ha
files='ca.crt peer.pem'
if test -f web.env; then files="$files /etc/ftl-ha/web.pem /etc/ftl-ha/client.pem agent.pem";fi
for f in $files;do
 openssl x509 -in "$f" -noout -checkend 31536000 >/dev/null
 echo "$f $(openssl x509 -in "$f" -noout -enddate)"
done
openssl verify -x509_strict -CAfile ca.crt peer.pem
