use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

use chrono::{DateTime, Local};
use rusqlite::backup::Progress;
use rusqlite::{Connection, DatabaseName};
use tauri::State;

use crate::db::{migrations, Db};
use crate::error::{AppError, AppResult};

const SQLITE_HEADER: &[u8; 16] = b"SQLite format 3\x00";

/// Returns the absolute path of the active SQLite DB file as a string.
#[tauri::command]
#[specta::specta]
pub fn db_path(db: State<'_, Db>) -> AppResult<String> {
    Ok(db.path.display().to_string())
}

/// Reads a file's raw bytes. Used by OFX drag-and-drop: Tauri's drop event
/// delivers only the path, not the contents.
#[tauri::command]
#[specta::specta]
pub fn read_file_bytes(path: String) -> AppResult<Vec<u8>> {
    Ok(fs::read(&path)?)
}

/// Write a consistent copy of the active DB to `destination`.
#[tauri::command]
#[specta::specta]
pub fn export_backup(db: State<'_, Db>, destination: String) -> AppResult<String> {
    let dest = PathBuf::from(&destination);
    let conn = db.conn.lock().expect("db mutex poisoned");
    export_to(&conn, &db.path, &dest)?;
    Ok(dest.display().to_string())
}

/// Replace the active DB's contents with the backup at `source`. Frontend
/// should prompt the user to restart the app after this call.
#[tauri::command]
#[specta::specta]
pub fn restore_backup(db: State<'_, Db>, source: String) -> AppResult<()> {
    let mut conn = db.conn.lock().expect("db mutex poisoned");
    restore_from(&mut conn, &db.path, &PathBuf::from(&source), Local::now())?;
    Ok(())
}

fn export_to(conn: &Connection, db_path: &Path, dest: &Path) -> AppResult<()> {
    refuse_live_file(db_path, dest)?;
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    // `VACUUM INTO` refuses a file that already exists, and the save dialog can
    // pick one: write beside it and rename, so a failure never leaves a
    // half-written backup in its place.
    let partial = dest.with_extension("partial");
    let _ = fs::remove_file(&partial);
    conn.execute("VACUUM INTO ?1", [partial.to_string_lossy()])?;
    fs::rename(&partial, dest)?;
    Ok(())
}

/// Goes through SQLite's backup API on the open connection instead of copying
/// over the file: the connection keeps its cache and handles across a file
/// copy, so a later write or checkpoint would mix the old database into the
/// restored one.
///
/// Returns where the data being replaced was saved: beside the database, one
/// dated file per restore, so a later restore never overwrites an earlier copy.
fn restore_from(
    conn: &mut Connection,
    db_path: &Path,
    src: &Path,
    now: DateTime<Local>,
) -> AppResult<PathBuf> {
    refuse_live_file(db_path, src)?;
    validate_sqlite_file(src)?;
    validate_finoinc_db(src)?;
    let safety_copy = reserve_safety_copy(db_path, now)?;
    if let Err(e) = export_to(conn, db_path, &safety_copy) {
        let _ = fs::remove_file(&safety_copy);
        return Err(e);
    }
    conn.restore(DatabaseName::Main, src, None::<fn(Progress)>)?;
    // A backup from an older release has an older schema.
    migrations::apply(conn)?;
    Ok(safety_copy)
}

/// Creates the empty file the safety copy will replace. The time alone does not
/// make a name unique, since the clock can go back, so a taken one gets a number.
/// Creating the file is what claims the name: checking first would leave a gap.
fn reserve_safety_copy(db_path: &Path, now: DateTime<Local>) -> AppResult<PathBuf> {
    let stamp = now.format("%Y%m%d-%H%M%S%.3f");
    let mut name = format!("finoinc-before-restore-{stamp}.db");
    let mut n = 1;
    loop {
        let path = db_path.with_file_name(&name);
        match fs::File::create_new(&path) {
            Ok(_) => return Ok(path),
            Err(e) if e.kind() == ErrorKind::AlreadyExists => {
                n += 1;
                name = format!("finoinc-before-restore-{stamp}-{n}.db");
            }
            Err(e) => return Err(e.into()),
        }
    }
}

/// Copying the database onto itself truncates it to zero bytes.
fn refuse_live_file(db_path: &Path, other: &Path) -> AppResult<()> {
    let same = match (fs::canonicalize(db_path), fs::canonicalize(other)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if same {
        return Err(AppError::Invalid(
            "the backup cannot be the app's own database file".into(),
        ));
    }
    Ok(())
}

fn validate_sqlite_file(path: &Path) -> AppResult<()> {
    let mut file = fs::File::open(path)?;
    let mut header = [0u8; 16];
    let n = file.read(&mut header)?;
    if n < 16 || &header != SQLITE_HEADER {
        return Err(AppError::Invalid(format!(
            "{} is not a valid SQLite 3 file",
            path.display()
        )));
    }
    Ok(())
}

/// Restoring replaces every table, so any other app's SQLite file would wipe
/// the user's data and report success. The first migration is recorded in
/// every Finoinc database, however old.
fn validate_finoinc_db(path: &Path) -> AppResult<()> {
    let ours = Connection::open(path)?
        .query_row("SELECT 1 FROM _migrations WHERE name = '0001_init'", [], |_| Ok(()))
        .is_ok();
    if !ours {
        return Err(AppError::Invalid(format!(
            "{} is not a Finoinc backup",
            path.display()
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// A folder of its own for each test: restoring writes beside the database.
    fn tmpdir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("finoinc-backup-test-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn validate_accepts_real_sqlite_file() {
        let dir = tmpdir("valid");
        let path = dir.join("ok.db");
        let conn = Connection::open(&path).unwrap();
        migrations::apply(&conn).unwrap();
        crate::db::seed_from_pack(&conn, &crate::locale::LocalePack::embedded_pt_br()).unwrap();
        drop(conn);

        validate_sqlite_file(&path).expect("valid sqlite should pass");
    }

    #[test]
    fn validate_rejects_random_file() {
        let dir = tmpdir("random");
        let path = dir.join("nope.bin");
        let mut f = fs::File::create(&path).unwrap();
        f.write_all(b"not a sqlite file at all").unwrap();
        drop(f);

        let r = validate_sqlite_file(&path);
        assert!(r.is_err());
    }

    /// A WAL-mode database with one account named `name`, like the live one.
    fn db_with_account(path: &Path, name: &str) -> Connection {
        let conn = Connection::open(path).unwrap();
        conn.pragma_update(None, "journal_mode", "WAL").unwrap();
        migrations::apply(&conn).unwrap();
        conn.execute(
            "INSERT INTO accounts (name, kind) VALUES (?1, 'checking')",
            [name],
        )
        .unwrap();
        conn
    }

    fn account_names(conn: &Connection) -> Vec<String> {
        let mut stmt = conn.prepare("SELECT name FROM accounts ORDER BY id").unwrap();
        stmt.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
    }

    /// Overwriting the file under the open connection let a later write or
    /// checkpoint mix pages of the old database into the restored one.
    #[test]
    fn restore_replaces_the_live_database_and_later_writes_land_on_it() {
        let dir = tmpdir("replace");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "old");
        drop(db_with_account(&backup_path, "restored"));

        restore_from(&mut live, &live_path, &backup_path, Local::now()).unwrap();
        live.execute("INSERT INTO accounts (name, kind) VALUES ('after', 'checking')", [])
            .unwrap();
        assert_eq!(account_names(&live), ["restored", "after"]);
        drop(live);

        let reopened = Connection::open(&live_path).unwrap();
        assert_eq!(account_names(&reopened), ["restored", "after"]);
    }

    #[test]
    fn restore_brings_an_older_backup_up_to_the_current_schema() {
        let dir = tmpdir("schema");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "live");
        {
            let old = Connection::open(&backup_path).unwrap();
            old.execute_batch(include_str!("../../migrations/0001_init.sql")).unwrap();
            old.execute_batch(
                "CREATE TABLE _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT (datetime('now')));
                 INSERT INTO _migrations (name) VALUES ('0001_init');",
            )
            .unwrap();
        }

        restore_from(&mut live, &live_path, &backup_path, Local::now()).unwrap();
        let has_patterns: bool = live
            .query_row(
                "SELECT 1 FROM sqlite_master WHERE name = 'rule_patterns'",
                [],
                |_| Ok(true),
            )
            .unwrap_or(false);
        assert!(has_patterns, "migrations did not run on the restored backup");
    }

    /// A backup made while CSVs could be mapped by hand has their tables.
    #[test]
    fn restore_accepts_a_backup_with_saved_csv_formats() {
        let dir = tmpdir("csv-formats");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "live");
        db_with_account(&backup_path, "mapped")
            .execute_batch(concat!(
                include_str!("../../migrations/0020_csv_formats.sql"),
                "DELETE FROM _migrations WHERE name = '0022_drop_csv_formats';
                 INSERT INTO csv_formats (id, name, kind, signature, spec) VALUES ('mine', 'My bank', 'checking', 'a|b', '{}');
                 INSERT INTO csv_format_accounts (format_id, account_id) VALUES ('mine', 1);",
            ))
            .unwrap();

        restore_from(&mut live, &live_path, &backup_path, Local::now()).unwrap();
        assert_eq!(account_names(&live), ["mapped"]);
        let left: i64 = live
            .query_row("SELECT COUNT(*) FROM sqlite_master WHERE name LIKE 'csv_format%'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(left, 0);
    }

    /// Copying a file onto itself truncates it to zero bytes.
    #[test]
    fn restore_refuses_the_live_database_itself() {
        let dir = tmpdir("self-restore");
        let live_path = dir.join("live.db");
        let mut live = db_with_account(&live_path, "keep");
        assert!(restore_from(&mut live, &live_path, &live_path, Local::now()).is_err());
        assert_eq!(account_names(&live), ["keep"]);
    }

    #[test]
    fn export_refuses_to_overwrite_the_live_database() {
        let dir = tmpdir("self-export");
        let live_path = dir.join("live.db");
        let live = db_with_account(&live_path, "keep");
        assert!(export_to(&live, &live_path, &live_path).is_err());
        assert_eq!(account_names(&live), ["keep"]);
    }

    /// The save dialog lets the user pick an existing file to replace.
    #[test]
    fn export_replaces_an_existing_file_with_a_full_copy() {
        let dir = tmpdir("export");
        let live_path = dir.join("live.db");
        let dest = dir.join("dest.db");
        fs::write(&dest, b"previous backup").unwrap();
        let live = db_with_account(&live_path, "exported");

        export_to(&live, &live_path, &dest).unwrap();
        let copy = Connection::open(&dest).unwrap();
        assert_eq!(account_names(&copy), ["exported"]);
    }

    #[test]
    fn restore_refuses_a_database_that_is_not_finoincs_and_keeps_the_data() {
        let dir = tmpdir("foreign");
        let live_path = dir.join("live.db");
        let foreign_path = dir.join("foreign.db");
        let mut live = db_with_account(&live_path, "mine");
        Connection::open(&foreign_path)
            .unwrap()
            .execute_batch("CREATE TABLE bookmarks (url TEXT);")
            .unwrap();

        assert!(restore_from(&mut live, &live_path, &foreign_path, Local::now()).is_err());
        assert_eq!(account_names(&live), ["mine"]);
    }

    /// Picking the wrong backup must not be the end of the current data.
    #[test]
    fn restore_first_saves_a_copy_of_the_current_data() {
        let dir = tmpdir("safety");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "current");
        drop(db_with_account(&backup_path, "restored"));

        let safety_copy = restore_from(&mut live, &live_path, &backup_path, Local::now()).unwrap();
        assert_eq!(account_names(&live), ["restored"]);
        assert_eq!(account_names(&Connection::open(&safety_copy).unwrap()), ["current"]);
    }

    /// The clock can show the same time twice: it goes back when daylight saving
    /// ends or the time is corrected.
    #[test]
    fn restores_at_the_same_instant_each_keep_their_own_copy() {
        let dir = tmpdir("same-instant");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "first");
        drop(db_with_account(&backup_path, "second"));
        let now = Local::now();

        let first_copy = restore_from(&mut live, &live_path, &backup_path, now).unwrap();
        let second_copy = restore_from(&mut live, &live_path, &backup_path, now).unwrap();

        assert_eq!(account_names(&Connection::open(&first_copy).unwrap()), ["first"]);
        assert_eq!(account_names(&Connection::open(&second_copy).unwrap()), ["second"]);
    }

    /// An empty file with a safety copy's name would pass for the user's data.
    #[test]
    fn a_restore_that_cannot_save_a_copy_keeps_the_data_and_leaves_no_empty_copy() {
        let dir = tmpdir("no-copy");
        let live_path = dir.join("live.db");
        let backup_path = dir.join("backup.db");
        let mut live = db_with_account(&live_path, "current");
        drop(db_with_account(&backup_path, "restored"));
        let now = Local::now();
        // A folder where the copy is first written makes saving it fail.
        let copy_name = format!("finoinc-before-restore-{}", now.format("%Y%m%d-%H%M%S%.3f"));
        fs::create_dir(dir.join(format!("{copy_name}.partial"))).unwrap();

        assert!(restore_from(&mut live, &live_path, &backup_path, now).is_err());
        assert_eq!(account_names(&live), ["current"]);
        assert!(!dir.join(format!("{copy_name}.db")).exists());
    }
}
