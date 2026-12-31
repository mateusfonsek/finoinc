//! What the app knows about the place and the language, all of it JSON:
//!
//! - `countries/<code>/` — currency, tax id, category definitions, rules. Brazil
//!   is the only country and there is no selector (docs/adr/0001).
//! - `locales/<code>/` — interface text and category names, so a new language is
//!   "copy a folder + translate JSON", no code edits.
//!
//! Both are loaded at startup from the bundled resources dir and kept together
//! in [`LocaleState`]. Whatever can't be read there (e.g. `cargo test`, or a
//! broken bundle) falls back to the copy embedded at compile time, so the app
//! always has valid data.

#[cfg(test)]
mod contract;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use regex::Regex;
use serde::Deserialize;
use tauri::{AppHandle, Manager, State};

use crate::error::{AppError, AppResult};

fn invalid<E: std::fmt::Display>(e: E) -> AppError {
    AppError::Invalid(e.to_string())
}

// The structs below mirror the JSON files in countries/<code>/ and locales/<code>/.

// Several manifest fields (currency, dateLocale, code…) are consumed by the
// frontend and by tests, not by core Rust — silence dead-code noise here.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct Currency {
    pub code: String,
    pub locale: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct TaxId {
    pub name: String,
    #[serde(default)]
    pub regex: String,
    #[serde(default)]
    pub provider: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct CountryManifest {
    pub code: String,
    pub currency: Currency,
    /// Weekday the calendar grid starts on, as a `Date.getDay()` value
    /// (0 = Sunday).
    #[serde(rename = "firstDayOfWeek")]
    pub first_day_of_week: u8,
    #[serde(rename = "taxId")]
    pub tax_id: TaxId,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct LanguageManifest {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub flag: String,
    #[serde(rename = "dateLocale")]
    pub date_locale: String,
}

/// A default category. Its name is text, so it lives in the language.
#[derive(Debug, Clone, Deserialize)]
pub struct CategoryDef {
    pub key: String,
    pub color_token: String,
    pub kind: String,
    #[serde(default)]
    pub is_investment: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct CategoriesFile {
    categories: Vec<CategoryDef>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CnaeEntry {
    pub prefix: String,
    pub category: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SeedRule {
    pub pattern: String,
    pub category: String,
    pub priority: i64,
    #[serde(default)]
    pub display_name: Option<String>,
}

/// One description-normalization rule. `kind` selects the matching strategy:
/// - `strip`: strip `prefix`, use the remainder as pattern; key = `{key_prefix}:{v}`.
/// - `masked`: match `prefix`, then find the tax/CPF mask; key = `{key_prefix}:{mask}`.
/// - `system`: match `prefix`; fixed `key`, pattern = `prefix`.
#[derive(Debug, Clone, Deserialize)]
pub struct NormRule {
    #[serde(rename = "type")]
    pub kind: String,
    pub prefix: String,
    #[serde(default)]
    pub key_prefix: String,
    #[serde(default)]
    pub key: String,
    pub label: String,
    /// Read only by the frontend, which imports its own copy of `rules.json` —
    /// Rust deserializes these for the contract test.
    #[allow(dead_code)]
    #[serde(default)]
    pub badge: String,
    #[allow(dead_code)]
    #[serde(default)]
    pub tone: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Normalization {
    #[serde(default)]
    pub field_separator: String,
    #[serde(default)]
    pub cpf_mask_regex: String,
    #[serde(default)]
    pub cnpj_key_prefix: String,
    #[serde(default)]
    pub rules: Vec<NormRule>,
}

/// One reversal-detection phase. `strategy` picks the pairing algorithm (which
/// stays in the frontend); every other field is how this country's banks phrase
/// the pair.
///
/// `counterpart_prefix` is only read by `counterparty_signature`.
#[allow(dead_code)]
#[derive(Debug, Clone, Deserialize)]
pub struct ReversalPhase {
    pub strategy: String,
    pub prefix: String,
    #[serde(default)]
    pub counterpart_prefix: String,
    pub window_days: u32,
    pub role: String,
    pub counterpart_role: String,
}

/// Empty `phases` disables reversal detection for the country, the same way an
/// empty `taxId.regex` disables company lookup.
#[allow(dead_code)]
#[derive(Debug, Clone, Default, Deserialize)]
pub struct Reversals {
    #[serde(default)]
    pub phases: Vec<ReversalPhase>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct RulesDef {
    #[serde(default)]
    pub cnae_map: Vec<CnaeEntry>,
    #[serde(default)]
    pub seed_rules: Vec<SeedRule>,
    pub normalization: Normalization,
    /// Read only by tests and by the frontend's own copy of `rules.json`.
    #[allow(dead_code)]
    #[serde(default)]
    pub reversals: Reversals,
}

#[derive(Clone)]
pub struct Country {
    pub manifest: CountryManifest,
    pub categories: Vec<CategoryDef>,
    pub rules: RulesDef,
    /// Compiled `manifest.taxId.regex` (None when the country has no tax id).
    pub tax_id_re: Option<Regex>,
    /// Compiled `rules.normalization.cpf_mask_regex` (None when unset).
    pub cpf_mask_re: Option<Regex>,
}

/// An empty pattern means "this country has none", not "matches everything".
fn optional_regex(pattern: &str) -> AppResult<Option<Regex>> {
    if pattern.trim().is_empty() {
        return Ok(None);
    }
    Regex::new(pattern).map(Some).map_err(invalid)
}

impl Country {
    fn from_parts(manifest_s: &str, categories_s: &str, rules_s: &str) -> AppResult<Country> {
        let manifest: CountryManifest = serde_json::from_str(manifest_s).map_err(invalid)?;
        let categories: CategoriesFile = serde_json::from_str(categories_s).map_err(invalid)?;
        let rules: RulesDef = serde_json::from_str(rules_s).map_err(invalid)?;
        Ok(Country {
            tax_id_re: optional_regex(&manifest.tax_id.regex)?,
            cpf_mask_re: optional_regex(&rules.normalization.cpf_mask_regex)?,
            manifest,
            categories: categories.categories,
            rules,
        })
    }

    /// Load a country from `countries/<code>/` on disk. Reads its own three
    /// files by name, so anything else in the folder is ignored.
    pub fn load_from_dir(dir: &Path) -> AppResult<Country> {
        Self::from_parts(
            &std::fs::read_to_string(dir.join("manifest.json"))?,
            &std::fs::read_to_string(dir.join("categories.json"))?,
            &std::fs::read_to_string(dir.join("rules.json"))?,
        )
    }

    fn embedded_br() -> Country {
        Self::from_parts(
            include_str!("../../../countries/BR/manifest.json"),
            include_str!("../../../countries/BR/categories.json"),
            include_str!("../../../countries/BR/rules.json"),
        )
        .expect("embedded Brazil must parse")
    }
}

#[derive(Clone)]
pub struct Language {
    /// Read only by tests: the frontend imports its own copy.
    #[allow(dead_code)]
    pub manifest: LanguageManifest,
    /// Name of each default category, by its key.
    pub category_names: BTreeMap<String, String>,
    /// Kept generic: only the native menu reads it on the Rust side; the
    /// frontend loads its own copy via `import.meta.glob`.
    pub strings: serde_json::Value,
}

impl Language {
    fn from_parts(manifest_s: &str, categories_s: &str, strings_s: &str) -> AppResult<Language> {
        Ok(Language {
            manifest: serde_json::from_str(manifest_s).map_err(invalid)?,
            category_names: serde_json::from_str(categories_s).map_err(invalid)?,
            strings: serde_json::from_str(strings_s).map_err(invalid)?,
        })
    }

    /// Load a language from `locales/<code>/` on disk.
    pub fn load_from_dir(dir: &Path) -> AppResult<Language> {
        Self::from_parts(
            &std::fs::read_to_string(dir.join("manifest.json"))?,
            &std::fs::read_to_string(dir.join("categories.json"))?,
            &std::fs::read_to_string(dir.join("strings.json"))?,
        )
    }

    fn embedded_pt_br() -> Language {
        Self::from_parts(
            include_str!("../../../locales/pt-BR/manifest.json"),
            include_str!("../../../locales/pt-BR/categories.json"),
            include_str!("../../../locales/pt-BR/strings.json"),
        )
        .expect("embedded pt-BR must parse")
    }
}

/// The country's data together with the active language.
///
/// `Clone` exists for the background work: the enrichment thread takes its own
/// copy instead of holding the locale `Mutex` for the job's ~30s, which would
/// block any other command that reads the pack. Every field was already
/// clonable; the cost is one copy per job.
#[derive(Clone)]
pub struct LocalePack {
    pub country: Country,
    pub language: Language,
}

impl LocalePack {
    /// Brazil in `pt-BR`, embedded at compile time — the pack used by unit
    /// tests (which have no resource dir).
    #[cfg(test)]
    pub fn embedded_pt_br() -> LocalePack {
        LocalePack {
            country: Country::embedded_br(),
            language: Language::embedded_pt_br(),
        }
    }

    /// The name of a default category, falling back to its key.
    pub fn category_name<'a>(&'a self, key: &'a str) -> &'a str {
        self.language.category_names.get(key).map_or(key, String::as_str)
    }

    /// A menu label from `strings.menu.<key>`, falling back to `fallback`.
    pub fn menu_str(&self, key: &str, fallback: &str) -> String {
        self.language
            .strings
            .get("menu")
            .and_then(|m| m.get(key))
            .and_then(|v| v.as_str())
            .unwrap_or(fallback)
            .to_string()
    }
}

const COUNTRY: &str = "BR";
const DEFAULT_LOCALE: &str = "pt-BR";
const ACTIVE_FILE: &str = "active_locale";

fn read_active_locale(data_dir: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(data_dir.join(ACTIVE_FILE)).ok()?;
    let code = raw.trim().to_string();
    if code.is_empty() {
        None
    } else {
        Some(code)
    }
}

fn write_active_locale(data_dir: &Path, code: &str) -> AppResult<()> {
    std::fs::create_dir_all(data_dir)?;
    std::fs::write(data_dir.join(ACTIVE_FILE), code)?;
    Ok(())
}

/// Loads `dir`, or the embedded copy when the folder is missing or unreadable.
fn load_or_embedded<T>(
    dir: Option<PathBuf>,
    load: fn(&Path) -> AppResult<T>,
    embedded: fn() -> T,
) -> T {
    let Some(dir) = dir else {
        return embedded();
    };
    load(&dir).unwrap_or_else(|e| {
        // The path in the text is not ornament: without it this warning said
        // only "No such file or directory" and passed for a dev quirk for a
        // long time, while in truth the on-disk pack never loaded because the
        // files were being bundled one level to the side.
        eprintln!(
            "[finoinc] failed to load {}: {e}; using the embedded copy",
            dir.display()
        );
        embedded()
    })
}

/// The country's data plus the language `code`, both from `resources`.
pub(crate) fn load_pack(resources: Option<&Path>, code: &str) -> LocalePack {
    LocalePack {
        country: load_or_embedded(
            resources.map(|r| r.join("countries").join(COUNTRY)),
            Country::load_from_dir,
            Country::embedded_br,
        ),
        language: load_or_embedded(
            resources.map(|r| r.join("locales").join(code)),
            Language::load_from_dir,
            Language::embedded_pt_br,
        ),
    }
}

pub struct LocaleState {
    resources: Option<PathBuf>,
    data_dir: PathBuf,
    pub active: Mutex<String>,
    pub pack: Mutex<LocalePack>,
}

impl LocaleState {
    pub fn init(app: &AppHandle) -> LocaleState {
        let resources = app.path().resource_dir().ok();
        let data_dir = app
            .path()
            .app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("."));
        let active = read_active_locale(&data_dir).unwrap_or_else(|| DEFAULT_LOCALE.to_string());
        let pack = load_pack(resources.as_deref(), &active);
        LocaleState {
            resources,
            data_dir,
            active: Mutex::new(active),
            pack: Mutex::new(pack),
        }
    }
}

#[tauri::command]
#[specta::specta]
pub fn get_active_locale(state: State<'_, LocaleState>) -> String {
    state.active.lock().expect("locale mutex poisoned").clone()
}

/// Swaps the active language and, while the database is still untouched, renames
/// the starting categories to match. Locks are taken `db` then `locale`, same order as every
/// other command that holds both (see `commands::enrichment::enrichment_status`),
/// to avoid a deadlock.
#[tauri::command]
#[specta::specta]
pub fn set_active_locale(
    db: State<'_, crate::db::Db>,
    state: State<'_, LocaleState>,
    code: String,
) -> AppResult<()> {
    let pack = load_pack(state.resources.as_deref(), &code);

    {
        let mut conn = db.conn.lock().expect("db mutex poisoned");
        let current = state.pack.lock().expect("locale mutex poisoned").clone();
        crate::db::switch_language(&mut conn, &current, &pack)?;
    }

    write_active_locale(&state.data_dir, &code)?;
    *state.active.lock().expect("locale mutex poisoned") = code;
    *state.pack.lock().expect("locale mutex poisoned") = pack;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUNDLED: [&str; 2] = ["countries", "locales"];

    fn repo_root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("..")
    }

    /// Countries and locales must be bundled EXACTLY where [`load_pack`] looks:
    /// `<resources>/countries` and `<resources>/locales`.
    ///
    /// This test exists because of a bug that went unnoticed for so long that the
    /// fallback hid it perfectly. The config was a LIST with a path escaping the
    /// crate (`["../locales/**/*"]`), and Tauri maps every `..` of the source
    /// path to a literal directory named `_up_` when computing the destination
    /// (`tauri_utils::resources::resource_relpath`). The files landed in
    /// `<resources>/_up_/locales/`, which nobody reads — so the on-disk pack
    /// NEVER loaded, in any build, and the app always fell back to the embedded
    /// one.
    ///
    /// The MAP form sets the destination explicitly, without deriving it from
    /// the source. And it must name the DIRECTORY, not a glob: with `*` in the
    /// pattern Tauri uses `dest.join(file_name)` and flattens everything — the
    /// `.json` files of `pt-BR/` would collide at the root and a second locale
    /// would overwrite the first.
    #[test]
    fn data_is_bundled_where_the_app_looks_for_it() {
        let cfg: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let resources = &cfg["bundle"]["resources"];

        assert!(
            resources.is_object(),
            "resources must be a source→destination map, not a list: the list \
             derives the destination from the source and `..` becomes `_up_`. \
             Got: {resources}"
        );
        for dir in BUNDLED {
            assert_eq!(
                resources[format!("../{dir}")],
                dir,
                "the {dir} directory must land in <resources>/{dir}"
            );
        }
        for (src, _) in resources.as_object().unwrap() {
            assert!(
                !src.contains('*'),
                "a glob in resources flattens the directory structure: {src}"
            );
        }
    }

    /// `tauri.<os>.conf.json` is merged over the main config, so a `resources`
    /// there could move or drop the data on that system alone.
    #[test]
    fn no_platform_config_overrides_the_bundled_resources() {
        for (os, raw) in [
            ("linux", include_str!("../../tauri.linux.conf.json")),
            ("windows", include_str!("../../tauri.windows.conf.json")),
        ] {
            let cfg: serde_json::Value = serde_json::from_str(raw).unwrap();
            assert!(
                cfg["bundle"].get("resources").is_none(),
                "tauri.{os}.conf.json must not declare bundle.resources"
            );
        }
    }

    /// The two tests above read the config; this one reads what Tauri did with
    /// it. `tauri-build` stages the resources in the target folder with the same mapping the bundler uses, so a file that lands
    /// elsewhere is missing from this folder.
    #[test]
    fn staged_resources_hold_every_country_and_language() {
        // How deep the test binary sits depends on the Cargo version, so look
        // upwards. Stop at the crate: the source folders are just above it.
        let exe = std::env::current_exe().unwrap();
        let resources = exe
            .ancestors()
            .take_while(|dir| !Path::new(env!("CARGO_MANIFEST_DIR")).starts_with(dir))
            .find(|dir| BUNDLED.iter().all(|name| dir.join(name).is_dir()))
            .unwrap_or_else(|| panic!("no staged {BUNDLED:?} above {}", exe.display()));

        let folders = |dir: &str| -> Vec<PathBuf> {
            let found: Vec<PathBuf> = std::fs::read_dir(repo_root().join(dir))
                .unwrap()
                .flatten()
                .filter(|e| e.path().is_dir())
                .map(|e| resources.join(dir).join(e.file_name()))
                .collect();
            assert!(!found.is_empty(), "no folder under {dir}/");
            found
        };
        for dir in folders("countries") {
            Country::load_from_dir(&dir)
                .unwrap_or_else(|e| panic!("{} is not bundled: {e}", dir.display()));
        }
        for dir in folders("locales") {
            Language::load_from_dir(&dir)
                .unwrap_or_else(|e| panic!("{} is not bundled: {e}", dir.display()));
        }
    }

    #[test]
    fn the_country_is_the_same_in_every_language() {
        let root = repo_root();
        for code in ["pt-BR", "en-US"] {
            let pack = load_pack(Some(&root), code);
            assert_eq!(pack.language.manifest.code, code);
            assert_eq!(pack.country.manifest.currency.code, "BRL", "{code}");
            assert_eq!(pack.country.manifest.tax_id.name, "CNPJ", "{code}");
            assert_eq!(pack.country.manifest.first_day_of_week, 0, "{code}");
            assert_eq!(pack.country.rules.reversals.phases.len(), 3, "{code}");
        }
        assert_eq!(load_pack(Some(&root), "en-US").category_name("market"), "Groceries");
        assert_eq!(load_pack(Some(&root), "pt-BR").category_name("market"), "Mercado");
    }

    /// Other folders (the country's banks) sit beside the three files.
    #[test]
    fn a_country_loads_whatever_else_is_in_its_folder() {
        let dir = std::env::temp_dir().join(format!("finoinc-country-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("banks").join("example")).unwrap();
        std::fs::write(dir.join("banks").join("example").join("bank.json"), "not json").unwrap();
        for file in ["manifest.json", "categories.json", "rules.json"] {
            std::fs::copy(repo_root().join("countries").join("BR").join(file), dir.join(file)).unwrap();
        }

        let country = Country::load_from_dir(&dir);

        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(country.unwrap().manifest.code, "BR");
    }

    #[test]
    fn embedded_pt_br_parses() {
        let pack = LocalePack::embedded_pt_br();
        assert_eq!(pack.language.manifest.code, "pt-BR");
        assert_eq!(pack.country.manifest.code, "BR");
        assert_eq!(pack.country.manifest.currency.code, "BRL");
        assert!(pack.country.tax_id_re.is_some());
        assert!(pack.country.cpf_mask_re.is_some());
        assert_eq!(pack.country.categories.len(), 13);
        assert!(!pack.country.rules.cnae_map.is_empty());
        assert!(!pack.country.rules.seed_rules.is_empty());
    }

    #[test]
    fn menu_str_reads_strings() {
        let pack = LocalePack::embedded_pt_br();
        assert_eq!(pack.menu_str("edit", "X"), "Editar");
        assert_eq!(pack.menu_str("nonexistent", "fallback"), "fallback");
    }

    #[test]
    fn category_keys_are_stable() {
        let pack = LocalePack::embedded_pt_br();
        let keys: Vec<&str> = pack.country.categories.iter().map(|c| c.key.as_str()).collect();
        for expected in ["market", "restaurant", "transport", "transfer", "investment"] {
            assert!(keys.contains(&expected), "missing key {expected}");
        }
    }

    #[test]
    fn embedded_pt_br_declares_reversal_phases() {
        let pack = LocalePack::embedded_pt_br();
        let strategies: Vec<&str> = pack
            .country
            .rules
            .reversals
            .phases
            .iter()
            .map(|p| p.strategy.as_str())
            .collect();
        assert_eq!(
            strategies,
            vec!["exact_remainder", "counterparty_signature", "quoted_merchant"]
        );

        let pix = &pack.country.rules.reversals.phases[1];
        assert_eq!(pix.counterpart_prefix, "Transferência enviada pelo Pix - ");
        assert_eq!(pix.role, "refund");
        assert_eq!(pix.counterpart_role, "refunded");
        assert_eq!(pix.window_days, 30);
    }
}
