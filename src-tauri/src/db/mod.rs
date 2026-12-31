use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::functions::FunctionFlags;
use rusqlite::types::Value;
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};
use crate::locale::LocalePack;

pub mod migrations;

pub struct Db {
    pub conn: Mutex<Connection>,
    pub path: PathBuf,
    /// `true` when this process created a brand-new database. The caller seeds
    /// a fresh DB from the active pack; existing DBs are left untouched.
    pub fresh: bool,
}

const DB_FILE: &str = "finoinc.db";
/// Data dir and database name from before the app was renamed to Finoinc.
const LEGACY_DIR: &str = "app.finan";
const LEGACY_DB_FILE: &str = "finan.db";

/// Copies the pre-rename data dir into the current one on first launch, so an
/// existing user keeps their data after the bundle identifier changed. The
/// legacy dir is left untouched as a backup. No-op once the new DB exists.
pub fn adopt_legacy_data(app: &AppHandle) -> AppResult<()> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Path(e.to_string()))?;
    copy_legacy_dir(&dir.with_file_name(LEGACY_DIR), &dir)
}

fn copy_legacy_dir(legacy: &Path, dir: &Path) -> AppResult<()> {
    if dir.join(DB_FILE).exists() || !legacy.join(LEGACY_DB_FILE).is_file() {
        return Ok(());
    }
    std::fs::create_dir_all(dir)?;
    // With no DB here, any sidecar is left over from an interrupted copy and
    // may be older than the legacy DB; SQLite would replay it on open.
    for ext in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(dir.join(format!("{DB_FILE}{ext}")));
    }
    for entry in std::fs::read_dir(legacy)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if !entry.file_type()?.is_file() || name == ".DS_Store" || name == LEGACY_DB_FILE {
            continue;
        }
        let target = match name.strip_prefix(LEGACY_DB_FILE) {
            Some(suffix) => format!("{DB_FILE}{suffix}"),
            None => name,
        };
        std::fs::copy(entry.path(), dir.join(target))?;
    }
    // The main DB goes last, through a rename: its presence is what marks the
    // copy as done, so an interrupted copy is redone on the next launch.
    let tmp = dir.join(format!("{DB_FILE}.partial"));
    std::fs::copy(legacy.join(LEGACY_DB_FILE), &tmp)?;
    std::fs::rename(&tmp, dir.join(DB_FILE))?;
    Ok(())
}

/// SQLite's built-in `lower()` folds ASCII only, while matching elsewhere in
/// Rust folds every letter; every rule-matching `instr(LOWER(...), ...)` goes through
/// this one instead, so "água" matches "ÁGUA" everywhere. No index uses
/// `lower()`, which is what makes replacing it safe.
pub fn register_functions(conn: &Connection) -> AppResult<()> {
    conn.create_scalar_function(
        "lower",
        1,
        FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC,
        |ctx| Ok(ctx.get::<Option<String>>(0)?.map(|s| s.to_lowercase())),
    )?;
    Ok(())
}

pub fn init(app: &AppHandle) -> AppResult<Db> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| AppError::Path(e.to_string()))?;

    std::fs::create_dir_all(&dir)?;
    let path = dir.join(DB_FILE);

    let conn = Connection::open(&path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    register_functions(&conn)?;

    let fresh = migrations::apply(&conn)?;

    Ok(Db {
        conn: Mutex::new(conn),
        path,
        fresh,
    })
}

/// Seed a **fresh** database with the country's categories and rules, naming the
/// categories in the active language. Categories are matched
/// by their stable `key`: a row with a matching key is updated in place, and a
/// key with no matching row is inserted. Migrations seed no rows of their own
/// (a fresh DB's `categories` table starts empty), so every call currently
/// takes the insert path — but matching by key first keeps the function safe
/// to call again against a DB that already has some category rows, instead of
/// hitting a UNIQUE violation. Seed rules are inserted mapped by category key,
/// skipping patterns already present. Safe to call only on a fresh DB (never
/// overwrites user edits).
pub fn seed_from_pack(conn: &Connection, pack: &LocalePack) -> AppResult<()> {
    for c in &pack.country.categories {
        let name = pack.category_name(&c.key);
        let updated = conn.execute(
            "UPDATE categories
                SET name = ?2, color_token = ?3, kind = ?4, is_investment = ?5
              WHERE key = ?1",
            params![c.key, name, c.color_token, c.kind, c.is_investment],
        )?;
        if updated == 0 {
            conn.execute(
                "INSERT INTO categories (key, name, color_token, kind, is_investment)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![c.key, name, c.color_token, c.kind, c.is_investment],
            )?;
        }
    }

    for r in &pack.country.rules.seed_rules {
        // A seeded rule starts with a single snippet; more are added from the
        // Rules screen.
        let inserted = conn.execute(
            "INSERT INTO rules (category_id, priority, due_day, display_name)
             SELECT c.id, ?1, NULL, ?2 FROM categories c
             WHERE c.key = ?3
               AND NOT EXISTS (
                   SELECT 1 FROM rule_patterns WHERE pattern = ?4
               )",
            params![r.priority, r.display_name, r.category, r.pattern],
        )?;
        if inserted > 0 {
            conn.execute(
                "INSERT INTO rule_patterns (rule_id, pattern) VALUES (?1, ?2)",
                params![conn.last_insert_rowid(), r.pattern],
            )?;
        }
    }

    Ok(())
}

/// True when the database is still exactly what `seeded_from` put there:
/// nothing imported, no bill marked paid, and every category and rule as the
/// pack seeded it. Anything the user set up before their first import — a
/// renamed category, a rule with a due day — makes it not pristine, so a
/// language switch never reseeds over it.
fn is_pristine(conn: &Connection, seeded_from: &LocalePack) -> AppResult<bool> {
    if holds_user_data(conn)? {
        return Ok(false);
    }
    let expected = Connection::open_in_memory()?;
    migrations::apply(&expected)?;
    seed_from_pack(&expected, seeded_from)?;
    Ok(seed_snapshot(conn)? == seed_snapshot(&expected)?)
}

fn holds_user_data(conn: &Connection) -> AppResult<bool> {
    for table in ["accounts", "transactions", "bill_settlements"] {
        let rows: i64 = conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))?;
        if rows > 0 {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Renames the starting categories to the language of `next`, while the
/// database is still exactly what `current` seeded. Once the user imported or
/// edited anything, their data stays as it is.
pub fn switch_language(
    conn: &mut Connection,
    current: &LocalePack,
    next: &LocalePack,
) -> AppResult<()> {
    if is_pristine(conn, current)? {
        reseed_from_pack(conn, next)?;
    }
    Ok(())
}

/// [`seed_fingerprint`] of a database seeded by the English packs that carried
/// US rules, in v0.6.0 and in v0.11.1 to v0.16.3. Only the fingerprints are
/// kept: the rules themselves are gone (docs/adr/0001).
const RETIRED_US_SEEDS: [&str; 2] = [
    "1d9efa7907be6ba5cfd84ad73b85be542306c9bf028a142ce1b551e2806a2706",
    "7c088dff303b95f2d921fc61fc571aaeb05e16a80272a57f6a325208fd90202f",
];

/// Gives the country's rules to a database that an old English pack filled with
/// US ones, if nobody touched it since. Returns whether it did.
pub fn replace_retired_us_seed(conn: &mut Connection, pack: &LocalePack) -> AppResult<bool> {
    if holds_user_data(conn)?
        || !RETIRED_US_SEEDS.contains(&seed_fingerprint(conn)?.as_str())
    {
        return Ok(false);
    }
    reseed_from_pack(conn, pack)?;
    Ok(true)
}

/// A digest of the categories and rules, to recognize a seed without keeping it.
fn seed_fingerprint(conn: &Connection) -> AppResult<String> {
    let mut hash = Sha256::new();
    for row in seed_snapshot(conn)? {
        for value in row {
            match value {
                Value::Null => hash.update("null"),
                Value::Integer(n) => hash.update(n.to_string()),
                Value::Real(n) => hash.update(n.to_string()),
                Value::Text(s) => hash.update(s),
                Value::Blob(b) => hash.update(b),
            }
            hash.update([0]);
        }
        hash.update([1]);
    }
    Ok(format!("{:x}", hash.finalize()))
}

/// Categories and rules without their row ids, which differ between two
/// databases seeded from the same pack.
fn seed_snapshot(conn: &Connection) -> AppResult<Vec<Vec<Value>>> {
    let mut rows = Vec::new();
    for sql in [
        "SELECT key, name, color_token, kind, is_investment FROM categories ORDER BY key, name",
        "SELECT c.key, r.priority, r.due_day, r.display_name, r.pay_lead_months,
                (SELECT group_concat(pattern, char(31))
                   FROM (SELECT pattern FROM rule_patterns WHERE rule_id = r.id ORDER BY pattern))
           FROM rules r JOIN categories c ON c.id = r.category_id
          ORDER BY 1, 6, 2, 3, 4, 5",
    ] {
        let mut stmt = conn.prepare(sql)?;
        let width = stmt.column_count();
        let mut q = stmt.query([])?;
        while let Some(row) = q.next()? {
            rows.push((0..width).map(|i| row.get(i)).collect::<rusqlite::Result<_>>()?);
        }
    }
    Ok(rows)
}

/// Replace seeded data wholesale. Safe ONLY on an untouched DB — the caller
/// checks. Renaming categories by key is not enough on its own: seed rules from
/// a retired pack would survive.
///
/// Runs as one transaction: the three deletes and `seed_from_pack`'s inserts
/// either all land or none do. Without this, a failure partway (a malformed
/// pack, a full disk) could leave the database with zero categories and zero
/// rules — worse than either the old or the new pack — with no way back
/// except another successful reseed.
fn reseed_from_pack(conn: &mut Connection, pack: &LocalePack) -> AppResult<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM rule_patterns", [])?;
    tx.execute("DELETE FROM rules", [])?;
    tx.execute("DELETE FROM categories", [])?;
    seed_from_pack(&tx, pack)?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use std::collections::BTreeSet;

    fn fresh_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrations::apply(&conn).unwrap();
        conn
    }

    fn tmpdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("finoinc-db-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copy_legacy_dir_renames_db_files_and_keeps_the_legacy_dir() {
        let root = tmpdir("legacy");
        let legacy = root.join("app.finan");
        std::fs::create_dir_all(&legacy).unwrap();
        for (name, body) in [("finan.db", "db"), ("finan.db-wal", "wal"), ("active_locale", "pt-BR")] {
            std::fs::write(legacy.join(name), body).unwrap();
        }
        let dir = root.join("app.finoinc");

        copy_legacy_dir(&legacy, &dir).unwrap();

        assert_eq!(std::fs::read_to_string(dir.join("finoinc.db")).unwrap(), "db");
        assert_eq!(std::fs::read_to_string(dir.join("finoinc.db-wal")).unwrap(), "wal");
        assert_eq!(std::fs::read_to_string(dir.join("active_locale")).unwrap(), "pt-BR");
        assert!(!dir.join("finoinc.db.partial").exists());
        assert!(legacy.join("finan.db").exists(), "legacy dir stays as a backup");
    }

    #[test]
    fn copy_legacy_dir_never_overwrites_an_existing_db() {
        let root = tmpdir("existing");
        let legacy = root.join("app.finan");
        let dir = root.join("app.finoinc");
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(legacy.join("finan.db"), "old").unwrap();
        std::fs::write(dir.join("finoinc.db"), "current").unwrap();

        copy_legacy_dir(&legacy, &dir).unwrap();

        assert_eq!(std::fs::read_to_string(dir.join("finoinc.db")).unwrap(), "current");
    }

    /// An interrupted earlier copy can leave a WAL behind; if the old app then
    /// checkpointed it away, replaying the stale one over the newer DB would
    /// roll changes back.
    #[test]
    fn copy_legacy_dir_drops_sidecars_left_by_an_interrupted_copy() {
        let root = tmpdir("stale");
        let legacy = root.join("app.finan");
        let dir = root.join("app.finoinc");
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(legacy.join("finan.db"), "db").unwrap();
        std::fs::write(dir.join("finoinc.db-wal"), "stale").unwrap();
        std::fs::write(dir.join("finoinc.db-shm"), "stale").unwrap();

        copy_legacy_dir(&legacy, &dir).unwrap();

        assert!(!dir.join("finoinc.db-wal").exists());
        assert!(!dir.join("finoinc.db-shm").exists());
    }

    #[test]
    fn copy_legacy_dir_is_a_no_op_without_legacy_data() {
        let root = tmpdir("none");
        let dir = root.join("app.finoinc");

        copy_legacy_dir(&root.join("app.finan"), &dir).unwrap();

        assert!(!dir.exists());
    }

    fn en_us_pack() -> LocalePack {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
        crate::locale::load_pack(Some(&root), "en-US")
    }

    fn category_names(conn: &Connection) -> BTreeSet<String> {
        conn.prepare("SELECT name FROM categories")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn rule_patterns(conn: &Connection) -> BTreeSet<String> {
        conn.prepare("SELECT pattern FROM rule_patterns")
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap()
    }

    fn has(set: &BTreeSet<String>, value: &str) -> bool {
        set.contains(value)
    }

    #[test]
    fn a_new_database_in_english_gets_english_categories_and_brazilian_rules() {
        let conn = fresh_conn();
        seed_from_pack(&conn, &en_us_pack()).unwrap();

        let names = category_names(&conn);
        assert_eq!(names.len(), 13);
        assert!(has(&names, "Groceries") && has(&names, "Dining"), "{names:?}");
        assert!(!has(&names, "Mercado"));

        let patterns = rule_patterns(&conn);
        assert!(has(&patterns, "IFOOD") && has(&patterns, "Pagamento de fatura"));
        assert!(!has(&patterns, "WALMART"));
        let ifood: String = conn
            .query_row(
                "SELECT c.name FROM rule_patterns p JOIN rules r ON r.id = p.rule_id
                 JOIN categories c ON c.id = r.category_id WHERE p.pattern = 'IFOOD'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(ifood, "Dining");
    }

    #[test]
    fn switching_language_on_an_untouched_database_renames_the_categories() {
        let mut conn = fresh_conn();
        seed_from_pack(&conn, &LocalePack::embedded_pt_br()).unwrap();
        let rules = rule_patterns(&conn);

        switch_language(&mut conn, &LocalePack::embedded_pt_br(), &en_us_pack()).unwrap();
        assert!(has(&category_names(&conn), "Groceries"));
        assert!(!has(&category_names(&conn), "Mercado"));
        assert_eq!(rule_patterns(&conn), rules);

        switch_language(&mut conn, &en_us_pack(), &LocalePack::embedded_pt_br()).unwrap();
        assert!(has(&category_names(&conn), "Mercado"));
        assert!(!has(&category_names(&conn), "Groceries"));
        assert_eq!(rule_patterns(&conn), rules);
    }

    /// What a user can do before switching language: import, or edit.
    const USER_CHANGES: [&str; 8] = [
        "INSERT INTO accounts (name) VALUES ('Checking')",
        "INSERT INTO accounts (id, name) VALUES (1, 'Checking');
         INSERT INTO transactions (account_id, date, amount, description)
         VALUES (1, '2026-01-01', '10.00', 'x')",
        "INSERT INTO bill_settlements (rule_id, due_month) VALUES ((SELECT MIN(id) FROM rules), '2026-10')",
        "INSERT INTO categories (name, kind) VALUES ('Viagem', 'expense')",
        "UPDATE categories SET name = 'Feira' WHERE key = 'market'",
        "DELETE FROM categories WHERE key = 'other'",
        "UPDATE rules SET due_day = 10 WHERE id = (SELECT MIN(id) FROM rules)",
        "DELETE FROM rules WHERE id = (SELECT MIN(id) FROM rules)",
    ];

    #[test]
    fn switching_language_changes_nothing_once_the_user_imported_or_edited() {
        for change in USER_CHANGES {
            let mut conn = fresh_conn();
            seed_from_pack(&conn, &LocalePack::embedded_pt_br()).unwrap();
            conn.execute_batch(change).unwrap();
            let before = seed_snapshot(&conn).unwrap();

            switch_language(&mut conn, &LocalePack::embedded_pt_br(), &en_us_pack()).unwrap();

            assert_eq!(seed_snapshot(&conn).unwrap(), before, "after {change}");
        }
    }

    /// A database as the English pack of `version` left it. The pack is gone, so
    /// its seed is frozen in `testdata/`.
    fn retired_us_conn(version: &str) -> Connection {
        let seed: serde_json::Value =
            serde_json::from_str(include_str!("testdata/retired_us_seed.json")).unwrap();
        let conn = fresh_conn();
        for c in seed["categories"].as_array().unwrap() {
            conn.execute(
                "INSERT INTO categories (key, name, color_token, kind, is_investment)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    c["key"].as_str(),
                    c["name"].as_str(),
                    c["color_token"].as_str(),
                    c["kind"].as_str(),
                    c["is_investment"].as_bool()
                ],
            )
            .unwrap();
        }
        for r in seed["rules"].as_array().unwrap() {
            if version == "v0.6.0" && r["since"] != "v0.6.0" {
                continue;
            }
            conn.execute(
                "INSERT INTO rules (category_id, priority, display_name)
                 SELECT id, ?1, ?2 FROM categories WHERE key = ?3",
                params![r["priority"].as_i64(), r["display_name"].as_str(), r["category"].as_str()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO rule_patterns (rule_id, pattern) VALUES (?1, ?2)",
                params![conn.last_insert_rowid(), r["pattern"].as_str()],
            )
            .unwrap();
        }
        conn
    }

    #[test]
    fn an_untouched_database_from_the_old_english_pack_gets_the_brazilian_rules() {
        for version in ["v0.6.0", "v0.11.1"] {
            let mut conn = retired_us_conn(version);
            assert!(has(&rule_patterns(&conn), "WALMART"));

            let replaced = replace_retired_us_seed(&mut conn, &en_us_pack()).unwrap();

            assert!(replaced, "{version}: fingerprint {}", seed_fingerprint(&conn).unwrap());
            let expected = fresh_conn();
            seed_from_pack(&expected, &en_us_pack()).unwrap();
            assert_eq!(seed_snapshot(&conn).unwrap(), seed_snapshot(&expected).unwrap());
            assert!(has(&rule_patterns(&conn), "IFOOD"));
        }
    }

    #[test]
    fn a_used_database_from_the_old_english_pack_is_left_alone() {
        for change in USER_CHANGES {
            let mut conn = retired_us_conn("v0.11.1");
            conn.execute_batch(change).unwrap();
            let before = seed_snapshot(&conn).unwrap();

            assert!(!replace_retired_us_seed(&mut conn, &en_us_pack()).unwrap(), "after {change}");

            assert_eq!(seed_snapshot(&conn).unwrap(), before, "after {change}");
        }
    }

    #[test]
    fn a_brazilian_database_is_never_taken_for_the_old_english_one() {
        for pack in [LocalePack::embedded_pt_br(), en_us_pack()] {
            let mut conn = fresh_conn();
            seed_from_pack(&conn, &pack).unwrap();
            assert!(!replace_retired_us_seed(&mut conn, &pack).unwrap());
        }
    }

    /// Proves the rollback, not just that a transaction wrapper exists: a
    /// pack with one category violating the `kind` CHECK constraint fails
    /// partway through `seed_from_pack`, after the deletes already ran (in
    /// the same, still-uncommitted transaction) and after several earlier
    /// categories in the broken pack were already (re)inserted. The original
    /// pt-BR data must still be there afterward, untouched.
    #[test]
    fn reseed_from_pack_rolls_back_a_failure_partway() {
        let mut conn = fresh_conn();
        let original = LocalePack::embedded_pt_br();
        seed_from_pack(&conn, &original).unwrap();
        let before = seed_snapshot(&conn).unwrap();

        let mut broken = original.clone();
        assert!(
            broken.country.categories.len() > 1,
            "the pt-BR pack needs at least two categories for this test to be meaningful"
        );
        broken.country.categories[1].kind = "bogus".to_string();

        let result = reseed_from_pack(&mut conn, &broken);
        assert!(
            result.is_err(),
            "a CHECK-constraint violation on `kind` must surface as an error"
        );

        assert_eq!(
            seed_snapshot(&conn).unwrap(),
            before,
            "a failed reseed must leave the previous categories and rules intact"
        );
    }
}
