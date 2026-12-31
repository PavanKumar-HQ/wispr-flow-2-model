use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use dirs::data_local_dir;

pub const MASKED_SECRET_SENTINEL: &str = "••••••••";
const KEYCHAIN_SERVICE: &str = "com.voxquest.app";

pub trait SecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String>;
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String>;
    fn delete_secret(&self, key: &str) -> Result<(), String>;
}

pub struct FileSecretStore {
    path: PathBuf,
}

impl FileSecretStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn default_path() -> PathBuf {
        let mut p = data_local_dir().unwrap_or_else(|| PathBuf::from("."));
        p.push("voxquest");
        p.push(".secrets.json");
        p
    }

    fn read_map(&self) -> Result<std::collections::HashMap<String, String>, String> {
        if !self.path.exists() {
            return Ok(std::collections::HashMap::new());
        }
        let raw = fs::read_to_string(&self.path)
            .map_err(|e| format!("Failed to read secret store: {}", e))?;
        if raw.trim().is_empty() {
            return Ok(std::collections::HashMap::new());
        }
        serde_json::from_str(&raw).map_err(|e| format!("Failed to parse secret store: {}", e))
    }

    fn write_map(&self, map: &std::collections::HashMap<String, String>) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create secret store dir: {}", e))?;
        }
        let json = serde_json::to_string_pretty(map)
            .map_err(|e| format!("Failed to serialize secret store: {}", e))?;
        fs::write(&self.path, json).map_err(|e| format!("Failed to write secret store: {}", e))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&self.path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

impl SecretStore for FileSecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        let map = self.read_map()?;
        Ok(map.get(key).filter(|v| !v.is_empty()).cloned())
    }

    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        let mut map = self.read_map()?;
        map.insert(key.to_string(), value.to_string());
        self.write_map(&map)
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        let mut map = self.read_map()?;
        if map.remove(key).is_some() {
            self.write_map(&map)?;
        }
        Ok(())
    }
}

pub struct KeychainSecretStore;

impl SecretStore for KeychainSecretStore {
    #[cfg(target_os = "macos")]
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        let output = Command::new("/usr/bin/security")
            .args(["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", key, "-w"])
            .output()
            .map_err(|e| format!("Failed to invoke macOS security CLI: {}", e))?;
        if output.status.success() {
            let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if val.is_empty() {
                Ok(None)
            } else {
                Ok(Some(val))
            }
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            // Exit code 44 / "could not be found" means absent, not an error
            if output.status.code() == Some(44) || stderr.contains("could not be found") {
                Ok(None)
            } else {
                Err(format!("Keychain read failed: {}", stderr.trim()))
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        FileSecretStore::new(FileSecretStore::default_path()).get_secret(key)
    }

    #[cfg(target_os = "macos")]
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        let output = Command::new("/usr/bin/security")
            .args(["add-generic-password", "-U", "-s", KEYCHAIN_SERVICE, "-a", key, "-w", value])
            .output()
            .map_err(|e| format!("Failed to invoke macOS security CLI: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(format!("Keychain write failed: {}", stderr.trim()))
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
        FileSecretStore::new(FileSecretStore::default_path()).set_secret(key, value)
    }

    #[cfg(target_os = "macos")]
    fn delete_secret(&self, key: &str) -> Result<(), String> {
        let output = Command::new("/usr/bin/security")
            .args(["delete-generic-password", "-s", KEYCHAIN_SERVICE, "-a", key])
            .output()
            .map_err(|e| format!("Failed to invoke macOS security CLI: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            if output.status.code() == Some(44) || stderr.contains("could not be found") {
                Ok(())
            } else {
                Err(format!("Keychain delete failed: {}", stderr.trim()))
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn delete_secret(&self, key: &str) -> Result<(), String> {
        FileSecretStore::new(FileSecretStore::default_path()).delete_secret(key)
    }
}

pub fn sanitize_settings_for_frontend(settings: &AppSettings) -> AppSettings {
    let mut sanitized = settings.clone();
    if !sanitized.cloud_api_key.trim().is_empty() {
        sanitized.cloud_api_key = MASKED_SECRET_SENTINEL.to_string();
    }
    sanitized
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AppSettings {
    pub default_model_id: String,
    pub language: String, // "auto", "en", "hi", etc.
    pub shortcut: String, // e.g., "CommandOrControl+Shift+Space"
    pub insertion_policy: String, // "original_destination" or "active_at_stop"
    pub interaction_mode: String, // "toggle" or "push_to_talk"
    pub spoken_punctuation: bool,
    pub conservative_filler_removal: bool,
    pub auto_capitalization: bool,
    pub retain_history: bool,
    pub play_sound_effects: bool,
    pub max_duration_secs: u32,
    pub selected_microphone: String,
    pub enable_personal_dictionary: bool,
    pub enable_correction_learning: bool,
    pub auto_approve_corrections: bool,
    pub enhancement_default_mode: String,
    pub enable_destination_sync: bool,
    pub destination_sync_duration_secs: u32,
    pub enable_auto_model_routing: bool,
    pub enable_speech_repair: bool,
    pub speech_engine: String, // "local", "cloud", "hybrid"
    pub cloud_provider: String, // "groq", "openai", "custom"
    pub cloud_api_key: String,
    pub cloud_api_endpoint: String,
    pub max_cpu_threads: u32,
    pub power_save_mode: bool,
    pub enable_student_dataset_mode: bool,
    pub student_speaker_id: String,
    pub theme: String, // "system", "light", "dark_teal"
    pub enable_wake_word: bool,
    pub wake_word_name: String,
    pub assistant_greeting: String,
    pub user_name: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        let installed = dirs::data_local_dir()
            .map(|d| d.join("VoxQuest").join("models"))
            .unwrap_or_else(|| PathBuf::from("."));

        let initial_model = if installed.join("ggml-distil-small.en.bin").exists() {
            "distil-whisper-small-en".to_string()
        } else if installed.join("ggml-base.en-q5_1.bin").exists() {
            "whisper-base-en-q5_1".to_string()
        } else if installed.join("ggml-base-q5_1.bin").exists() {
            "whisper-base-q5_1".to_string()
        } else if installed.join("ggml-tiny-q5_1.bin").exists() {
            "whisper-tiny-q5_1".to_string()
        } else {
            "whisper-base-en-q5_1".to_string()
        };

        Self {
            default_model_id: initial_model,
            language: "en".to_string(),
            shortcut: "CommandOrControl+Shift+Space".to_string(),
            insertion_policy: "original_destination".to_string(),
            interaction_mode: "push_to_talk".to_string(),
            spoken_punctuation: true,
            conservative_filler_removal: true,
            auto_capitalization: true,
            retain_history: true,
            play_sound_effects: true,
            max_duration_secs: 1800, // 30 minutes limit with safety cutoff
            selected_microphone: "default".to_string(),
            enable_personal_dictionary: true,
            enable_correction_learning: true,
            auto_approve_corrections: false,
            enhancement_default_mode: "improve_clarity".to_string(),
            enable_destination_sync: true,
            destination_sync_duration_secs: 15,
            enable_auto_model_routing: true,
            enable_speech_repair: true,
            speech_engine: "local".to_string(),
            cloud_provider: "groq".to_string(),
            cloud_api_key: String::new(),
            cloud_api_endpoint: String::new(),
            max_cpu_threads: 4,
            power_save_mode: true,
            enable_student_dataset_mode: true,
            student_speaker_id: "student_default".to_string(),
            theme: "light".to_string(),
            enable_wake_word: false,
            wake_word_name: "Hey Vox".to_string(),
            assistant_greeting: "I'm at your service! Listening...".to_string(),
            user_name: detect_system_first_name(),
        }
    }
}

pub fn get_settings_path() -> PathBuf {
    let base = data_local_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("VoxQuest");
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

fn detect_system_first_name() -> String {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = Command::new("/usr/bin/id").arg("-F").output() {
            if out.status.success() {
                let full = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if let Some(first) = full.split_whitespace().next() {
                    if !first.is_empty() {
                        return first.to_string();
                    }
                }
            }
        }
    }
    if let Ok(u) = std::env::var("USER").or_else(|_| std::env::var("USERNAME")) {
        let trimmed = u.trim();
        if !trimmed.is_empty() {
            let mut chars = trimmed.chars();
            if let Some(c) = chars.next() {
                return c.to_uppercase().collect::<String>() + chars.as_str();
            }
        }
    }
    String::new()
}

pub fn load_settings_with_store(path: &Path, store: &dyn SecretStore) -> AppSettings {
    let mut settings = if let Ok(content) = fs::read_to_string(path) {
        if let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&content) {
            if parsed.user_name.trim().is_empty() {
                parsed.user_name = detect_system_first_name();
            }
            // Ensure destination sync is enabled with a battery-friendly observation window (max 12s)
            parsed.enable_destination_sync = true;
            if parsed.destination_sync_duration_secs > 12 {
                parsed.destination_sync_duration_secs = 12;
            }
            // Upgrade legacy 3-minute (180s) cutoff to 30 minutes (1800s) for long dictations
            if parsed.max_duration_secs > 0 && parsed.max_duration_secs < 1800 {
                parsed.max_duration_secs = 1800;
            }
            parsed
        } else {
            AppSettings::default()
        }
    } else {
        AppSettings::default()
    };

    // Migrate legacy plaintext cloud_api_key into OS credential store if present
    let legacy_key = settings.cloud_api_key.trim().to_string();
    if !legacy_key.is_empty() && legacy_key != MASKED_SECRET_SENTINEL {
        if store.set_secret("cloud_api_key", &legacy_key).is_ok() {
            // Verify readback before stripping plaintext from settings.json
            if store.get_secret("cloud_api_key").ok().flatten().as_deref() == Some(legacy_key.as_str()) {
                let mut stripped = settings.clone();
                stripped.cloud_api_key.clear();
                if let Ok(json) = serde_json::to_string_pretty(&stripped) {
                    let _ = fs::write(path, json);
                }
            }
        }
    } else if let Ok(Some(stored_key)) = store.get_secret("cloud_api_key") {
        settings.cloud_api_key = stored_key;
    }

    settings
}

pub fn load_settings() -> AppSettings {
    let path = get_settings_path();
    load_settings_with_store(&path, &KeychainSecretStore)
}

pub fn save_settings_with_store(
    settings: &AppSettings,
    path: &Path,
    store: &dyn SecretStore,
) -> Result<(), String> {
    let trimmed_key = settings.cloud_api_key.trim();
    if trimmed_key.is_empty() {
        let _ = store.delete_secret("cloud_api_key");
    } else if trimmed_key != MASKED_SECRET_SENTINEL {
        store.set_secret("cloud_api_key", trimmed_key)?;
    }

    let mut persisted = settings.clone();
    persisted.cloud_api_key.clear();
    let content = serde_json::to_string_pretty(&persisted)
        .map_err(|e| format!("Failed to serialize settings: {}", e))?;
    fs::write(path, content).map_err(|e| format!("Failed to write settings file: {}", e))?;
    Ok(())
}

pub fn save_settings(settings: &AppSettings) -> Result<(), String> {
    let path = get_settings_path();
    save_settings_with_store(settings, &path, &KeychainSecretStore)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    struct InMemorySecretStore {
        secrets: Mutex<HashMap<String, String>>,
        fail_writes: bool,
        fail_reads: bool,
    }

    impl InMemorySecretStore {
        fn new() -> Self {
            Self {
                secrets: Mutex::new(HashMap::new()),
                fail_writes: false,
                fail_reads: false,
            }
        }
    }

    impl SecretStore for InMemorySecretStore {
        fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
            if self.fail_reads {
                return Err("keychain unavailable".to_string());
            }
            Ok(self.secrets.lock().unwrap().get(key).cloned())
        }

        fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {
            if self.fail_writes {
                return Err("keychain write denied".to_string());
            }
            self.secrets
                .lock()
                .unwrap()
                .insert(key.to_string(), value.to_string());
            Ok(())
        }

        fn delete_secret(&self, key: &str) -> Result<(), String> {
            if self.fail_writes {
                return Err("keychain delete denied".to_string());
            }
            self.secrets.lock().unwrap().remove(key);
            Ok(())
        }
    }

    fn temp_settings_path(name: &str) -> PathBuf {
        let mut p = std::env::temp_dir();
        p.push(format!("voxquest_test_{}_{}.json", name, std::process::id()));
        p
    }

    #[test]
    fn test_migrates_plaintext_api_key_to_secret_store_and_strips_json() {
        let path = temp_settings_path("migrate_ok");
        let _ = fs::remove_file(&path);

        let mut legacy = AppSettings::default();
        legacy.cloud_api_key = "sk-legacy-secret-123".to_string();
        fs::write(&path, serde_json::to_string_pretty(&legacy).unwrap()).unwrap();

        let store = InMemorySecretStore::new();
        let loaded = load_settings_with_store(&path, &store);

        assert_eq!(loaded.cloud_api_key, "sk-legacy-secret-123");
        assert_eq!(
            store.get_secret("cloud_api_key").unwrap().as_deref(),
            Some("sk-legacy-secret-123")
        );

        let persisted_raw = fs::read_to_string(&path).unwrap();
        assert!(
            !persisted_raw.contains("sk-legacy-secret-123"),
            "plaintext API key must be stripped from settings.json after verified migration"
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_preserves_legacy_key_when_secret_store_write_fails() {
        let path = temp_settings_path("migrate_fail");
        let _ = fs::remove_file(&path);

        let mut legacy = AppSettings::default();
        legacy.cloud_api_key = "sk-keep-on-failure".to_string();
        fs::write(&path, serde_json::to_string_pretty(&legacy).unwrap()).unwrap();

        let mut store = InMemorySecretStore::new();
        store.fail_writes = true;
        let loaded = load_settings_with_store(&path, &store);

        assert_eq!(loaded.cloud_api_key, "sk-keep-on-failure");
        let persisted_raw = fs::read_to_string(&path).unwrap();
        assert!(
            persisted_raw.contains("sk-keep-on-failure"),
            "legacy key must not be deleted if secret store migration fails"
        );
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_save_settings_stores_secret_in_store_not_json_and_masks_for_frontend() {
        let path = temp_settings_path("save_masked");
        let _ = fs::remove_file(&path);

        let store = InMemorySecretStore::new();
        let mut settings = AppSettings::default();
        settings.cloud_api_key = "sk-new-secret-456".to_string();

        save_settings_with_store(&settings, &path, &store).unwrap();
        assert_eq!(
            store.get_secret("cloud_api_key").unwrap().as_deref(),
            Some("sk-new-secret-456")
        );
        let persisted_raw = fs::read_to_string(&path).unwrap();
        assert!(!persisted_raw.contains("sk-new-secret-456"));

        let reloaded = load_settings_with_store(&path, &store);
        assert_eq!(reloaded.cloud_api_key, "sk-new-secret-456");

        let masked = sanitize_settings_for_frontend(&reloaded);
        assert_eq!(masked.cloud_api_key, MASKED_SECRET_SENTINEL);

        // Clearing key removes it from store
        let mut cleared = reloaded;
        cleared.cloud_api_key.clear();
        save_settings_with_store(&cleared, &path, &store).unwrap();
        assert_eq!(store.get_secret("cloud_api_key").unwrap(), None);

        let _ = fs::remove_file(&path);
    }

    #[test]
    fn test_file_secret_store_roundtrip_and_delete() {
        let mut p = std::env::temp_dir();
        p.push(format!("voxquest_secrets_test_{}.json", std::process::id()));
        let _ = fs::remove_file(&p);

        let store = FileSecretStore::new(p.clone());
        assert_eq!(store.get_secret("cloud_api_key").unwrap(), None);

        store.set_secret("cloud_api_key", "sk-cross-os-999").unwrap();
        assert_eq!(
            store.get_secret("cloud_api_key").unwrap().as_deref(),
            Some("sk-cross-os-999")
        );

        store.delete_secret("cloud_api_key").unwrap();
        assert_eq!(store.get_secret("cloud_api_key").unwrap(), None);

        let _ = fs::remove_file(&p);
    }
}
