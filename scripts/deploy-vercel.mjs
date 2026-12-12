import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const ROOT = process.cwd();
const prd = readFileSync('C:/Users/NILANJANA DAHARE/AppData/Local/Temp/opencode/prd.txt', 'utf8');
const token = /vcp_[A-Za-z0-9]+/.exec(prd)?.[0];
if (!token) throw new Error('no Vercel token');

const TEAM = 'team_KkqUxn4WTO4wS9OD6Nt9QiOH';
const PROJECT = 'travelbytrain';
const api = (path, query = '') =>
  `https://api.vercel.com${path}?teamId=${TEAM}${query}`;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

async function call(method, path, body, query) {
  const response = await fetch(api(path, query), {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 500)}`);
  }
  return json;
}

/* Env values come from .env.local so the local demo and production agree. */
const env = {};
for (const line of readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, '');
}

const ENV_KEYS = [
  'DATABASE_URL',
  'GROQ_API_KEY',
  'GROQ_STT_MODEL',
  'GROQ_TTS_MODEL',
  'GROQ_TTS_VOICE',
  'GROQ_NLU_MODEL',
  'SPEECH_FORCE_GROQ_FAILURE',
];

const project = await call('POST', '/v9/projects', {
  name: PROJECT,
  framework: 'nextjs',
}).catch(async (error) => {
  if (!String(error.message).includes('409')) throw error;
  console.log('project already exists, reusing it');
  return call('GET', `/v9/projects/${PROJECT}`);
});
console.log('project', project.id, project.name);

for (const key of ENV_KEYS) {
  if (!env[key]) {
    console.log(`skip ${key} (not set locally)`);
    continue;
  }
  await call(
    'POST',
    `/v10/projects/${project.id}/env`,
    {
      key,
      value: env[key],
      type: 'encrypted',
      target: ['production', 'preview', 'development'],
    },
    '&upsert=true'
  );
  console.log(`env ${key} set`);
}

/* Collect the same source tree that was pushed to GitHub. */
const INCLUDE_FILES = [
  '.gitignore',
  '.env.example',
  'next.config.mjs',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'README.md',
  'eval-results.json',
  'eval-results.md',
];
const INCLUDE_DIRS = ['app', 'components', 'lib', 'scripts'];
const SKIP = new Set(['scripts/check-groq.mjs']);

const files = [];
const add = (absolute) => {
  const rel = relative(ROOT, absolute).split(sep).join('/');
  if (SKIP.has(rel) || rel.endsWith('.tsbuildinfo')) return;
  files.push({ file: rel, data: readFileSync(absolute).toString('base64'), encoding: 'base64' });
};
for (const name of INCLUDE_FILES) add(join(ROOT, name));
const walk = (dir) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else add(full);
  }
};
for (const dir of INCLUDE_DIRS) walk(join(ROOT, dir));

console.log(`uploading ${files.length} files`);

const deployment = await call('POST', '/v13/deployments', {
  name: PROJECT,
  project: project.id,
  target: 'production',
  files,
  projectSettings: { framework: 'nextjs' },
}, '&forceNew=1&skipAutoDetectionConfirmation=1');

console.log('deployment', deployment.id, 'https://' + deployment.url);

let state = deployment.readyState;
const deadline = Date.now() + 15 * 60 * 1000;
while (state !== 'READY' && state !== 'ERROR' && state !== 'CANCELED' && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const current = await call('GET', `/v13/deployments/${deployment.id}`);
  state = current.readyState;
  process.stdout.write(`\rstate ${state}   `);
}
console.log('');
const final = await call('GET', `/v13/deployments/${deployment.id}`);
console.log('state', final.readyState);
console.log('url', 'https://' + final.url);
console.log('aliases', (final.alias ?? []).join(', '));
if (final.readyState !== 'READY') {
  console.log('error:', final.errorMessage ?? 'unknown');
  process.exit(1);
}
