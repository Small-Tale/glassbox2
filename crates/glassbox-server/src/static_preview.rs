//! Static renderer HTML is rebuilt from a restricted HTML fragment before embedding.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};

use ammonia::{Builder, UrlRelative};
use base64::{Engine, engine::general_purpose::STANDARD};

use crate::attachments::{self, Kind};

pub(crate) const MAX_DOCUMENT: usize = 4 * 1024 * 1024;
const MAX_ENTITY_MARKERS: usize = 16 * 1024;

const DOCUMENT_START: &str = concat!(
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; ",
    "img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">",
    "<style>html{color-scheme:light dark}body{font-family:system-ui,sans-serif;margin:1rem;overflow-wrap:anywhere}",
    "img{max-width:100%;height:auto}img:not([src]){display:none}table{border-collapse:collapse}",
    "th,td{border:1px solid gray;padding:.25em .5em}pre{white-space:pre-wrap}</style>",
    "</head><body>",
);
const DOCUMENT_END: &str = "</body></html>";

pub(crate) fn sanitize(source: &[u8]) -> Option<String> {
    sanitize_bounded(source, MAX_DOCUMENT)
}

fn sanitize_bounded(source: &[u8], limit: usize) -> Option<String> {
    if source.is_empty()
        || source.len() > limit
        || source
            .iter()
            .filter(|&&byte| byte == b'&')
            .take(MAX_ENTITY_MARKERS + 1)
            .count()
            > MAX_ENTITY_MARKERS
    {
        return None;
    }
    let source = std::str::from_utf8(source).ok()?.trim_matches('\u{feff}');
    let mut builder = Builder::empty();
    builder
        .tag_attributes(HashMap::new())
        .generic_attributes(HashSet::new())
        .add_tags(&[
            "article",
            "section",
            "div",
            "span",
            "p",
            "br",
            "hr",
            "h1",
            "h2",
            "h3",
            "h4",
            "h5",
            "h6",
            "strong",
            "b",
            "em",
            "i",
            "s",
            "sub",
            "sup",
            "code",
            "pre",
            "kbd",
            "blockquote",
            "ul",
            "ol",
            "li",
            "dl",
            "dt",
            "dd",
            "table",
            "caption",
            "thead",
            "tbody",
            "tfoot",
            "tr",
            "th",
            "td",
            "figure",
            "figcaption",
            "img",
        ])
        .add_clean_content_tags(&[
            "script", "style", "template", "iframe", "frame", "object", "embed", "form", "svg",
            "math", "video", "audio", "noscript",
        ])
        .add_tag_attributes("img", &["src", "alt", "width", "height"])
        .add_tag_attributes("th", &["scope", "colspan", "rowspan"])
        .add_tag_attributes("td", &["colspan", "rowspan"])
        .url_schemes(HashSet::from(["data"]))
        .url_relative(UrlRelative::Deny)
        .strip_comments(true)
        .attribute_filter(|tag, attr, value| {
            if tag == "img" && attr == "src" {
                return embedded_raster(value).then_some(Cow::Borrowed(value));
            }
            Some(Cow::Borrowed(value))
        });
    let fragment = builder.clean(source).to_string();
    if fragment.trim().is_empty()
        || DOCUMENT_START.len() + fragment.len() + DOCUMENT_END.len() > limit
    {
        return None;
    }
    Some(format!("{DOCUMENT_START}{fragment}{DOCUMENT_END}"))
}

fn embedded_raster(value: &str) -> bool {
    let Some((header, encoded)) = value.split_once(',') else {
        return false;
    };
    let expected = match header {
        "data:image/png;base64" => Kind::Png,
        "data:image/jpeg;base64" => Kind::Jpeg,
        "data:image/webp;base64" => Kind::Webp,
        _ => return false,
    };
    STANDARD
        .decode(encoded)
        .is_ok_and(|bytes| attachments::sniff(&bytes) == Some(expected))
}

#[cfg(test)]
mod tests {
    use super::{MAX_DOCUMENT, MAX_ENTITY_MARKERS, sanitize, sanitize_bounded};

    #[test]
    fn static_preview_keeps_layout_and_raster_images_without_active_content() {
        let output = sanitize(
            br#"
          <base href="https://preview.invalid/"><meta http-equiv="refresh" content="0;/next">
          <link rel="stylesheet" href="/style.css"><style>unsafe styles</style>
          <script>unsafe script</script><form action="/submit"><button>unsafe form</button></form>
          <iframe src="/frame"></iframe><object data="/object"></object>
          <svg><foreignObject><p>unsafe foreign content</p></foreignObject></svg>
          <h1 style="display:none" onclick="unsafe()">Report</h1>
          <table><tr><th scope="col">Metric</th><td colspan="2">12</td></tr></table>
          <a href="https://preview.invalid/next" target="_blank">Read more</a>
          <blockquote cite="https://preview.invalid/quote">Quote</blockquote>
          <img alt="Embedded" src="data:image/png;base64,iVBORw0KGgo=" srcset="/external.png">
          <img alt="External" src="//preview.invalid/image.png">
          <img alt="Fake PNG" src="data:image/png;base64,PHN2Zy8+">
          <img alt="SVG" src="data:image/svg+xml;base64,PHN2Zy8+">
        "#,
        )
        .unwrap();
        let (_, safe) = output.split_once("</head><body>").unwrap();
        assert!(output.contains("default-src 'none'; img-src data:"));
        for allowed in [
            "<h1>Report</h1>",
            "<th scope=\"col\">Metric</th>",
            "<td colspan=\"2\">12</td>",
            "Read more",
            "src=\"data:image/png;base64,iVBORw0KGgo=\"",
        ] {
            assert!(safe.contains(allowed), "{allowed}");
        }
        for forbidden in [
            "<base",
            "<meta",
            "<style",
            "<a ",
            "href=",
            "cite=",
            "<script",
            "<form",
            "<iframe",
            "<object",
            "<svg",
            "unsafe",
            "style=",
            "onclick",
            "srcset",
            "preview.invalid",
            "data:image/svg",
            "PHN2Zy8+",
        ] {
            assert!(!safe.contains(forbidden), "{forbidden}");
        }
    }

    #[test]
    fn static_preview_rejects_empty_invalid_or_oversized_documents() {
        assert!(sanitize(&[]).is_none());
        assert!(sanitize(&[0xff]).is_none());
        assert!(sanitize(b"<script>hidden</script>").is_none());
        assert!(sanitize(&vec![b'x'; MAX_DOCUMENT + 1]).is_none());
        assert!(sanitize(&vec![b'&'; MAX_ENTITY_MARKERS + 1]).is_none());
        assert!(sanitize_bounded(b"<p>Small but expands into a document</p>", 128).is_none());
    }
}
