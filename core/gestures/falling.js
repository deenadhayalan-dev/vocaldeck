// Falling: the pitch glides down by at least config.gestures.glide.minSemitones. Rule in glide.js.
import { glideGesture } from "./glide.js";

export const falling = glideGesture("falling", -1);
