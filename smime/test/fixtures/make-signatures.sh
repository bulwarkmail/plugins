#!/bin/sh
set -eu
cd "$(dirname "$0")"
OPENSSL=/opt/homebrew/bin/openssl
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for alg in ed25519 ed448 ml-dsa-44 ml-dsa-65 ml-dsa-87; do
  $OPENSSL req -new -x509 -newkey "$alg" -noenc -keyout "$tmp/ca.key" \
    -out "$alg-ca.pem" -days 36500 -subj "/CN=Signature $alg CA" \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign' 2>/dev/null
  $OPENSSL req -new -newkey "$alg" -noenc -keyout "$tmp/leaf.key" \
    -out "$tmp/leaf.csr" -subj "/CN=Signature $alg/emailAddress=smime-test@example.com" \
    -addext 'subjectAltName=email:smime-test@example.com' \
    -addext 'keyUsage=critical,digitalSignature' -addext 'extendedKeyUsage=emailProtection' 2>/dev/null
  $OPENSSL x509 -req -in "$tmp/leaf.csr" -CA "$alg-ca.pem" -CAkey "$tmp/ca.key" \
    -set_serial 42 -days 36500 -copy_extensions copyall -out "$alg-signer.pem" 2>/dev/null
  if [ "$alg" = ed448 ]; then
    node make-ed448.mjs "$tmp"
    continue
  fi
  md='-md sha512'
  if [ "$alg" = ed448 ]; then md=; fi
  for mode in opaque detached direct; do
    case "$mode" in
      opaque) flags=-nodetach ;;
      detached) flags= ;;
      direct) flags='-nodetach -noattr' ;;
    esac
    $OPENSSL cms -sign -binary -in plain.eml -signer "$alg-signer.pem" -inkey "$tmp/leaf.key" \
      -certfile "$alg-ca.pem" $md $flags -outform DER -out "$alg-$mode.der"
  done
done
for md in sha256 sha384 sha512; do
  $OPENSSL cms -sign -binary -nodetach -in plain.eml -signer cert.pem -inkey key.pem \
    -md "$md" -keyopt rsa_padding_mode:pss -outform DER -out "pss-$md.der"
done
$OPENSSL req -new -x509 -newkey ed25519 -utf8 -noenc -keyout "$tmp/utf8.key" \
  -out smtp-utf8.pem -days 36500 -subj '/CN=SMTP UTF8' \
  -config smtp-utf8.cnf -extensions mail \
  -addext 'keyUsage=critical,digitalSignature' -addext 'extendedKeyUsage=emailProtection' 2>/dev/null
$OPENSSL cms -sign -binary -nodetach -in plain.eml -signer smtp-utf8.pem \
  -inkey "$tmp/utf8.key" -md sha512 -outform DER -out smtp-utf8.der
