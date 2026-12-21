'use strict';

// Entry point: `electron .` (see scripts/start.mjs). Opens the probe window and nothing else.
// --show-inactive opens the window without taking keyboard focus (used by the start-up check).

const { run } = require('./app');

run({ show: process.argv.includes('--show-inactive') ? 'inactive' : 'active' }).catch((error) => {
  console.error(error);
  process.exit(1);
});
