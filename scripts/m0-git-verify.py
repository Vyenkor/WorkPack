"""Install and exercise the Windows M0 probe in disposable, isolated fixtures."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid

from m0_git_fixtures import MIB, make_fixture
from m0_git_measure import WorkingSet, directory_bytes


ROOT = Path(__file__).resolve().parents[1]
ARTIFACTS = ROOT / 'Agent' / 'Codex' / 'artifacts' / 'M0_Git'
SCRATCH = ROOT / '.workpack-test' / 'm0-git' / 'validation'


def digest(file):
    result = hashlib.sha256()
    with file.open('rb') as source:
        for chunk in iter(lambda: source.read(MIB), b''):
            result.update(chunk)
    return result.hexdigest()


def write_json(file, value):
    file.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


def clean_env():
    windows = Path(os.environ['SystemRoot'])
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith(('GIT_', 'ELECTRON_'))}
    env['PATH'] = os.pathsep.join(map(str, [windows / 'System32', windows]))
    require(shutil.which('git', path=env['PATH']) is None, 'Git is available on the isolated PATH')
    return env


def require(condition, message):
    if not condition:
        raise AssertionError(message)


class Probe:
    def __init__(self, executable, folder):
        self.executable = executable
        self.folder = folder
        self.env = clean_env()
        self.project_id = str(uuid.uuid4())
        self.output_id = str(uuid.uuid4())
        self.project = {'id': self.project_id, 'directory': '客户 项目'}
        self.repository = folder / self.project['directory'] / '.workpack' / 'outputs-repo'
        self.db_path = folder / 'm0-output-versions.sqlite'
        self.memory = WorkingSet()
        for directory in (folder / self.project['directory'], folder / '上传 样本', folder / '导出 文件'):
            directory.mkdir(parents=True)
        (folder / '.workpack-m0-fixture').write_text('workpack-m0-output-probe-v1', encoding='utf-8')
        write_json(folder / self.project['directory'] / '.workpack-project.json', {'id': self.project_id, 'version': 1})

    def invoke(self, action, *, env=None, fail=None, stop=None, measure=False, **values):
        root = self.folder
        for name in ('reply.json', 'reply.tmp', 'checkpoint.json'):
            (root / name).unlink(missing_ok=True)
        request = {'action': action, **values}
        if action != 'diagnostics':
            request.setdefault('project', self.project)
        if stop:
            request['stopAt'] = stop
        write_json(root / 'request.json', request)
        started = time.monotonic()
        peak_memory, peak_staging, peak_repo, peak_export = 0, 0, 0, 0
        killed = False
        log = root / 'probe.log'
        with log.open('wb') as output:
            process = subprocess.Popen([str(self.executable), f'--m0-workspace={root}'], env=env or self.env,
                                       stdout=output, stderr=subprocess.STDOUT, creationflags=subprocess.CREATE_NO_WINDOW)
            try:
                while process.poll() is None:
                    if measure:
                        peak_memory = max(peak_memory, self.memory.sample(process.pid))
                        peak_staging = max(peak_staging, directory_bytes(root / 'staging'))
                        peak_repo = max(peak_repo, directory_bytes(self.repository))
                        peak_export = max(peak_export, sum(directory_bytes(sub) for sub in (root / '导出 文件').glob('.workpack-export-*')))
                    checkpoint = root / 'checkpoint.json'
                    if stop and checkpoint.is_file():
                        try:
                            event = json.loads(checkpoint.read_text(encoding='utf-8'))
                        except json.JSONDecodeError:
                            time.sleep(0.025)
                            continue
                        require(event == {'phase': stop, 'pid': process.pid}, f'Unexpected checkpoint {event}')
                        process.kill()
                        process.wait(timeout=15)
                        killed = True
                        break
                    if time.monotonic() - started > 330:
                        raise TimeoutError(f'Probe timed out: {action}')
                    time.sleep(0.05 if measure else 0.025)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait(timeout=15)
        if stop:
            require(killed, f'Probe exited before {stop}: {log.read_text(encoding="utf-8", errors="replace")}')
            require(not (root / 'reply.json').exists(), 'Interrupted probe returned success')
            return
        reply_path = root / 'reply.json'
        require(reply_path.is_file(), f'No probe reply ({process.returncode}): {log.read_text(encoding="utf-8", errors="replace")}')
        reply = json.loads(reply_path.read_text(encoding='utf-8'))
        if fail:
            require(process.returncode == 1 and not reply['ok'] and fail in reply['error'], f'Expected {fail}: {reply}')
        else:
            require(process.returncode == 0 and reply['ok'], f'Probe failed ({process.returncode}): {reply}')
        if measure:
            reply.update(peakTreeWorkingSetBytes=peak_memory, peakStagingBytes=peak_staging,
                         peakRepositoryBytes=peak_repo, peakExportTemporaryBytes=peak_export)
        return reply

    def save(self, source, operation_id=None, **options):
        return self.invoke('save', source=str(source.relative_to(self.folder)),
                           operationId=operation_id or str(uuid.uuid4()), outputId=self.output_id, **options)

    def export(self, version, label, **options):
        destination = self.folder / '导出 文件' / label
        reply = self.invoke('export', target=str(destination.relative_to(self.folder)),
                            outputId=self.output_id, version=version, **options)
        return destination, reply

    def fixture(self, kind, label, size=4096, seed=1):
        extension = 'pdf' if kind == 'scan' else kind
        target = self.folder / '上传 样本' / f'{label}.{extension}'
        make_fixture(target, kind, size, seed)
        return target

    def pending(self, operation_id):
        with sqlite3.connect(f'{self.db_path.as_uri()}?mode=ro', uri=True) as connection:
            item = connection.execute('SELECT prepared, receipt FROM operations WHERE id = ?', (operation_id,)).fetchone()
        return tuple(json.loads(value) if value else None for value in item)

    def git(self, executable, *args):
        return subprocess.check_output([str(executable), f'--git-dir={self.repository}', *args],
                                       env=self.env, cwd=self.folder, text=True).strip()


def assert_installation_paths(executable, diagnostic):
    resources = (executable.parent / 'resources').resolve()
    runtime = resources / 'mingit'
    require(Path(diagnostic['resourcesPath']).resolve() == resources, 'Wrong packaged resources directory')
    require(Path(diagnostic['executable']).resolve() == runtime / 'cmd' / 'git.exe', 'A non-bundled Git executable was selected')
    require(Path(diagnostic['execPath']).resolve().is_relative_to(runtime), 'Git helpers escaped the bundled runtime')
    require(diagnostic['version'] == 'git version 2.56.1.windows.2', f'Unrecognized MinGit version: {diagnostic}')
    require((runtime / 'LICENSE.txt').is_file(), 'MinGit license was not packaged')


def test_isolation(probe, diagnostic, system_git):
    if not system_git:
        return {'status': 'not-run', 'reason': 'No independent system Git on this machine'}
    base_env = probe.env.copy()
    config = probe.folder / 'existing-user.gitconfig'
    config.write_text('[user]\n\tname = External User\n\temail = external@example.invalid\n[core]\n\tautocrlf = true\n', encoding='utf-8')
    base_env['GIT_CONFIG_GLOBAL'] = str(config)
    base_env['GIT_CONFIG_NOSYSTEM'] = '1'
    external = probe.folder / probe.project['directory']
    subprocess.run([system_git, '-C', str(external), 'init', '-q'], check=True, env=base_env)
    external_repo = external / '.git'
    subprocess.run([system_git, '-C', str(external), 'commit', '--allow-empty', '-m', 'External project'], check=True, env=base_env,
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    before = {file.relative_to(external_repo): digest(file) for file in external_repo.rglob('*') if file.is_file()}
    config_hash = digest(config)
    system_version = subprocess.check_output([system_git, '--version'], text=True, env=base_env).strip()
    require(system_version != diagnostic['version'], 'The coexistence fixture needs a different system Git version')
    env = {**base_env, 'PATH': str(Path(system_git).parent) + os.pathsep + base_env['PATH'],
           'GIT_EXEC_PATH': str(probe.folder / 'external helpers'), 'GIT_DIR': str(external_repo),
           'GIT_WORK_TREE': str(external), 'GIT_INDEX_FILE': str(probe.folder / 'external-index'),
           'GIT_CONFIG_COUNT': '1', 'GIT_CONFIG_KEY_0': 'core.repositoryFormatVersion', 'GIT_CONFIG_VALUE_0': '99'}
    require(Path(shutil.which('git', path=env['PATH'])).resolve() == Path(system_git).resolve(), 'The system Git is not first on PATH')
    coexist = probe.invoke('diagnostics', env=env)['result']
    assert_installation_paths(probe.executable, coexist)
    source = probe.fixture('docx', '系统 Git 共存')
    result = probe.save(source, env=env)['result']
    exported, _ = probe.export(result['version'], '共存 导出.docx', env=env)
    require(digest(source) == digest(exported), 'Coexistence output was changed')
    after = {file.relative_to(external_repo): digest(file) for file in external_repo.rglob('*') if file.is_file()}
    require(after == before and digest(config) == config_hash, 'External Git repository or configuration changed')
    require(not (probe.folder / 'external-index').exists(), 'An inherited Git index was modified')
    return {'status': 'passed', 'systemVersion': system_version, 'resolvedVersion': coexist['version'], 'externalRepositoryUnchanged': True}


def test_versions_and_recovery(executable, root, system_git):
    probe = Probe(executable, root)
    git = probe.invoke('diagnostics')['result']
    assert_installation_paths(executable, git)
    first = probe.fixture('docx', '签收单 第一版', seed=1)
    second = probe.fixture('pdf', '签收单 第二版', seed=2)
    a, b = probe.save(first)['result'], probe.save(second)['result']
    require([(a['version'], a['format']), (b['version'], b['format'])] == [(1, 'docx'), (2, 'pdf')], 'Incorrect version or format')
    v1, _ = probe.export(1, '签收单 V1.docx')
    v2, _ = probe.export(2, '签收单 V2.pdf')
    require(digest(v1) == digest(first) and digest(v2) == digest(second), 'Export does not match uploaded bytes')
    probe.export(2, v1.name, fail='EEXIST')
    require(digest(v1) == digest(first), 'Export overwrote an existing file')

    for version, phase in enumerate(('before-publish', 'after-publish', 'after-record'), 3):
        operation = str(uuid.uuid4())
        probe.save(second, operation, stop=phase)
        prepared, receipt = probe.pending(operation)
        require(bool(receipt) == (phase == 'after-record'), 'Unexpected SQLite receipt at interruption')
        expected = prepared['previous'] if phase == 'before-publish' else prepared['commit']
        require(probe.git(git['executable'], 'rev-parse', 'refs/heads/main') == expected, 'Unexpected Git reference at interruption')
        if phase == 'after-publish':
            (root / 'staging' / f'{operation}.ready').unlink()
        state = probe.invoke('recover')['result']
        require(state['current'] == [{'outputId': probe.output_id, 'version': version}] and not state['pending'], 'Recovery did not update the current version')
        repeated = probe.save(second, operation)['result']
        require(repeated['version'] == version and repeated['commit'] == prepared['commit'] and len(state['versions']) == version, 'Retry created a duplicate version')
        require(not (root / 'staging' / f'{operation}.ready').exists(), 'Recovered staging failed to clean up')

    missing_stage = str(uuid.uuid4())
    probe.save(second, missing_stage, stop='before-publish')
    (root / 'staging' / f'{missing_stage}.ready').unlink()
    probe.invoke('recover', fail='重新选择原始文件')
    probe.save(first, missing_stage, fail='与原始文件不一致')
    require(probe.save(second, missing_stage)['result']['version'] == 6, 'Source reselection did not resume the pending save')

    diverged = str(uuid.uuid4())
    probe.save(second, diverged, stop='before-publish')
    prepared, _ = probe.pending(diverged)
    probe.git(git['executable'], 'update-ref', 'refs/heads/main', a['commit'], prepared['previous'])
    probe.invoke('recover', fail='引用已变化')
    require((root / 'staging' / f'{diverged}.ready').exists(), 'Divergence discarded staging')
    previous_export, _ = probe.export(1, '待恢复期间导出 V1.docx')
    require(digest(previous_export) == digest(first), 'Pending recovery blocked healthy history')
    probe.git(git['executable'], 'update-ref', 'refs/heads/main', prepared['previous'], a['commit'])
    require(len(probe.invoke('recover')['result']['versions']) == 7, 'Recovery failed after the correct reference was restored')

    corrupt = str(uuid.uuid4())
    unique_source = probe.fixture('pdf', '校验故障 独立样本', seed=3)
    probe.save(unique_source, corrupt, stop='after-publish')
    prepared, _ = probe.pending(corrupt)
    relative = f"outputs/{probe.output_id}/8/content"
    blob = probe.git(git['executable'], 'rev-parse', f"{prepared['commit']}:{relative}")
    object_file = probe.repository / 'objects' / blob[:2] / blob[2:]
    hidden_object = root / 'hidden-blob'
    object_file.rename(hidden_object)
    try:
        probe.invoke('recover', fail='Git 命令失败')
        require((root / 'staging' / f'{corrupt}.ready').exists() and probe.pending(corrupt)[1] is None, 'Corruption discarded recovery data or recorded success')
    finally:
        hidden_object.rename(object_file)
    require(len(probe.invoke('recover')['result']['versions']) == 8, 'Restored object did not recover')

    def pair(operation_ids):
        sources = [first, second]
        inputs = [{'operationId': operation, 'source': str(source.relative_to(root))}
                  for operation, source in zip(operation_ids, sources)]
        return probe.invoke('save-pair', inputs=inputs, outputId=probe.output_id)['result']

    parallel = pair([str(uuid.uuid4()), str(uuid.uuid4())])
    require([item['version'] for item in parallel] == [9, 10], 'Same-project saves did not serialize')
    duplicate = str(uuid.uuid4())
    repeated = pair([duplicate, duplicate])
    require(repeated[0] == repeated[1] and repeated[0]['version'] == 11, 'Concurrent retries did not return one version')

    missing_repository = str(uuid.uuid4())
    offline_repository = probe.repository.with_name('outputs-repo-offline')
    probe.repository.rename(offline_repository)
    try:
        probe.save(second, missing_repository, fail='受管 Git 仓库缺失')
        require(not probe.repository.exists(), 'A missing repository was silently recreated')
        require(probe.pending(missing_repository) == (None, None), 'A version was prepared or recorded while the repository was missing')
    finally:
        offline_repository.rename(probe.repository)
    restored = probe.save(second, missing_repository)['result']
    require(restored['version'] == 12, 'Restoring the original repository did not preserve the next version')
    historical, _ = probe.export(1, '恢复原仓库后导出 V1.docx')
    require(digest(historical) == digest(first), 'The original history changed after repository recovery')

    stale_reference = str(uuid.uuid4())
    probe.git(git['executable'], 'update-ref', 'refs/heads/main', repeated[0]['commit'], restored['commit'])
    try:
        probe.save(second, stale_reference, fail='引用已变化')
        require(probe.pending(stale_reference) == (None, None), 'A version was prepared or recorded on stale Git history')
        require(probe.git(git['executable'], 'rev-parse', 'refs/heads/main') == repeated[0]['commit'], 'A blocked save published an unrelated history')
    finally:
        probe.git(git['executable'], 'update-ref', 'refs/heads/main', restored['commit'], repeated[0]['commit'])
    require(probe.save(second, stale_reference)['result']['version'] == 13, 'Restoring the registered Git reference did not allow retry')

    coexist = test_isolation(probe, git, system_git)
    bundled_git = Path(git['executable'])
    temporary_name = bundled_git.with_suffix('.m0-withheld')
    bundled_git.rename(temporary_name)
    try:
        env = probe.env.copy()
        if system_git:
            env['PATH'] = str(Path(system_git).parent) + os.pathsep + env['PATH']
        probe.invoke('diagnostics', env=env, fail='修复 WorkPack 安装')
    finally:
        temporary_name.rename(bundled_git)
    return {'bundled': git, 'coexistence': coexist, 'isolatedPath': True,
            'checks': ['Chinese/spaced paths', 'DOCX to PDF history and SHA-256', 'exclusive export',
                       'before-publish, after-publish, and after-record interruption', 'reselection', 'reference divergence',
                       'missing Git object', 'same-project serialization and concurrent retry',
                       'missing original repository', 'stale registered Git reference', 'missing packaged Git']}


def benchmark(executable, root, quick):
    matrix = [(kind, size, 1) for kind in ('docx', 'xlsx', 'pdf', 'scan') for size in (25, 100, 250)]
    matrix[-1] = ('scan', 250, 5)
    if quick:
        matrix = [('scan', 1, 2)]
    results = []
    for kind, size, count in matrix:
        with tempfile.TemporaryDirectory(prefix=f'{kind}-{size}-', dir=root) as directory:
            probe = Probe(executable, Path(directory))
            for version in range(1, count + 1):
                source = probe.fixture(kind, f'容量 样本 {version}', size * MIB, seed=100 + version)
                before = directory_bytes(probe.repository)
                saved = probe.save(source, measure=True)
                target, exported = probe.export(version, f'导出 版本{version}{source.suffix}', measure=True)
                require(saved['result']['version'] == version and digest(target) == digest(source), 'Capacity sample differs after export')
                measured = {key: value for key, value in saved.items() if key not in ('ok', 'result')}
                export_metrics = {key: value for key, value in exported.items() if key not in ('ok', 'result')}
                result = {'format': kind, 'targetMiB': size, 'version': version, 'fileBytes': source.stat().st_size,
                          'save': measured, 'export': export_metrics, 'repositoryGrowthBytes': directory_bytes(probe.repository) - before,
                          'repositoryBytes': directory_bytes(probe.repository)}
                results.append(result)
                print(f'{kind:4s} {size:3d} MiB v{version}: save {saved["elapsedMs"] / 1000:.2f}s, export {exported["elapsedMs"] / 1000:.2f}s', flush=True)
                target.unlink()
                source.unlink()
    return results


def run_installer(installer, directory):
    require(not directory.exists(), 'Test installation directory must be new')
    # NSIS treats the remainder after /D= as the installation path, including spaces.
    command = subprocess.list2cmdline([str(installer), '/S', '/currentuser']) + f' /D={directory}'
    subprocess.run(command, check=True, timeout=180, creationflags=subprocess.CREATE_NO_WINDOW)
    executable = directory / 'WorkPack M0 Git.exe'
    require(executable.is_file(), 'NSIS did not install the probe executable')
    return executable


def uninstall(directory):
    uninstaller = directory / 'Uninstall WorkPack M0 Git.exe'
    if uninstaller.is_file():
        subprocess.run([str(uninstaller), '/S', '/currentuser'], check=True, timeout=90, creationflags=subprocess.CREATE_NO_WINDOW)
        deadline = time.monotonic() + 90
        while directory.exists() and time.monotonic() < deadline:
            time.sleep(0.1)
        require(not directory.exists(), 'M0 uninstaller did not finish')


def require_isolated_install():
    import winreg

    entries = r'Software\Microsoft\Windows\CurrentVersion\Uninstall'
    for hive in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            try:
                folder = winreg.OpenKey(hive, entries, 0, winreg.KEY_READ | view)
            except FileNotFoundError:
                continue
            with folder:
                for index in range(winreg.QueryInfoKey(folder)[0]):
                    try:
                        with winreg.OpenKey(folder, winreg.EnumKey(folder, index)) as entry:
                            name, _ = winreg.QueryValueEx(entry, 'DisplayName')
                    except FileNotFoundError:
                        continue
                    require(not str(name).startswith('WorkPack M0 Git'), 'An M0 probe is already installed. Run the verifier in a disposable Windows environment.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--delivery', type=Path, default=ARTIFACTS, help='Directory containing setup EXE and build.json')
    parser.add_argument('--scratch', type=Path, default=SCRATCH, help='Parent for disposable installation and fixtures')
    parser.add_argument('--quick', action='store_true', help='Run functional checks and a small benchmark instead of the full matrix')
    parser.add_argument('--require-no-system-git', action='store_true', help='Fail if a system Git executable is on PATH before isolation')
    args = parser.parse_args()
    require(sys.platform == 'win32', 'The M0 installer verifier requires Windows')
    require_isolated_install()
    delivery = args.delivery.resolve()
    build = json.loads((delivery / 'build.json').read_text(encoding='utf-8'))
    require(Path(build['installer']).name == build['installer'], 'Setup must be inside the delivery directory')
    installer = delivery / build['installer']
    require(digest(installer) == build['installerSha256'], 'Setup checksum differs from build evidence')
    system_git = shutil.which('git')
    if args.require_no_system_git:
        require(not system_git, 'An external Git is present on the original PATH')
    args.scratch.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='验收 Git ', dir=args.scratch.resolve()) as directory:
        root = Path(directory)
        installed = root / '安装 路径' / 'WorkPack M0 Git'
        try:
            executable = run_installer(installer, installed)
            checks = test_versions_and_recovery(executable, root / '功能 测试', system_git)
            print('Packaged Git, version history, crash recovery, and isolation checks passed.', flush=True)
            metrics = benchmark(executable, root, args.quick)
        finally:
            uninstall(installed)
    evidence = {'windows': sys.getwindowsversion().build, 'mode': 'quick' if args.quick else 'full', 'nsisInstallAndUninstall': True,
                'systemGitAvailableOnOriginalPath': bool(system_git), 'build': build, 'functional': checks, 'benchmarks': metrics}
    write_json(delivery / ('verification-quick.json' if args.quick else 'verification.json'), evidence)
    print('M0 verification passed.', flush=True)


if __name__ == '__main__':
    main()
