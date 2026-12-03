import { constants, copyFileSync, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs'
import { dirname, join, parse, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ProjectError } from '../projects/store'

function invalidWorkspace() {
  return new ProjectError('WORKSPACE_INVALID', '工作目录已移动，或路径包含不支持的文件名或链接。', 409)
}

export function requireWorkspaceRoot(root: string) {
  try {
    const resolved = realpathSync.native(root)
    if (relative(root, resolved) || !lstatSync(root).isDirectory()) throw invalidWorkspace()
    const base = parse(root).root
    let current = base
    for (const segment of relative(base, root).split(/[\\/]/).filter(Boolean)) {
      current = join(current, segment)
      if (lstatSync(current).isSymbolicLink()) throw invalidWorkspace()
    }
    return resolved
  } catch {
    throw invalidWorkspace()
  }
}

export function requireWorkspacePath(root: string, virtualPath: string) {
  if (!virtualPath.startsWith('/') || virtualPath.startsWith('//')) throw invalidWorkspace()
  const segments = virtualPath.slice(1).replace(/\/$/, '').split('/').filter(Boolean)
  let current = requireWorkspaceRoot(root)
  for (const segment of segments) {
    if (/^[.]{1,2}$|[. ]$|[\\:*?"<>|\x00-\x1f]/.test(segment) ||
      /^(?:\.env(?:\.|$)|\.git$|node_modules$|(?:aux|nul|con|prn|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$))/i.test(segment)) {
      throw invalidWorkspace()
    }
    current = join(current, segment)
    const stat = lstatSync(current, { throwIfNoEntry: false })
    if (stat && (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1))) throw invalidWorkspace()
  }
  return current
}

const templateFiles = ['package.json', 'package-lock.json', 'index.html', 'app.mjs', 'server.mjs',
  'app.test.mjs', 'src/main.jsx', 'src/styles.css']
const template = fileURLToPath(new URL('../../../templates/fullstack/', import.meta.url))

export function requireEditablePath(path: string) {
  if (/^\/(?:package(?:-lock)?\.json|server\.mjs)$/i.test(path)) {
    throw new ProjectError('WORKSPACE_INVALID', '模板的依赖、命令脚本和预览入口由工作台维护。', 409)
  }
}

export function copyWorkspaceTemplate(root: string, assertApproved: () => void) {
  assertApproved()
  if (readdirSync(requireWorkspaceRoot(root)).length) {
    throw new ProjectError('DIRECTORY_NOT_EMPTY', '工作目录已有内容，无法写入模板。', 409)
  }
  for (const file of templateFiles) {
    const destination = requireWorkspacePath(root, '/' + file)
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(join(template, file), destination, constants.COPYFILE_EXCL)
  }
}
