//! FOMOD installers (`fomod/ModuleConfig.xml`): parsed for the option wizard in the renderer,
//! then only the chosen files are staged for the game's normal install rules.
//! Spec: ModConfig 5.0 (install steps, groups, plugins, condition flags, conditional installs).

use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, Debug)]
pub struct FileMap {
    source: String,
    destination: String,
    folder: bool,
    priority: i64,
}

/// A visibility or install condition. Only flag checks are evaluated; file and game version
/// checks count as met (an empty group is true).
// shortcut: fileDependency/gameDependency always pass; evaluate them if a mod depends on it.
#[derive(Serialize, Clone, Debug)]
#[serde(untagged)]
pub enum Cond {
    Flag { flag: String, value: String },
    Group { op: String, items: Vec<Cond> },
}

#[derive(Serialize, Clone, Debug)]
pub struct Plugin {
    name: String,
    description: String,
    /// Required, Recommended, Optional, NotUsable or CouldBeUsable.
    #[serde(rename = "type")]
    kind: String,
    flags: Vec<(String, String)>,
    #[serde(skip)]
    files: Vec<FileMap>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Group {
    name: String,
    /// SelectExactlyOne, SelectAtMostOne, SelectAtLeastOne, SelectAny or SelectAll.
    #[serde(rename = "type")]
    kind: String,
    plugins: Vec<Plugin>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Step {
    name: String,
    visible: Option<Cond>,
    groups: Vec<Group>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Config {
    name: String,
    steps: Vec<Step>,
    #[serde(skip)]
    required: Vec<FileMap>,
    #[serde(skip)]
    conditional: Vec<(Cond, Vec<FileMap>)>,
}

/// The folder holding `fomod/ModuleConfig.xml` (any case), at most two folders deep.
pub fn find(dir: &Path) -> Option<PathBuf> {
    fn walk(dir: &Path, depth: u8) -> Option<PathBuf> {
        let mut dirs: Vec<PathBuf> = std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
        dirs.sort();
        if dirs.iter().any(|d| d.file_name().is_some_and(|n| n.eq_ignore_ascii_case("fomod")) && child_ci(d, "ModuleConfig.xml").is_some()) {
            return Some(dir.to_path_buf());
        }
        if depth == 0 {
            return None;
        }
        dirs.iter().find_map(|d| walk(d, depth - 1))
    }
    walk(dir, 2)
}

fn child_ci(dir: &Path, name: &str) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case(name)))
}

/// FOMOD files are often UTF-16 with a BOM; the XML declaration is dropped because it names that encoding.
fn decode(bytes: &[u8]) -> String {
    let text = match bytes {
        [0xFF, 0xFE, rest @ ..] => String::from_utf16_lossy(&rest.as_chunks::<2>().0.iter().map(|c| u16::from_le_bytes(*c)).collect::<Vec<_>>()),
        [0xFE, 0xFF, rest @ ..] => String::from_utf16_lossy(&rest.as_chunks::<2>().0.iter().map(|c| u16::from_be_bytes(*c)).collect::<Vec<_>>()),
        [0xEF, 0xBB, 0xBF, rest @ ..] => String::from_utf8_lossy(rest).into_owned(),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    };
    match (text.find("<?xml"), text.find("?>")) {
        (Some(start), Some(end)) if start < end => format!("{}{}", &text[..start], &text[end + 2..]),
        _ => text,
    }
}

type Node<'a, 'i> = roxmltree::Node<'a, 'i>;

fn kids<'a, 'i>(node: Node<'a, 'i>, tag: &'static str) -> impl Iterator<Item = Node<'a, 'i>> {
    node.children().filter(move |n| n.is_element() && n.tag_name().name().eq_ignore_ascii_case(tag))
}

fn kid<'a, 'i>(node: Node<'a, 'i>, tag: &'static str) -> Option<Node<'a, 'i>> {
    kids(node, tag).next()
}

fn attr(node: Node, name: &str) -> String {
    node.attributes().find(|a| a.name().eq_ignore_ascii_case(name)).map(|a| a.value().to_string()).unwrap_or_default()
}

fn files(node: Option<Node>) -> Vec<FileMap> {
    let Some(node) = node else { return Vec::new() };
    node.children()
        .filter(|n| n.is_element())
        .filter_map(|n| {
            let folder = match n.tag_name().name().to_ascii_lowercase().as_str() {
                "folder" => true,
                "file" => false,
                _ => return None,
            };
            Some(FileMap { source: attr(n, "source"), destination: attr(n, "destination"), folder, priority: attr(n, "priority").parse().unwrap_or(0) })
        })
        .collect()
}

/// `node` is a `visible` or `dependencies` element: an operator over its children.
fn cond(node: Node) -> Cond {
    let op = Some(attr(node, "operator")).filter(|o| !o.is_empty()).unwrap_or_else(|| "And".into());
    let items = node
        .children()
        .filter(|n| n.is_element())
        .map(|n| match n.tag_name().name().to_ascii_lowercase().as_str() {
            "flagdependency" => Cond::Flag { flag: attr(n, "flag"), value: attr(n, "value") },
            "dependencies" => cond(n),
            _ => Cond::Group { op: "And".into(), items: Vec::new() },
        })
        .collect();
    Cond::Group { op, items }
}

pub fn eval(cond: &Cond, flags: &HashMap<String, String>) -> bool {
    match cond {
        Cond::Flag { flag, value } => flags.get(flag).map_or("", String::as_str) == value,
        Cond::Group { items, .. } if items.is_empty() => true,
        Cond::Group { op, items } if op.eq_ignore_ascii_case("or") => items.iter().any(|c| eval(c, flags)),
        Cond::Group { items, .. } => items.iter().all(|c| eval(c, flags)),
    }
}

fn plugin(node: Node) -> Plugin {
    let descriptor = kid(node, "typeDescriptor");
    // shortcut: a dependencyType's patterns are ignored; its defaultType is used.
    let kind = descriptor.and_then(|d| kid(d, "type").or_else(|| kid(d, "dependencyType").and_then(|t| kid(t, "defaultType")))).map(|t| attr(t, "name")).unwrap_or_else(|| "Optional".into());
    Plugin {
        name: attr(node, "name").trim().to_string(),
        description: kid(node, "description").and_then(|d| d.text()).unwrap_or_default().trim().to_string(),
        kind,
        flags: kid(node, "conditionFlags").map(|c| kids(c, "flag").map(|f| (attr(f, "name"), f.text().unwrap_or_default().trim().to_string())).collect()).unwrap_or_default(),
        files: files(kid(node, "files")),
    }
}

pub fn parse_xml(text: &str) -> Result<Config, String> {
    let doc = roxmltree::Document::parse(text).map_err(|e| format!("Bad FOMOD config: {e}"))?;
    let root = doc.root_element();
    let steps = kid(root, "installSteps")
        .map(|s| {
            kids(s, "installStep")
                .map(|step| Step {
                    name: attr(step, "name"),
                    visible: kid(step, "visible").map(cond),
                    groups: kid(step, "optionalFileGroups")
                        .map(|g| {
                            kids(g, "group")
                                .map(|group| Group { name: attr(group, "name").trim().to_string(), kind: attr(group, "type"), plugins: kid(group, "plugins").map(|p| kids(p, "plugin").map(plugin).collect()).unwrap_or_default() })
                                .collect()
                        })
                        .unwrap_or_default(),
                })
                .collect()
        })
        .unwrap_or_default();
    let conditional = kid(root, "conditionalFileInstalls")
        .and_then(|c| kid(c, "patterns"))
        .map(|p| kids(p, "pattern").map(|pattern| (kid(pattern, "dependencies").map(cond).unwrap_or(Cond::Group { op: "And".into(), items: Vec::new() }), files(kid(pattern, "files")))).collect())
        .unwrap_or_default();
    Ok(Config { name: kid(root, "moduleName").and_then(|n| n.text()).unwrap_or_default().trim().to_string(), steps, required: files(kid(root, "requiredInstallFiles")), conditional })
}

pub fn parse(fomod_root: &Path) -> Result<Config, String> {
    let dir = child_ci(fomod_root, "fomod").ok_or("no fomod folder")?;
    let file = child_ci(&dir, "ModuleConfig.xml").ok_or("no ModuleConfig.xml")?;
    parse_xml(&decode(&std::fs::read(file).map_err(|e| e.to_string())?))
}

/// Picked plugin indexes per step, then per group: `choice[step][group] = [plugin, ...]`.
pub type Choice = Vec<Vec<Vec<usize>>>;

/// Every file to install for `choice`, lowest priority first so higher priorities overwrite.
pub fn chosen_files(config: &Config, choice: &Choice) -> Vec<FileMap> {
    let picked: Vec<&Plugin> = config
        .steps
        .iter()
        .zip(choice)
        .flat_map(|(step, groups)| step.groups.iter().zip(groups).flat_map(|(group, ids)| ids.iter().filter_map(|&i| group.plugins.get(i))))
        .collect();
    let mut flags = HashMap::new();
    for plugin in &picked {
        flags.extend(plugin.flags.iter().cloned());
    }
    let mut all: Vec<FileMap> = config.required.clone();
    all.extend(picked.iter().flat_map(|p| p.files.iter().cloned()));
    all.extend(config.conditional.iter().filter(|(c, _)| eval(c, &flags)).flat_map(|(_, f)| f.iter().cloned()));
    all.sort_by_key(|f| f.priority);
    all
}

/// A FOMOD path (backslashes, any case) as plain relative components; `None` if it escapes.
fn rel(path: &str) -> Option<PathBuf> {
    let path = PathBuf::from(path.replace('\\', "/").trim_matches('/'));
    path.components().all(|c| matches!(c, Component::Normal(_))).then_some(path)
}

/// `rel` under `root`, matching each name case-insensitively (FOMODs are written on Windows).
fn resolve(root: &Path, rel: &Path) -> Option<PathBuf> {
    rel.components().try_fold(root.to_path_buf(), |dir, c| {
        let exact = dir.join(c);
        if exact.exists() { Some(exact) } else { child_ci(&dir, c.as_os_str().to_str()?) }
    })
}

fn copy_tree(from: &Path, to: &Path) -> Result<(), String> {
    if from.is_dir() {
        std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
        for entry in std::fs::read_dir(from).map_err(|e| e.to_string())?.flatten() {
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        return Ok(());
    }
    if let Some(parent) = to.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::copy(from, to).map(|_| ()).map_err(|e| format!("{}: {e}", from.display()))
}

/// Copies the chosen files from the extracted mod into `stage`, laid out as the FOMOD says.
pub fn stage(fomod_root: &Path, config: &Config, choice: &Choice, stage: &Path) -> Result<(), String> {
    let files = chosen_files(config, choice);
    if files.is_empty() {
        return Err("The chosen options install no files".into());
    }
    std::fs::create_dir_all(stage).map_err(|e| e.to_string())?;
    for file in files {
        let bad = || format!("Bad path in the FOMOD: {} -> {}", file.source, file.destination);
        let source = rel(&file.source).ok_or_else(bad)?;
        let destination = rel(&file.destination).ok_or_else(bad)?;
        let from = resolve(fomod_root, &source).ok_or_else(|| format!("The FOMOD names a missing file: {}", file.source))?;
        // An empty file destination keeps the file's name at the top.
        let to = match (file.folder, destination.as_os_str().is_empty()) {
            (false, true) => stage.join(from.file_name().unwrap_or_default()),
            _ => stage.join(&destination),
        };
        copy_tree(&from, &to)?;
    }
    Ok(())
}

type Waiting = (Value, tokio::sync::oneshot::Sender<Option<Choice>>);
static PENDING: LazyLock<Mutex<HashMap<String, Waiting>>> = LazyLock::new(Default::default);

/// Shows the option wizard (`on-nexus-fomod`) and waits for `answer`; `None` if cancelled.
/// A FOMOD without option steps installs its required and conditional files at once.
pub async fn ask(app: &AppHandle, name: &str, config: &Config) -> Option<Choice> {
    if config.steps.iter().all(|s| s.groups.is_empty()) {
        return Some(Vec::new());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let request = json!({"id": id, "name": name, "config": config});
    let (send, receive) = tokio::sync::oneshot::channel();
    PENDING.lock().ok()?.insert(id, (request.clone(), send));
    let _ = app.emit("on-nexus-fomod", [request]);
    receive.await.ok().flatten()
}

/// Requests still waiting, for a window that started listening after they were sent
/// (an nxm link that started Chimaera, or a renderer reload).
pub fn pending() -> Value {
    Value::Array(PENDING.lock().map(|p| p.values().map(|(request, _)| request.clone()).collect()).unwrap_or_default())
}

/// The renderer's answer: a `Choice`, or null to cancel.
pub fn answer(id: &str, choice: &Value) {
    let Some((_, send)) = PENDING.lock().ok().and_then(|mut p| p.remove(id)) else { return };
    let _ = send.send(serde_json::from_value(choice.clone()).ok());
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML: &str = r#"<?xml version="1.0" encoding="UTF-16"?>
<config><moduleName>Map</moduleName>
<requiredInstallFiles><file source="Files\readme.txt" destination="docs\readme.txt"/></requiredInstallFiles>
<installSteps order="Explicit">
 <installStep name="Style"><optionalFileGroups><group name="Pick" type="SelectExactlyOne"><plugins>
  <plugin name="Compass"><description>Only compass</description><conditionFlags><flag name="style">compass</flag></conditionFlags>
   <files><folder source="Files\Compass" destination="" priority="0"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin>
  <plugin name="Custom"><description>Big</description><conditionFlags><flag name="style">custom</flag></conditionFlags>
   <typeDescriptor><dependencyType><defaultType name="Recommended"/><patterns/></dependencyType></typeDescriptor></plugin>
 </plugins></group></optionalFileGroups></installStep>
 <installStep name="Zoom"><visible><dependencies operator="And"><flagDependency flag="style" value="custom"/></dependencies></visible>
  <optionalFileGroups><group name="Zoom" type="SelectExactlyOne"><plugins>
   <plugin name="Big"><description/><files><folder source="files\custom\big" destination="" priority="0"/></files><typeDescriptor><type name="Optional"/></typeDescriptor></plugin>
  </plugins></group></optionalFileGroups></installStep>
</installSteps>
<conditionalFileInstalls><patterns><pattern><dependencies operator="Or"><flagDependency flag="style" value="custom"/></dependencies>
 <files><file source="Files\extra.ini" destination="engine\extra.ini" priority="1"/></files></pattern></patterns></conditionalFileInstalls>
</config>"#;

    fn utf16le(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    #[test]
    fn parses_utf16_config() {
        let config = parse_xml(&decode(&utf16le(XML))).unwrap();
        assert_eq!(config.name, "Map");
        assert_eq!(config.steps.len(), 2);
        assert_eq!(config.steps[0].groups[0].plugins[1].kind, "Recommended");
        assert_eq!(config.steps[0].groups[0].plugins[0].flags, [("style".to_string(), "compass".to_string())]);
        let shown = serde_json::to_value(&config).unwrap();
        assert_eq!(shown["steps"][1]["visible"], json!({"op": "And", "items": [{"op": "And", "items": [{"flag": "style", "value": "custom"}]}]}));
    }

    #[test]
    fn conditional_files_follow_flags() {
        let config = parse_xml(XML).unwrap();
        let sources = |choice: &Choice| chosen_files(&config, choice).into_iter().map(|f| f.source).collect::<Vec<_>>();
        assert_eq!(sources(&vec![vec![vec![0]], vec![vec![]]]), ["Files\\readme.txt", "Files\\Compass"]);
        assert_eq!(sources(&vec![vec![vec![1]], vec![vec![0]]]), ["Files\\readme.txt", "files\\custom\\big", "Files\\extra.ini"]);
    }

    #[test]
    fn stages_case_insensitively_and_refuses_escapes() {
        let dir = std::env::temp_dir().join(format!("fomod-test-{}", uuid::Uuid::new_v4()));
        let root = dir.join("x");
        std::fs::create_dir_all(root.join("Files/Custom/Big/archive/pc/mod")).unwrap();
        std::fs::write(root.join("Files/Custom/Big/archive/pc/mod/a.archive"), "a").unwrap();
        std::fs::write(root.join("Files/readme.txt"), "r").unwrap();
        std::fs::write(root.join("Files/extra.ini"), "e").unwrap();
        let config = parse_xml(XML).unwrap();
        let out = dir.join("stage");
        stage(&root, &config, &vec![vec![vec![1]], vec![vec![0]]], &out).unwrap();
        assert!(out.join("archive/pc/mod/a.archive").is_file());
        assert!(out.join("docs/readme.txt").is_file());
        assert!(out.join("engine/extra.ini").is_file());
        assert_eq!(rel("..\\..\\evil"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
