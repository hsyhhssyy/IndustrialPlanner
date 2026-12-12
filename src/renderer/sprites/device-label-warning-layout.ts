// 边界按发布素材中 alpha 大于 0 的像素确定，原图与纹理源均保留完整画布。
export const DEVICE_LABEL_WARNING_FRAMES = {
  "texture-power-disconnected": { x: 0, y: 15, width: 44, height: 21 },
  "texture-device-missing-consumption": { x: 6, y: 8, width: 34, height: 34 },
  "texture-device-blocked-output": { x: 8, y: 11, width: 29, height: 29 },
} as const;

export type DeviceLabelWarningTextureKey = keyof typeof DEVICE_LABEL_WARNING_FRAMES;

export function resolveDeviceLabelWarningLayout(
  textureKey: DeviceLabelWarningTextureKey,
  diameter: number,
  centerY: number,
  bottom: number | null,
) {
  const frame = DEVICE_LABEL_WARNING_FRAMES[textureKey];
  const scale = diameter / Math.max(frame.width, frame.height);
  const height = frame.height * scale;
  return {
    width: frame.width * scale,
    height,
    y: bottom === null ? centerY : bottom - height / 2,
  };
}
