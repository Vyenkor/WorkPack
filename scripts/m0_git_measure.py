"""Sample Windows working set for the Electron process and its children."""

import ctypes
from ctypes import wintypes


class ProcessEntry(ctypes.Structure):
    _fields_ = [
        ('size', wintypes.DWORD), ('usage', wintypes.DWORD), ('pid', wintypes.DWORD),
        ('heap', ctypes.c_size_t), ('module', wintypes.DWORD), ('threads', wintypes.DWORD),
        ('parent', wintypes.DWORD), ('priority', wintypes.LONG), ('flags', wintypes.DWORD),
        ('name', wintypes.WCHAR * 260),
    ]


class MemoryCounters(ctypes.Structure):
    _fields_ = [
        ('size', wintypes.DWORD), ('faults', wintypes.DWORD),
        ('peak', ctypes.c_size_t), ('working', ctypes.c_size_t),
        ('peak_pool', ctypes.c_size_t), ('pool', ctypes.c_size_t),
        ('peak_nonpaged', ctypes.c_size_t), ('nonpaged', ctypes.c_size_t),
        ('page', ctypes.c_size_t), ('peak_page', ctypes.c_size_t),
    ]


class WorkingSet:
    def __init__(self):
        self.kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        psapi = ctypes.WinDLL('psapi', use_last_error=True)
        self.memory = psapi.GetProcessMemoryInfo
        self.memory.argtypes = (wintypes.HANDLE, ctypes.POINTER(MemoryCounters), wintypes.DWORD)
        self.kernel.CreateToolhelp32Snapshot.argtypes = (wintypes.DWORD, wintypes.DWORD)
        self.kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
        for fn in (self.kernel.Process32FirstW, self.kernel.Process32NextW):
            fn.argtypes = (wintypes.HANDLE, ctypes.POINTER(ProcessEntry))
        self.kernel.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.CloseHandle.argtypes = (wintypes.HANDLE,)

    def sample(self, root):
        snapshot = self.kernel.CreateToolhelp32Snapshot(2, 0)
        if snapshot in (None, ctypes.c_void_p(-1).value):
            return 0
        parents = {}
        entry = ProcessEntry()
        entry.size = ctypes.sizeof(entry)
        try:
            found = self.kernel.Process32FirstW(snapshot, ctypes.byref(entry))
            while found:
                parents.setdefault(entry.parent, []).append(entry.pid)
                found = self.kernel.Process32NextW(snapshot, ctypes.byref(entry))
        finally:
            self.kernel.CloseHandle(snapshot)

        total = 0
        pending, visited = [root], set()
        while pending:
            pid = pending.pop()
            if pid in visited:
                continue
            visited.add(pid)
            pending.extend(parents.get(pid, []))
            process = self.kernel.OpenProcess(0x410, False, pid)
            if not process:
                continue
            try:
                counters = MemoryCounters()
                if self.memory(process, ctypes.byref(counters), ctypes.sizeof(counters)):
                    total += counters.working
            finally:
                self.kernel.CloseHandle(process)
        return total


def directory_bytes(directory):
    size = 0
    for entry in directory.rglob('*'):
        try:
            if entry.is_file():
                size += entry.stat().st_size
        except FileNotFoundError:
            pass
    return size
