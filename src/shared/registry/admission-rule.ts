import { ADMISSION_RATE_WINDOWS_PER_MINUTE } from "@/domain/registry";
import type { RegistryQuery } from "@/domain/registry/registry-query";
import type { EntityAdmissionRuleDefinition, EntityDefinition } from "@/domain/registry/types/entity-definition";

interface AdmissionRateWindow {
  readonly seconds: 10 | 60;
  readonly windowsPerMinute: number;
  readonly maximumPerMinute: number;
}

/**
 * 解析实体 config 或端口声明中的准入口规则。
 *
 * AI-CORRECTION 2026-09-23: 原实现是 src/app/shell/inspector/admission-rule-inspector.tsx 的私有函数。
 * 基地问题检查与 Inspector 需要同一份 perMinuteLimit 解析语义，故上提为 shared 单一真源。
 */
export function readAdmissionRule(
  value: unknown,
  rateWindow?: AdmissionRateWindow,
): EntityAdmissionRuleDefinition | null {
  if (value === null || value === undefined || typeof value !== "object") {
    return null;
  }

  const record = value as Record<string, unknown>;
  const itemId = typeof record.itemId === "string" && record.itemId.length > 0
    ? record.itemId
    : null;
  const limit = typeof record.limit === "number" && Number.isFinite(record.limit)
    ? Math.max(0, Math.floor(record.limit))
    : null;
  const perMinuteLimit = typeof record.perMinuteLimit === "number" && Number.isFinite(record.perMinuteLimit)
    ? Math.max(0, Math.floor(record.perMinuteLimit))
    : null;

  return {
    itemId,
    limit,
    perMinuteLimit: rateWindow?.seconds === 60 && perMinuteLimit !== null
      ? Math.min(rateWindow.maximumPerMinute, Math.max(1, perMinuteLimit))
      : perMinuteLimit,
  };
}

const STANDARD_BELT_ADMISSION_RATE_WINDOW: AdmissionRateWindow = {
  seconds: 10,
  windowsPerMinute: ADMISSION_RATE_WINDOWS_PER_MINUTE,
  maximumPerMinute: 30,
};
const STANDARD_PIPE_ADMISSION_RATE_WINDOW: AdmissionRateWindow = {
  ...STANDARD_BELT_ADMISSION_RATE_WINDOW,
  maximumPerMinute: 120,
};
const CHEAT_BELT_ADMISSION_RATE_WINDOW: AdmissionRateWindow = {
  ...STANDARD_BELT_ADMISSION_RATE_WINDOW,
  seconds: 60,
  windowsPerMinute: 1,
};
const CHEAT_PIPE_ADMISSION_RATE_WINDOW: AdmissionRateWindow = {
  ...CHEAT_BELT_ADMISSION_RATE_WINDOW,
  maximumPerMinute: STANDARD_PIPE_ADMISSION_RATE_WINDOW.maximumPerMinute,
};

export function resolveAdmissionRateWindow(
  definition: EntityDefinition,
  registryQueries: RegistryQuery,
): AdmissionRateWindow {
  if (registryQueries.resolveLogisticsRole(definition.id) !== "admission") {
    return STANDARD_BELT_ADMISSION_RATE_WINDOW;
  }
  const isPipe = registryQueries.isPipeLogistics(definition.id);
  if (definition.uiGroup === "cheat") {
    return isPipe ? CHEAT_PIPE_ADMISSION_RATE_WINDOW : CHEAT_BELT_ADMISSION_RATE_WINDOW;
  }
  return isPipe ? STANDARD_PIPE_ADMISSION_RATE_WINDOW : STANDARD_BELT_ADMISSION_RATE_WINDOW;
}
