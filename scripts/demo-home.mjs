import path from 'node:path'

/**
 * Every variable `os.homedir()` may read, pointed at one directory.
 *
 * `HOME` alone is not enough: on Windows Node reads `USERPROFILE` (and libuv falls
 * back to `HOMEDRIVE` + `HOMEPATH`), so a server started with only a scratch `HOME`
 * still resolves `~` to the real profile — its `.ssh/config`, its folders.
 */
export function homeEnv(dir) {
  const abs = path.resolve(dir)
  const { root } = path.win32.parse(abs)
  return {
    HOME: abs,
    USERPROFILE: abs,
    HOMEDRIVE: root ? root.replace(/[\\/]+$/, '') : '',
    HOMEPATH: root ? abs.slice(root.length - 1) : abs,
  }
}
