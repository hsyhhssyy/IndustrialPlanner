import { readFromLocalStorage } from "./browser-storage";

export const ORANGE_CLOUD_MODE_KEY = "v3-orange-cloud-login";
export const EXPERIMENT_SETTINGS_KEY = "v3-user-settings-dialog";

export function readOrangeCloudSettings() {
  const settings = readFromLocalStorage<{ values?: Record<string, unknown> }>(EXPERIMENT_SETTINGS_KEY);
  const experimentalEnabled = settings?.values?.["other-experimental-features"] === true;
  const loginEnabled = readFromLocalStorage<boolean>(ORANGE_CLOUD_MODE_KEY) === true;
  return { experimentalEnabled, loginEnabled, modeEnabled: experimentalEnabled && loginEnabled };
}
