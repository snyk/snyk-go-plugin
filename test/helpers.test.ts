import { test } from 'tap';
import * as path from 'path';
import { resolveStdlibVersion } from '../lib/helpers';
import { goVersion, fullGoVersion } from './go-version';

const targetFile = 'go.mod';

// When we find the toolchain version in the go.mod file
test('resolveStdlibVersion picks toolchain from go.mod', async (t) => {
  const projectDir = path.join(__dirname, 'fixtures', 'gomod-simple-toolchain');
  const version = await resolveStdlibVersion(projectDir, targetFile);
  t.equal(version, '1.24.2', 'extracts version from toolchain line');
});

// When we don't find the toolchain in the go.mod file, we fall back to the installed go version
test('resolveStdlibVersion picks go directive from go.mod', async (t) => {
  const projectDir = path.join(__dirname, 'fixtures', 'gomod-simple');
  const version = await resolveStdlibVersion(projectDir, targetFile);
  t.ok(version.startsWith('1.'), 'extracts version from go directive');
});

const goModWith = (directives: string) =>
  `module example.com/app\n\n${directives}\n`;

test('resolveStdlibVersion with useGoVersionFile', async (t) => {
  const opts = { useGoVersionFile: true };

  t.test('reads .go-version next to go.mod', async (t) => {
    const dir = t.testdir({
      'go.mod': goModWith('go 1.26.4'),
      '.go-version': '1.26.4\n',
    });
    t.equal(await resolveStdlibVersion(dir, targetFile, opts), '1.26.4');
  });

  t.test('accepts a go prefix and CRLF', async (t) => {
    const dir = t.testdir({
      'go.mod': goModWith('go 1.25'),
      '.go-version': 'go1.25.8\r\n',
    });
    t.equal(await resolveStdlibVersion(dir, targetFile, opts), '1.25.8');
  });

  t.test('walks up from a nested go.mod to root', async (t) => {
    const dir = t.testdir({
      '.go-version': '1.24.11',
      svc: { 'go.mod': goModWith('go 1.24.0') },
    });
    t.equal(
      await resolveStdlibVersion(dir, path.join('svc', 'go.mod'), opts),
      '1.24.11',
    );
  });

  t.test('nearest .go-version wins', async (t) => {
    const dir = t.testdir({
      '.go-version': '1.26.10',
      svc: { 'go.mod': goModWith('go 1.24.0'), '.go-version': '1.24.11' },
    });
    t.equal(
      await resolveStdlibVersion(dir, path.join('svc', 'go.mod'), opts),
      '1.24.11',
    );
  });

  t.test('does not read above root', async (t) => {
    const dir = t.testdir({
      '.go-version': '1.99.1',
      repo: { 'go.mod': goModWith('go 1.21') },
    });
    t.equal(
      await resolveStdlibVersion(path.join(dir, 'repo'), targetFile, opts),
      fullGoVersion,
    );
  });

  t.test('higher of .go-version and toolchain wins', async (t) => {
    const higherFile = t.testdir({
      'go.mod': goModWith('go 1.24\n\ntoolchain go1.24.2'),
      '.go-version': '1.24.13',
    });
    t.equal(
      await resolveStdlibVersion(higherFile, targetFile, opts),
      '1.24.13',
    );

    const higherToolchain = t.testdir({
      'go.mod': goModWith('go 1.24\n\ntoolchain go1.25.1'),
      '.go-version': '1.24.13',
    });
    t.equal(
      await resolveStdlibVersion(higherToolchain, targetFile, opts),
      '1.25.1',
    );
  });

  t.test('a full go directive above .go-version wins', async (t) => {
    const dir = t.testdir({
      'go.mod': goModWith('go 1.26.4'),
      '.go-version': '1.26.2',
    });
    t.equal(await resolveStdlibVersion(dir, targetFile, opts), '1.26.4');
  });

  t.test('ignores a .go-version without a full version', async (t) => {
    const dir = t.testdir({
      'go.mod': goModWith('go 1.21'),
      '.go-version': '1.21\n',
    });
    t.equal(await resolveStdlibVersion(dir, targetFile, opts), fullGoVersion);
  });
});

// Keep the go directive below any Go that CI runs, or GOTOOLCHAIN=auto
// switches toolchains and `go version` reports the directive instead.
test('resolveStdlibVersion ignores .go-version by default', async (t) => {
  const dir = t.testdir({
    'go.mod': goModWith('go 1.21'),
    '.go-version': '1.21.1',
  });
  t.equal(await resolveStdlibVersion(dir, targetFile), fullGoVersion);
});
