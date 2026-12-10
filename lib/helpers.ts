import * as fs from 'fs';
import * as path from 'path';
import * as subProcess from './sub-process';
import debugLib = require('debug');
const debug = debugLib('snyk-go-plugin');

export interface ResolveStdlibVersionOptions {
  /**
   * Temporary: read the build's Go version from a `.go-version` file
   * (nearest to go.mod, without leaving `root`). Gated for a gradual
   * rollout; remove once it is on for every caller.
   */
  useGoVersionFile?: boolean;
}

/**
 * Determine the Go tool-chain version (e.g. "1.22.2") to be used
 * as a surrogate version for standard-library packages.
 *
 * 1. Looks for a `toolchain goX.Y.Z` directive in `go.mod`.
 * 2. With `useGoVersionFile`, also reads a `.go-version` file and a full
 *    `go X.Y.Z` directive, and takes the highest of the three: the build
 *    cannot use a Go older than the `go` directive.
 * 3. Falls back to the `go version` output when neither gives a version.
 *
 * Returns the version **without** the leading `go` prefix or
 * the string `unknown` when the version cannot be resolved.
 */
export async function resolveStdlibVersion(
  root: string,
  targetFile: string,
  options: ResolveStdlibVersionOptions = {},
): Promise<string> {
  const goModPath = path.resolve(root, targetFile);

  // 1) Try to read from go.mod the toolchain version e.g.`toolchain goX.Y.Z`
  let toolchainVersion: string | undefined;
  let goDirectiveVersion: string | undefined;
  try {
    const goModContent = fs.readFileSync(goModPath, 'utf8');
    const toolChainMatch = /^\s*toolchain\s+go(\d+\.\d+\.\d+)/m.exec(
      goModContent,
    );
    if (toolChainMatch) {
      debug('Found toolchain in go.mod', { toolChainMatch });
      toolchainVersion = toolChainMatch[1]; // already without the "go" prefix
    }
    goDirectiveVersion = /^\s*go\s+(\d+\.\d+\.\d+)\s*$/m.exec(
      goModContent,
    )?.[1];
  } catch {
    // ignore, fall back to 3)
    debug('Failed to read toolchain from go.mod', { goModPath });
  }

  // 2) Optionally read the version pinned in `.go-version`
  const goVersionFileVersion = options.useGoVersionFile
    ? readGoVersionFile(path.resolve(root), path.dirname(goModPath))
    : undefined;

  const pinned = goVersionFileVersion
    ? maxGoVersion(
        maxGoVersion(toolchainVersion, goVersionFileVersion),
        goDirectiveVersion,
      )
    : toolchainVersion;
  if (pinned) {
    return pinned;
  }

  // 3) Try to read from the `go version` command output
  const output = await subProcess.execute('go', ['version'], { cwd: root });
  const versionMatch = /\d+\.\d+(\.\d+)?/.exec(output)![0];
  if (versionMatch) {
    debug('Found go version', { versionMatch });
    return versionMatch; // already without the "go" prefix
  }

  return 'unknown';
}

const GO_VERSION_FILE = '.go-version';

/**
 * Find the `.go-version` file nearest to `startDir`, walking up no further
 * than `root`, and return its `X.Y.Z` version. A file that does not hold a
 * full `X.Y.Z` version stops the search and is ignored.
 */
function readGoVersionFile(root: string, startDir: string): string | undefined {
  if (!isInside(root, startDir)) {
    return undefined;
  }
  let dir = startDir;
  for (;;) {
    const candidate = path.join(dir, GO_VERSION_FILE);
    let content: string | undefined;
    try {
      content = fs.readFileSync(candidate, 'utf8');
    } catch {
      // not here, keep walking up
    }
    if (content !== undefined) {
      const match = /^\s*(?:go)?(\d+\.\d+\.\d+)\s*$/.exec(
        content.split(/\r?\n/)[0],
      );
      debug('Found .go-version', { candidate, match: match?.[1] });
      return match?.[1];
    }

    const parent = path.dirname(dir);
    if (dir === root || parent === dir || !isInside(root, parent)) {
      return undefined;
    }
    dir = parent;
  }
}

function isInside(root: string, dir: string): boolean {
  const rel = path.relative(root, dir);
  return (
    rel === '' ||
    (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel))
  );
}

function maxGoVersion(
  a: string | undefined,
  b: string | undefined,
): string | undefined {
  if (!a || !b) {
    return a || b;
  }
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) {
      return pa[i] > pb[i] ? a : b;
    }
  }
  return a;
}

// Better error message than JSON.parse
export function jsonParse<T = any>(s: string): T {
  try {
    return JSON.parse(s);
  } catch (e: any) {
    e.message = e.message + ', original string: "' + s + '"';
    throw e;
  }
}

export function pathToPosix(fpath: string): string {
  const parts = fpath.split(path.sep);
  return parts.join(path.posix.sep);
}
