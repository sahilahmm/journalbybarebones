//! Journal storage. No Tauri dependency, so it can be tested on its own.
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io, path::Path};

pub const MAX_NOTE: usize = 20_000;

#[derive(Serialize, Deserialize, Clone, Default, PartialEq, Debug)]
pub struct Day {
    #[serde(default)]
    pub mood: String, // "", "red" (bad day) or "green" (good day)
    #[serde(default)]
    pub note: String,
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

/// Reads the journal. A missing file is an empty journal. A file that exists but
/// cannot be parsed is copied aside first, so the next save can never wipe it.
pub fn load(path: &Path) -> Journal {
    let Ok(text) = fs::read_to_string(path) else {
        return Journal::new();
    };
    match serde_json::from_str(&text) {
        Ok(j) => j,
        Err(_) => {
            let _ = fs::copy(path, path.with_extension("corrupt.json"));
            Journal::new()
        }
    }
}

pub fn save_day(j: &mut Journal, date: &str, mood: &str, note: &str) -> Result<(), String> {
    if !valid_date(date) {
        return Err("bad date".into());
    }
    if !matches!(mood, "" | "red" | "green") {
        return Err("bad mood".into());
    }
    if note.chars().count() > MAX_NOTE {
        return Err("note too long".into());
    }
    if mood.is_empty() && note.trim().is_empty() {
        j.remove(date);
    } else {
        j.insert(date.to_string(), Day { mood: mood.to_string(), note: note.to_string() });
    }
    Ok(())
}

/// Writes to a temp file then renames, so a crash mid-write keeps the old journal.
pub fn write(path: &Path, j: &Journal) -> io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec(j)?)?;
    fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(name: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("journal-test-{}-{}", name, std::process::id()));
        fs::create_dir_all(&d).unwrap();
        d.join("journal.json")
    }

    #[test]
    fn dates() {
        assert!(valid_date("2026-12-06"));
        assert!(!valid_date("2026-13-06"));
        assert!(!valid_date("2026-12-00"));
        assert!(!valid_date("26-12-2026"));
        assert!(!valid_date("2026/12/06"));
        assert!(!valid_date("২০২৬-১২-০৬"));
        assert!(!valid_date(""));
    }

    #[test]
    fn save_and_clear() {
        let mut j = Journal::new();
        save_day(&mut j, "2026-12-06", "red", "rough").unwrap();
        assert_eq!(j["2026-12-06"], Day { mood: "red".into(), note: "rough".into() });
        save_day(&mut j, "2026-12-06", "", "rough").unwrap(); // un-paint, keep note
        assert_eq!(j["2026-12-06"].mood, "");
        save_day(&mut j, "2026-12-06", "", "  ").unwrap(); // nothing left
        assert!(j.is_empty());
    }

    #[test]
    fn rejects_bad_input() {
        let mut j = Journal::new();
        assert!(save_day(&mut j, "nope", "red", "").is_err());
        assert!(save_day(&mut j, "2026-12-06", "blue", "").is_err());
        assert!(save_day(&mut j, "2026-12-06", "", &"x".repeat(MAX_NOTE + 1)).is_err());
        assert!(j.is_empty());
    }

    #[test]
    fn roundtrip_and_unicode() {
        let p = tmp("rt");
        let mut j = Journal::new();
        save_day(&mut j, "2026-12-01", "green", "আজ ভালো দিন 🙂").unwrap();
        write(&p, &j).unwrap();
        assert_eq!(load(&p), j);
    }

    #[test]
    fn corrupt_file_is_kept() {
        let p = tmp("bad");
        fs::write(&p, "{not json").unwrap();
        assert!(load(&p).is_empty());
        assert_eq!(fs::read_to_string(p.with_extension("corrupt.json")).unwrap(), "{not json");
    }

    #[test]
    fn missing_file_is_empty() {
        assert!(load(&tmp("none")).is_empty());
    }
}
