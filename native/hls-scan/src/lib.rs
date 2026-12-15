use memchr::{memchr, memmem};
use napi::bindgen_prelude::Uint32Array;
use napi_derive::napi;

const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_PLANNED_RESOURCES: usize = 10_000;
const URI_ATTRIBUTE: &[u8] = b"URI=\"";

#[derive(Clone, Copy)]
enum Hint {
    Media = 0,
    Playlist = 1,
    Key = 2,
}

fn attribute_hint(line: &[u8]) -> Hint {
    if [b"#EXT-X-MEDIA:".as_slice(), b"#EXT-X-I-FRAME-STREAM-INF:", b"#EXT-X-RENDITION-REPORT:"]
        .iter().any(|tag| line.starts_with(tag))
    {
        Hint::Playlist
    } else if line.starts_with(b"#EXT-X-KEY:") || line.starts_with(b"#EXT-X-SESSION-KEY:") {
        Hint::Key
    } else {
        Hint::Media
    }
}

fn whitespace(byte: u8) -> bool {
    matches!(byte, b'\t'..=b'\r' | b' ')
}

fn append(plan: &mut Vec<u32>, start: usize, end: usize, hint: Hint) -> Option<()> {
    if plan.len() == 3 * MAX_PLANNED_RESOURCES {
        return None;
    }
    plan.extend([start as u32, end as u32, hint as u32]);
    Some(())
}

fn scan_attributes(
    line: &[u8],
    offset: usize,
    finder: &memmem::Finder<'_>,
    plan: &mut Vec<u32>,
) -> Option<()> {
    let mut cursor = 0;
    let hint = attribute_hint(line);
    while let Some(relative) = finder.find(&line[cursor..]) {
        let attribute = cursor + relative;
        cursor = attribute + URI_ATTRIBUTE.len();
        if attribute > 0 && (line[attribute - 1].is_ascii_alphanumeric() || line[attribute - 1] == b'_') {
            continue;
        }
        let Some(length) = memchr(b'"', &line[cursor..]) else {
            break;
        };
        let end = cursor + length;
        append(plan, offset + cursor, offset + end, hint)?;
        cursor = end + 1;
    }
    Some(())
}

#[napi]
pub fn scan_manifest(text: String) -> Option<Uint32Array> {
    let bytes = text.as_bytes();
    // The JavaScript path handles Unicode offsets and stateful variable expansion.
    if bytes.len() > MAX_MANIFEST_BYTES || !bytes.is_ascii() || memmem::find(bytes, b"{$").is_some() {
        return None;
    }
    let finder = memmem::Finder::new(URI_ATTRIBUTE);
    let mut plan = Vec::new();
    let mut next_uri = Hint::Media;
    let mut offset = 0;
    for part in bytes.split_inclusive(|&byte| byte == b'\n') {
        let line = if let Some(without_lf) = part.strip_suffix(b"\n") {
            without_lf.strip_suffix(b"\r").unwrap_or(without_lf)
        } else {
            part
        };
        if line.starts_with(b"#") {
            if line.starts_with(b"#EXT-X-DEFINE:") {
                return None;
            }
            scan_attributes(line, offset, &finder, &mut plan)?;
            if line.starts_with(b"#EXT-X-STREAM-INF:") {
                next_uri = Hint::Playlist;
            }
        } else if let Some(first) = line.iter().position(|&byte| !whitespace(byte)) {
            let last = line.iter().rposition(|&byte| !whitespace(byte)).expect("nonempty URI") + 1;
            append(&mut plan, offset + first, offset + last, next_uri)?;
            next_uri = Hint::Media;
        }
        offset += part.len();
    }
    Some(Uint32Array::new(plan))
}
