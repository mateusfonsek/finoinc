use std::collections::{HashMap, HashSet};

use rusqlite::params;
use rusqlite::Connection;
use rust_decimal::Decimal;
use tauri::State;

use crate::db::Db;
use crate::domain::transaction::{ExpenseRow, InsertResult, NewTransaction, Transaction, TxKey};
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize, specta::Type)]
pub struct TransactionFilters {
    pub account_id: Option<i64>,
    pub month: Option<String>,
    pub category_id: Option<i64>,
    pub q: Option<String>,
    pub limit: Option<u32>,
}

pub fn list(conn: &Connection, f: &TransactionFilters) -> AppResult<Vec<Transaction>> {
    let mut where_clauses: Vec<String> = Vec::new();
    let mut bound: Vec<Box<dyn rusqlite::ToSql>> = Vec::new();

    if let Some(id) = f.account_id {
        where_clauses.push(format!("account_id = ?{}", bound.len() + 1));
        bound.push(Box::new(id));
    }
    if let Some(month) = f.month.as_ref() {
        where_clauses.push(format!("date LIKE ?{}", bound.len() + 1));
        bound.push(Box::new(format!("{month}-%")));
    }
    if let Some(cid) = f.category_id {
        where_clauses.push(format!("category_id = ?{}", bound.len() + 1));
        bound.push(Box::new(cid));
    }
    if let Some(q) = f.q.as_ref() {
        let trimmed = q.trim();
        if !trimmed.is_empty() {
            where_clauses.push(format!(
                "(LOWER(description) LIKE ?{n} OR LOWER(COALESCE(notes, '')) LIKE ?{n})",
                n = bound.len() + 1
            ));
            bound.push(Box::new(format!("%{}%", trimmed.to_lowercase())));
        }
    }

    let where_sql = if where_clauses.is_empty() {
        String::new()
    } else {
        format!(" WHERE {}", where_clauses.join(" AND "))
    };
    let limit_sql = match f.limit {
        Some(n) => format!(" LIMIT {n}"),
        None => String::new(),
    };
    let sql = format!(
        "SELECT id, account_id, date, amount, description, category_id, notes, ofx_fitid, imported_at
         FROM transactions{where_sql} ORDER BY date DESC, id DESC{limit_sql}",
    );

    let mut stmt = conn.prepare(&sql)?;
    let params_refs: Vec<&dyn rusqlite::ToSql> = bound.iter().map(|b| b.as_ref()).collect();
    let rows = stmt.query_map(params_refs.as_slice(), |row| {
        Ok(Transaction {
            id: row.get(0)?,
            account_id: row.get(1)?,
            date: row.get(2)?,
            amount: row.get(3)?,
            description: row.get(4)?,
            category_id: row.get(5)?,
            notes: row.get(6)?,
            ofx_fitid: row.get(7)?,
            imported_at: row.get(8)?,
        })
    })?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(AppError::from)
}

#[tauri::command]
#[specta::specta]
pub fn list_transactions(
    db: State<'_, Db>,
    filters: Option<TransactionFilters>,
) -> AppResult<Vec<Transaction>> {
    let f = filters.unwrap_or_default();
    let conn = db.conn.lock().expect("db mutex poisoned");
    list(&conn, &f)
}

/// Insert a batch of new transactions. Returns counts of inserted vs skipped (duplicates).
/// Dedup happens via UNIQUE(account_id, ofx_fitid, date, amount): the same FITID
/// with a different amount or date (typical Nubank case: original purchase plus
/// refund) is stored as a distinct tx.
///
/// That only stops a row stored under the very same id. One stored under another
/// position of it is for [`existing_keys`] to find, and must not be sent here:
/// from the selected rows alone, a ninth equal instalment looks like the first.
#[tauri::command]
#[specta::specta]
pub fn insert_transactions(
    db: State<'_, Db>,
    account_id: i64,
    txs: Vec<NewTransaction>,
    from_csv: bool,
) -> AppResult<InsertResult> {
    let mut conn = db.conn.lock().expect("db mutex poisoned");

    let (inserted, skipped) = insert_batch(&mut conn, account_id, &txs, from_csv)?;

    let auto_categorized =
        crate::commands::rules::apply_rules_internal(&mut conn, Some(account_id))?;

    Ok(InsertResult {
        inserted,
        skipped_duplicates: skipped,
        auto_categorized,
    })
}

/// Stores what is new, all or nothing, and counts `(inserted, skipped)`.
fn insert_batch(
    conn: &mut Connection,
    account_id: i64,
    txs: &[NewTransaction],
    from_csv: bool,
) -> AppResult<(u32, u32)> {
    for (idx, tx) in txs.iter().enumerate() {
        tx.parse_amount().map_err(|e| {
            AppError::Invalid(format!("tx[{idx}]: invalid amount '{}': {e}", tx.amount))
        })?;
    }

    let tx_conn = conn.transaction()?;
    let mut inserted = 0u32;
    let mut skipped = 0u32;
    {
        let mut same_row = tx_conn.prepare(
            "SELECT 1 FROM transactions
             WHERE account_id = ?1 AND ofx_fitid = ?2 AND date = ?3 AND amount = ?4 AND description = ?5",
        )?;
        let mut stmt = tx_conn.prepare(
            "INSERT OR IGNORE INTO transactions
                (account_id, date, amount, description, ofx_fitid, from_csv)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        let mut insert = |tx: &NewTransaction, fitid: Option<&str>| {
            stmt.execute(params![account_id, tx.date, tx.amount, tx.description, fitid, from_csv])
        };
        let mut taken = Vec::new();
        for tx in txs {
            if insert(tx, tx.ofx_fitid.as_deref())? == 1 {
                inserted += 1;
            } else if let Some(fitid) = &tx.ofx_fitid {
                taken.push((tx, fitid));
            }
        }
        // Another transaction has the id, because the bank listed this one first
        // this time: it takes the next free position. After all the others, which
        // keep their own.
        for (tx, fitid) in taken {
            if same_row.exists(params![account_id, fitid, tx.date, tx.amount, tx.description])? {
                skipped += 1;
                continue;
            }
            let id = without_position(fitid);
            let mut position = 2;
            while insert(tx, Some(&format!("{id}#{position}")))? == 0 {
                position += 1;
            }
            inserted += 1;
        }
    }
    tx_conn.commit()?;
    Ok((inserted, skipped))
}

/// The month's largest expenses (or all-time when `month` is None).
/// Filters: amount < 0, category `kind != 'transfer'` (excludes bill payments,
/// internal transfers and investment deposits). Ordered most to least expensive
/// (CAST AS REAL ASC, since amounts are negative).
#[tauri::command]
#[specta::specta]
pub fn top_expenses(
    db: State<'_, Db>,
    month: Option<String>,
    limit: Option<u32>,
) -> AppResult<Vec<ExpenseRow>> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    let pattern: Option<String> = month.as_ref().map(|m| format!("{m}-%"));
    let lim = limit.unwrap_or(8);

    let mut stmt = conn.prepare(
        "SELECT t.id, t.date, t.amount, t.description,
                t.category_id, c.name, c.color_token
         FROM transactions t
         LEFT JOIN categories c ON c.id = t.category_id
         WHERE (?1 IS NULL OR t.date LIKE ?1)
           AND CAST(t.amount AS REAL) < 0
           AND COALESCE(c.kind, '') != 'transfer'
         ORDER BY CAST(t.amount AS REAL) ASC
         LIMIT ?2",
    )?;
    let pat_ref: Option<&str> = pattern.as_deref();
    let rows = stmt.query_map(params![pat_ref, lim], |row| {
        Ok(ExpenseRow {
            id: row.get(0)?,
            date: row.get(1)?,
            amount: row.get(2)?,
            description: row.get(3)?,
            category_id: row.get(4)?,
            category_name: row.get(5)?,
            category_color_token: row.get(6)?,
        })
    })?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(AppError::from)
}

/// How many days apart the same transaction may be in two statements. Banks move
/// a date to the next working day, and the longest wait is five days: from the
/// Friday before Carnival to Ash Wednesday. Below a week, so that what is charged
/// every week or month under one id is never taken for the one before it.
const MOVED_DAYS: i64 = 5;

/// Which rows of a statement are stored already. Each stored row accounts for
/// one row of the statement at most: with eight equal instalments stored, a ninth
/// is new.
struct StoredMatch {
    /// The statement's rows, without the ones equal in id, date and amount.
    rows: Vec<(TxKey, DayAmount, Match)>,
    /// Stored rows near the statement's days that none of its rows accounts for.
    unmatched: Vec<StoredRow>,
}

#[derive(Clone, Copy, PartialEq)]
enum Match {
    None,
    Probable,
    Certain,
}

struct StoredRow {
    fitid: Option<String>,
    date: String,
    amount: String,
    description: String,
    day_amount: DayAmount,
    from_csv: bool,
}

/// A row's day and amount, read once to be compared many times.
struct DayAmount {
    day: Option<chrono::NaiveDate>,
    /// To the cent: an OFX keeps the bank's `-50`, a CSV row arrives as `-50.00`.
    amount: Option<Decimal>,
}

impl DayAmount {
    fn read(date: &str, amount: &str) -> Self {
        DayAmount {
            day: date.parse().ok(),
            amount: amount.parse::<Decimal>().ok().map(|a| a.round_dp(2)),
        }
    }

    /// Whether the amount is the same, `days` away in either direction.
    fn matches(&self, other: &DayAmount, days: i64) -> bool {
        let (Some(a), Some(b)) = (self.day, other.day) else { return false };
        (a - b).num_days().abs() == days && self.amount.is_some() && self.amount == other.amount
    }
}

/// Takes the whole statement: which row is the ninth can't be told from it alone.
fn match_stored(conn: &Connection, account_id: i64, keys: &[TxKey]) -> AppResult<StoredMatch> {
    let mut seen = HashSet::new();
    let mut rows: Vec<_> = keys
        .iter()
        .filter(|k| seen.insert((&k.ofx_fitid, &k.date, &k.amount)))
        .map(|k| (k.clone(), DayAmount::read(&k.date, &k.amount), Match::None))
        .collect();
    let dates = || keys.iter().map(|k| k.date.as_str());
    let (Some(first), Some(last)) = (dates().min(), dates().max()) else {
        return Ok(StoredMatch { rows, unmatched: Vec::new() });
    };
    let mut stmt = conn.prepare(
        "SELECT ofx_fitid, date, amount, description, from_csv FROM transactions
         WHERE account_id = ?1
           AND date BETWEEN date(?2, ?4) AND date(?3, ?5)
         ORDER BY id",
    )?;
    let (before, after) = (format!("-{MOVED_DAYS} days"), format!("+{MOVED_DAYS} days"));
    let mut stored: Vec<Option<StoredRow>> = stmt
        .query_map(params![account_id, first, last, before, after], |r| {
            let (date, amount): (String, String) = (r.get(1)?, r.get(2)?);
            Ok(Some(StoredRow {
                fitid: r.get(0)?,
                day_amount: DayAmount::read(&date, &amount),
                date,
                amount,
                description: r.get(3)?,
                from_csv: r.get(4)?,
            }))
        })?
        .collect::<Result<_, _>>()?;

    let mut by_bank_id: HashMap<String, Vec<usize>> = HashMap::new();
    for (i, row) in stored.iter().enumerate() {
        if let Some(StoredRow { fitid: Some(fitid), date, .. }) = row {
            by_bank_id.entry(bank_id(fitid, date).to_string()).or_default().push(i);
        }
    }

    // From the surest to the least sure, each over the whole statement, so that
    // no row takes the stored one that another matches better.
    let mut take = |found: Match, same: &dyn Fn(&TxKey, &DayAmount, &StoredRow) -> bool| {
        for (k, day_amount, state) in rows.iter_mut().filter(|(.., state)| *state == Match::None) {
            let candidates = by_bank_id.get(bank_id(&k.ofx_fitid, &k.date));
            let c = candidates.into_iter().flatten().find(|&&c| {
                stored[c].as_ref().is_some_and(|row| same(k, day_amount, row))
            });
            if let Some(&c) = c {
                stored[c] = None;
                *state = found;
            }
        }
    };
    let same_id = |k: &TxKey, row: &StoredRow| row.fitid.as_deref() == Some(&k.ofx_fitid);
    let same_key = |k: &TxKey, row: &StoredRow| row.date == k.date && row.amount == k.amount;
    let same_text = |k: &TxKey, row: &StoredRow| row.description == k.description;
    take(Match::Certain, &|k, _, row| same_id(k, row) && same_key(k, row) && same_text(k, row));
    take(Match::Certain, &|k, _, row| same_key(k, row) && same_text(k, row));
    for days in 0..=MOVED_DAYS {
        take(Match::Probable, &|k, d, row| row.day_amount.matches(d, days) && same_text(k, row));
    }
    // An earlier version may have read the text another way (its accents).
    take(Match::Certain, &|k, _, row| same_id(k, row) && same_key(k, row));
    // Banks that repeat one id on every row have two merchants under it.
    take(Match::Probable, &|_, d, row| row.day_amount.matches(d, 0));

    Ok(StoredMatch { rows, unmatched: stored.into_iter().flatten().collect() })
}

/// The id the bank gave, without what `uniqueIds` (`src/lib/statement/ids.ts`)
/// adds to tell its rows apart: `X`, `X#2`, `X#<date>` and `X#<date>#2` are all
/// `X`. The same row may be stored as any of them, because the number is its
/// position in the file and the date is there only when the file repeats the id
/// on another day.
///
/// In an id made from the content (`csv:…#1`) the number counts equal rows, and
/// the date and the amount are part of the rest. So it only ever matches a row
/// of the same day.
fn bank_id<'a>(fitid: &'a str, date: &str) -> &'a str {
    let id = without_position(fitid);
    id.strip_suffix(date).and_then(|rest| rest.strip_suffix('#')).unwrap_or(id)
}

/// Takes off `#2`, `#3`…, and never a longer number, which would be the bank's own.
fn without_position(fitid: &str) -> &str {
    match fitid.rsplit_once('#') {
        Some((id, "1")) if id.starts_with("csv:") => id,
        Some((id, n))
            if n.len() <= 4 && !n.starts_with('0') && n.parse::<u16>().is_ok_and(|n| n > 1) =>
        {
            id
        }
        _ => fitid,
    }
}

impl StoredMatch {
    fn keys(self, wanted: Match) -> Vec<TxKey> {
        self.rows.into_iter().filter(|(.., state)| *state == wanted).map(|(k, ..)| k).collect()
    }
}

/// The rows of a statement that are certainly stored in this account: same bank
/// id, day and amount, whatever the position that tells apart rows sharing the id
/// (see [`bank_id`]). `keys` is the whole statement, because equal rows are counted.
/// One with another text is certain only under the very same position.
///
/// The bank's id alone is not enough: the same one with another amount or on
/// another day is another transaction, such as a purchase and its refund.
pub fn existing_keys(conn: &Connection, account_id: i64, keys: &[TxKey]) -> AppResult<Vec<TxKey>> {
    Ok(match_stored(conn, account_id, keys)?.keys(Match::Certain))
}

#[tauri::command]
#[specta::specta]
pub fn check_existing_tx_keys(
    db: State<'_, Db>,
    account_id: i64,
    keys: Vec<TxKey>,
) -> AppResult<Vec<TxKey>> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    existing_keys(&conn, account_id, &keys)
}

/// The rows of a statement that are probably stored already, but not certainly.
/// `keys` is the whole statement and `from_csv` says what it was read from.
///
/// - Same bank id, amount and text, with the day moved (see [`MOVED_DAYS`]).
/// - Same bank id, day and amount, with the amount written another way (`-50`,
///   `-50.00`) or another text.
/// - Another id, same day and amount: the account was imported by OFX and by CSV,
///   in either order, where the ids rarely match. A stored row that another row
///   of the statement accounts for doesn't count: two different coffees of the
///   same price on the same day must not shadow each other. Nor do two OFX rows:
///   the bank tells them apart, however alike.
///
/// A row with an id made from its content (`csv:`) whose day moved is not found:
/// the day is part of that id, and with no id from the bank nothing tells it from
/// the same bus fare paid the next day.
pub fn probable_duplicates(
    conn: &Connection,
    account_id: i64,
    keys: &[TxKey],
    from_csv: bool,
) -> AppResult<Vec<TxKey>> {
    let mut found = match_stored(conn, account_id, keys)?;
    let other_file: Vec<_> = found
        .unmatched
        .iter()
        .filter(|row| from_csv || row.from_csv || row.fitid.is_none())
        .collect();
    for (_, day_amount, state) in &mut found.rows {
        if *state == Match::None && other_file.iter().any(|row| row.day_amount.matches(day_amount, 0)) {
            *state = Match::Probable;
        }
    }
    Ok(found.keys(Match::Probable))
}

#[tauri::command]
#[specta::specta]
pub fn probable_duplicate_keys(
    db: State<'_, Db>,
    account_id: i64,
    keys: Vec<TxKey>,
    from_csv: bool,
) -> AppResult<Vec<TxKey>> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    probable_duplicates(&conn, account_id, &keys, from_csv)
}

pub fn set_category(
    conn: &Connection,
    transaction_id: i64,
    category_id: Option<i64>,
) -> AppResult<()> {
    let changed = conn.execute(
        "UPDATE transactions SET category_id = ?1, categorized_by_rule = NULL WHERE id = ?2",
        params![category_id, transaction_id],
    )?;
    if changed == 0 {
        return Err(AppError::Invalid(format!(
            "transaction {transaction_id} not found"
        )));
    }
    Ok(())
}

#[tauri::command]
#[specta::specta]
pub fn update_transaction_category(
    db: State<'_, Db>,
    transaction_id: i64,
    category_id: Option<i64>,
) -> AppResult<()> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    set_category(&conn, transaction_id, category_id)
}

#[tauri::command]
#[specta::specta]
pub fn update_transaction_notes(
    db: State<'_, Db>,
    transaction_id: i64,
    notes: Option<String>,
) -> AppResult<()> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    let changed = conn.execute(
        "UPDATE transactions SET notes = ?1 WHERE id = ?2",
        params![notes, transaction_id],
    )?;
    if changed == 0 {
        return Err(AppError::Invalid(format!(
            "transaction {transaction_id} not found"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::db::migrations;
    use crate::domain::transaction::NewTransaction;
    use rusqlite::{params, Connection};

    fn fresh_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        migrations::apply(&conn).unwrap();
        crate::db::seed_from_pack(&conn, &crate::locale::LocalePack::embedded_pt_br()).unwrap();
        conn
    }

    fn insert_account(conn: &Connection, name: &str, acctid: Option<&str>) -> i64 {
        conn.execute(
            "INSERT INTO accounts (name, bank, ofx_acctid) VALUES (?1, NULL, ?2)",
            params![name, acctid],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    fn key(fitid: &str, date: &str, amount: &str) -> crate::domain::transaction::TxKey {
        crate::domain::transaction::TxKey {
            ofx_fitid: fitid.into(),
            date: date.into(),
            amount: amount.into(),
            description: "X".into(),
        }
    }

    fn insert_tx(
        conn: &Connection,
        account_id: i64,
        fitid: Option<&str>,
        date: &str,
        amount: &str,
    ) {
        conn.execute(
            "INSERT INTO transactions (account_id, date, amount, description, ofx_fitid)
             VALUES (?1, ?2, ?3, 'X', ?4)",
            params![account_id, date, amount, fitid],
        )
        .unwrap();
    }

    #[test]
    fn probable_duplicate_matches_date_amount_other_fitid() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        insert_tx(&conn, acc, Some("OFX-1"), "2026-10-01", "-10.00");
        insert_tx(&conn, acc, None, "2026-10-02", "-20.00");
        let found = super::probable_duplicates(
            &conn,
            acc,
            &[
                key("csv:1#1", "2026-10-01", "-10.00"),
                key("csv:2#1", "2026-10-02", "-20.00"),
                key("csv:3#1", "2026-10-03", "-30.00"),
            ],
            true,
        )
        .unwrap();
        let ids: Vec<_> = found.iter().map(|k| k.ofx_fitid.as_str()).collect();
        assert_eq!(ids, ["csv:1#1", "csv:2#1"]);
    }

    /// OFX keeps `TRNAMT` as the bank printed it (`-50`), a CSV always has
    /// cents (`-50.00`): the same purchase must still match.
    #[test]
    fn probable_matches_amount_scale_difference() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        insert_tx(&conn, acc, Some("OFX-1"), "2026-10-01", "-50");
        let found =
            super::probable_duplicates(&conn, acc, &[key("csv:1#1", "2026-10-01", "-50.00")], true)
                .unwrap();
        assert_eq!(found.len(), 1);
    }

    fn row(fitid: &str, date: &str, amount: &str) -> NewTransaction {
        NewTransaction {
            date: date.into(),
            amount: amount.into(),
            description: "X".into(),
            ofx_fitid: Some(fitid.into()),
        }
    }

    fn probable_ids(
        conn: &Connection,
        account_id: i64,
        rows: &[(&str, &str, &str)],
        from_csv: bool,
    ) -> Vec<String> {
        let keys: Vec<_> = rows.iter().map(|(f, d, a)| key(f, d, a)).collect();
        let found = super::probable_duplicates(conn, account_id, &keys, from_csv).unwrap();
        found.into_iter().map(|k| k.ofx_fitid).collect()
    }

    /// Whether the CSV had ids of its own (`A17`) or not.
    #[test]
    fn a_row_from_a_csv_is_probable_for_an_ofx() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        let stored = [row("csv:1#1", "2026-10-01", "-50.00"), row("A17", "2026-10-02", "-20.00")];
        super::insert_batch(&mut conn, acc, &stored, true).unwrap();
        let ofx = [
            ("OFX-1", "2026-10-01", "-50"),
            ("OFX-2", "2026-10-02", "-20.00"),
            ("OFX-3", "2026-10-03", "-50.00"),
        ];
        assert_eq!(probable_ids(&conn, acc, &ofx, false), ["OFX-1", "OFX-2"]);
    }

    /// Two purchases of the same price on a card's closing day, one on each
    /// bill, whether or not the bank wrote ids. Nothing came from a CSV.
    #[test]
    fn an_account_that_only_had_ofx_has_no_probable_duplicates() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        let may = [row("OFX-1", "2026-10-01", "-5.00"), row("csv:cafe#1", "2026-10-02", "-6.50")];
        super::insert_batch(&mut conn, acc, &may, false).unwrap();
        let june = [("OFX-2", "2026-10-01", "-5.00"), ("csv:padaria#1", "2026-10-02", "-6.50")];
        assert!(probable_ids(&conn, acc, &june, false).is_empty());
        // The same rows in a CSV are compared with everything, as always.
        assert_eq!(probable_ids(&conn, acc, &june, true).len(), 2);
    }

    /// Same id in both files, but the exact check compares the amount's text.
    #[test]
    fn the_same_id_with_the_amount_written_differently_is_probable() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        super::insert_batch(&mut conn, acc, &[row("U1", "2026-10-01", "-50.00")], true).unwrap();
        assert_eq!(probable_ids(&conn, acc, &[("U1", "2026-10-01", "-50")], false), ["U1"]);
        assert!(probable_ids(&conn, acc, &[("U1", "2026-10-01", "-50.00")], false).is_empty());
    }

    #[test]
    fn same_fitid_is_not_probable() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        insert_tx(&conn, acc, Some("csv:1#1"), "2026-10-01", "-10.00");
        let found =
            super::probable_duplicates(&conn, acc, &[key("csv:1#1", "2026-10-01", "-10.00")], true)
                .unwrap();
        assert!(found.is_empty());
    }

    /// A layout mapped by hand could put the description together another way, so
    /// its rows have other ids than the ones the known layout gives now.
    #[test]
    fn a_csv_row_stored_under_a_hand_made_mapping_is_probable() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "a", None);
        super::insert_batch(&mut conn, acc, &[row("csv:by-hand#1", "2026-10-01", "-10.00")], true).unwrap();
        let again = [("csv:known-a#1", "2026-10-01", "-10.00"), ("csv:known-b#1", "2026-10-02", "-20.00")];
        assert_eq!(probable_ids(&conn, acc, &again, true), ["csv:known-a#1"]);
    }

    #[test]
    fn an_id_the_batch_has_on_another_row_does_not_hide_a_probable_duplicate() {
        // A Nubank CSV stored a purchase and its refund under one id. The OFX
        // gives the refund an id of its own.
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let stored = [row("X", "2026-11-02", "-80.00"), row("X", "2026-11-04", "80.00")];
        super::insert_batch(&mut conn, acc, &stored, true).unwrap();
        let batch = [("X", "2026-11-02", "-80.00"), ("R", "2026-11-04", "80.00")];
        assert_eq!(probable_ids(&conn, acc, &batch, false), ["R"]);
    }

    #[test]
    fn a_stored_row_the_batch_has_with_the_amount_written_differently_is_only_its_own_duplicate() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        super::insert_batch(&mut conn, acc, &[row("X", "2026-11-02", "-80.00")], true).unwrap();
        let batch = [("X", "2026-11-02", "-80"), ("Y", "2026-11-02", "-80")];
        assert_eq!(probable_ids(&conn, acc, &batch, false), ["X"]);
    }

    /// Re-importing an overlapping CSV: a coffee already stored from this same
    /// file layout must not make a second, different coffee of the same price
    /// on the same day look like a duplicate of it.
    #[test]
    fn rows_from_same_batch_not_probable() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "a", Some("A"));
        insert_tx(&conn, acc, Some("csv:cafe-a#1"), "2026-10-01", "-5.00");
        let found = super::probable_duplicates(
            &conn,
            acc,
            &[
                key("csv:cafe-a#1", "2026-10-01", "-5.00"),
                key("csv:cafe-b#1", "2026-10-01", "-5.00"),
            ],
            true,
        )
        .unwrap();
        assert!(found.is_empty());
    }

    #[test]
    fn other_account_ignored() {
        let conn = fresh_conn();
        let a = insert_account(&conn, "a", Some("A"));
        let b = insert_account(&conn, "b", Some("B"));
        insert_tx(&conn, b, Some("OFX-1"), "2026-10-01", "-10.00");
        let found = super::probable_duplicates(&conn, a, &[key("csv:1#1", "2026-10-01", "-10.00")], true)
            .unwrap();
        assert!(found.is_empty());
    }

    fn raw_insert_batch(
        conn: &mut Connection,
        account_id: i64,
        txs: &[NewTransaction],
    ) -> (u32, u32) {
        super::insert_batch(conn, account_id, txs, false).unwrap()
    }

    fn mk(fitid: &str, amount: &str) -> NewTransaction {
        NewTransaction {
            date: "2026-04-12".into(),
            amount: amount.into(),
            description: format!("desc-{fitid}"),
            ofx_fitid: Some(fitid.into()),
        }
    }

    #[test]
    fn insert_batch_inserts_all_when_no_dups() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs = vec![mk("F1", "10.00"), mk("F2", "-5.50"), mk("F3", "100.00")];
        let (ins, skip) = raw_insert_batch(&mut conn, acc, &txs);
        assert_eq!(ins, 3);
        assert_eq!(skip, 0);
    }

    #[test]
    fn insert_batch_skips_duplicates() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs1 = vec![mk("F1", "10.00"), mk("F2", "-5.50")];
        raw_insert_batch(&mut conn, acc, &txs1);

        let txs2 = vec![mk("F1", "10.00"), mk("F2", "-5.50"), mk("F3", "100.00")];
        let (ins, skip) = raw_insert_batch(&mut conn, acc, &txs2);
        assert_eq!(ins, 1);
        assert_eq!(skip, 2);
    }

    #[test]
    fn same_fitid_different_account_is_not_duplicate() {
        let mut conn = fresh_conn();
        let a1 = insert_account(&conn, "acc1", Some("A1"));
        let a2 = insert_account(&conn, "acc2", Some("A2"));
        let txs = vec![mk("SHARED_FITID", "10.00")];
        raw_insert_batch(&mut conn, a1, &txs);
        let (ins, skip) = raw_insert_batch(&mut conn, a2, &txs);
        assert_eq!(ins, 1, "different account = no collision");
        assert_eq!(skip, 0);
    }

    #[test]
    fn null_fitid_does_not_dedup() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let mut a = mk("X", "10.00");
        a.ofx_fitid = None;
        let mut b = mk("Y", "10.00");
        b.ofx_fitid = None;
        let (ins, skip) = raw_insert_batch(&mut conn, acc, &[a, b]);
        assert_eq!(ins, 2, "NULL FITID = SQLite considers each row unique");
        assert_eq!(skip, 0);
    }

    #[test]
    fn existing_keys_match_on_the_whole_triple() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        insert_tx(&conn, acc, Some("F1"), "2026-04-12", "10");

        let found = super::existing_keys(
            &conn,
            acc,
            &[
                key("F1", "2026-04-12", "10"),
                key("F1", "2026-04-12", "99"),
                key("F1", "2026-04-13", "10"),
                key("F4", "2026-04-12", "10"),
            ],
        )
        .unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].ofx_fitid.as_str(), found[0].amount.as_str()), ("F1", "10"));
    }

    /// Two identical rows the bank left without an id, and a third one in a
    /// later statement that overlaps the first.
    #[test]
    fn rows_with_an_id_from_their_content_are_not_stored_twice() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let nth = |n: u8| mk(&format!("csv:50860bac7c7004a4#{n}"), "-6.50");
        assert_eq!(raw_insert_batch(&mut conn, acc, &[nth(1), nth(2)]), (2, 0));

        let overlapping = [nth(1), nth(2), nth(3)];
        let keys: Vec<_> = overlapping
            .iter()
            .map(|t| key(t.ofx_fitid.as_deref().unwrap(), &t.date, &t.amount))
            .collect();
        let found = super::existing_keys(&conn, acc, &keys).unwrap();
        let ids: Vec<_> = found.iter().map(|k| k.ofx_fitid.as_str()).collect();
        assert_eq!(ids, ["csv:50860bac7c7004a4#1", "csv:50860bac7c7004a4#2"]);
        assert_eq!(raw_insert_batch(&mut conn, acc, &overlapping), (1, 2));
    }

    /// The parser adds the date to a FITID only when the file repeats it on
    /// another day, so one row is `X` in a short statement and `X#<date>` in
    /// a longer one that overlaps it — in either import order.
    #[test]
    fn a_row_is_recognized_whether_or_not_its_fitid_carries_the_date() {
        let conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        insert_tx(&conn, acc, Some("X"), "2026-01-05", "-100.00");
        insert_tx(&conn, acc, Some("X#2"), "2026-01-05", "-3.50");
        insert_tx(&conn, acc, Some("Y#2026-01-05"), "2026-01-05", "-7.00");
        insert_tx(&conn, acc, Some("Y#2026-01-05#2"), "2026-01-05", "-8.00");

        let found = super::existing_keys(
            &conn,
            acc,
            &[
                key("X#2026-01-05", "2026-01-05", "-100.00"),
                key("X#2026-01-05#2", "2026-01-05", "-3.50"),
                key("Y", "2026-01-05", "-7.00"),
                key("Y#2", "2026-01-05", "-8.00"),
                key("X#2026-01-20", "2026-01-20", "100.00"),
            ],
        )
        .unwrap();
        let ids: Vec<_> = found.iter().map(|k| k.ofx_fitid.as_str()).collect();
        assert_eq!(ids, ["X#2026-01-05", "X#2026-01-05#2", "Y", "Y#2"]);
    }

    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct SharedIds {
        name: String,
        open: Bill,
        closed: Bill,
        closed_after_open: Found,
        open_after_closed: Found,
    }

    #[derive(serde::Deserialize)]
    struct Bill {
        /// The bank's id, date, amount and text.
        lines: Vec<[String; 4]>,
        /// What the app makes of the bank's ids.
        ids: Vec<String>,
    }

    /// Positions of the rows found already stored.
    #[derive(serde::Deserialize, Debug, PartialEq)]
    struct Found {
        duplicates: Vec<usize>,
        probable: Vec<usize>,
    }

    fn told(tx: NewTransaction, description: &str) -> NewTransaction {
        NewTransaction { description: description.into(), ..tx }
    }

    /// What the user sees, whatever the ids.
    fn seen(conn: &Connection) -> Vec<(String, String, String)> {
        let mut seen: Vec<_> = super::list(conn, &Default::default())
            .unwrap()
            .into_iter()
            .map(|t| (t.date, t.amount, t.description))
            .collect();
        seen.sort();
        seen
    }

    impl Bill {
        fn rows(&self) -> Vec<NewTransaction> {
            let rows = self.lines.iter().zip(&self.ids);
            rows.map(|([_, date, amount, text], id)| told(row(id, date, amount), text)).collect()
        }
    }

    /// Imports as the review does: only what is neither a duplicate nor a probable one.
    fn import(conn: &mut Connection, acc: i64, rows: &[NewTransaction], from_csv: bool) -> Found {
        let keys: Vec<_> = rows
            .iter()
            .map(|t| crate::domain::transaction::TxKey {
                description: t.description.clone(),
                ..key(t.ofx_fitid.as_deref().unwrap(), &t.date, &t.amount)
            })
            .collect();
        let positions = |found: Vec<crate::domain::transaction::TxKey>| -> Vec<usize> {
            let same = |a: &crate::domain::transaction::TxKey, b: &crate::domain::transaction::TxKey| {
                (&a.ofx_fitid, &a.date, &a.amount) == (&b.ofx_fitid, &b.date, &b.amount)
            };
            (0..keys.len()).filter(|&i| found.iter().any(|k| same(k, &keys[i]))).collect()
        };
        let duplicates = positions(super::existing_keys(conn, acc, &keys).unwrap());
        let mut probable = positions(super::probable_duplicates(conn, acc, &keys, from_csv).unwrap());
        probable.retain(|i| !duplicates.contains(i));
        let fresh: Vec<_> = (0..rows.len())
            .filter(|i| !duplicates.contains(i) && !probable.contains(i))
            .map(|i| rows[i].clone())
            .collect();
        let stored = super::insert_batch(conn, acc, &fresh, from_csv).unwrap();
        assert_eq!(stored, (fresh.len() as u32, 0), "a row shown as new was not stored");
        Found { duplicates, probable }
    }

    /// The frontend test of the same name checks that a file gives these ids.
    #[test]
    fn an_open_bill_and_the_closed_one_store_each_transaction_once() {
        let cases: Vec<SharedIds> =
            serde_json::from_str(include_str!("../../../src/lib/import/__fixtures__/shared-ids.json")).unwrap();
        let mut wrong = Vec::new();
        for c in &cases {
            for (order, first, second, expected) in [
                ("closed after open", &c.open, &c.closed, &c.closed_after_open),
                ("open after closed", &c.closed, &c.open, &c.open_after_closed),
            ] {
                let mut conn = fresh_conn();
                let acc = insert_account(&conn, "card", Some("1"));
                import(&mut conn, acc, &first.rows(), false);
                let before = seen(&conn);
                let found = import(&mut conn, acc, &second.rows(), false);
                if found != *expected {
                    wrong.push(format!("{}, {order}: {found:?}, expected {expected:?}", c.name));
                }
                // Nothing is there twice, nor missing.
                let known = |i: &usize| expected.duplicates.contains(i) || expected.probable.contains(i);
                let mut after = before;
                let rows = second.rows();
                let new = (0..rows.len()).filter(|i| !known(i)).map(|i| &rows[i]);
                after.extend(new.map(|t| (t.date.clone(), t.amount.clone(), t.description.clone())));
                after.sort();
                if seen(&conn) != after {
                    wrong.push(format!("{}, {order}: stored {:?}", c.name, seen(&conn)));
                }
                // Not even when both files come in again.
                for bill in [first, second] {
                    import(&mut conn, acc, &bill.rows(), false);
                }
                if seen(&conn) != after {
                    wrong.push(format!("{}, {order}: a third import added rows", c.name));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    fn rows(rows: &[(&str, &str, &str)]) -> Vec<NewTransaction> {
        rows.iter().map(|(fitid, date, amount)| row(fitid, date, amount)).collect()
    }

    fn found(duplicates: &[usize], probable: &[usize]) -> Found {
        Found { duplicates: duplicates.to_vec(), probable: probable.to_vec() }
    }

    /// Every form earlier versions stored, one transaction twice among them.
    #[test]
    fn a_history_stored_under_any_position_adds_nothing_twice() {
        let (day, other_day) = ("2026-01-05", "2026-01-20");
        let histories = [
            [("X", day, "-50.00"), ("X#2", day, "-1.75"), ("X", other_day, "50.00")],
            [("X#2", day, "-50.00"), ("X", day, "-1.75"), ("X", other_day, "50.00")],
            [("X#2026-01-05", day, "-50.00"), ("X#2026-01-05#2", day, "-1.75"), ("X#2026-01-20", other_day, "50.00")],
            [("X#2026-01-05#2", day, "-50.00"), ("X#2026-01-05", day, "-1.75"), ("X", other_day, "50.00")],
            [("X#2", day, "-50.00"), ("X#2026-01-05#2", day, "-1.75"), ("X", other_day, "50.00")],
        ];
        for stored in &histories {
            for file in &histories {
                let mut conn = fresh_conn();
                let acc = insert_account(&conn, "card", Some("1"));
                super::insert_batch(&mut conn, acc, &rows(stored), false).unwrap();
                let twice = row("X#3", day, "-1.75");
                super::insert_batch(&mut conn, acc, &[twice], false).unwrap();
                assert_eq!(
                    import(&mut conn, acc, &rows(file), false),
                    found(&[0, 1, 2], &[]),
                    "{file:?} after {stored:?}"
                );
            }
        }
    }

    /// Mercado Pago's repeats are numbered as an OFX's; Nubank's are left alone.
    #[test]
    fn a_csv_with_the_banks_ids_is_matched_the_same_way() {
        for (first_csv, second_csv) in [(true, true), (true, false), (false, true)] {
            let mut conn = fresh_conn();
            let acc = insert_account(&conn, "account", None);
            let first = [("7", "2026-03-05", "-1.75"), ("7#2", "2026-03-05", "-50.00"), ("8", "2026-03-05", "-9.00")];
            let second = [
                ("7", "2026-03-05", "-50.00"),
                ("7#2", "2026-03-05", "-1.75"),
                ("7#3", "2026-03-05", "-1.75"),
                ("8", "2026-03-06", "-9.00"),
            ];
            import(&mut conn, acc, &rows(&first), first_csv);
            assert_eq!(import(&mut conn, acc, &rows(&second), second_csv), found(&[0, 1], &[3]));
        }
    }

    /// The day is part of the id, and it could be the next day's bus fare.
    #[test]
    fn a_row_with_an_id_from_its_content_is_new_on_another_day() {
        for from_csv in [true, false] {
            let mut conn = fresh_conn();
            let acc = insert_account(&conn, "card", None);
            import(&mut conn, acc, &rows(&[("csv:aaaa#1", "2026-03-05", "-5.00")]), from_csv);
            let next_day = rows(&[("csv:bbbb#1", "2026-03-06", "-5.00")]);
            assert_eq!(import(&mut conn, acc, &next_day, from_csv), found(&[], &[]));
        }
    }

    #[test]
    fn a_day_moved_by_up_to_five_is_probable() {
        for (day, probable) in [
            ("2026-02-22", &[][..]),
            ("2026-02-23", &[0]),
            ("2026-03-05", &[0]),
            ("2026-03-06", &[]),
        ] {
            let mut conn = fresh_conn();
            let acc = insert_account(&conn, "card", Some("1"));
            import(&mut conn, acc, &rows(&[("X", "2026-02-28", "-50.00")]), false);
            assert_eq!(import(&mut conn, acc, &rows(&[("X", day, "-50.00")]), false), found(&[], probable), "{day}");
        }
    }

    #[test]
    fn a_stored_row_accounts_for_one_moved_row_only_and_the_nearest() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "card", Some("1"));
        import(&mut conn, acc, &rows(&[("X", "2026-03-05", "-50.00")]), false);
        let file = rows(&[("X#2026-03-08", "2026-03-08", "-50.00"), ("X#2026-03-06", "2026-03-06", "-50.00")]);
        assert_eq!(import(&mut conn, acc, &file, false), found(&[], &[1]));
    }

    /// The user looked at it and says it is another transaction.
    #[test]
    fn a_probable_duplicate_can_be_stored_and_is_then_a_duplicate() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "card", Some("1"));
        import(&mut conn, acc, &rows(&[("X", "2026-03-05", "-50.00")]), false);
        let moved = rows(&[("X", "2026-03-06", "-50.00")]);
        assert_eq!(import(&mut conn, acc, &moved, false), found(&[], &[0]));
        assert_eq!(super::insert_batch(&mut conn, acc, &moved, false).unwrap(), (1, 0));
        assert_eq!(import(&mut conn, acc, &moved, false), found(&[0], &[]));
    }

    /// The accents of a file read before they were decoded right.
    #[test]
    fn the_same_id_day_and_amount_with_another_text_is_a_duplicate() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "account", Some("1"));
        let tx = row("X", "2026-03-05", "-50.00");
        import(&mut conn, acc, &[told(tx.clone(), "PADARIA PÃ£O")], false);
        assert_eq!(import(&mut conn, acc, &[told(tx, "PADARIA PÃO")], false), found(&[0], &[]));
    }

    /// `X` belongs to the bakery, and `X#2` to a row of the same file.
    #[test]
    fn a_new_row_whose_id_is_taken_gets_a_free_position() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "account", Some("1"));
        let (one, two) = (row("X", "2026-03-05", "-5.00"), row("X#2", "2026-03-05", "-5.00"));
        super::insert_batch(&mut conn, acc, &[told(one.clone(), "PADARIA")], false).unwrap();
        let new = [told(one, "CAFE"), told(two, "BANCA")];
        assert_eq!(super::insert_batch(&mut conn, acc, &new, false).unwrap(), (2, 0));
        assert_eq!(super::insert_batch(&mut conn, acc, &new[1..], false).unwrap(), (0, 1));
        let mut ids: Vec<_> = super::list(&conn, &Default::default())
            .unwrap()
            .into_iter()
            .map(|t| (t.ofx_fitid.unwrap(), t.description))
            .collect();
        ids.sort();
        let expected = [("X", "PADARIA"), ("X#2", "BANCA"), ("X#3", "CAFE")];
        assert_eq!(ids, expected.map(|(id, text)| (id.to_string(), text.to_string())));
    }

    /// `#1` and long numbers are never the app's on a bank's id, so they are part of it.
    #[test]
    fn ids_that_only_look_numbered_are_different_ids() {
        for (a, b) in [("PIX#1", "PIX"), ("PIX#10001", "PIX#10002"), ("PIX#02", "PIX"), ("PIX#2026-01-01", "PIX")] {
            let mut conn = fresh_conn();
            let acc = insert_account(&conn, "account", Some("1"));
            import(&mut conn, acc, &rows(&[(a, "2026-03-05", "-50.00")]), false);
            let other = rows(&[(b, "2026-03-05", "-50.00")]);
            assert_eq!(import(&mut conn, acc, &other, false), found(&[], &[]), "{a} {b}");
        }
    }

    #[test]
    fn same_fitid_different_amount_is_not_duplicate() {
        // Real Nubank case: a purchase (DEBIT -108.14) and its refund
        // (CREDIT +108.14) share a FITID but have opposite signs. With the
        // composite UNIQUE both must be inserted — they are not duplicates.
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let mut original = mk("SHARED", "-108.14");
        original.date = "2026-03-17".into();
        let mut estorno = mk("SHARED", "108.14");
        estorno.date = "2026-04-18".into();
        let (ins, skip) = raw_insert_batch(&mut conn, acc, &[original, estorno]);
        assert_eq!(ins, 2, "compra original e estorno coexistem");
        assert_eq!(skip, 0);
    }

    #[test]
    fn top_expenses_filters_orders_and_limits() {
        // 4 outflows + 1 inflow + 1 transfer. Top 2 must return only the two
        // largest outflows by absolute value, descending; the inflow and the
        // transfer are excluded.
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let mut e1 = mk("F1", "-50.00");
        e1.date = "2026-04-10".into();
        let mut e2 = mk("F2", "-200.00");
        e2.date = "2026-04-12".into();
        let mut e3 = mk("F3", "-30.00");
        e3.date = "2026-04-15".into();
        let mut e4 = mk("F4", "-150.00");
        e4.date = "2026-04-20".into();
        let mut inc = mk("F5", "1000.00");
        inc.date = "2026-04-22".into();
        let mut transfer = mk("F6", "-300.00");
        transfer.date = "2026-04-22".into();
        raw_insert_batch(&mut conn, acc, &[e1, e2, e3, e4, inc, transfer]);

        // Marks F6 as kind='transfer' (credit-card bill payment).
        conn.execute(
            "UPDATE transactions SET category_id = (
                SELECT id FROM categories WHERE name = 'Transferências'
             ) WHERE ofx_fitid = 'F6'",
            [],
        )
        .unwrap();

        let mut stmt = conn
            .prepare(
                "SELECT t.ofx_fitid FROM transactions t
                 LEFT JOIN categories c ON c.id = t.category_id
                 WHERE t.date LIKE ?1
                   AND CAST(t.amount AS REAL) < 0
                   AND COALESCE(c.kind, '') != 'transfer'
                 ORDER BY CAST(t.amount AS REAL) ASC
                 LIMIT ?2",
            )
            .unwrap();
        let hits: Vec<String> = stmt
            .query_map(params!["2026-04-%", 2i64], |r| {
                r.get::<_, Option<String>>(0)
            })
            .unwrap()
            .filter_map(|r| r.ok().flatten())
            .collect();

        assert_eq!(
            hits,
            vec!["F2".to_string(), "F4".to_string()],
            "must return F2 (-200) and F4 (-150), in that order; no F5 (income) and no F6 (transfer)"
        );
    }

    #[test]
    fn same_fitid_same_amount_same_date_is_duplicate() {
        // Two rows identical in (fitid, date, amount) still count as duplicates
        // — INSERT OR IGNORE drops the second.
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs = vec![mk("F1", "10.00"), mk("F1", "10.00")];
        let (ins, skip) = raw_insert_batch(&mut conn, acc, &txs);
        assert_eq!(ins, 1);
        assert_eq!(skip, 1);
    }

    #[test]
    fn list_transactions_filter_by_month() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let mut a = mk("F1", "10.00");
        a.date = "2026-03-15".into();
        let mut b = mk("F2", "-5.00");
        b.date = "2026-04-02".into();
        raw_insert_batch(&mut conn, acc, &[a, b]);

        let mut stmt = conn
            .prepare(
                "SELECT id FROM transactions WHERE account_id = ?1 AND date LIKE ?2 ORDER BY date DESC",
            )
            .unwrap();
        let ids: Vec<i64> = stmt
            .query_map(params![acc, "2026-03-%"], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(ids.len(), 1, "only March transaction should match");
    }

    #[test]
    fn limit_clause_caps_result_count() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs = vec![mk("F1", "10.00"), mk("F2", "20.00"), mk("F3", "30.00")];
        raw_insert_batch(&mut conn, acc, &txs);

        let mut stmt = conn
            .prepare("SELECT id FROM transactions ORDER BY date DESC, id DESC LIMIT 2")
            .unwrap();
        let rows: Vec<i64> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        assert_eq!(rows.len(), 2);
    }

    #[test]
    fn list_transactions_filter_by_q_matches_description_and_notes() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs = vec![mk("F1", "10"), mk("F2", "20"), mk("F3", "30")];
        raw_insert_batch(&mut conn, acc, &txs);
        conn.execute(
            "UPDATE transactions SET notes = 'pay uber later' WHERE ofx_fitid = 'F2'",
            [],
        )
        .unwrap();
        conn.execute(
            "UPDATE transactions SET description = 'UBER TRIP' WHERE ofx_fitid = 'F3'",
            [],
        )
        .unwrap();

        let mut stmt = conn
            .prepare(
                "SELECT ofx_fitid FROM transactions
                 WHERE LOWER(description) LIKE ?1 OR LOWER(COALESCE(notes, '')) LIKE ?1
                 ORDER BY id",
            )
            .unwrap();
        let hits: Vec<String> = stmt
            .query_map(params!["%uber%"], |r| r.get::<_, Option<String>>(0))
            .unwrap()
            .filter_map(|r| r.ok().flatten())
            .collect();

        assert_eq!(hits, vec!["F2".to_string(), "F3".to_string()]);
    }

    #[test]
    fn update_transaction_category_changes_value() {
        let mut conn = fresh_conn();
        let acc = insert_account(&conn, "test", Some("ACC1"));
        let txs = vec![mk("F1", "10")];
        raw_insert_batch(&mut conn, acc, &txs);
        let tx_id: i64 = conn
            .query_row(
                "SELECT id FROM transactions WHERE ofx_fitid = 'F1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let cat_id: i64 = conn
            .query_row(
                "SELECT id FROM categories WHERE name = 'Mercado'",
                [],
                |r| r.get(0),
            )
            .unwrap();

        conn.execute(
            "UPDATE transactions SET category_id = ?1 WHERE id = ?2",
            params![cat_id, tx_id],
        )
        .unwrap();

        let stored: i64 = conn
            .query_row(
                "SELECT category_id FROM transactions WHERE id = ?1",
                params![tx_id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(stored, cat_id);
    }
}
