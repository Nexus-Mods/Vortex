# Filesystem: Node and OS Behavior

How Node's `fs` and the operating systems underneath it actually behave where it
matters for what we can promise, and the weirdness that comes with it. Two
topics so far: what survives a file or directory copy (timestamps, first), and
what `fs.watch` reports (after the copy sections).

For timestamps: what survives a copy through Node's `fs`, per platform, and which
guarantees that leaves available. Applies to anything built on `fs.cp` or
`fs.copyFile` that cares about a copy's timestamps.

Every claim about Node, libuv, Electron or the OS links to the source it comes
from, pinned to the version that was measured. Claims that rest on observation
instead of a source or document say so and point at the test that pins them.

## What `fs.cp` does with timestamps

Measured on Linux and Windows with Node 24.22.3 and libuv 1.52.1
(`process.versions.uv` under that Node). Electron 45.4.1 and 45.5.0 both bundle
that Node: their `DEPS` set `node_version` to `v24.22.3`
([45.4.1](https://github.com/electron/electron/blob/v45.4.1/DEPS#L6-L7),
[45.5.0](https://github.com/electron/electron/blob/v45.5.0/DEPS#L6-L7)).

| Copy                                   | Linux                       | Windows                     |
| -------------------------------------- | --------------------------- | --------------------------- |
| File, default (`fs.cp`, `fs.copyFile`) | atime kept, mtime **fresh** | mtime kept, atime **fresh** |
| File, `preserveTimestamps: true`       | mtime kept                  | mtime kept                  |
| Directory, default                     | atime and mtime fresh       | atime and mtime fresh       |
| Directory, `preserveTimestamps: true`  | mtime kept                  | mtime kept                  |

"Fresh" means the time of the copy. "Kept" means taken from the source. The
atime under `preserveTimestamps: true` is deliberately not in the table, see
[atime is unreliable](#caveats-that-decide-what-can-be-promised), and neither
is the birthtime, see [Birthtime was not measured](#caveats-that-decide-what-can-be-promised).

The table is **observed behavior**, pinned by
`src/main/src/filesystem/node-copy-timestamps.test.ts` on both platforms. The
sections below explain it from the sources, where a source exists.

### Why the default differs per platform

**Linux.** libuv's
[`uv__fs_copyfile`](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1227)
does, in this order:

1. stats the source ([L1253](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1253))
2. opens the destination ([L1264](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1264))
3. truncates it ([L1293](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1293))
4. sets the destination's atime and mtime to the source's with `futimens`
   ([L1311-L1329](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1311-L1329))
5. copies owner and mode ([L1338-L1340](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1338-L1340))
6. copies the data with `uv_fs_sendfile`
   ([L1386](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1386)),
   which on Linux tries `copy_file_range` first
   ([L1048](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1048))

The times are set (step 4) before the data is written (step 6). That order is
from the source. That the write then resets the destination's mtime to now, and
leaves its atime alone, is **observed**: a trace of a copy showed the same
order (`openat`, `ftruncate`, `utimensat`, `fchown`, `fchmod`,
`copy_file_range`), and the resulting times match.

**Windows.** libuv's
[`fs__copyfile`](https://github.com/libuv/libuv/blob/v1.52.1/src/win/fs.c#L2444)
is a single
[`CopyFileW`](https://github.com/libuv/libuv/blob/v1.52.1/src/win/fs.c#L2459)
call with no timestamp handling of its own. What happens to the times is
therefore the behavior of `CopyFileW`, which Microsoft's
[documentation](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-copyfilew)
does not describe: its remarks cover attributes, security properties, and
encryption, and never mention timestamps. "mtime kept, atime fresh" is
**observed**, not documented, and could change with the OS.

### What `preserveTimestamps: true` adds

Node documents the option as "When `true` timestamps from `src` will be
preserved"
([`fsPromises.cp`](https://github.com/nodejs/node/blob/v24.22.3/doc/api/fs.md#L1399)),
without saying which timestamps. In the implementation it is one extra step
after the copy,
[`setDestTimestamps`](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L295-L301):
`stat(src)`
([L299](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L299)),
then `utimes(dest, stat.atime, stat.mtime)`
([L300](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L300)).
For files it is called from
[`_copyFile`](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L260)
via `handleTimestampsAndMode`.

**Directories need a newer Node than files.** The directory calls
([L314-L317](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L314-L317),
[L320-L327](https://github.com/nodejs/node/blob/v24.22.3/lib/internal/fs/cp/cp.js#L320-L327))
run after `copyDir`, so after the children are written (writing a child changes
its parent's mtime). They were added by
[nodejs/node#65540](https://github.com/nodejs/node/pull/65540), commit
[`8fe4b642ea`](https://github.com/nodejs/node/commit/8fe4b642eaad00308a86e56360494d7d7decc9bf),
"fs: preserve directory timestamps in cp".

| Node release          | Restores directory times with `preserveTimestamps`                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 24.17.0 to 24.21.0    | No, e.g. [`mkDirAndCopy` in 24.21.0](https://github.com/nodejs/node/blob/v24.21.0/lib/internal/fs/cp/cp.js#L317-L321) has no timestamp step |
| 24.22.0 and later     | Yes (first release with it: 24.22.0, found by comparing `cp.js` at each tag from 24.17.0 to 24.23.0)                                        |
| 22.23.5 (latest 22.x) | No, [`mkDirAndCopy` in 22.23.5](https://github.com/nodejs/node/blob/v22.23.5/lib/internal/fs/cp/cp.js#L316-L320) has no timestamp step      |

**Scope: asynchronous `fs.cp` only.** The commit message states that the fix
covers `fs.cp()` and `fs.cpSync()` with a `filter`, and that the native fast
path of `cpSync()` without a filter (`CpSyncCopyDir` in `src/node_file.cc`) has
the same gap and was left for a follow-up. Whether a later release closed that
gap has not been checked. The tests exercise `node:fs/promises`.

## Caveats that decide what can be promised

**atime is unreliable.** `setDestTimestamps` stats the source _after_ the copy
has read it, and Node documents that reading changes the access time: "`atime`
... Changed by the mknod(2), utimes(2), and read(2) system calls"
([Stat time values](https://github.com/nodejs/node/blob/v24.22.3/doc/api/fs.md#L8091)).
On `relatime` mounts, a read updates the atime only if the previous atime is
earlier than or equal to the mtime or ctime
([`mount(8)`](https://man7.org/linux/man-pages/man8/mount.8.html), `relatime`),
and `relatime` is the kernel default since Linux 2.6.30 unless `noatime` is
given (same page). A copy then receives roughly "now" instead of the original
atime. This was **observed** on a `relatime` tmpfs and on the GitHub ubuntu
runner, and not on `noatime` mounts. On Windows the directory atime also came
back fresh with the option (cause not determined). Don't promise atime.

**mtime is millisecond-accurate at best.** `setDestTimestamps` passes
`stat.atime` and `stat.mtime`, which are `Date` objects
([Stat time values](https://github.com/nodejs/node/blob/v24.22.3/doc/api/fs.md#L8069)),
and a JavaScript time value is a whole number of milliseconds
([ECMAScript](https://tc39.es/ecma262/#sec-time-values-and-time-range)). Real
files have nanosecond mtimes, so a preserved mtime can differ from the source's
by up to 1 ms, and anything comparing mtimes exactly (change detection, for
example) has to allow for that. Test fixtures with millisecond-aligned times
hide this. Pinned by the test "rounds the mtime to millisecond precision".

**Birthtime was not measured, and can't be set.** `fs.cp` has no option that
touches it, and `fs.utimes` accepts only `atime` and `mtime`
([`fsPromises.utimes`](https://github.com/nodejs/node/blob/v24.22.3/doc/api/fs.md#L2177)),
so nothing in Node can restore it after a copy. A copy is a new file, so it is
expected to get a new birthtime, but that is not established here: the test
sources are created "now" as well, so a fresh and a preserved birthtime look
the same, and Microsoft's `CopyFileW` documentation doesn't say. Measuring it
needs a source whose birthtime is clearly older than the copy.

**The default is not portable.** The table shows "a copy has a fresh mtime" on
Linux and "a copy keeps its mtime" on Windows. Either promise would be wrong on
the other platform.

**macOS is unmeasured.** libuv has a separate macOS branch for the same
timestamp step
([L1314-L1316](https://github.com/libuv/libuv/blob/v1.52.1/src/unix/fs.c#L1314-L1316)),
and there is no measurement or test for it here.

**The tests run on the pinned Node, not inside Electron.** Today the two agree
(see above). An Electron upgrade can change its Node version without this test
noticing.

## What can be promised

- The only timestamp a copy can promise across platforms is the **mtime of a
  file**, to millisecond precision, and only with `preserveTimestamps`.
- Directory times need Node 24.22.0 or later on the 24.x line (other lines were
  not checked beyond 22.x, which lacks it), or a separate pass that sets them
  after the copy. Either way the same post-order constraint applies.
- Nothing can be promised about the default (no option) behavior, because it
  differs per platform. Documentation of any copy API built on this has to say
  the default is unspecified.

## Validation

`src/main/src/filesystem/node-copy-timestamps.test.ts` pins the table above
using `node:fs/promises` directly, with Linux-only and Windows-only blocks. It
exists so that a Node, libuv, Electron or OS upgrade that changes any of this
fails a test instead of silently invalidating this document.

Things the test is built around, which are easy to break when editing it:

- Compare the copy against a snapshot of the source taken **before** the copy,
  never against the source afterwards. The copy itself can change the source's
  atime on `relatime` mounts, so a post-copy comparison passes locally on a
  `noatime` mount and fails on CI.
- Don't assert atime with `preserveTimestamps`.
- Don't treat a pass on a `noatime` temp directory as proof. Local mounts are
  often `noatime`; to reproduce CI's behavior on Linux set `TMPDIR` to a
  `relatime` tmpfs such as `/run/user/$UID`.
- Fixture times are millisecond-aligned on purpose. One test uses a
  sub-millisecond mtime to pin the rounding.

The syscall order mentioned above was captured on Linux with
[lurk](https://github.com/JakWai01/lurk), a `strace` alternative:
`lurk -f -v -o trace.log node script.mjs`.

## What `fs.watch` does

Node's `fs.watch` is a thin wrapper over the operating system's change
notification: `inotify(7)` on Linux, `FSEvents` for directories and `kqueue(2)`
for files on macOS, `ReadDirectoryChangesW` on Windows
([Availability](https://nodejs.org/docs/latest-v24.x/api/fs.html#availability)).
Node's own documentation says it "is not 100% consistent across platforms, and
is unavailable in some situations"
([Caveats](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats)). Everything
below is from the Node 24 documentation (v24.23.0 when read) or measured.

Measured on **Linux only**, inside the runtime we ship: Electron 45.6.0 started
with `ELECTRON_RUN_AS_NODE=1`, which reports Node 24.23.0 and libuv 1.52.1 (the
Node version `package.json` pins in `engines`). The same probe on a plain Node
24.17.0 gave identical results. It was a throwaway probe, not yet pinned by a
test. Each row is the sequence of events `fsPromises.watch(dir)` emitted for one
operation in the watched directory. `rename`/`change` is the event type and the
name after it is the `filename`.

| Operation                                    | Events                                                                       |
| -------------------------------------------- | ---------------------------------------------------------------------------- |
| Create a file                                | `rename a`, `change a`                                                       |
| Overwrite a file (`writeFile`)               | `change a`, `change a`                                                       |
| Append to a file                             | `change a`                                                                   |
| Atomic save (write `a.tmp`, rename over `a`) | `rename a.tmp`, `change a.tmp`, `rename a.tmp`, `rename a`                   |
| Delete a file                                | `rename a`                                                                   |
| Rename a file within the directory           | `rename old`, `rename new`                                                   |
| Create a hardlink                            | `rename link`                                                                |
| Write through a hardlink name                | `change link` (the name that was written through)                            |
| Change a file's times (`utimes`)             | `change a`                                                                   |
| Create a directory                           | `rename d`                                                                   |
| Create a file inside a subdirectory          | nothing                                                                      |
| Same, with `recursive: true`                 | `rename d/a`, `change d/a` (filename relative to the root)                   |
| Delete a subdirectory containing two files   | `rename d` only, nothing for the files                                       |
| Delete the watched directory                 | `rename w`, `rename w`, no error                                             |
| Move the watched directory                   | `rename w`                                                                   |
| Delete and recreate the watched directory    | `rename w`, `rename w`, then nothing for a file created in the new directory |

The same operations when the watch is on the file itself:

| Operation on a file watched by its own path | Events                                                              |
| ------------------------------------------- | ------------------------------------------------------------------- |
| Overwrite                                   | `change a`, `change a`                                              |
| Atomic save, then another write after it    | `change a`, `rename a`, `rename a`, and nothing for the later write |
| Delete                                      | `change a`, `rename a`, `rename a`                                  |

When the watch is armed (measured):

| Form                                                            | Result                                                 |
| --------------------------------------------------------------- | ------------------------------------------------------ |
| `fs.watch(dir, cb)` (callback), write right after it returns    | event delivered                                        |
| `fs.watch(missing, cb)`                                         | throws `ENOENT` synchronously                          |
| `fsPromises.watch(dir)`, file created before the first `next()` | event **never delivered**                              |
| `fsPromises.watch(missing)`                                     | throws `ENOENT` on the first `next()`, not on the call |
| `fsPromises.watch(dir)`, first `next()` called, then a write    | event delivered                                        |
| Aborting the signal of `fsPromises.watch`                       | the iterator throws an `AbortError`                    |

Not measured: Windows, macOS, a network filesystem, and exhaustion of the
inotify limits (`/proc/sys/fs/inotify/max_user_watches` reads 524288 on the
machine used). For those the only source is Node's documentation, quoted below.

## Caveats of `fs.watch`

**The promise API arms the watch late.** `fsPromises.watch` is an async generator:
the watch exists once the first `next()` has been called, not when `watch()`
returns, and a missing path only throws then. A change made in between is lost
(measured). The callback `fs.watch` arms and throws synchronously, so it is the
one that can give "everything after this returns is seen".

**A watch on a file dies when the file is replaced.** Node watches the inode. A
program that saves by writing a temporary file and renaming it over the target
replaces the inode, and the watch keeps following the old one. Measured: after one
atomic save a later write produced nothing. Node documents the same for delete and
recreate: "The watch will emit an event for the delete but will continue watching
the _original_ inode. Events for the new inode will not be emitted"
([Inodes](https://nodejs.org/docs/latest-v24.x/api/fs.html#inodes), Linux and
macOS). Watching the parent directory and looking at the name survives it.

**The watched directory itself behaves differently per platform.** On Linux its
deletion gave two `rename` events and no error, and a recreated directory gave no
events for its contents. On Windows Node documents: "no events will be emitted if
the watched directory is moved or renamed. An `EPERM` error is reported when the
watched directory is deleted"
([Caveats](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats)). A move of
the watched directory is therefore silent on Windows and visible on Linux.

**One operation is several events, with temporary names in them.** A `writeFile`
is two `change` events, and an atomic save reports the temporary name as well as
the target. The event type only says "a name appeared or disappeared" (`rename`) or
"contents changed" (`change`); the same `rename` is sent for a create and for a
delete, so telling them apart means looking at the path afterwards.

**Deleting a directory reports only the directory.** Without `recursive`, the
files inside produced no events. With `recursive: true` Linux reports names
relative to the root, which Node supports on Linux since v19.1.0 (Node's changelog
entry for `fs.watch`); the other platforms' recursion was not measured.

**`filename` is not always provided.** "Providing `filename` argument in the
callback is only supported on Linux, macOS, Windows, and AIX. Even on supported
platforms, `filename` is not always guaranteed to be provided"
([Filename argument](https://nodejs.org/docs/latest-v24.x/api/fs.html#filename-argument)).
It was never `null` in the measurements above.

**Hardlinks report the name that was used.** A write through a link reported that
link's name (measured, within one directory). Whether a write through a link in a
different directory reaches a watcher on this one was not measured.

**The promise API drops events past a queue size.** `fsPromises.watch` queues
`maxQueue` events, default 2048, and with the default `overflow: 'ignore'` drops the
rest after emitting a warning
([`fsPromises.watch`](https://nodejs.org/docs/latest-v24.x/api/fs.html#fspromiseswatchfilename-options)).
Nothing in the iterator tells the consumer that events were lost.

**Node's watch gives no protection against file substitution.** "On Windows it is
implemented by monitoring changes in a directory versus specific files. This allows
substitution of a file and fs reporting changes on the new file with the same
filename" ([Caveats](https://nodejs.org/docs/latest-v24.x/api/fs.html#caveats)).

### Network and virtualized filesystems

"Watching files or directories can be unreliable, and in some cases impossible, on
network file systems (NFS, SMB, etc) or host file systems when using
virtualization software such as Vagrant or Docker", and Node points to
`fs.watchFile`, which polls with `stat` and is "slower and less reliable"
([Availability](https://nodejs.org/docs/latest-v24.x/api/fs.html#availability)).

The bad case is not an exception. A watch on such a filesystem can be established
without error and then never see a change made by another machine or by the host,
and nothing reports that.

**Recognizing one on Linux.** `fs.statfs(path)` returns the filesystem's `f_type`
magic number as `type` (read here: `0x9123683e` for btrfs, `0x1021994` for tmpfs).
These values from `linux/magic.h` (checked against the header on a Linux machine)
identify network and virtual filesystems:

| Filesystem | `f_type`     |
| ---------- | ------------ |
| NFS        | `0x6969`     |
| SMB (old)  | `0x517B`     |
| SMB2       | `0xFE534D42` |
| CIFS       | `0xFF534D42` |
| FUSE       | `0x65735546` |
| 9p         | `0x01021997` |
| CephFS     | `0x00c36400` |
| AFS        | `0x5346414F` |

It is a lookup, not a guarantee: a network filesystem missing from the table is not
recognized, and a FUSE mount is not necessarily remote. Not checked for Windows
(a UNC path is recognizable by its prefix, a mapped drive letter is not) or macOS
(`type` is a small id there with no remote/local meaning that was verified).

## What a watcher can promise

- **Events are hints about a path, not a record of what happened.** The sequence
  differs per operation and platform, one operation is several events, and `rename`
  covers both appearing and disappearing. The one reliable step is to look at the
  path after the events have stopped.
- **Create versus delete needs a `stat`.** The event type cannot say which it was.
- **Nothing is guaranteed about completeness.** On a local disk with room in the
  queue the events are complete as far as measured. On a network or virtualized
  filesystem, and after a queue overflow, changes can be missed without any signal.
  The only protection is to check the path again on a schedule, which gives
  eventual consistency and says nothing about latency.
- **A file is better watched through its directory.** Anything that replaces the
  file with a rename ends a watch on the file itself.
- **The watched directory is not a reliable source of its own removal.** Linux and
  Windows differ, so a watcher has to check the directory itself.
- **Arming is only knowable with the callback form.** The promise API does not say
  when the watch exists.
- **Events from a write do not mean the file is complete.** A writer that pauses
  produces a quiet period in the middle of a write. Settling a burst reduces this
  and can't remove it.

## Key Files

- `src/main/src/filesystem/node-copy-timestamps.test.ts` - Pins the Node and libuv behavior in this document
