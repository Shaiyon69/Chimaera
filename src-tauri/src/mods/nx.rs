//! Reader for Sewer56's Nx archives (`NXUS`), the format the Nexus Mods app keeps downloads in.
//! Spec: https://nexus-mods.github.io/NexusMods.Archives.Nx/Specification/File-Header/
//! Packed fields are little-endian words, first-listed field in the high bits.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct NxEntry {
    /// The Nexus app stores files under their hash in hex, not their real path.
    pub path: String,
    pub hash: u64,
    pub size: u64,
    offset: u64,
    first_block: usize,
}

#[derive(Debug, Clone, Copy)]
struct Block {
    offset: u64,
    size: u32,
    compression: u8,
}

pub struct Nx {
    file: PathBuf,
    chunk: u64,
    blocks: Vec<Block>,
    /// Decompressed length of each block, from the files that use it (the format does not store it).
    block_len: Vec<u64>,
    pub entries: Vec<NxEntry>,
}

fn bits(word: u64, high: u32, width: u32) -> u64 {
    (word >> (high + 1 - width)) & ((1u64 << width) - 1)
}

fn u32_at(b: &[u8], at: usize) -> Result<u32, String> {
    b.get(at..at + 4).map(|s| u32::from_le_bytes(s.try_into().unwrap())).ok_or_else(|| "Nx: truncated header".into())
}

fn u64_at(b: &[u8], at: usize) -> Result<u64, String> {
    b.get(at..at + 8).map(|s| u64::from_le_bytes(s.try_into().unwrap())).ok_or_else(|| "Nx: truncated header".into())
}

impl Nx {
    pub fn open(path: &Path) -> Result<Self, String> {
        let mut file = File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
        let mut head = [0u8; 8];
        file.read_exact(&mut head).map_err(|e| e.to_string())?;
        if &head[..4] != b"NXUS" {
            return Err(format!("{}: not an Nx archive", path.display()));
        }
        let word = u64::from(u32::from_le_bytes(head[4..8].try_into().unwrap()));
        let version = bits(word, 31, 7);
        if version > 1 {
            return Err(format!("Nx version {version} is not supported"));
        }
        let chunk = 512u64 << bits(word, 24, 5);
        let header_len = 4096 * bits(word, 19, 16) as usize;
        let mut header = vec![0u8; header_len];
        file.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
        file.read_exact(&mut header).map_err(|e| format!("Nx header: {e}"))?;

        let toc = u64_at(&header, 8)?;
        let entry_len = match bits(toc, 63, 2) {
            0 => 20,
            1 => 24,
            v => return Err(format!("Nx table version {v} is not supported")),
        };
        let pool_len = bits(toc, 61, 24) as usize;
        let block_count = bits(toc, 37, 18) as usize;
        let file_count = bits(toc, 19, 20) as usize;

        let mut at = 16;
        let mut raw = Vec::with_capacity(file_count);
        for _ in 0..file_count {
            let hash = u64_at(&header, at)?;
            let (size, packed) = if entry_len == 20 { (u64::from(u32_at(&header, at + 8)?), u64_at(&header, at + 12)?) } else { (u64_at(&header, at + 8)?, u64_at(&header, at + 16)?) };
            raw.push((hash, size, bits(packed, 63, 26), bits(packed, 37, 20) as usize, bits(packed, 17, 18) as usize));
            at += entry_len;
        }
        let mut blocks = Vec::with_capacity(block_count);
        let mut offset = header_len as u64;
        for _ in 0..block_count {
            let word = u32_at(&header, at)?;
            let size = word >> 3;
            blocks.push(Block { offset, size, compression: (word & 7) as u8 });
            // Blocks are packed one after another, each starting on a 4096-byte boundary.
            offset += u64::from(size).div_ceil(4096) * 4096;
            at += 4;
        }
        let pool = header.get(at..at + pool_len).ok_or("Nx: truncated string pool")?;
        let pool = zstd::stream::decode_all(pool).map_err(|e| format!("Nx string pool: {e}"))?;
        let names: Vec<&str> = pool.split(|b| *b == 0).map(|s| std::str::from_utf8(s).unwrap_or("")).collect();

        let mut block_len = vec![0u64; block_count];
        let mut entries = Vec::with_capacity(file_count);
        for (hash, size, offset, name, first_block) in raw {
            let chunks = size.div_ceil(chunk).max(1) as usize;
            if first_block + chunks > block_count {
                return Err("Nx: file points past the last block".into());
            }
            if chunks == 1 {
                block_len[first_block] = block_len[first_block].max(offset + size);
            } else {
                for i in 0..chunks {
                    block_len[first_block + i] = chunk.min(size - i as u64 * chunk);
                }
            }
            let path = names.get(name).ok_or("Nx: path index out of range")?.to_string();
            entries.push(NxEntry { path, hash, size, offset, first_block });
        }
        Ok(Self { file: path.to_path_buf(), chunk, blocks, block_len, entries })
    }

    fn read_block(&self, file: &mut File, index: usize) -> Result<Vec<u8>, String> {
        let block = self.blocks[index];
        let mut raw = vec![0u8; block.size as usize];
        file.seek(SeekFrom::Start(block.offset)).map_err(|e| e.to_string())?;
        file.read_exact(&mut raw).map_err(|e| format!("Nx block {index}: {e}"))?;
        let len = self.block_len[index] as usize;
        match block.compression {
            0 => Ok(raw),
            1 => zstd::bulk::decompress(&raw, len).map_err(|e| format!("Nx block {index}: {e}")),
            // shortcut: no LZ4 decoder; none of the user's 57 archives use it. Add lz4_flex if one turns up.
            2 => Err("Nx: LZ4 blocks are not supported".into()),
            c => Err(format!("Nx: unknown compression {c}")),
        }
    }

    /// Writes the entries at the given indices to their paths, checking each file's hash.
    /// A block shared by several files is decompressed once.
    pub fn extract(&self, wanted: &[(usize, PathBuf)]) -> Result<(), String> {
        let mut file = File::open(&self.file).map_err(|e| e.to_string())?;
        let mut cache: HashMap<usize, Vec<u8>> = HashMap::new();
        let mut sorted: Vec<&(usize, PathBuf)> = wanted.iter().collect();
        sorted.sort_by_key(|(i, _)| self.entries[*i].first_block);
        for (index, dest) in sorted {
            let entry = &self.entries[*index];
            let chunks = entry.size.div_ceil(self.chunk).max(1) as usize;
            let data = if chunks == 1 {
                if !cache.contains_key(&entry.first_block) {
                    cache.clear();
                    cache.insert(entry.first_block, self.read_block(&mut file, entry.first_block)?);
                }
                let block = &cache[&entry.first_block];
                block.get(entry.offset as usize..(entry.offset + entry.size) as usize).ok_or("Nx: file runs past its block")?.to_vec()
            } else {
                let mut data = Vec::with_capacity(entry.size as usize);
                for i in 0..chunks {
                    data.extend(self.read_block(&mut file, entry.first_block + i)?);
                }
                data
            };
            if data.len() as u64 != entry.size || xxhash_rust::xxh3::xxh3_64(&data) != entry.hash {
                return Err(format!("{}: {} failed its hash check", self.file.display(), entry.path));
            }
            if let Some(parent) = dest.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(dest, &data).map_err(|e| format!("{}: {e}", dest.display()))?;
        }
        Ok(())
    }
}

/// Every readable `.nx` archive in `dir`, and where each content hash is: (archive, entry).
pub fn index(dir: &Path) -> (Vec<Nx>, HashMap<u64, (usize, usize)>) {
    let mut archives = Vec::new();
    let mut by_hash = HashMap::new();
    for path in std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "nx")) {
        match Nx::open(&path) {
            Ok(nx) => {
                for (i, entry) in nx.entries.iter().enumerate() {
                    by_hash.insert(entry.hash, (archives.len(), i));
                }
                archives.push(nx);
            }
            Err(e) => eprintln!("[mods] skipped {}: {e}", path.display()),
        }
    }
    (archives, by_hash)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pad(buf: &mut Vec<u8>) {
        buf.resize(buf.len().div_ceil(4096) * 4096, 0);
    }

    /// Two SOLID files sharing a stored block, one file chunked over a stored and a zstd block (512-byte chunks).
    #[test]
    fn reads_solid_and_chunked_files() {
        let big: Vec<u8> = (0..1000u32).map(|i| (i * 7) as u8).collect();
        let pool = zstd::bulk::compress(b"a.txt\0b.txt\0c.bin", 3).unwrap();
        let tail = zstd::bulk::compress(&big[512..], 3).unwrap();
        let files: [(&[u8], u64, u64, u64); 3] = [(b"abc", 0, 0, 0), (b"defgh", 3, 1, 0), (&big, 0, 2, 1)];
        let blocks = [(8u32, 0u32), (512, 0), (tail.len() as u32, 1)];

        let mut buf = b"NXUS".to_vec();
        buf.extend(((1u32 << 25) | (1 << 4)).to_le_bytes());
        buf.extend(((pool.len() as u64) << 38 | 3 << 20 | 3).to_le_bytes());
        for (data, offset, name, block) in files {
            buf.extend(xxhash_rust::xxh3::xxh3_64(data).to_le_bytes());
            buf.extend((data.len() as u32).to_le_bytes());
            buf.extend((offset << 38 | name << 18 | block).to_le_bytes());
        }
        for (size, compression) in blocks {
            buf.extend((size << 3 | compression).to_le_bytes());
        }
        buf.extend(&pool);
        pad(&mut buf);
        for block in [&b"abcdefgh"[..], &big[..512], &tail] {
            buf.extend(block);
            pad(&mut buf);
        }

        let dir = std::env::temp_dir().join(format!("chimaera-nx-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("t.nx"), &buf).unwrap();
        let nx = Nx::open(&dir.join("t.nx")).unwrap();
        assert_eq!(nx.entries.iter().map(|e| e.path.as_str()).collect::<Vec<_>>(), ["a.txt", "b.txt", "c.bin"]);
        nx.extract(&[(2, dir.join("c")), (1, dir.join("b")), (0, dir.join("a"))]).unwrap();
        assert_eq!(std::fs::read(dir.join("a")).unwrap(), b"abc");
        assert_eq!(std::fs::read(dir.join("b")).unwrap(), b"defgh");
        assert_eq!(std::fs::read(dir.join("c")).unwrap(), big);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Live, read-only: every file of the Nexus app's archives passes its hash check.
    /// `cargo test --lib mods::nx -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_reads_every_archive() {
        let dir = PathBuf::from(std::env::var("HOME").unwrap()).join(".local/share/NexusMods.App/DataModel/Archives");
        let out = std::env::temp_dir().join(format!("chimaera-nx-{}", uuid::Uuid::new_v4()));
        let mut files = 0;
        for archive in std::fs::read_dir(&dir).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "nx")) {
            let nx = Nx::open(&archive).unwrap();
            let wanted: Vec<(usize, PathBuf)> = (0..nx.entries.len()).map(|i| (i, out.join(i.to_string()))).collect();
            nx.extract(&wanted).unwrap();
            files += wanted.len();
            let _ = std::fs::remove_dir_all(&out);
        }
        println!("{files} files checked");
        assert!(files > 0);
    }
}
