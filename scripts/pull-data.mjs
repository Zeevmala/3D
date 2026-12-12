// Fetch the built map data (the repo's `data` branch) into public/data for local development.
// Usage: npm run data:pull
import { execSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';

const target = 'public/data';
const origin = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
if (existsSync(target)) rmSync(target, { recursive: true, force: true });
execSync(`git clone --depth 1 --branch data "${origin}" ${target}`, { stdio: 'inherit' });
rmSync(`${target}/.git`, { recursive: true, force: true });
console.log(`Map data is in ${target}`);
