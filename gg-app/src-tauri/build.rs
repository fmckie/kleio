fn main() {
    println!("cargo:rustc-check-cfg=cfg(kleio_dev)");
    println!("cargo:rerun-if-env-changed=KLEIO_DEV_SESSION");
    if std::env::var_os("KLEIO_DEV_SESSION").is_some() {
        assert_eq!(std::env::var("PROFILE").unwrap(), "debug");
        assert_eq!(std::env::var("CARGO_CFG_TARGET_OS").unwrap(), "macos");
        println!("cargo:rustc-cfg=kleio_dev");
        println!("cargo:rerun-if-changed=dev-context");
    }
    if std::env::var("TARGET").unwrap().ends_with("-windows-msvc") {
        // Tauri's resource only reaches the app; the Rust test executable also needs Common Controls v6.
        let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
        tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
            .expect("build Windows app resources");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!(
            "cargo:rustc-link-arg=/MANIFESTDEPENDENCY:type='win32' \
             name='Microsoft.Windows.Common-Controls' version='6.0.0.0' \
             processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'"
        );
    } else {
        tauri_build::build();
    }
}
