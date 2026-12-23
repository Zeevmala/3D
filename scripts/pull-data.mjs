// Fetch the built map data into public/data for local development.
// Usage: npm run data:pull                  the published data (the repo's `data` branch)
//        npm run data:pull -- <branch>      data staged on another branch, to try it before it is published
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

const target = 'public/data';
const branch = process.argv[2] ?? 'data';
const origin = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
if (existsSync(target)) rmSync(target, { recursive: true, force: true });
execFileSync('git', ['clone', '--depth', '1', '--branch', branch, origin, target], { stdio: 'inherit' });
rmSync(`${target}/.git`, { recursive: true, force: true });
console.log(`Map data from ${branch} is in ${target}`);
