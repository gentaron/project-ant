'use strict'
const assert=require('node:assert/strict')
const {workers}=require('../api/cpu')
// Set up environment with a valid URL that includes a path
process.env.RELAY_GSQ_URL='https://example.com/api'
process.env.RELAY_GSQ_TOKEN='x'.repeat(32)
process.env.RELAY_GSQ_FREE_ONLY='true'
process.env.RELAY_INFERENCE_TOKEN='t'.repeat(40)
process.env.RELAY_INFERENCE_ENABLED='true'
// Ensure other workers are not set
delete process.env.RELAY_D1_URL
delete process.env.RELAY_NEUTRINO_URL
const pool=workers(process.env)
assert.ok(pool.gsq, 'gsq worker should be present')
assert.strictEqual(pool.gsq.url,'https://example.com/api')
console.log('test passed')
