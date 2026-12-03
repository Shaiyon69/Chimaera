import { test } from "node:test";
import assert from "node:assert/strict";

import type { FomodStep } from "@types";
import { defaultChoice, finalChoice, toggle, visibleSteps } from "./fomod.js";

const plugin = (
  name: string,
  flags: [string, string][] = [],
  type = "Optional"
) => ({
  name,
  description: "",
  type,
  flags,
});

const steps: FomodStep[] = [
  {
    name: "Style",
    visible: null,
    groups: [
      {
        name: "Pick",
        type: "SelectExactlyOne",
        plugins: [
          plugin("Compass", [["style", "compass"]]),
          plugin("Custom", [["style", "custom"]]),
        ],
      },
    ],
  },
  {
    name: "Zoom",
    visible: {
      op: "And",
      items: [{ op: "And", items: [{ flag: "style", value: "custom" }] }],
    },
    groups: [
      {
        name: "Zoom",
        type: "SelectExactlyOne",
        plugins: [plugin("Slight"), plugin("Big", [], "Recommended")],
      },
    ],
  },
];

test("a pick-one group defaults to its first option, or the recommended one", () => {
  assert.deepEqual(defaultChoice(steps), [[[0]], [[1]]]);
});

test("a step shows only once an earlier pick sets its flag", () => {
  assert.deepEqual(visibleSteps(steps, [[[0]], [[1]]]), [0]);
  assert.deepEqual(visibleSteps(steps, [[[1]], [[1]]]), [0, 1]);
  assert.deepEqual(finalChoice(steps, [[[0]], [[1]]]), [[[0]], [[]]]);
});

test("pick-one replaces, pick-any toggles, at-least-one keeps the last", () => {
  const group = steps[0].groups[0];
  assert.deepEqual(toggle(group, [0], 1), [1]);
  assert.deepEqual(toggle({ ...group, type: "SelectAny" }, [0], 1), [0, 1]);
  assert.deepEqual(toggle({ ...group, type: "SelectAny" }, [0, 1], 0), [1]);
  assert.deepEqual(toggle({ ...group, type: "SelectAtLeastOne" }, [1], 1), [1]);
});
