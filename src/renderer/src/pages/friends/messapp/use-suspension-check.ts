import { useEffect } from "react";
import { useNavigate } from "react-router-dom";

import { logger } from "@renderer/logger";

import { messapp } from "./client";
import { isSuspended } from "./errors";
import { keepChecking } from "./keep-checking";
import { logoutMessapp } from "./use-messapp";

/** Signs a suspended account out and says so on the sign-in screen. Mount once, app-wide. */
export function useSuspensionCheck(userId: string | null) {
  const navigate = useNavigate();

  useEffect(() => {
    if (!userId) return;

    let stopped = false;
    const stopChecks = keepChecking(async () => {
      try {
        const { error } = await messapp.rpc("own_web_access");
        // Any other error, being offline included, says nothing about the account.
        if (stopped || !isSuspended(error)) return;
        await logoutMessapp(userId);
        navigate("/sign-in", { state: { suspended: true } });
      } catch (err) {
        // Still signed in; the next check tries again.
        logger.error("Failed to check for a suspension", err);
      }
    });
    return () => {
      stopped = true;
      stopChecks();
    };
  }, [userId, navigate]);
}
