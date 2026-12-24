// Gives a role a new random password, which also lets it log in, and saves the connection string to a file
// that git ignores. The password is never printed.
//   npm run db:password -- brain_mcp
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { ownerTarget, roleFile, withOwner } from './connect.ts';

const VARIABLES: Record<string, string> = {
  brain_mcp: 'MCP_DATABASE_URL',
  brain_review: 'REVIEW_DATABASE_URL',
  brain_backup: 'BACKUP_DATABASE_URL',
};

const role = process.argv[2] ?? '';
const variable = VARIABLES[role];
if (!variable) throw new Error(`Choose a role: ${Object.keys(VARIABLES).join(', ')}`);

const password = `${randomBytes(32).toString('base64url')}_aA1`; // The end satisfies Neon's password rules.
await withOwner((database) => database.exec(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`));

const target = ownerTarget();
// The backup takes a snapshot that two connections share, which the pooler does not allow.
const url = new URL(role === 'brain_backup' ? target.url : target.pooledUrl);
url.username = role;
url.password = password;
const file = roleFile(role, target.branch);
writeFileSync(file, `${variable}=${url}\n`, { mode: 0o600 });
console.log(`New password for ${role}. The connection string is in ${basename(file)}`);
