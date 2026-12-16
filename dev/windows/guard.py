from pathlib import Path
import sys, os, subprocess, time, ctypes as c
from ctypes import wintypes as w
root=Path(__file__).resolve().parents[2]
tools=root/'AuraForgeData/DevTools'
k = c.WinDLL('kernel32', use_last_error=True)
def api(name, result, *args):
    f = getattr(k, name)
    f.argtypes, f.restype = args, result
    return f
def check(ok):
    if not ok: raise c.WinError(c.get_last_error())
class Limits(c.Structure):
    _fields_ = [('times',c.c_int64*2),('flags',w.DWORD),('min',c.c_size_t),('max',c.c_size_t),
                ('count',w.DWORD),('mask',c.c_size_t),('priority',w.DWORD),('scheduling',w.DWORD),
                ('io',c.c_uint64*6),('process',c.c_size_t),('job',c.c_size_t),('peak',c.c_size_t*2)]
class Memory(c.Structure):
    _fields_ = [('length',w.DWORD),('load',w.DWORD),('total',c.c_uint64),('free',c.c_uint64),
                ('commitLimit',c.c_uint64),('available',c.c_uint64),('rest',c.c_uint64*3)]
def memory_ok():
    m = Memory()
    m.length = c.sizeof(m)
    check(api('GlobalMemoryStatusEx',w.BOOL,c.c_void_p)(c.byref(m)))
    if m.free < 16*1024**3 or m.available < m.commitLimit/4:
        raise RuntimeError('Insufficient memory headroom')
import msvcrt
if not (tools/'node_modules/node/bin/node.exe').is_file():
    sys.exit('This launcher needs the local AuraForge development tools on B.')
lock = (tools/'desktop.lock').open('a+b')
try:
    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
except OSError:
    sys.exit('Another build or desktop test is active. Close it before continuing.')
stage=sys.argv[1]
if (tools/'STOP').exists():raise RuntimeError('Stage stopped')
assert stage in ('guard','main','preload','renderer','desktop','smoke','history')
pdh=c.WinDLL('pdh')
query=w.HANDLE()
def call(rc):
    if rc: raise RuntimeError('Performance counter unavailable: '+hex(rc&0xffffffff))
call(pdh.PdhOpenQueryW(None,0,c.byref(query)))
counters=[]
for drive in (root.drive,os.environ.get('SystemDrive','C:')):
    h=w.HANDLE()
    call(pdh.PdhAddEnglishCounterW(query,fr'\LogicalDisk({drive})\Avg. Disk sec/Transfer',0,c.byref(h)))
    counters.append(h)
class Reading(c.Structure):
    _fields_=[('status',w.DWORD),('seconds',c.c_double)]
call(pdh.PdhCollectQueryData(query))
peaks=[0.,0.]
def sample():
    memory_ok()
    call(pdh.PdhCollectQueryData(query))
    for i,h in enumerate(counters):
        v=Reading()
        call(pdh.PdhGetFormattedCounterValue(h,0x200,None,c.byref(v)))
        if v.status>1:raise RuntimeError('invalid counter sample')
        ms=v.seconds*1000
        peaks[i]=max(peaks[i],ms)
        if ms>100:raise RuntimeError('Storage latency guard: %s %.1f ms'%('BC'[i],ms))
time.sleep(1)
sample()
print('Memory headroom OK. B/C latency (ms)',[round(x,2) for x in peaks],flush=True)
if stage=='guard':sys.exit()

desktop=stage=='desktop'
electron=desktop or stage=='smoke'
job = api('CreateJobObjectW',w.HANDLE,c.c_void_p,w.LPCWSTR)(None,None)
check(job)
set_limit = api('SetInformationJobObject',w.BOOL,w.HANDLE,c.c_int,c.c_void_p,w.DWORD)
limit = Limits()
# Job memory, kill on close, active process limit. Only the desktop needs children.
limit.flags,limit.job,limit.count = 0x2000|0x200|8,(3 if electron or stage=="renderer" else 1)*1024**3,(16 if electron else 1)
check(set_limit(job,9,c.byref(limit),c.sizeof(limit)))
rate = (w.DWORD*2)(5,1000)
check(set_limit(job,15,c.byref(rate),c.sizeof(rate)))
temp = tools / 'Scratch'
temp.mkdir(exist_ok=True)
env = dict(os.environ, TEMP=str(temp), TMP=str(temp), TMPDIR=str(temp), RAYON_NUM_THREADS='1',
           UV_THREADPOOL_SIZE='1', GOMAXPROCS='1', NX_DAEMON='false', NODE_OPTIONS='')
node = tools / 'node_modules/node/bin/node.exe'
env.update(OPENBLAS_NUM_THREADS='1',OMP_NUM_THREADS='1',NODE_ENV='development',AURAFORGE_STEP=stage)
for name in ['ELECTRON_RUN_AS_NODE','VORTEX_E2E','VORTEX_E2E_HEADLESS','START_DEVTOOLS']:
    env.pop(name,None)
start=time.monotonic()
p=subprocess.Popen([str(node),'--max-old-space-size=1900','--v8-pool-size=1','-'],creationflags=subprocess.BELOW_NORMAL_PRIORITY_CLASS|subprocess.CREATE_NO_WINDOW,stdin=subprocess.PIPE,env=env,cwd=root)
try:
    check(api('AssignProcessToJobObject',w.BOOL,w.HANDLE,w.HANDLE)(job,int(p._handle)))
    p.stdin.write(b"require('./dev/windows/stages.cjs')")
    p.stdin.close()
    deadline=start+(125 if stage=='renderer' else 55 if electron else 25)
    while p.poll() is None:
        time.sleep(.65)
        # Never kill an interactive session mid-save due to a transient I/O spike.
        if not desktop: sample()
        if (not desktop and time.monotonic()>deadline) or (tools/'STOP').exists():raise RuntimeError('Stage stopped')
    print(stage,'exit',p.returncode,'seconds',round(time.monotonic()-start,1),'peak B/C sampled ms',[round(x,2) for x in peaks])
    sys.exit(p.returncode)
finally:
    if p.poll() is None:p.kill()
    api('CloseHandle',w.BOOL,w.HANDLE)(job)

