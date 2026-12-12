export const SPEED_FIELDS = [
  { key: 'walking', label: 'Walking speed (m/s)', min: 0.1, max: 15, value: 2.8 },
  { key: 'running', label: 'Running speed (m/s)', min: 0.1, max: 15, value: 5.2 },
  { key: 'normal', label: 'Normal speed multiplier', min: 0.1, max: 10, value: 1 },
  { key: 'faster', label: 'Faster speed multiplier', min: 0.1, max: 10, value: 2 },
  { key: 'fastest', label: 'Fastest speed multiplier', min: 0.1, max: 10, value: 4 },
  { key: 'forest', label: 'Forest speed (% of open ground)', min: 0, max: 100, value: 65 },
  { key: 'track', label: 'Track speed (% of open ground)', min: 100, max: 300, value: 135 },
  { key: 'wading', label: 'Wading speed (% of open ground)', min: 0, max: 100, value: 50 },
  { key: 'swimming', label: 'Swimming speed (% of wading)', min: 0, max: 100, value: 75 },
  { key: 'uphill', label: 'Uphill reduction per 100% grade (%)', min: 0, max: 1000, value: 250 },
  { key: 'uphillMinimum', label: 'Minimum uphill speed (%)', min: 0, max: 100, value: 35 },
  { key: 'map', label: 'Map speed reduction (%)', min: 0, max: 100, value: 25 },
  { key: 'assistedMap', label: 'Map with position reduction (%)', min: 0, max: 100, value: 50 },
  { key: 'compass', label: 'Compass speed reduction (%)', min: 0, max: 100, value: 10 },
  { key: 'watch', label: 'Watch speed reduction (%)', min: 0, max: 100, value: 10 }
];

export const DEFAULT_SPEED_SETTINGS = Object.freeze(Object.fromEntries(SPEED_FIELDS.map(({ key, value }) => [key, value])));

export function speedSettingsError(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings) ||
      Object.keys(settings).length !== SPEED_FIELDS.length) return 'All speed settings are required.';
  for (const { key, label, min, max } of SPEED_FIELDS) {
    if (!Number.isFinite(settings[key]) || settings[key] < min || settings[key] > max) {
      return `${label} must be between ${min} and ${max}.`;
    }
  }
  if (Math.max(settings.map, settings.assistedMap) + settings.compass + settings.watch > 100) {
    return 'Map, compass and watch reductions cannot add up to more than 100%.';
  }
  return null;
}

export function maximumMovementSpeed(settings) {
  return Math.max(settings.walking, settings.running) *
    Math.max(settings.normal, settings.faster, settings.fastest) * settings.track / 100;
}
