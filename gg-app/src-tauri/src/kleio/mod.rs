//! Kleio — remote host support for gg-app.
//!
//! Everything Kleio-specific on the Rust side lives in this directory. `lib.rs`
//! touches it at three points only: `sidecar_base`, the shared client (how it
//! reaches the host, and its default headers), and the daemon spawn /
//! SSE-bridge branch. Upstream sync stays a merge.
//!
//! Activation, in priority order, decided once at boot:
//!   1. Environment (dev override): KLEIO_HOST_URL + KLEIO_DEVICE_TOKEN.
//!   2. A paired host: `~/.kleio/remote.json` (`store.rs`) plus the device
//!      token from the login Keychain (`keychain.rs`). Pairing happens in the
//!      app (`commands.rs`) and takes effect on the next launch — except on
//!      the iPhone, which cannot relaunch itself: there a first pairing
//!      switches on in place (`activate_paired`), once, never host-to-host.
//!      On macOS and iOS a link pairing (`link.rs`) is read first, and wins
//!      over `remote.json`; pairing by the host's address sets it aside.
//!   3. Neither → normal local sidecar. Nothing below is touched.
//!
//! When remote, no local sidecar is spawned; every sidecar call goes to the
//! host, authenticated with `x-kleio-device-token` (and `x-kleio-control` for
//! admin devices); the SSE bridge resumes with `Last-Event-ID`. Every client
//! that talks to the host is built by `commands::host_client`, which sends a
//! link pairing's requests to the link's socket ([`Transport`]).

pub mod biometric;
pub mod brief;
pub mod commands;
pub mod files;
pub use commands::host_auth;
#[cfg(target_os = "macos")]
pub mod host_install;
pub mod keychain;
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod link;
pub mod live;
pub mod parked;
#[cfg(target_os = "ios")]
pub mod phone;
pub mod push;
pub mod radio;
pub mod show;
pub mod store;
#[cfg(any(target_os = "macos", target_os = "ios"))]
pub mod switch;
pub mod tailscale;

use crate::daemon::SendForSession as _;
use std::sync::{Once, OnceLock};

pub struct Remote {
    /// Base URL without trailing slash, e.g. `https://host:8443`; over the
    /// link, [`LINK_BASE`].
    pub base: String,
    /// Tailnet host name as the host reports it.
    pub host: String,
    pub device_id: String,
    pub label: String,
    pub device_token: String,
    /// Control macaroon, present only for admin devices.
    pub control_credential: Option<String>,
    pub admin: bool,
    /// How this device reaches the host.
    pub transport: Transport,
    /// Where the host's site previews open, as it said at pairing: the only
    /// place `kleio_site_open` opens a preview link (`files.rs`). None from a
    /// host without previews, or one paired before hosts said.
    pub preview_origin: Option<String>,
}

/// How this device reaches its host.
pub enum Transport {
    /// At [`Remote::base`], a URL on a network this device is on: Tailscale's,
    /// or one of the user's own.
    Url,
    /// Over Kleio's link (`link.rs`: macOS and iOS only). The base is
    /// [`LINK_BASE`], and requests go to the link's socket, which carries
    /// them to the host.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    Link(Box<link::LinkBoot>),
}

impl Transport {
    /// Over Kleio's link, rather than at a URL.
    pub fn is_link(&self) -> bool {
        match self {
            Transport::Url => false,
            #[cfg(any(target_os = "macos", target_os = "ios"))]
            Transport::Link(_) => true,
        }
    }
}

impl Remote {
    /// What the link needs, when this pairing is the link's.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    pub fn link(&self) -> Option<&link::LinkBoot> {
        match &self.transport {
            Transport::Link(boot) => Some(boot),
            Transport::Url => None,
        }
    }
}

/// The shared client's start (`lib.rs`, registration point 2/3): the paired
/// host's ([`commands::host_client`]), or a plain one for the local sidecar.
pub fn client_builder() -> reqwest::ClientBuilder {
    remote().map_or_else(reqwest::Client::builder, |r| {
        commands::host_client(&r.transport)
    })
}

static REMOTE: OnceLock<Remote> = OnceLock::new();
static BOOT: Once = Once::new();

/// Decided once per process at boot. `None` = not paired (Kleio shows its
/// connect screen). Once `Some`, it never changes for the life of the process.
pub fn remote() -> Option<&'static Remote> {
    BOOT.call_once(|| {
        #[cfg(kleio_dev)]
        let selected = crate::dev_session::device();
        #[cfg(not(kleio_dev))]
        let selected = from_env().or_else(from_paired);
        if let Some(r) = selected {
            let _ = REMOTE.set(r);
        }
    });
    REMOTE.get()
}

/// The host this process uses, if boot has chosen it already. Unlike
/// [`remote`], it never reads the pairing itself, so a task that may run
/// outside the app, such as the link's in its tests, never reads this
/// machine's own pairing or Keychain.
pub(crate) fn remote_if_booted() -> Option<&'static Remote> {
    if BOOT.is_completed() {
        REMOTE.get()
    } else {
        None
    }
}

/// iPhone only: a phone app cannot relaunch to pick up a fresh pairing, so the
/// pairing just saved by `kleio_pair` switches on in place. Only ever goes
/// from "not paired" to "paired"; an already-active host is returned as is.
#[cfg(mobile)]
pub fn activate_paired() -> Option<&'static Remote> {
    if let Some(r) = remote() {
        return Some(r);
    }
    let r = from_paired()?;
    let _ = REMOTE.set(r);
    REMOTE.get()
}

fn from_env() -> Option<Remote> {
    let base = std::env::var("KLEIO_HOST_URL").ok()?;
    let device_token = std::env::var("KLEIO_DEVICE_TOKEN").ok()?;
    let base = base.trim_end_matches('/').to_string();
    if !(base.starts_with("https://") || base.starts_with("http://127.0.0.1"))
        || device_token.len() < 32
    {
        log::warn!(
            "kleio: KLEIO_HOST_URL must be https (or loopback) and the token >= 32 chars; ignoring"
        );
        return None;
    }
    log::info!("kleio: remote host mode (env) → {base}");
    let host = base
        .split("//")
        .nth(1)
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .to_string();
    Some(Remote {
        base,
        host,
        device_id: String::new(),
        label: String::from("env"),
        device_token,
        control_credential: std::env::var("KLEIO_CONTROL_CREDENTIAL").ok(),
        admin: false,
        transport: Transport::Url,
        preview_origin: None,
    })
}

/// The pairing, read now: for work that may run before (or without) the
/// boot-time read succeeding, e.g. a Live Activity button pressed in a launch
/// that began while the phone was locked.
#[cfg(target_os = "ios")]
pub fn remote_now() -> Option<Remote> {
    from_env().or_else(from_paired)
}

/// The pairing on disk. On macOS and iOS, which have the link, a link
/// pairing wins over `remote.json`. `kleio_pair` sets it aside, so a pairing
/// by address is the one used from the next launch.
fn from_paired() -> Option<Remote> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    {
        if let Some(r) = link::from_link() {
            return Some(r);
        }
    }
    from_store()
}

fn from_store() -> Option<Remote> {
    let rec = store::load(&crate::home_dir())?;
    let device_token = match keychain::get(&rec.host, keychain::Secret::DeviceToken) {
        Ok(Some(t)) => t,
        Ok(None) => {
            log::warn!(
                "kleio: paired to {} but its token is not in the Keychain; staying local",
                rec.host
            );
            return None;
        }
        Err(e) => {
            log::warn!("kleio: {e}; staying local");
            return None;
        }
    };
    let control_credential = if rec.admin {
        keychain::get(&rec.host, keychain::Secret::ControlCredential)
            .ok()
            .flatten()
    } else {
        None
    };
    log::info!("kleio: remote host mode → {} ({})", rec.base_url, rec.label);
    Some(Remote {
        base: rec.base_url,
        host: rec.host,
        device_id: rec.device_id,
        label: rec.label,
        device_token,
        admin: rec.admin,
        control_credential,
        transport: Transport::Url,
        preview_origin: rec.preview_origin,
    })
}

/// What the webview sees. `active` is what THIS process booted with; `paired`
/// is what is on disk now — they differ between pairing/forgetting and the
/// restart that applies it.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteStatus {
    pub active: Option<ActiveRemote>,
    pub paired: Option<store::HostRecord>,
    /// The `host` of the host on this Mac, so the app can call it "this Mac".
    pub this_mac_host: Option<String>,
    #[cfg(target_os = "macos")]
    pub setup_recovery: Option<&'static str>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveRemote {
    pub base: String,
    pub host: String,
    pub device_id: String,
    pub label: String,
    pub admin: bool,
}

#[tauri::command]
pub fn kleio_remote_status() -> RemoteStatus {
    let home = crate::home_dir();
    let paired = if crate::dev_session::ACTIVE {
        None
    } else {
        paired_now(&home)
    };
    #[cfg(target_os = "macos")]
    let setup_recovery = if remote().is_some() || paired.is_some() {
        None
    } else if [link::path(&home), store::path(&home)]
        .iter()
        .any(|path| path.try_exists().unwrap_or(true))
    {
        // A saved record that failed to load isn't a new installation.
        Some("unreadable")
    } else {
        host_install::setup_recovery(&home)
    };
    RemoteStatus {
        active: remote().map(|r| ActiveRemote {
            base: r.base.clone(),
            host: r.host.clone(),
            device_id: r.device_id.clone(),
            label: r.label.clone(),
            admin: r.admin,
        }),
        paired,
        #[cfg(target_os = "macos")]
        setup_recovery,
        #[cfg(target_os = "macos")]
        this_mac_host: if crate::dev_session::ACTIVE {
            None
        } else {
            host_install::this_mac_host(&crate::home_dir())
        },
        #[cfg(not(target_os = "macos"))]
        this_mac_host: None,
    }
}

/// The pairing on disk that the next launch uses: the link's first on macOS
/// and iOS (`from_paired`'s order), else `remote.json`.
fn paired_now(home: &std::path::Path) -> Option<store::HostRecord> {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    if let Some(record) = link::paired_record(home) {
        return Some(record);
    }
    store::load(home)
}

/// Header the Kleio host checks instead of the sidecar's `x-gg-token`.
pub const DEVICE_TOKEN_HEADER: &str = "x-kleio-device-token";
/// Control macaroon header; admin routes accept it as an alternative to the
/// device's own admin flag.
pub const CONTROL_HEADER: &str = "x-kleio-control";

/// Port placeholder reported to the webview when remote. The frontend only uses
/// the port as a readiness signal and passes it back to Rust commands.
pub const REMOTE_PORT_SENTINEL: u16 = 1;

/// Kleio's own local state directory (`~/.kleio`). The desktop app keeps its
/// few local files here and never in `~/.gg`, which belongs to GG Coder and the
/// `ggcoder` CLI on the same Mac. Everything else lives on the Kleio host.
///
/// On the iPhone `home` is the app's sandbox container, whose root is not
/// writable; `Library/Application Support` is the private, backed-up place for
/// app files there.
pub fn state_dir(home: &std::path::Path) -> std::path::PathBuf {
    if cfg!(target_os = "ios") {
        home.join("Library/Application Support/kleio")
    } else {
        home.join(".kleio")
    }
}

/// Host URLs Kleio pairs with ([`Transport::Url`]): https (Tailscale Serve
/// terminates TLS) and, in a debug build only, exactly
/// `http://127.0.0.1:<port>`, a host on this Mac (`gg-app/scripts/dev-host.mjs`).
/// Mirrors `checked_preview_url` in `files.rs`. Never [`LINK_BASE`]: that's
/// only ever the link's, and no file, QR code or form gives it.
fn host_url_allowed(url: &str) -> bool {
    host_url_allowed_in(url, cfg!(debug_assertions))
}

fn host_url_allowed_in(url: &str, debug_build: bool) -> bool {
    url.starts_with("https://") || (debug_build && is_loopback_http(url))
}

/// The host's base URL over Kleio's link ([`Transport::Link`]). Its requests
/// go to the link's socket, so the name is never looked up, and `.invalid`
/// can't resolve, so it can't be taken for a real address. kleio-host
/// expects it as the Host of a request on the link (`LINK_HOST`).
pub const LINK_BASE: &str = "http://link.kleio.invalid";

/// Exactly `http://127.0.0.1:<1-65535>`, the port written plainly: no user,
/// path, query, fragment or other host.
fn is_loopback_http(url: &str) -> bool {
    url.strip_prefix("http://127.0.0.1:").is_some_and(|port| {
        !port.is_empty()
            && !port.starts_with('0')
            && port.bytes().all(|b| b.is_ascii_digit())
            && port.parse::<u16>().is_ok()
    })
}

/// Kleio Desktop is a client of the Kleio host and nothing else: it never
/// spawns a local engine (sidecar), never sweeps sidecar processes (those on
/// this Mac belong to GG Coder), and shows a connect screen until paired.
pub const REMOTE_ONLY: bool = true;

/// Parse the `id:` line from one SSE frame, if any.
pub fn sse_frame_id(frame: &str) -> Option<u64> {
    frame
        .lines()
        .find_map(|l| l.strip_prefix("id: ").or_else(|| l.strip_prefix("id:")))
        .and_then(|v| v.trim().parse().ok())
}

/// The host writes `: ping` on every event stream each 15 s, so this long with
/// no byte at all means the connection is dead even if the socket looks open
/// (an iPhone that slept, a dropped Wi-Fi, a Tailscale re-route).
pub const STREAM_IDLE: std::time::Duration = std::time::Duration::from_secs(45);

/// Whether the app is on screen, plus a count of changes so a bridge can tell
/// that something happened even if it went away and came back meanwhile.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OnScreen {
    pub changes: u64,
    pub visible: bool,
}

/// The iPhone app going to the background and coming back. A desktop window
/// never leaves the screen in this sense, so there it never changes.
///
/// - Background: every event bridge closes its connection and waits. The host
///   only sends its "finished" notification when nobody is watching a chat,
///   and a frozen app's socket would otherwise look like someone still is.
/// - Back on screen: every bridge reconnects at once from `Last-Event-ID`; the
///   host replays what was missed. iOS froze the sockets meanwhile, so even a
///   stream that looks open is usually dead.
pub struct Presence(tokio::sync::watch::Sender<OnScreen>);

impl Default for Presence {
    fn default() -> Self {
        let start = OnScreen {
            changes: 0,
            visible: true,
        };
        Self(tokio::sync::watch::channel(start).0)
    }
}

impl Presence {
    pub fn subscribe(&self) -> tokio::sync::watch::Receiver<OnScreen> {
        self.0.subscribe()
    }

    /// Back on screen (iPhone: UIKit's will-enter-foreground notification).
    #[cfg_attr(desktop, allow(dead_code))]
    pub fn foreground(&self) {
        self.set(true);
    }

    /// Gone to the background (iPhone: `UIApplicationDidEnterBackground`).
    #[cfg_attr(desktop, allow(dead_code))]
    pub fn background(&self) {
        self.set(false);
    }

    fn set(&self, visible: bool) {
        self.0.send_modify(|p| {
            p.changes = p.changes.wrapping_add(1);
            p.visible = visible;
        });
    }
}

/// How UIKit tells the iPhone app it left the screen and came back, and
/// whether each means on screen. The app has the scene lifecycle
/// (Info.ios.plist), under which UIKit no longer calls the app delegate's
/// `applicationWillEnterForeground:`, tao's only source of
/// `WindowEvent::Resumed`; it still posts both of these. Without the second,
/// the first trip to the background left every event stream waiting for a
/// return it never heard, a new chat's too: its reply showed only once the
/// chat was opened again.
#[cfg_attr(desktop, allow(dead_code))]
pub const ON_SCREEN_NOTIFICATIONS: [(&str, bool); 2] = [
    ("UIApplicationDidEnterBackgroundNotification", false),
    ("UIApplicationWillEnterForegroundNotification", true),
];

/// Wait until the app is on screen; at once if it already is.
pub async fn until_visible(rx: &mut tokio::sync::watch::Receiver<OnScreen>) {
    // An error means the app is shutting down; there is nothing to wait for.
    let _ = rx.wait_for(|p| p.visible).await;
}

/// Which event bridge currently speaks for each window. A bridge used to
/// retire once its window moved to another session, but on the iPhone a
/// window can come BACK to a session it had (reopening a parked chat): an old
/// bridge that was idle through the switch would then pass that check again
/// and deliver every event twice. Each new bridge takes the next number for
/// its window, and only the newest one delivers.
#[derive(Default)]
pub struct BridgeEpochs(std::sync::Mutex<std::collections::HashMap<String, u64>>);

impl BridgeEpochs {
    /// A new bridge takes over `label`; any older one retires at its next check.
    pub fn begin(&self, label: &str) -> u64 {
        let mut map = self.0.lock().unwrap();
        let next = map.get(label).copied().unwrap_or(0).wrapping_add(1);
        map.insert(label.to_string(), next);
        next
    }

    /// Whether the bridge that took `epoch` still speaks for `label`.
    pub fn is_current(&self, label: &str, epoch: u64) -> bool {
        self.0.lock().unwrap().get(label) == Some(&epoch)
    }
}

/// What woke an event bridge that was waiting for its next network chunk.
#[derive(Debug, PartialEq)]
pub enum Wake<T> {
    /// The stream produced an item, or ended (`None`).
    Chunk(Option<T>),
    /// Nothing at all, not even a ping, for the idle limit.
    Idle,
    /// The app went to the background or came back (`Presence`).
    OnScreenChanged,
}

/// Wait for the next chunk, a change in whether the app is on screen, or
/// (when `idle` is set) that long without any chunk — whichever comes first.
pub async fn next_chunk<S>(
    stream: &mut S,
    presence: &mut tokio::sync::watch::Receiver<OnScreen>,
    idle: Option<std::time::Duration>,
) -> Wake<S::Item>
where
    S: futures_util::Stream + Unpin,
{
    use futures_util::future::{select, Either};
    use futures_util::StreamExt;
    let race = async {
        let next = stream.next();
        let changed = presence.changed();
        futures_util::pin_mut!(next, changed);
        match select(next, changed).await {
            Either::Left((item, _)) => Wake::Chunk(item),
            Either::Right((Ok(()), _)) => Wake::OnScreenChanged,
            // The signal's owner is gone (app shutting down): just read on.
            Either::Right((Err(_), next)) => Wake::Chunk(next.await),
        }
    };
    match idle {
        None => race.await,
        Some(limit) => tokio::time::timeout(limit, race)
            .await
            .unwrap_or(Wake::Idle),
    }
}

// ── Host-owned settings ─────────────────────────────────────────────────────
// The sidecar's /settings is the HOST's `~/.gg/gg-app.json`. Session-scoped
// like every other sidecar route; the managed client carries the device token.

/// The host's own words for a refused settings call ("unknown session" after
/// its engine restarted), so the app can tell that apart from a real fault.
async fn host_settings_error(res: reqwest::Response) -> String {
    let status = res.status();
    let said = res
        .json::<serde_json::Value>()
        .await
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(str::to_string));
    match said {
        Some(error) if !error.trim().is_empty() => format!("host settings: {error}"),
        _ => format!("host settings: HTTP {status}"),
    }
}

/// Marker cwd for "let the host's sidecar pick": never sent on the wire.
pub const HOST_DEFAULT_CWD: &str = "kleio://host-default";

pub async fn host_settings(
    client: &reqwest::Client,
    base: &str,
    gg_sid: &str,
) -> Result<serde_json::Value, String> {
    let res = client
        .get(format!("{base}/settings"))
        .header("x-gg-session", gg_sid)
        .send_for(gg_sid)
        .await
        .map_err(|e| format!("host settings: {e}"))?;
    if !res.status().is_success() {
        return Err(host_settings_error(res).await);
    }
    res.json().await.map_err(|e| format!("host settings: {e}"))
}

pub async fn host_settings_save(
    client: &reqwest::Client,
    base: &str,
    gg_sid: &str,
    projects_root: &str,
) -> Result<serde_json::Value, String> {
    let res = client
        .post(format!("{base}/settings"))
        .header("x-gg-session", gg_sid)
        .json(&serde_json::json!({ "projectsRoot": projects_root }))
        .send_for(gg_sid)
        .await
        .map_err(|e| format!("host settings: {e}"))?;
    if !res.status().is_success() {
        return Err(host_settings_error(res).await);
    }
    res.json().await.map_err(|e| format!("host settings: {e}"))
}

/// Make a project folder in the HOST's projects root. The sidecar's
/// `/create-project` validates the name and refuses an existing folder, and
/// its `/projects` scan then lists the new one. Returns `{ path }`.
pub async fn host_create_project(
    client: &reqwest::Client,
    base: &str,
    gg_sid: &str,
    name: &str,
) -> Result<serde_json::Value, String> {
    let cant_reach =
        |e: reqwest::Error| format!("Couldn't reach your host: {}", commands::root_cause(&e));
    let res = client
        .post(format!("{base}/create-project"))
        .header("x-gg-session", gg_sid)
        .json(&serde_json::json!({ "name": name }))
        .send_for(gg_sid)
        .await
        .map_err(cant_reach)?;
    let status = res.status().as_u16();
    let text = res.text().await.map_err(cant_reach)?;
    created_project(status, &text)
}

/// The sidecar's answer: `{ path }`, or its own message (bad name, folder
/// exists), else the status, as every host call reports it.
fn created_project(status: u16, body: &str) -> Result<serde_json::Value, String> {
    // 409 is the sidecar's "that folder already exists".
    if status == 409 {
        let reason = files::host_error(status, body);
        return Err(format!("{}{reason}", crate::PROJECT_EXISTS));
    }
    if !(200..300).contains(&status) {
        return Err(files::host_error(status, body));
    }
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("path")?.as_str().map(str::to_string))
        .filter(|p| !p.trim().is_empty())
        .map(|path| serde_json::json!({ "path": path }))
        .ok_or_else(|| "Your host didn't say where it made the project.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block_on<F: std::future::Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn only_the_newest_bridge_for_a_window_delivers() {
        let epochs = BridgeEpochs::default();
        let first = epochs.begin("main");

        let second = epochs.begin("main");

        assert!(!epochs.is_current("main", first));
        assert!(epochs.is_current("main", second));
    }

    #[test]
    fn windows_take_over_their_bridges_independently() {
        let epochs = BridgeEpochs::default();
        let main = epochs.begin("main");

        epochs.begin("project-2");

        assert!(epochs.is_current("main", main));
    }

    #[test]
    fn a_chunk_wakes_the_bridge() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let mut stream = futures_util::stream::iter([7u8]);
        let woke = block_on(next_chunk(&mut stream, &mut rx, None));
        assert_eq!(woke, Wake::Chunk(Some(7)));
        let woke = block_on(next_chunk(&mut stream, &mut rx, None));
        assert_eq!(woke, Wake::Chunk(None));
    }

    #[test]
    fn going_to_the_background_wakes_a_bridge_waiting_on_a_silent_stream() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let mut silent = futures_util::stream::pending::<u8>();

        presence.background();

        let woke = block_on(next_chunk(&mut silent, &mut rx, None));
        assert_eq!(woke, Wake::OnScreenChanged);
    }

    #[test]
    fn coming_back_on_screen_wakes_a_bridge_waiting_on_a_silent_stream() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let mut silent = futures_util::stream::pending::<u8>();

        presence.foreground();

        let woke = block_on(next_chunk(&mut silent, &mut rx, None));
        assert_eq!(woke, Wake::OnScreenChanged);
    }

    #[test]
    fn a_bridge_stays_disconnected_until_the_app_is_back_on_screen() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let short = std::time::Duration::from_millis(30);
        presence.background();

        let while_away =
            block_on(async { tokio::time::timeout(short, until_visible(&mut rx)).await });
        presence.foreground();
        let once_back =
            block_on(async { tokio::time::timeout(short, until_visible(&mut rx)).await });

        assert!(while_away.is_err(), "waited while in the background");
        assert!(once_back.is_ok(), "carried on once back on screen");
    }

    /// UIKit's own sequence under the scene lifecycle: its two notifications
    /// and no `WindowEvent::Resumed`. The streams must be free to connect after
    /// it, or a chat's reply never streams.
    #[test]
    fn a_trip_to_the_background_and_back_leaves_the_streams_free_to_connect() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let short = std::time::Duration::from_millis(30);
        for posted in [
            "UIApplicationDidEnterBackgroundNotification",
            "UIApplicationWillEnterForegroundNotification",
        ] {
            let (_, visible) = ON_SCREEN_NOTIFICATIONS
                .iter()
                .find(|(name, _)| *name == posted)
                .unwrap_or_else(|| panic!("{posted} is not observed"));
            if *visible {
                presence.foreground();
            } else {
                presence.background();
            }
        }

        let waited = block_on(async { tokio::time::timeout(short, until_visible(&mut rx)).await });

        assert!(waited.is_ok(), "a new chat's stream would wait for ever");
    }

    #[test]
    fn a_window_on_screen_never_waits() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let short = std::time::Duration::from_millis(30);

        let waited = block_on(async { tokio::time::timeout(short, until_visible(&mut rx)).await });

        assert!(waited.is_ok());
    }

    #[test]
    fn a_silent_stream_goes_idle() {
        let presence = Presence::default();
        let mut rx = presence.subscribe();
        let mut silent = futures_util::stream::pending::<u8>();
        let limit = std::time::Duration::from_millis(30);
        let woke = block_on(next_chunk(&mut silent, &mut rx, Some(limit)));
        assert_eq!(woke, Wake::Idle);
    }

    #[test]
    fn kleio_state_is_never_gg_coders() {
        let dir = state_dir(std::path::Path::new("/Users/someone"));
        assert_eq!(dir, std::path::PathBuf::from("/Users/someone/.kleio"));
        const { assert!(REMOTE_ONLY) };
    }

    #[test]
    fn host_url_is_https_or_in_a_debug_build_a_loopback_port() {
        for debug_build in [false, true] {
            assert!(host_url_allowed_in(
                "https://mac-mini-1.x.ts.net:8443",
                debug_build
            ));
            for local in [
                "http://127.0.0.1:52714",
                "http://127.0.0.1:1",
                "http://127.0.0.1:65535",
            ] {
                assert_eq!(
                    host_url_allowed_in(local, debug_build),
                    debug_build,
                    "{local}"
                );
            }
            for refused in [
                "http://127.0.0.1",
                "http://127.0.0.1:",
                "http://127.0.0.1:0",
                "http://127.0.0.1:080",
                "http://127.0.0.1:65536",
                "http://127.0.0.1:+80",
                "http://127.0.0.1:52714/",
                "http://127.0.0.1:52714/kleio",
                "http://127.0.0.1:52714?x=1",
                "http://127.0.0.1:52714#x",
                "http://127.0.0.1:52714@evil.example",
                "http://127.0.0.1.evil.example:52714",
                "http://user@127.0.0.1:52714",
                "http://localhost:52714",
                "http://127.0.0.2:52714",
                "http://[::1]:52714",
                "http://mac-mini-1.x.ts.net:8443",
                "HTTP://127.0.0.1:52714",
                " http://127.0.0.1:52714",
                "127.0.0.1:52714",
                "",
            ] {
                assert!(
                    !host_url_allowed_in(refused, debug_build),
                    "{refused:?} (debug build {debug_build})"
                );
            }
        }
        assert_eq!(
            host_url_allowed("http://127.0.0.1:52714"),
            cfg!(debug_assertions)
        );
        assert!(host_url_allowed("https://mac-mini-1.x.ts.net:8443"));
    }

    /// The link's base is the link's alone: no pairing record, QR code or
    /// typed URL can make a URL client use it.
    #[test]
    fn the_links_url_is_never_a_host_url() {
        for debug_build in [false, true] {
            assert!(!host_url_allowed_in(LINK_BASE, debug_build));
            // Nor the prototype's loopback port, outside a debug build.
            assert_eq!(
                host_url_allowed_in("http://127.0.0.1:47821", debug_build),
                debug_build
            );
        }
        assert!(!host_url_allowed(LINK_BASE));
    }

    /// The name the app gives link requests is the one kleio-host and
    /// kleio-link-host expect on the link.
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    #[test]
    fn the_links_url_names_the_host_kleio_host_expects() {
        assert_eq!(LINK_BASE, format!("http://{}", kleio_link::LINK_HOST));
    }

    #[test]
    fn parses_id_line() {
        assert_eq!(sse_frame_id("id: 42\ndata: {}"), Some(42));
        assert_eq!(sse_frame_id("data: {}"), None);
        assert_eq!(sse_frame_id("id:7\ndata: {}"), Some(7));
    }

    #[test]
    fn a_created_project_is_the_hosts_folder() {
        assert_eq!(
            created_project(200, r#"{"path":"/Users/me/kleio-projects/test"}"#),
            Ok(serde_json::json!({ "path": "/Users/me/kleio-projects/test" }))
        );
    }

    #[test]
    fn a_refused_project_shows_the_hosts_reason() {
        // A taken name is marked, so the dialog can offer to open that folder.
        assert_eq!(
            created_project(
                409,
                r#"{"error":"A folder named \"test\" already exists."}"#
            ),
            Err("exists:A folder named \"test\" already exists.".to_string())
        );
        assert_eq!(
            created_project(400, r#"{"error":"Project name must be lowercase."}"#),
            Err("Project name must be lowercase.".to_string())
        );
        assert_eq!(
            created_project(502, "<html>bad gateway</html>"),
            Err("Your host answered 502".to_string())
        );
    }

    #[test]
    fn a_created_project_needs_a_path() {
        for body in ["{}", r#"{"path":""}"#, r#"{"path":7}"#, "not json"] {
            assert!(created_project(200, body).is_err(), "{body}");
        }
    }
}
