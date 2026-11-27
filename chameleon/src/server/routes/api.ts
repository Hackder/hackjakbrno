import { Hono } from "hono";

import { bookingRoutes } from "./booking.ts";
import { chemoRoutes } from "./chemo.ts";
import { documentRoutes } from "./documents.ts";
import { labRoutes } from "./lab.ts";
import { patientRoutes } from "./patients.ts";
import { radiotherapyRoutes } from "./radiotherapy.ts";
import { sessionRoutes } from "./session.ts";
import { waitingRoomRoutes } from "./waiting-room.ts";

/**
 * The app's API under /api. Each module owns one route file; its routes
 * define full paths. The client calls these through the typed `api` client
 * (src/client/api.ts), which is derived from `ApiRoutes`.
 */
export const apiRoutes = new Hono()
  .route("/", sessionRoutes)
  .route("/", patientRoutes)
  .route("/", waitingRoomRoutes)
  .route("/", documentRoutes)
  .route("/", labRoutes)
  .route("/", chemoRoutes)
  .route("/", bookingRoutes)
  .route("/", radiotherapyRoutes);

export type ApiRoutes = typeof apiRoutes;
