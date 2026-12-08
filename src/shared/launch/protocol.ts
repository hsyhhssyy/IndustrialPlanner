export const LAUNCH_PROTOCOL_VERSION = 1 as const;

export const LAUNCH_MESSAGE_TYPES = {
  DISCOVER_INSTANCE: "DISCOVER_INSTANCE",
  INSTANCE_FOUND: "INSTANCE_FOUND",
  INSTANCE_NOT_FOUND: "INSTANCE_NOT_FOUND",
  INSTANCE_PROBE: "INSTANCE_PROBE",
  INSTANCE_READY: "INSTANCE_READY",
  OPEN_EXTERNAL_URL: "OPEN_EXTERNAL_URL",
  URL_ACCEPTED: "URL_ACCEPTED",
  URL_HANDLED: "URL_HANDLED",
  URL_HANDLE_FAILED: "URL_HANDLE_FAILED",
  FOCUS_SUCCEEDED: "FOCUS_SUCCEEDED",
  FOCUS_FAILED: "FOCUS_FAILED",
  REQUEST_FAILED: "REQUEST_FAILED",
  RETRY_FOCUS: "RETRY_FOCUS",
} as const;

export type LaunchMessageType =
  (typeof LAUNCH_MESSAGE_TYPES)[keyof typeof LAUNCH_MESSAGE_TYPES];

export interface BaseLaunchMessage {
  readonly protocolVersion: number;
  readonly requestId: string;
  readonly type: LaunchMessageType;
}

export interface DiscoverInstanceMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.DISCOVER_INSTANCE;
  readonly sourceOrigin?: string;
}

export interface InstanceFoundMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND;
  readonly clientId: string;
  readonly clientUrl?: string;
  readonly focused?: boolean;
  readonly visibilityState?: string;
  readonly candidateCount?: number;
}

export interface InstanceNotFoundMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND;
  readonly reason?: string;
}

export interface InstanceProbeMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE;
  readonly probeId: string;
}

export interface InstanceReadyMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.INSTANCE_READY;
  readonly probeId: string;
  readonly lastFocusedAt: number;
  readonly focused?: boolean;
  readonly visibilityState?: string;
}

export interface OpenExternalUrlMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL;
  readonly url: string;
  readonly targetClientId?: string;
  readonly sourceOrigin?: string;
}

export interface UrlAcceptedMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.URL_ACCEPTED;
  readonly url: string;
  readonly clientId?: string;
}

export interface UrlHandledMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.URL_HANDLED;
  readonly url: string;
  readonly clientId?: string;
  readonly payload?: { readonly pageTitle?: string };
}

export interface UrlHandleFailedMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED;
  readonly url: string;
  readonly error: string;
  readonly code?: string;
  readonly clientId?: string;
}

export interface FocusSucceededMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED;
  readonly clientId: string;
}

export interface FocusFailedMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.FOCUS_FAILED;
  readonly clientId: string;
  readonly error: string;
}

export interface RequestFailedMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.REQUEST_FAILED;
  readonly error: string;
  readonly code?: string;
}

export interface RetryFocusMessage extends BaseLaunchMessage {
  readonly type: typeof LAUNCH_MESSAGE_TYPES.RETRY_FOCUS;
  readonly targetClientId: string;
}

export type LaunchMessage =
  | DiscoverInstanceMessage
  | InstanceFoundMessage
  | InstanceNotFoundMessage
  | InstanceProbeMessage
  | InstanceReadyMessage
  | OpenExternalUrlMessage
  | UrlAcceptedMessage
  | UrlHandledMessage
  | UrlHandleFailedMessage
  | FocusSucceededMessage
  | FocusFailedMessage
  | RequestFailedMessage
  | RetryFocusMessage;

export const LAUNCH_BRIDGE_HANDSHAKE_TYPE = "LAUNCH_BRIDGE_URL_HANDSHAKE" as const;
export const LAUNCH_BRIDGE_READY_TYPE = "LAUNCH_BRIDGE_READY" as const;

export interface LaunchBridgeHandshakeMessage {
  readonly protocolVersion: number;
  readonly requestId: string;
  readonly type: typeof LAUNCH_BRIDGE_HANDSHAKE_TYPE;
  readonly url: string;
}

export interface LaunchBridgeReadyMessage {
  readonly protocolVersion: number;
  readonly type: typeof LAUNCH_BRIDGE_READY_TYPE;
}

const MAX_REQUEST_ID_LENGTH = 256;
let fallbackCounter = 0;

/** 生成唯一请求 ID；优先使用 Web Crypto UUID，降级时结合随机字节或单调计数器。 */
export function createLaunchRequestId(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj !== undefined && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }

  if (cryptoObj !== undefined && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    cryptoObj.getRandomValues(bytes);
    const byte6 = bytes[6] ?? 0;
    const byte8 = bytes[8] ?? 0;
    bytes[6] = (byte6 & 0x0f) | 0x40;
    bytes[8] = (byte8 & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  fallbackCounter = (fallbackCounter + 1) % 0x100000;
  const randomPart = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0");
  return `launch-${Date.now().toString(36)}-${fallbackCounter.toString(36)}-${randomPart}`;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isOptionalNonEmptyString(value: unknown): value is string | undefined {
  return value === undefined || isNonEmptyString(value);
}

function isOptionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
}

function isOptionalFiniteNonNegativeInt(value: unknown): value is number | undefined {
  return value === undefined || (typeof value === "number" && Number.isInteger(value) && value >= 0);
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function hasValidBaseFields(
  value: unknown,
  expectedProtocolVersion: number,
): value is Record<string, unknown> & {
  readonly protocolVersion: number;
  readonly requestId: string;
  readonly type: string;
} {
  if (!isPlainRecord(value)) {
    return false;
  }

  return value.protocolVersion === expectedProtocolVersion
    && isNonEmptyString(value.requestId)
    && value.requestId.length <= MAX_REQUEST_ID_LENGTH
    && typeof value.type === "string";
}

export function isDiscoverInstanceMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is DiscoverInstanceMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.DISCOVER_INSTANCE
    && isOptionalString(value.sourceOrigin);
}

export function isInstanceFoundMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is InstanceFoundMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND
    && isNonEmptyString(value.clientId)
    && isOptionalString(value.clientUrl)
    && isOptionalBoolean(value.focused)
    && isOptionalString(value.visibilityState)
    && isOptionalFiniteNonNegativeInt(value.candidateCount);
}

export function isInstanceNotFoundMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is InstanceNotFoundMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND
    && isOptionalString(value.reason);
}

export function isInstanceProbeMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is InstanceProbeMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE
    && isNonEmptyString(value.probeId);
}

export function isInstanceReadyMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is InstanceReadyMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.INSTANCE_READY
    && isNonEmptyString(value.probeId)
    && isFiniteNonNegativeNumber(value.lastFocusedAt)
    && isOptionalBoolean(value.focused)
    && isOptionalString(value.visibilityState);
}

export function isOpenExternalUrlMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is OpenExternalUrlMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL
    && isNonEmptyString(value.url)
    && isOptionalNonEmptyString(value.targetClientId)
    && isOptionalString(value.sourceOrigin);
}

export function isUrlAcceptedMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is UrlAcceptedMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.URL_ACCEPTED
    && isNonEmptyString(value.url)
    && isOptionalNonEmptyString(value.clientId);
}

function isOptionalUrlHandledPayload(
  value: unknown,
): value is { readonly pageTitle?: string } | undefined {
  if (value === undefined) {
    return true;
  }
  return isPlainRecord(value) && isOptionalString(value.pageTitle);
}

export function isUrlHandledMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is UrlHandledMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.URL_HANDLED
    && isNonEmptyString(value.url)
    && isOptionalNonEmptyString(value.clientId)
    && isOptionalUrlHandledPayload(value.payload);
}

export function isUrlHandleFailedMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is UrlHandleFailedMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED
    && isNonEmptyString(value.url)
    && typeof value.error === "string"
    && isOptionalString(value.code)
    && isOptionalNonEmptyString(value.clientId);
}

export function isFocusSucceededMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is FocusSucceededMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED
    && isNonEmptyString(value.clientId);
}

export function isFocusFailedMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is FocusFailedMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.FOCUS_FAILED
    && isNonEmptyString(value.clientId)
    && typeof value.error === "string";
}

export function isRequestFailedMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is RequestFailedMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.REQUEST_FAILED
    && typeof value.error === "string"
    && isOptionalString(value.code);
}

export function isRetryFocusMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is RetryFocusMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_MESSAGE_TYPES.RETRY_FOCUS
    && isNonEmptyString(value.targetClientId);
}

export function isLaunchMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is LaunchMessage {
  if (!hasValidBaseFields(value, expectedProtocolVersion)) {
    return false;
  }

  switch (value.type) {
    case LAUNCH_MESSAGE_TYPES.DISCOVER_INSTANCE:
      return isDiscoverInstanceMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND:
      return isInstanceFoundMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND:
      return isInstanceNotFoundMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE:
      return isInstanceProbeMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.INSTANCE_READY:
      return isInstanceReadyMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL:
      return isOpenExternalUrlMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.URL_ACCEPTED:
      return isUrlAcceptedMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.URL_HANDLED:
      return isUrlHandledMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED:
      return isUrlHandleFailedMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED:
      return isFocusSucceededMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.FOCUS_FAILED:
      return isFocusFailedMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.REQUEST_FAILED:
      return isRequestFailedMessage(value, expectedProtocolVersion);
    case LAUNCH_MESSAGE_TYPES.RETRY_FOCUS:
      return isRetryFocusMessage(value, expectedProtocolVersion);
    default:
      return false;
  }
}

export function isLaunchBridgeHandshakeMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is LaunchBridgeHandshakeMessage {
  return hasValidBaseFields(value, expectedProtocolVersion)
    && value.type === LAUNCH_BRIDGE_HANDSHAKE_TYPE
    && isNonEmptyString(value.url);
}

export function isLaunchBridgeReadyMessage(
  value: unknown,
  expectedProtocolVersion: number = LAUNCH_PROTOCOL_VERSION,
): value is LaunchBridgeReadyMessage {
  return isPlainRecord(value)
    && value.protocolVersion === expectedProtocolVersion
    && value.type === LAUNCH_BRIDGE_READY_TYPE;
}
