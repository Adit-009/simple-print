mod commands;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .invoke_handler(tauri::generate_handler![
            commands::printing::print_pdf_native,
            commands::printing::list_printers,
            commands::printing::get_printer_capabilities,
            commands::printing::open_printer_driver_properties,
            commands::printing::print_pages_direct,
            commands::clipboard::read_system_clipboard_files,
            commands::bg_removal::remove_bg_native,
            commands::updater::get_app_update_info,
            commands::updater::check_internet_connected,
            commands::updater::fetch_remote_manifest_json,
            commands::updater::download_and_install_update_from_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Simple Print");
}
