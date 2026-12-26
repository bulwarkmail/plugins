# Changelog

## Unreleased

## 1.8.1 (2026-12-26)

### Changed
- A new banner that shows the plugin itself

## 1.8.0 (2026-12-26)

### Added
- Drafts are saved encrypted to your own certificate while Encrypt is ticked, by @betschki. The subject and the recipients stay readable on the server, and other mail apps show only a note. Turn it off with "Encrypt drafts" in the settings. The plugin asks for one more permission for this, to upload a draft's encrypted attachments (`email:blob-write`)
- Bcc recipients of an encrypted message each get a copy of their own, so nobody can see which other certificates it was encrypted to. Such a message can't be scheduled or undone, and Sent doesn't list the Bcc recipients
- What you write in a draft that couldn't be opened is saved as a new draft: encrypted if you have a key, otherwise only after you agree
- A file with several certificates brings in the certificate of each person

### Changed
- A signature inside an encrypted message is checked and shown
- A No to storing a recipient's certificate can be taken back
- Times follow the 12 or 24 hour clock chosen in Bulwark

### Fixed
- The SHA-256 fingerprint in the certificate details wraps instead of running past the panel #87
- Encrypted and signed messages from more mail apps show their text, and pictures inside the text appear
- A message signed before its certificate ran out reads as valid
- Signed or decrypted plain text is shown whole. A first paragraph that looked like a header was left out
- A certificate with several addresses works for each of them, for you and for recipients
- Certificate files open with passwords that have umlauts and other letters
- One damaged certificate among the trusted issuers no longer makes every signature read as invalid, and the issuers stay when the administrator's settings can't be read for a moment
- A message never shows the signature result of another mailbox's message
- After a lost answer, a second send is recognised as the same message
- Stored signature results no longer fill the plugin's storage

## 1.7.0 (2026-12-16)

### Changed
- The signature and encryption state are notices Bulwark draws above the message, there as soon as the verdict is, instead of a bar that kept looking for it; the certificate details open in a dialog
- Sign and Encrypt are ticked per composer: two open messages each keep their own choice, and a new one starts from the defaults in Settings
- A wrong passphrase is said under the passphrase field and the dialog stays open, instead of a message after it closed
- Proofreading pauses in a composer while Sign or Encrypt is ticked there
- Removing the plugin deletes its keys, certificates and trust settings from the browser
- The lists of keys, certificates and issuers say they are empty in one quiet line
- The encryption strength choices have readable names, and changing the signature format takes effect without a reload
- No dashes in the notices; every text stays translated in all 27 languages
- Needs Bulwark 1.24.0 or later
- The name and description are translated in Settings > Add-ons and wherever the webmail names the plugin

### Fixed
- Parse quoted display names and split adjacent References ids cleanly in MIME builder

## 1.6.0 (2026-11-20)

### Changed
- Encrypted mail that isn't also signed now opens with the note that it has no integrity protection, and external content stays off. That's the price of the format other mail programs read; signed and encrypted mail, the default, is not affected

### Fixed
- A signature is checked against the certificate the banner names. A message carrying a second certificate with the same serial number, and the issuer's name in another spelling, had its signature checked against that certificate and still read "Valid signature by" the sender whose certificate it also carried #44 (thanks @kah-ja)
- Other mail programs can open encrypted mail sent from Bulwark. The body is encrypted with AES-CBC and the message key is wrapped with RSA PKCS#1 v1.5, the pairing every S/MIME client reads. Until now they stopped at the cipher and usually reported a missing recipient. Mail sent with earlier versions still opens in Bulwark #42 (thanks @b3rsrk)
- A detached signature stays valid when a mail server or list rewrites the message's MIME framing: the signed part now ends with a line break of its own
- Attachments in signed and encrypted mail are listed under their names. A name with an umlaut or another non-ASCII character showed as it is written in the message, `=?UTF-8?Q?Bericht_M=C3=A4rz.pdf?=` for one, which was also how the names of attachments sent from Bulwark came back #48 (thanks @kah-ja)
- Signed and encrypted mail with more than one text part shows all of them. Of a message with text before and after an attachment, or with a footer in a text part of its own, only the last part was shown #48 (thanks @kah-ja)
- Signed or encrypted content without MIME headers of its own, as `openssl cms -sign` writes it for plain text, is shown from its first line. Its first paragraph was taken for a header and left out #48 (thanks @kah-ja)
- A signature that names its signer by key identifier is checked when the message carries the issuer's certificate too. It read "Invalid signature: The signer's certificate is missing from the signature" although the signature was intact #48 (thanks @kah-ja)
- An image placed in the text of a message you sign or encrypt arrives in the text. It went out as an ordinary attachment, with an empty frame where it stood #48 (thanks @kah-ja)
- An attachment whose name holds a quotation mark keeps its whole name in signed and encrypted mail; the name was cut at the mark. A long name with non-ASCII characters no longer makes a header line longer than mail servers have to accept #48 (thanks @kah-ja)
- A line that starts with "From " and a stray carriage return in the text of a signed message are encoded, as a mail server may rewrite them on the way and break the signature #48 (thanks @kah-ja)

## 1.5.0 (2026-11-07)

### Added
- In the Bulwark desktop app, with Bulwark 1.21 or later, certificates from the system store and smart cards sign and decrypt without an import. They're listed under Your keys, marked as from the system store. The PKCS#12 import stays, and takes over where the system can't do the job
- With a system certificate, the app asks before every signature, and a No stops only that send. Opening a message never brings up a dialog: when a system certificate could open it, the banner offers an Open button
- Mail encrypted to an EC certificate (ECDH) can now be decrypted, with a system key or an imported one
- With Bulwark 1.21 or later, decrypted mail with no integrity protection and no verified signature keeps external content off, whatever the settings or trusted senders allow, and the banner says so
- A warning when you sign with a certificate outside its dates, or when you won't be able to read your own encrypted copy

### Fixed
- Mail whose key is wrapped with OAEP SHA-1 in EnvelopedData opens with a system key
- A key's signing and encryption uses are read from its certificate. They used to show as off for most certificates
- The banner no longer shows the verdict from the last time a message was open, and keeps watching for as long as a PIN takes
- A message listing the same recipient many times costs one attempt per key

## 1.4.3 (2026-11-01)

### Fixed
- Two signed or encrypted messages sent at the same time from one address are no longer refused by Bulwark 1.20 when the organisation uses classification labels

## 1.4.2 (2026-10-31)

### Fixed
- The key hints point to Settings > Add-ons > S/MIME, where the page is now
- A signed message shows its signature verdict the first time it opens, not only the second
