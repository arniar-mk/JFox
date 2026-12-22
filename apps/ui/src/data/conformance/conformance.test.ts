import { afterAll, describe, expect, it } from 'vitest';
import { setNames } from '../names';
import { conformanceCases, type Check } from './suite';
import { MOCK_WORLDS } from './worlds';

/** The suite's assertions over vitest's `expect`. */
const check: Check = {
  ok(value, message) {
    expect(value, message).toBeTruthy();
  },
  equal(actual, expected, message) {
    expect(actual, message).toStrictEqual(expected);
  },
};

describe.each(MOCK_WORLDS)('conformance: $name', ({ create }) => {
  // One world per run of the cases: they share its state, in order.
  const world = create();
  afterAll(() => setNames([]));
  for (const testCase of conformanceCases()) {
    it(`${testCase.id} ${testCase.name}`, () => testCase.run(world, check));
  }
});
