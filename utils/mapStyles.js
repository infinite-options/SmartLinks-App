/** Hide Google POIs so only SmartLinks360 markers stand out. */
export const EVERY_CIRCLE_ONLY_MAP_STYLES = [
  { featureType: "poi.business", stylers: [{ visibility: "off" }] },
  { featureType: "poi", stylers: [{ visibility: "off" }] },
  { featureType: "transit", stylers: [{ visibility: "off" }] },
];

export function getMapStylesForEveryCircleOnly(SmartLinks360Only) {
  return SmartLinks360Only ? EVERY_CIRCLE_ONLY_MAP_STYLES : [];
}
