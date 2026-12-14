use std::io::{self, Read, Write};
use yaml_rust::Yaml;
#[path = "../catalog_yaml.rs"]
mod catalog_yaml;
use catalog_yaml::{js_string, load, truthy};
const MAX_INPUT: usize = 64 * 1024 * 1024;
const MAX_DOCUMENT: usize = 2 * 1024 * 1024;

// Match lzc-cli 2.0.8 utils.js::fakeLoadManifestCore, including its
// permissive line-based parsing when YAML (including Go templates) fails.
fn manifest_fallback(text: &str) -> Yaml {
    let mut root = yaml_rust::yaml::Hash::new();
    let mut application = yaml_rust::yaml::Hash::new();
    for line in text.lines() {
        let mut parts = line.trim().split(':');
        let (Some(key), Some(value), None) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        let value = value.split(" #").next().unwrap_or("").trim();
        let target = if key == "subdomain" {
            &mut application
        } else if matches!(key, "package" | "name" | "version") {
            &mut root
        } else {
            continue;
        };
        let key = Yaml::String(key.into());
        if !target.get(&key).is_some_and(truthy) {
            target.insert(key, Yaml::String(value.into()));
        }
    }
    root.insert(Yaml::String("application".into()), Yaml::Hash(application));
    Yaml::Hash(root)
}
fn valid_package_id(id: &str) -> bool {
    id.split('.').all(|part| {
        let mut pieces = part.split('-');
        let Some(first) = pieces.next() else {
            return false;
        };
        let mut chars = first.chars();
        matches!(chars.next(), Some('a'..='z'))
            && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            && pieces.all(|piece| {
                !piece.is_empty()
                    && piece
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            })
    })
}
fn lint(package: Option<&str>, manifest: &str) -> Result<(), String> {
    if manifest.len() > MAX_DOCUMENT || package.is_some_and(|p| p.len() > MAX_DOCUMENT) {
        return Err("document exceeds 2 MiB".into());
    }
    let manifest = load(manifest).unwrap_or_else(|_| manifest_fallback(manifest));
    let package = package
        .map(load)
        .transpose()
        .map_err(|e| format!("package.yml: {e}"))?;
    // package.yml replaces legacy static metadata; missing fields do not fall
    // back to legacy manifest fields. RegExp.test uses JavaScript coercion.
    let metadata = package.as_ref().unwrap_or(&manifest);
    let id = js_string(&metadata["package"]);
    if !valid_package_id(&id) {
        return Err(format!("invalid package ID: {id}"));
    }
    if !truthy(&manifest["application"]["subdomain"]) {
        return Err("application.subdomain is empty".into());
    }
    // Version, schema, image registry, locales, etc. are lint warnings in
    // lzc-cli, not rejection criteria. Packer constraints are applied later.
    Ok(())
}

fn field<'a>(input: &mut &'a [u8]) -> Result<Option<&'a str>, String> {
    if input.len() < 4 {
        return Err("truncated batch length".into());
    }
    let length = u32::from_le_bytes(input[..4].try_into().unwrap()) as usize;
    *input = &input[4..];
    if length == u32::MAX as usize {
        return Ok(None);
    }
    if length > MAX_DOCUMENT || length > input.len() {
        return Err("invalid batch document length".into());
    }
    let (value, rest) = input.split_at(length);
    *input = rest;
    std::str::from_utf8(value)
        .map(Some)
        .map_err(|_| "batch document must be UTF-8".into())
}

fn batch(mut input: &[u8], output: &mut impl Write) -> Result<(), String> {
    while !input.is_empty() {
        let package = field(&mut input)?;
        let manifest = field(&mut input)?.ok_or("manifest field cannot be absent")?;
        match lint(package, manifest) {
            Ok(()) => writeln!(output, "0").map_err(|e| e.to_string())?,
            Err(message) => writeln!(output, "1\t{}", message.replace(['\n', '\r', '\t'], " "))
                .map_err(|e| e.to_string())?,
        }
    }
    Ok(())
}

fn run() -> Result<(), (i32, String)> {
    let mut input = Vec::new();
    io::stdin()
        .take((MAX_INPUT + 1) as u64)
        .read_to_end(&mut input)
        .map_err(|e| (2, e.to_string()))?;
    if input.len() > MAX_INPUT {
        return Err((2, "validator input exceeds 64 MiB".into()));
    }
    if std::env::args().nth(1).as_deref() == Some("--batch") {
        return batch(&input, &mut io::BufWriter::new(io::stdout().lock())).map_err(|e| (2, e));
    }
    let split = input
        .iter()
        .position(|byte| *byte == 0)
        .ok_or((2, "expected package NUL manifest".into()))?;
    let package = std::str::from_utf8(&input[..split]).map_err(|e| (2, e.to_string()))?;
    let manifest = std::str::from_utf8(&input[split + 1..]).map_err(|e| (2, e.to_string()))?;
    lint(
        if package.is_empty() {
            None
        } else {
            Some(package)
        },
        manifest,
    )
    .map_err(|e| (1, e))
}

fn main() {
    if let Err((code, message)) = run() {
        eprintln!("{message}");
        std::process::exit(code);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const PACKAGE: &str = "package: community.lazycat.app.demo\nversion: 1.0.0\n";
    const MANIFEST: &str = "application:\n  subdomain: demo\n";
    #[test]
    fn v1_v2_and_metadata_precedence() {
        assert!(lint(Some(PACKAGE), MANIFEST).is_ok());
        assert!(lint(None, &format!("{PACKAGE}{MANIFEST}")).is_ok());
        assert!(lint(
            Some("package: Invalid_ID\n"),
            &format!("{PACKAGE}{MANIFEST}")
        )
        .is_err());
        assert!(lint(Some(""), &format!("package: Invalid_ID\n{MANIFEST}")).is_ok());
    }
    #[test]
    fn matches_cli_required_checks_not_store_warnings() {
        for package in [
            "package: demo\n",
            "package: cloud.demo\n",
            "name: Demo\n",
            "package: true\n",
            "package: null\n",
        ] {
            assert!(lint(Some(package), MANIFEST).is_ok());
        }
        for domain in ["123", "[]", "{}", "true", "0_0", "' '"] {
            assert!(lint(
                Some(PACKAGE),
                &format!("application:\n  subdomain: {domain}\n")
            )
            .is_ok());
        }
        for domain in ["0", "0b0", "FALSE", "null", ".nan", "''"] {
            assert!(
                lint(
                    Some(PACKAGE),
                    &format!("application:\n  subdomain: {domain}\n")
                )
                .is_err(),
                "{domain}"
            );
        }
    }
    #[test]
    fn yaml_errors_and_go_templates_match_cli_text_extraction() {
        for manifest in [
            "application:\n  subdomain: demo\nbroken: [\n",
            "application:\n  subdomain: {{ .U.domain\n",
            "application:\n  subdomain: {{if .U.domain}}{{.U.domain}}{{else}}demo{{end}}\n",
        ] {
            assert!(lint(Some(PACKAGE), manifest).is_ok());
        }
        assert!(lint(
            Some(PACKAGE),
            include_str!("../../tests/fixtures/nowledge-template.yml")
        )
        .is_ok());
        assert!(lint(
            Some(PACKAGE),
            "application:\n  subdomain: 'http://demo'\nbroken: [\n"
        )
        .is_err());
    }
    #[test]
    fn merge_keys_and_duplicate_behavior() {
        assert!(lint(
            Some(PACKAGE),
            "base: &b\n  subdomain: demo\napplication:\n  <<: *b\n"
        )
        .is_ok());
        assert!(lint(Some("package: cloud.demo\npackage: other.demo\n"), MANIFEST).is_err());
        // js-yaml rejects duplicate manifest keys, then lzc-cli extracts the
        // first nonempty subdomain without parsing YAML quoting.
        assert!(lint(
            Some(PACKAGE),
            "application:\n  subdomain: first\n  subdomain: 0\n"
        )
        .is_ok());
        assert!(lint(
            Some(PACKAGE),
            "application:\n  subdomain: 0\n  subdomain: first\n"
        )
        .is_ok());
    }
    #[test]
    fn invalid_package_yaml_is_an_error() {
        assert!(lint(Some("package: [\n"), MANIFEST).is_err());
    }
    #[test]
    fn batch_protocol_and_truncation() {
        let mut input = Vec::new();
        for text in [PACKAGE, MANIFEST, PACKAGE, "application: {}"] {
            input.extend_from_slice(&(text.len() as u32).to_le_bytes());
            input.extend_from_slice(text.as_bytes());
        }
        let mut output = Vec::new();
        batch(&input, &mut output).unwrap();
        assert!(String::from_utf8(output)
            .unwrap()
            .starts_with("0\n1\tapplication.subdomain"));
        assert!(batch(&input[..input.len() - 1], &mut Vec::new()).is_err());
        let mut legacy = u32::MAX.to_le_bytes().to_vec();
        let manifest = format!("{PACKAGE}{MANIFEST}");
        legacy.extend_from_slice(&(manifest.len() as u32).to_le_bytes());
        legacy.extend_from_slice(manifest.as_bytes());
        let mut output = Vec::new();
        batch(&legacy, &mut output).unwrap();
        assert_eq!(output, b"0\n");
    }
}
