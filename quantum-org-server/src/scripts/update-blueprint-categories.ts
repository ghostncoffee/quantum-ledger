// Writes the category of every blueprint the Star Citizen Wiki knows to blueprintCategories.ts, in the
// org server and in the app. Run it before a release: npm run update-blueprint-categories
import fs from 'fs';
import os from 'os';
import path from 'path';
import { allBlueprints, blueprintKey, startCatalogue } from '../lib/catalogue';

const FOLDERS = [path.join(__dirname, '../lib'), path.join(__dirname, '../../../quantum-ledger/server/src/lib')];

async function main(): Promise<void> {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'blueprint-categories-'));
  try {
    startCatalogue(temp); // an empty folder, so the list is always downloaded
    const categories = new Map((await allBlueprints()).map(b => [blueprintKey(b.output_name), b.category]));
    const keys: Record<string, string[]> = {};
    for (const [key, category] of categories) if (category !== 'other') (keys[category] ??= []).push(key);

    const lines = Object.keys(keys).sort().map(category => `  ${category}: \`\n${keys[category].sort().join('\n')}\`,`);
    const file = `// Made by quantum-org-server/src/scripts/update-blueprint-categories.ts. Don't edit it by hand.
// Blueprint names as blueprintKey writes them, from the Star Citizen Wiki (api.star-citizen.wiki).
export const BLUEPRINT_KEYS = {
${lines.join('\n')}
};
`;
    for (const folder of FOLDERS) fs.writeFileSync(path.join(folder, 'blueprintCategories.ts'), file);
    console.log(`Saved the categories of ${categories.size} blueprints`);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
