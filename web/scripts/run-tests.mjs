#!/usr/bin/env node
/**
 * 前端单元测试运行器。
 *
 * 为什么不用 `node --test "src/**\/*.test.mjs"`：
 *   - Windows 下 Node 不展开 glob，会把 `src/**` 原样当路径传进去；
 *   - 各个 shell（cmd / PowerShell / bash）对引号和通配的处理也不一致。
 * 这里用 fs 主动递归收集，再逐个交给 `node --test`，跨平台行为一致。
 *
 * 用法：
 *   npm test           # 全部
 *   npm test -- auth   # 只跑路径含 "auth" 的用例
 */
import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const filter = process.argv.slice(2).find((arg) => !arg.startsWith('-')) ?? '';

async function collect(dir) {
  const found = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      // 跳过构建产物与依赖目录
      if (['node_modules', 'dist', 'coverage', '.vite'].includes(entry.name)) continue;
      found.push(...(await collect(full)));
    } else if (entry.name.endsWith('.test.mjs')) {
      found.push(full);
    }
  }
  return found;
}

const files = (await collect(join(root, 'src')))
  .filter((file) => !filter || file.includes(filter))
  .sort();

if (files.length === 0) {
  console.error(filter ? `没有匹配 "${filter}" 的测试文件` : '没有找到任何 .test.mjs');
  process.exit(1);
}

console.log(`运行 ${files.length} 个测试文件${filter ? `（过滤: ${filter}）` : ''}\n`);

/** 顺序执行：并行跑会争用 CPU，失败输出也会交织在一起 */
let failed = 0;
for (const file of files) {
  const name = relative(root, file).replace(/\\/g, '/');
  const code = await new Promise((resolve) => {
    const child = spawn(process.execPath, ['--test', file], {
      cwd: root,
      stdio: 'inherit',
    });
    child.on('exit', (value) => resolve(value ?? 1));
    child.on('error', () => resolve(1));
  });
  if (code !== 0) {
    failed += 1;
    console.error(`\n✖ ${name}`);
  }
}

console.log(
  `\n${failed === 0 ? '✅' : '❌'} ${files.length - failed}/${files.length} 个测试文件通过`,
);
process.exit(failed === 0 ? 0 : 1);
