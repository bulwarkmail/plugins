// Drives Stalwart's own crypto crate so the plugin is tested against what the
// server really writes and reads, not against a reimplementation.
//
//   encrypt <cert.pem> <compatible|modern|post-quantum> <none|full|baseline> <absent|null>
//       reads a MIME message on stdin, writes it encrypted to the certificates in
//       <cert.pem> (one or more PEM blocks) on stdout
//   harvest <from-address>
//       reads a signed message on stdin and prints what Stalwart takes from it:
//       one key=value per line
//   protection
//       reads a message on stdin and prints how Stalwart classifies it

use std::{
    io::{Read, Write},
    process::ExitCode,
    time::{SystemTime, UNIX_EPOCH},
};

use crypto::{
    EcdhWrapParameters, EncryptOptions, HeaderProtection, Profile, RecipientIds, SmimeCipher,
};
use mail_parser::MessageParser;

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock after 1970")
        .as_secs()
}

fn stdin() -> Vec<u8> {
    let mut input = Vec::new();
    std::io::stdin()
        .read_to_end(&mut input)
        .expect("read stdin");
    input
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn cipher_name(cipher: SmimeCipher) -> &'static str {
    match cipher {
        SmimeCipher::Aes128Cbc => "aes128-cbc",
        SmimeCipher::Aes192Cbc => "aes192-cbc",
        SmimeCipher::Aes256Cbc => "aes256-cbc",
        SmimeCipher::Aes128Gcm => "aes128-gcm",
        SmimeCipher::Aes192Gcm => "aes192-gcm",
        SmimeCipher::Aes256Gcm => "aes256-gcm",
        SmimeCipher::ChaCha20Poly1305 => "chacha20-poly1305",
    }
}

fn encrypt(args: &[String]) -> Result<(), String> {
    let [cert, profile, header_protection, wrap] = args else {
        return Err("usage: encrypt <cert.pem> <profile> <header-protection> <wrap>".into());
    };
    let options = EncryptOptions {
        profile: match profile.as_str() {
            "compatible" => Profile::Compatible,
            "modern" => Profile::Modern,
            "post-quantum" => Profile::PostQuantum,
            other => return Err(format!("unknown profile {other}")),
        },
        header_protection: match header_protection.as_str() {
            "none" => HeaderProtection::None,
            "full" => HeaderProtection::Full,
            "baseline" => HeaderProtection::Baseline,
            other => return Err(format!("unknown header protection {other}")),
        },
        ecdh_wrap_parameters: match wrap.as_str() {
            "absent" => EcdhWrapParameters::Absent,
            "null" => EcdhWrapParameters::Null,
            other => return Err(format!("unknown wrap parameters {other}")),
        },
        recipient_ids: RecipientIds::Real,
    };
    let pem = std::fs::read(cert).map_err(|err| format!("{cert}: {err}"))?;
    let keys = crypto::parse_public_keys(&pem, now()).map_err(|err| format!("{err:?}"))?;
    crypto::check_profile(&keys.set, options.profile).map_err(|err| format!("{err:?}"))?;
    let raw = stdin();
    let message = MessageParser::default()
        .parse(&raw)
        .ok_or("stdin is not a message")?;
    let encrypted = keys
        .set
        .encrypt(&message, &options)
        .map_err(|err| format!("{err:?}"))?;
    std::io::stdout()
        .write_all(&encrypted.message)
        .map_err(|err| err.to_string())
}

fn harvest(args: &[String]) -> Result<(), String> {
    let [from] = args else {
        return Err("usage: harvest <from-address>".into());
    };
    let raw = stdin();
    let message = MessageParser::default()
        .parse(&raw)
        .ok_or("stdin is not a message")?;
    let keys = crypto::harvest(&message, from, now());
    let key = keys
        .iter()
        .find(|key| key.source == crypto::HarvestSource::SmimeSignature)
        .ok_or("no S/MIME key harvested")?;
    println!("verified={}", key.signature_verified);
    println!("key={}", hex(&key.key));
    println!("addresses={}", key.addresses.join(","));
    println!("encryption-key-preference={}", key.encryption_key_preference);
    println!("signing-time={}", key.signing_time.is_some());
    if let Some(caps) = &key.smime_capabilities {
        let ciphers: Vec<_> = caps.ciphers.iter().copied().map(cipher_name).collect();
        println!("ciphers={}", ciphers.join(","));
        println!("rsaes-oaep={}", caps.rsaes_oaep);
    }
    Ok(())
}

fn protection() -> Result<(), String> {
    let raw = stdin();
    let message = MessageParser::default()
        .parse(&raw)
        .ok_or("stdin is not a message")?;
    println!("{:?}", crypto::protection(&message));
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("encrypt") => encrypt(&args[1..]),
        Some("harvest") => harvest(&args[1..]),
        Some("protection") => protection(),
        _ => Err("usage: encrypt | harvest | protection".into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}
