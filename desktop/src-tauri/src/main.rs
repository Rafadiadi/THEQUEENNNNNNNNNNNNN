#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::NewWindowResponse, AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

const TITLE: &str = "Crescendo";

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![app_info, set_auto_update, check_update, save_game, games_folder, open_games])
        .setup(|app| {
            let handle = app.handle().clone();
            // Links to other sites open in the normal browser.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title(TITLE)
                .inner_size(1360.0, 860.0)
                .min_inner_size(380.0, 600.0)
                .on_new_window(move |url, _| {
                    if matches!(url.scheme(), "https" | "http") {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            let handle = app.handle().clone();
            // Clean up leftover installer folders in %TEMP% from previous updates.
            cleanup_temp_updaters();
            // Offline or without a published version there is simply no update.
            tauri::async_runtime::spawn(async move {
                if auto_update(&handle) { if let Err(error) = update(&handle).await {
                    eprintln!("update: {error}");
                } }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Crescendo gagal dibuka");
}

// Removes leftover `Crescendo-*-updater-*` folders in %TEMP% from earlier updates.
fn cleanup_temp_updaters() {
    if let Ok(entries) = std::fs::read_dir(std::env::temp_dir()) {
        for entry in entries.flatten() {
            let name = entry.file_name();
            let text = name.to_string_lossy();
            if text.starts_with("Crescendo-") && text.contains("-updater-") {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}

// The choice lives outside the page, because the check runs before it loads.
fn opt_out(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|folder| folder.join("no-auto-update"))
}

fn auto_update(app: &AppHandle) -> bool {
    !opt_out(app).is_some_and(|file| file.exists())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppInfo { version: String, auto_update: bool }

#[tauri::command]
fn app_info(app: AppHandle) -> AppInfo {
    AppInfo { version: app.package_info().version.to_string(), auto_update: auto_update(&app) }
}

#[tauri::command]
fn set_auto_update(app: AppHandle, enabled: bool) -> Result<(), String> {
    let file = opt_out(&app).ok_or("no config folder")?;
    if enabled {
        if file.exists() { std::fs::remove_file(file).map_err(|error| error.to_string())?; }
    } else {
        std::fs::create_dir_all(file.parent().unwrap()).map_err(|error| error.to_string())?;
        std::fs::write(file, "").map_err(|error| error.to_string())?;
    }
    Ok(())
}

// Finished games are kept as ordinary files, where other chess programs find them.
fn games(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().document_dir().map(|folder| folder.join("Crescendo").join("Games")).map_err(|error| error.to_string())
}

// The page chooses the name, so it may only be a plain .pgn name in that folder.
fn plain_name(name: &str) -> bool {
    name.len() <= 120 && name.ends_with(".pgn") && !name.starts_with('.')
        && name.chars().all(|letter| letter.is_ascii_alphanumeric() || "-_.".contains(letter))
}

#[tauri::command]
fn save_game(app: AppHandle, name: String, pgn: String) -> Result<(), String> {
    if !plain_name(&name) || pgn.len() > 1_000_000 { return Err("invalid game file".into()); }
    let folder = games(&app)?;
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    std::fs::write(folder.join(name), pgn).map_err(|error| error.to_string())
}

#[tauri::command]
fn games_folder(app: AppHandle) -> Result<String, String> {
    games(&app).map(|folder| folder.display().to_string())
}

#[tauri::command]
fn open_games(app: AppHandle) -> Result<(), String> {
    let folder = games(&app)?;
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    app.opener().open_path(folder.display().to_string(), None::<&str>).map_err(|error| error.to_string())
}

// True when a newer version exists and the player chose to wait.
#[tauri::command]
async fn check_update(app: AppHandle) -> Result<bool, String> {
    update(&app).await.map_err(|error| error.to_string())
}

// Asks first: the download is large and installing closes the app. The game in
// progress is stored by the page and returns after the restart.
async fn update(app: &AppHandle) -> Result<bool, Box<dyn std::error::Error + Send + Sync>> {
    let Some(update) = app.updater()?.check().await? else { return Ok(false) };
    let (answer, answered) = std::sync::mpsc::channel();
    app.dialog()
        .message(format!("Crescendo versi {} sudah tersedia. Unduh dan pasang sekarang?\n\nPion akan ditutup sebentar saat memasang, lalu terbuka lagi. Permainanmu tetap tersimpan.", update.version))
        .title("Versi baru")
        .buttons(MessageDialogButtons::OkCancelCustom("Perbarui".into(), "Nanti".into()))
        .show(move |yes| { let _ = answer.send(yes); });
    if !tauri::async_runtime::spawn_blocking(move || answered.recv().unwrap_or(false)).await? {
        return Ok(true);
    }
    let window = app.get_webview_window("main");
    let title = |text: &str| { if let Some(window) = &window { let _ = window.set_title(text); } };
    let (mut received, mut shown) = (0u64, u64::MAX);
    let result = update.download_and_install(
        |chunk, total| {
            received += chunk as u64;
            let percent = total.map_or(0, |total| received * 100 / total.max(1));
            if percent != shown { shown = percent; title(&format!("{TITLE} (mengunduh pembaruan {percent}%)")); }
        },
        || title(&format!("{TITLE} (memasang pembaruan)")),
    ).await;
    if let Err(error) = result {
        title(TITLE);
        app.dialog().message("Pembaruan gagal diunduh. Versi ini tetap bisa dipakai; coba lagi saat membuka Crescendo berikutnya.").title("Pembaruan gagal").show(|_| {});
        return Err(error.into());
    }
    app.restart();
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_plain_names_are_saved() {
        assert!(super::plain_name("2026-12-27_1405_Kamu-vs-Reckless_1-0.pgn"));
        for name in ["../a.pgn", "a/b.pgn", "a\\b.pgn", "C:a.pgn", ".pgn", "a.exe", "a.pgn.exe"] {
            assert!(!super::plain_name(name), "{name}");
        }
    }
}
