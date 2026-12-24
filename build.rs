fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::default().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "rd_base_css",
                "rd_state",
                "rd_plugin_js",
                "rd_load_plugin",
                "rd_now_playing",
                "rd_tick",
                "rd_set_toggle",
                "rd_set_setting",
                "rd_export_settings",
                "rd_import_settings",
                "rd_stats",
                "rd_recap",
                "rd_window_alpha",
                "rd_window_control",
            ]),
        ),
    )
    .expect("tauri build failed");
}
