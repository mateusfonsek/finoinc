use rusqlite::{params, Connection};
use tauri::State;

use crate::db::Db;
use crate::domain::account::{Account, NewAccount};
use crate::error::{AppError, AppResult};

fn validate_kind(kind: &str) -> AppResult<()> {
    if !matches!(kind, "checking" | "credit_card") {
        return Err(AppError::Invalid(format!(
            "invalid kind '{kind}' (expected 'checking' or 'credit_card')"
        )));
    }
    Ok(())
}

fn row_to_account(row: &rusqlite::Row) -> rusqlite::Result<Account> {
    Ok(Account {
        id: row.get(0)?,
        name: row.get(1)?,
        bank: row.get(2)?,
        ofx_acctid: row.get(3)?,
        kind: row.get(4)?,
        created_at: row.get(5)?,
    })
}

const SELECT_COLS: &str = "id, name, bank, ofx_acctid, kind, created_at";

#[tauri::command]
#[specta::specta]
pub fn list_accounts(db: State<'_, Db>) -> AppResult<Vec<Account>> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    let sql = format!("SELECT {SELECT_COLS} FROM accounts ORDER BY id");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_account)?;
    rows.collect::<rusqlite::Result<Vec<_>>>()
        .map_err(AppError::from)
}

/// Returns existing account matching `ofx_acctid` if any, otherwise creates one.
/// `kind` is preserved when the account already exists.
#[tauri::command]
#[specta::specta]
pub fn create_or_get_account(db: State<'_, Db>, input: NewAccount) -> AppResult<Account> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    create_or_get(&conn, input)
}

/// An existing account keeps its name and `kind`; its bank is filled in when it
/// had none, and never replaced.
fn create_or_get(conn: &Connection, input: NewAccount) -> AppResult<Account> {
    validate_kind(&input.kind)?;

    if let Some(acctid) = &input.ofx_acctid {
        let sql = format!("SELECT {SELECT_COLS} FROM accounts WHERE ofx_acctid = ?1");
        let existing: Option<Account> = conn
            .query_row(&sql, params![acctid], row_to_account)
            .ok();
        if let Some(account) = existing {
            return match input.bank {
                Some(bank) => fill_bank(conn, account.id, &bank),
                None => Ok(account),
            };
        }
    }

    conn.execute(
        "INSERT INTO accounts (name, bank, ofx_acctid, kind) VALUES (?1, ?2, ?3, ?4)",
        params![input.name, input.bank, input.ofx_acctid, input.kind],
    )?;
    find(conn, conn.last_insert_rowid())
}

/// Records the bank of an account that had none. A known bank is never replaced.
#[tauri::command]
#[specta::specta]
pub fn fill_account_bank(db: State<'_, Db>, account_id: i64, bank: String) -> AppResult<Account> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    fill_bank(&conn, account_id, &bank)
}

fn fill_bank(conn: &Connection, account_id: i64, bank: &str) -> AppResult<Account> {
    conn.execute(
        "UPDATE accounts SET bank = ?1 WHERE id = ?2 AND bank IS NULL",
        params![bank, account_id],
    )?;
    find(conn, account_id)
}

/// Records the number an OFX gives an account that had none, because it was
/// made from a CSV. A number is never replaced, nor given to a second account.
#[tauri::command]
#[specta::specta]
pub fn fill_account_number(db: State<'_, Db>, account_id: i64, acctid: String) -> AppResult<Account> {
    let conn = db.conn.lock().expect("db mutex poisoned");
    fill_acctid(&conn, account_id, &acctid)
}

fn fill_acctid(conn: &Connection, account_id: i64, acctid: &str) -> AppResult<Account> {
    conn.execute(
        "UPDATE accounts SET ofx_acctid = ?1
         WHERE id = ?2 AND ofx_acctid IS NULL
           AND NOT EXISTS (SELECT 1 FROM accounts WHERE ofx_acctid = ?1)",
        params![acctid, account_id],
    )?;
    let account = find(conn, account_id)?;
    if account.ofx_acctid.as_deref() != Some(acctid) {
        return Err(AppError::Invalid(format!(
            "account {account_id} can't take this number: it has another, or another account has it"
        )));
    }
    Ok(account)
}

fn find(conn: &Connection, id: i64) -> AppResult<Account> {
    let sql = format!("SELECT {SELECT_COLS} FROM accounts WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_account)
        .map_err(AppError::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migrations;
    use rusqlite::{params, Connection};

    fn fresh_conn() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        migrations::apply(&conn).unwrap();
        crate::db::seed_from_pack(&conn, &crate::locale::LocalePack::embedded_pt_br()).unwrap();
        conn
    }

    fn create_account_raw(
        conn: &Connection,
        name: &str,
        bank: Option<&str>,
        acctid: Option<&str>,
        kind: &str,
    ) -> i64 {
        conn.execute(
            "INSERT INTO accounts (name, bank, ofx_acctid, kind) VALUES (?1, ?2, ?3, ?4)",
            params![name, bank, acctid, kind],
        )
        .unwrap();
        conn.last_insert_rowid()
    }

    #[test]
    fn list_accounts_returns_empty_initially() {
        let conn = fresh_conn();
        let mut stmt = conn.prepare("SELECT COUNT(*) FROM accounts").unwrap();
        let count: i64 = stmt.query_row([], |r| r.get(0)).unwrap();
        assert_eq!(count, 0);
    }

    /// What an import sends for the statement's account.
    fn imported(bank: Option<&str>, acctid: &str) -> NewAccount {
        NewAccount {
            name: "Name from the statement".into(),
            bank: bank.map(Into::into),
            ofx_acctid: Some(acctid.into()),
            kind: "checking".into(),
        }
    }

    #[test]
    fn create_or_get_returns_existing_when_acctid_matches() {
        let conn = fresh_conn();
        let id = create_account_raw(&conn, "Itau · cc 1", Some("itau"), Some("1"), "checking");

        let found = create_or_get(&conn, imported(Some("itau"), "1")).unwrap();

        assert_eq!(found.id, id);
        assert_eq!(found.name, "Itau · cc 1");
        assert_eq!(found.bank.as_deref(), Some("itau"));
    }

    #[test]
    fn next_import_fills_in_a_missing_bank_and_nothing_else() {
        let conn = fresh_conn();
        let id = create_account_raw(&conn, "My account", None, Some("1"), "credit_card");
        let other = create_account_raw(&conn, "Other", None, Some("2"), "checking");
        conn.execute(
            "INSERT INTO transactions (account_id, date, description, amount, ofx_fitid)
             VALUES (?1, '2026-03-05', 'PADARIA', '-10.00', 'A')",
            params![id],
        )
        .unwrap();

        let returned = create_or_get(&conn, imported(Some("caixa"), "1")).unwrap();
        assert_eq!(returned.bank.as_deref(), Some("caixa"));

        let sql = format!("SELECT {SELECT_COLS} FROM accounts WHERE id = ?1");
        let stored = conn.query_row(&sql, params![id], row_to_account).unwrap();
        assert_eq!(stored.name, "My account");
        assert_eq!(stored.bank.as_deref(), Some("caixa"));
        assert_eq!(stored.ofx_acctid.as_deref(), Some("1"));
        assert_eq!(stored.kind, "credit_card");
        assert_eq!(stored.created_at, returned.created_at);

        let transactions: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM transactions WHERE account_id = ?1",
                params![id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(transactions, 1);

        let untouched = conn.query_row(&sql, params![other], row_to_account).unwrap();
        assert_eq!(untouched.bank, None);
        let accounts: i64 = conn
            .query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(accounts, 2);
    }

    #[test]
    fn an_import_never_changes_a_known_bank() {
        let conn = fresh_conn();
        create_account_raw(&conn, "Itaú", Some("itau"), Some("1"), "checking");

        for bank in [Some("caixa"), None] {
            create_or_get(&conn, imported(bank, "1")).unwrap();
            let stored: Option<String> = conn
                .query_row("SELECT bank FROM accounts WHERE ofx_acctid = '1'", [], |r| r.get(0))
                .unwrap();
            assert_eq!(stored.as_deref(), Some("itau"));
        }
    }

    #[test]
    fn an_account_with_no_bank_gets_the_one_its_csv_came_from() {
        let conn = fresh_conn();
        let id = create_account_raw(&conn, "My card", None, None, "credit_card");
        let other = create_account_raw(&conn, "Other", None, None, "credit_card");

        let filled = fill_bank(&conn, id, "inter").unwrap();

        assert_eq!(filled.bank.as_deref(), Some("inter"));
        assert_eq!(filled.name, "My card");
        assert_eq!(filled.kind, "credit_card");
        assert_eq!(find(&conn, other).unwrap().bank, None);
    }

    #[test]
    fn filling_a_bank_never_replaces_one() {
        let conn = fresh_conn();
        let id = create_account_raw(&conn, "Nubank", Some("nubank"), None, "checking");

        let kept = fill_bank(&conn, id, "inter").unwrap();

        assert_eq!(kept.bank.as_deref(), Some("nubank"));
        assert_eq!(find(&conn, id).unwrap().bank.as_deref(), Some("nubank"));
    }

    #[test]
    fn filling_the_bank_of_a_missing_account_is_an_error() {
        assert!(fill_bank(&fresh_conn(), 99, "inter").is_err());
    }

    #[test]
    fn an_ofx_number_goes_on_the_account_its_csv_made() {
        let conn = fresh_conn();
        let id = create_account_raw(&conn, "My card", Some("nubank"), None, "credit_card");
        let other = create_account_raw(&conn, "Other", Some("nubank"), None, "credit_card");

        let joined = fill_acctid(&conn, id, "123").unwrap();

        assert_eq!(joined.id, id);
        assert_eq!(joined.ofx_acctid.as_deref(), Some("123"));
        assert_eq!(joined.name, "My card");
        assert_eq!(joined.bank.as_deref(), Some("nubank"));
        assert_eq!(joined.kind, "credit_card");
        assert_eq!(find(&conn, other).unwrap().ofx_acctid, None);
        // Trying again after a failed import is fine.
        assert_eq!(fill_acctid(&conn, id, "123").unwrap().id, id);
    }

    /// Going on would put the statement in some other account.
    #[test]
    fn a_number_is_never_replaced_or_given_to_two_accounts() {
        let conn = fresh_conn();
        let numbered = create_account_raw(&conn, "Nubank", Some("nubank"), Some("1"), "checking");
        let free = create_account_raw(&conn, "From CSV", Some("nubank"), None, "checking");

        assert!(fill_acctid(&conn, numbered, "2").is_err());
        assert!(fill_acctid(&conn, free, "1").is_err());
        assert!(fill_acctid(&conn, 99, "3").is_err());

        assert_eq!(find(&conn, numbered).unwrap().ofx_acctid.as_deref(), Some("1"));
        assert_eq!(find(&conn, free).unwrap().ofx_acctid, None);
    }

    #[test]
    fn schema_allows_null_acctid_for_manual_accounts() {
        let conn = fresh_conn();
        create_account_raw(&conn, "Manual", None, None, "checking");
        let count: i64 = conn
            .query_row("SELECT COUNT(*) FROM accounts", [], |r| r.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn supports_credit_card_kind() {
        let conn = fresh_conn();
        let id = create_account_raw(
            &conn,
            "Nubank · cartão",
            Some("nubank"),
            Some("uuid-do-cartao"),
            "credit_card",
        );
        let sql = format!("SELECT {SELECT_COLS} FROM accounts WHERE id = ?1");
        let found: Account = conn.query_row(&sql, params![id], row_to_account).unwrap();
        assert_eq!(found.kind, "credit_card");
    }

    #[test]
    fn rejects_invalid_kind_in_check_constraint() {
        let conn = fresh_conn();
        let result = conn.execute(
            "INSERT INTO accounts (name, bank, ofx_acctid, kind) VALUES (?1, ?2, ?3, ?4)",
            params!["x", "y", "z", "garbage"],
        );
        assert!(result.is_err(), "CHECK should reject an invalid kind");
    }
}
