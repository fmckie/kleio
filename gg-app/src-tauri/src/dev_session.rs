pub const ACTIVE: bool = cfg!(kleio_dev);
pub const NAME: &str = if ACTIVE { "Kleio Dev" } else { "Kleio" };

#[cfg(kleio_dev)]
pub fn onboarding() -> bool {
    match std::env::var("KLEIO_DEV_ONBOARDING") {
        Err(std::env::VarError::NotPresent) => false,
        Ok(mode) if matches!(mode.as_str(), "fresh" | "resume") => true,
        _ => panic!("invalid Dev onboarding profile"),
    }
}

pub fn validate() {
    assert_eq!(
        ACTIVE,
        std::env::var_os("KLEIO_DEV_SESSION").is_some(),
        "wrong Kleio build profile"
    );
    #[cfg(kleio_dev)]
    {
        assert!(cfg!(all(debug_assertions, target_os = "macos")));
        verify_mac();
        assert!(
            onboarding() || crate::kleio::remote().is_some(),
            "missing private dev device"
        );
    }
}

#[cfg(kleio_dev)]
fn verify_mac() {
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::NSString;
    use std::os::unix::fs::MetadataExt;
    let version = std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .unwrap();
    assert!(
        version.status.success()
            && String::from_utf8_lossy(&version.stdout)
                .split('.')
                .next()
                .unwrap()
                .parse::<u32>()
                .unwrap()
                >= 14,
        "isolated WebKit store requires macOS 14+"
    );
    // NSBundle returns borrowed objects; read them immediately on the main thread.
    unsafe {
        let bundle: *mut AnyObject = msg_send![class!(NSBundle), mainBundle];
        let id: *const NSString = msg_send![bundle, bundleIdentifier];
        assert_eq!(id.as_ref().unwrap().to_string(), "com.kleio.app.dev");
        let key = NSString::from_str("CFBundleName");
        let name: *const NSString = msg_send![bundle, objectForInfoDictionaryKey: &*key];
        assert_eq!(name.as_ref().unwrap().to_string(), NAME);
    }
    let uid = unsafe { libc::geteuid() };
    let pw = unsafe { libc::getpwuid(uid).as_ref().unwrap() };
    let user = unsafe { std::ffi::CStr::from_ptr(pw.pw_dir) }
        .to_str()
        .unwrap();
    let root = std::path::Path::new(user).join("Library/Application Support/Kleio Dev");
    let home = root.join(if onboarding() { "onboarding" } else { "app" });
    for dir in [&root, &home] {
        assert_eq!(dir.canonicalize().unwrap(), *dir);
        let s = dir.symlink_metadata().unwrap();
        assert!(s.is_dir() && s.uid() == uid && s.mode() & 0o077 == 0);
    }
    for key in ["HOME", "USERPROFILE", "CFFIXED_USER_HOME"] {
        assert_eq!(std::env::var_os(key).as_deref(), Some(home.as_os_str()));
    }
}

#[cfg(kleio_dev)]
pub fn device() -> Option<crate::kleio::Remote> {
    if onboarding() {
        return None;
    }
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(crate::home_dir().join("device.json"))
        .ok()?;
    let s = file.metadata().ok()?;
    if !s.is_file()
        || s.mode() & 0o777 != 0o600
        || s.nlink() != 1
        || s.uid() != unsafe { libc::geteuid() }
    {
        return None;
    }
    #[derive(serde::Deserialize)]
    struct Device {
        port: u16,
        token: String,
    }
    let d: Device = serde_json::from_reader(file).ok()?;
    if d.port < 49152
        || d.token.len() < 32
        || !d
            .token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
    {
        return None;
    }
    Some(crate::kleio::Remote {
        base: format!("http://127.0.0.1:{}", d.port),
        host: "127.0.0.1".into(),
        device_id: String::new(),
        label: NAME.into(),
        device_token: d.token,
        control_credential: None,
        admin: false,
        transport: crate::kleio::Transport::Url,
        preview_origin: None,
    })
}

fn allowed(cmd: &str) -> bool {
    !cmd.starts_with("kleio_")
        || matches!(
            cmd,
            "kleio_remote_status"
                | "kleio_api"
                | "kleio_voice_call"
                | "kleio_file_fetch"
                | "kleio_file_open"
                | "kleio_file_save"
                | "kleio_site_open"
                | "kleio_show_part"
                | "kleio_admin_state"
                | "kleio_admin_lock"
        )
}

type Invoke = tauri::ipc::Invoke<tauri::Wry>;
pub fn guard(
    handler: impl Fn(Invoke) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke) -> bool + Send + Sync + 'static {
    move |request| {
        if ACTIVE && !allowed(request.message.command()) {
            request.resolver.reject("Unavailable in Kleio Dev");
            true
        } else {
            handler(request)
        }
    }
}

#[test]
fn dev_cannot_manage_a_host_or_pair() {
    for command in [
        "kleio_pair",
        "kleio_this_mac_pair",
        "kleio_link_pair",
        "kleio_activate_pairing",
        "kleio_forget",
        "kleio_host_update",
        "kleio_host_install",
        "kleio_switch_remove_old",
    ] {
        assert!(!allowed(command));
    }
    assert!(allowed("kleio_remote_status"));
}

#[cfg(kleio_dev)]
#[tauri::command]
pub fn onboarding_providers() -> serde_json::Value {
    crate::auth::auth_status_snapshot(None)
}

#[tauri::command]
pub fn local_webview_ready() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let (file, message) = if ACTIVE {
            (
                crate::home_dir().join("ready"),
                std::process::id().to_string(),
            )
        } else if let Some(build) = option_env!("KLEIO_LOCAL_BUILD") {
            let Some(nonce) = std::env::args()
                .find_map(|arg| arg.strip_prefix("--kleio-check=").map(str::to_owned))
            else {
                return Ok(());
            };
            if uuid::Uuid::parse_str(&nonce).is_err() {
                return Err("Invalid launch check".into());
            }
            (
                crate::home_dir()
                    .join("Library/Application Support/KleioBuild")
                    .join(nonce),
                format!("{}:{build}", std::process::id()),
            )
        } else {
            return Ok(());
        };
        let tmp = file.with_extension(uuid::Uuid::new_v4().to_string());
        let write = || -> std::io::Result<()> {
            let mut out = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&tmp)?;
            out.write_all(message.as_bytes())?;
            std::fs::rename(tmp, file)
        };
        write().map_err(|_| "Cannot acknowledge local launch".to_string())?;
    }
    Ok(())
}
