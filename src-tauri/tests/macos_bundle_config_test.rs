#[test]
fn macos_bundle_has_notarization_entitlements_configured() {
    let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));

    let tauri_conf_str = std::fs::read_to_string(manifest_dir.join("tauri.conf.json"))
        .expect("Failed to read tauri.conf.json");
    let tauri_conf: serde_json::Value =
        serde_json::from_str(&tauri_conf_str).expect("Invalid JSON in tauri.conf.json");

    let macos = &tauri_conf["bundle"]["macOS"];
    assert_eq!(
        macos["hardenedRuntime"].as_bool(),
        Some(true),
        "bundle.macOS.hardenedRuntime must be true for Apple notarization"
    );

    let entitlements_rel = macos["entitlements"]
        .as_str()
        .expect("bundle.macOS.entitlements must be configured");
    let entitlements_path = manifest_dir.join(entitlements_rel);
    assert!(
        entitlements_path.exists(),
        "Entitlements file {:?} does not exist",
        entitlements_path
    );

    let entitlements_xml = std::fs::read_to_string(&entitlements_path)
        .expect("Failed to read Entitlements.plist");
    assert!(
        entitlements_xml.contains("com.apple.security.device.audio-input"),
        "Entitlements.plist must declare microphone access (com.apple.security.device.audio-input)"
    );
    assert!(
        entitlements_xml.contains("com.apple.security.automation.apple-events"),
        "Entitlements.plist must declare Apple Events access (com.apple.security.automation.apple-events)"
    );
}
