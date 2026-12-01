// Rising: the pitch glides up by at least config.gestures.glide.minSemitones. Rule in glide.js.
import { glideGesture } from "./glide.js";

export const rising = glideGesture("rising", 1);
