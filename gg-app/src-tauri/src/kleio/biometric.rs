//! Local device-owner confirmation for host administration. The host still checks authority.

use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const WINDOW: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Denied {
    Unavailable,
    Lockout,
    Cancelled,
    Rejected,
    Timeout,
    Locked,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockState {
    pub unlocked: bool,
    pub expires_at: Option<u64>,
    pub available: bool,
}

#[derive(Default)]
struct Window {
    generation: u64,
    deadline: Option<(Instant, u64)>,
}

impl Window {
    fn expiry(&self, now: Instant) -> Option<u64> {
        // Only the monotonic clock decides; wall time is for display.
        self.deadline
            .filter(|(end, _)| now < *end)
            .map(|(_, wall)| wall)
    }
}

#[derive(Default)]
pub struct BiometricGate {
    window: Mutex<Window>,
}

impl BiometricGate {
    pub fn lock(&self) {
        let mut window = self.window.lock().unwrap();
        window.generation += 1;
        window.deadline = None;
    }

    pub fn state(&self) -> UnlockState {
        let available = native::prepare().is_ok();
        let expires_at = self
            .window
            .lock()
            .unwrap()
            .expiry(Instant::now())
            .filter(|_| available);
        UnlockState {
            unlocked: expires_at.is_some(),
            expires_at,
            available,
        }
    }

    pub fn ensure_unlocked(&self, reason: &str, force: bool) -> Result<(), Denied> {
        self.ensure_with(force, native::prepare, |request| {
            native::prompt(request, reason)
        })
    }

    fn ensure_with<T>(
        &self,
        force: bool,
        prepare: impl FnOnce() -> Result<T, Denied>,
        prompt: impl FnOnce(T) -> Result<(), Denied>,
    ) -> Result<(), Denied> {
        // Never hold the lock across LocalAuthentication. Lock invalidates even a pending probe.
        let generation = self.window.lock().unwrap().generation;
        let request = prepare()?;
        {
            let window = self.window.lock().unwrap();
            if generation != window.generation {
                return Err(Denied::Locked);
            }
            if !force && window.expiry(Instant::now()).is_some() {
                return Ok(());
            }
        }
        prompt(request)?;
        let mut window = self.window.lock().unwrap();
        if generation != window.generation {
            return Err(Denied::Locked);
        }
        let wall = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            + WINDOW;
        window.deadline = Some((Instant::now() + WINDOW, wall.as_millis() as u64));
        Ok(())
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
mod native {
    use super::Denied;
    use block2::RcBlock;
    use objc2::{rc::Retained, runtime::Bool};
    use objc2_foundation::{NSError, NSString};
    use objc2_local_authentication::{LAContext, LAError, LAErrorDomain, LAPolicy};
    use std::sync::mpsc;
    use std::time::Duration;

    type Request = (Retained<LAContext>, LAPolicy);

    fn code(error: &NSError) -> Option<LAError> {
        // SAFETY: the framework exports this immutable domain constant.
        error
            .domain()
            .isEqualToString(unsafe { LAErrorDomain })
            .then(|| LAError(error.code()))
    }

    fn denial(error: Option<LAError>) -> Denied {
        match error {
            Some(LAError::BiometryLockout) => Denied::Lockout,
            Some(
                LAError::UserCancel
                | LAError::UserFallback
                | LAError::AppCancel
                | LAError::SystemCancel,
            ) => Denied::Cancelled,
            Some(LAError::AuthenticationFailed) => Denied::Rejected,
            _ => Denied::Unavailable,
        }
    }

    fn select(
        mac: bool,
        probe: impl Fn(LAPolicy) -> Result<(), Option<LAError>>,
    ) -> Result<LAPolicy, Denied> {
        let biometric = LAPolicy::DeviceOwnerAuthenticationWithBiometrics;
        match probe(biometric) {
            Ok(()) => Ok(biometric),
            Err(Some(
                LAError::BiometryNotAvailable
                | LAError::BiometryNotEnrolled
                | LAError::BiometryNotPaired
                | LAError::BiometryDisconnected,
            )) if mac => {
                let owner = LAPolicy::DeviceOwnerAuthentication;
                probe(owner).map_err(denial)?;
                Ok(owner)
            }
            Err(error) => Err(denial(error)),
        }
    }

    pub(super) fn prepare() -> Result<Request, Denied> {
        // SAFETY: a fresh context is probed only here, never inside its reply block.
        let ctx = unsafe { LAContext::new() };
        let policy = select(cfg!(target_os = "macos"), |policy| {
            unsafe { ctx.canEvaluatePolicy_error(policy) }.map_err(|error| code(&error))
        })?;
        Ok((ctx, policy))
    }

    pub(super) fn prompt((ctx, policy): Request, reason: &str) -> Result<(), Denied> {
        let (tx, rx) = mpsc::channel();
        let reply = RcBlock::new(move |ok: Bool, err: *mut NSError| {
            let result = if ok.as_bool() && err.is_null() {
                Ok(())
            } else {
                // SAFETY: the framework supplies null or a valid NSError for this callback.
                Err(denial(unsafe { err.as_ref() }.and_then(code)))
            };
            let _ = tx.send(result);
        });
        // SAFETY: the reason is non-empty, and the copied block owns only a channel sender.
        unsafe {
            #[cfg(target_os = "macos")]
            if policy == LAPolicy::DeviceOwnerAuthenticationWithBiometrics {
                // The biometric policy's password button would only cancel the request.
                ctx.setLocalizedFallbackTitle(Some(&NSString::from_str("")));
            }
            ctx.evaluatePolicy_localizedReason_reply(policy, &NSString::from_str(reason), &reply);
        }
        rx.recv_timeout(Duration::from_secs(90))
            .unwrap_or_else(|_| {
                // SAFETY: this request owns the context; invalidate cancels the outstanding sheet.
                unsafe { ctx.invalidate() };
                Err(Denied::Timeout)
            })
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use crate::kleio::biometric::BiometricGate;

        #[test]
        fn only_a_mac_with_absent_biometrics_can_select_owner_authentication() {
            let bio = LAPolicy::DeviceOwnerAuthenticationWithBiometrics;
            let owner = LAPolicy::DeviceOwnerAuthentication;
            for mac in [true, false] {
                assert_eq!(
                    select(mac, |policy| {
                        assert_eq!(policy, bio);
                        Ok(())
                    }),
                    Ok(bio)
                );
                for absent in [
                    LAError::BiometryNotAvailable,
                    LAError::BiometryNotEnrolled,
                    LAError::BiometryNotPaired,
                    LAError::BiometryDisconnected,
                ] {
                    let result = select(mac, |policy| {
                        if policy == bio {
                            return Err(Some(absent));
                        }
                        assert!(mac);
                        assert_eq!(policy, owner);
                        Ok(())
                    });
                    assert_eq!(
                        result,
                        if mac {
                            Ok(owner)
                        } else {
                            Err(Denied::Unavailable)
                        }
                    );
                }
            }
            assert_eq!(
                select(true, |policy| Err(Some(if policy == bio {
                    LAError::BiometryNotEnrolled
                } else {
                    LAError::PasscodeNotSet
                }))),
                Err(Denied::Unavailable)
            );
        }

        #[test]
        fn probe_failures_never_trigger_a_policy_switch() {
            for (code, expected) in [
                (Some(LAError::BiometryLockout), Denied::Lockout),
                (Some(LAError::UserCancel), Denied::Cancelled),
                (Some(LAError::AuthenticationFailed), Denied::Rejected),
                (Some(LAError::NotInteractive), Denied::Unavailable),
                (None, Denied::Unavailable),
            ] {
                assert_eq!(
                    select(true, |policy| {
                        assert_eq!(policy, LAPolicy::DeviceOwnerAuthenticationWithBiometrics);
                        Err(code)
                    }),
                    Err(expected)
                );
            }
        }

        #[test]
        fn neither_route_retries_a_failed_evaluation() {
            for policy in [
                LAPolicy::DeviceOwnerAuthenticationWithBiometrics,
                LAPolicy::DeviceOwnerAuthentication,
            ] {
                let gate = BiometricGate::default();
                for failure in [
                    Denied::Cancelled,
                    Denied::Rejected,
                    Denied::Timeout,
                    Denied::Lockout,
                    Denied::Unavailable,
                ] {
                    let result = gate.ensure_with(
                        false,
                        || Ok(policy),
                        |chosen| {
                            assert_eq!(chosen, policy);
                            Err(failure)
                        },
                    );
                    assert_eq!(result, Err(failure));
                    assert!(gate.window.lock().unwrap().deadline.is_none());
                }
                assert_eq!(gate.ensure_with(false, || Ok(policy), |_| Ok(())), Ok(()));
                assert!(gate.window.lock().unwrap().deadline.is_some());
            }
        }
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios")))]
mod native {
    use super::Denied;
    pub(super) fn prepare() -> Result<(), Denied> {
        Err(Denied::Unavailable)
    }
    pub(super) fn prompt(_: (), _: &str) -> Result<(), Denied> {
        Err(Denied::Unavailable)
    }
}

/// Prompt copy: "gg-app is trying to <reason>".
pub fn reason_for(op: Option<&str>) -> String {
    match op {
        Some(op) => format!("authorise \"{op}\" on your Kleio host"),
        None => "authorise admin access to your Kleio host".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lock_wins_over_a_late_success_even_if_a_new_unlock_has_started() {
        let gate = BiometricGate::default();
        let unlock = || gate.ensure_with(false, || Ok(()), |_| Ok(()));
        let result = gate.ensure_with(
            false,
            || Ok(()),
            |_| {
                gate.lock();
                Ok(())
            },
        );
        assert_eq!(result, Err(Denied::Locked));
        assert!(gate.window.lock().unwrap().deadline.is_none());
        assert_eq!(
            gate.ensure_with(
                false,
                || {
                    gate.lock();
                    Ok(())
                },
                |_| panic!("stale probe")
            ),
            Err(Denied::Locked)
        );
        let result = gate.ensure_with(
            false,
            || Ok(()),
            |_| {
                gate.lock();
                unlock()?;
                Ok(())
            },
        );
        assert_eq!(result, Err(Denied::Locked));
        assert!(gate.window.lock().unwrap().deadline.is_some());
        gate.lock();
        assert!(gate.window.lock().unwrap().deadline.is_none());
    }

    #[test]
    fn window_is_monotonic_non_sliding_and_expires_at_fifteen_minutes() {
        let gate = BiometricGate::default();
        let before = Instant::now();
        gate.ensure_with(false, || Ok(()), |_| Ok(())).unwrap();
        let (end, wall) = gate.window.lock().unwrap().deadline.unwrap();
        let duration = Duration::from_secs(900);
        assert!(end >= before + duration && end <= Instant::now() + duration);
        gate.ensure_with(false, || Ok(()), |_| panic!("window open"))
            .unwrap();
        assert_eq!(
            gate.ensure_with(
                false,
                || Err::<(), _>(Denied::Lockout),
                |_| panic!("locked out")
            ),
            Err(Denied::Lockout)
        );
        assert_eq!(
            gate.ensure_with(true, || Ok(()), |_| Err(Denied::Cancelled)),
            Err(Denied::Cancelled)
        );
        {
            let window = gate.window.lock().unwrap();
            assert_eq!(window.deadline, Some((end, wall)));
            assert_eq!(window.expiry(end - Duration::from_nanos(1)), Some(wall));
            assert_eq!(window.expiry(end), None);
        }
        gate.window.lock().unwrap().deadline = Some((Instant::now(), u64::MAX));
        assert_eq!(
            gate.ensure_with(false, || Ok(()), |_| Err(Denied::Rejected)),
            Err(Denied::Rejected)
        );
    }

    /// Real system prompt. Run by hand: `cargo test --lib real_touch_id -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_touch_id() {
        let g = BiometricGate::default();
        eprintln!("available: {}", g.state().available);
        let r = g.ensure_unlocked(&reason_for(Some("precheck")), false);
        eprintln!("result: {r:?}; state: {:?}", g.state());
        assert_eq!(r, Ok(()));
        // Second call rides the window: no second prompt.
        assert_eq!(g.ensure_unlocked("x", false), Ok(()));
    }
}
