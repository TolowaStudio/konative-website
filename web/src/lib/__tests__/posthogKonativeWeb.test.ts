import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KONATIVE_WEB_POSTHOG_TOKEN_VAR,
  LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET,
  LEGACY_TOLOWA_WEB_POSTHOG_PROJECT_ID,
} from '@/lib/posthogKonativeWeb';

const repoRoot = resolve(__dirname, '../../../..');
const webRoot = resolve(repoRoot, 'web');
const deployWorkflow = resolve(repoRoot, '.github/workflows/deploy-cloud-run.yml');
const deployReadinessChecklist = resolve(
  repoRoot,
  'web/docs/deploy-readiness-checklist.md',
);
const gcpProvisionScript = resolve(repoRoot, 'scripts/gcp-provision-konative.sh');
const cloudbuildPosthog = resolve(repoRoot, 'web/cloudbuild.posthog.yaml');

function walkSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) {
      if (name === 'node_modules' || name === '.next') continue;
      walkSourceFiles(path, out);
      continue;
    }
    if (!/\.(tsx?|jsx?|mjs|cjs|json|html)$/.test(name)) continue;
    out.push(path);
  }
  return out;
}

describe('PostHog konative-web project (KON-43)', () => {
  it('documents the konative-web repository variable in deploy readiness checklist', () => {
    const checklist = readFileSync(deployReadinessChecklist, 'utf8');
    expect(checklist).toContain(`\`${KONATIVE_WEB_POSTHOG_TOKEN_VAR}\``);
    expect(checklist).not.toContain(LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET);
  });

  it('builds with the token from the repository variable, not a Secret Manager read', () => {
    const workflow = readFileSync(deployWorkflow, 'utf8');
    expect(workflow).toContain(
      `${KONATIVE_WEB_POSTHOG_TOKEN_VAR}: \${{ vars.${KONATIVE_WEB_POSTHOG_TOKEN_VAR} }}`,
    );
    expect(workflow).not.toContain('get-secretmanager-secrets');
    expect(workflow).not.toContain(LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET);
    expect(workflow).not.toContain(LEGACY_TOLOWA_WEB_POSTHOG_PROJECT_ID);
    expect(workflow).not.toMatch(/tolowa-web/i);
  });

  it('points gcp-provision-konative.sh at the repository variable', () => {
    const script = readFileSync(gcpProvisionScript, 'utf8');
    expect(script).toContain(KONATIVE_WEB_POSTHOG_TOKEN_VAR);
    expect(script).not.toContain(`secrets create "${LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET}"`);
  });

  it('documents the repository variable for manual cloud builds, not the legacy GSM secret', () => {
    const cloudbuild = readFileSync(cloudbuildPosthog, 'utf8');
    expect(cloudbuild).toContain(`${KONATIVE_WEB_POSTHOG_TOKEN_VAR} GitHub repository variable`);
    expect(cloudbuild).not.toContain(LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET);
  });

  it('enables fleet-standard capture (pageview, autocapture, web vitals, exceptions, session recording with masking)', () => {
    const snippet = readFileSync(resolve(webRoot, 'src/components/PostHogAnalytics.tsx'), 'utf8');
    expect(snippet).toContain("capture_pageview: 'history_change'");
    expect(snippet).toContain('capture_pageleave: true');
    expect(snippet).toContain('autocapture: true');
    expect(snippet).toContain('capture_performance: true');
    expect(snippet).toContain('capture_exceptions: true');
    expect(snippet).toContain('disable_session_recording: false');
    expect(snippet).toContain('maskAllInputs: true');
    expect(snippet).toContain('mask_all_text: true');
    expect(snippet).toContain('mask_all_element_attributes: true');
    expect(snippet).toContain("person_profiles: 'identified_only'");
    expect(snippet).toContain('save_campaign_params: true');
  });

  it('restricts capture to production hosts and preserves only UTM query params', async () => {
    const { shouldCaptureHost, sanitizeAnalyticsUrl } = await import('@/components/PostHogAnalytics');
    expect(shouldCaptureHost('konative.com')).toBe(true);
    expect(shouldCaptureHost('www.konative.com')).toBe(true);
    expect(shouldCaptureHost('konative-website-staging-bwwskun44q-uw.a.run.app')).toBe(false);
    expect(shouldCaptureHost('localhost')).toBe(false);
    expect(
      sanitizeAnalyticsUrl('https://konative.com/dispatch?utm_source=newsletter&utm_medium=email&email=secret@example.com&token=123'),
    ).toBe('https://konative.com/dispatch?utm_source=newsletter&utm_medium=email');
    expect(sanitizeAnalyticsUrl('https://konative.com/about?foo=bar')).toBe('https://konative.com/about');
  });

  it('does not embed legacy project ids or ingest tokens in site-facing web sources', () => {
    const forbidden = [
      LEGACY_TOLOWA_WEB_POSTHOG_GSM_SECRET,
      LEGACY_TOLOWA_WEB_POSTHOG_PROJECT_ID,
      /phc_[a-zA-Z0-9]+/,
    ];
    const surfaceRoots = [
      resolve(webRoot, 'src/components'),
      resolve(webRoot, 'src/app'),
      resolve(webRoot, 'public'),
    ];
    const files = surfaceRoots.flatMap((root) => walkSourceFiles(root));
    for (const file of files) {
      const contents = readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        if (pattern instanceof RegExp) {
          expect(contents, file).not.toMatch(pattern);
        } else {
          expect(contents, file).not.toContain(pattern);
        }
      }
    }
  });
});