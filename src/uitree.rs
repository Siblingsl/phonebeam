//! Android UI tree fetching for the `/ui-tree` route.
//!
//! ADB calls are issued on a blocking thread with a 2500ms total budget; results are cached
//! for at most 300ms and concurrent in-flight requests are merged into a single adb call.

use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use tokio::sync::Mutex as AsyncMutex;
use tokio::sync::Notify;

/// Total budget for the dump + cat pair.
const TOTAL_TIMEOUT: Duration = Duration::from_millis(2500);
/// Reuse a successful/failed result for this long before hitting adb again.
const CACHE_TTL: Duration = Duration::from_millis(300);
/// Hard cap on the returned XML: 1 MiB.
const MAX_XML: usize = 1 << 20;

struct Cache {
    cached_at: Option<Instant>,
    cached: Option<String>,
    inflight: bool,
}

/// Drop any cached tree so the next `/ui-tree` request re-dumps the screen.
///
/// Called whenever a device-input control message is forwarded: after a tap/key/swipe the
/// previous hierarchy is stale, and a turn that starts right after the action would otherwise
/// match elements against the pre-action screen.
pub async fn invalidate() {
    let mut lock = cache().lock().await;
    lock.cached_at = None;
    lock.cached = None;
}

fn cache() -> &'static AsyncMutex<Cache> {
    static C: OnceLock<AsyncMutex<Cache>> = OnceLock::new();
    C.get_or_init(|| {
        AsyncMutex::new(Cache {
            cached_at: None,
            cached: None,
            inflight: false,
        })
    })
}

fn notify() -> &'static Notify {
    static N: OnceLock<Notify> = OnceLock::new();
    N.get_or_init(Notify::new)
}

/// Fetch the current Android UI hierarchy XML for `serial`.
///
/// Returns `None` when adb is missing, the dump/cat fails, the budget expires, the result is
/// empty, or it exceeds 1 MiB; the caller maps `None` to a 204 response.
pub async fn fetch(serial: &str) -> Option<String> {
    let serial = serial.to_string();
    loop {
        let mut lock = cache().lock().await;
        if let Some(at) = lock.cached_at {
            if at.elapsed() <= CACHE_TTL {
                return lock.cached.clone();
            }
        }
        if lock.inflight {
            let notified = notify().notified();
            drop(lock);
            notified.await;
            continue;
        }
        lock.inflight = true;
        drop(lock);

        let result = tokio::task::spawn_blocking(move || run_blocking(&serial))
            .await
            .ok()
            .flatten();

        let mut lock = cache().lock().await;
        lock.cached_at = Some(Instant::now());
        lock.cached = result.clone();
        lock.inflight = false;
        notify().notify_waiters();
        return result;
    }
}

fn run_blocking(serial: &str) -> Option<String> {
    let adb = crate::android::find_adb()?;
    let deadline = Instant::now() + TOTAL_TIMEOUT;

    // Single adb invocation: dump, then cat the file in the same shell round-trip.
    // This saves one adb process start + transport round-trip (~150-300ms).
    let mut dump = Command::new(&adb);
    dump.args([
        "-s",
        serial,
        "shell",
        "uiautomator dump /sdcard/window.xml >/dev/null 2>&1 && cat /sdcard/window.xml",
    ]);
    let out = run_cmd(&mut dump, remaining(&deadline))?;
    if out.is_empty() || out.len() > MAX_XML {
        return None;
    }
    String::from_utf8(out).ok()
}

fn remaining(deadline: &Instant) -> Duration {
    deadline.saturating_duration_since(Instant::now())
}

fn run_cmd(cmd: &mut Command, timeout: Duration) -> Option<Vec<u8>> {
    let child = cmd
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let child = Arc::new(Mutex::new(Some(child)));
    let c2 = child.clone();
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let res = c2.lock().unwrap().take().map(|c| c.wait_with_output());
        let _ = tx.send(res);
    });
    match rx.recv_timeout(timeout) {
        Ok(Some(Ok(out))) if out.status.success() => Some(out.stdout),
        _ => {
            if let Some(mut c) = child.lock().unwrap().take() {
                let _ = c.kill();
            }
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remaining_duration_is_non_negative() {
        let deadline = Instant::now() + Duration::from_millis(100);
        assert!(remaining(&deadline) <= Duration::from_millis(100));
        let past = Instant::now() - Duration::from_millis(50);
        assert_eq!(remaining(&past), Duration::ZERO);
    }

    #[test]
    fn limits_are_within_contract() {
        assert_eq!(MAX_XML, 1 << 20);
        assert!(TOTAL_TIMEOUT.as_millis() <= 2500);
        assert!(CACHE_TTL.as_millis() <= 300);
    }
}
