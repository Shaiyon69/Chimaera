//! A link card for the sender's own message. Only the sender fetches: the card travels inside the
//! encrypted message, so the people who read it never contact the site.

use base64::Engine;
use chimaera_chat::body::LinkPreview;
use std::io::Cursor;
use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::time::Duration;
use url::Url;

const MAX_HOPS: usize = 5;
const MAX_HTML: usize = 512 * 1024;
const MAX_IMAGE: usize = 5 * 1024 * 1024;
/// The card rides in every device's envelope, and the server takes 200 000 characters in one.
const MAX_THUMB: usize = 40 * 1024;
const THUMB_WIDTH: u32 = 480;

/// None when the page has nothing to show.
pub async fn fetch(link: &str) -> Result<Option<LinkPreview>, String> {
    // The whole card is worth a few seconds, however many hops and pictures it takes.
    tokio::time::timeout(Duration::from_secs(12), card(link)).await.map_err(|_| "Link preview timed out".to_string())?
}

async fn card(link: &str) -> Result<Option<LinkPreview>, String> {
    let url = Url::parse(link).map_err(|_| "Not a link")?;
    let (mut found, image) = match youtube_card(&url) {
        Some(ask) => {
            let (_, body) = get(ask, MAX_HTML, "json").await?;
            let video: serde_json::Value = serde_json::from_slice(&body).map_err(|_| "Malformed answer")?;
            let field = |k: &str| video[k].as_str().unwrap_or_default().to_string();
            let card = LinkPreview { title: field("title"), description: field("author_name"), site: "YouTube".into(), ..Default::default() };
            (card, Url::parse(&field("thumbnail_url")).ok())
        }
        None => {
            let (at, body) = get(url.clone(), MAX_HTML, "html").await?;
            read_page(&at, &String::from_utf8_lossy(&body))
        }
    };
    if found.title.is_empty() {
        return Ok(None);
    }
    found.url = link.into();
    if let Some(image) = image {
        // A card without its picture is still a card.
        found.image = match get(image, MAX_IMAGE, "image/").await {
            Ok((_, bytes)) => tauri::async_runtime::spawn_blocking(move || thumbnail(&bytes)).await.ok().flatten(),
            Err(_) => None,
        };
    }
    Ok(Some(found))
}

/// YouTube's page hides its title from apps; oEmbed is the public way to ask.
fn youtube_card(url: &Url) -> Option<Url> {
    let host = url.host_str()?.trim_start_matches("www.").trim_start_matches("m.").trim_start_matches("music.");
    let video = match host {
        "youtu.be" => url.path().len() > 1,
        "youtube.com" => url.path() == "/watch" || ["/shorts/", "/live/", "/embed/"].iter().any(|p| url.path().starts_with(p)),
        _ => false,
    };
    video.then(|| Url::parse_with_params("https://www.youtube.com/oembed", [("format", "json"), ("url", url.as_str())]).ok()).flatten()
}

/// Follows redirects by hand, so every hop's address is checked, and connects only to the address
/// that was checked. Returns the last address and at most `limit` bytes of `kind`.
async fn get(mut url: Url, limit: usize, kind: &str) -> Result<(Url, Vec<u8>), String> {
    for _ in 0..=MAX_HOPS {
        if !matches!(url.scheme(), "http" | "https") {
            return Err("Not a web link".into());
        }
        let host = url.host_str().ok_or("Link has no host")?.to_string();
        let port = url.port_or_known_default().ok_or("Link has no port")?;
        let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host.trim_matches(['[', ']']), port)).await.map_err(|e| e.to_string())?.collect();
        if addresses.is_empty() || !addresses.iter().all(|a| is_public(a.ip())) {
            return Err("Link points into a private network".into());
        }
        let client = reqwest::Client::builder()
            .user_agent(concat!("Chimaera/", env!("CARGO_PKG_VERSION"), " link preview"))
            .timeout(Duration::from_secs(5))
            .redirect(reqwest::redirect::Policy::none())
            // A proxy would resolve the name again, past the check above.
            .no_proxy()
            .resolve_to_addrs(&host, &addresses)
            .build()
            .map_err(|e| e.to_string())?;
        let mut answer = client.get(url.clone()).send().await.map_err(|e| e.without_url().to_string())?;
        if answer.status().is_redirection() {
            let next = answer.headers().get(reqwest::header::LOCATION).and_then(|l| l.to_str().ok()).ok_or("Redirect without an address")?;
            url = url.join(next).map_err(|_| "Malformed redirect")?;
            continue;
        }
        if !answer.status().is_success() {
            return Err(format!("Link answered {}", answer.status().as_u16()));
        }
        let mime = answer.headers().get(reqwest::header::CONTENT_TYPE).and_then(|t| t.to_str().ok()).unwrap_or_default().to_ascii_lowercase();
        if !mime.contains(kind) {
            return Err("Not a page with a preview".into());
        }
        let mut body = Vec::new();
        while let Some(chunk) = answer.chunk().await.map_err(|e| e.without_url().to_string())? {
            body.extend_from_slice(&chunk);
            // The tags sit at the top of a page, so a long one is cut; half a picture is no use.
            if body.len() > limit {
                if kind != "html" {
                    return Err("Too large".into());
                }
                body.truncate(limit);
                break;
            }
        }
        return Ok((url, body));
    }
    Err("Too many redirects".into())
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, c, _] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && (18..20).contains(&b))
                || (a, b, c) == (192, 0, 0))
        }
        IpAddr::V6(ip) => match embedded_v4(ip) {
            Some(v4) => is_public(IpAddr::V4(v4)),
            // Global addresses are 2000::/3; everything local or reserved is outside it.
            None => ip.segments()[0] & 0xe000 == 0x2000 && ip.segments()[..2] != [0x2001, 0x0db8],
        },
    }
}

/// The IPv4 address inside a mapped, NAT64 or 6to4 one.
fn embedded_v4(ip: Ipv6Addr) -> Option<std::net::Ipv4Addr> {
    let s = ip.segments();
    let v4 = |hi: u16, lo: u16| std::net::Ipv4Addr::from((u32::from(hi) << 16) | u32::from(lo));
    match s {
        [0, 0, 0, 0, 0, 0xffff, hi, lo] | [0x64, 0xff9b, 0, 0, 0, 0, hi, lo] | [0x2002, hi, lo, ..] => Some(v4(hi, lo)),
        _ => None,
    }
}

/// Title, description, site and picture from a page's `<meta>` tags.
fn read_page(at: &Url, html: &str) -> (LinkPreview, Option<Url>) {
    let mut tags = std::collections::HashMap::new();
    for tag in find_tags(html, "<meta") {
        let attribute = |name: &str| attribute(tag, name);
        let Some(key) = attribute("property").or_else(|| attribute("name")) else { continue };
        let Some(content) = attribute("content") else { continue };
        tags.entry(key.to_ascii_lowercase()).or_insert(content);
    }
    let pick = |keys: &[&str], length: usize| keys.iter().filter_map(|k| tags.get(*k)).map(|v| tidy(v, length)).find(|v| !v.is_empty()).unwrap_or_default();
    let mut title = pick(&["og:title", "twitter:title"], 200);
    if title.is_empty() {
        title = find_tags(html, "<title").next().and_then(|tag| {
            let rest = &html[tag.as_ptr() as usize - html.as_ptr() as usize + tag.len()..];
            rest.strip_prefix('>').and_then(|r| r.split_once('<')).map(|(text, _)| tidy(text, 200))
        }).unwrap_or_default();
    }
    let site = pick(&["og:site_name"], 60);
    let host = at.host_str().unwrap_or_default().trim_start_matches("www.");
    let image = pick(&["og:image:secure_url", "og:image", "og:image:url", "twitter:image"], 2000);
    let card = LinkPreview {
        title,
        description: pick(&["og:description", "twitter:description", "description"], 300),
        site: if site.is_empty() { host.into() } else { site },
        ..Default::default()
    };
    (card, if image.is_empty() { None } else { at.join(&image).ok() })
}

/// Every tag that starts with `open` (lower case), without its closing `>`.
fn find_tags<'a>(html: &'a str, open: &'a str) -> impl Iterator<Item = &'a str> {
    let mut from = 0;
    std::iter::from_fn(move || {
        let bytes = html.as_bytes();
        loop {
            let start = from + bytes[from..].windows(open.len()).position(|w| w.eq_ignore_ascii_case(open.as_bytes()))?;
            let mut quote = None;
            let end = bytes[start..].iter().position(|&b| {
                match quote {
                    Some(q) if b == q => quote = None,
                    None if b == b'"' || b == b'\'' => quote = Some(b),
                    None => return b == b'>',
                    _ => {}
                }
                false
            })?;
            from = start + end;
            // `<title>` but not `<titlebar>`.
            if bytes[start + open.len()].is_ascii_whitespace() || bytes[start + open.len()] == b'>' {
                return Some(&html[start..from]);
            }
        }
    })
}

fn attribute(tag: &str, name: &str) -> Option<String> {
    let mut rest = tag.split_once(char::is_whitespace)?.1;
    loop {
        let (key, after) = rest.split_once('=')?;
        // Attributes without a value may sit before this one.
        let key = key.trim().rsplit(char::is_whitespace).next().unwrap_or_default().trim_start_matches('/');
        let after = after.trim_start();
        let (value, next) = match after.chars().next()? {
            q @ ('"' | '\'') => after[1..].split_once(q)?,
            _ => after.split_once(char::is_whitespace).unwrap_or((after, "")),
        };
        if key.eq_ignore_ascii_case(name) {
            return Some(value.to_string());
        }
        rest = next;
    }
}

/// One line of plain text, entities decoded, at most `length` characters.
fn tidy(text: &str, length: usize) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let decoded = rest.find(';').filter(|end| *end <= 10).and_then(|end| Some((entity(&rest[1..end])?, end)));
        match decoded {
            Some((c, end)) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    let line = out.split_whitespace().collect::<Vec<_>>().join(" ");
    if line.chars().count() <= length { line } else { line.chars().take(length - 1).chain(['…']).collect() }
}

fn entity(name: &str) -> Option<char> {
    if let Some(number) = name.strip_prefix('#') {
        let code = match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok()?,
            None => number.parse().ok()?,
        };
        return char::from_u32(code);
    }
    Some(match name {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" => '\'',
        "nbsp" => ' ',
        "ndash" => '–',
        "mdash" => '—',
        "hellip" => '…',
        "lsquo" => '‘',
        "rsquo" => '’',
        "ldquo" => '“',
        "rdquo" => '”',
        _ => return None,
    })
}

/// A small JPEG, base64. None when it is no picture, or one built to use up memory.
fn thumbnail(bytes: &[u8]) -> Option<String> {
    let mut reader = image::ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8000);
    limits.max_image_height = Some(8000);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let picture = reader.decode().ok()?;
    let picture = if picture.width() > THUMB_WIDTH { picture.thumbnail(THUMB_WIDTH, THUMB_WIDTH * 2) } else { picture }.to_rgb8();
    [75, 50, 30].iter().find_map(|quality| {
        let mut out = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, *quality).encode_image(&picture).ok()?;
        (out.len() <= MAX_THUMB).then(|| base64::engine::general_purpose::STANDARD.encode(out))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_gives_its_title_text_site_and_picture() {
        let at = Url::parse("https://www.a.example/post/1").unwrap();
        let html = r#"<html><head><TITLE lang=en>Plain</TITLE><meta charset=utf-8>
            <meta content='Cats &amp; "dogs" > birds' property="og:title"/><meta name=description content="One&#x21;  two">
            <meta property=og:image content=/cat.png></head>"#;
        let (card, image) = read_page(&at, html);
        assert_eq!((card.title.as_str(), card.description.as_str(), card.site.as_str()), ("Cats & \"dogs\" > birds", "One! two", "a.example"));
        assert_eq!(image.unwrap().as_str(), "https://www.a.example/cat.png");

        let (card, image) = read_page(&at, "<titlebar>no</titlebar><title>Just a title</title><meta property='og:title' content");
        assert_eq!((card.title.as_str(), image), ("Just a title", None));
        assert_eq!(read_page(&at, "<meta <title").0.title, "");
    }

    #[test]
    fn long_text_is_cut_between_characters() {
        assert_eq!(tidy(&"é".repeat(9), 4), "ééé…");
        assert_eq!(tidy("a & b &nope; &#xD800;", 50), "a & b &nope; &#xD800;");
    }

    #[test]
    fn only_public_addresses_are_fetched() {
        for ip in ["127.0.0.1", "10.0.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "64:ff9b::a00:1", "2002:7f00:1::"] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in ["93.184.216.34", "2606:2800:220:1::1", "::ffff:8.8.8.8"] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[tokio::test]
    async fn a_link_into_this_pc_or_to_a_file_is_refused() {
        for link in ["http://localhost:1420/", "http://127.0.0.1/", "http://[::1]/", "file:///etc/passwd"] {
            assert!(fetch(link).await.is_err(), "{link}");
        }
    }

    #[test]
    fn youtube_videos_are_asked_for_by_oembed() {
        let ask = |link: &str| youtube_card(&Url::parse(link).unwrap()).is_some();
        assert!(ask("https://youtu.be/dQw4w9WgXcQ") && ask("https://m.youtube.com/watch?v=dQw4w9WgXcQ") && ask("https://www.youtube.com/shorts/abc"));
        assert!(!ask("https://www.youtube.com/@someone") && !ask("https://notyoutube.com/watch?v=x"));
    }

    #[test]
    fn a_picture_shrinks_to_a_small_jpeg() {
        let mut png = Vec::new();
        image::RgbImage::from_fn(1600, 900, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 90])).write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        let small = base64::engine::general_purpose::STANDARD.decode(thumbnail(&png).unwrap()).unwrap();
        assert!(small.len() <= MAX_THUMB);
        assert_eq!(image::load_from_memory(&small).unwrap().width(), THUMB_WIDTH);
        assert!(thumbnail(b"<svg/>").is_none());
    }
}
