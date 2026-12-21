#!/usr/bin/env node
/**
 * Fails when a Vitest JSON report holds a test that did not run.
 *
 *   node scripts/check-no-skipped.mjs backend/vitest-report.json [more reports]
 *
 * CI once went green for months with 36 database tests skipped, because its
 * database was called "ci" and those suites only run on one named "test".
 * REQUIRE_DATABASE_TESTS makes such a suite fail instead; this catches a test
 * skipped for any other reason. A test that has to be skipped on purpose
 * belongs outside CI, not quietly inside it.
 */
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error('Give the Vitest JSON report(s) to check.');
  process.exit(2);
}

let bad = 0;
for (const file of files) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const notRun = (report.testResults ?? []).flatMap((suite) =>
    (suite.assertionResults ?? [])
      .filter(({ status }) => status !== 'passed' && status !== 'failed')
      .map(({ fullName, status }) => `${status}: ${fullName} (${suite.name})`),
  );
  console.log(
    `${file}: ${report.numTotalTests} tests, ${report.numPassedTests} passed, ` +
      `${report.numFailedTests} failed, ${notRun.length} not run`,
  );
  for (const line of notRun) console.error(`  ${line}`);
  bad += notRun.length;
}
if (bad > 0) {
  console.error(`${bad} test(s) did not run. CI requires every test to run.`);
  process.exit(1);
}
