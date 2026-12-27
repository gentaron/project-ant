// test/auto-explore_api_activity_js_f013636e.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const {identify} = require('../api/activity');

test('identify should accept job id as string', t => {
  const repo = 'test-repo';
  const run = {id: 1, path: 'workflow.yml', run_number: 1, run_attempt: 1};
  const job = {
    id: '12345', // string id
    name: 'Test Job',
    started_at: '2023-01-01T00:00:00Z',
    completed_at: '2023-01-01T00:10:00Z',
    conclusion: 'success',
    labels: [],
    runner_name: 'ubuntu-latest',
    steps: []
  };
  const result = identify(repo, run, job);
  assert.ok(result, 'Result should be truthy');
  assert.equal(result.id, '12345');
});
