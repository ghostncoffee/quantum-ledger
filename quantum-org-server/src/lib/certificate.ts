import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { generate } from 'selfsigned';
import { config } from '../config/env';

export interface Certificate {
  /** The private key and the certificate, both PEM. */
  pem: string;
  /** SHA-256 of the certificate in lowercase hex. The app only talks to a server that has this one. */
  fingerprint: string;
}

const FILE = path.join(config.dataDir, 'certificate.pem');

/**
 * The server's own certificate, made on the first start. It is what lets members connect encrypted
 * without a domain name. Nobody signed it, so the app checks its fingerprint instead.
 */
export async function loadCertificate(): Promise<Certificate> {
  if (!fs.existsSync(FILE)) {
    // Replacing it changes the address every member uses, so it doesn't expire.
    const made = await generate([{ name: 'commonName', value: 'quantum-org-server' }], {
      keyType: 'ec', curve: 'P-256', algorithm: 'sha256', notAfterDate: new Date('2099-12-31'),
    });
    fs.mkdirSync(config.dataDir, { recursive: true });
    // Written under another name first, so that a crash can't leave half a certificate.
    fs.writeFileSync(`${FILE}.new`, `${made.private.trim()}\n${made.cert.trim()}\n`, { mode: 0o600 });
    fs.renameSync(`${FILE}.new`, FILE);
  }

  try {
    const pem = fs.readFileSync(FILE, 'utf8');
    const certificate = new crypto.X509Certificate(pem);
    if (!certificate.checkPrivateKey(crypto.createPrivateKey(pem))) throw new Error('The key belongs to another certificate');
    return { pem, fingerprint: certificate.fingerprint256.replace(/:/g, '').toLowerCase() };
  } catch (err) {
    throw new Error(`Can't use ${FILE}. Put back a copy of it, or delete it to get a new one. With a new one, `
      + `members who connect without a domain name need the new address from the dashboard. (${err})`);
  }
}
