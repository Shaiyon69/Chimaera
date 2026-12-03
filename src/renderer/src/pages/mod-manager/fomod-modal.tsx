import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, CheckboxField, Modal, RadioField } from "@renderer/components";
import { logger } from "@renderer/logger";
import type { FomodChoice, FomodRequest } from "@types";

import {
  defaultChoice,
  finalChoice,
  isSingle,
  toggle,
  visibleSteps,
} from "./fomod";
import "./fomod-modal.scss";

/** The option wizard for a FOMOD installer; mounted once in app.tsx, as links arrive from anywhere. */
export function FomodModal() {
  const { t } = useTranslation("mods");
  const [queue, setQueue] = useState<FomodRequest[]>([]);
  const [choice, setChoice] = useState<FomodChoice>([]);
  const [page, setPage] = useState(0);
  const request = queue[0];

  useEffect(() => {
    const add = (next: FomodRequest) =>
      setQueue((current) =>
        current.some((r) => r.id === next.id) ? current : [...current, next]
      );
    const off = window.electron.onNexusFomod(add);
    // Requests sent before this window listened (a link that started Chimaera).
    window.electron
      .getPendingFomods()
      .then((waiting) => waiting.forEach(add))
      .catch((error) => logger.error("FOMOD pending check failed", error));
    return off;
  }, []);

  useEffect(() => {
    if (!request) return;
    const steps = request.config.steps;
    const defaults = defaultChoice(steps);
    // Every step hidden by its conditions (no pick can show one): nothing to ask.
    if (visibleSteps(steps, defaults).length === 0) {
      window.electron
        .answerFomod(request.id, finalChoice(steps, defaults))
        .catch((error) => logger.error("FOMOD answer failed", error));
      setQueue((rest) => rest.slice(1));
      return;
    }
    setChoice(defaults);
    setPage(0);
  }, [request]);

  if (!request || choice.length !== request.config.steps.length) return null;

  const steps = request.config.steps;
  const shown = visibleSteps(steps, choice);
  if (shown.length === 0) return null;
  const current = Math.min(page, shown.length - 1);
  const stepIndex = shown[current];
  const step = steps[stepIndex];
  const isLast = current === shown.length - 1;

  const finish = (answer: FomodChoice | null) => {
    window.electron
      .answerFomod(request.id, answer)
      .catch((error) => logger.error("FOMOD answer failed", error));
    setQueue((rest) => rest.slice(1));
    setChoice([]);
  };

  const pick = (g: number, i: number) =>
    setChoice((all) =>
      all.map((groups, s) =>
        s !== stepIndex
          ? groups
          : groups.map((picked, gi) =>
              gi === g ? toggle(step.groups[g], picked, i) : picked
            )
      )
    );

  return (
    <Modal
      visible
      large
      title={t("fomod_title", { name: request.name })}
      description={t("fomod_step", {
        current: current + 1,
        total: shown.length,
        name: step.name,
      })}
      onClose={() => finish(null)}
      clickOutsideToClose={false}
    >
      <div className="fomod-modal">
        {step.groups.map((group, g) => (
          <fieldset key={`${stepIndex}-${g}`} className="fomod-modal__group">
            {group.name && (
              <legend className="fomod-modal__group-name">{group.name}</legend>
            )}
            {group.plugins.map((plugin, i) => {
              const checked = choice[stepIndex][g].includes(i);
              const label = (
                <span className="fomod-modal__option">
                  <span>{plugin.name}</span>
                  {plugin.description && (
                    <span className="fomod-modal__description">
                      {plugin.description}
                    </span>
                  )}
                </span>
              );
              const props = {
                checked,
                disabled: plugin.type === "NotUsable",
                onChange: () => pick(g, i),
              };
              return isSingle(group) ? (
                <RadioField
                  key={plugin.name + i}
                  name={`fomod-${stepIndex}-${g}`}
                  label={label}
                  {...props}
                />
              ) : (
                <CheckboxField key={plugin.name + i} label={label} {...props} />
              );
            })}
          </fieldset>
        ))}

        <div className="fomod-modal__actions">
          <Button theme="outline" onClick={() => finish(null)}>
            {t("fomod_cancel")}
          </Button>
          {current > 0 && (
            <Button theme="outline" onClick={() => setPage(current - 1)}>
              {t("fomod_back")}
            </Button>
          )}
          {isLast ? (
            <Button onClick={() => finish(finalChoice(steps, choice))}>
              {t("fomod_install")}
            </Button>
          ) : (
            <Button onClick={() => setPage(current + 1)}>
              {t("fomod_next")}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
