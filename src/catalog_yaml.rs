// YAML values for lzc-cli compatibility. Parsing remains entirely in Rust.
// Uses yaml-rust's event parser with js-yaml mapping/merge/duplicate semantics.
use std::collections::{BTreeMap, HashSet};
use yaml_rust::parser::{Event, MarkedEventReceiver, Parser};
use yaml_rust::scanner::{Marker, TScalarStyle, TokenType};
use yaml_rust::{yaml::Hash, Yaml};

pub fn js_string(value: &Yaml) -> String {
    match value {
        Yaml::String(value) | Yaml::Real(value) => value.clone(),
        Yaml::Integer(value) => value.to_string(),
        Yaml::Boolean(value) => value.to_string(),
        Yaml::Null => "null".into(),
        Yaml::BadValue => "undefined".into(),
        Yaml::Hash(_) => "[object Object]".into(),
        Yaml::Array(values) => values
            .iter()
            .map(|v| match v {
                Yaml::Null | Yaml::BadValue => String::new(),
                _ => js_string(v),
            })
            .collect::<Vec<_>>()
            .join(","),
        Yaml::Alias(_) => "undefined".into(),
    }
}

pub fn truthy(value: &Yaml) -> bool {
    match value {
        Yaml::Null | Yaml::BadValue => false,
        Yaml::Boolean(value) => *value,
        Yaml::Integer(value) => *value != 0,
        Yaml::Real(value) => value
            .parse::<f64>()
            .map(|v| v != 0.0 && !v.is_nan())
            .unwrap_or(true),
        Yaml::String(value) => !value.is_empty(),
        _ => true,
    }
}

// js-yaml's default schema recognizes decimal floats, but not signed
// leading-dot floats or numeric underscores. Do not use Rust's broader f64
// grammar directly for implicit YAML type resolution.
fn decimal(value: &str) -> Option<Yaml> {
    let bytes = value.as_bytes();
    let mut index = usize::from(matches!(bytes.first(), Some(b'+' | b'-')));
    let signed = index != 0;
    let start = index;
    while bytes.get(index).is_some_and(u8::is_ascii_digit) {
        index += 1;
    }
    let integer_digits = index - start;
    if bytes.get(index) == Some(&b'.') {
        index += 1;
        let start = index;
        while bytes.get(index).is_some_and(u8::is_ascii_digit) {
            index += 1;
        }
        if integer_digits == 0 && (signed || index == start) {
            return None;
        }
    } else if integer_digits == 0 {
        return None;
    }
    if matches!(bytes.get(index), Some(b'e' | b'E')) {
        index += 1;
        if matches!(bytes.get(index), Some(b'+' | b'-')) {
            index += 1;
        }
        let start = index;
        while bytes.get(index).is_some_and(u8::is_ascii_digit) {
            index += 1;
        }
        if start == index {
            return None;
        }
    }
    if index != bytes.len() {
        return None;
    }
    let number = value.parse::<f64>().ok()?;
    if !number.is_finite() {
        return None;
    }
    Some(
        value
            .parse::<i64>()
            .map(Yaml::Integer)
            .unwrap_or_else(|_| Yaml::Real(number.to_string())),
    )
}
fn scalar(value: &str) -> Yaml {
    match value {
        "null" | "Null" | "NULL" | "~" | "" => Yaml::Null,
        "true" | "True" | "TRUE" => Yaml::Boolean(true),
        "false" | "False" | "FALSE" => Yaml::Boolean(false),
        ".nan" | ".NaN" | ".NAN" => Yaml::Real("NaN".into()),
        ".inf" | ".Inf" | ".INF" | "+.inf" | "+.Inf" | "+.INF" => Yaml::Real("inf".into()),
        "-.inf" | "-.Inf" | "-.INF" => Yaml::Real("-inf".into()),
        _ => {
            let (negative, unsigned) = if let Some(value) = value.strip_prefix('-') {
                (true, value)
            } else {
                (false, value.strip_prefix('+').unwrap_or(value))
            };
            for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
                if let Some(digits) = unsigned.strip_prefix(prefix) {
                    if !digits.is_empty() && digits.chars().all(|ch| ch.is_digit(radix)) {
                        if let Ok(number) = i64::from_str_radix(digits, radix) {
                            return Yaml::Integer(if negative { -number } else { number });
                        }
                    }
                }
            }
            decimal(value).unwrap_or_else(|| Yaml::String(value.into()))
        }
    }
}

struct Frame {
    value: Yaml,
    anchor: usize,
    key: Option<(String, bool)>,
    explicit: HashSet<String>,
}
#[derive(Default)]
struct Loader {
    stack: Vec<Frame>,
    roots: Vec<Yaml>,
    documents: usize,
    anchors: BTreeMap<usize, Yaml>,
    error: Option<String>,
}
impl Loader {
    fn fail(&mut self, message: &str, mark: Marker) {
        if self.error.is_none() {
            self.error = Some(format!(
                "{message} at line {} column {}",
                mark.line(),
                mark.col() + 1
            ));
        }
    }
    fn insert(&mut self, value: Yaml, anchor: usize, merge: bool, mark: Marker) {
        if anchor != 0 {
            self.anchors.insert(anchor, value.clone());
        }
        let Some(parent) = self.stack.last_mut() else {
            self.roots.push(value);
            return;
        };
        match &mut parent.value {
            Yaml::Array(values) => values.push(value),
            Yaml::Hash(values) => {
                let Some((key, is_merge)) = parent.key.take() else {
                    parent.key = Some((js_string(&value), merge));
                    return;
                };
                if is_merge {
                    let sources = if let Yaml::Array(sources) = value {
                        sources
                    } else {
                        vec![value]
                    };
                    for source in sources {
                        let Yaml::Hash(source) = source else {
                            self.fail("merge source must be a mapping", mark);
                            return;
                        };
                        for (name, value) in source {
                            if !values.contains_key(&name) {
                                values.insert(name, value);
                            }
                        }
                    }
                } else {
                    if !parent.explicit.insert(key.clone()) {
                        self.fail("duplicated mapping key", mark);
                        return;
                    }
                    values.insert(Yaml::String(key), value);
                }
            }
            _ => self.fail("invalid YAML container", mark),
        }
    }
}
impl MarkedEventReceiver for Loader {
    fn on_event(&mut self, event: Event, mark: Marker) {
        if self.error.is_some() {
            return;
        }
        match event {
            Event::DocumentEnd => self.documents += 1,
            Event::SequenceStart(anchor) | Event::MappingStart(anchor) => {
                let value = if matches!(event, Event::SequenceStart(_)) {
                    Yaml::Array(Vec::new())
                } else {
                    Yaml::Hash(Hash::new())
                };
                self.stack.push(Frame {
                    value,
                    anchor,
                    key: None,
                    explicit: HashSet::new(),
                });
            }
            Event::SequenceEnd | Event::MappingEnd => {
                if let Some(frame) = self.stack.pop() {
                    self.insert(frame.value, frame.anchor, false, mark);
                }
            }
            Event::Scalar(value, style, anchor, tag) => {
                let plain = style == TScalarStyle::Plain;
                let merge = plain && value == "<<";
                let parsed = match tag {
                    Some(TokenType::Tag(handle, suffix)) if handle == "!!" => match suffix.as_str()
                    {
                        "str" => Yaml::String(value),
                        "merge" => Yaml::String(value),
                        "null" | "bool" | "int" | "float" => {
                            let parsed = scalar(&value);
                            let valid = match suffix.as_str() {
                                "null" => matches!(parsed, Yaml::Null),
                                "bool" => matches!(parsed, Yaml::Boolean(_)),
                                "int" => matches!(parsed, Yaml::Integer(_)),
                                "float" => {
                                    decimal(&value).is_some()
                                        || matches!(
                                            value.as_str(),
                                            ".inf"
                                                | ".Inf"
                                                | ".INF"
                                                | "+.inf"
                                                | "+.Inf"
                                                | "+.INF"
                                                | "-.inf"
                                                | "-.Inf"
                                                | "-.INF"
                                                | ".nan"
                                                | ".NaN"
                                                | ".NAN"
                                        )
                                }
                                _ => false,
                            };
                            if !valid {
                                self.fail("invalid explicitly tagged YAML scalar", mark);
                                return;
                            }
                            parsed
                        }
                        "timestamp" => {
                            if value.len() < 10
                                || !value.as_bytes()[..4].iter().all(u8::is_ascii_digit)
                                || value.as_bytes()[4] != b'-'
                            {
                                self.fail("invalid YAML timestamp", mark);
                                return;
                            }
                            Yaml::String(value)
                        }
                        "binary" => {
                            let mut result = Vec::new();
                            let mut bits = 0u32;
                            let mut count = 0;
                            for byte in value.bytes().filter(|b| !b.is_ascii_whitespace()) {
                                let digit = match byte {
                                    b'A'..=b'Z' => byte - b'A',
                                    b'a'..=b'z' => byte - b'a' + 26,
                                    b'0'..=b'9' => byte - b'0' + 52,
                                    b'+' => 62,
                                    b'/' => 63,
                                    b'=' => continue,
                                    _ => {
                                        self.fail("invalid YAML binary scalar", mark);
                                        return;
                                    }
                                };
                                bits = (bits << 6) | digit as u32;
                                count += 6;
                                if count >= 8 {
                                    count -= 8;
                                    result.push(Yaml::Integer(((bits >> count) & 255) as i64));
                                }
                            }
                            Yaml::Array(result)
                        }
                        _ => {
                            self.fail("unknown YAML tag", mark);
                            return;
                        }
                    },
                    Some(_) => {
                        self.fail("unknown YAML tag", mark);
                        return;
                    }
                    None if plain => scalar(&value),
                    None => Yaml::String(value),
                };
                self.insert(parsed, anchor, merge, mark);
            }
            Event::Alias(anchor) => match self.anchors.get(&anchor).cloned() {
                Some(value) => self.insert(value, 0, false, mark),
                None => self.fail("unresolved YAML alias", mark),
            },
            _ => {}
        }
    }
}
pub fn load(text: &str) -> Result<Yaml, String> {
    let mut loader = Loader::default();
    Parser::new(text.chars())
        .load(&mut loader, true)
        .map_err(|e| e.to_string())?;
    if let Some(error) = loader.error {
        return Err(error);
    }
    if loader.documents > 1 {
        return Err("expected one YAML document".into());
    }
    Ok(loader.roots.pop().unwrap_or(Yaml::Null))
}
