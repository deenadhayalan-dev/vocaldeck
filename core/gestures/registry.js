// Every gesture the runner uses, in the order their events are reported within a frame.
// To add a gesture, see core/gestures/gesture.js.
import { rising } from "./rising.js";
import { falling } from "./falling.js";
import { burst } from "./burst.js";
import { holding } from "./holding.js";
import { silent } from "./silent.js";

/** @type {readonly import("./gesture.js").GestureDefinition[]} */
export const gestures = Object.freeze([rising, falling, burst, holding, silent]);
