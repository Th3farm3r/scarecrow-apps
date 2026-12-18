//! The activity as a table, for a spreadsheet: one CSV file in the person's
//! downloads folder. A spreadsheet runs a cell that begins with `=`, `+`, `-`
//! or `@` as a formula, so such a cell is made harmless unless it is a number.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::records::{Contact, Entry, Kind};

const HEADER: &str = "date,kind,amount,fee,address,contact,height,transaction,payouts,note";

/// Straw from wisps, with every place: `-5.00460000`.
pub fn straw(wisps: u64, negative: bool) -> String {
    let sign = if negative && wisps > 0 { "-" } else { "" };
    format!("{sign}{}.{:08}", wisps / 100_000_000, wisps % 100_000_000)
}

/// Year, month and day of a count of days since 1970.
fn civil(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

/// Days since 1970 of a date: the inverse of `civil`.
pub fn days_from_civil(year: i64, month: u64, day: u64) -> Option<i64> {
    let (month, day) = (i64::try_from(month).ok()?, i64::try_from(day).ok()?);
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let doy = (153 * ((month + 9) % 12) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

/// `2026-12-18 21:04` by the computer's clock, `offset` seconds from UTC.
pub fn local_time(time: u64, offset: i64) -> String {
    let local = i64::try_from(time)
        .unwrap_or(i64::MAX)
        .saturating_add(offset);
    let (year, month, day) = civil(local.div_euclid(86_400));
    let minutes = local.rem_euclid(86_400) / 60;
    format!(
        "{year:04}-{month:02}-{day:02} {:02}:{:02}",
        minutes / 60,
        minutes % 60
    )
}

/// One cell: quoted where it must be, and never a formula.
fn cell(text: &str) -> String {
    let number = text.parse::<f64>().is_ok();
    let text = if !number && text.starts_with(['=', '+', '-', '@', '\t', '\r']) {
        format!("'{text}")
    } else {
        text.to_owned()
    };
    if text.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// The whole table.
pub fn table(entries: &[Entry], contacts: &[Contact], offset: i64) -> String {
    let names: HashMap<&str, &str> = contacts
        .iter()
        .map(|contact| (contact.address.as_str(), contact.name.as_str()))
        .collect();
    let mut out = String::from(HEADER);
    out.push('\n');
    for entry in entries {
        let kind = match entry.kind {
            Kind::Sent => "sent",
            Kind::Received => "received",
            Kind::Mined => "mined",
        };
        let sent = entry.kind == Kind::Sent;
        let other = entry.other.as_deref().unwrap_or("");
        let row = [
            local_time(entry.time, offset),
            kind.to_owned(),
            straw(
                entry
                    .amount
                    .saturating_add(if sent { entry.fee } else { 0 }),
                sent,
            ),
            straw(entry.fee, false),
            other.to_owned(),
            names.get(other).copied().unwrap_or("").to_owned(),
            entry
                .height
                .map(|height| height.to_string())
                .unwrap_or_default(),
            entry.transaction.clone().unwrap_or_default(),
            if entry.kind == Kind::Mined {
                entry.payouts.to_string()
            } else {
                String::new()
            },
            entry.note.clone().unwrap_or_default(),
        ];
        let cells: Vec<String> = row.iter().map(|text| cell(text)).collect();
        out.push_str(&cells.join(","));
        out.push('\n');
    }
    out
}

/// Writes the table into `folder` under a name no other file has, and
/// returns where. It never replaces a file.
pub fn save(folder: &Path, name: &str, table: &str) -> std::io::Result<PathBuf> {
    for number in 1..100 {
        let path = if number == 1 {
            folder.join(format!("{name}.csv"))
        } else {
            folder.join(format!("{name} ({number}).csv"))
        };
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                file.write_all(table.as_bytes())?;
                file.sync_all()?;
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::other("too many files of that name"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(kind: Kind, amount: u64, fee: u64, other: Option<&str>, note: Option<&str>) -> Entry {
        Entry {
            kind,
            time: 1_797_631_440,
            height: Some(736),
            address: None,
            other: other.map(str::to_owned),
            amount,
            fee,
            transaction: None,
            payouts: 3,
            refused: None,
            note: note.map(str::to_owned),
        }
    }

    #[test]
    fn a_cell_that_could_be_a_formula_is_made_harmless() {
        assert_eq!(cell("=HYPERLINK(\"x\")"), "\"'=HYPERLINK(\"\"x\"\")\"");
        assert_eq!(cell("+1+2"), "'+1+2");
        assert_eq!(cell("@SUM(A1)"), "'@SUM(A1)");
        assert_eq!(cell("-cmd"), "'-cmd");
        assert_eq!(cell("-5.00460000"), "-5.00460000");
        assert_eq!(cell("+5"), "+5");
        assert_eq!(cell("rent, for May"), "\"rent, for May\"");
        assert_eq!(cell("plain"), "plain");
    }

    #[test]
    fn the_table_has_local_times_names_and_notes() {
        let contacts = [Contact {
            name: "=Kim".into(),
            address: "tscrw1qkim".into(),
        }];
        let entries = [
            entry(
                Kind::Sent,
                500_000_000,
                460_000,
                Some("tscrw1qkim"),
                Some("=2+3"),
            ),
            entry(Kind::Mined, 1_270_310_000, 0, None, None),
        ];
        let table = table(&entries, &contacts, 3_600);
        let lines: Vec<&str> = table.lines().collect();
        assert_eq!(lines[0], HEADER);
        assert_eq!(
            lines[1],
            "2026-12-18 23:04,sent,-5.00460000,0.00460000,tscrw1qkim,'=Kim,736,,,'=2+3"
        );
        assert_eq!(
            lines[2],
            "2026-12-18 23:04,mined,12.70310000,0.00000000,,,736,,3,"
        );
    }

    #[test]
    fn days_and_times_are_counted_right() {
        assert_eq!(local_time(0, 0), "1970-01-01 00:00");
        assert_eq!(local_time(951_782_400, 0), "2000-02-29 00:00");
        assert_eq!(local_time(1_797_631_440, -18_000), "2026-12-18 17:04");
    }

    #[test]
    fn a_file_is_never_replaced() {
        let folder = std::env::temp_dir().join(format!("export-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let first = save(&folder, "activity", "a").unwrap();
        let second = save(&folder, "activity", "b").unwrap();
        assert_ne!(first, second);
        assert_eq!(std::fs::read_to_string(first).unwrap(), "a");
        assert!(second.ends_with("activity (2).csv"));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
