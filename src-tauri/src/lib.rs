mod commands;
mod db;
mod domain;
mod enrich;
mod error;
mod locale;
mod mcp;

#[cfg(target_os = "macos")]
use tauri::menu::{MenuBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager};
use tauri_specta::{collect_commands, Builder};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let specta_builder = Builder::<tauri::Wry>::new().commands(collect_commands![
        commands::health::health_check,
        commands::accounts::list_accounts,
        commands::accounts::create_or_get_account,
        commands::accounts::fill_account_bank,
        commands::accounts::fill_account_number,
        commands::categories::list_categories,
        commands::categories::list_categories_with_count,
        commands::categories::create_category,
        commands::categories::update_category,
        commands::categories::delete_category,
        commands::transactions::list_transactions,
        commands::transactions::insert_transactions,
        commands::transactions::check_existing_tx_keys,
        commands::transactions::top_expenses,
        commands::transactions::update_transaction_category,
        commands::transactions::update_transaction_notes,
        commands::rules::list_rules,
        commands::rules::list_rules_with_count,
        commands::rules::rules_for_transaction,
        commands::rules::apply_rule_to_transaction,
        commands::rules::create_rule,
        commands::rules::update_rule,
        commands::rules::change_rule_category,
        commands::rules::delete_rule,
        commands::rules::delete_rule_with_cleanup,
        commands::rules::apply_rules_to_uncategorized,
        commands::rules::transactions_matching_rule,
        commands::rules::preview_rule_application,
        commands::rules::apply_rule_choices,
        commands::rules::calendar_events,
        commands::bills::settle_bill,
        commands::bills::unsettle_bill,
        commands::bills::bill_links,
        commands::mcp::mcp_status,
        commands::mcp::set_mcp_enabled,
        commands::mcp::set_mcp_tool,
        commands::mcp::set_mcp_window,
        commands::mcp::mcp_recent_calls,
        commands::tax_id::resolve_tax_id,
        commands::suggestions::suggest_rules,
        commands::suggestions::suggest_pattern_for,
        commands::enrichment::enrichment_status,
        commands::enrichment::set_enrichment_enabled,
        commands::enrich_job::start_tax_id_enrichment,
        commands::enrich_job::cancel_tax_id_enrichment,
        commands::summary::summary_kpis,
        commands::summary::summary_by_category,
        commands::summary::summary_by_month,
        commands::summary::investment_summary,
        commands::summary::transfer_summary,
        commands::summary::income_sources,
        commands::freshness::data_freshness,
        commands::backup::db_path,
        commands::backup::read_file_bytes,
        commands::openfile::take_pending_ofx,
        commands::transactions::probable_duplicate_keys,
        commands::csv_formats::list_csv_formats,
        commands::csv_formats::save_csv_format,
        commands::csv_formats::delete_csv_format,
        commands::csv_formats::get_format_account,
        commands::csv_formats::set_format_account,
        commands::update::update_install_kind,
        commands::update::prepare_for_update,
        commands::backup::export_backup,
        commands::backup::restore_backup,
        commands::app_settings::get_app_setting,
        commands::app_settings::set_app_setting,
        commands::watch::list_watched_folders,
        commands::watch::add_watched_folder,
        commands::watch::update_watched_folder_path,
        commands::watch::remove_watched_folder,
        commands::watch::ensure_dir,
        commands::watch::dir_exists,
        commands::watch::scan_watched_folders,
        commands::watch::mark_file,
        locale::get_active_locale,
        locale::set_active_locale,
    ]);

    #[cfg(debug_assertions)]
    {
        let bindings_path = "../src/lib/bindings.ts";
        specta_builder
            .export(
                specta_typescript::Typescript::default()
                    .bigint(specta_typescript::BigIntExportBehavior::Number),
                bindings_path,
            )
            .expect("failed to export TS bindings");

        // Prepend @ts-nocheck so svelte-check ignores unused-local declarations
        // (e.g., Channel/__makeEvents__) that tauri-specta emits even when no events are registered.
        let contents =
            std::fs::read_to_string(bindings_path).expect("failed to read generated bindings");
        if !contents.starts_with("// @ts-nocheck") {
            std::fs::write(bindings_path, format!("// @ts-nocheck\n{contents}"))
                .expect("failed to prepend ts-nocheck to bindings");
        }
    }

    let builder = tauri::Builder::default();
    // Windows and Linux start a second process for every file opened from the
    // file manager. Registered first so that process hands its arguments to
    // the running one and exits before any other plugin starts. macOS needs
    // none of this: Launch Services keeps one instance and sends `Opened`.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        commands::openfile::queue_and_announce(app, commands::openfile::statement_paths(argv));
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }));

    builder
        // Managed on the builder, not in `setup`: on a cold start macOS can
        // deliver `RunEvent::Opened` before `setup` runs, and with no state to
        // queue into, the files that launched the app were dropped.
        .manage(commands::openfile::PendingOpen::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .on_menu_event(|app, event| {
            let id = event.id();
            if id == "about" {
                let _ = app.emit("menu:about", ());
            } else if id == "settings" {
                let _ = app.emit("menu:navigate", "/settings");
            } else if id == "github" {
                let _ = app.emit("menu:github", ());
            }
        })
        .invoke_handler(specta_builder.invoke_handler())
        .setup(|app| {
            // Before anything reads the data dir: the locale state reads
            // `active_locale` from it.
            db::adopt_legacy_data(app.handle()).expect("failed to copy pre-rename data");
            let locale_state = locale::LocaleState::init(app.handle());

            // Outside macOS a cold start receives the opened files as arguments.
            #[cfg(not(target_os = "macos"))]
            commands::openfile::queue_and_announce(
                app.handle(),
                commands::openfile::statement_paths_os(std::env::args_os()),
            );

            // Native menu, localized from the active pack. The literals below are
            // last-resort fallbacks for a pack missing the key — Portuguese UI
            // text lives in locales/pt-BR/strings.json, never here.
            //
            // Built here (not via `.menu()`) because the path resolver used to
            // load the pack isn't ready until setup. The event handler is
            // registered on the builder above and fires regardless of when the
            // menu is created.
            //
            // macOS only: on Windows and Linux `set_menu` would draw a menu bar
            // inside the window, and everything in it is already in the app.
            #[cfg(target_os = "macos")]
            {
                let handle = app.handle().clone();
                let pack = locale_state.pack.lock().expect("locale mutex poisoned");
                let app_menu = SubmenuBuilder::new(&handle, pack.menu_str("app_name", "Finoinc"))
                    .text("about", pack.menu_str("about", "About Finoinc"))
                    .separator()
                    .text("settings", pack.menu_str("settings", "Settings…"))
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                let edit_menu = SubmenuBuilder::new(&handle, pack.menu_str("edit", "Edit"))
                    .undo()
                    .redo()
                    .separator()
                    .cut()
                    .copy()
                    .paste()
                    .select_all()
                    .build()?;
                let window_menu = SubmenuBuilder::new(&handle, pack.menu_str("window", "Window"))
                    .minimize()
                    .maximize()
                    .separator()
                    .fullscreen()
                    .separator()
                    .close_window()
                    .build()?;
                let help_menu = SubmenuBuilder::new(&handle, pack.menu_str("help", "Help"))
                    .text("github", pack.menu_str("github", "Finoinc on GitHub"))
                    .build()?;
                let menu = MenuBuilder::new(&handle)
                    .items(&[&app_menu, &edit_menu, &window_menu, &help_menu])
                    .build()?;
                app.set_menu(menu)?;
            }

            let database = db::init(app.handle()).expect("failed to initialize database");
            eprintln!("[finoinc] db at {}", database.path.display());
            // Only a brand-new DB is seeded — never an existing user's DB (would
            // clobber their renamed categories). The one exception is a DB the
            // old English pack seeded with US rules and nobody touched since.
            {
                let mut conn = database.conn.lock().expect("db mutex poisoned");
                let pack = locale_state.pack.lock().expect("locale mutex poisoned");
                if database.fresh {
                    db::seed_from_pack(&conn, &pack).expect("failed to seed the database");
                } else if let Err(e) = db::replace_retired_us_seed(&mut conn, &pack) {
                    // The old rules still work; not a reason to refuse to open.
                    eprintln!("[finoinc] failed to replace the old US rules: {e}");
                }
            }
            {
                let conn = database.conn.lock().expect("db mutex poisoned");
                let version = app.package_info().version.to_string();
                // A failed retry only delays it to the next launch.
                let _ = commands::watch::retry_invalid_after_update(&conn, &version);
            }
            app.manage(database);
            app.manage(locale_state);
            app.manage(commands::enrich_job::EnrichJob::default());

            app.manage(mcp::McpState::new());

            // Comes back up on launch when it was on when the app closed: the
            // agent's config already points at a port the user already approved,
            // and making them re-open it every launch would make the feature
            // useless.
            let mcp_enabled = {
                let db = app.state::<db::Db>();
                let conn = db.conn.lock().expect("db mutex poisoned");
                mcp::config::McpConfig::load(&conn).map(|c| c.enabled).unwrap_or(false)
            };
            if mcp_enabled {
                let _ = mcp::start(app.handle());
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app_handle, _event| {
            // A statement opened via Finder. May arrive during cold start, before
            // the frontend exists, so it is queued and announced. The event
            // exists only on Apple platforms.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths: Vec<String> = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                commands::openfile::queue_and_announce(_app_handle, paths);
            }
        });
}
