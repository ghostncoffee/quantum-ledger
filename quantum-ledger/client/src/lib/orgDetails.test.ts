import assert from 'node:assert/strict';
import { readOrgDetails } from './orgDetails';

const authToken = 'ab12'.repeat(16);
const fingerprint = 'cd34'.repeat(16);

for (const serverUrl of ['https://org.example.com', 'http://203.0.113.7:3100', `https://203.0.113.7:3100#${fingerprint}`]) {
  const lines = `Your handle: Some_Body-1\nServer URL: ${serverUrl}\nServer ID: 6f1c\nAuth token: ${authToken}`;
  const all = { handle: 'Some_Body-1', serverUrl, authToken };
  assert.deepEqual(readOrgDetails(lines), all);
  assert.deepEqual(readOrgDetails(lines.replaceAll('\n', '\r\n')), all);
  // The bot's whole message, with its formatting.
  assert.deepEqual(readOrgDetails(`Copy these lines:\n\`\`\`\n${lines}\n\`\`\`\nThen paste them.`), all);
  assert.deepEqual(readOrgDetails(`Server URL: ${serverUrl}\nAuth token: ${authToken}`), { handle: undefined, serverUrl, authToken });
  // Anything without a labelled token is an ordinary paste.
  assert.equal(readOrgDetails(serverUrl), null);
  assert.equal(readOrgDetails(`Server URL: ${serverUrl}\nAuth token:`), null);
}
// An org that hasn't set its address yet.
assert.deepEqual(readOrgDetails(`Your handle: Me\nAuth token: ${authToken}`), { handle: 'Me', serverUrl: undefined, authToken });
assert.equal(readOrgDetails(authToken), null);
assert.equal(readOrgDetails(''), null);

console.log('orgDetails tests passed');
