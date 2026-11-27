import type { CpeakRequest as Request, CpeakResponse as Response } from "cpeak";
import { aiMetrics, isTimeZone, RANGES, type Range } from "../lib/ai-metrics.js";

const aiDashboardMetrics = async (req: Request, res: Response) => {
  const range = String(req.query?.range ?? "7d");
  const timeZone = String(req.query?.tz ?? "UTC");

  if (!(range in RANGES)) throw { status: 400, message: "range must be 24h, 7d, 30d or 90d." };
  if (!isTimeZone(timeZone)) throw { status: 400, message: "tz isn't a time zone." };

  res.json(await aiMetrics(range as Range, req.query?.evals !== "show", timeZone));
};

export default { aiDashboardMetrics };
