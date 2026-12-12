import type { Skill } from '@earendil-works/pi-coding-agent';
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix, relative } from 'node:path';
import { loadPi } from '../agent/pi';
import { helperSession } from './helper';
import { writeRemoteFile } from './operations';
import { shellQuote, type RemoteTarget } from './transport';

interface RemoteContextInput {
  target: RemoteTarget;
  remoteDir: string;
  home?: string;
}

export interface RemoteResources {
  skills: Skill[];
  agentsFiles: { path: string; content: string }[];
}

const START = 'UNI_CONTEXT_V1';
const END = 'UNI_CONTEXT_END';

// 沿用已发布的 helper，只取技能声明与项目说明；技能正文及其附件留在远端。
function contextScript({ remoteDir, home }: RemoteContextInput) {
  const ancestors: string[] = [];
  for (let path = posix.resolve('/', remoteDir); ; path = posix.dirname(path)) {
    ancestors.unshift(path);
    if (path === '/') break;
  }
  return `# Uni · 刷新远端技能声明与项目说明
set -eo pipefail
shopt -s nullglob
export LC_ALL=C
project=${shellQuote(remoteDir)}
home=${home ? shellQuote(home) : '"$HOME"'}
printf '\\0${START}\\0'
header() {
  local file="$1"
  [[ -f "$file" && ! -L "$file" ]] || return 0
  printf 'skill\\0%s\\0' "$file"
  awk 'NR==1 { sub(/^\\357\\273\\277/, "") }
       { sub(/\\r$/, ""); size+=length($0)+1; if(size>1048576) exit 1 }
       NR==1 && $0!="---" {exit}
       {header=header $0 "\\n"}
       NR>1 && $0=="---" {printf "%s", header; exit}' "$file" | base64 | tr -d '\\n'
  printf '\\0'
}
skills() {
  local path="$1" child
  [[ -d "$path" && ! -L "$path" ]] || return 0
  if [[ -f "$path/SKILL.md" ]]; then
    header "$path/SKILL.md"
    return
  fi
  for child in "$path"/*; do
    if [[ -d "$child" && "$child" != */node_modules ]]; then
      skills "$child" nested
    elif [[ "$2" == root && "$child" == *.md ]]; then
      header "$child"
    fi
  done
}
for dir in "$project/.agents/skills" "$project/.dela/skills" "$home/.dela/skills" "$home/.agents/skills"; do
  skills "$dir" root
done
for dir in ${ancestors.map((path) => shellQuote(path === '/' ? '' : path)).join(' ')}; do
  for name in AGENTS.override.md AGENTS.md AGENTS.MD CLAUDE.md CLAUDE.MD; do
    file="$dir/$name"
    if [[ -f "$file" && ! -L "$file" ]]; then
      printf 'agents\\0%s\\0' "$file"
      base64 < "$file" | tr -d '\\n'
      printf '\\0'
      break
    fi
  done
done
printf '${END}\\0'
`;
}

export function remoteResourceContext(input: RemoteContextInput): () => Promise<RemoteResources> {
  const script = contextScript(input);
  return async () => {
    const chunks: Buffer[] = [];
    let received = 0;
    const limit = 8 * 1024 * 1024;
    const controller = new AbortController();
    const result = await helperSession(input.target).exec(script, {
      cwd: input.remoteDir,
      timeoutMs: 30_000,
      signal: controller.signal,
      onData: (chunk) => {
        received += chunk.length;
        if (received > limit) controller.abort();
        else chunks.push(chunk);
      },
    });
    if (received > limit) throw new Error('远端技能声明或项目说明过大，请精简后重试。');
    const records = Buffer.concat(chunks).toString('utf8').split('\0');
    const start = records.indexOf(START);
    if (
      result.code !== 0 ||
      result.lost ||
      start < 0 ||
      records.at(-2) !== END ||
      (records.length - start - 3) % 3 !== 0
    )
      throw new Error('无法更新远端项目说明与技能，请检查连接和目录权限后重试。');
    const pi = await loadPi();
    const skills = new Map<string, Skill>();
    const agentsFiles: { path: string; content: string }[] = [];
    for (let i = start + 1; i < records.length - 2; i += 3) {
      const path = records[i + 1]!;
      if (!posix.isAbsolute(path) || (records[i] !== 'skill' && records[i] !== 'agents'))
        throw new Error('远端项目说明与技能返回格式异常，请检查远端终端配置。');
      const content = Buffer.from(records[i + 2]!, 'base64')
        .toString('utf8')
        .replace(/^\uFEFF/, '');
      if (records[i] === 'agents') {
        agentsFiles.push({ path, content });
        continue;
      }
      if (!content.endsWith('---\n')) continue;
      try {
        const { frontmatter } = pi.parseFrontmatter<Record<string, unknown>>(content);
        if (typeof frontmatter.description !== 'string' || !frontmatter.description.trim())
          continue;
        const baseDir = posix.dirname(path);
        const name =
          typeof frontmatter.name === 'string' && frontmatter.name.trim()
            ? frontmatter.name.trim()
            : posix.basename(baseDir);
        if (skills.has(name)) continue;
        skills.set(name, {
          name,
          description: frontmatter.description,
          filePath: path,
          baseDir,
          disableModelInvocation: frontmatter['disable-model-invocation'] === true,
          sourceInfo: {
            path,
            source: 'remote',
            scope: path.startsWith(input.remoteDir.replace(/\/+$/, '') + '/') ? 'project' : 'user',
            origin: 'top-level',
            baseDir,
          },
        });
      } catch {
        console.warn('[remotes] 无法解析技能文件头：' + path);
      }
    }
    return { skills: [...skills.values()], agentsFiles };
  };
}
/** 本地技能目录里的文件（相对目录）：软链接不跟随，避免把仓库外的东西一起带走。 */
function skillFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/**
 * 把本地技能目录上传到远端项目的 `.dela/skills/<名字>/`（含附属文件，随仓库进 git）。
 * 目标已存在且 overwrite=false 时抛「远端已存在：…」，由调用方先问用户；
 * 技能里的脚本在远端执行，用远端自己的 Node/Python。
 */
export async function uploadSkillToRemote(input: {
  target: RemoteTarget;
  skillDir: string;
  name: string;
  remoteDir: string;
  overwrite: boolean;
}): Promise<{ path: string; files: number }> {
  const destination = `${input.remoteDir}/.dela/skills/${input.name}`;
  if (!input.overwrite && (await helperSession(input.target).stat([destination]))[0]?.exists)
    throw new Error(`远端已存在：${destination}`);

  const files = skillFiles(input.skillDir);
  for (const file of files) {
    await writeRemoteFile(
      input.target,
      `${destination}/${file.replace(/\\/g, '/')}`,
      readFileSync(join(input.skillDir, file)),
    );
  }
  return { path: destination, files: files.length };
}
