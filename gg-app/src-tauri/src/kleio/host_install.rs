//! "On this Mac" (macOS only): this Mac as Kleio's host, installed from the
//! host the app carries in `Contents/Resources/host` (`scripts/stage-host.mjs`).
//!
//! - `kleio_this_mac_kind`: laptop, desktop or unknown, from `pmset -g batt`,
//!   by the host's own rule (`pmsetHasInternalBattery` in `always-on.ts`): a
//!   line for the Mac's own battery means a laptop, and a UPS's doesn't count.
//! - `kleio_host_install`: runs the app's `install-mini.sh` in app mode, with
//!   `/bin/sh`, a cleared environment and a fixed set of variables. Nothing a
//!   person typed reaches it. The script copies the host into
//!   `host-code/<VERSION>` and starts its three launchd jobs; its output goes
//!   to the host's `logs/install.log`. Then this waits up to a minute for
//!   `/kleio/health`, records the version in `host-code/current`, and retains
//!   prior copies. It reports each step to
//!   the webview: copying, starting, checking. Before any of that it looks
//!   at what this Mac has (`plan_install`): a host this app didn't install
//!   or a port something else holds stops it with nothing changed, and a
//!   host it installed that already answers is left running. Its errors
//!   carry a kind (`InstallError`), which the picker picks its buttons from.
//! - `kleio_host_install_cancel`: Cancel. It ends the installer (which runs
//!   in its own process group), the health wait, or the pairing.
//! - `kleio_this_mac_abandon`: backing out can clear verified setup intent only.
//!   It never runs the installer or removes host code, state or jobs.
//! - `kleio_this_mac_pair`: pairs the app with that host, as admin. The app
//!   keeps its pending device key. A signed setup request makes a code
//!   only that key may use, with no Allow asked. The app then pairs as
//!   `kleio_link_pair` does. The code, and the ticket that carries it, are
//!   never logged.
//! - `kleio_host_update`: once a launch, when the app carries a newer host
//!   than the one it installed, checks for idle. The installer also requires
//!   unloaded jobs; a power status cannot guarantee inactivity.

use std::ffi::OsString;
use std::fs;
use std::future::Future;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::task::Poll;
use std::time::{Duration, Instant};

use kleio_link::iroh::SecretKey;
use kleio_link::ticket::Ticket;
use tauri::ipc::JavaScriptChannelId;
use tauri::{AppHandle, Manager};
use tokio::sync::watch;

use super::{keychain, store};

/// The host's three ports, as `install-mini.sh` sets them: its API (and
/// `/kleio/health`), site previews and the link listener.
const HOST_PORT: u16 = 8443;
const PORTS: [u16; 3] = [HOST_PORT, 8444, 8445];
/// How long the jobs get to answer `/kleio/health` with the engine up.
const HEALTH_WAIT: Duration = Duration::from_secs(60);
/// The installer's PATH: the system's tools only.
const INSTALL_PATH: &str = "/usr/bin:/bin:/usr/sbin:/sbin";

/// What kind of Mac this is, for the picker's words.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MacKind {
    Laptop,
    Desktop,
    Unknown,
}

/// `pmset -g batt`'s output (None when it couldn't run) → the kind of Mac.
pub fn mac_kind(batt: Option<&str>) -> MacKind {
    let Some(batt) = batt else {
        return MacKind::Unknown;
    };
    if batt.lines().any(is_internal_battery) {
        MacKind::Laptop
    } else if batt.contains("Now drawing from") {
        MacKind::Desktop
    } else {
        MacKind::Unknown
    }
}

/// ` -InternalBattery-0 (id=…)`: the Mac's own battery, not a UPS.
fn is_internal_battery(line: &str) -> bool {
    line.trim_start()
        .strip_prefix("-InternalBattery-")
        .and_then(|rest| rest.chars().next())
        .is_some_and(|c| c.is_ascii_digit())
}

/// Laptop, desktop or unknown (`pmset -g batt`), off the main thread.
#[tauri::command]
pub async fn kleio_this_mac_kind() -> MacKind {
    let batt = tauri::async_runtime::spawn_blocking(|| {
        Command::new("/usr/bin/pmset")
            .args(["-g", "batt"])
            .env_clear()
            .stdin(Stdio::null())
            .output()
            .ok()
            .filter(|out| out.status.success())
            .map(|out| String::from_utf8_lossy(&out.stdout).into_owned())
    })
    .await
    .ok()
    .flatten();
    mac_kind(batt.as_deref())
}

fn kleio_support(home: &Path) -> PathBuf {
    home.join("Library/Application Support/Kleio")
}

/// Where each version of the installed host's code goes.
pub fn host_code_root(home: &Path) -> PathBuf {
    kleio_support(home).join("host-code")
}

/// The host's state folder (`src/paths.ts`): kept by every install.
fn host_state(home: &Path) -> PathBuf {
    kleio_support(home).join("host")
}

pub fn install_log(home: &Path) -> PathBuf {
    kleio_support(home).join("logs/install.log")
}

/// The bundled host's `VERSION` (`<app version>+<commit>`), checked as
/// `install-mini.sh` checks its folder's name: one plain name, never `.`,
/// `..`, `current` or a `.partial` copy.
pub fn checked_version(raw: &str) -> Result<String, String> {
    let version = raw.trim();
    let plain = !version.is_empty()
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '+' | '-'));
    if !plain || matches!(version, "." | ".." | "current") || version.ends_with(".partial") {
        return Err(format!(
            "This copy of Kleio carries a host with a version it can't use ({version:?})."
        ));
    }
    Ok(version.to_string())
}

/// A command from the host's code, exactly as it runs: the installer
/// (`/bin/sh` and the script) or the host's own CLI, and the only variables
/// it gets.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InstallCommand {
    pub program: PathBuf,
    pub args: Vec<OsString>,
    pub env: Vec<(&'static str, OsString)>,
}

impl InstallCommand {
    fn command(&self) -> Command {
        let mut command = Command::new(&self.program);
        command
            .args(&self.args)
            .env_clear()
            .envs(self.env.iter().map(|(key, value)| (key, value)))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        command
    }
}

/// `install-mini.sh` in app mode, from `contents` (`Kleio.app/Contents`)
/// into `host-code/<version>`, with the copied `ggnode` as the jobs' node.
pub fn install_command(home: &Path, contents: &Path, version: &str) -> InstallCommand {
    let code = host_code_root(home).join(version);
    InstallCommand {
        program: PathBuf::from("/bin/sh"),
        args: vec![contents.join("Resources/host/install-mini.sh").into()],
        env: vec![
            ("HOME", home.into()),
            ("PATH", INSTALL_PATH.into()),
            ("KLEIO_HOST_MODE", "app".into()),
            ("KLEIO_APP_CONTENTS", contents.into()),
            ("KLEIO_NODE_BIN", code.join("bin/ggnode").into()),
            ("KLEIO_HOST_CODE", code.into()),
        ],
    }
}

/// Each step of the install, as it begins, for the webview.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub enum InstallStep {
    /// Copying the host out of the app.
    Copying,
    /// Starting its launchd jobs.
    Starting,
    /// Waiting for it to answer.
    Checking,
}

type StepFn = Arc<dyn Fn(InstallStep) + Send + Sync>;

/// Why setup stopped: the picker picks its buttons from this.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorKind {
    /// This Mac already runs a Kleio host this app didn't install.
    OtherHost,
    /// Something that isn't Kleio holds one of the host's ports.
    PortBusy,
    /// The host's link never reached a relay.
    Offline,
    /// Cancel stopped it.
    Cancelled,
    Busy,
    RecoveryRequired,
    ReconciliationRequired,
    Incompatible,
    /// Anything else.
    Failed,
}

/// What `kleio_host_install` and `kleio_this_mac_pair` fail with: a kind,
/// and words a person can act on.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct InstallError {
    pub kind: ErrorKind,
    pub message: String,
}

impl InstallError {
    fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

impl From<String> for InstallError {
    fn from(message: String) -> Self {
        if message.contains("reconciliation_required") {
            return reconcile();
        }
        if message.contains("recovery_required") {
            return recovery();
        }
        if message.contains("incompatible") {
            return incompatible();
        }
        Self::new(ErrorKind::Failed, message)
    }
}

// ── Cancel ──────────────────────────────────────────────────────────────────

/// What setup ends with once Cancel stopped it. The picker shows nothing.
const CANCELLED: &str = "Setting up this Mac was cancelled.";

fn cancelled() -> InstallError {
    InstallError::new(ErrorKind::Cancelled, CANCELLED)
}

/// No run: nothing cancels it (the update after a launch).
const NO_RUN: u64 = 0;

/// The run Cancel last asked to stop (`kleio_host_install_cancel`).
fn cancelled_run() -> &'static watch::Sender<u64> {
    static ASKED: OnceLock<watch::Sender<u64>> = OnceLock::new();
    ASKED.get_or_init(|| watch::channel(NO_RUN).0)
}

/// Whether Cancel asked one run of setup to stop. The picker numbers each
/// run and names it to the install, the pairing and the cancel, so a cancel
/// stops that run whichever of them reaches here first, and never a later one.
#[derive(Clone)]
struct Stop {
    run: u64,
    asked: watch::Receiver<u64>,
}

impl Stop {
    fn of(run: u64) -> Self {
        Self::on(run, cancelled_run())
    }

    fn on(run: u64, asked: &watch::Sender<u64>) -> Self {
        Self {
            run,
            asked: asked.subscribe(),
        }
    }

    fn never() -> Self {
        Self::of(NO_RUN)
    }

    fn is_set(&self) -> bool {
        self.run != NO_RUN && *self.asked.borrow() == self.run
    }

    /// Completes once Cancel asks for this run, or never.
    async fn wait(&self) {
        let (run, mut asked) = (self.run, self.asked.clone());
        let stopped = run != NO_RUN && asked.wait_for(|asked| *asked == run).await.is_ok();
        if !stopped {
            std::future::pending::<()>().await;
        }
    }
}

/// `work`'s output, or None once `stop` is asked first: `work` is dropped
/// where it stands.
async fn unless_stopped<T>(stop: &Stop, work: impl Future<Output = T>) -> Option<T> {
    let mut work = std::pin::pin!(work);
    let mut stopped = std::pin::pin!(stop.wait());
    std::future::poll_fn(|cx| {
        if stopped.as_mut().poll(cx).is_ready() {
            return Poll::Ready(None);
        }
        work.as_mut().poll(cx).map(Some)
    })
    .await
}

/// How often the installer is checked for its end, and for Cancel.
const INSTALLER_POLL: Duration = Duration::from_millis(25);
/// How long the installer gets to end after Cancel asks, before it's killed.
const KILL_AFTER: Duration = Duration::from_millis(300);

/// Signals the installer and everything it started: they share its process
/// group, which it leads.
fn signal_group(group: libc::pid_t, signal: libc::c_int) {
    // SAFETY: killpg only sends a signal; a group that's gone is an error it ignores.
    unsafe {
        libc::killpg(group, signal);
    }
}

/// Calls `each` with every line of `reader`, invalid UTF-8 and all.
fn each_line(reader: impl Read, mut each: impl FnMut(&str)) {
    let mut reader = BufReader::new(reader);
    let mut line = Vec::new();
    while matches!(reader.read_until(b'\n', &mut line), Ok(n) if n > 0) {
        each(String::from_utf8_lossy(&line).trim_end_matches(['\r', '\n']));
        line.clear();
    }
}

/// Runs the installer, appending its output to `log`. Starting begins when
/// it says where the code is (`code: …`), which it does once the copy is done.
/// A failure is the installer's own words on stderr. It runs in its own
/// process group. First setup instead drains at the script's safe boundaries.
fn run_installer(
    command: &InstallCommand,
    log: &Path,
    step: &StepFn,
    stop: &Stop,
) -> Result<(), InstallError> {
    step(InstallStep::Copying);
    let log_shown = log.display().to_string();
    let file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log)
        .map_err(|e| format!("Kleio couldn't write its install log ({log_shown}): {e}"))?;
    let file = Arc::new(Mutex::new(file));
    let write = |file: &Mutex<fs::File>, line: &str| {
        if let Ok(mut file) = file.lock() {
            let _ = writeln!(file, "{line}");
        }
    };
    write(&file, &format!("== install {}", super::commands::now_iso()));
    let mut child = command
        .command()
        .process_group(0)
        .spawn()
        .map_err(|e| format!("Kleio couldn't start its installer: {e}"))?;
    let group = child.id() as libc::pid_t;
    let errors = child.stderr.take().map(|stderr| {
        let file = Arc::clone(&file);
        std::thread::spawn(move || {
            let mut lines = Vec::new();
            each_line(stderr, |line| {
                write(&file, line);
                lines.push(line.to_string());
            });
            lines
        })
    });
    let output = child.stdout.take().map(|stdout| {
        let (file, step) = (Arc::clone(&file), Arc::clone(step));
        std::thread::spawn(move || {
            let mut started = false;
            each_line(stdout, |line| {
                write(&file, line);
                if !started && line.starts_with("code: ") {
                    started = true;
                    step(InstallStep::Starting);
                }
            });
        })
    });
    // Killing the group could strand init's writer even after the shell has exited.
    let cooperative = command
        .env
        .iter()
        .any(|(name, _)| matches!(*name, "KLEIO_PROVISION_ID" | "KLEIO_RESUME_ID"));
    let mut asked: Option<Instant> = None;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {}
            Err(e) => break Err(e),
        }
        match asked {
            None if stop.is_set() => {
                if cooperative {
                    // SAFETY: the unreaped child still owns this PID. Signal only the shell.
                    unsafe { libc::kill(group, libc::SIGTERM) };
                } else {
                    signal_group(group, libc::SIGTERM);
                }
                asked = Some(Instant::now());
            }
            Some(at) if !cooperative && at.elapsed() >= KILL_AFTER => {
                signal_group(group, libc::SIGKILL)
            }
            _ => {}
        }
        std::thread::sleep(INSTALLER_POLL);
    };
    if asked.is_some() && !cooperative {
        // Anything it started that outlived it, which would keep the pipes open.
        signal_group(group, libc::SIGKILL);
    }
    if let Some(output) = output {
        let _ = output.join();
    }
    let errors = errors
        .and_then(|reader| reader.join().ok())
        .unwrap_or_default();
    if asked.is_some() {
        write(&file, "== cancelled");
        return Err(cancelled());
    }
    match status {
        Ok(status) if status.success() => Ok(()),
        Ok(status) => {
            write(&file, &format!("== failed ({status})"));
            Err(installer_failure(&errors, &log_shown))
        }
        Err(e) => Err(format!("Kleio's installer stopped unexpectedly: {e}").into()),
    }
}

/// How `install-mini.sh` begins its refusal of a host installed the other
/// way (`refuse_other_install`).
const SCRIPT_REFUSAL: &str = "This Mac already runs a Kleio host that wasn't installed";

/// The installer's own words, or where its log is when it said nothing. Its
/// refusal of a host set up by hand is said as the check before it says it.
fn installer_failure(errors: &[String], log: &str) -> InstallError {
    let said: Vec<&str> = errors
        .iter()
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .collect();
    if said.iter().any(|line| line.starts_with(SCRIPT_REFUSAL)) {
        InstallError::new(ErrorKind::OtherHost, HAND_HOST)
    } else if said.iter().any(|line| line.starts_with("host_busy:")) {
        host_busy()
    } else if said.is_empty() {
        format!("Kleio couldn't set up this Mac's host. What happened is in {log}.").into()
    } else {
        said.join(" ").into()
    }
}

/// What `/kleio/health` said.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Health {
    /// Nothing answered.
    NoAnswer,
    /// Something answered that isn't Kleio's host.
    NotKleio,
    /// The host answered; its engine isn't up yet.
    EngineDown,
    /// The host answered with its engine up.
    Ready,
}

fn health_from(status: u16, body: &str) -> Health {
    match serde_json::from_str::<serde_json::Value>(body) {
        Ok(v) if status == 200 && v["ok"] == true => {
            if v["sidecar"] == "up" {
                Health::Ready
            } else {
                Health::EngineDown
            }
        }
        _ => Health::NotKleio,
    }
}

/// Something that isn't Kleio holds `held`, some of the host's ports.
fn port_busy(held: &[u16]) -> InstallError {
    let names: Vec<String> = held.iter().map(u16::to_string).collect();
    let ports = match names.as_slice() {
        [one] => format!("port {one}"),
        [rest @ .., last] => format!("ports {} and {last}", rest.join(", ")),
        [] => String::new(),
    };
    InstallError::new(
        ErrorKind::PortBusy,
        format!("Another app on this Mac is using {ports}, which Kleio normally uses."),
    )
}

/// Why the host didn't answer in time, in words a person can act on.
/// `busy` lists the host's ports something already holds.
fn health_failure(last: Health, busy: &[u16], log: &str) -> InstallError {
    match last {
        Health::Ready => String::new().into(),
        Health::EngineDown => format!(
            "Kleio's host started, but its engine didn't within a minute. \
             Its logs are in {}.",
            Path::new(log)
                .parent()
                .map_or(log.into(), |dir| dir.display().to_string())
        )
        .into(),
        Health::NotKleio => port_busy(&[HOST_PORT]),
        Health::NoAnswer if !busy.is_empty() => port_busy(busy),
        Health::NoAnswer => {
            format!("Kleio's host didn't start within a minute. What happened is in {log}.").into()
        }
    }
}

/// Whether something holds `port` on this Mac: it can't be bound, or
/// something takes a connection on it (a listener on every address can
/// leave 127.0.0.1 free to bind).
fn port_held(port: u16) -> bool {
    let local = SocketAddr::from(([127, 0, 0, 1], port));
    TcpListener::bind(local).is_err()
        || TcpStream::connect_timeout(&local, Duration::from_millis(300)).is_ok()
}

const PORT_KEYS: [&str; 3] = ["KLEIO_HOST_PORT", "KLEIO_PREVIEW_PORT", "KLEIO_LINK_PORT"];

// The app installer already records all three ports in the launch agent, including across updates.
fn installed_ports(home: &Path) -> Result<[u16; 3], String> {
    let path = home.join("Library/LaunchAgents/com.kleio.host.serve.plist");
    let plist = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(PORTS),
        Err(e) => return Err(format!("Couldn't read Kleio's connection settings: {e}")),
    };
    if !plist.contains(&format!("<string>{}/", host_code_root(home).display())) {
        return Ok(PORTS);
    }
    let mut ports = PORTS;
    for (i, key) in PORT_KEYS.iter().enumerate() {
        let prefix = format!("<key>{key}</key><string>");
        let port = plist.lines().find_map(|line| {
            line.trim()
                .strip_prefix(&prefix)?
                .strip_suffix("</string>")?
                .parse::<u16>()
                .ok()
        });
        ports[i] = port
            .filter(|p| *p >= 1024 && !ports[..i].contains(p))
            .ok_or_else(|| format!("Couldn't read {key} in Kleio's connection settings."))?;
    }
    Ok(ports)
}

fn apply_ports(command: &mut InstallCommand, ports: [u16; 3]) {
    command.env.extend(
        PORT_KEYS
            .into_iter()
            .zip(ports)
            .map(|(key, port)| (key, port.to_string().into())),
    );
}

fn free_ports(mut ports: [u16; 3], busy: &[u16]) -> Result<[u16; 3], InstallError> {
    for i in 0..ports.len() {
        if busy.contains(&ports[i]) {
            ports[i] = (8446..8546)
                .find(|p| !ports.contains(p) && !busy.contains(p) && !port_held(*p))
                .ok_or_else(|| {
                    InstallError::from(
                        "Kleio couldn't find a free connection. Try again.".to_owned(),
                    )
                })?;
        }
    }
    Ok(ports)
}

fn busy_ports(ports: [u16; 3]) -> Vec<u16> {
    ports.into_iter().filter(|port| port_held(*port)).collect()
}

fn health_client() -> Result<reqwest::Client, InstallError> {
    reqwest::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(2))
        .build()
        .map_err(|e| InstallError::from(format!("Kleio couldn't check its host: {e}")))
}

async fn probe_health(client: &reqwest::Client, port: u16) -> Health {
    let url = format!("http://127.0.0.1:{port}/kleio/health");
    let Ok(response) = client.get(url).send().await else {
        return Health::NoAnswer;
    };
    let status = response.status().as_u16();
    match response.text().await {
        Ok(body) => health_from(status, &body),
        Err(_) => Health::NotKleio,
    }
}

/// Waits up to [`HEALTH_WAIT`] for the host to answer with its engine up,
/// unless `stop` ends the wait first.
async fn wait_healthy(log: String, stop: Stop, ports: [u16; 3]) -> Result<(), InstallError> {
    let client = health_client()?;
    let waiting = async {
        let deadline = Instant::now() + HEALTH_WAIT;
        loop {
            let health = probe_health(&client, ports[0]).await;
            if health == Health::Ready {
                return Ok(());
            }
            if Instant::now() >= deadline {
                let busy = if health == Health::NoAnswer {
                    busy_ports(ports)
                } else {
                    Vec::new()
                };
                return Err(if health == Health::NotKleio {
                    port_busy(&[ports[0]])
                } else {
                    health_failure(health, &busy, &log)
                });
            }
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
    };
    unless_stopped(&stop, waiting)
        .await
        .unwrap_or_else(|| Err(cancelled()))
}

// ── Before anything is copied ───────────────────────────────────────────────

/// What the picker says of a host whose jobs run from outside `host-code`.
const HAND_HOST: &str = "This Mac already runs a Kleio host that was set up by hand. \
     Pair with it instead, or uninstall it first.";
/// And of one that answers with none of this user's jobs behind it: another
/// account's, or one run from a Terminal.
const OUTSIDE_HOST: &str = "A Kleio host is already running on this Mac, outside this app. \
     Pair with it instead, or stop it first.";

/// What this Mac already has, read before anything is copied.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Found {
    /// A `com.kleio.host.*` job of this user's that runs from `host-code`:
    /// a host this app installed.
    own_jobs: bool,
    /// One that runs from anywhere else: a host set up by hand.
    other_jobs: bool,
    /// What port 8443 answered.
    health: Health,
    /// The host's ports something holds.
    busy: Vec<u16>,
    /// The version `host-code/current` records.
    current: Option<String>,
}

/// What `kleio_host_install` does about what it found.
#[derive(Debug, Clone, PartialEq, Eq)]
enum InstallPlan {
    /// Run the installer. `first`: this app has no host here yet.
    Install { first: bool },
    /// The host this app installed answers with its engine up: nothing is
    /// copied or restarted, so nothing running on it is cut off.
    Running { version: String },
    /// Stop before anything is changed.
    Refuse(InstallError),
}

fn plan_install(found: &Found) -> InstallPlan {
    if found.other_jobs {
        return InstallPlan::Refuse(InstallError::new(ErrorKind::OtherHost, HAND_HOST));
    }
    if found.own_jobs {
        // Its own jobs hold the ports, so a busy one says nothing here: the
        // health wait after a reinstall names a port something else took.
        return match (found.health, &found.current) {
            (Health::Ready, Some(version)) => InstallPlan::Running {
                version: version.clone(),
            },
            _ => InstallPlan::Install { first: false },
        };
    }
    match found.health {
        Health::Ready | Health::EngineDown => {
            InstallPlan::Refuse(InstallError::new(ErrorKind::OtherHost, OUTSIDE_HOST))
        }
        Health::NotKleio if found.busy.is_empty() => InstallPlan::Refuse(port_busy(&[HOST_PORT])),
        _ if !found.busy.is_empty() => InstallPlan::Refuse(port_busy(&found.busy)),
        _ => InstallPlan::Install {
            first: found.current.is_none(),
        },
    }
}

/// This user's `com.kleio.host.*` jobs, by where they run from, told apart
/// as `install-mini.sh` does (`refuse_other_install`): (from `host-code`,
/// from anywhere else). A plist that can't be read counts as the second.
fn host_jobs(home: &Path) -> (bool, bool) {
    let inside = format!("<string>{}/", host_code_root(home).display());
    let (mut own, mut other) = (false, false);
    let agents = home.join("Library/LaunchAgents");
    let entries = match fs::read_dir(&agents) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound && !agents.is_symlink() => {
            return (false, false)
        }
        Err(_) => return (false, true),
    };
    for entry in entries {
        let Ok(entry) = entry else { return (own, true) };
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("com.kleio.host.") || !name.ends_with(".plist") {
            continue;
        }
        let from_host_code = fs::read(entry.path())
            .is_ok_and(|bytes| String::from_utf8_lossy(&bytes).contains(&inside));
        if from_host_code {
            own = true;
        } else {
            other = true;
        }
    }
    (own, other)
}

/// Reads what this Mac already has. It changes nothing.
async fn look(home: &Path, ports: [u16; 3]) -> Result<Found, InstallError> {
    let health = probe_health(&health_client()?, ports[0]).await;
    let (own_jobs, other_jobs) = host_jobs(home);
    Ok(Found {
        own_jobs,
        other_jobs,
        health,
        busy: busy_ports(ports),
        current: read_current(&host_code_root(home)),
    })
}

pub fn record_current(root: &Path, version: &str) -> io::Result<()> {
    let current = root.join("current");
    let staged = root.join(".current.tmp");
    let mut file = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&staged)?;
    writeln!(file, "{version}")?;
    file.sync_all()?;
    fs::rename(staged, current)?;
    fs::File::open(root)?.sync_all()
}

/// The version `root/current` records: the host the app installed. None when
/// it never installed one.
fn read_current(root: &Path) -> Option<String> {
    fs::read_to_string(root.join("current"))
        .ok()
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

/// The whole install after its checks: the installer, then the health wait.
/// `wait` is the health wait, so tests can stand in for it. `stop` ends
/// either, as `cancelled`.
async fn install_with<F, W>(
    command: InstallCommand,
    log: PathBuf,
    step: StepFn,
    stop: Stop,
    wait: W,
) -> Result<(), InstallError>
where
    W: FnOnce(String, Stop) -> F,
    F: Future<Output = Result<(), InstallError>>,
{
    let shown = log.display().to_string();
    let (running, stopping) = (Arc::clone(&step), stop.clone());
    tauri::async_runtime::spawn_blocking(move || {
        run_installer(&command, &log, &running, &stopping)
    })
    .await
    .map_err(|e| InstallError::from(format!("Kleio's installer stopped unexpectedly: {e}")))??;
    if stop.is_set() {
        return Err(cancelled());
    }
    step(InstallStep::Checking);
    wait(shown, stop).await
}

/// One install at a time.
static INSTALLING: AtomicBool = AtomicBool::new(false);

struct Installing;

impl Installing {
    fn take() -> Result<Self, String> {
        INSTALLING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| "Kleio is already setting up this Mac's host.".to_string())
    }
}

impl Drop for Installing {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::Release);
    }
}

/// The app's `Contents` folder, when it carries a host.
fn app_contents(app: &AppHandle) -> Result<PathBuf, String> {
    let missing =
        || "This copy of Kleio can't set up a host: it was built without one.".to_string();
    let resources = app.path().resource_dir().map_err(|_| missing())?;
    let contents = resources
        .parent()
        .map(Path::to_path_buf)
        .ok_or_else(missing)?;
    if contents.join("Resources/host/install-mini.sh").is_file() {
        Ok(contents)
    } else {
        Err(missing())
    }
}

/// The bundled host's version, from the app's `Contents`.
fn bundled_version(contents: &Path) -> Result<String, String> {
    checked_version(
        &fs::read_to_string(contents.join("Resources/host/VERSION")).unwrap_or_default(),
    )
}

// ── A first setup, and backing out of it ────────────────────────────────────

fn reconcile() -> InstallError {
    InstallError::new(ErrorKind::ReconciliationRequired,"Ask an administrator to check this Mac in Devices before pairing again. Its previous registration may still be active.")
}
fn recovery() -> InstallError {
    InstallError::new(ErrorKind::RecoveryRequired,"Host administration needs independent recovery. Unlocking Kleio cannot replace the host key.")
}
fn host_busy() -> InstallError {
    InstallError::new(
        ErrorKind::Busy,
        "Kleio left the host running. Finish work and try again when its services are stopped.",
    )
}
fn incompatible() -> InstallError {
    InstallError::new(
        ErrorKind::Incompatible,
        "This host needs a reviewed upgrade. Its existing devices and services were left alone.",
    )
}
fn preflight(home: &Path, contents: &Path, first: bool) -> Result<bool, InstallError> {
    let state = host_state(home);
    let present = |path: &Path| match fs::symlink_metadata(path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(_) => Err(recovery()),
    };
    let root = host_code_root(home);
    if kleio_support(home).is_symlink()
        || (present(&root)? && !fs::symlink_metadata(&root).is_ok_and(|m| m.is_dir()))
        || present(&root.join(".current.tmp"))?
    {
        return Err(recovery());
    }
    if !present(&state)? {
        if !first
            || present(&state.with_extension("installation"))?
            || present(&state.with_extension("writer"))?
            || present(&root.join("current"))?
            || present(&home.join("Library/LaunchAgents/com.atlas.host.plist"))?
        {
            return Err(recovery());
        }
        return Ok(true);
    }
    let command = InstallCommand {
        program: contents.join("MacOS/ggnode"),
        args: vec![
            contents.join("Resources/host/dist/cli.js").into(),
            "preflight".into(),
        ],
        env: vec![("HOME", home.into()), ("PATH", INSTALL_PATH.into())],
    };
    match run_pair_command(&command, PAIR_COMMAND_TIMEOUT) {
        Ok(line) if line.trim() == "authority-v2" => Ok(false),
        Err(e) if e.ends_with(": busy") => Err(host_busy()),
        Err(e) if e.contains("incompatible") => Err(incompatible()),
        _ => Err(recovery()),
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingSetup {
    operation: String,
    public: String,
}

fn setup_key(operation: &str) -> Option<SecretKey> {
    let raw = keychain::get(&format!("setup-{operation}"), keychain::Secret::IrohKey).ok()??;
    super::link::decode_key(&raw)
}

fn pending_setup(
    root: &Path,
    create: bool,
    load: impl FnOnce(&str) -> Option<SecretKey>,
) -> Result<(PendingSetup, SecretKey), InstallError> {
    match fs::symlink_metadata(root) {
        Ok(meta) if meta.is_dir() => {}
        Err(e) if create && e.kind() == io::ErrorKind::NotFound => {}
        _ => return Err(reconcile()),
    }
    let path = first_setup(root);
    match fs::symlink_metadata(&path) {
        Ok(meta) if meta.is_file() && meta.len() <= 512 => {
            let pending: PendingSetup =
                serde_json::from_slice(&fs::read(path).map_err(|_| reconcile())?)
                    .map_err(|_| reconcile())?;
            if uuid::Uuid::parse_str(&pending.operation).is_err() {
                return Err(reconcile());
            }
            let key = load(&pending.operation).ok_or_else(reconcile)?;
            if key.public().to_string() != pending.public {
                return Err(reconcile());
            }
            Ok((pending, key))
        }
        Err(e) if create && e.kind() == io::ErrorKind::NotFound => {
            let key = SecretKey::generate();
            let pending = PendingSetup {
                operation: uuid::Uuid::new_v4().to_string(),
                public: key.public().to_string(),
            };
            fs::create_dir_all(root).map_err(|_| reconcile())?;
            keychain::put(
                &format!("setup-{}", pending.operation),
                keychain::Secret::IrohKey,
                &super::link::encode_key(&key),
            )?;
            let mut file = fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)
                .map_err(|_| reconcile())?;
            let data = serde_json::to_vec(&pending).map_err(|_| reconcile())?;
            file.write_all(&data)
                .and_then(|_| file.sync_all())
                .and_then(|_| fs::File::open(root)?.sync_all())
                .map_err(|_| reconcile())?;
            Ok((pending, key))
        }
        _ => Err(reconcile()),
    }
}

// This records setup intent, never proof that a host is unused.
const FIRST_SETUP: &str = ".first-setup";

fn first_setup(root: &Path) -> PathBuf {
    root.join(FIRST_SETUP)
}

pub(super) fn setup_recovery(home: &Path) -> Option<&'static str> {
    if INSTALLING.load(Ordering::Acquire) {
        return Some("busy");
    }
    let root = host_code_root(home);
    match fs::symlink_metadata(first_setup(&root)) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => None,
        Err(_) => Some("unreadable"),
        Ok(meta) if !meta.is_file() => Some("unreadable"),
        Ok(_) if read_current(&root).is_some() => Some("connect"),
        Ok(_) => Some("install"),
    }
}

fn clear_first_setup(root: &Path) {
    match fs::remove_file(first_setup(root)) {
        Ok(()) => log::info!("kleio-this-mac: this Mac's host is in use from here"),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {}
        Err(e) => log::warn!("kleio-this-mac: couldn't clear the first-setup mark: {e}"),
    }
}

// The installer is never used to back out of setup.
#[derive(Debug, Clone)]
struct Setup {
    root: PathBuf,
    log: PathBuf,
    version: String,
    install: InstallCommand,
}

impl Setup {
    fn at(home: &Path, contents: &Path, version: &str) -> Self {
        Self {
            root: host_code_root(home),
            log: install_log(home),
            version: version.to_string(),
            install: install_command(home, contents, version),
        }
    }

    fn first_setup_intent(
        &mut self,
        fresh: bool,
        load: impl FnOnce(&str) -> Option<SecretKey>,
    ) -> Result<(), InstallError> {
        let (pending, _) = pending_setup(&self.root, fresh, load)?;
        let id = if fresh {
            "KLEIO_PROVISION_ID"
        } else {
            "KLEIO_RESUME_ID"
        };
        self.install.env.push((id, pending.operation.into()));
        self.install
            .env
            .push(("KLEIO_FIRST_KEY", pending.public.into()));
        Ok(())
    }

    fn make_log_folder(&self) -> Result<(), InstallError> {
        let Some(dir) = self.log.parent() else {
            return Ok(());
        };
        fs::create_dir_all(dir).map_err(|e| {
            InstallError::from(format!(
                "Kleio couldn't make the host's folder ({}): {e}",
                dir.display()
            ))
        })
    }
}

fn abandon_with(
    home: &Path,
    load: impl FnOnce(&str) -> Option<SecretKey>,
) -> Result<bool, InstallError> {
    let root = host_code_root(home);
    let state = host_state(home);
    let mark = first_setup(&root);
    if kleio_support(home).is_symlink() {
        return Ok(false);
    }
    let Ok((pending, _)) = pending_setup(&root, false, load) else {
        return Ok(false);
    };
    // A copy, job, reservation or uncertain filesystem result requires reconciliation.
    for path in [
        &state,
        &state.with_extension("installation"),
        &state.with_extension("writer"),
    ] {
        if !matches!(fs::symlink_metadata(path), Err(e) if e.kind() == io::ErrorKind::NotFound) {
            return Ok(false);
        }
    }
    if kleio_support(home).is_symlink()
        || !fs::symlink_metadata(&root).is_ok_and(|m| m.is_dir())
        || !fs::read_dir(&root).is_ok_and(|mut entries| {
            entries.all(|entry| entry.is_ok_and(|e| e.file_name() == FIRST_SETUP))
        })
        || host_jobs(home) != (false, false)
    {
        return Ok(false);
    }
    // Recheck the marker after potentially blocking Keychain access.
    let expected = serde_json::to_vec(&pending).map_err(|_| reconcile())?;
    if !fs::symlink_metadata(&mark).is_ok_and(|m| m.is_file() && m.len() <= 512)
        || !fs::read(&mark).is_ok_and(|bytes| bytes == expected)
    {
        return Ok(false);
    }
    fs::remove_file(mark).map_err(|_| reconcile())?;
    Ok(true)
}

async fn set_up<F, W>(
    setup: &Setup,
    first: bool,
    step: StepFn,
    stop: Stop,
    wait: W,
) -> Result<(), InstallError>
where
    W: FnOnce(String, Stop) -> F,
    F: Future<Output = Result<(), InstallError>>,
{
    setup.make_log_folder()?;
    let version = &setup.version;
    log::info!("kleio-host-install: installing {version} (first: {first})");
    // Keep the same pending operation for Retry. Only an explicit Back abandons it.
    install_with(setup.install.clone(), setup.log.clone(), step, stop, wait).await?;
    record_current(&setup.root, version).map_err(|e| {
        InstallError::from(format!(
            "Kleio's host is running, but Kleio couldn't record it: {e}"
        ))
    })?;
    log::info!("kleio-host-install: {version} answered");
    Ok(())
}

/// What `kleio_host_install` ends with.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostInstalled {
    /// The version now running, as `host-code/current` records it.
    pub version: String,
}

/// Installs (or reinstalls) this Mac's host from the one the app carries,
/// and waits until it answers with its engine up. Before anything is copied
/// it looks at what this Mac has (`plan_install`): a host this app didn't
/// install, or a port something else holds, stops it there, and a host it
/// installed that already answers is left running. `run` is the picker's
/// number for this run of setup, which `kleio_host_install_cancel` stops by
/// name: the install then ends as `cancelled`. It tells `on_step` each
/// step as it begins, if the webview gave a channel. Its errors carry a kind
/// (`InstallError`) and say what went wrong in words a person can act on.
#[tauri::command]
pub async fn kleio_host_install(
    app: AppHandle,
    webview: tauri::Webview,
    alternate: Option<bool>,
    on_step: Option<JavaScriptChannelId>,
    run: Option<u64>,
) -> Result<HostInstalled, InstallError> {
    let _installing = Installing::take()?;
    let stop = Stop::of(run.unwrap_or(NO_RUN));
    let contents = app_contents(&app)?;
    let version = bundled_version(&contents)?;
    let home = crate::home_dir();
    let steps = on_step.map(|id| id.channel_on::<_, InstallStep>(webview));
    let step: StepFn = Arc::new(move |step| {
        log::info!("kleio-host-install: {step:?}");
        if let Some(steps) = &steps {
            // The webview may have gone: the install carries on regardless.
            let _ = steps.send(step);
        }
    });
    let mut ports = installed_ports(&home)?;
    let mut found = look(&home, ports).await?;
    if alternate == Some(true)
        && matches!(
            plan_install(&found),
            InstallPlan::Refuse(InstallError {
                kind: ErrorKind::PortBusy,
                ..
            })
        )
    {
        ports = free_ports(ports, &found.busy)?;
        found = look(&home, ports).await?;
    }
    log::info!("kleio-host-install: found {found:?}");
    if stop.is_set() {
        return Err(cancelled());
    }
    match plan_install(&found) {
        InstallPlan::Refuse(e) => Err(e),
        InstallPlan::Running { version } => {
            preflight(&home, &contents, false)?;
            for at in [
                InstallStep::Copying,
                InstallStep::Starting,
                InstallStep::Checking,
            ] {
                step(at);
            }
            Ok(HostInstalled { version })
        }
        InstallPlan::Install { first } => {
            let fresh = preflight(&home, &contents, first)?;
            let mut setup = Setup::at(&home, &contents, &version);
            if fresh
                || (found.current.is_none()
                    && !matches!(
                        fs::symlink_metadata(first_setup(&setup.root)),
                        Err(e) if e.kind() == io::ErrorKind::NotFound
                    ))
            {
                setup.first_setup_intent(fresh, setup_key)?;
            }
            apply_ports(&mut setup.install, ports);
            set_up(&setup, fresh, step, stop, |log, stop| {
                wait_healthy(log, stop, ports)
            })
            .await?;
            Ok(HostInstalled { version })
        }
    }
}

/// Cancel on the picker's steps: stops run `run` of setup wherever it is.
/// First setup finishes its current copy, provisioning or launch batch before
/// stopping. While checking, the wait ends; while connecting, the wait for a code
/// ends, and so does the pairing (`PairCancel`, as `kleio_link_pair_cancel`
/// does). The install or the pairing then ends as `cancelled`.
#[tauri::command]
pub fn kleio_host_install_cancel(app: AppHandle, run: u64) {
    log::info!("kleio-host-install: cancelling setup");
    cancel_run(cancelled_run(), run);
    app.state::<super::link::PairCancel>().cancel();
}

fn cancel_run(asked: &watch::Sender<u64>, run: u64) {
    if run != NO_RUN {
        asked.send_replace(run);
    }
}

// True only when a verified pending marker was cleared, never a host removal.
#[tauri::command]
pub async fn kleio_this_mac_abandon() -> Result<bool, InstallError> {
    let _installing = Installing::take()?;
    let home = crate::home_dir();
    tauri::async_runtime::spawn_blocking(move || abandon_with(&home, setup_key))
        .await
        .map_err(|_| reconcile())?
}

// ── Pairing the app with this Mac's host ────────────────────────────────────

/// How long the app waits for the host's link to reach a relay, so the host
/// can make a code: pairing always goes through a relay.
const PAIR_CODE_WAIT: Duration = Duration::from_secs(60);
/// Between asks while the link isn't on a relay yet.
const PAIR_CODE_PAUSE: Duration = Duration::from_secs(2);
/// The longest one run of the host's `pair` command may take.
const PAIR_COMMAND_TIMEOUT: Duration = Duration::from_secs(20);

/// What setup says when the host's link never reached a relay.
pub const OFFLINE: &str =
    "Kleio needs the internet once to finish setting up. Connect this Mac, then try again.";

/// The host's `pair` command for the app's key `key`, as it runs: the
/// copied `ggnode` and `cli.js`, with only `HOME` and the system's `PATH`.
/// The command signs locally; the app never touches the operator key.
pub fn pair_command(home: &Path, code: &Path, key: &str) -> InstallCommand {
    InstallCommand {
        program: code.join("bin/ggnode"),
        args: vec![
            code.join("dist/cli.js").into(),
            "pair".into(),
            "--admin".into(),
            "--for-key".into(),
            key.into(),
            "--json".into(),
        ],
        env: vec![("HOME", home.into()), ("PATH", INSTALL_PATH.into())],
    }
}

/// What the host's `pair --for-key --json` printed.
#[derive(PartialEq, Eq)]
pub enum PairLine {
    /// The pairing ticket, which carries the code.
    Ticket(String),
    /// Why there's no ticket: `link_down` while the link isn't on a relay.
    NoTicket(String),
}

impl std::fmt::Debug for PairLine {
    // The ticket carries the code: not even a debug print shows it.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ticket(_) => f.write_str("Ticket(…)"),
            Self::NoTicket(why) => f.debug_tuple("NoTicket").field(why).finish(),
        }
    }
}

const BAD_PAIR_LINE: &str =
    "This Mac's host answered in a way Kleio doesn't understand. Update Kleio, then try again.";

/// The command's last line. An error never repeats what it printed, which
/// may carry the code.
pub fn parse_pair_line(stdout: &str) -> Result<PairLine, String> {
    let line = stdout
        .lines()
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or_default();
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|_| BAD_PAIR_LINE.to_string())?;
    if let (Some(ticket), true) = (value["ticket"].as_str(), value["expiresAt"].is_u64()) {
        return Ok(PairLine::Ticket(ticket.to_string()));
    }
    match value["ticketError"].as_str() {
        Some(why) => Ok(PairLine::NoTicket(why.to_string())),
        None => Err(BAD_PAIR_LINE.to_string()),
    }
}

/// `why`, if it's one plain word, as the host's reasons are; otherwise a
/// stand-in, so nothing odd reaches the log.
fn plain_reason(why: &str) -> &str {
    let plain = !why.is_empty()
        && why.len() <= 32
        && why.chars().all(|c| c.is_ascii_lowercase() || c == '_');
    if plain {
        why
    } else {
        "unknown"
    }
}

/// What the log says about a line: never its ticket.
pub fn pair_line_text(line: &PairLine) -> String {
    match line {
        PairLine::Ticket(_) => "the host made a pairing code for this Mac's key".to_string(),
        PairLine::NoTicket(why) => format!(
            "the host can't make a pairing code yet ({})",
            plain_reason(why)
        ),
    }
}

/// The command's own words on stderr (its last line), or a plain failure.
fn pair_failure(stderr: &str) -> String {
    let said = stderr
        .lines()
        .map(|line| line.trim().trim_start_matches("kleio-host:").trim())
        .rfind(|line| !line.is_empty())
        .map(|line| line.chars().take(300).collect::<String>());
    match said {
        Some(said) => format!("Kleio couldn't get a pairing code from this Mac's host: {said}"),
        None => "Kleio couldn't get a pairing code from this Mac's host.".to_string(),
    }
}

/// Runs `command` for up to `limit`: its stdout when it succeeds. Its stdout
/// may carry the code, so only its stderr goes into an error.
fn run_pair_command(command: &InstallCommand, limit: Duration) -> Result<String, String> {
    let mut child = command
        .command()
        .spawn()
        .map_err(|e| format!("Kleio couldn't ask this Mac's host for a pairing code: {e}"))?;
    let read_all = |pipe: Option<Box<dyn Read + Send>>| {
        pipe.map(|mut pipe| {
            std::thread::spawn(move || {
                let mut bytes = Vec::new();
                let _ = pipe.read_to_end(&mut bytes);
                String::from_utf8_lossy(&bytes).into_owned()
            })
        })
    };
    let stdout = read_all(
        child
            .stdout
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let stderr = read_all(
        child
            .stderr
            .take()
            .map(|p| Box::new(p) as Box<dyn Read + Send>),
    );
    let deadline = Instant::now() + limit;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("This Mac's host didn't answer in time. Try again.".to_string());
            }
            Err(e) => return Err(format!("Kleio lost its ask to this Mac's host: {e}")),
        }
    };
    let joined = |reader: Option<std::thread::JoinHandle<String>>| {
        reader
            .and_then(|reader| reader.join().ok())
            .unwrap_or_default()
    };
    let (stdout, stderr) = (joined(stdout), joined(stderr));
    if status.success() {
        Ok(stdout)
    } else {
        Err(pair_failure(&stderr))
    }
}

/// Asks (`ask`, the command's stdout) until the host gives a ticket, for up
/// to `wait`, `pause` apart, while its link isn't on a relay yet: the ticket.
/// Any other answer ends it at once, and so does `stop`, as `cancelled`.
async fn ticket_until<A, F>(
    mut ask: A,
    wait: Duration,
    pause: Duration,
    stop: &Stop,
) -> Result<String, InstallError>
where
    A: FnMut() -> F,
    F: Future<Output = Result<String, String>>,
{
    let asking = async {
        let deadline = Instant::now() + wait;
        loop {
            let line = parse_pair_line(&ask().await?)?;
            log::info!("kleio-this-mac: {}", pair_line_text(&line));
            match line {
                PairLine::Ticket(ticket) => return Ok(ticket),
                PairLine::NoTicket(why) if why == "link_down" => {
                    if Instant::now() >= deadline {
                        return Err(InstallError::new(ErrorKind::Offline, OFFLINE));
                    }
                    tokio::time::sleep(pause).await;
                }
                PairLine::NoTicket(why) => {
                    return Err(format!(
                        "This Mac's host can't make a pairing code ({}). Its logs are in {}.",
                        plain_reason(&why),
                        install_log(&crate::home_dir())
                            .parent()
                            .map_or_else(String::new, |dir| dir.display().to_string())
                    )
                    .into())
                }
            }
        }
    };
    unless_stopped(stop, asking)
        .await
        .unwrap_or_else(|| Err(cancelled()))
}

/// Pairs this app, as admin, with the host it installed on this Mac, with no
/// Allow asked: the host makes a code only this app's new key may use. Then
/// it saves and switches the pairing on, as `kleio_link_pair` does, so on a
/// Mac the app relaunches to use it. The device is listed under the Mac's
/// name. A completed registration must be reconciled, never minted twice.
/// `kleio_host_install_cancel` for `run` ends it as `cancelled`.
#[tauri::command]
pub async fn kleio_this_mac_pair(
    app: AppHandle,
    run: Option<u64>,
) -> Result<store::HostRecord, InstallError> {
    let _installing = Installing::take()?;
    let stop = Stop::of(run.unwrap_or(NO_RUN));
    let home = crate::home_dir();
    let root = host_code_root(&home);
    let version = read_current(&root)
        .ok_or_else(|| "Set up Kleio on this Mac first.".to_string())
        .and_then(|version| checked_version(&version))
        .map_err(InstallError::from)?;
    if let Some(saved) = super::link::paired_record(&home) {
        if this_mac_host(&home).as_deref() == Some(saved.host.as_str()) {
            if super::remote().is_some_and(|r| {
                r.transport.is_link() && r.device_id == saved.device_id && r.host == saved.host
            }) && this_mac_keep_awake(&home).await.is_some()
            {
                clear_first_setup(&root);
                return Ok(saved);
            }
            return Err(reconcile());
        }
    }
    let (pending, key) = pending_setup(&root, false, setup_key)?;
    let mut command = pair_command(&home, &root.join(&version), &pending.public);
    command.args[1] = "pair-setup".into();
    command.args.insert(2, pending.operation.clone().into());
    apply_ports(&mut command, installed_ports(&home)?);
    let ask = || {
        let command = command.clone();
        async move {
            tauri::async_runtime::spawn_blocking(move || {
                run_pair_command(&command, PAIR_COMMAND_TIMEOUT)
            })
            .await
            .map_err(|e| format!("Kleio lost its ask to this Mac's host: {e}"))?
        }
    };
    let ticket = ticket_until(ask, PAIR_CODE_WAIT, PAIR_CODE_PAUSE, &stop).await?;
    let ticket: Ticket = ticket
        .parse()
        .map_err(|_| InstallError::from(BAD_PAIR_LINE.to_string()))?;
    let label = super::commands::label_or_default("");
    // From here Cancel stops the pairing itself (`PairCancel`).
    if stop.is_set() {
        return Err(cancelled());
    }
    log::info!("kleio-this-mac: pairing with this Mac's host as {label}");
    let paired = super::link::pair_with_key(app, key, &ticket, &label, |stage| {
        log::info!("kleio-this-mac: {}", stage.text());
    })
    .await
    .map_err(pair_error)?;
    clear_first_setup(&root);
    let _ = keychain::delete(
        &format!("setup-{}", pending.operation),
        keychain::Secret::IrohKey,
    );
    Ok(paired)
}

/// The link's pairing error, with its kind: Cancel's own is `cancelled`.
fn pair_error(message: String) -> InstallError {
    if message == super::link::PAIRING_CANCELLED {
        InstallError::new(ErrorKind::Cancelled, message)
    } else {
        message.into()
    }
}

// ── Updating the host after an app update ───────────────────────────────────

/// What `kleio_host_update` found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum HostUpdate {
    /// The app never installed a host on this Mac.
    NotInstalled,
    /// The host it installed is the one it carries.
    UpToDate,
    /// A run holds the host awake, or Kleio couldn't ask: the next launch
    /// tries again.
    Waiting,
    /// It installs the host it carries.
    Update,
}

/// `current` (what `host-code/current` records), the app's `bundled`
/// version and the host's `keepAwake` (None when it couldn't be asked) →
/// what to do. Only explicit idle permits a further check.
pub fn needs_update(current: Option<&str>, bundled: &str, keep_awake: Option<&str>) -> HostUpdate {
    match (current, keep_awake) {
        (None, _) => HostUpdate::NotInstalled,
        (Some(current), _) if current == bundled => HostUpdate::UpToDate,
        (Some(_), Some("idle")) => HostUpdate::Update,
        (Some(_), _) => HostUpdate::Waiting,
    }
}

/// The name of the host on this Mac, as a pairing with it records it: its
/// `node-id`. None when this Mac has never run one.
pub fn this_mac_host(home: &Path) -> Option<String> {
    let node = fs::read_to_string(host_state(home).join("node-id")).ok()?;
    let node = node.trim();
    (!node.is_empty()).then(|| node.to_string())
}

/// `GET /kleio/host`'s `keepAwake`, through the app's own pairing, when
/// that's with this Mac's host (its node ID matches the host's `node-id`).
/// None when it's with another host, or there's no answer.
async fn this_mac_keep_awake(home: &Path) -> Option<String> {
    let remote = super::remote()?;
    if this_mac_host(home).as_deref() != Some(remote.host.as_str()) {
        log::info!("kleio-host-update: this app is paired with another host");
        return None;
    }
    let answer = super::commands::api_client(remote)
        .ok()?
        .get(format!("{}/kleio/host", remote.base))
        .timeout(Duration::from_secs(10))
        .send()
        .await
        .ok()?;
    if !answer.status().is_success() {
        return None;
    }
    let body: serde_json::Value = answer.json().await.ok()?;
    body["keepAwake"].as_str().map(str::to_string)
}

/// Once a launch, once the app reaches its host: installs the host the app
/// carries if it's newer than the one the app installed on this Mac, unless
/// a run is going on there. Nothing when the app never installed one.
#[tauri::command]
pub async fn kleio_host_update(app: AppHandle) -> Result<HostUpdate, String> {
    if option_env!("KLEIO_LOCAL_BUILD").is_some() || crate::dev_session::ACTIVE {
        return Ok(HostUpdate::NotInstalled);
    }
    let home = crate::home_dir();
    let current = read_current(&host_code_root(&home));
    if current.is_none() {
        return Ok(HostUpdate::NotInstalled);
    }
    let contents = app_contents(&app)?;
    let bundled = bundled_version(&contents)?;
    let keep_awake = if current.as_deref() == Some(bundled.as_str()) {
        None
    } else {
        this_mac_keep_awake(&home).await
    };
    let update = needs_update(current.as_deref(), &bundled, keep_awake.as_deref());
    log::info!(
        "kleio-host-update: {update:?} (installed {}, carried {bundled})",
        current.as_deref().unwrap_or("none")
    );
    if update != HostUpdate::Update {
        return Ok(update);
    }
    let _installing = Installing::take()?;
    let step: StepFn = Arc::new(|step| log::info!("kleio-host-update: {step:?}"));
    let ports = installed_ports(&home)?;
    if read_current(&host_code_root(&home)) != current
        || this_mac_keep_awake(&home).await.as_deref() != Some("idle")
    {
        return Ok(HostUpdate::Waiting);
    }
    if let Err(e) = preflight(&home, &contents, false) {
        if e.kind == ErrorKind::Busy {
            return Ok(HostUpdate::Waiting);
        }
        return Err(e.message);
    }
    let mut setup = Setup::at(&home, &contents, &bundled);
    apply_ports(&mut setup.install, ports);
    match set_up(&setup, false, step, Stop::never(), |log, stop| {
        wait_healthy(log, stop, ports)
    })
    .await
    {
        Ok(()) => Ok(HostUpdate::Update),
        Err(e) if e.kind == ErrorKind::Busy => Ok(HostUpdate::Waiting),
        Err(e) => Err(e.message),
    }
}

#[tauri::command]
pub async fn kleio_open_ollama() -> Result<(), String> {
    let opened = Command::new("/usr/bin/open")
        .args(["-a", "Ollama"])
        .status();
    if opened.is_ok_and(|s| s.success()) {
        Ok(())
    } else {
        Err("Open the Ollama app or run ollama serve, then check again.".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    const MACBOOK: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/kleio-host/test/fixtures/always-on/macbook-batt.txt"
    ));
    const MINI: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/kleio-host/test/fixtures/always-on/mini-batt.txt"
    ));
    const DESKTOP_WITH_UPS: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../packages/kleio-host/test/fixtures/always-on/built-desktop-ups-batt.txt"
    ));

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "kleio-host-install-{name}-{}-{}",
            std::process::id(),
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_mac_with_its_own_battery_is_a_laptop() {
        assert_eq!(mac_kind(Some(MACBOOK)), MacKind::Laptop);
    }

    #[test]
    fn a_mac_without_one_is_a_desktop_even_with_a_ups() {
        assert_eq!(mac_kind(Some(MINI)), MacKind::Desktop);
        assert_eq!(mac_kind(Some(DESKTOP_WITH_UPS)), MacKind::Desktop);
    }

    #[test]
    fn no_or_odd_pmset_output_is_unknown() {
        assert_eq!(mac_kind(None), MacKind::Unknown);
        assert_eq!(mac_kind(Some("")), MacKind::Unknown);
        assert_eq!(mac_kind(Some("pmset: unknown option")), MacKind::Unknown);
        assert_eq!(
            mac_kind(Some(" -InternalBattery-x (id=1)")),
            MacKind::Unknown
        );
        assert_eq!(
            serde_json::to_string(&MacKind::Laptop).unwrap(),
            "\"laptop\""
        );
    }

    #[test]
    fn the_installer_is_sh_and_the_script_with_only_its_variables() {
        let home = Path::new("/Users/finn");
        let contents = Path::new("/Applications/Kleio.app/Contents");
        let code = "/Users/finn/Library/Application Support/Kleio/host-code/2.2.0+3f10e6b3";

        let command = install_command(home, contents, "2.2.0+3f10e6b3");

        assert_eq!(
            command,
            InstallCommand {
                program: PathBuf::from("/bin/sh"),
                args: vec![
                    "/Applications/Kleio.app/Contents/Resources/host/install-mini.sh".into()
                ],
                env: vec![
                    ("HOME", "/Users/finn".into()),
                    ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin".into()),
                    ("KLEIO_HOST_MODE", "app".into()),
                    (
                        "KLEIO_APP_CONTENTS",
                        "/Applications/Kleio.app/Contents".into()
                    ),
                    ("KLEIO_NODE_BIN", format!("{code}/bin/ggnode").into()),
                    ("KLEIO_HOST_CODE", code.into()),
                ],
            }
        );
    }

    #[test]
    fn the_installer_gets_none_of_the_apps_environment() {
        let dir = temp_dir("env");
        let script = dir.join("env.sh");
        fs::write(&script, "env\n").unwrap();
        let command = InstallCommand {
            program: PathBuf::from("/bin/sh"),
            args: vec![script.into()],
            env: vec![("KLEIO_HOST_MODE", "app".into())],
        };
        let log = dir.join("install.log");
        let step: StepFn = Arc::new(|_| {});

        run_installer(&command, &log, &step, &Stop::never()).unwrap();

        let text = fs::read_to_string(&log).unwrap();
        assert!(text.contains("KLEIO_HOST_MODE=app"), "{text}");
        // The test process has HOME (and, under cargo, CARGO_*); the installer mustn't.
        assert!(!text.lines().any(|l| l.starts_with("HOME=")), "{text}");
        assert!(!text.lines().any(|l| l.starts_with("CARGO")), "{text}");
        fs::remove_dir_all(dir).unwrap();
    }

    fn fake_installer(dir: &Path, body: &str) -> InstallCommand {
        let script = dir.join("install.sh");
        fs::write(&script, body).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o644)).unwrap();
        InstallCommand {
            program: PathBuf::from("/bin/sh"),
            args: vec![script.into()],
            env: Vec::new(),
        }
    }

    fn recorded() -> (StepFn, Arc<Mutex<Vec<InstallStep>>>) {
        let steps = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&steps);
        (Arc::new(move |step| seen.lock().unwrap().push(step)), steps)
    }

    #[test]
    fn steps_go_copying_starting_checking_and_the_output_goes_to_the_log() {
        let dir = temp_dir("steps");
        let command = fake_installer(
            &dir,
            "echo 'code: /x (copied from /y)'\necho 'kleio-host installed.'\necho 'a warning' >&2\n",
        );
        let log = dir.join("install.log");
        let (step, steps) = recorded();

        let result = tauri::async_runtime::block_on(install_with(
            command,
            log.clone(),
            step,
            Stop::never(),
            |_, _| async { Ok(()) },
        ));

        assert_eq!(result, Ok(()));
        assert_eq!(
            *steps.lock().unwrap(),
            [
                InstallStep::Copying,
                InstallStep::Starting,
                InstallStep::Checking
            ]
        );
        let text = fs::read_to_string(&log).unwrap();
        assert!(text.starts_with("== install "), "{text}");
        for line in [
            "code: /x (copied from /y)",
            "kleio-host installed.",
            "a warning",
        ] {
            assert!(text.contains(line), "{text}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_failed_install_stops_at_its_step_with_the_installers_words() {
        let dir = temp_dir("fails");
        let command = fake_installer(
            &dir,
            "echo 'The disk is full.' >&2\necho 'Nothing was changed.' >&2\nexit 1\n",
        );
        let (step, steps) = recorded();
        let waited = Arc::new(AtomicBool::new(false));
        let waited_too = Arc::clone(&waited);

        let result = tauri::async_runtime::block_on(install_with(
            command,
            dir.join("install.log"),
            step,
            Stop::never(),
            move |_, _| async move {
                waited_too.store(true, Ordering::SeqCst);
                Ok(())
            },
        ));

        assert_eq!(
            result,
            Err(InstallError::new(
                ErrorKind::Failed,
                "The disk is full. Nothing was changed."
            ))
        );
        assert_eq!(*steps.lock().unwrap(), [InstallStep::Copying]);
        assert!(!waited.load(Ordering::SeqCst));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_installer_that_says_nothing_points_at_its_log() {
        assert_eq!(
            installer_failure(&[String::new()], "/l/install.log"),
            InstallError::new(
                ErrorKind::Failed,
                "Kleio couldn't set up this Mac's host. What happened is in /l/install.log."
            )
        );
    }

    #[test]
    fn the_scripts_own_refusal_is_said_in_plain_words() {
        // install-mini.sh's refuse_other_install, word for word.
        let said = [
            "This Mac already runs a Kleio host that wasn't installed by the Kleio app",
            "(/Users/finn/Library/LaunchAgents/com.kleio.host.serve.plist runs from outside /Users/finn/Library/Application Support/Kleio/host-code).",
            "Nothing was changed. To use this Mac's host from the app, uninstall that one first.",
        ]
        .map(String::from);
        let error = installer_failure(&said, "/l/install.log");
        assert_eq!(error, InstallError::new(ErrorKind::OtherHost, HAND_HOST));
        assert!(!error.message.contains('/'), "{}", error.message);
        let script = include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/kleio-host/scripts/install-mini.sh"
        ));
        assert!(script.contains(SCRIPT_REFUSAL));
    }

    fn found(own_jobs: bool, health: Health) -> Found {
        Found {
            own_jobs,
            other_jobs: false,
            health,
            busy: Vec::new(),
            current: None,
        }
    }

    fn refusal(found: &Found) -> InstallError {
        match plan_install(found) {
            InstallPlan::Refuse(error) => error,
            plan => panic!("not refused: {plan:?}"),
        }
    }

    #[test]
    fn alternate_connections_survive_pairing_and_updates() {
        let home = temp_dir("alternate-ports");
        assert_eq!(installed_ports(&home).unwrap(), PORTS);
        let ports = free_ports(PORTS, &[8443, 8445]).unwrap();
        assert_eq!(ports[1], 8444);
        assert_ne!(ports[0], ports[2]);
        assert!(!PORTS.contains(&ports[0]) && !PORTS.contains(&ports[2]));
        let agents = home.join("Library/LaunchAgents");
        fs::create_dir_all(&agents).unwrap();
        let path = agents.join("com.kleio.host.serve.plist");
        let mut plist = format!(
            "<string>{}/node</string>\n",
            host_code_root(&home).display()
        );
        for (key, port) in PORT_KEYS.iter().zip(ports) {
            plist.push_str(&format!("  <key>{key}</key><string>{port}</string>\n"));
        }
        fs::write(&path, &plist).unwrap();
        let saved = installed_ports(&home).unwrap();
        assert_eq!(saved, ports);
        for mut command in [
            pair_command(&home, &home, "test"),
            install_command(&home, &home, "test"),
        ] {
            apply_ports(&mut command, saved);
            for (key, port) in PORT_KEYS.iter().zip(ports) {
                assert!(command.env.contains(&(*key, port.to_string().into())));
            }
        }
        fs::write(&path, plist.replace("8444", "0")).unwrap();
        assert!(installed_ports(&home).is_err());
    }

    #[test]
    fn a_mac_with_nothing_on_it_gets_a_first_install() {
        assert_eq!(
            plan_install(&found(false, Health::NoAnswer)),
            InstallPlan::Install { first: true }
        );
        // Code this app recorded, with its jobs gone: not a first install.
        let recorded = Found {
            current: Some("2.3.0+a".into()),
            ..found(false, Health::NoAnswer)
        };
        assert_eq!(
            plan_install(&recorded),
            InstallPlan::Install { first: false }
        );
    }

    #[test]
    fn a_host_set_up_by_hand_is_left_alone() {
        for health in [Health::NoAnswer, Health::EngineDown, Health::Ready] {
            // Even beside jobs of this app's own, and whatever answers.
            for own_jobs in [false, true] {
                let hand = Found {
                    other_jobs: true,
                    busy: vec![8443],
                    current: Some("2.3.0+a".into()),
                    ..found(own_jobs, health)
                };
                assert_eq!(
                    refusal(&hand),
                    InstallError::new(
                        ErrorKind::OtherHost,
                        "This Mac already runs a Kleio host that was set up by hand. Pair with it instead, or uninstall it first."
                    )
                );
            }
        }
    }

    #[test]
    fn kleio_answering_with_none_of_this_users_jobs_is_another_host() {
        for health in [Health::Ready, Health::EngineDown] {
            let outside = Found {
                busy: vec![8443, 8444, 8445],
                ..found(false, health)
            };
            assert_eq!(
                refusal(&outside),
                InstallError::new(
                    ErrorKind::OtherHost,
                    "A Kleio host is already running on this Mac, outside this app. Pair with it instead, or stop it first."
                )
            );
        }
    }

    #[test]
    fn a_port_something_else_holds_is_named_before_anything_is_installed() {
        let held = |health, busy: &[u16]| {
            refusal(&Found {
                busy: busy.to_vec(),
                ..found(false, health)
            })
        };
        let busy = |ports: &str| {
            InstallError::new(
                ErrorKind::PortBusy,
                format!("Another app on this Mac is using {ports}, which Kleio normally uses."),
            )
        };
        assert_eq!(held(Health::NotKleio, &[8443]), busy("port 8443"));
        assert_eq!(held(Health::NotKleio, &[]), busy("port 8443"));
        assert_eq!(held(Health::NoAnswer, &[8443]), busy("port 8443"));
        assert_eq!(held(Health::NoAnswer, &[8444]), busy("port 8444"));
        assert_eq!(
            held(Health::NoAnswer, &[8444, 8445]),
            busy("ports 8444 and 8445")
        );
    }

    #[test]
    fn this_apps_host_already_answering_is_left_running() {
        let running = Found {
            busy: vec![8443, 8444, 8445],
            current: Some("2.2.0+old".into()),
            ..found(true, Health::Ready)
        };
        // Whatever version it is: kleio_host_update moves an older one later.
        assert_eq!(
            plan_install(&running),
            InstallPlan::Running {
                version: "2.2.0+old".into()
            }
        );
    }

    #[test]
    fn this_apps_host_not_answering_or_never_recorded_is_reinstalled() {
        for health in [Health::NoAnswer, Health::NotKleio, Health::EngineDown] {
            let down = Found {
                busy: vec![8443],
                current: Some("2.3.0+a".into()),
                ..found(true, health)
            };
            assert_eq!(
                plan_install(&down),
                InstallPlan::Install { first: false },
                "{health:?}"
            );
        }
        assert_eq!(
            plan_install(&found(true, Health::Ready)),
            InstallPlan::Install { first: false }
        );
    }

    #[test]
    fn jobs_are_told_apart_by_where_they_run_from() {
        let home = temp_dir("jobs");
        let agents = home.join("Library/LaunchAgents");
        assert_eq!(host_jobs(&home), (false, false));
        fs::create_dir_all(&agents).unwrap();
        let plist = |name: &str, program: &str| {
            fs::write(
                agents.join(name),
                format!("<plist><array><string>{program}</string></array></plist>"),
            )
            .unwrap();
        };
        // Other apps' jobs, and Kleio's older generations, aren't the host's.
        plist("com.apple.thing.plist", "/usr/bin/thing");
        plist("com.kleio.host-spike.plist", "/Users/finn/spike/cli.js");
        plist(
            "com.kleio.host.serve.plist.bak",
            "/Users/finn/kleio-host/dist/cli.js",
        );
        assert_eq!(host_jobs(&home), (false, false));
        let code = host_code_root(&home).join("2.3.0+a/dist/cli.js");
        plist("com.kleio.host.serve.plist", &code.display().to_string());
        assert_eq!(host_jobs(&home), (true, false));
        plist(
            "com.kleio.host.link.plist",
            "/Users/finn/kleio-host/bin/kleio-link-host",
        );
        assert_eq!(host_jobs(&home), (true, true));
        fs::remove_file(agents.join("com.kleio.host.serve.plist")).unwrap();
        assert_eq!(host_jobs(&home), (false, true));
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_port_is_held_while_something_listens_on_it() {
        // On 127.0.0.1, then on every address.
        for address in ["127.0.0.1:0", "0.0.0.0:0"] {
            let listener = TcpListener::bind(address).unwrap();
            let port = listener.local_addr().unwrap().port();
            assert!(port_held(port), "{address}");
            drop(listener);
            // Another test may take the freed port for a moment: look again before saying it's held.
            let freed = (0..20).any(|_| {
                !port_held(port) || {
                    std::thread::sleep(Duration::from_millis(50));
                    false
                }
            });
            assert!(freed, "{address}");
        }
    }

    #[test]
    fn an_error_is_its_kind_and_its_words() {
        let json = |kind| serde_json::to_value(InstallError::new(kind, "Words.")).unwrap();
        for (kind, word) in [
            (ErrorKind::OtherHost, "otherHost"),
            (ErrorKind::PortBusy, "portBusy"),
            (ErrorKind::Offline, "offline"),
            (ErrorKind::Cancelled, "cancelled"),
            (ErrorKind::Failed, "failed"),
        ] {
            assert_eq!(
                json(kind),
                serde_json::json!({ "kind": word, "message": "Words." })
            );
        }
        // A plain message is a failure of no special kind.
        assert_eq!(
            InstallError::from("Words.".to_string()),
            InstallError::new(ErrorKind::Failed, "Words.")
        );
        assert_eq!(
            pair_error(super::super::link::PAIRING_CANCELLED.to_string()).kind,
            ErrorKind::Cancelled
        );
        assert_eq!(pair_error("No.".to_string()).kind, ErrorKind::Failed);
    }

    #[test]
    fn steps_serialize_as_words() {
        assert_eq!(
            serde_json::to_string(&InstallStep::Copying).unwrap(),
            "\"copying\""
        );
        assert_eq!(
            serde_json::to_string(&InstallStep::Starting).unwrap(),
            "\"starting\""
        );
        assert_eq!(
            serde_json::to_string(&InstallStep::Checking).unwrap(),
            "\"checking\""
        );
    }

    #[test]
    fn health_is_ready_only_with_the_engine_up() {
        assert_eq!(
            health_from(200, r#"{"ok":true,"sidecar":"up"}"#),
            Health::Ready
        );
        assert_eq!(
            health_from(200, r#"{"ok":true,"sidecar":"down"}"#),
            Health::EngineDown
        );
        assert_eq!(
            health_from(200, r#"{"ok":true,"sidecar":"stale"}"#),
            Health::EngineDown
        );
        assert_eq!(health_from(200, "<html>hello</html>"), Health::NotKleio);
        assert_eq!(
            health_from(404, r#"{"ok":true,"sidecar":"up"}"#),
            Health::NotKleio
        );
    }

    #[test]
    fn a_host_that_doesnt_answer_names_the_port_in_the_way() {
        let log = "/h/logs/install.log";
        let busy = |message: &str| InstallError::new(ErrorKind::PortBusy, message);
        let failed = |message: &str| InstallError::new(ErrorKind::Failed, message);
        assert_eq!(
            health_failure(Health::NotKleio, &[], log),
            busy("Another app on this Mac is using port 8443, which Kleio normally uses.")
        );
        assert_eq!(
            health_failure(Health::NoAnswer, &[8444], log),
            busy("Another app on this Mac is using port 8444, which Kleio normally uses.")
        );
        assert_eq!(
            health_failure(Health::NoAnswer, &[8443, 8444, 8445], log),
            busy("Another app on this Mac is using ports 8443, 8444 and 8445, which Kleio normally uses.")
        );
        assert_eq!(
            health_failure(Health::NoAnswer, &[], log),
            failed("Kleio's host didn't start within a minute. What happened is in /h/logs/install.log.")
        );
        assert_eq!(
            health_failure(Health::EngineDown, &[], log),
            failed("Kleio's host started, but its engine didn't within a minute. Its logs are in /h/logs.")
        );
    }

    fn fake_setup(dir: &Path, install: &str) -> Setup {
        let path = dir.join("install.sh");
        fs::write(&path, install).unwrap();
        Setup {
            root: host_code_root(dir),
            log: dir.join("logs/install.log"),
            version: "2.3.0+a".into(),
            install: InstallCommand {
                program: PathBuf::from("/bin/sh"),
                args: vec![path.into()],
                env: vec![("HOME", dir.into())],
            },
        }
    }

    fn fake_pending(root: &Path) -> SecretKey {
        let key = SecretKey::generate();
        let pending = PendingSetup {
            operation: uuid::Uuid::new_v4().to_string(),
            public: key.public().to_string(),
        };
        fs::create_dir_all(root).unwrap();
        fs::write(first_setup(root), serde_json::to_vec(&pending).unwrap()).unwrap();
        key
    }

    const INSTALLS: &str = "echo 'code: /x'\n";

    fn run_set_up(
        setup: &Setup,
        first: bool,
        stop: Stop,
        health: Result<(), InstallError>,
    ) -> Result<(), InstallError> {
        let step: StepFn = Arc::new(|_| {});
        tauri::async_runtime::block_on(set_up(setup, first, step, stop, |_, _| async { health }))
    }

    #[test]
    fn interrupted_first_setup_keeps_the_mark_until_pairing() {
        let dir = temp_dir("mark");
        let setup = fake_setup(&dir, INSTALLS);
        let mark = first_setup(&setup.root);
        fake_pending(&setup.root);

        assert_eq!(run_set_up(&setup, true, Stop::never(), Ok(())), Ok(()));
        assert!(mark.is_file());
        assert_eq!(read_current(&setup.root), Some("2.3.0+a".to_string()));
        // Recording the version leaves the mark alone, as it does `current`.
        fs::create_dir_all(setup.root.join("2.2.0+old")).unwrap();
        record_current(&setup.root, "2.3.0+b").unwrap();
        assert!(mark.is_file());

        // Setting up again before pairing (quit in the middle) keeps it.
        assert_eq!(run_set_up(&setup, false, Stop::never(), Ok(())), Ok(()));
        assert!(mark.is_file());

        clear_first_setup(&setup.root);
        assert!(!mark.exists());
        clear_first_setup(&setup.root);

        // A reinstall of a host in use never gets one.
        assert_eq!(run_set_up(&setup, false, Stop::never(), Ok(())), Ok(()));
        assert!(!mark.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn interrupted_first_setup_abandons_only_proven_intent() {
        let home = temp_dir("abandon");
        let root = host_code_root(&home);
        let mark = first_setup(&root);
        let key = fake_pending(&root);
        let before = fs::read(&mark).unwrap();
        let load = |_: &str| Some(key.clone());
        assert_eq!(abandon_with(&home, |_| None), Ok(false));
        assert_eq!(
            abandon_with(&home, |_| Some(SecretKey::generate())),
            Ok(false)
        );
        let jobs = home.join("Library/LaunchAgents");
        fs::create_dir_all(&jobs).unwrap();
        let state = host_state(&home);
        for file in [
            root.join("current"),
            root.join(".current.tmp"),
            root.join("other"),
            jobs.join("com.kleio.host.serve.plist"),
            state.with_extension("installation"),
        ] {
            fs::write(&file, "keep").unwrap();
            assert_eq!(abandon_with(&home, load), Ok(false));
            assert_eq!(fs::read_to_string(&file).unwrap(), "keep");
            fs::remove_file(file).unwrap();
        }
        for dir in [state.clone(), state.with_extension("writer")] {
            fs::create_dir(&dir).unwrap();
            assert_eq!(abandon_with(&home, load), Ok(false));
            fs::remove_dir(dir).unwrap();
        }
        assert_eq!(fs::read(&mark).unwrap(), before);
        assert_eq!(
            abandon_with(&home, |_| {
                fs::write(&mark, "changed").unwrap();
                Some(key.clone())
            }),
            Ok(false)
        );
        assert_eq!(fs::read_to_string(&mark).unwrap(), "changed");
        fs::write(&mark, before).unwrap();
        assert_eq!(abandon_with(&home, load), Ok(true));
        assert!(!mark.exists());
        assert_eq!(abandon_with(&home, load), Ok(false));
        assert!(root.is_dir());
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn interrupted_first_setup_rejects_a_staged_version_before_install() {
        let home = temp_dir("staged");
        let root = host_code_root(&home);
        fs::create_dir_all(&root).unwrap();
        let staged = root.join(".current.tmp");
        fs::write(&staged, "pending").unwrap();
        assert_eq!(preflight(&home, &home, true), Err(recovery()));
        assert!(!first_setup(&root).exists());
        assert_eq!(fs::read_to_string(staged).unwrap(), "pending");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn interrupted_first_setup_preserves_uncertain_and_linked_markers() {
        use std::os::unix::fs::symlink;
        let home = temp_dir("linked");
        let root = host_code_root(&home);
        let mark = first_setup(&root);
        let key = fake_pending(&root);
        let load = |_: &str| Some(key.clone());
        let outside = home.join("other");
        fs::rename(&root, &outside).unwrap();
        symlink(&outside, &root).unwrap();
        assert_eq!(abandon_with(&home, load), Ok(false));
        assert!(pending_setup(&root, false, load).is_err());
        fs::remove_file(&root).unwrap();
        fs::create_dir(&root).unwrap();
        symlink(first_setup(&outside), &mark).unwrap();
        assert_eq!(abandon_with(&home, load), Ok(false));
        assert!(mark.is_symlink());
        assert!(first_setup(&outside).is_file());
        fs::remove_file(&mark).unwrap();
        fs::write(&mark, "unknown").unwrap();
        assert_eq!(abandon_with(&home, load), Ok(false));
        assert_eq!(fs::read_to_string(mark).unwrap(), "unknown");
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn interrupted_first_setup_keeps_intent_on_failure_or_cancel_and_retries() {
        let no_answer = || health_failure(Health::NoAnswer, &[], "/l/install.log");

        // Failing its health wait (Checking).
        let dir = temp_dir("retry");
        let setup = fake_setup(&dir, INSTALLS);
        let key = fake_pending(&setup.root);
        let mark = first_setup(&setup.root);
        let before = fs::read(&mark).unwrap();
        assert_eq!(
            run_set_up(&setup, true, Stop::never(), Err(no_answer())),
            Err(no_answer())
        );
        assert_eq!(fs::read(&mark).unwrap(), before);
        assert_eq!(read_current(&setup.root), None);
        assert!(pending_setup(&setup.root, false, |_| Some(key)).is_ok());
        assert_eq!(run_set_up(&setup, true, Stop::never(), Ok(())), Ok(()));
        assert_eq!(fs::read(mark).unwrap(), before);
        fs::remove_dir_all(dir).unwrap();

        // Failing in the installer (Starting).
        let dir = temp_dir("failed-start");
        fake_pending(&host_code_root(&dir));
        let setup = fake_setup(
            &dir,
            "echo 'code: /x'\necho 'failed to start' >&2\nexit 1\n",
        );
        assert_eq!(
            run_set_up(&setup, true, Stop::never(), Ok(())),
            Err(InstallError::new(ErrorKind::Failed, "failed to start"))
        );
        assert!(first_setup(&setup.root).is_file());
        assert_eq!(read_current(&setup.root), None);
        fs::remove_dir_all(dir).unwrap();

        // Cancelled.
        let dir = temp_dir("cancel");
        fake_pending(&host_code_root(&dir));
        let setup = fake_setup(&dir, "sleep 30\n");
        let asked = Arc::new(watch::channel(NO_RUN).0);
        cancel_after(&asked, 2, Duration::from_millis(100));
        assert_eq!(
            run_set_up(&setup, true, Stop::on(2, &asked), Ok(())),
            Err(cancelled())
        );
        assert!(first_setup(&setup.root).is_file());
        assert_eq!(read_current(&setup.root), None);
        fs::remove_dir_all(dir).unwrap();

        // A reinstall of a host in use: what was there stays.
        let dir = temp_dir("no-rollback");
        let setup = fake_setup(&dir, INSTALLS);
        fs::create_dir_all(&setup.root).unwrap();
        fs::write(setup.root.join("current"), "2.2.0+old\n").unwrap();
        assert_eq!(
            run_set_up(&setup, false, Stop::never(), Err(no_answer())),
            Err(no_answer())
        );
        assert!(!first_setup(&setup.root).exists());
        assert_eq!(read_current(&setup.root), Some("2.2.0+old".to_string()));
        fs::remove_dir_all(dir).unwrap();
    }

    // Real app installer and built CLI; only launchd, the link helper and health are stand-ins.
    fn isolated_installer(home: &Path) -> (Setup, SecretKey) {
        let contents = home.join("Fixture.app/Contents");
        let package = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../packages/kleio-host");
        let host = contents.join("Resources/host");
        let executable = |path: PathBuf, body: &str| {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, format!("#!/bin/sh\nset -eu\n{body}\n")).unwrap();
            fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
        };
        let mut setup = Setup::at(home, &contents, "2.4.0+abcd1234");
        let key = fake_pending(&setup.root);
        fs::create_dir_all(host.join("dist")).unwrap();
        for entry in fs::read_dir(package.join("dist")).expect("build @kleio/host first") {
            let entry = entry.unwrap();
            if entry.path().extension().is_some_and(|ext| ext == "js") {
                fs::copy(entry.path(), host.join("dist").join(entry.file_name())).unwrap();
            }
        }
        fs::copy(
            package.join("scripts/install-mini.sh"),
            host.join("install-mini.sh"),
        )
        .unwrap();
        fs::write(host.join("VERSION"), &setup.version).unwrap();
        fs::write(host.join("package.json"), r#"{"type":"module"}"#).unwrap();
        executable(host.join("bin/kleio-link-host"), "[ \"$1\" = id ]");
        executable(contents.join("Resources/sidecar/app-sidecar.mjs"), "exit 1");
        let node = Command::new("node")
            .args(["-p", "process.execPath"])
            .output()
            .unwrap();
        assert!(node.status.success());
        let node = String::from_utf8(node.stdout).unwrap();
        std::os::unix::fs::symlink(node.trim(), home.join("node")).unwrap();
        executable(
            contents.join("MacOS/ggnode"),
            r#"exec "$HOME/node" --require "$HOME/pause.cjs" "$@""#,
        );
        fs::write(
            home.join("pause.cjs"),
            r#"
            const fs = require('node:fs'), mkdir = fs.mkdirSync;
            fs.mkdirSync = (path, options) => {
              const result = mkdir(path, options);
              if (path === process.env.KLEIO_HOST_HOME + '.writer') {
                fs.writeFileSync(process.env.HOME + '/acquired', '');
                Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 800);
              }
              return result;
            };
            require('node:module').syncBuiltinESMExports();
        "#,
        )
        .unwrap();
        executable(
            home.join("bin/launchctl"),
            r#"
            case "$1" in
              bootstrap)
                echo "$3" >> "$HOME/starts"
                echo "$3" > "$HOME/$(basename "$3" .plist)" ;;
              print)
                job=${2##*/}
                [ -f "$HOME/$job" ] || exit 113
                program=$KLEIO_NODE_BIN
                [ "$job" != com.kleio.host.link ] || program=$KLEIO_HOST_CODE/bin/kleio-link-host
                printf '\tpath = %s\n\tprogram = %s\n' "$(cat "$HOME/$job")" "$program" ;;
              *) exit 1 ;;
            esac
        "#,
        );
        let path = setup
            .install
            .env
            .iter_mut()
            .find(|(k, _)| *k == "PATH")
            .unwrap();
        path.1 = format!("{}/bin:{INSTALL_PATH}", home.display()).into();
        (setup, key)
    }

    #[test]
    fn interrupted_first_setup_cancellation_drains_the_real_provisioner() {
        let home = temp_dir("cancel-writer");
        let (mut setup, key) = isolated_installer(&home);
        setup.first_setup_intent(true, |_| Some(key)).unwrap();
        let asked = Arc::new(watch::channel(NO_RUN).0);
        let stop = Stop::on(42, &asked);
        let acquired = home.join("acquired");
        let cancel = std::thread::spawn(move || {
            let start = Instant::now();
            while !acquired.exists() {
                assert!(start.elapsed() < Duration::from_secs(15));
                std::thread::sleep(INSTALLER_POLL);
            }
            cancel_run(&asked, 42);
        });
        let result = run_set_up(&setup, true, stop, Ok(()));
        cancel.join().unwrap();
        assert_eq!(result, Err(cancelled()));
        assert!(!host_state(&home).with_extension("writer").exists());
        assert!(!home.join("starts").exists());
        assert_eq!(read_current(&setup.root), None);
        assert_eq!(
            preflight(&home, &home.join("Fixture.app/Contents"), false),
            Ok(false)
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn interrupted_first_setup_rechecks_health_without_restarting_loaded_jobs() {
        let home = temp_dir("retry-loaded");
        let (mut setup, key) = isolated_installer(&home);
        let pending = fs::read(first_setup(&setup.root)).unwrap();
        let mut retry = setup.clone();
        setup
            .first_setup_intent(true, |_| Some(key.clone()))
            .unwrap();
        assert_eq!(
            run_set_up(&setup, true, Stop::never(), Err(cancelled())),
            Err(cancelled())
        );
        let starts = fs::read_to_string(home.join("starts")).unwrap();
        assert_eq!(starts.lines().count(), 3);
        assert_eq!(read_current(&setup.root), None);
        assert_eq!(host_jobs(&home), (true, false));
        retry.first_setup_intent(false, |_| Some(key)).unwrap();
        assert_eq!(
            run_set_up(&retry, false, Stop::never(), Err(host_busy())),
            Err(host_busy())
        );
        assert_eq!(read_current(&setup.root), None);
        assert_eq!(run_set_up(&retry, false, Stop::never(), Ok(())), Ok(()));
        assert_eq!(read_current(&setup.root), Some(setup.version));
        assert_eq!(fs::read(first_setup(&setup.root)).unwrap(), pending);
        assert_eq!(fs::read_to_string(home.join("starts")).unwrap(), starts);
        fs::remove_dir_all(home).unwrap();
    }

    /// Whether process `pid` is still there.
    fn alive(pid: libc::pid_t) -> bool {
        // SAFETY: signal 0 sends nothing; it only asks whether the process exists.
        unsafe { libc::kill(pid, 0) == 0 }
    }

    /// Cancels `run` on `asked` after `after`, from another thread.
    fn cancel_after(asked: &Arc<watch::Sender<u64>>, run: u64, after: Duration) {
        let asked = Arc::clone(asked);
        std::thread::spawn(move || {
            std::thread::sleep(after);
            cancel_run(&asked, run);
        });
    }

    #[test]
    fn cancel_ends_the_installer_and_what_it_started_within_a_second() {
        let dir = temp_dir("cancel");
        // The installer starts a child and waits on it, as install-mini.sh
        // waits on cp, launchctl and the host's init.
        let command = fake_installer(
            &dir,
            "sleep 30 &\necho $! > \"$0.child\"\necho $$ > \"$0.pid\"\nwait\necho 'kleio-host installed.'\n",
        );
        let pid_file = |name: &str| dir.join(format!("install.sh.{name}"));
        let log = dir.join("install.log");
        let (step, steps) = recorded();
        let asked = Arc::new(watch::channel(NO_RUN).0);
        let stop = Stop::on(7, &asked);
        cancel_after(&asked, 7, Duration::from_millis(300));

        let began = Instant::now();
        let result = run_installer(&command, &log, &step, &stop);
        let took = began.elapsed();

        assert_eq!(result, Err(cancelled()));
        assert_eq!(result.unwrap_err().kind, ErrorKind::Cancelled);
        assert!(took < Duration::from_millis(1300), "{took:?}");
        let pid = |name: &str| -> libc::pid_t {
            fs::read_to_string(pid_file(name))
                .unwrap()
                .trim()
                .parse()
                .unwrap()
        };
        assert!(!alive(pid("pid")), "the installer is still running");
        assert!(!alive(pid("child")), "its child is still running");
        assert_eq!(*steps.lock().unwrap(), [InstallStep::Copying]);
        let text = fs::read_to_string(&log).unwrap();
        assert!(text.ends_with("== cancelled\n"), "{text}");
        assert!(!text.contains("kleio-host installed."), "{text}");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_cancel_for_another_run_or_before_this_one_changes_nothing() {
        let asked = watch::channel(NO_RUN).0;
        // An earlier run's cancel, still the last one asked.
        cancel_run(&asked, 3);
        let stop = Stop::on(4, &asked);
        assert!(!stop.is_set());
        // No run is never cancelled, even by name.
        cancel_run(&asked, NO_RUN);
        assert!(!Stop::on(NO_RUN, &asked).is_set());
        assert_eq!(*asked.borrow(), 3);
        cancel_run(&asked, 4);
        assert!(stop.is_set());
        // A cancel that got here before its run began still stops it.
        assert!(Stop::on(4, &asked).is_set());
    }

    #[test]
    fn cancel_ends_the_wait_for_the_host_and_never_starts_it_after_the_installer() {
        let asked = Arc::new(watch::channel(NO_RUN).0);
        // While checking: a wait that would never end.
        let stop = Stop::on(1, &asked);
        cancel_after(&asked, 1, Duration::from_millis(50));
        let began = Instant::now();
        let waited =
            tauri::async_runtime::block_on(unless_stopped(&stop, std::future::pending::<()>()));
        assert_eq!(waited, None);
        assert!(began.elapsed() < Duration::from_secs(1));
        // Work that finishes first is kept.
        let done =
            tauri::async_runtime::block_on(unless_stopped(&Stop::on(2, &asked), async { 5 }));
        assert_eq!(done, Some(5));

        // Cancelled as the installer ends: no health wait.
        let dir = temp_dir("cancel-late");
        let command = fake_installer(&dir, "echo 'code: /x'\n");
        let stop = Stop::on(9, &asked);
        let (step, steps) = recorded();
        let late = Arc::clone(&asked);
        let step_then_cancel: StepFn = Arc::new(move |at| {
            step(at);
            if at == InstallStep::Starting {
                cancel_run(&late, 9);
            }
        });
        let result = tauri::async_runtime::block_on(install_with(
            command,
            dir.join("install.log"),
            step_then_cancel,
            stop,
            |_, _| async { panic!("the health wait began") },
        ));
        assert_eq!(result, Err(cancelled()));
        assert!(!steps.lock().unwrap().contains(&InstallStep::Checking));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cancel_ends_the_wait_for_a_code() {
        let asked = Arc::new(watch::channel(NO_RUN).0);
        let stop = Stop::on(5, &asked);
        cancel_after(&asked, 5, Duration::from_millis(50));
        let began = Instant::now();
        // The link never reaches a relay, and each ask takes a while.
        let ask = || async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            Ok("{\"ticketError\":\"link_down\"}".to_string())
        };
        let ticket = tauri::async_runtime::block_on(ticket_until(
            ask,
            Duration::from_secs(60),
            Duration::from_secs(60),
            &stop,
        ));
        assert_eq!(ticket, Err(cancelled()));
        assert!(began.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn the_version_is_one_plain_name() {
        assert_eq!(
            checked_version("2.2.0+3f10e6b3\n"),
            Ok("2.2.0+3f10e6b3".into())
        );
        for bad in [
            "",
            "..",
            ".",
            "current",
            "2.2.0.partial",
            "a/b",
            "2.2.0 x",
            "$(x)",
        ] {
            assert!(checked_version(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn interrupted_recording_keeps_the_previous_marker() {
        let root = temp_dir("previous");
        record_current(&root, "1").unwrap();
        fs::write(root.join(".current.tmp"), "pending").unwrap();
        assert!(record_current(&root, "2").is_err());
        assert_eq!(read_current(&root).as_deref(), Some("1"));
        assert_eq!(
            fs::read_to_string(root.join(".current.tmp")).unwrap(),
            "pending"
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn recording_a_new_version_preserves_prior_and_partial_copies() {
        let root = temp_dir("current");
        let copy = |name: &str| fs::create_dir_all(root.join(name).join("dist")).unwrap();

        copy("1");
        record_current(&root, "1").unwrap();
        copy("2");
        record_current(&root, "2").unwrap();
        // The same version again moves nothing, so nothing goes.
        record_current(&root, "2").unwrap();
        assert!(root.join("1").is_dir());
        // A copy that never finished, and a newer one.
        copy("3.partial");
        copy("3");
        record_current(&root, "3").unwrap();

        assert_eq!(fs::read_to_string(root.join("current")).unwrap(), "3\n");
        let mut left: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["1", "2", "3", "3.partial", "current"]);
        fs::remove_dir_all(root).unwrap();
    }

    /// A ticket as the host's line carries it: what the test checks never leaks.
    const TICKET: &str = "kleio1:ABCDEF:secret-ticket-text";

    #[test]
    fn the_pair_command_is_the_hosts_own_cli_with_only_home_and_path() {
        let home = Path::new("/Users/finn");
        let code = Path::new("/Users/finn/Library/Application Support/Kleio/host-code/2.2.0+abc");
        let key = "5e1fac".to_string() + &"d".repeat(58);

        assert_eq!(
            pair_command(home, code, &key),
            InstallCommand {
                program: code.join("bin/ggnode"),
                args: vec![
                    code.join("dist/cli.js").into(),
                    "pair".into(),
                    "--admin".into(),
                    "--for-key".into(),
                    key.clone().into(),
                    "--json".into(),
                ],
                env: vec![
                    ("HOME", "/Users/finn".into()),
                    ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin".into()),
                ],
            }
        );
    }

    #[test]
    fn the_hosts_line_is_a_ticket_or_why_not() {
        assert_eq!(
            parse_pair_line(&format!(
                "{{\"ticket\":\"{TICKET}\",\"expiresAt\":1700000300000}}\n"
            )),
            Ok(PairLine::Ticket(TICKET.into()))
        );
        assert_eq!(
            parse_pair_line("{\"ticketError\":\"link_down\"}\n"),
            Ok(PairLine::NoTicket("link_down".into()))
        );
        // The last line is the answer.
        assert_eq!(
            parse_pair_line("2026-11-13T00:00:00Z something\n{\"ticketError\":\"config\"}\n\n"),
            Ok(PairLine::NoTicket("config".into()))
        );
    }

    #[test]
    fn rubbish_is_an_error_that_never_repeats_it() {
        for rubbish in [
            "",
            "\n",
            "hello",
            &format!("Pair code: {TICKET}"),
            "{}",
            "[]",
            "{\"ticket\":5,\"expiresAt\":1}",
            &format!("{{\"ticket\":\"{TICKET}\"}}"),
            &format!("{{\"ticket\":\"{TICKET}\",\"expiresAt\":\"soon\"}}"),
        ] {
            let error = parse_pair_line(rubbish).unwrap_err();
            assert_eq!(error, BAD_PAIR_LINE, "{rubbish:?}");
            assert!(!error.contains("ABCDEF"));
        }
    }

    #[test]
    fn the_log_never_shows_the_ticket_or_its_code() {
        let line = PairLine::Ticket(TICKET.into());
        for text in [pair_line_text(&line), format!("{line:?}")] {
            assert!(!text.contains("ABCDEF"), "{text}");
            assert!(!text.contains("secret-ticket-text"), "{text}");
        }
        assert_eq!(
            pair_line_text(&PairLine::NoTicket("link_down".into())),
            "the host can't make a pairing code yet (link_down)"
        );
        // A reason that isn't one plain word isn't logged as it came.
        assert_eq!(
            pair_line_text(&PairLine::NoTicket(format!("x {TICKET}"))),
            "the host can't make a pairing code yet (unknown)"
        );
    }

    #[test]
    fn a_failed_command_gives_its_own_words_and_never_its_output() {
        assert_eq!(
            pair_failure("kleio-host: pair failed: HTTP 403 (forbidden)\n"),
            "Kleio couldn't get a pairing code from this Mac's host: pair failed: HTTP 403 (forbidden)"
        );
        assert_eq!(
            pair_failure(""),
            "Kleio couldn't get a pairing code from this Mac's host."
        );
        let dir = temp_dir("pair-fails");
        let command = fake_installer(
            &dir,
            &format!("echo '{{\"ticket\":\"{TICKET}\",\"expiresAt\":1}}'\necho 'kleio-host: no' >&2\nexit 1\n"),
        );
        let error = run_pair_command(&command, Duration::from_secs(10)).unwrap_err();
        assert_eq!(
            error,
            "Kleio couldn't get a pairing code from this Mac's host: no"
        );
        let ok = fake_installer(&dir, "echo '{\"ticketError\":\"link_down\"}'\n");
        assert_eq!(
            run_pair_command(&ok, Duration::from_secs(10)),
            Ok("{\"ticketError\":\"link_down\"}\n".to_string())
        );
        let slow = fake_installer(&dir, "sleep 5\n");
        assert_eq!(
            run_pair_command(&slow, Duration::from_millis(200)),
            Err("This Mac's host didn't answer in time. Try again.".to_string())
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn it_asks_again_while_the_link_isnt_on_a_relay_then_takes_the_ticket() {
        let asked = Arc::new(Mutex::new(0));
        let counted = Arc::clone(&asked);
        let ask = move || {
            let counted = Arc::clone(&counted);
            async move {
                let mut n = counted.lock().unwrap();
                *n += 1;
                Ok(if *n < 3 {
                    "{\"ticketError\":\"link_down\"}".to_string()
                } else {
                    format!("{{\"ticket\":\"{TICKET}\",\"expiresAt\":1}}")
                })
            }
        };
        let ticket = tauri::async_runtime::block_on(ticket_until(
            ask,
            Duration::from_secs(10),
            Duration::from_millis(1),
            &Stop::never(),
        ));
        assert_eq!(ticket, Ok(TICKET.to_string()));
        assert_eq!(*asked.lock().unwrap(), 3);
    }

    #[test]
    fn a_link_that_never_reaches_a_relay_says_kleio_needs_the_internet() {
        let ask = || async { Ok("{\"ticketError\":\"link_down\"}".to_string()) };
        let ticket = tauri::async_runtime::block_on(ticket_until(
            ask,
            Duration::from_millis(20),
            Duration::from_millis(5),
            &Stop::never(),
        ));
        assert_eq!(ticket, Err(InstallError::new(ErrorKind::Offline, OFFLINE)));
    }

    #[test]
    fn any_other_answer_ends_the_asking_at_once() {
        let asked = Arc::new(Mutex::new(0));
        let counted = Arc::clone(&asked);
        let ask = move || {
            *counted.lock().unwrap() += 1;
            async { Ok("{\"ticketError\":\"config\"}".to_string()) }
        };
        let ticket = tauri::async_runtime::block_on(ticket_until(
            ask,
            Duration::from_secs(10),
            Duration::from_millis(1),
            &Stop::never(),
        ));
        let error = ticket.unwrap_err();
        assert_eq!(error.kind, ErrorKind::Failed);
        assert!(error
            .message
            .starts_with("This Mac's host can't make a pairing code (config)."));
        assert_eq!(*asked.lock().unwrap(), 1);
        let failed = tauri::async_runtime::block_on(ticket_until(
            || async { Err("Kleio couldn't get a pairing code from this Mac's host.".to_string()) },
            Duration::from_secs(10),
            Duration::from_millis(1),
            &Stop::never(),
        ));
        assert_eq!(
            failed,
            Err(InstallError::new(
                ErrorKind::Failed,
                "Kleio couldn't get a pairing code from this Mac's host."
            ))
        );
    }

    #[test]
    fn an_update_needs_a_host_the_app_installed_a_new_version_and_no_run_holding() {
        let new = "2.3.0+bbbbbbbb";
        let old = "2.2.0+aaaaaaaa";
        // No record: the app never installed a host here.
        assert_eq!(
            needs_update(None, new, Some("idle")),
            HostUpdate::NotInstalled
        );
        assert_eq!(needs_update(None, new, None), HostUpdate::NotInstalled);
        // The same version, whatever runs.
        assert_eq!(
            needs_update(Some(new), new, Some("holding")),
            HostUpdate::UpToDate
        );
        assert_eq!(needs_update(Some(new), new, None), HostUpdate::UpToDate);
        // A run holding the host awake, or no answer: next launch.
        assert_eq!(
            needs_update(Some(old), new, Some("holding")),
            HostUpdate::Waiting
        );
        assert_eq!(needs_update(Some(old), new, None), HostUpdate::Waiting);
        assert_eq!(
            needs_update(Some(old), new, Some("idle")),
            HostUpdate::Update
        );
        assert_eq!(
            installer_failure(&["host_busy: existing service loaded".into()], "log").kind,
            ErrorKind::Busy
        );
        for keep_awake in ["", "off", "unavailable", "unknown"] {
            assert_eq!(
                needs_update(Some(old), new, Some(keep_awake)),
                HostUpdate::Waiting,
                "{keep_awake}"
            );
        }
        assert_eq!(
            serde_json::to_string(&HostUpdate::NotInstalled).unwrap(),
            "\"notInstalled\""
        );
    }

    #[test]
    fn interrupted_first_setup_resumes_at_the_recorded_step() {
        let home = temp_dir("resume-setup");
        let root = host_code_root(&home);
        assert_eq!(setup_recovery(&home), None);
        fake_pending(&root);
        assert_eq!(setup_recovery(&home), Some("install"));
        record_current(&root, "2.3.0").unwrap();
        assert_eq!(setup_recovery(&home), Some("connect"));
        clear_first_setup(&root);
        assert_eq!(setup_recovery(&home), None);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn this_macs_host_is_named_by_its_node_id() {
        let home = temp_dir("this-mac-host");
        assert_eq!(this_mac_host(&home), None);
        fs::create_dir_all(host_state(&home)).unwrap();
        fs::write(host_state(&home).join("node-id"), " \n").unwrap();
        assert_eq!(this_mac_host(&home), None);
        fs::write(
            host_state(&home).join("node-id"),
            "kleio-0742f22131e78015\n",
        )
        .unwrap();
        assert_eq!(
            this_mac_host(&home),
            Some("kleio-0742f22131e78015".to_string())
        );
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn the_recorded_version_is_read_back_trimmed() {
        let root = temp_dir("read-current");
        assert_eq!(read_current(&root), None);
        fs::write(root.join("current"), "\n").unwrap();
        assert_eq!(read_current(&root), None);
        record_current(&root, "2.2.0+aaaaaaaa").unwrap();
        assert_eq!(read_current(&root), Some("2.2.0+aaaaaaaa".to_string()));
        fs::remove_dir_all(root).unwrap();
    }
}
