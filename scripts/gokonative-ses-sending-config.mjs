import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SENDING_CONFIG_PATH = join(__dirname, '../config/gokonative-ses-sending.json');

/** @param {string} [configPath] */
export function loadGokonativeSesSendingConfig(configPath = DEFAULT_SENDING_CONFIG_PATH) {
  return JSON.parse(readFileSync(configPath, 'utf8'));
}

/** @param {ReturnType<typeof loadGokonativeSesSendingConfig>} config */
export function assertProductionAccessRecorded(config) {
  const pa = config?.sesProductionAccess;
  const status = pa?.status;
  if (status !== 'pending_verification' && status !== 'submitted' && status !== 'granted') {
    throw new Error(
      `sesProductionAccess.status must be "pending_verification", "submitted", or "granted" (got ${JSON.stringify(status)})`,
    );
  }
  if (status === 'pending_verification') return;
  const caseId = pa?.caseId;
  if (caseId == null || String(caseId).trim() === '') {
    throw new Error('sesProductionAccess.caseId must be a non-empty string');
  }
}