# S/MIME test fixtures

A throwaway self-signed RSA-2048 key for smime-test@example.com, and messages
encrypted to it. Nothing here protects anything.

- `cert.pem`, `test.p12`: the certificate, and certificate + key with the
  password `fixture`
- `plain.eml`: the message all of them encrypt
- `cbc.p7m`: EnvelopedData, AES-256-CBC, key wrapped with RSA PKCS#1 v1.5
  (what Thunderbird, Outlook and Stalwart's AES-CBC encryption at rest write)
- `gcm.p7m`: AuthEnvelopedData, AES-256-GCM, key wrapped with RSA-OAEP
  SHA-256 (Stalwart's AES-256-GCM encryption at rest)
- `rc2.p7m`: EnvelopedData, RC2-CBC (old Outlook), which the plugin can't
  decrypt
- `key.pem`: the key from `test.p12`, for the fake `api.keystore`
- `oaep-sha1.p7m`: EnvelopedData, AES-256-CBC, key wrapped with RSA-OAEP SHA-1
- `plugin-gcm.p7m`: EnvelopedData, AES-256-GCM, key wrapped with RSA-OAEP
  SHA-256, as smime 1.5.0 and earlier sent mail. Made by that version's
  smimeEncrypt (`git show smime@1.5.0:smime/src/smime-encrypt.js`) from
  `plain.eml` to `cert.pem`; OpenSSL can't write it
- `ec-<curve>-cert.pem`, `ec-<curve>-key.pem`, `ec-<curve>.p7m`: a throwaway EC
  key for smime-ec@example.com on P-256, P-384 and P-521, and EnvelopedData
  with AES-256-CBC, ECDH-ES and AES key wrap
- `ec-p256.p12`: the P-256 certificate and key, password `fixture`
- `ec-p256-gcm.p7m`: the same recipient, in AuthEnvelopedData with AES-256-GCM
- `ec-p256-kdf-sha1.p7m`, `-kdf-sha384`, `-kdf-sha512`: other hashes for the KDF
- `ec-p256-wrap128.p7m`, `-wrap192`: AES-128 and AES-192 key wrap
- `ec-p256-keyid.p7m`: the recipient named by subject key id (rKeyId)
- `sign-only-cert.pem`, `encrypt-only-cert.pem`, `server-auth-cert.pem`,
  `any-eku-cert.pem`: certificates with those uses, for reading key usage. Their
  keys were thrown away
- `expired-cert.pem`, `expired-key.pem`: valid in 2020 only
- `cbc-signed.p7m`: signed by `cert.pem`, then AES-256-CBC. `cbc-badsig.p7m`: the
  same with one content byte changed before encrypting, so the signature fails

- `modern-ca-cert.pem`: a throwaway P-256 CA that signs the X25519, X448 and ML-KEM
  certificates below (none of those keys can sign its own certificate)
- `x25519-*`, `x448-*`: certificate, key and `.p12` (password `fixture`) for
  smime-x25519@example.com and smime-x448@example.com, key agreement only
- `mlkem512-*`, `mlkem768-*`, `mlkem1024-*`: the same for ML-KEM (key encipherment only),
  with `<kem>.p7m` (EnvelopedData, AES-256-CBC) and `<kem>-gcm.p7m` (AuthEnvelopedData,
  AES-256-GCM), both in KEMRecipientInfo with HKDF-SHA256 and AES key wrap (RFC 9629, RFC 9936).
  OpenSSL 3.5 or later; the keys hold seed and expanded form (RFC 9935)
- `x25519-stalwart.p7m`, `x448-stalwart.p7m`: AuthEnvelopedData with AES-256-GCM and HKDF-SHA256
  key agreement, written by Stalwart's `crates/crypto` (revision in `interop/stalwart/build.sh`):
  `stalwart-smime-harness encrypt x25519-cert.pem modern none absent`, the base64 body decoded
- `gcm192.p7m`: AuthEnvelopedData with AES-192-GCM to `cert.pem`

OpenSSL can't write ChaCha20-Poly1305 CMS, so the test builds that one. OpenSSL can't write X25519 or X448 CMS either
(4.1 fails on it), so modern-decrypt.test.mjs builds those with node:crypto.

To make new ones (Git Bash on Windows needs `MSYS_NO_PATHCONV=1` for `-subj`):

```sh
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out cert.pem -days 36500 \
  -subj "/CN=S-MIME Test/emailAddress=smime-test@example.com" \
  -addext "subjectAltName=email:smime-test@example.com" \
  -addext "keyUsage=critical,digitalSignature,keyEncipherment" \
  -addext "extendedKeyUsage=emailProtection"
openssl pkcs12 -export -in cert.pem -inkey key.pem -out test.p12 -passout pass:fixture -name "S-MIME Test"
printf 'Content-Type: text/plain; charset=utf-8\r\n\r\nHello from the S/MIME test fixture.\r\n' > plain.eml
openssl cms -encrypt -binary -aes256 -in plain.eml -out cbc.p7m cert.pem
openssl cms -encrypt -binary -aes-256-gcm -in plain.eml -out gcm.p7m -recip cert.pem \
  -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256 -keyopt rsa_mgf1_md:sha256
openssl cms -encrypt -binary -rc2-128 -provider legacy -provider default -in plain.eml -out rc2.p7m cert.pem
openssl cms -encrypt -binary -aes256 -in plain.eml -out oaep-sha1.p7m -recip cert.pem -keyopt rsa_padding_mode:oaep
for c in P-256:p256 P-384:p384 P-521:p521; do
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:${c%%:*} -nodes -keyout ec-${c##*:}-key.pem -out ec-${c##*:}-cert.pem -days 36500 \
    -subj "/CN=S-MIME EC Test/emailAddress=smime-ec@example.com" \
    -addext "subjectAltName=email:smime-ec@example.com" \
    -addext "keyUsage=critical,digitalSignature,keyAgreement" \
    -addext "extendedKeyUsage=emailProtection"
  openssl cms -encrypt -binary -aes256 -in plain.eml -out ec-${c##*:}.p7m -recip ec-${c##*:}-cert.pem -keyopt ecdh_kdf_md:sha256
done
openssl pkcs12 -export -in ec-p256-cert.pem -inkey ec-p256-key.pem -out ec-p256.p12 -passout pass:fixture -name "S-MIME EC Test"
openssl cms -encrypt -binary -aes-256-gcm -in plain.eml -out ec-p256-gcm.p7m -recip ec-p256-cert.pem -keyopt ecdh_kdf_md:sha256
for md in sha1 sha384 sha512; do
  openssl cms -encrypt -binary -aes256 -in plain.eml -out ec-p256-kdf-$md.p7m -recip ec-p256-cert.pem -keyopt ecdh_kdf_md:$md
done
for bits in 128 192; do
  openssl cms -encrypt -binary -aes256 -aes$bits-wrap -in plain.eml -out ec-p256-wrap$bits.p7m -recip ec-p256-cert.pem -keyopt ecdh_kdf_md:sha256
done
openssl cms -encrypt -binary -aes256 -keyid -in plain.eml -out ec-p256-keyid.p7m -recip ec-p256-cert.pem -keyopt ecdh_kdf_md:sha256
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout expired-key.pem -out expired-cert.pem \
  -not_before 20200101000000Z -not_after 20210101000000Z -subj "/CN=S-MIME Expired Test" \
  -addext "subjectAltName=email:smime-expired@example.com" -addext "keyUsage=critical,digitalSignature,keyAgreement" \
  -addext "extendedKeyUsage=emailProtection"
openssl cms -sign -binary -nodetach -in plain.eml -signer cert.pem -inkey key.pem -out signed.eml -md sha256
openssl cms -encrypt -binary -aes256 -in signed.eml -out cbc-signed.p7m cert.pem
# cbc-badsig.p7m: the same, with one byte of the signed content's DER flipped in signed.eml first.
```

Signature verification fixtures (OpenSSL 4.1, generated by `sh make-signatures.sh`):

- `ed25519`, `ed448`, `ml-dsa-44`, `ml-dsa-65`, `ml-dsa-87` each have a
  `-ca.pem` CA, a `-signer.pem` mail certificate issued by that CA, and
  `-opaque.der`, `-detached.der`, `-direct.der` CMS signatures over `plain.eml`.
  Direct signatures omit signed attributes. The keys are discarded.
- Ed25519 and ML-DSA use SHA-512 for the content digest. Ed448 uses
  SHAKE256-LEN with INTEGER 512 when attributes are present and SHAKE256
  without parameters for direct signatures.
- This OpenSSL build rejects Ed448 in `cms -sign` (including with `-md
  shake256`). `make-ed448.mjs` assembles its CMS and calls OpenSSL
  `pkeyutl -sign -rawin` over the DER SET of attributes or the direct content.
  The Ed448 certificate signatures are also made by OpenSSL.
- `pss-sha256.der`, `pss-sha384.der`, `pss-sha512.der` use the existing RSA
  fixture key with RSASSA-PSS and the corresponding content digest.
- `smtp-utf8.pem`, `smtp-utf8.der` are an Ed25519 mail certificate naming
  `δοκιμή@example.com` solely through RFC 8398 SmtpUTF8Mailbox, and an opaque
  CMS signed by that certificate.

Signing identities, for signing with the plugin (keys kept, password `fixture`):

- `ed25519-sign-*`, `ed448-sign-*`, `mldsa44-sign-*`, `mldsa65-sign-*`, `mldsa87-sign-*`:
  a self-signed mail certificate for `smime-<name>@example.com`, its key and a `.p12`.

```sh
for alg in ed25519:ED25519 ed448:ED448 mldsa44:ML-DSA-44 mldsa65:ML-DSA-65 mldsa87:ML-DSA-87; do
  n=${alg%%:*}; a=${alg##*:}
  openssl req -x509 -newkey $a -nodes -keyout $n-sign-key.pem -out $n-sign-cert.pem -days 36500 \
    -subj "/CN=S-MIME $a Signer/emailAddress=smime-$n@example.com" \
    -addext "subjectAltName=email:smime-$n@example.com" -addext "keyUsage=critical,digitalSignature,nonRepudiation" \
    -addext "extendedKeyUsage=emailProtection" -addext "basicConstraints=critical,CA:false"
  openssl pkcs12 -export -in $n-sign-cert.pem -inkey $n-sign-key.pem -out $n-sign.p12 -passout pass:fixture -name "S-MIME $a Signer"
done
```

Tests corrupt signatures and content in memory; those invalid copies are not fixtures.
