//! Journal storage: days, notes, photos. No Tauri dependency, so it is testable on its own.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs, io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

pub const MAX_NOTE: usize = 20_000;
pub const MAX_IMAGES: usize = 8;
const MAX_FULL: usize = 6 * 1024 * 1024;
const MAX_THUMB: usize = 512 * 1024;

#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Debug)]
pub struct Day {
    #[serde(default)]
    pub mood: String, // "", "red" (bad day) or "green" (good day)
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub images: Vec<String>, // photo ids
}

impl Day {
    fn is_empty(&self) -> bool {
        self.mood.is_empty() && self.note.trim().is_empty() && self.images.is_empty()
    }
}

/// Keyed by "YYYY-MM-DD".
pub type Journal = BTreeMap<String, Day>;

pub fn valid_date(d: &str) -> bool {
    if !d.is_ascii() || d.len() != 10 {
        return false;
    }
    let b = d.as_bytes();
    if b[4] != b'-' || b[7] != b'-' {
        return false;
    }
    let num = |r: std::ops::Range<usize>| d[r].parse::<u32>().ok();
    match (num(0..4), num(5..7), num(8..10)) {
        (Some(y), Some(m), Some(day)) => y >= 1900 && (1..=12).contains(&m) && (1..=31).contains(&day),
        _ => false,
    }
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 20 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn new_id() -> String {
    static N: AtomicU64 = AtomicU64::new(0);
    let t = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(0);
    format!("{:016x}{:04x}", t, N.fetch_add(1, Ordering::Relaxed) & 0xffff)
}

fn jpeg(bytes: &[u8]) -> bool {
    bytes.len() > 3 && bytes[..3] == [0xff, 0xd8, 0xff]
}

pub struct Store {
    dir: PathBuf,
}

impl Store {
    pub fn new(dir: PathBuf) -> Self {
        Store { dir }
    }

    fn journal_path(&self) -> PathBuf {
        self.dir.join("journal.json")
    }

    fn image_path(&self, id: &str, thumb: bool) -> PathBuf {
        self.dir.join("images").join(format!("{id}{}.jpg", if thumb { ".t" } else { "" }))
    }

    /// Reads the journal. A missing file is an empty journal. A file that exists but
    /// cannot be parsed is copied aside first, so the next save can never wipe it.
    pub fn load(&self) -> Journal {
        let path = self.journal_path();
        let Ok(text) = fs::read_to_string(&path) else {
            return Journal::new();
        };
        match serde_json::from_str(&text) {
            Ok(j) => j,
            Err(_) => {
                let _ = fs::copy(&path, path.with_extension("corrupt.json"));
                Journal::new()
            }
        }
    }

    /// Writes to a temp file then renames, so a crash mid-write keeps the old journal.
    fn write(&self, j: &Journal) -> io::Result<()> {
        fs::create_dir_all(&self.dir)?;
        let path = self.journal_path();
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec(j)?)?;
        fs::rename(&tmp, path)
    }

    /// Sets the mood and note of a day. Photos on that day are kept.
    pub fn save_day(&self, date: &str, mood: &str, note: &str) -> Result<(), String> {
        if !valid_date(date) {
            return Err("bad date".into());
        }
        if !matches!(mood, "" | "red" | "green") {
            return Err("bad mood".into());
        }
        if note.chars().count() > MAX_NOTE {
            return Err("note too long".into());
        }
        let mut j = self.load();
        let day = j.entry(date.to_string()).or_default();
        day.mood = mood.to_string();
        day.note = note.to_string();
        if day.is_empty() {
            j.remove(date);
        }
        self.write(&j).map_err(|e| e.to_string())
    }

    /// Stores a photo (full size and thumbnail, both JPEG as base64) and returns its id.
    pub fn image_add(&self, date: &str, full_b64: &str, thumb_b64: &str) -> Result<String, String> {
        if !valid_date(date) {
            return Err("bad date".into());
        }
        let full = B64.decode(full_b64.trim()).map_err(|_| "bad image")?;
        let thumb = B64.decode(thumb_b64.trim()).map_err(|_| "bad image")?;
        if !jpeg(&full) || !jpeg(&thumb) {
            return Err("images must be JPEG".into());
        }
        if full.len() > MAX_FULL || thumb.len() > MAX_THUMB {
            return Err("image too large".into());
        }
        let mut j = self.load();
        if j.get(date).map_or(0, |d| d.images.len()) >= MAX_IMAGES {
            return Err("too many photos on this day".into());
        }
        let id = new_id();
        fs::create_dir_all(self.dir.join("images")).map_err(|e| e.to_string())?;
        let (fp, tp) = (self.image_path(&id, false), self.image_path(&id, true));
        let wrote = fs::write(&fp, &full).and_then(|_| fs::write(&tp, &thumb));
        if let Err(e) = wrote {
            let _ = fs::remove_file(&fp);
            let _ = fs::remove_file(&tp);
            return Err(e.to_string());
        }
        j.entry(date.to_string()).or_default().images.push(id.clone());
        if let Err(e) = self.write(&j) {
            let _ = fs::remove_file(&fp);
            let _ = fs::remove_file(&tp);
            return Err(e.to_string());
        }
        Ok(id)
    }

    pub fn image_get(&self, id: &str, thumb: bool) -> Result<String, String> {
        if !valid_id(id) {
            return Err("bad id".into());
        }
        fs::read(self.image_path(id, thumb)).map(|b| B64.encode(b)).map_err(|_| "photo not found".into())
    }

    pub fn image_delete(&self, date: &str, id: &str) -> Result<(), String> {
        if !valid_date(date) || !valid_id(id) {
            return Err("bad request".into());
        }
        let mut j = self.load();
        let day = j.get_mut(date).ok_or("no such day")?;
        let before = day.images.len();
        day.images.retain(|i| i != id);
        if day.images.len() == before {
            return Err("no such photo".into());
        }
        if day.is_empty() {
            j.remove(date);
        }
        self.write(&j).map_err(|e| e.to_string())?;
        let _ = fs::remove_file(self.image_path(id, false));
        let _ = fs::remove_file(self.image_path(id, true));
        Ok(())
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store(name: &str) -> Store {
        let d = std::env::temp_dir().join(format!("journal-test-{}-{}", name, std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        Store::new(d)
    }

    fn fake_jpeg(extra: usize) -> String {
        let mut b = vec![0xff, 0xd8, 0xff, 0xe0];
        b.extend(std::iter::repeat(7u8).take(extra));
        B64.encode(b)
    }

    #[test]
    fn dates_and_ids() {
        assert!(valid_date("2026-12-06"));
        assert!(!valid_date("2026-13-06"));
        assert!(!valid_date("2026-12-00"));
        assert!(!valid_date("26-12-2026"));
        assert!(!valid_date("২০২৬-১২-০৬"));
        assert!(valid_id(&new_id()));
        assert!(!valid_id("../../etc/passwd"));
        assert!(!valid_id("ABCDEF0123456789ABCD"));
    }

    #[test]
    fn save_and_clear() {
        let s = store("save");
        s.save_day("2026-12-06", "red", "rough").unwrap();
        assert_eq!(s.load()["2026-12-06"], Day { mood: "red".into(), note: "rough".into(), images: vec![] });
        s.save_day("2026-12-06", "", "rough").unwrap(); // un-paint, keep note
        assert_eq!(s.load()["2026-12-06"].mood, "");
        s.save_day("2026-12-06", "", "  ").unwrap(); // nothing left
        assert!(s.load().is_empty());
    }

    #[test]
    fn rejects_bad_input() {
        let s = store("bad");
        assert!(s.save_day("nope", "red", "").is_err());
        assert!(s.save_day("2026-12-06", "blue", "").is_err());
        assert!(s.save_day("2026-12-06", "", &"x".repeat(MAX_NOTE + 1)).is_err());
        assert!(s.load().is_empty());
    }

    #[test]
    fn old_files_without_images_still_load() {
        let s = store("old");
        fs::write(s.journal_path(), r#"{"2026-12-01":{"mood":"green","note":"hi"}}"#).unwrap();
        assert_eq!(s.load()["2026-12-01"].images.len(), 0);
    }

    #[test]
    fn unicode_roundtrip() {
        let s = store("uni");
        s.save_day("2026-12-01", "green", "আজ ভালো দিন 🙂").unwrap();
        assert_eq!(s.load()["2026-12-01"].note, "আজ ভালো দিন 🙂");
    }

    #[test]
    fn corrupt_file_is_kept() {
        let s = store("corrupt");
        fs::write(s.journal_path(), "{not json").unwrap();
        assert!(s.load().is_empty());
        assert_eq!(fs::read_to_string(s.journal_path().with_extension("corrupt.json")).unwrap(), "{not json");
    }

    #[test]
    fn photo_lifecycle_and_note_keeps_photos() {
        let s = store("photo");
        let id = s.image_add("2026-12-02", &fake_jpeg(50), &fake_jpeg(10)).unwrap();
        assert_eq!(s.load()["2026-12-02"].images, vec![id.clone()]);
        s.save_day("2026-12-02", "green", "with a photo").unwrap(); // must not drop the photo
        assert_eq!(s.load()["2026-12-02"].images, vec![id.clone()]);
        assert_eq!(B64.decode(s.image_get(&id, false).unwrap()).unwrap().len(), 54);
        assert_eq!(B64.decode(s.image_get(&id, true).unwrap()).unwrap().len(), 14);
        s.save_day("2026-12-02", "", "").unwrap(); // photo alone keeps the day alive
        assert!(s.load().contains_key("2026-12-02"));
        s.image_delete("2026-12-02", &id).unwrap();
        assert!(s.load().is_empty());
        assert!(s.image_get(&id, false).is_err());
    }

    #[test]
    fn photo_limits() {
        let s = store("limits");
        assert!(s.image_add("2026-12-02", "!!!", "!!!").is_err());
        assert!(s.image_add("2026-12-02", &B64.encode(b"not a jpeg"), &fake_jpeg(1)).is_err());
        assert!(s.image_add("2026-12-02", &fake_jpeg(MAX_FULL), &fake_jpeg(1)).is_err());
        assert!(s.image_add("2026-12-02", &fake_jpeg(1), &fake_jpeg(MAX_THUMB)).is_err());
        for _ in 0..MAX_IMAGES {
            s.image_add("2026-12-02", &fake_jpeg(1), &fake_jpeg(1)).unwrap();
        }
        assert!(s.image_add("2026-12-02", &fake_jpeg(1), &fake_jpeg(1)).is_err());
        assert!(s.image_delete("2026-12-02", "00000000000000000000").is_err());
        assert!(s.image_get("../journal", false).is_err());
    }
}
