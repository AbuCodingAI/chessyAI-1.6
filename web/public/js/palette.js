// The colours of arrows and marks, with a set for colour-blindness (blue and orange instead of green and red).
import { settings } from './store.js';

export const palette = {
  get good() { return settings.colorblind ? '#0b6fb8' : '#15781b'; },
  get bad() { return settings.colorblind ? '#d55e00' : '#c0392b'; },
};
