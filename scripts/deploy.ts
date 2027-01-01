import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { resolveCronTrigger } from './cron-trigger';

// Product name is OnPush; production uses Worker/D1 name `onpush`.
export const DEFAULT_PROJECT_NAME = 'onpush';

export const resolveProjectName = (value: string | undefined): string => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? DEFAULT_PROJECT_NAME : trimmed;
};

const dbName = process.env.D1_DATABASE_NAME || 'onpush';
const projectName = resolveProjectName(process.env.PROJECT_NAME);
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID || '0a3ca4bc9d23a793826b69bcce206ad8';
const wranglerConfigPath = path.resolve('wrangler.jsonc');

type WranglerConfig = {
  name: string;
  account_id?: string;
  d1_databases: Array<{
    binding: string;
    database_name: string;
    database_id: string;
    migrations_dir?: string;
  }>;
  services?: Array<{
    binding: string;
    service: string;
  }>;
  triggers?: {
    crons?: string[];
  };
  ai?: {
    binding: string;
  };
};

const wrangler = 'pnpm exec wrangler';

let resolvedCronIntervalMinutes = 5;

const run = (command: string) => {
  execSync(command, { stdio: 'inherit' });
};

const readWranglerConfig = (): WranglerConfig => {
  return JSON.parse(fs.readFileSync(wranglerConfigPath, 'utf-8'));
};

const writeWranglerConfig = (config: WranglerConfig) => {
  fs.writeFileSync(wranglerConfigPath, JSON.stringify(config, null, 2) + '\n');
};

const setupWranglerConfig = () => {
  const wranglerExamplePath = path.resolve('wrangler.example.jsonc');
  const wranglerConfig = JSON.parse(fs.readFileSync(wranglerExamplePath, 'utf-8')) as WranglerConfig;
  wranglerConfig.name = projectName;
  wranglerConfig.account_id = accountId;
  wranglerConfig.d1_databases[0].database_name = dbName;
  if (wranglerConfig.services?.[0]) {
    wranglerConfig.services[0].service = projectName;
  }
  if (process.env.SKIP_CRON_TRIGGERS === 'true') {
    delete wranglerConfig.triggers;
  } else {
    const trigger = resolveCronTrigger(process.env.CRON_INTERVAL_MINUTES);
    resolvedCronIntervalMinutes = trigger.minutes;
    wranglerConfig.triggers = { crons: [trigger.expression] };
  }
  writeWranglerConfig(wranglerConfig);
};

const getDatabaseId = () => {
  const dbList = execSync(`${wrangler} d1 list --json`).toString();
  const databases = JSON.parse(dbList) as Array<{ name: string; uuid?: string; id?: string }>;
  const match = databases.find((db) => db.name === dbName);
  return match?.uuid ?? match?.id;
};

const checkAndCreateDatabase = () => {
  let dbId: string | undefined;

  try {
    dbId = getDatabaseId();
  } catch (error) {
    console.error('Error listing databases:', error);
  }

  if (!dbId) {
    console.log(`Creating new D1 database: ${dbName}`);
    run(`${wrangler} d1 create "${dbName}"`);
    dbId = getDatabaseId();
    if (!dbId) {
      throw new Error('Failed to create database');
    }
  } else {
    console.log(`Database ${dbName} already exists`);
  }

  const wranglerConfig = readWranglerConfig();
  wranglerConfig.d1_databases[0].database_id = dbId;
  writeWranglerConfig(wranglerConfig);
};

const applyMigrations = () => {
  run(`${wrangler} d1 migrations apply "${dbName}" --remote`);
};

const writeEnvFile = () => {
  const envFilePath = path.resolve('.env');
  const envVariables = [
    `AUTH_SECRET=${process.env.AUTH_SECRET ?? ''}`,
    `AUTH_GITHUB_ID=${process.env.AUTH_GITHUB_ID ?? ''}`,
    `AUTH_GITHUB_SECRET=${process.env.AUTH_GITHUB_SECRET ?? ''}`,
    `DISABLE_REGISTER=${process.env.DISABLE_REGISTER ?? ''}`,
  ];
  // RSSHub 实例配置由仓库机密注入（可选，未配置时 RSSHub 目标保持禁用）
  if (process.env.RSSHUB_BASE_URL) {
    envVariables.push(`RSSHUB_BASE_URL=${process.env.RSSHUB_BASE_URL}`);
  }
  if (process.env.RSSHUB_ACCESS_KEY) {
    envVariables.push(`RSSHUB_ACCESS_KEY=${process.env.RSSHUB_ACCESS_KEY}`);
  }
  if (process.env.AUTH_URL) {
    envVariables.push(`AUTH_URL=${process.env.AUTH_URL}`);
  }
  envVariables.push(`CRON_INTERVAL_MINUTES=${resolvedCronIntervalMinutes}`);
  fs.writeFileSync(envFilePath, envVariables.join('\n') + '\n', { mode: 0o600 });
  return envFilePath;
};

const createWorkerSecrets = () => {
  const envFilePath = writeEnvFile();
  try {
    run(`${wrangler} secret bulk ${envFilePath}`);
  } finally {
    fs.rmSync(envFilePath, { force: true });
  }
};

export const shouldRetryWithoutCrons = (env: Record<string, string | undefined>): boolean =>
  env.SKIP_CRON_TRIGGERS === 'true';

const deployWorker = () => {
  console.log('Deploying to Cloudflare Workers...');
  run('pnpm exec opennextjs-cloudflare build --dangerouslyUseUnsupportedNextVersion');
  // OpenNext's populateCache is a no-op without incremental/tag caches.
  // Restore cache population before deployment if open-next.config.ts enables either cache.
  // OPEN_NEXT_DEPLOY prevents Wrangler from invoking the OpenNext deployment hook.
  let deployCommand = `OPEN_NEXT_DEPLOY=true ${wrangler} deploy --keep-vars`;
  if (process.env.RELEASE_VERSION) {
    deployCommand += ' --tag "v$RELEASE_VERSION" --var "APP_VERSION:$RELEASE_VERSION"' +
      ' --var "COMMIT:$COMMIT" --var "DEPLOYED_AT:$DEPLOYED_AT"';
  }
  try {
    run(deployCommand);
  } catch (error) {
    const wranglerConfig = readWranglerConfig();
    if (!wranglerConfig.triggers?.crons?.length) {
      throw error;
    }
    if (!shouldRetryWithoutCrons(process.env)) {
      console.error(
        'Deploy with cron triggers failed. Workers Free allows 5 cron triggers per account. ' +
          'Dropping crons silently would lose monitors, heartbeat alerts and scheduled cleanup. ' +
          'Set SKIP_CRON_TRIGGERS=true to explicitly retry without cron triggers.'
      );
      throw error;
    }
    console.warn('SKIP_CRON_TRIGGERS=true: retrying deploy without cron triggers.');
    delete wranglerConfig.triggers;
    writeWranglerConfig(wranglerConfig);
    run(deployCommand);
  }
  console.log('Deployment completed successfully');
};

const main = async () => {
  try {
    if (!process.env.CLOUDFLARE_API_TOKEN) {
      throw new Error('Missing CLOUDFLARE_API_TOKEN');
    }
    if (!process.env.CLOUDFLARE_ACCOUNT_ID) {
      throw new Error('Missing CLOUDFLARE_ACCOUNT_ID');
    }

    setupWranglerConfig();
    checkAndCreateDatabase();
    applyMigrations();
    createWorkerSecrets();
    deployWorker();

    console.log('🎉 All deployment steps completed successfully!');
  } catch (error) {
    console.error('❌ Deployment failed:', error);
    process.exit(1);
  }
};

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMain) {
  main();
}
