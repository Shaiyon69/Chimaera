import type { FomodChoice, FomodCond, FomodGroup, FomodStep } from "@types";

export const isSingle = (group: FomodGroup) =>
  ["SelectExactlyOne", "SelectAtMostOne"].includes(group.type);

/** Mirrors `fomod::eval` in Rust: unknown checks were sent as empty groups, which pass. */
export function evalCond(cond: FomodCond, flags: Map<string, string>): boolean {
  if ("flag" in cond) return (flags.get(cond.flag) ?? "") === cond.value;
  if (cond.items.length === 0) return true;
  return cond.op.toLowerCase() === "or"
    ? cond.items.some((c) => evalCond(c, flags))
    : cond.items.every((c) => evalCond(c, flags));
}

/** Required and Recommended options, or the first usable one where a pick is mandatory. */
export function defaultChoice(steps: FomodStep[]): FomodChoice {
  return steps.map((step) =>
    step.groups.map((group) => {
      const usable = group.plugins
        .map((p, i) => [p, i] as const)
        .filter(([p]) => p.type !== "NotUsable");
      if (group.type === "SelectAll") return usable.map(([, i]) => i);
      const picked = usable
        .filter(([p]) => ["Required", "Recommended"].includes(p.type))
        .map(([, i]) => i);
      if (isSingle(group)) {
        if (picked.length) return picked.slice(0, 1);
        return group.type === "SelectExactlyOne" && usable.length
          ? [usable[0][1]]
          : [];
      }
      if (!picked.length && group.type === "SelectAtLeastOne" && usable.length)
        return [usable[0][1]];
      return picked;
    })
  );
}

/** Indexes of the steps shown, each judged on the flags set by the shown steps before it. */
export function visibleSteps(
  steps: FomodStep[],
  choice: FomodChoice
): number[] {
  const flags = new Map<string, string>();
  const shown: number[] = [];
  steps.forEach((step, s) => {
    if (step.visible && !evalCond(step.visible, flags)) return;
    shown.push(s);
    step.groups.forEach((group, g) =>
      (choice[s]?.[g] ?? []).forEach((i) =>
        group.plugins[i]?.flags.forEach(([k, v]) => flags.set(k, v))
      )
    );
  });
  return shown;
}

/** The choice to send: hidden steps install nothing. */
export function finalChoice(
  steps: FomodStep[],
  choice: FomodChoice
): FomodChoice {
  const shown = new Set(visibleSteps(steps, choice));
  return choice.map((groups, s) =>
    shown.has(s) ? groups : groups.map(() => [])
  );
}

/** The group after clicking option `i`. */
export function toggle(group: FomodGroup, picked: number[], i: number) {
  if (group.type === "SelectAll" || group.plugins[i]?.type === "NotUsable")
    return picked;
  if (group.plugins[i]?.type === "Required" && picked.includes(i))
    return picked;
  if (isSingle(group)) {
    return picked.includes(i) && group.type === "SelectAtMostOne" ? [] : [i];
  }
  if (!picked.includes(i)) return [...picked, i].sort((a, b) => a - b);
  const next = picked.filter((p) => p !== i);
  return group.type === "SelectAtLeastOne" && next.length === 0 ? picked : next;
}
