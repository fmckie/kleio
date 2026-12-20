"""Use openat/unlinkat: Node's unlink has no directory descriptor argument."""
import ctypes
import fcntl
import hashlib
import json
import os
import re
import stat
import struct
import sys


def require(ok):
    if not ok:
        raise RuntimeError('Changed path')


def directory(path):
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    require(os.path.isabs(path) and os.path.normpath(path) == path)
    fd = os.open('/', flags)
    for part in path.split('/')[1:]:
        require(part not in ('', '.', '..'))
        child = os.open(part, flags, dir_fd=fd)
        os.close(fd)
        fd = child
    return fd


def measure(request):
    # APFS ATTR_CMNEXT_PRIVATESIZE excludes extents shared by clones.
    lib = ctypes.CDLL(None, use_errno=True)
    attrs = struct.pack('HHIIIII', 5, 0, 0x80000000, 0, 0, 0, 8)
    buf = ctypes.create_string_buffer(64)
    root = directory(request['path'])
    device = os.fstat(root).st_dev
    allocated = private = 0

    def count(fd, name, file=None):
        nonlocal allocated, private
        require(name not in ('', '.', '..', '.git') and '/' not in name)
        info = os.stat(name, dir_fd=fd, follow_symlinks=False)
        require(info.st_dev == device)
        size = info.st_blocks * 512
        if file is not None:
            require(info.st_ino == file['ino'] and info.st_dev == file['dev'] and size == file['bytes'])
            require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
        allocated += size
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not size:
            return
        require(lib.getattrlistat(fd, os.fsencode(name), attrs, buf, len(buf), 0x21) == 0)
        length, _, _, _, _, returned, value = struct.unpack_from('6IQ', buf)
        require(length == 32 and returned == 8 and value <= size)
        private += value

    def fail(error):
        raise error

    if 'files' in request:
        for file in request['files']:
            count(root, file['name'], file)
    else:
        for _, dirs, files, fd in os.fwalk('.', dir_fd=root, onerror=fail, follow_symlinks=False):
            parent = os.fstat(fd)
            require(parent.st_dev == device and '.git' not in dirs)
            allocated += parent.st_blocks * 512
            for name in files:
                count(fd, name)
    os.close(root)
    print(json.dumps({'bytes': allocated, 'privateBytes': private}))


def cargo_locks(debug, device):
    locks = []
    for name in ('.cargo-lock', '.cargo-build-lock', '.cargo-artifact-lock'):
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=debug)
        except FileNotFoundError:
            require(name == '.cargo-artifact-lock')
            continue
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_nlink == 1 and info.st_dev == device)
        require(info.st_uid == os.getuid() and not info.st_mode & 0o022)
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        locks.append((name, fd))
    return locks


def check_openers(path):
    if sys.platform == 'darwin':
        lib = ctypes.CDLL('/usr/lib/libproc.dylib', use_errno=True)
        holders = (ctypes.c_int * 2)()
        size = lib.proc_listpidspath(1, 0, os.fsencode(path), 0, holders, ctypes.sizeof(holders))
        # Our own still-open descriptor must be the only reference, even after hashing.
        require(size == ctypes.sizeof(ctypes.c_int) and holders[0] == os.getpid())
    else:
        for pid in os.listdir('/proc'):
            if not pid.isdecimal() or int(pid) == os.getpid():
                continue
            proc = os.path.join('/proc', pid)
            try:
                if os.stat(proc).st_uid != os.getuid():
                    continue
                for entry in os.scandir(os.path.join(proc, 'fd')):
                    try:
                        require(os.readlink(entry.path) != path)
                    except FileNotFoundError:
                        continue
            except (FileNotFoundError, ProcessLookupError):
                continue


def remove(request):
    path = request['path']
    require(path.endswith('/target/debug/deps'))
    slot = path[:-len('/target/debug/deps')]
    fd = directory(path)
    parent = os.fstat(fd)
    require(parent.st_uid == os.getuid() and parent.st_ino == request['ino'])
    debug = directory(os.path.dirname(path))
    locks = cargo_locks(debug, parent.st_dev)
    guard = directory(slot)
    owner = os.fstat(guard)
    require(owner.st_dev == parent.st_dev and owner.st_uid == os.getuid() and not owner.st_mode & 0o077)
    for file in request['files']:
        name = file['name']
        require(re.fullmatch(r'[a-zA-Z0-9_]+-[0-9a-f]{16}(?:\.[a-zA-Z0-9_.-]+\.rcgu)?\.(?:o|d|rmeta|rlib)', name))
        with os.fdopen(os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd), 'rb') as opened:
            before = os.fstat(opened.fileno())
            require(stat.S_ISREG(before.st_mode) and before.st_nlink == 1 and before.st_uid == os.getuid())
            require(before.st_ino == file['ino'] and before.st_dev == parent.st_dev == file['dev'])
            digest = hashlib.sha256()
            for part in iter(lambda: opened.read(1048576), b''):
                digest.update(part)
            require(digest.hexdigest() == file['digest'])
            current = directory(path)
            require(os.path.samestat(parent, os.fstat(current)))
            os.close(current)
            lease = os.stat('.lease', dir_fd=guard, follow_symlinks=False)
            require(stat.S_ISREG(lease.st_mode) and lease.st_nlink == 1 and lease.st_uid == owner.st_uid)
            require(lease.st_ino == request['lease'] and os.path.samestat(owner, os.lstat(slot)))
            for lock_name, lock_fd in locks:
                require(os.path.samestat(os.fstat(lock_fd), os.stat(lock_name, dir_fd=debug, follow_symlinks=False)))
            check_openers(os.path.join(path, name))
            after = os.stat(name, dir_fd=fd, follow_symlinks=False)
            require(os.path.samestat(before, after) and after.st_nlink == 1)
            require(before.st_ctime_ns == after.st_ctime_ns and before.st_mtime_ns == after.st_mtime_ns)
            os.unlink(name, dir_fd=fd)
    for _, lock_fd in locks:
        os.close(lock_fd)
    os.close(debug)
    os.close(guard)
    os.close(fd)


if __name__ == '__main__':
    if sys.argv[1:] == ['--measure']:
        measure(json.load(sys.stdin))
    elif not sys.argv[1:]:
        remove(json.load(sys.stdin))
    else:
        raise SystemExit(2)
