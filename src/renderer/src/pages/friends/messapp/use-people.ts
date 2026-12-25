import { useEffect, useRef, useState } from "react";

import { logger } from "@renderer/logger";

import { fetchProfiles, type MessappProfile } from "./api";

const RETRY_MS = 5000;

/** Names and pictures by id. Fetched, because what a caller says about itself is not proof. */
export const usePeople = (ids: string[]) => {
  const [people, setPeople] = useState(new Map<string, MessappProfile>());
  const asked = useRef(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  const wanted = ids.join();
  useEffect(() => {
    const missing = wanted
      .split(",")
      .filter((id) => id && !asked.current.has(id));
    if (!missing.length) return;
    missing.forEach((id) => asked.current.add(id));
    fetchProfiles(missing)
      .then((found) =>
        setPeople(
          (known) =>
            new Map([...known, ...found.map((p) => [p.id, p] as const)])
        )
      )
      .catch((err) => {
        logger.error("Failed to load who is in the call", err);
        missing.forEach((id) => asked.current.delete(id));
        setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
      });
  }, [wanted, attempt]);
  return people;
};
