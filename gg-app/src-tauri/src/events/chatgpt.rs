//! On a paired desktop, the browser's loopback may not be the host's loopback.
use crate::daemon::{sidecar_base, SendForSession};
use reqwest::Url;
use std::{
    future::poll_fn,
    net::{IpAddr, Ipv4Addr, Ipv6Addr},
    task::Poll,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    time::timeout,
};

const PORT: u16 = 1455;
const PATH: &str = "/auth/callback";

#[derive(Default)]
pub(super) struct Receiver(Option<tauri::async_runtime::JoinHandle<()>>);

impl Drop for Receiver {
    fn drop(&mut self) {
        if let Some(task) = self.0.take() {
            task.abort();
        }
    }
}

impl Receiver {
    pub(super) fn event(
        &mut self,
        event: &serde_json::Value,
        client: &reqwest::Client,
        session: &str,
        port: u16,
    ) {
        match event["type"].as_str() {
            Some("auth_done" | "auth_error") => {
                *self = Self::default();
                return;
            }
            Some("auth_url") => *self = Self::default(),
            _ => return,
        }
        let Some(callback) = event["data"]["url"].as_str().and_then(Callback::parse) else {
            return;
        };
        // Bind before the webview opens the browser. The host may already own the port.
        let listeners = callback.listen(callback.port);
        if listeners.is_empty() {
            return;
        }
        let post = client
            .post(format!("{}/auth/oauth/code", sidecar_base(port)))
            .header("x-gg-session", session)
            .timeout(Duration::from_secs(15));
        let session = session.to_owned();
        self.0 = Some(tauri::async_runtime::spawn(async move {
            let _ = timeout(
                Duration::from_secs(600),
                receive(listeners, &callback, post, &session),
            )
            .await;
        }));
    }
}

fn single(url: &Url, name: &str) -> Option<String> {
    let mut matches = url.query_pairs().filter(|(k, _)| k == name);
    let (_, value) = matches.next()?;
    (!value.is_empty() && matches.next().is_none()).then(|| value.into_owned())
}

#[derive(Debug, PartialEq)]
struct Callback {
    host: &'static str,
    port: u16,
    state: String,
}

impl Callback {
    fn parse(raw: &str) -> Option<Self> {
        let url = Url::parse(raw).ok()?;
        if url.origin().ascii_serialization() != "https://auth.openai.com" {
            return None;
        }
        // Older paired hosts still generate the Codex redirect and a 16-byte state.
        let (host, state_len) = match url.path() {
            "/api/accounts/authorize" => ("127.0.0.1", 64),
            "/oauth/authorize" => ("localhost", 32),
            _ => return None,
        };
        let state = single(&url, "state")?;
        let redirect = single(&url, "redirect_uri")?;
        let port = Url::parse(&redirect).ok()?.port()?;
        // New hosts fall back to a kernel-assigned high port when 1455 is taken.
        if (port != PORT && (host != "127.0.0.1" || port < 32768))
            || redirect != format!("http://{host}:{port}{PATH}")
            || state.len() != state_len
            || !state.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return None;
        }
        Some(Self { host, port, state })
    }

    fn listen(&self, port: u16) -> Vec<TcpListener> {
        // A browser can resolve localhost to either loopback address.
        let mut listeners = Vec::new();
        for ip in [
            IpAddr::V4(Ipv4Addr::LOCALHOST),
            IpAddr::V6(Ipv6Addr::LOCALHOST),
        ] {
            if ip.is_ipv6() && self.host != "localhost" {
                continue;
            }
            let Ok(socket) = std::net::TcpListener::bind((ip, port)) else {
                continue;
            };
            if socket.set_nonblocking(true).is_ok() {
                if let Ok(listener) = TcpListener::from_std(socket) {
                    listeners.push(listener);
                }
            }
        }
        listeners
    }
}

async fn read_callback(stream: &mut TcpStream, callback: &Callback) -> Option<Url> {
    let address = format!("{}:{}", callback.host, stream.local_addr().ok()?.port());
    let mut lines = BufReader::new(stream.take(16384)).lines();
    let line = lines.next_line().await.ok()??;
    let target = line.strip_prefix("GET ")?.strip_suffix(" HTTP/1.1")?;
    if !target.starts_with("/auth/callback?") || target.contains([' ', '#']) {
        return None;
    }
    let url = Url::parse(&format!("http://{address}{target}")).ok()?;
    let mut host = None;
    loop {
        let line = lines.next_line().await.ok()??;
        if line.is_empty() {
            break;
        }
        let (key, value) = line.split_once(':')?;
        if key.eq_ignore_ascii_case("host") && host.replace(value.trim().to_owned()).is_some() {
            return None;
        }
    }
    if host? != address
        || single(&url, "state")? != callback.state
        || (single(&url, "code").is_none() && single(&url, "error").is_none())
    {
        return None;
    }
    Some(url)
}

async fn receive(
    listeners: Vec<TcpListener>,
    callback: &Callback,
    post: reqwest::RequestBuilder,
    session: &str,
) {
    // Share a single delivery across both sockets, even if the browser races them.
    let accept = || {
        poll_fn(|cx| {
            for listener in &listeners {
                if let Poll::Ready(result) = listener.poll_accept(cx) {
                    return Poll::Ready(result);
                }
            }
            Poll::Pending
        })
    };
    while let Ok((mut socket, _)) = accept().await {
        let Ok(Some(url)) =
            timeout(Duration::from_secs(2), read_callback(&mut socket, callback)).await
        else {
            let _ = socket
                .write_all(b"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n")
                .await;
            continue;
        };
        let request =
            post.json(&serde_json::json!({"code":url.as_str(), "browserState":callback.state}));
        let delivered = request
            .send_for(session)
            .await
            .is_ok_and(|r| r.status().is_success());
        let message = if delivered {
            "Return to Kleio to finish signing in. You can close this tab."
        } else {
            "Return to Kleio and paste the full address of this page if it is still waiting."
        };
        let _ = socket.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n{message}").as_bytes()).await;
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_exact_chatgpt_loopback_and_expected_ports() {
        let state = "a".repeat(64);
        let url = format!("https://auth.openai.com/api/accounts/authorize?state={state}&redirect_uri=http%3A%2F%2F127.0.0.1%3A1455%2Fauth%2Fcallback");
        assert_eq!(
            Callback::parse(&url),
            Some(Callback {
                host: "127.0.0.1",
                port: PORT,
                state
            })
        );
        let fallback = url.replace("1455", "50321");
        assert_eq!(Callback::parse(&fallback).unwrap().port, 50321);
        for bad in [
            fallback.replace("127.0.0.1", "127.0.0.2"),
            fallback.replace("50321", "65536"),
            fallback.replace("callback", "callback%3Fx%3D1"),
            url.replace("1455", "8080"),
            url.replace("127.0.0.1", "localhost"),
            url.replace("auth.openai.com", "example.org"),
            format!("{url}&state=other"),
        ] {
            assert_eq!(Callback::parse(&bad), None);
        }
    }

    #[test]
    fn older_host_localhost_redirect_is_accepted_on_each_available_loopback() {
        crate::install_rustls_provider();
        tauri::async_runtime::block_on(async {
            let state = "ab".repeat(16);
            let auth = format!("https://auth.openai.com/oauth/authorize?response_type=code&state={state}&redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback");
            for bad in [
                auth.replace("localhost", "other.localhost"),
                auth.replace("1455", "9000"),
                auth.replace("1455", "50321"),
                auth.replace("oauth/authorize", "api/accounts/authorize"),
                auth.replace(&state, "short"),
                format!("{auth}&redirect_uri=http://localhost:1455/auth/callback"),
            ] {
                assert!(Callback::parse(&bad).is_none());
            }
            let callback = Callback::parse(&auth).unwrap();
            let listeners = callback.listen(0);
            assert!(listeners.iter().any(|l| l.local_addr().unwrap().is_ipv4()));
            if std::net::TcpListener::bind((Ipv6Addr::LOCALHOST, 0)).is_ok() {
                assert!(listeners.iter().any(|l| l.local_addr().unwrap().is_ipv6()));
            }
            for listener in listeners {
                let addr = listener.local_addr().unwrap();
                assert!(addr.ip().is_loopback());
                let client = reqwest::Client::builder()
                    .no_proxy()
                    .resolve("localhost", addr)
                    .timeout(Duration::from_secs(4))
                    .build()
                    .unwrap();
                let url = format!(
                    "http://localhost:{}/auth/callback?code=test&state={state}",
                    addr.port()
                );
                for host in [
                    "wrong.example:1455".to_owned(),
                    format!("localhost:{}", addr.port()),
                ] {
                    let request = client.get(&url).header("host", &host);
                    let browser =
                        tauri::async_runtime::spawn(async move { request.send().await.unwrap() });
                    let (mut socket, _) = timeout(Duration::from_secs(4), listener.accept())
                        .await
                        .unwrap()
                        .unwrap();
                    let got = read_callback(&mut socket, &callback).await;
                    // Each probe needs a fresh accept, just like the single-request callback server.
                    socket
                        .write_all(
                            b"HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                        )
                        .await
                        .unwrap();
                    assert_eq!(browser.await.unwrap().status(), 200);
                    if host.starts_with("localhost:") {
                        assert_eq!(got.unwrap().as_str(), url);
                    } else {
                        assert!(got.is_none());
                    }
                }
            }
        });
    }

    #[test]
    fn ignores_unrelated_requests_then_delivers_once_to_the_starting_session() {
        crate::install_rustls_provider();
        tauri::async_runtime::block_on(async {
            let callback = Callback {
                host: "127.0.0.1",
                port: 0,
                state: "abc".to_string(),
            };
            let listeners = callback.listen(0);
            assert_eq!(listeners.len(), 1);
            let base = format!("http://{}", listeners[0].local_addr().unwrap());
            let mock = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(4))
                .build()
                .unwrap();
            let post = client
                .post(format!(
                    "http://{}/auth/oauth/code",
                    mock.local_addr().unwrap()
                ))
                .header("x-gg-session", "test-session");
            let task = tauri::async_runtime::spawn(async move {
                receive(listeners, &callback, post, "test-session").await;
            });
            for bad in [
                "/favicon.ico",
                "/auth/callback?code=test&state=bad",
                "/auth/callback?code=test&state=abc&state=bad",
            ] {
                assert_eq!(
                    client
                        .get(format!("{base}{bad}"))
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    400
                );
            }
            let host = tauri::async_runtime::spawn(async move {
                let (mut stream, _) = mock.accept().await.unwrap();
                let mut reader = BufReader::new(&mut stream);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert!(reader.read_line(&mut headers).await.unwrap() > 0);
                }
                assert!(headers.contains("POST /auth/oauth/code HTTP/1.1"));
                assert!(headers.contains("x-gg-session: test-session"));
                let count = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length: "))
                    .unwrap()
                    .parse()
                    .unwrap();
                let mut data = vec![0; count];
                reader.read_exact(&mut data).await.unwrap();
                stream
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n")
                    .await
                    .unwrap();
                serde_json::from_slice::<serde_json::Value>(&data).unwrap()
            });
            let url = format!("{base}/auth/callback?code=test&state=abc&client_id=example");
            let response = client.get(&url).send().await.unwrap();
            assert_eq!(response.status(), 200);
            assert!(!response.text().await.unwrap().contains("code="));
            assert_eq!(
                host.await.unwrap(),
                serde_json::json!({"code":url,"browserState":"abc"})
            );
            task.await.unwrap();
        });
    }
}
