//! `cached-image:` scheme: catalogue artwork kept on disk so the library renders
//! offline. Same keys, layout and size cap as Electron's services/image-cache.ts.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use image::codecs::{jpeg::JpegEncoder, png::PngDecoder};
use image::imageops::{resize, FilterType};
use image::{DynamicImage, ImageFormat, ImageReader, Rgba};
use sha2::{Digest, Sha256};
use tauri::http::{header, Response, StatusCode};

/// Phones have less room; dropped pictures are fetched again.
const MAX_CACHE_BYTES: u64 = if cfg!(mobile) { 256 } else { 1024 } * 1024 * 1024;

// One client so requests reuse the HTTPS connection instead of a new handshake each.
pub(crate) static CLIENT: std::sync::LazyLock<reqwest::Client> = std::sync::LazyLock::new(reqwest::Client::new);

// A first visit to a page asks for many pictures at once; a decoded hero takes tens of MB.
static SHRINKING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(4);

const EXTENSIONS: &[(&str, &str)] = &[
    ("image/webp", "webp"),
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/jpg", "jpg"),
    ("image/gif", "gif"),
    ("image/avif", "avif"),
    ("image/svg+xml", "svg"),
    ("image/x-icon", "ico"),
    ("image/vnd.microsoft.icon", "ico"),
];

pub fn cache_dir(app_data: &Path) -> PathBuf {
    app_data.join("image-cache").join("assets")
}

pub(crate) fn cache_key(url: &str) -> String {
    format!("{:x}", Sha256::digest(url.as_bytes()))
}

/// File extension for an image content type; None for anything that is not an image.
fn extension_for(content_type: &str) -> Option<&'static str> {
    let mime = content_type.split(';').next()?.trim().to_ascii_lowercase();
    EXTENSIONS.iter().find(|(m, _)| *m == mime).map(|(_, ext)| *ext)
}

fn mime_for(ext: &str) -> &'static str {
    EXTENSIONS.iter().find(|(_, e)| *e == ext).map_or("application/octet-stream", |(m, _)| m)
}

/// The original http(s) URL from a request path (`/<encodeURIComponent(url)>`).
fn original_url(path: &str) -> Option<String> {
    let decoded = percent_encoding::percent_decode_str(path.trim_start_matches('/')).decode_utf8().ok()?;
    let parsed = url::Url::parse(&decoded).ok()?;
    matches!(parsed.scheme(), "http" | "https").then(|| decoded.into_owned())
}

/// An empty file is a miss: a power loss right after a save leaves one behind.
fn find_cached(dir: &Path, key: &str) -> Option<PathBuf> {
    EXTENSIONS
        .iter()
        .map(|(_, ext)| dir.join(format!("{key}.{ext}")))
        .find(|file| file.metadata().is_ok_and(|meta| meta.is_file() && meta.len() > 0))
}

/// Reads a stored picture and marks it used, for the size cap's least-recently-used order.
fn read_cached(dir: &Path, key: &str) -> Option<Response<Vec<u8>>> {
    let file = find_cached(dir, key)?;
    let bytes = std::fs::read(&file).ok()?;
    let _ = std::fs::File::options().write(true).open(&file).and_then(|f| f.set_modified(SystemTime::now()));
    let ext = file.extension().and_then(|e| e.to_str()).unwrap_or_default();
    Some(respond(StatusCode::OK, mime_for(ext), bytes))
}

pub(crate) fn respond(status: StatusCode, content_type: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        // Animated covers are drawn to a canvas for their poster frame.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .expect("static response parts are valid")
}

pub fn status(status: StatusCode) -> Response<Vec<u8>> {
    respond(status, "text/plain", Vec::new())
}

fn store(dir: &Path, key: &str, ext: &str, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let file = dir.join(format!("{key}.{ext}"));
    // Unique temp name: two requests for one image may download it at once.
    let temp = dir.join(format!("{key}.{}.tmp", uuid::Uuid::new_v4()));
    std::fs::write(&temp, bytes)?;
    std::fs::rename(&temp, &file)
}

/// Serves from disk, fetching once on a miss. Non-images pass straight through uncached.
/// A `size=<px>` query scales the picture down to that many pixels and stores the result too.
pub async fn handle(dir: &Path, path: &str, query: Option<&str>) -> Response<Vec<u8>> {
    let Some(url) = original_url(path) else { return status(StatusCode::BAD_REQUEST) };
    let Some(size) = query.and_then(|q| q.strip_prefix("size=")).and_then(|s| s.parse().ok()).filter(|s| *s > 0) else {
        return serve(dir, &url, None).await;
    };
    let key = cache_key(&format!("{url}#size={size}"));
    if let Some(response) = read_cached(dir, &key) {
        return response;
    }
    let response = serve(dir, &url, None).await;
    let _permit = SHRINKING.acquire().await;
    let dir = dir.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || match shrink(response.body(), size) {
        Some((ext, small)) => {
            if let Err(error) = store(&dir, &key, ext, &small) {
                eprintln!("[image-cache] write failed for {key}: {error}");
            }
            respond(StatusCode::OK, mime_for(ext), small)
        }
        None => response,
    })
    .await
    .unwrap_or_else(|_| status(StatusCode::INTERNAL_SERVER_ERROR))
}

/// Scales a picture so its short side is `size` pixels. WebKitGTK shrinks images without
/// smoothing, so a 256px icon drawn at 48px has jagged edges. None leaves the original as
/// it is: already small enough, not decodable, or a GIF, WebP or PNG that may be animated.
/// Returns the file extension and the encoded picture.
fn shrink(bytes: &[u8], size: u32) -> Option<(&'static str, Vec<u8>)> {
    let format = image::guess_format(bytes).ok()?;
    if !matches!(format, ImageFormat::Png | ImageFormat::Jpeg | ImageFormat::Ico) {
        return None;
    }
    if format == ImageFormat::Png && PngDecoder::new(Cursor::new(bytes)).ok()?.is_apng().unwrap_or(false) {
        return None;
    }
    let (width, height) = ImageReader::with_format(Cursor::new(bytes), format).into_dimensions().ok()?;
    let short = width.min(height);
    if short <= size {
        return None;
    }
    let scale = |side: u32| (f64::from(side) * f64::from(size) / f64::from(short)).round() as u32;
    let picture = image::load_from_memory_with_format(bytes, format).ok()?;
    let mut encoded = Vec::new();
    if format == ImageFormat::Jpeg {
        // Not the generic `resize`: that compiles into this crate, unoptimised in dev builds.
        let small = DynamicImage::from(picture.into_rgb8()).resize_exact(scale(width), scale(height), FilterType::CatmullRom);
        small.write_with_encoder(JpegEncoder::new_with_quality(&mut encoded, 90)).ok()?;
        return Some(("jpg", encoded));
    }
    let mut picture = picture.into_rgba32f();
    // Weight colours by alpha, or the hidden colour of transparent pixels bleeds into the edges.
    for Rgba([r, g, b, a]) in picture.pixels_mut() {
        (*r, *g, *b) = (*r * *a, *g * *a, *b * *a);
    }
    let mut small = resize(&picture, scale(width), scale(height), FilterType::CatmullRom);
    for Rgba([r, g, b, a]) in small.pixels_mut().filter(|p| p.0[3] > 0.0) {
        (*r, *g, *b) = (*r / *a, *g / *a, *b / *a);
    }
    DynamicImage::from(small).into_rgba8().write_to(&mut Cursor::new(&mut encoded), ImageFormat::Png).ok()?;
    Some(("png", encoded))
}

/// Serves `url` from the disk cache, fetching once on a miss. `user_agent` names the
/// client for hosts that refuse anonymous requests (companion wiki pictures).
pub async fn serve(dir: &Path, url: &str, user_agent: Option<&str>) -> Response<Vec<u8>> {
    let key = cache_key(url);

    if let Some(response) = read_cached(dir, &key) {
        return response;
    }

    let mut request = CLIENT.get(url);
    if let Some(agent) = user_agent {
        request = request.header(header::USER_AGENT, agent);
    }
    let response = match request.send().await {
        Ok(response) if response.status().is_success() => response,
        _ => return status(StatusCode::NOT_FOUND),
    };
    let content_type = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();
    let Ok(bytes) = response.bytes().await else { return status(StatusCode::NOT_FOUND) };
    if let Some(ext) = extension_for(&content_type) {
        if let Err(error) = store(dir, &key, ext, &bytes) {
            eprintln!("[image-cache] write failed for {url}: {error}");
        }
    }
    respond(StatusCode::OK, &content_type, bytes.to_vec())
}

const ICON_SIZE: u32 = 128;

/// A picture cut to a square, or a circle, as a PNG file any notification service can draw.
pub async fn toast_icon(dir: &Path, url: &str, circle: bool) -> Option<PathBuf> {
    let key = cache_key(&format!("{url}#{}", if circle { "round" } else { "square" }));
    if let Some(file) = find_cached(dir, &key) {
        return Some(file);
    }
    let picture = match url.strip_prefix("local:") {
        // The user's own game art. People's pictures come from the server and never name a file here.
        Some(path) if !circle => tokio::fs::read(path).await.ok()?,
        _ => {
            let url = url::Url::parse(url).ok().filter(|u| u.scheme() == "https")?;
            serve(dir, url.as_str(), None).await.into_body()
        }
    };
    let dir = dir.to_path_buf();
    tauri::async_runtime::spawn_blocking(move || {
        store(&dir, &key, "png", &icon(&picture, circle)?).ok()?;
        find_cached(&dir, &key)
    })
    .await
    .ok()?
}

fn icon(bytes: &[u8], circle: bool) -> Option<Vec<u8>> {
    let mut icon = image::load_from_memory(bytes).ok()?.resize_to_fill(ICON_SIZE, ICON_SIZE, FilterType::CatmullRom).into_rgba8();
    let radius = ICON_SIZE as f32 / 2.0;
    for (x, y, pixel) in icon.enumerate_pixels_mut().filter(|_| circle) {
        let from_center = (x as f32 + 0.5 - radius).hypot(y as f32 + 0.5 - radius);
        pixel.0[3] = (f32::from(pixel.0[3]) * (radius - from_center + 0.5).clamp(0.0, 1.0)) as u8;
    }
    let mut encoded = Vec::new();
    icon.write_to(&mut Cursor::new(&mut encoded), ImageFormat::Png).ok()?;
    Some(encoded)
}

/// Files to delete so the cache fits `max_bytes`, least recently used first.
fn files_to_evict(mut files: Vec<(PathBuf, u64, SystemTime)>, max_bytes: u64) -> Vec<PathBuf> {
    let mut total: u64 = files.iter().map(|(_, size, _)| size).sum();
    files.sort_by_key(|(_, _, used)| *used);
    let mut evict = Vec::new();
    for (path, size, _) in files {
        if total <= max_bytes {
            break;
        }
        evict.push(path);
        total -= size;
    }
    evict
}

/// Startup sweep: keeps the cache under 1 GB, dropping the least recently used.
pub fn prune(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let files = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let meta = entry.metadata().ok().filter(|m| m.is_file())?;
            Some((entry.path(), meta.len(), meta.modified().ok()?))
        })
        .collect();
    for file in files_to_evict(files, MAX_CACHE_BYTES) {
        let _ = std::fs::remove_file(file);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn original_url_accepts_only_encoded_http_urls() {
        assert_eq!(original_url("/https%3A%2F%2Fcdn.example%2Fa.png%3Fx%3D1").as_deref(), Some("https://cdn.example/a.png?x=1"));
        assert_eq!(original_url("/HTTP%3A%2F%2Fexample.com%2F").as_deref(), Some("HTTP://example.com/"));
        assert_eq!(original_url("/file%3A%2F%2F%2FC%3A%2Fx.png"), None);
        assert_eq!(original_url("/not-a-url"), None);
    }

    #[test]
    fn cache_key_matches_electron() {
        // createHash("sha256").update("https://example.com/a.png").digest("hex")
        assert_eq!(cache_key("https://example.com/a.png"), "494a30704d4f32ac0b81739d18a66d3638d440cbc6f5669f6af66f840edee5ab");
    }

    #[test]
    fn an_empty_cached_file_is_a_miss() {
        let dir = std::env::temp_dir().join(format!("image-cache-{}", uuid::Uuid::new_v4()));
        store(&dir, "key", "jpg", b"").unwrap();
        assert!(find_cached(&dir, "key").is_none());
        store(&dir, "key", "jpg", b"picture").unwrap();
        assert!(find_cached(&dir, "key").is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn extension_ignores_parameters_and_rejects_non_images() {
        assert_eq!(extension_for("image/JPEG; charset=binary"), Some("jpg"));
        assert_eq!(extension_for("video/mp4"), None);
        assert_eq!(mime_for("jpg"), "image/jpeg");
    }

    #[test]
    fn shrink_smooths_large_icons_without_dark_edges() {
        // White square on transparent black: smoothed edge pixels must stay white.
        let icon = image::RgbaImage::from_fn(256, 256, |x, _| if x < 100 { Rgba([255; 4]) } else { Rgba([0; 4]) });
        let mut ico = Vec::new();
        icon.write_to(&mut Cursor::new(&mut ico), ImageFormat::Ico).unwrap();
        let small = image::load_from_memory(&shrink(&ico, 48).unwrap().1).unwrap().into_rgba8();
        assert_eq!(small.dimensions(), (48, 48));
        let edge: Vec<_> = small.pixels().filter(|p| p.0[3] > 8 && p.0[3] < 247).collect();
        assert!(!edge.is_empty() && edge.iter().all(|p| p.0[0] > 250));

        assert!(shrink(&ico, 256).is_none());
        assert!(shrink(b"not an image", 48).is_none());
    }

    #[test]
    fn sized_heroes_stay_jpeg_and_are_served_from_disk() {
        let mut hero = Vec::new();
        image::RgbImage::new(384, 124).write_to(&mut Cursor::new(&mut hero), ImageFormat::Jpeg).unwrap();
        let dir = std::env::temp_dir().join(format!("chimaera-image-cache-{}", uuid::Uuid::new_v4()));
        let url = "https://cdn.example/hero.jpg";
        store(&dir, &cache_key(url), "jpg", &hero).unwrap();

        let ask = || tauri::async_runtime::block_on(handle(&dir, "/https%3A%2F%2Fcdn.example%2Fhero.jpg", Some("size=62")));
        let first = ask();
        assert_eq!(first.headers()[header::CONTENT_TYPE], "image/jpeg");
        let small = image::load_from_memory(first.body()).unwrap();
        assert_eq!((small.width(), small.height()), (192, 62));

        // The original is gone, so the second answer can only come from the stored copy.
        std::fs::remove_file(dir.join(format!("{}.jpg", cache_key(url)))).unwrap();
        assert_eq!(ask().body(), first.body());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn toast_icons_are_square_and_circles_have_clear_corners() {
        let mut photo = Vec::new();
        image::RgbImage::from_pixel(300, 200, image::Rgb([255; 3])).write_to(&mut Cursor::new(&mut photo), ImageFormat::Jpeg).unwrap();
        let icon = image::load_from_memory(&super::icon(&photo, true).unwrap()).unwrap().into_rgba8();
        assert_eq!(icon.dimensions(), (ICON_SIZE, ICON_SIZE));
        assert_eq!(icon.get_pixel(0, 0).0[3], 0);
        assert_eq!(icon.get_pixel(64, 64).0[3], 255);
        let square = image::load_from_memory(&super::icon(&photo, false).unwrap()).unwrap().into_rgba8();
        assert_eq!(square.get_pixel(0, 0).0[3], 255);
        assert!(super::icon(b"not an image", true).is_none());
    }

    #[test]
    fn evicts_least_recently_used_until_under_cap() {
        let at = |s| SystemTime::UNIX_EPOCH + Duration::from_secs(s);
        let files = vec![
            (PathBuf::from("new"), 40, at(3)),
            (PathBuf::from("old"), 40, at(1)),
            (PathBuf::from("mid"), 40, at(2)),
        ];
        assert_eq!(files_to_evict(files, 80), vec![PathBuf::from("old")]);
    }
}
