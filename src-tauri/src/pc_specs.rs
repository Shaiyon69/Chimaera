//! "Playable on your PC": this computer's hardware against the system requirements on Steam.
//!
//! Steam publishes no frame rates for desktop PCs, so this compares specs and promises no FPS.
//! Scores are rough PassMark-style numbers; only their order matters.

use std::collections::HashMap;
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{json, Value};
use tokio::sync::OnceCell;
use tokio::task::JoinSet;

use crate::library::{decode_entities, now_ms};
use crate::prices;
use crate::store::Store;

const DETAILS_URL: &str = "https://store.steampowered.com/api/appdetails";
const CACHE: &str = "gameRequirements";
const TTL_MS: u64 = 30 * 24 * 60 * 60 * 1000;
/// Steam answers about 200 of these in 5 minutes, then refuses; the cache keeps later visits cheap.
const PARALLEL: usize = 16;
/// "16 GB" machines report less, because the firmware and the iGPU keep some.
const RAM_TOLERANCE: f64 = 0.85;
/// CPU scores are per generation and tier, so near misses pass.
const CPU_TOLERANCE: f64 = 0.8;

// shortcut: hand-kept table, add new cards here when they launch; an unlisted card in the PC skips the GPU check.
const NVIDIA: &[(&str, u32)] = &[
    ("8600", 2), ("8800", 6), ("9600", 6), ("9800", 7), ("210", 2), ("250", 6), ("260", 11), ("275", 12), ("280", 13), ("285", 14),
    ("450", 16), ("460", 22), ("465", 26), ("470", 33), ("480", 42), ("550", 17), ("560", 28), ("570", 40), ("580", 48), ("590", 50),
    ("610", 3), ("620", 4), ("630", 7), ("640", 12), ("650", 18), ("660", 40), ("670", 53), ("680", 55), ("690", 56),
    ("710", 6), ("720", 6), ("730", 8), ("740", 15), ("750", 33), ("760", 47), ("770", 60), ("780", 80),
    ("950", 53), ("960", 60), ("970", 96), ("980", 112), ("980ti", 138),
    ("1030", 26), ("1050", 50), ("1050ti", 64), ("1060", 100), ("1070", 135), ("1070ti", 146), ("1080", 154), ("1080ti", 185),
    ("1630", 48), ("1650", 78), ("1650super", 100), ("1660", 117), ("1660super", 127), ("1660ti", 128),
    ("2050", 85), ("2060", 141), ("2060super", 163), ("2070", 161), ("2070super", 181), ("2080", 187), ("2080super", 195), ("2080ti", 217),
    ("3050", 128), ("3060", 170), ("3060ti", 203), ("3070", 224), ("3070ti", 234), ("3080", 251), ("3080ti", 269), ("3090", 266), ("3090ti", 295),
    ("4050", 145), ("4060", 196), ("4060ti", 225), ("4070", 269), ("4070super", 300), ("4070ti", 316), ("4070tisuper", 321),
    ("4080", 345), ("4080super", 345), ("4090", 384),
    ("5050", 170), ("5060", 207), ("5060ti", 225), ("5070", 288), ("5070ti", 325), ("5080", 363), ("5090", 395),
];
const RADEON_RX: &[(&str, u32)] = &[
    ("460", 41), ("470", 76), ("480", 85), ("550", 27), ("560", 37), ("570", 70), ("580", 89), ("590", 93),
    ("5500", 90), ("5600", 138), ("5700", 147), ("5700xt", 169), ("6400", 75), ("6500", 98), ("6600", 150), ("6600xt", 164), ("6650", 175),
    ("6700", 172), ("6700xt", 198), ("6750", 207), ("6800", 223), ("6800xt", 250), ("6900", 267), ("6950", 283),
    ("7600", 175), ("7600xt", 180), ("7650", 180), ("7700", 211), ("7800", 235), ("7900", 280), ("7900gre", 265), ("7900xt", 289), ("7900xtx", 310),
    ("9050", 140), ("9060", 185), ("9060xt", 205), ("9070", 265), ("9070gre", 245), ("9070xt", 276),
];
const RADEON_R: &[(&str, u32)] = &[
    ("240", 8), ("250", 11), ("260", 28), ("265", 36), ("270", 45), ("280", 52), ("285", 55), ("290", 75), ("290x", 83),
    ("360", 30), ("370", 42), ("380", 57), ("390", 86), ("390x", 90),
];
/// "HD" is both Radeon and Intel; the numbers do not clash.
const HD: &[(&str, u32)] = &[
    ("2600", 2), ("3650", 2), ("3850", 5), ("3870", 5), ("4650", 3), ("4670", 4), ("4850", 8), ("4870", 9), ("5450", 2), ("5570", 6), ("5670", 9),
    ("5750", 13), ("5770", 15), ("5850", 24), ("5870", 28), ("6450", 3), ("6570", 7), ("6670", 9), ("6750", 12), ("6770", 15), ("6850", 24),
    ("6870", 27), ("6950", 35), ("6970", 38), ("7750", 16), ("7770", 21), ("7790", 30), ("7850", 37), ("7870", 44), ("7950", 46), ("7970", 52),
    ("2000", 2), ("2500", 3), ("3000", 3), ("4000", 4), ("4400", 5), ("4600", 6), ("5000", 6), ("5500", 6), ("500", 4), ("505", 4), ("510", 6),
    ("515", 7), ("520", 8), ("530", 9), ("600", 4), ("605", 5), ("610", 6), ("615", 8), ("620", 9), ("630", 12), ("730", 12), ("750", 15), ("770", 16),
];
const ARC: &[(&str, u32)] = &[("310", 55), ("350", 45), ("370", 60), ("380", 62), ("530", 95), ("550", 105), ("570", 115), ("580", 125), ("730", 115), ("750", 130), ("770", 140)];
const ARC_B: &[(&str, u32)] = &[("570", 150), ("580", 165)];
const VEGA: &[(&str, u32)] = &[("3", 9), ("5", 12), ("6", 13), ("7", 15), ("8", 17), ("10", 19), ("11", 21), ("56", 130), ("64", 145)];
/// Radeon graphics inside Ryzen chips: 680M, 780M...
const RADEON_M: &[(&str, u32)] = &[("610", 12), ("660", 28), ("680", 40), ("740", 28), ("760", 45), ("780", 55), ("840", 35), ("860", 52), ("880", 65), ("890", 70)];
const NAMED: &[(&str, u32)] = &[("iris xe", 27), ("iris plus", 20), ("custom gpu 0405", 45), ("vangogh", 45), ("radeon vii", 170), ("r9 fury", 95)];

/// Core i5 by generation (1 to 14) and Ryzen 5 by its first digit (1 to 9).
const CORE_I5: [f64; 14] = [2600., 3900., 4600., 5000., 5200., 6000., 6400., 9300., 10000., 12500., 16500., 19500., 25000., 25500.];
const RYZEN_5: [f64; 9] = [12300., 13200., 17700., 16500., 21500., 21000., 27000., 25000., 30000.];

macro_rules! regex {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).unwrap());
    };
}
regex!(RX_RE, r"rx[\s-]*(\d{3,4})[\s-]*(xtx|xt|gre)?");
regex!(R_RE, r"\br[579][\s-]*(?:m)?(\d{3})(x)?");
regex!(HD_RE, r"hd\s*(?:graphics)?\s*(\d{3,4})");
regex!(ARC_RE, r"\barc\s*(?:pro\s*)?([ab])(\d{3})");
regex!(VEGA_RE, r"vega\s*(\d{1,2})\b");
regex!(RADEON_M_RE, r"radeon\s*(?:graphics\s*)?(\d{3})m\b");
regex!(GEFORCE_RE, r"\b(?:rtx|gtx|gts|gt|geforce)[\s-]*(\d{3,4})[\s-]*(ti super|ti|super)?(m\b)?");
regex!(BARE_NVIDIA_RE, r"\b(\d{3,4})[\s-]*(ti super|ti|super)?\b");
regex!(SIZE_RE, r"(\d+(?:[.,]\d+)?)\s*(gb|mb)");
regex!(INTEL_RE, r"\bi([3579])[\s-]*(\d{3,5})(\w*)");
regex!(ULTRA_RE, r"\bultra\s*([579])\b");
regex!(RYZEN_RE, r"(?:ryzen\s*(?:ai\s*)?r?|\br)\s*([3579])[\s-]*(?:pro\s*)?(\d)\d{3}(\w*)");
regex!(FX_RE, r"\bfx[\s-]*(\d)\d{3}");
regex!(FIELD_RE, r"(?s)<strong>\s*(Processor|Memory|Graphics|Video Card|Video)\s*:?\s*</strong>(.*?)(?:<br|</li|</ul|$)");
regex!(TAG_RE, r"<[^>]*>");

fn plain(text: &str) -> String {
    text.to_lowercase().replace(['®', '™'], " ").replace("(r)", " ").replace("(tm)", " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn score_of(table: &[(&str, u32)], number: &str, suffix: &str) -> Option<f64> {
    let full = format!("{number}{}", suffix.replace(' ', ""));
    let find = |name: &str| table.iter().find(|(n, _)| *n == name).map(|(_, score)| f64::from(*score));
    find(&full).or_else(|| find(number))
}

/// Every graphics card named in the text, as scores.
fn gpu_scores(text: &str) -> Vec<f64> {
    let text = plain(text);
    let mut out: Vec<f64> = NAMED.iter().filter(|(name, _)| text.contains(name)).map(|(_, s)| f64::from(*s)).collect();
    for (re, table) in [(&*RX_RE, RADEON_RX), (&*R_RE, RADEON_R), (&*HD_RE, HD), (&*VEGA_RE, VEGA), (&*RADEON_M_RE, RADEON_M)] {
        out.extend(re.captures_iter(&text).filter_map(|c| score_of(table, &c[1], c.get(2).map_or("", |m| m.as_str()))));
    }
    out.extend(ARC_RE.captures_iter(&text).filter_map(|c| score_of(if &c[1] == "b" { ARC_B } else { ARC }, &c[2], "")));
    out.extend(GEFORCE_RE.captures_iter(&text).filter_map(|c| {
        let mobile = if c.get(3).is_some() { 0.65 } else { 1.0 };
        Some(score_of(NVIDIA, &c[1], c.get(2).map_or("", |m| m.as_str()))? * mobile)
    }));
    // "Nvidia 2060 Super", "GTX 970 / 1060": the prefix is left out.
    if out.is_empty() && text.contains("nvidia") {
        out.extend(BARE_NVIDIA_RE.captures_iter(&text).filter(|c| c[1].parse::<u32>().is_ok_and(|n| n >= 900)).filter_map(|c| score_of(NVIDIA, &c[1], c.get(2).map_or("", |m| m.as_str()))));
    }
    out
}

fn cpu_scores(text: &str) -> Vec<f64> {
    let text = plain(text);
    let tier = |digit: &str, r3: f64, r7: f64, r9: f64| match digit { "3" => r3, "7" => r7, "9" => r9, _ => 1.0 };
    // Low-power laptop chips: i5-8250U, Ryzen 5 5500U.
    let power = |suffix: &str| if suffix.starts_with('u') { 0.6 } else { 1.0 };
    let mut out: Vec<f64> = INTEL_RE
        .captures_iter(&text)
        .filter_map(|c| {
            // Laptop chips from the 10th generation on have four digits too: i7-1165G7.
            let generation: usize = match c[2].len() { 3 => 1, 4 if matches!(&c[2][..2], "10" | "11" | "12" | "13" | "14") => c[2][..2].parse().ok()?, 4 => c[2][..1].parse().ok()?, _ => c[2][..2].parse().ok()? };
            Some(CORE_I5[generation.clamp(1, CORE_I5.len()) - 1] * tier(&c[1], 0.65, 1.4, 1.9) * power(&c[3]))
        })
        .collect();
    out.extend(RYZEN_RE.captures_iter(&text).filter_map(|c| {
        let series: usize = c[2].parse().ok()?;
        Some(RYZEN_5[series.clamp(1, RYZEN_5.len()) - 1] * tier(&c[1], 0.7, 1.35, 2.0) * power(&c[3]))
    }));
    out.extend(FX_RE.captures_iter(&text).map(|c| match &c[1] { "4" => 3000.0, "6" => 4200.0, "8" => 6000.0, _ => 6800.0 }));
    out.extend(ULTRA_RE.captures_iter(&text).map(|c| 30000.0 * tier(&c[1], 1.0, 1.2, 1.4)));
    out
}

fn size_gb(text: &str) -> Option<f64> {
    let text = plain(text);
    let c = SIZE_RE.captures(&text)?;
    let amount: f64 = c[1].replace(',', ".").parse().ok()?;
    Some(if &c[2] == "mb" { amount / 1024.0 } else { amount })
}

/// What a card with this much video memory is usually worth, for games that name no card.
fn vram_score(gb: f64) -> f64 {
    match gb {
        g if g <= 1.0 => 4.0,
        g if g <= 2.0 => 20.0,
        g if g <= 4.0 => 50.0,
        g if g <= 6.0 => 90.0,
        g if g <= 8.0 => 120.0,
        _ => 180.0,
    }
}

/// Cards and chips in one line are alternatives ("GTX 1060 or RX 580"), so the weakest is the bar.
fn weakest(scores: Vec<f64>) -> Option<f64> {
    scores.into_iter().reduce(f64::min)
}

#[derive(Debug, Clone, Default)]
pub struct Specs {
    gpu: Option<String>,
    cpu: Option<String>,
    ram_gb: f64,
    gpu_score: Option<f64>,
    cpu_score: Option<f64>,
}

impl Specs {
    fn new(gpus: &[String], cpu: &str, ram_gb: f64) -> Self {
        // The strongest card runs the game. Laptop cards share a desktop card's name but not its speed.
        let scored = gpus.iter().map(|name| {
            let low = name.to_lowercase();
            let factor = if ["laptop", "max-q", "mobile"].iter().any(|k| low.contains(k)) { 0.8 } else { 1.0 };
            (name, weakest(gpu_scores(name)).map(|s| s * factor))
        });
        let best = scored.max_by(|a, b| a.1.unwrap_or(0.0).total_cmp(&b.1.unwrap_or(0.0)));
        Specs {
            gpu: best.as_ref().map(|(name, _)| name.to_string()),
            cpu: Some(cpu.trim().to_string()).filter(|c| !c.is_empty()),
            ram_gb,
            gpu_score: best.and_then(|(_, score)| score),
            cpu_score: weakest(cpu_scores(cpu)),
        }
    }

    pub fn summary(&self) -> Value {
        json!({ "gpu": self.gpu, "cpu": self.cpu, "ramGb": self.ram_gb.round() })
    }

    /// Whether this PC reaches one requirements list. Lists without a readable line count as not known, so false.
    fn meets(&self, needs: &Value) -> bool {
        let field = |name: &str| needs[name].as_str().unwrap_or_default();
        let ram = size_gb(field("ram"));
        let cpu = weakest(cpu_scores(field("cpu")));
        let gpu = weakest(gpu_scores(field("gpu"))).or_else(|| size_gb(field("gpu")).map(vram_score));
        if ram.is_none() && cpu.is_none() && gpu.is_none() {
            return false;
        }
        let reaches = |have: Option<f64>, need: Option<f64>, tolerance: f64| have.zip(need).is_none_or(|(have, need)| have >= need * tolerance);
        reaches(Some(self.ram_gb), ram, RAM_TOLERANCE) && reaches(self.cpu_score, cpu, CPU_TOLERANCE) && reaches(self.gpu_score, gpu, 1.0)
    }

    /// `level` is "minimum" or "recommended"; a game without a recommended list is held to its minimum.
    pub fn runs(&self, requirements: &Value, level: &str) -> bool {
        let minimum = self.meets(&requirements["minimum"]);
        if level == "recommended" && requirements["recommended"].is_object() {
            return self.meets(&requirements["recommended"]);
        }
        minimum
    }
}

/// `amdgpu.ids` (libdrm): "7590,	C0,	AMD Radeon RX 9060 XT".
#[cfg(any(target_os = "linux", test))]
fn amd_name(ids: &str, device: &str, revision: &str) -> Option<String> {
    ids.lines().find_map(|line| {
        let mut parts = line.splitn(3, ',').map(str::trim);
        (parts.next()?.eq_ignore_ascii_case(device) && parts.next()?.eq_ignore_ascii_case(revision)).then(|| parts.next().map(str::to_string)).flatten()
    })
}

#[cfg(target_os = "linux")]
fn linux_gpus() -> Vec<String> {
    let read = |path: std::path::PathBuf| std::fs::read_to_string(path).map(|s| s.trim().trim_start_matches("0x").to_string()).unwrap_or_default();
    let dirs = |path: &str| std::fs::read_dir(path).into_iter().flatten().flatten().map(|e| e.path());
    let mut names: Vec<String> = dirs("/proc/driver/nvidia/gpus")
        .filter_map(|gpu| read(gpu.join("information")).lines().find_map(|l| l.strip_prefix("Model:").map(|m| m.trim().to_string())))
        .collect();
    let ids = std::fs::read_to_string("/usr/share/libdrm/amdgpu.ids").unwrap_or_default();
    for card in dirs("/sys/class/drm").filter(|p| p.join("device/revision").exists() && !p.file_name().is_some_and(|n| n.to_string_lossy().contains('-') || n.to_string_lossy().starts_with("render"))) {
        if read(card.join("device/vendor")) == "1002" {
            names.extend(amd_name(&ids, &read(card.join("device/device")), &read(card.join("device/revision"))));
        }
    }
    if names.is_empty() {
        // Intel, and anything else the files above do not name.
        let lspci = std::process::Command::new("lspci").output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
        names.extend(lspci.lines().filter(|l| ["VGA", "3D controller", "Display"].iter().any(|k| l.contains(k))).filter_map(|l| Some(l.split_once(": ")?.1.to_string())));
    }
    names
}

/// This computer's hardware, read once.
pub async fn detect() -> &'static Specs {
    static SPECS: OnceCell<Specs> = OnceCell::const_new();
    SPECS
        .get_or_init(|| async {
            #[cfg(target_os = "linux")]
            let gpus = tauri::async_runtime::spawn_blocking(linux_gpus).await.unwrap_or_default();
            #[cfg(not(target_os = "linux"))]
            let gpus = crate::optiscaler::gpu_names().await.to_vec();
            let mut system = sysinfo::System::new();
            system.refresh_memory();
            system.refresh_cpu_all();
            let cpu = system.cpus().first().map(|c| c.brand().to_string()).unwrap_or_default();
            Specs::new(&gpus, &cpu, system.total_memory() as f64 / 1024f64.powi(3))
        })
        .await
}

/// One requirements list as its processor, memory and graphics lines; null when there is none.
fn parse_list(html: &Value) -> Value {
    let Some(html) = html.as_str() else { return Value::Null };
    let mut fields: HashMap<&str, String> = HashMap::new();
    for c in FIELD_RE.captures_iter(html) {
        let name = match &c[1] { "Processor" => "cpu", "Memory" => "ram", _ => "gpu" };
        fields.entry(name).or_insert_with(|| decode_entities(TAG_RE.replace_all(&c[2], " ").trim()));
    }
    if fields.is_empty() { Value::Null } else { json!(fields) }
}

fn parse_requirements(payload: &Value, id: &str) -> Value {
    let lists = &payload[id]["data"]["pc_requirements"];
    json!({ "minimum": parse_list(&lists["minimum"]), "recommended": parse_list(&lists["recommended"]) })
}

async fn fetch(id: &str) -> Result<Value, String> {
    let response = prices::client().get(DETAILS_URL).query(&[("appids", id), ("filters", "basic"), ("l", "english")]).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("steam requirements: http {}", response.status().as_u16()));
    }
    let payload: Value = response.json().await.map_err(|e| e.to_string())?;
    // Refused requests can also answer a plain `null`.
    if !payload[id].is_object() {
        return Err("steam requirements: no answer for the game".into());
    }
    Ok(parse_requirements(&payload, id))
}

/// Requirements by app id, cached for 30 days. Ids Steam did not answer for are left out.
pub async fn requirements(store: &Store, ids: &[String]) -> Result<HashMap<String, Value>, String> {
    let now = now_ms();
    let mut out = HashMap::new();
    let mut missing = Vec::new();
    for id in ids {
        let cached = store.get(CACHE, id)?;
        if cached["fetchedAt"].as_u64().is_some_and(|at| now.saturating_sub(at) < TTL_MS) {
            out.insert(id.clone(), cached);
        } else {
            missing.push(id.clone());
        }
    }
    let mut waiting = missing.into_iter();
    let mut tasks = JoinSet::new();
    let ask = |tasks: &mut JoinSet<_>, id: String| {
        tasks.spawn(async move { (fetch(&id).await, id) });
    };
    for id in waiting.by_ref().take(PARALLEL) {
        ask(&mut tasks, id);
    }
    let mut failed = false;
    while let Some(done) = tasks.join_next().await {
        match done.map_err(|e| e.to_string())? {
            (Ok(mut entry), id) => {
                entry["fetchedAt"] = json!(now);
                store.put(CACHE, &id, &entry)?;
                out.insert(id, entry);
            }
            (Err(error), id) => {
                eprintln!("[pc-specs] {id}: {error}");
                failed = true;
            }
        }
        // Over Steam's limit: asking for the rest only extends it.
        if !failed {
            if let Some(id) = waiting.next() {
                ask(&mut tasks, id);
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pc(gpu: &str, cpu: &str, ram: f64) -> Specs {
        Specs::new(&[gpu.to_string()], cpu, ram)
    }

    fn needs(cpu: &str, ram: &str, gpu: &str) -> Value {
        json!({ "minimum": { "cpu": cpu, "ram": ram, "gpu": gpu }, "recommended": null })
    }

    #[test]
    fn reads_the_card_names_stores_use() {
        let weakest_of = |text: &str| weakest(gpu_scores(text));
        assert_eq!(weakest_of("NVIDIA® GeForce® GTX 960 (3GB), Intel® Arc™ A380, or ATI Radeon™ RX 470"), Some(60.0));
        assert_eq!(weakest_of("NVIDIA GEFORCE GTX 1070 8 GB or AMD RADEON RX VEGA 56 8 GB"), Some(130.0));
        assert_eq!(weakest_of("Nvidia 2060 Super"), Some(163.0));
        assert_eq!(weakest_of("AMD RX 5700-XT"), Some(169.0));
        assert_eq!(weakest_of("AMD R7 260x"), Some(28.0));
        assert_eq!(weakest_of("Intel(R) UHD Graphics 630"), Some(12.0));
        assert_eq!(weakest_of("NVIDIA GeForce RTX 4070 Ti SUPER"), Some(321.0));
        assert_eq!(weakest_of("Intel Arc B580"), Some(165.0));
        assert_eq!(weakest_of("AMD Radeon 780M Graphics"), Some(55.0));
        assert_eq!(weakest_of("Runs at 1080p, shader model 3.0+"), None);
    }

    #[test]
    fn reads_the_cpu_names_stores_use() {
        let weakest_of = |text: &str| weakest(cpu_scores(text));
        assert_eq!(weakest_of("INTEL CORE I5-8400 or AMD RYZEN 3 3300X"), Some(9300.0));
        assert_eq!(weakest_of("AMD Ryzen 5 5600 6-Core Processor"), Some(21500.0));
        assert_eq!(weakest_of("Intel i7 8700K / AMD r5 3600").map(f64::round), Some(13020.0));
        assert_eq!(weakest_of("Core i5 750 or higher"), Some(2600.0));
        assert_eq!(weakest_of("11th Gen Intel(R) Core(TM) i5-1135G7 @ 2.40GHz"), Some(16500.0));
        assert_eq!(weakest_of("Intel Core i5-1340P"), Some(25000.0));
        assert_eq!(weakest_of("AMD FX™-9590"), Some(6800.0));
        assert_eq!(weakest_of("Dual core from Intel or AMD at 2.8 GHz"), None);
    }

    #[test]
    fn a_pc_runs_what_it_reaches() {
        let elden = needs("INTEL CORE I5-8400 or AMD RYZEN 3 3300X", "12 GB RAM", "NVIDIA GEFORCE GTX 1060 3 GB or AMD RADEON RX 580 4 GB");
        assert!(pc("AMD Radeon RX 9060 XT", "AMD Ryzen 5 5600 6-Core Processor", 15.5).runs(&elden, "minimum"));
        assert!(!pc("AMD Radeon RX 9060 XT", "AMD Ryzen 5 5600 6-Core Processor", 7.7).runs(&elden, "minimum"), "too little memory");
        assert!(!pc("Intel(R) UHD Graphics 630", "Intel(R) Core(TM) i5-8400 CPU @ 2.80GHz", 15.8).runs(&elden, "minimum"), "too weak a card");
        assert!(!pc("NVIDIA GeForce RTX 3060", "Intel(R) Core(TM) i5-2400 CPU", 16.0).runs(&elden, "minimum"), "too weak a processor");
        // A 16 GB machine never reports a full 16.
        assert!(pc("NVIDIA GeForce RTX 3060", "AMD Ryzen 5 5600", 15.5).runs(&needs("", "16 GB RAM", ""), "minimum"));
        // A card that is not in the table skips that check.
        assert!(pc("Matrox G200", "", 16.0).runs(&elden, "minimum"));
        // Games that name only video memory.
        assert!(pc("Intel(R) HD Graphics 4000", "", 8.0).runs(&needs("2 Ghz", "2 GB RAM", "256 mb video memory, shader model 3.0+"), "minimum"));
        assert!(!pc("Intel(R) HD Graphics 4000", "", 8.0).runs(&needs("", "", "4 GB VRAM"), "minimum"));
        assert!(!pc("NVIDIA GeForce RTX 3060", "", 16.0).runs(&json!({ "minimum": null, "recommended": null }), "minimum"), "nothing known");
    }

    #[test]
    fn recommended_uses_its_own_list_when_there_is_one() {
        let mut game = needs("", "8 GB RAM", "GTX 960");
        let mid = pc("NVIDIA GeForce GTX 1060", "", 16.0);
        assert!(mid.runs(&game, "recommended"), "only a minimum list");
        game["recommended"] = json!({ "ram": "16 GB RAM", "gpu": "RTX 3060" });
        assert!(mid.runs(&game, "minimum"));
        assert!(!mid.runs(&game, "recommended"));
    }

    #[test]
    fn the_strongest_card_counts_and_laptop_cards_are_slower() {
        let both = Specs::new(&["AMD Radeon(TM) Graphics".into(), "NVIDIA GeForce RTX 3060 Laptop GPU".into()], "", 16.0);
        assert_eq!(both.gpu.as_deref(), Some("NVIDIA GeForce RTX 3060 Laptop GPU"));
        assert_eq!(both.gpu_score, Some(136.0));
    }

    #[test]
    fn parses_steam_requirements() {
        let html = "<strong>Minimum:</strong><br><ul class=\"bb_ul\"><li><strong>OS:</strong> Windows 10<br></li><li><strong>Processor:</strong> Intel i5 &amp; up<br></li><li><strong>Memory:</strong> 8 GB RAM<br></li><li><strong>Graphics:</strong> GTX 960</li></ul>";
        // `recommended` is absent, and a game without any list sends [] instead of an object.
        let parsed = parse_requirements(&json!({ "1": { "data": { "pc_requirements": { "minimum": html } } } }), "1");
        assert_eq!(parsed, json!({ "minimum": { "cpu": "Intel i5 & up", "ram": "8 GB RAM", "gpu": "GTX 960" }, "recommended": null }));
        assert_eq!(parse_requirements(&json!({ "1": { "data": { "pc_requirements": [] } } }), "1")["minimum"], Value::Null);
    }

    #[test]
    fn names_amd_cards_by_device_and_revision() {
        let ids = "7590,\tC0,\tAMD Radeon RX 9060 XT\n7590,\tC7,\tAMD Radeon RX 9060\n";
        assert_eq!(amd_name(ids, "7590", "c7").as_deref(), Some("AMD Radeon RX 9060"));
        assert_eq!(amd_name(ids, "7590", "ff"), None);
    }
}
