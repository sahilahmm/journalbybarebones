//! Journal search.
//!
//! Plain words must all match (AND). Each word is looked for in the note, in the date
//! written out ("2026-12-03 monday 3 december 2026 dec") and in the mood words
//! ("good green" / "bad red hard rough"). Extras:
//!   "exact phrase"      -word  or  -"a phrase"      to leave things out
//!   mood:good | mood:bad | mood:none
//!   has:photo | has:note | has:mood
//!   before:2026-12-01   after:2026-11   (a date or a prefix of one)
use crate::store::{Day, Journal};
use serde::Serialize;

#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct Seg {
    pub t: String,
    pub m: bool, // highlighted
}

#[derive(Serialize, Debug)]
pub struct Hit {
    pub date: String,
    pub mood: String,
    pub images: usize,
    pub snippet: Vec<Seg>,
}

const MONTHS: [&str; 12] = [
    "january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november",
    "december",
];
const WEEKDAYS: [&str; 7] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const LIMIT: usize = 200;

/// 0 = Sunday.
pub fn weekday(y: i32, m: u32, d: u32) -> usize {
    let t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    let y = if m < 3 { y - 1 } else { y };
    ((y + y / 4 - y / 100 + y / 400 + t[(m - 1) as usize] + d as i32).rem_euclid(7)) as usize
}

fn lc(c: char) -> char {
    c.to_lowercase().next().unwrap_or(c)
}
fn lower(s: &str) -> Vec<char> {
    s.chars().map(lc).collect()
}

fn find_all(hay: &[char], needle: &[char]) -> Vec<usize> {
    if needle.is_empty() || needle.len() > hay.len() {
        return vec![];
    }
    (0..=hay.len() - needle.len()).filter(|&i| hay[i..i + needle.len()] == *needle).collect()
}

struct Tok {
    text: String,
    quoted: bool,
    neg: bool,
}

fn push(out: &mut Vec<Tok>, cur: &mut String, quoted: bool, neg: bool) {
    let mut s = cur.trim().to_string();
    cur.clear();
    let mut neg = neg;
    if !quoted && s.len() > 1 && s.starts_with('-') {
        neg = true;
        s.remove(0);
    }
    if !s.is_empty() {
        out.push(Tok { text: s, quoted, neg });
    }
}

fn tokens(q: &str) -> Vec<Tok> {
    let (mut out, mut cur, mut inq, mut neg) = (Vec::new(), String::new(), false, false);
    for c in q.chars() {
        if inq {
            if c == '"' {
                push(&mut out, &mut cur, true, neg);
                neg = false;
                inq = false;
            } else {
                cur.push(c);
            }
        } else if c == '"' {
            if cur == "-" {
                cur.clear();
                neg = true;
            } else {
                push(&mut out, &mut cur, false, false);
            }
            inq = true;
        } else if c.is_whitespace() {
            push(&mut out, &mut cur, false, false);
        } else {
            cur.push(c);
        }
    }
    push(&mut out, &mut cur, inq, neg);
    out
}

#[derive(Default)]
struct Query {
    terms: Vec<Vec<char>>,
    not: Vec<Vec<char>>,
    mood: Option<&'static str>,
    photo: bool,
    note: bool,
    has_mood: bool,
    before: Option<String>,
    after: Option<String>,
}

impl Query {
    fn parse(q: &str) -> Query {
        let mut out = Query::default();
        for t in tokens(q) {
            let low = t.text.to_lowercase();
            if !t.quoted {
                if let Some((k, v)) = low.split_once(':') {
                    let known = match (k, v) {
                        ("mood", "good" | "green" | "g" | "happy") => {
                            out.mood = Some("green");
                            true
                        }
                        ("mood", "bad" | "red" | "r" | "hard" | "rough") => {
                            out.mood = Some("red");
                            true
                        }
                        ("mood", "none" | "unmarked") => {
                            out.mood = Some("");
                            true
                        }
                        ("has", "photo" | "photos" | "image" | "images" | "img" | "pic" | "picture") => {
                            out.photo = true;
                            true
                        }
                        ("has", "note" | "notes" | "text") => {
                            out.note = true;
                            true
                        }
                        ("has", "mood") => {
                            out.has_mood = true;
                            true
                        }
                        ("before", d) if !d.is_empty() => {
                            out.before = Some(d.to_string());
                            true
                        }
                        ("after", d) if !d.is_empty() => {
                            out.after = Some(d.to_string());
                            true
                        }
                        _ => false,
                    };
                    if known && !t.neg {
                        continue;
                    }
                }
            }
            let chars = lower(&t.text);
            if t.neg {
                out.not.push(chars)
            } else {
                out.terms.push(chars)
            }
        }
        out
    }

    fn has_filter(&self) -> bool {
        self.mood.is_some() || self.photo || self.note || self.has_mood || self.before.is_some() || self.after.is_some()
    }
}

fn date_words(date: &str) -> String {
    let (y, m, d) = (
        date[0..4].parse::<i32>().unwrap_or(0),
        date[5..7].parse::<u32>().unwrap_or(1).clamp(1, 12),
        date[8..10].parse::<u32>().unwrap_or(1),
    );
    let month = MONTHS[(m - 1) as usize];
    format!("{date} {} {d} {month} {y} {}", WEEKDAYS[weekday(y, m, d)], &month[..3])
}

fn mood_words(mood: &str) -> &'static str {
    match mood {
        "green" => "good green",
        "red" => "bad red hard rough",
        _ => "",
    }
}

/// Everything a word may match, kept apart by a NUL so phrases never span two parts.
fn haystack(date: &str, day: &Day, note: &[char]) -> Vec<char> {
    let mut h = note.to_vec();
    h.push('\0');
    h.extend(lower(&date_words(date)));
    h.push('\0');
    h.extend(lower(mood_words(&day.mood)));
    h
}

fn snippet(note: &str, terms: &[Vec<char>]) -> Vec<Seg> {
    let orig: Vec<char> = note.chars().map(|c| if c == '\n' || c == '\r' { ' ' } else { c }).collect();
    let low: Vec<char> = orig.iter().map(|&c| lc(c)).collect();
    let first = terms.iter().flat_map(|t| find_all(&low, t).into_iter().map(move |i| (i, t.len()))).min();
    let (start, end) = match first {
        Some((i, l)) => (i.saturating_sub(30), (i + l + 70).min(orig.len())),
        None => (0, orig.len().min(100)),
    };
    let mut marks = vec![false; end - start];
    for t in terms {
        for i in find_all(&low[start..end], t) {
            marks[i..i + t.len()].iter_mut().for_each(|m| *m = true);
        }
    }
    let mut segs: Vec<Seg> = Vec::new();
    if start > 0 {
        segs.push(Seg { t: "…".into(), m: false });
    }
    for (k, &c) in orig[start..end].iter().enumerate() {
        match segs.last_mut() {
            Some(s) if s.m == marks[k] && !(k == 0 && start > 0) => s.t.push(c),
            _ => segs.push(Seg { t: c.to_string(), m: marks[k] }),
        }
    }
    if end < orig.len() {
        segs.push(Seg { t: "…".into(), m: false });
    }
    segs
}

pub fn search(j: &Journal, query: &str) -> Vec<Hit> {
    let q = Query::parse(query);
    if q.terms.is_empty() && q.not.is_empty() && !q.has_filter() {
        return vec![];
    }
    let mut hits = Vec::new();
    for (date, day) in j.iter().rev() {
        if q.mood.is_some_and(|m| day.mood != m)
            || (q.photo && day.images.is_empty())
            || (q.note && day.note.trim().is_empty())
            || (q.has_mood && day.mood.is_empty())
            || q.before.as_ref().is_some_and(|b| date.as_str() >= b.as_str())
            || q.after.as_ref().is_some_and(|a| date.as_str() <= a.as_str())
        {
            continue;
        }
        let note = lower(&day.note);
        let hay = haystack(date, day, &note);
        if q.terms.iter().any(|t| find_all(&hay, t).is_empty()) || q.not.iter().any(|t| !find_all(&hay, t).is_empty()) {
            continue;
        }
        hits.push(Hit { date: date.clone(), mood: day.mood.clone(), images: day.images.len(), snippet: snippet(&day.note, &q.terms) });
        if hits.len() >= LIMIT {
            break;
        }
    }
    hits
}

#[cfg(test)]
mod tests {
    use super::*;

    fn day(mood: &str, note: &str, photos: usize) -> Day {
        Day { mood: mood.into(), note: note.into(), images: (0..photos).map(|i| format!("{i:020}")).collect() }
    }

    fn journal() -> Journal {
        let mut j = Journal::new();
        j.insert("2026-11-28".into(), day("green", "Long walk after the chemistry exam. Felt calm.", 1));
        j.insert("2026-12-01".into(), day("red", "Bad physics test, so tired and stressed", 0));
        j.insert("2026-12-03".into(), day("green", "Finished the ICT project with Rafi", 2));
        j.insert("2026-12-04".into(), day("", "Just a normal day, studied maths", 0));
        j.insert("2026-12-05".into(), day("red", "", 0));
        j.insert("2026-12-06".into(), day("green", "আজ ভালো দিন, খুব শান্ত লাগছে", 0));
        j
    }

    fn dates(q: &str) -> Vec<String> {
        search(&journal(), q).into_iter().map(|h| h.date).collect()
    }

    #[test]
    fn weekdays() {
        assert_eq!(weekday(2026, 12, 6), 0); // Sunday
        assert_eq!(weekday(2026, 12, 7), 1); // Monday
        assert_eq!(weekday(2024, 2, 29), 4); // Thursday
        assert_eq!(weekday(2000, 1, 1), 6); // Saturday
    }

    #[test]
    fn empty_query_finds_nothing_but_filters_work_alone() {
        assert!(dates("").is_empty());
        assert!(dates("   ").is_empty());
        assert_eq!(dates("has:photo"), ["2026-12-03", "2026-11-28"]);
    }

    #[test]
    fn words_are_anded_and_case_insensitive() {
        assert_eq!(dates("CHEMISTRY exam"), ["2026-11-28"]);
        assert!(dates("chemistry physics").is_empty());
        assert_eq!(dates("test"), ["2026-12-01"]);
    }

    #[test]
    fn phrases_and_negation() {
        assert_eq!(dates("\"felt calm\""), ["2026-11-28"]);
        assert!(dates("\"calm felt\"").is_empty());
        assert_eq!(dates("exam -chemistry"), Vec::<String>::new());
        assert_eq!(dates("december -ict -physics"), ["2026-12-06", "2026-12-05", "2026-12-04"]);
        assert_eq!(dates("december -\"normal day\" has:note"), ["2026-12-06", "2026-12-03", "2026-12-01"]);
    }

    #[test]
    fn mood_filters_and_mood_words() {
        assert_eq!(dates("mood:bad"), ["2026-12-05", "2026-12-01"]);
        assert_eq!(dates("mood:good tired"), Vec::<String>::new());
        assert_eq!(dates("mood:none"), ["2026-12-04"]);
        assert_eq!(dates("hard"), ["2026-12-05", "2026-12-01"]); // a mood word matches too
        assert_eq!(dates("has:mood has:note after:2026-12-02"), ["2026-12-06", "2026-12-03"]);
    }

    #[test]
    fn dates_and_date_words() {
        assert_eq!(dates("after:2026-12 before:2026-12-04"), ["2026-12-03", "2026-12-01"]);
        assert_eq!(dates("before:2026-12"), ["2026-11-28"]);
        assert_eq!(dates("sunday"), ["2026-12-06", "2026-11-29"].iter().filter(|d| journal().contains_key(**d)).map(|s| s.to_string()).collect::<Vec<_>>());
        assert_eq!(dates("2026-12-03"), ["2026-12-03"]);
        assert_eq!(dates("november"), ["2026-11-28"]);
    }

    #[test]
    fn unknown_filter_is_just_a_word() {
        assert!(dates("foo:bar").is_empty());
        assert!(dates("mood:sleepy").is_empty());
    }

    #[test]
    fn bangla_search_and_snippet() {
        let h = search(&journal(), "শান্ত");
        assert_eq!(h.len(), 1);
        assert!(h[0].snippet.iter().any(|s| s.m && s.t == "শান্ত"));
    }

    #[test]
    fn snippet_highlights_and_trims() {
        let mut j = Journal::new();
        let long = format!("{} needle in the middle {}", "a".repeat(80), "b".repeat(120));
        j.insert("2026-12-01".into(), day("", &long, 0));
        let h = search(&j, "NEEDLE");
        let s = &h[0].snippet;
        assert_eq!(s.first().unwrap().t.chars().next(), Some('…'));
        assert_eq!(s.last().unwrap().t, "…");
        assert!(s.iter().any(|x| x.m && x.t == "needle"));
        assert!(s.iter().map(|x| x.t.chars().count()).sum::<usize>() < 140);
    }

    #[test]
    fn match_only_in_date_still_shows_note_start() {
        let h = search(&journal(), "monday");
        assert!(h.is_empty()); // no Monday entries in this journal
        let h = search(&journal(), "friday");
        assert_eq!(h.iter().map(|x| x.date.as_str()).collect::<Vec<_>>(), ["2026-12-04"]);
        assert!(h[0].snippet.iter().all(|s| !s.m));
        assert!(h[0].snippet[0].t.starts_with("Just a normal"));
    }
}
