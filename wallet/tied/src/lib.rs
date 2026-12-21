//! A program the wallet starts ends when the wallet does, also when the
//! wallet is killed or crashes, so that no node is left mining with nobody
//! to see it (DECISIONS.md, Q84).
//!
//! On Linux the system sends the program SIGKILL when the thread that
//! started it ends. The wallet starts the node from its runtime's threads,
//! which live as long as the wallet. On Windows the program is put in a job
//! that ends everything in it when the wallet's last handle to it closes,
//! which the system does when the wallet ends in any way. Elsewhere nothing
//! is done.

use std::process::Command;

/// Call before the program is started.
pub fn tie(command: &mut Command) {
    system::tie(command);
}

/// On Windows, call once the program has started, with its process handle.
#[cfg(windows)]
pub fn tied(process: std::os::windows::io::RawHandle) -> std::io::Result<()> {
    system::tied(process)
}

#[cfg(target_os = "linux")]
#[allow(unsafe_code)]
mod system {
    use std::io;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    pub fn tie(command: &mut Command) {
        let wallet = libc::pid_t::try_from(std::process::id()).unwrap_or(0);
        // SAFETY: the closure runs in the new process between fork and exec,
        // where only async-signal-safe calls may be made: prctl and getppid
        // are, and the errors are made without allocating.
        unsafe {
            command.pre_exec(move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0 {
                    return Err(io::Error::last_os_error());
                }
                // The wallet ended before the line above: nothing would
                // send the signal.
                if libc::getppid() != wallet {
                    return Err(io::Error::from_raw_os_error(libc::ESRCH));
                }
                Ok(())
            });
        }
    }
}

#[cfg(windows)]
#[allow(unsafe_code)]
mod system {
    use std::io;
    use std::os::windows::io::RawHandle;
    use std::process::Command;
    use std::sync::OnceLock;

    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
        SetInformationJobObject,
    };

    /// The wallet's job, made once and never closed: the system closes it
    /// when the wallet ends. A handle is kept as a number, which may be
    /// shared between threads.
    static JOB: OnceLock<Result<usize, i32>> = OnceLock::new();

    pub fn tie(_command: &mut Command) {}

    fn job() -> io::Result<HANDLE> {
        let job = JOB.get_or_init(|| {
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            // SAFETY: no attributes and no name are given, as the call
            // allows. The limits are a whole structure, which lives through
            // the call; its size is given. A handle that cannot be used is
            // closed once.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return Err(io::Error::last_os_error().raw_os_error().unwrap_or(0));
                }
                let set = SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    (&raw const limits).cast(),
                    u32::try_from(size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>())
                        .unwrap_or(u32::MAX),
                );
                if set == 0 {
                    let error = io::Error::last_os_error().raw_os_error().unwrap_or(0);
                    CloseHandle(job);
                    return Err(error);
                }
                Ok(job as usize)
            }
        });
        match job {
            Ok(job) => Ok(*job as HANDLE),
            Err(error) => Err(io::Error::from_raw_os_error(*error)),
        }
    }

    pub fn tied(process: RawHandle) -> io::Result<()> {
        let job = job()?;
        // SAFETY: both are handles the system gave and that are open: the
        // job is never closed, and the process is the caller's child, whose
        // handle lives while the caller holds it.
        if unsafe { AssignProcessToJobObject(job, process as HANDLE) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
mod system {
    use std::process::Command;

    pub fn tie(_command: &mut Command) {}
}
