/**
 * Shared SmartLinks360 logo sizing — keep Home and auth screens matched.
 */
export function getBrandLogoSize(windowWidth, windowHeight) {
  const isTablet = Math.min(windowWidth, windowHeight) >= 768 || windowWidth >= 768;
  return isTablet ? 220 : Math.min(180, Math.max(140, windowWidth * 0.42));
}
